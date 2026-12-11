import { readdir } from "node:fs/promises";
import {
  loadVisual,
  matchedRows,
  supportedLines,
  transcribe,
} from "../verification/vision.js";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import type { Pool } from "pg";
import { search } from "../../../hybrid.mjs";
import { calculation } from "../finance/calculate.js";
import {
  normalize,
  verifyCalculation,
  type Report,
  type Source,
} from "../verification/evidence.js";

const query = z.object({ query: z.string().trim().min(2).max(500) }).strict();
const page = z
  .object({
    year: z.string().max(12),
    page: z.number().int().positive(),
    offset: z.number().int().min(0).max(100000).optional(),
  })
  .strict();
const definitions = {
  search_ocr: [
    query,
    "Search local OCR lines by topic or label across the selected years.",
  ],
  read_ocr: [
    page,
    "Read high-confidence OCR lines from the rendered physical page.",
  ],
  verify_visual: [
    page,
    "Independently verify image labels and headings by matching vision model output with OCR.",
  ],
  verify_table: [
    page.extend({ table: z.number().int().min(1) }),
    "Verify table rows against rendered page OCR. Use the one-based table number.",
  ],
  search_documents: [
    query,
    "Hybrid search across selected years. Use short keywords.",
  ],
  search_exact_text: [query, "Find a literal phrase in page text."],
  read_pdf_page: [
    page,
    "Read physical page number in selected year. Optional character offset.",
  ],
  read_table: [
    page.extend({ table: z.number().int().min(1) }),
    "Read an extracted table by one-based index.",
  ],
  calculate: [
    calculation,
    "Arithmetic on two inline amounts with explicit metric and unit. Difference and growth use current minus previous.",
  ],
} as const;
export const tools = Object.entries(definitions).map(
  ([name, [schema, description]]) => ({
    type: "function",
    function: {
      name,
      description,
      parameters: zodToJsonSchema(schema, { $refStrategy: "none" }),
    },
  }),
);
export class Registry {
  sources = new Map<string, Source>();
  results: ReturnType<typeof verifyCalculation>[] = [];
  constructor(
    private db: Pool,
    readonly reports: Report[],
    private signal: AbortSignal,
  ) {}
  register(
    id: string,
    pageId: string,
    pdfPage: number,
    text: string,
    contentType = "text",
    element = pageId,
    box: number[] | null = null,
    verification?: Source["verification"],
    confidence?: number,
    pageSize?: number[],
  ) {
    const doc = this.reports.find((r) => r.id === id);
    if (!doc || pdfPage < 1 || pdfPage > doc.page_count || !text.trim())
      return null;
    const source = "E" + (this.sources.size + 1);
    const entry = {
      documentId: id,
      version: doc.version,
      reportYear: doc.report_year,
      pdfPage,
      pageId,
      text: normalize(text),
      contentType,
      sourceElementId: element,
      boundingBox: box,
      verification,
      confidence,
      pageSize,
    };
    this.sources.set(source, entry);
    return { source, year: doc.report_year, page: pdfPage, text: entry.text };
  }
  async visual(
    report: Report,
    pageId: string,
    number: number,
    mode: string,
    table?: number,
  ) {
    if (
      !report.content_hash ||
      number > report.page_count ||
      ++this.visualCalls > 3
    )
      return [];
    const { data, image } = await loadVisual(
      report.content_hash,
      number,
      this.signal,
    );
    if (mode === "verify_table" || mode === "read_table") {
      if (!table) return [];
      return matchedRows(data, table)
        .slice(0, 50)
        .map((row) =>
          this.register(
            report.id,
            pageId,
            number,
            row.text,
            "table",
            "table/" + table + "/row/" + row.row,
            row.box,
            row.headings ? "grid_ocr_headers" : "grid_ocr",
            undefined,
            [data.width, data.height],
          ),
        );
    }
    const strict = mode === "verify_visual";
    const transcription = strict
      ? await transcribe(image, this.signal)
      : undefined;
    return supportedLines(data, transcription)
      .slice(0, 160)
      .map((line) =>
        this.register(
          report.id,
          pageId,
          number,
          line.text,
          "ocr",
          "ocr/" + line.index,
          line.box,
          strict ? "vision_ocr" : "ocr_only",
          line.confidence,
          [data.width, data.height],
        ),
      );
  }
  async searchOCR(term: string) {
    const matches = [];
    const tokens = Array.from(
      new Set(term.toLowerCase().match(/[\p{L}\d]{2,}/gu) ?? []),
    );
    if (!tokens.length) return [];
    for (const report of this.reports) {
      const hash = report.content_hash;
      if (!hash || !/^[a-f0-9]{64}$/.test(hash)) continue;
      const dir = "ingestion/data/" + hash + "/vision";
      const files = await readdir(dir).catch(() => []);
      const hits = [];
      for (const name of files.filter((n) => /^\d+\.json$/.test(n))) {
        this.signal.throwIfAborted();
        const page = Number(name.split(".")[0]);
        if (page < 1 || page > report.page_count) continue;
        const { data } = await loadVisual(hash, page, this.signal);
        for (const line of supportedLines(data)) {
          const words = new Set(line.text.toLowerCase().match(/[\p{L}\d]+/gu));
          const score = tokens.filter((t) => words.has(t)).length;
          if (score > 0)
            hits.push({ line, score, page, size: [data.width, data.height] });
        }
      }
      for (const { line, page, size } of hits
        .sort(
          (a, b) => b.score - a.score || b.line.confidence - a.line.confidence,
        )
        .slice(0, 4)) {
        const {
          rows: [p],
        } = await this.db.query(
          "select id from document_pages where document_id=$1 and physical_page=$2",
          [report.id, page],
        );
        if (p)
          matches.push(
            this.register(
              report.id,
              p.id,
              page,
              line.text,
              "ocr",
              "ocr/" + line.index,
              line.box,
              "ocr_only",
              line.confidence,
              size,
            ),
          );
      }
    }
    return matches;
  }
  private visualCalls = 0;
  async run(name: string, args: unknown) {
    this.signal.throwIfAborted();
    const ids = this.reports.map((d) => d.id);
    if (name === "search_ocr") return this.searchOCR(query.parse(args).query);
    if (name === "calculate") {
      const result = verifyCalculation(this.sources, args);
      this.results.push(result);
      return { result: result.result, unit: result.unit };
    }
    if (name === "search_documents") {
      const { query: q } = query.parse(args);
      const hits = await search(
        this.db,
        q,
        ids,
        ids.length > 1 ? 4 : 10,
        this.signal,
      );
      return hits
        .map((h) => {
          const text = normalize(h.evidence);
          const terms = q.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
          let anchor = 0;
          for (let n = Math.min(5, terms.length); n > 0; n--) {
            const phrases = terms
              .slice(n - 1)
              .map((_, i) => terms.slice(i, i + n).join("[^\\p{L}\\d]+"));
            const match = new RegExp(phrases.join("|"), "iu").exec(text);
            if (match) {
              anchor = match.index;
              break;
            }
          }
          const start = Math.max(0, anchor - 350);
          return this.register(
            h.document_id,
            h.page_id,
            h.physical_page,
            text.slice(start, start + 850),
            h.content_type,
            h.source_element_id,
            h.bounding_box,
          );
        })
        .filter(Boolean);
    }
    if (name === "search_exact_text") {
      const { query: q } = query.parse(args);
      const { rows } = await this.db.query(
        `select *,strpos(lower(t),lower($2)) as pos from
     (select id,document_id,physical_page,regexp_replace(raw_text,'[[:space:]]+',' ','g') t from document_pages where document_id=any($1::uuid[])) p
     where strpos(lower(t),lower($2))>0 order by document_id,physical_page limit 6`,
        [ids, q],
      );
      return rows.map((p) =>
        this.register(
          p.document_id,
          p.id,
          p.physical_page,
          p.t.slice(Math.max(0, p.pos - 160), p.pos + 650),
        ),
      );
    }
    if (
      name !== "read_pdf_page" &&
      name !== "read_table" &&
      name !== "verify_visual" &&
      name !== "verify_table" &&
      name !== "read_ocr"
    )
      throw Error("Unknown tool");
    const a = definitions[name][0].parse(args);
    const report = this.reports.find((r) => r.report_year === a.year);
    if (!report) throw Error("Year outside selection");
    const {
      rows: [p],
    } = await this.db.query(
      "select id,raw_text,structured_content from document_pages where document_id=$1 and physical_page=$2",
      [report.id, a.page],
    );
    if (!p) return [];
    if (
      (name === "read_table" && report.content_hash) ||
      name === "read_ocr" ||
      name === "verify_visual" ||
      name === "verify_table" ||
      (name === "read_pdf_page" && !p.raw_text?.trim())
    )
      return this.visual(
        report,
        p.id,
        a.page,
        name,
        "table" in a && typeof a.table === "number" ? a.table : undefined,
      );
    const offset = a.offset ?? 0;
    if ("table" in a && typeof a.table === "number") {
      const table = p.structured_content.tables[a.table - 1];
      if (!table) return [];
      const text = table.rows.map((r: unknown[]) => r.join(" | ")).join(" ; ");
      return this.register(
        report.id,
        p.id,
        a.page,
        text.slice(offset, offset + 3000),
        "table",
        "table/" + a.table,
        table.bbox,
      );
    }
    return this.register(
      report.id,
      p.id,
      a.page,
      p.raw_text.slice(offset, offset + 3800),
    );
  }
}
