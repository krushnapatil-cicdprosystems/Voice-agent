import { z } from "zod";
import { calculate, calculation, operand } from "../finance/calculate.js";
export type Report = {
  id: string;
  report_year: string;
  version: string;
  content_hash?: string;
  page_count: number;
};
export type Source = {
  documentId: string;
  reportYear: string;
  version: string;
  content_hash?: string;
  pdfPage: number;
  pageId: string;
  contentType: string;
  sourceElementId: string;
  boundingBox: number[] | null;
  verification?: "ocr_only" | "vision_ocr" | "grid_ocr" | "grid_ocr_headers";
  confidence?: number;
  pageSize?: number[];
  text: string;
};
export const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
export const quote = z
  .object({
    source: z.string().regex(/^E\d+$/),
    quote: z.string().trim().min(10).max(600),
  })
  .strict();
export function citation(
  sources: Map<string, Source>,
  id: string,
  excerpt: string,
) {
  const source = sources.get(id);
  const evidenceText = normalize(excerpt);
  if (!source || !evidenceText) throw Error("Invalid evidence");
  const full = normalize(source.text);
  const start = full.indexOf(evidenceText);
  const end = start + evidenceText.length;
  if (
    start < 0 ||
    (/^\d/.test(evidenceText) &&
      /[\d.,(+−-]$|[−(+\-]\s+$/.test(full.slice(0, start))) ||
    (/\d$/.test(evidenceText) && /^(?:[.,]?\d|\s*%)/.test(full.slice(end)))
  )
    throw Error("Invalid or truncated evidence");
  const { text, ...metadata } = source;
  return {
    ...metadata,
    id,
    evidenceText,
    printedPage: null,
    url: "/api/reports/" + source.documentId + "/pdf#page=" + source.pdfPage,
  };
}
function verifyOperand(
  sources: Map<string, Source>,
  item: z.infer<typeof operand>,
) {
  const source = sources.get(item.source);
  if (!source || source.verification || source.contentType === "table")
    throw Error("Requires inline evidence");
  const text = normalize(source.text);
  const value = item.value.replace(".", "\\.");
  const pattern = new RegExp(
    "(?<![\\d.,(+−-])" + value + "\\s*" + item.unit + "(?![a-z])",
    "gi",
  );
  const matches = Array.from(text.matchAll(pattern));
  if (matches.length !== 1) throw Error("Missing or ambiguous value");
  const start = matches[0].index!;
  const before = text.slice(Math.max(0, start - 125), start);
  const offset = before.toLowerCase().lastIndexOf(item.metric.toLowerCase());
  if (
    offset < 0 ||
    !/^\s*(?:of|was|is|at|:|amounted to)?\s*(?:₹|INR|Rs\.?|J|K|H)?\s*$/i.test(
      before.slice(offset + item.metric.length),
    )
  )
    throw Error("Metric and amount must be adjacent");
  const excerpt = before.slice(offset) + matches[0][0];
  return citation(sources, item.source, excerpt);
}
export function verifyCalculation(sources: Map<string, Source>, args: unknown) {
  const input = calculation.parse(args);
  const refs = [
    verifyOperand(sources, input.previous),
    verifyOperand(sources, input.current),
  ];
  if (
    refs[0].pageId === refs[1].pageId &&
    input.previous.value === input.current.value &&
    input.previous.unit === input.current.unit
  )
    throw Error("Duplicate operand");
  const currency = (excerpt: string) =>
    /\b(?:USD|US dollars?)\b|\$/i.test(excerpt)
      ? "USD"
      : /₹|\b(?:INR|Rs|J|K|H)\b/.test(excerpt)
        ? "INR"
        : "unspecified";
  if (currency(refs[0].evidenceText) !== currency(refs[1].evidenceText))
    throw Error("Currency mismatch");
  if (
    refs[0].reportYear !== refs[1].reportYear &&
    input.previous.metric.toLowerCase() !== input.current.metric.toLowerCase()
  )
    throw Error("Different metrics across reports");
  return { ...input, ...calculate(input), refs };
}
