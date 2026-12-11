import pg from "pg";
import { createHash } from "node:crypto";
import { readFile, readdir, mkdir, writeFile, rename } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = fileURLToPath(new URL("../ingestion/data/", import.meta.url));
const model = "nomic-embed-text:latest";
const base = "http://127.0.0.1:11435";
const hash = (value) => createHash("sha256").update(value).digest("hex");
const json = async (path) => JSON.parse(await readFile(path, "utf8"));
export async function modelId(signal) {
  const { models } = await (await fetch(base + "/api/tags",{signal})).json();
  const tag = models.find((m) => m.name === model);
  if (!tag) throw Error("Local embedding model is missing");
  return model + "@" + tag.digest;
}
async function embed(texts, prefix, signal) {
  const r = await fetch(base + "/api/embed", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      input: texts.map((t) => prefix + t),
      truncate: false,
    }),
    signal: signal ?? AbortSignal.timeout(600000),
  });
  if (!r.ok) {
    const msg = await r.text();
    if (/context length/i.test(msg) && texts.length > 1) {
      const out = [];
      for (const t of texts) out.push(...(await embed([t], prefix, signal)));
      return out;
    }
    if (/context length/i.test(msg) && texts[0].length > 64) {
      const mid = Math.floor(texts[0].length / 2);
      const halves = await embed(
        [texts[0].slice(0, mid), texts[0].slice(mid)],
        prefix,
      );
      return [halves[0].map((v, i) => (v + halves[1][i]) / 2)];
    }
    throw Error("Embedding failed: " + msg);
  }
  const { embeddings } = await r.json();
  if (
    embeddings.length !== texts.length ||
    embeddings.some((v) => v.length !== 768 || !v.every(Number.isFinite))
  )
    throw Error("Invalid embedding response");
  return embeddings.map((v) => v.concat(Array(768).fill(0)));
}
export function connect() {
  const url = new URL(process.env.DATABASE_URL);
  if (!["localhost", "127.0.0.1"].includes(url.hostname))
    throw Error("Expected local database");
  return new pg.Client({ connectionString: url.href });
}
export async function search(db, text, ids, n = 10, signal) {
  if (!text.trim() || !ids.length) return [];
  if (text.length > 12000 || ids.length > 100)
    throw Error("Query or report selection is too large");
  const modelKey = await modelId(signal);
  const spaces = await db.query(
    "select distinct embedding_model from document_chunks where document_id=any($1::uuid[])",
    [ids],
  );
  if (spaces.rows.some((row) => row.embedding_model !== modelKey))
    throw Error(
      "Re-index the selected reports with the active embedding model",
    );
  const [v] = await embed([text], "search_query: ",signal);
  return (
    await db.query(`select h.*, d.version, c.content_type, c.section_title, p.id as page_id,
            p.extraction_method, p.validation_status
       from public.hybrid_retrieve($1,$2,$3,$4,$5) h
       join public.documents d on d.id=h.document_id
       join public.document_chunks c on c.id=h.chunk_id
       join public.document_pages p on p.document_id=d.id and p.physical_page=h.physical_page
       order by d.report_year, h.rrf_score desc, h.chunk_id`, [
      text,
      JSON.stringify(v),
      modelKey,
      ids,
      n,
    ])
  ).rows;
}
async function indexReport(db, dir, key, storage) {
  const m = await json(join(dir, "manifest.json"));
  const pages = [];
  for (const name of (await readdir(join(dir, "pages")))
    .filter((n) => n.endsWith(".json"))
    .sort())
    pages.push(await json(join(dir, "pages", name)));
  const chunks = pages.flatMap((p) => p.chunks);
  if (
    pages.length !== m.pages_total ||
    chunks.length !== m.chunk_count ||
    pages.some(
      (p, i) =>
        p.physical_page !== i + 1 ||
        p.chunks.some(
          (c) =>
            c.metadata.physical_page !== i + 1 ||
            c.metadata.document_id !== m.document_id,
        ),
    )
  )
    throw Error("Invalid page provenance");
  const original = await readFile(join(dir, "original.pdf"));
  if (hash(original) !== m.content_hash) throw Error("Original hash mismatch");
  const path = m.content_hash + "/original.pdf";
  const bucket = storage.from("annual-reports");
  const uploaded = await bucket.upload(path, original, {
    contentType: "application/pdf",
    upsert: false,
  });
  if (
    uploaded.error &&
    !/already exists|duplicate/i.test(uploaded.error.message)
  )
    throw uploaded.error;
  if (uploaded.error) {
    const saved = await bucket.download(path);
    if (
      saved.error ||
      hash(Buffer.from(await saved.data.arrayBuffer())) !== m.content_hash
    )
      throw Error("Stored source mismatch");
  }
  const vectors = [];
  const cache = join(dir, "embedding-cache", hash(key));
  await mkdir(cache, { recursive: true });
  for (let i = 0; i < chunks.length; i += 16) {
    const texts = chunks.slice(i, i + 16).map((c) => c.content);
    const f = join(cache, hash(JSON.stringify(texts)) + ".json");
    let batch;
    try {
      batch = await json(f);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      batch = await embed(texts, "search_document: ");
      const temp = f + "." + process.pid;
      await writeFile(temp, JSON.stringify(batch));
      await rename(temp, f);
    }
    if (
      batch.length !== texts.length ||
      batch.some((v) => v.length !== 1536 || !v.every(Number.isFinite))
    ) {
      throw Error("Invalid cached embedding batch: " + f);
    }
    vectors.push(...batch);
    if (i % 256 === 0) console.log(m.report_year, i, "/", chunks.length);
  }
  await db.query("begin");
  try {
    await db.query("select pg_advisory_xact_lock(hashtext($1))", [
      m.document_id,
    ]);
    await db.query(
      "insert into documents(id,report_year,title,content_hash,storage_path,byte_size,page_count,status) values($1,$2,$3,$4,$5,$6,$7,$8) on conflict(id) do nothing",
      [
        m.document_id,
        m.report_year,
        "Annual report " + m.report_year,
        m.content_hash,
        path,
        m.byte_size,
        pages.length,
        "partial_success",
      ],
    );
    let i = 0;
    for (const p of pages) {
      const pageId = hash(m.document_id + "/page/" + p.physical_page).slice(
        0,
        32,
      );
      const { chunks: items, text, geometry, ...structure } = p;
      await db.query(
        "insert into document_pages(id,document_id,physical_page,printed_page,raw_text,geometry,structured_content,extraction_method,validation_status) values($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict(id) do nothing",
        [
          pageId,
          m.document_id,
          p.physical_page,
          p.printed_page,
          text,
          geometry,
          structure,
          p.extraction_method,
          "unverified_extraction",
        ],
      );
      for (const [j, c] of items.entries()) {
        const id = hash(pageId + "/" + j + "/" + hash(c.content)).slice(0, 32);
        await db.query(
          "insert into document_chunks(id,document_id,content,content_type,section_title,metadata,embedding,embedding_model) values($1,$2,$3,$4,$5,$6,$7,$8) on conflict(id) do update set embedding=excluded.embedding,embedding_model=excluded.embedding_model",
          [
            id,
            m.document_id,
            c.content,
            c.content_type,
            p.section_title,
            c.metadata,
            JSON.stringify(vectors[i++]),
            key,
          ],
        );
        await db.query(
          "insert into chunk_sources(chunk_id,page_id,source_element_id,printed_page,bounding_box) values($1,$2,$3,$4,$5) on conflict do nothing",
          [
            id,
            pageId,
            c.content_type + "/" + j,
            p.printed_page,
            JSON.stringify(c.metadata.bounding_box ?? null),
          ],
        );
      }
    }
    const count = await db.query(
      "select count(*)::int n from document_chunks where document_id=$1",
      [m.document_id],
    );
    if (count.rows[0].n !== chunks.length)
      throw Error("Existing index differs from input; transaction rolled back");
    await db.query("commit");
    console.log("Indexed", m.report_year, pages.length, chunks.length);
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const db = connect();
  await db.connect();
  try {
    if (process.argv[2] === "index") {
      const url = new URL(process.env.SUPABASE_URL);
      if (!["localhost", "127.0.0.1"].includes(url.hostname))
        throw Error("Expected local storage");
      const { storage } = createClient(
        url.href,
        process.env.SUPABASE_SERVICE_ROLE_KEY,
      );
      const key = await modelId();
      for (const dir of await readdir(root))
        if (/^[0-9a-f]{64}$/.test(dir))
          await indexReport(db, join(root, dir), key, storage);
    } else if (process.argv[2] === "search")
      console.log(await search(db, process.argv[3], process.argv.slice(4)));
    else
      throw Error("Expected index or search <query> <allowed document UUIDs>");
  } finally {
    await db.end();
  }
}


