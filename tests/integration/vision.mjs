import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { Pool } from "pg";
import { Registry } from "../../backend/dist/services/ai/tool-registry.js";
import { answer } from "../../backend/dist/services/ai/orchestrator.js";
import { citation } from "../../backend/dist/services/verification/evidence.js";
const db = new Pool({ connectionString: process.env.DATABASE_URL });
const root = "ingestion/data/";
const fixtures = [
  ["2023-24", 60, 2, "Digboi", 81],
  ["2024-25", 54, 1, "Mathura", 21],
  ["2022-23", 159, 2, "Chairman", 1],
];
const read = async (path) => JSON.parse(await readFile(path, "utf8"));
try {
  const reports = [],
    failures = [];
  for (const hash of await readdir(root)) {
    if (!/^[a-f0-9]{64}$/.test(hash)) continue;
    const manifest = await read(root + hash + "/manifest.json");
    const {
      rows: [doc],
    } = await db.query(
      "select id,report_year,content_hash,version,page_count from documents where id=$1 and content_hash=$2",
      [manifest.document_id, hash],
    );
    assert.ok(doc);
    reports.push(doc);
  }
  for (const [year, page, table, label, scan] of fixtures) {
    const doc = reports.find((r) => r.report_year === year);
    const registry = new Registry(db, [doc], AbortSignal.timeout(300000));
    const folder = root + doc.content_hash;
    if (process.env.VISION_CASE === "chat") {
      const result = await answer(
        db,
        {
          question:
            "Verify table " +
            table +
            " on physical PDF page " +
            page +
            ". Quote the complete row for " +
            label +
            ".",
          financialYears: [year],
          reportingBasis: "all",
        },
        [doc.id],
        AbortSignal.timeout(240000),
      );
      console.log(year, result.metadata, result.evidenceStatus);
      assert.ok(result.answer.includes(label));
      assert.ok(
        result.citations.some(
          (c) =>
            c.verification?.startsWith("grid_ocr") &&
            c.pdfPage === page &&
            c.documentId === doc.id,
        ),
      );
      continue;
    }
    if (process.env.VISION_CASE === "model") {
      const verified = await registry.run("verify_visual", {
        year,
        page: scan,
      });
      console.log(
        year,
        "vision matches",
        verified.map((s) => s.text).slice(0, 6),
      );
      if (!verified.length) failures.push(year);
      for (const s of verified) {
        const c = citation(registry.sources, s.source, s.text);
        assert.equal(c.verification, "vision_ocr");
        assert.equal(c.pdfPage, scan);
        assert.equal(c.documentId, doc.id);
      }
      continue;
    }
    const rows = await registry.run("verify_table", { year, page, table });
    const row = rows.find((r) => r.text.includes(label));
    assert.ok(row);
    const raw = await read(
      folder + "/pages/" + String(page).padStart(5, "0") + ".json",
    );
    const expected = raw.tables[table - 1].rows.find((r) => r[0] === label);
    const ref = citation(registry.sources, row.source, row.text);
    assert.equal(ref.documentId, doc.id);
    assert.equal(ref.pdfPage, page);
    assert.equal(ref.boundingBox.length, 4);
    assert.ok(ref.verification.startsWith("grid_ocr"));
    assert.deepEqual(
      row.text.split(" | ").map((s) => s.split(" = ").at(-1)),
      expected.map((s) => s.replace(/\s+/g, " ").trim()),
    );
    console.log(
      year,
      rows.length,
      "matched rows, independently compared",
      label,
    );
    if (process.env.VISION_CASE === "tables") continue;
    const lines = await registry.run("read_pdf_page", { page: scan, year });
    assert.ok(lines.length);
    const first = lines[0];
    const c = citation(registry.sources, first.source, first.text);
    assert.equal(c.pdfPage, scan);
    assert.equal(c.verification, "ocr_only");
    assert.ok(c.confidence >= 0.9);
    assert.equal(c.documentId, doc.id);
    const search = await registry.run("search_ocr", { query: first.text });
    assert.ok(search.length && search.every((hit) => hit.year === year));
    const { rows: empty } = await db.query(
      "select physical_page from document_pages where document_id=$1 and coalesce(trim(raw_text),'')='' ",
      [doc.id],
    );
    assert.ok(empty.length);
    let count = 0;
    for (const { physical_page: n } of empty) {
      const v = await read(folder + "/vision/" + n + ".json");
      assert.equal(v.source, doc.content_hash);
      assert.equal(v.page, n);
      if (v.lines.some((l) => l.confidence >= 0.9 && l.text.trim().length >= 3))
        count++;
    }
    console.log(
      year,
      "OCR artifacts",
      empty.length,
      "with eligible lines",
      count,
    );
  }
  assert.deepEqual(failures, []);
} finally {
  await db.end();
}
