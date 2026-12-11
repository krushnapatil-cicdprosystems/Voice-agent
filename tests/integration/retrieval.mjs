import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { connect, modelId, search } from "../../backend/hybrid.mjs";
const root = new URL("../../ingestion/data/", import.meta.url);
const db = connect();
await db.connect();
try {
  const local = new URL(process.env.SUPABASE_URL);
  assert.ok(["127.0.0.1", "localhost"].includes(local.hostname));
  const originals = createClient(
    local.href,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
  ).storage.from("annual-reports");
  const key = await modelId();
  // Evaluation fixtures only. Each topic was checked in the extracted page text.
  const topics = {
    "2022-23": {
      question: "Who is the aviation biofuels joint venture partner for SAF?",
      page: 20,
      terms: /Praj/i,
    },
    "2023-24": {
      question:
        "Which STORM racing fuel did IndianOil develop for FIM motorcycle racing?",
      page: 20,
      terms: /STORM/i,
    },
    "2024-25": {
      question:
        "How does the enterprise risk management policy address geopolitical uncertainty?",
      page: 40,
      terms: /enterprise risk management/i,
    },
  };
  const reports = [];
  for (const dir of (await readdir(root)).filter((n) =>
    /^[0-9a-f]{64}$/.test(n),
  )) {
    const folder = new URL(dir + "/", root);
    const m = JSON.parse(await readFile(new URL("manifest.json", folder)));
    if (
      process.env.RETRIEVAL_TEST_YEAR &&
      m.report_year !== process.env.RETRIEVAL_TEST_YEAR
    )
      continue;
    const document = await db.query(
      "select report_year,content_hash,storage_path,page_count from documents where id=$1",
      [m.document_id],
    );
    assert.equal(document.rowCount, 1);
    const record = document.rows[0];
    assert.equal(record.content_hash, m.content_hash);
    assert.equal(record.report_year, m.report_year);
    assert.equal(record.page_count, m.pages_total);
    const downloaded = await originals.download(record.storage_path);
    assert.ifError(downloaded.error);
    assert.equal(
      createHash("sha256")
        .update(Buffer.from(await downloaded.data.arrayBuffer()))
        .digest("hex"),
      m.content_hash,
    );
    const pages = [];
    for (const f of (await readdir(new URL("pages/", folder))).sort())
      pages.push(JSON.parse(await readFile(new URL("pages/" + f, folder))));
    const saved = await db.query(
      "select physical_page,raw_text,printed_page from document_pages where document_id=$1 order by physical_page",
      [m.document_id],
    );
    assert.equal(saved.rowCount, pages.length);
    for (const [i, p] of pages.entries()) {
      assert.equal(saved.rows[i].physical_page, p.physical_page);
      assert.equal(saved.rows[i].raw_text, p.text);
      assert.equal(saved.rows[i].printed_page, p.printed_page);
    }
    const sources = await db.query(
      `select c.content,c.embedding_model,extensions.vector_dims(c.embedding) dims,
      p.physical_page,p.document_id,s.source_element_id,s.printed_page,s.bounding_box from document_chunks c
      left join chunk_sources s on s.chunk_id=c.id left join document_pages p on p.id=s.page_id
      where c.document_id=$1`,
      [m.document_id],
    );
    assert.equal(sources.rowCount, m.chunk_count);
    for (const row of sources.rows) {
      assert.equal(row.document_id, m.document_id);
      assert.equal(row.embedding_model, key);
      assert.equal(row.dims, 1536);
      const index = Number(row.source_element_id.split("/")[1]);
      const page = pages[row.physical_page - 1];
      const chunk = page.chunks[index];
      assert.equal(row.content, chunk.content);
      assert.equal(row.printed_page, page.printed_page);
      assert.deepEqual(row.bounding_box, chunk.metadata.bounding_box ?? null);
    }
    // Select a distinctive excerpt from the actual source. This is a known-item test.
    const page = pages
      .slice(Math.floor(pages.length / 3))
      .find((p) =>
        p.chunks.some(
          (c) => c.content_type === "text" && c.content.length > 900,
        ),
      );
    const passage = page.chunks.find(
      (c) => c.content_type === "text" && c.content.length > 900,
    ).content;
    const phrase = passage.slice(300).split(/\s+/).slice(1, 17).join(" ");
    const hits = await search(db, phrase, [m.document_id]);
    console.log("Excerpt rank",hits.findIndex(h=>h.evidence===passage)+1);
    assert.ok(hits.every((h) => h.document_id === m.document_id));
    assert.ok(
      hits.some(
        (h) =>
          h.physical_page === page.physical_page &&
          h.evidence === passage &&
          (h.lexical_rank || h.vector_rank),
      ),
    );
    for (const h of hits)
      assert.ok(
        Math.abs(
          h.rrf_score -
            ((h.vector_rank ? 1 / (60 + Number(h.vector_rank)) : 0) +
              (h.lexical_rank ? 1 / (60 + Number(h.lexical_rank)) : 0)),
        ) < 1e-9,
      );
    // Isolate both candidate lists to catch regressions hidden by the other list.
    const onlyLexical = await db.query(
      "select * from hybrid_retrieve($1,null,$2,$3,10)",
      [phrase, "unavailable-vector-space", [m.document_id]],
    );
    assert.ok(
      onlyLexical.rows.some(
        (h) =>
          h.physical_page === page.physical_page &&
          h.lexical_rank &&
          !h.vector_rank,
      ),
    );
    const onlyVector = await db.query(
      `select h.* from document_chunks c
       cross join lateral hybrid_retrieve('zxqnonexistentkeyword',c.embedding,$1,$2,10) h
       where c.id=$3`,
      [key, [m.document_id], hits.find((h) => h.evidence === passage).chunk_id],
    );
    assert.ok(
      onlyVector.rows.some(
        (h) =>
          h.physical_page === page.physical_page &&
          h.vector_rank &&
          !h.lexical_rank,
      ),
    );
    const topic = topics[m.report_year];
    assert.match(pages[topic.page - 1].text, topic.terms);
    const topical = await search(db, topic.question, [m.document_id]);
    const relevant = topical.find((h) => topic.terms.test(h.evidence));
    assert.ok(relevant, "No topic evidence for " + m.report_year);
    console.log(
      "Topic probe",
      m.report_year,
      "rank",
      topical.indexOf(relevant) + 1,
      "physical page",
      relevant.physical_page,
    );
    reports.push(m.document_id);
    console.log(
      m.report_year,
      "all pages, chunks and vectors checked; recovered physical page",
      page.physical_page,
    );
  }
  assert.equal(reports.length, process.env.RETRIEVAL_TEST_YEAR ? 1 : 3);
  const multi = await search(db, "operational risk management", reports, 3);
  assert.equal(new Set(multi.map((h) => h.document_id)).size, reports.length);
  for (const id of reports)
    assert.equal(multi.filter((h) => h.document_id === id).length, 3);
  console.log("Balanced retrieval passed for", reports.length, "report(s)");
} finally {
  await db.end();
}


