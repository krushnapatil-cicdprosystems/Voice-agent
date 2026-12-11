import type { Pool } from "pg";
import {
  citation,
  type Report,
  type Source,
} from "../verification/evidence.js";

const metrics = [
  {
    name: "Revenue from operations",
    term: /\b(?:revenue(?: from operations)?|turnover)\b/i,
    row: /^revenue from operations$/i,
  },
  {
    name: "Net profit for the year",
    term: /\b(?:net profit|profit after tax|pat|net income|profit for the year|profit)\b/i,
    row: /^profit\s*\/\s*\(loss\) for the year$/i,
  },
  { name: "Total income", term: /\btotal income\b/i, row: /^total income$/i },
  { name: "Other income", term: /\bother income\b/i, row: /^other income$/i },
  {
    name: "Total expenses",
    term: /\btotal expenses\b/i,
    row: /^total expenses$/i,
  },
];
export function requestedMetrics(question: string) {
  const selected = metrics.filter((m) => m.term.test(question));
  let rest = question.toLowerCase();
  for (const m of selected) rest = rest.replace(m.term, " ");
  rest = rest
    .replace(/\b(?:fy\s*)?\d{4}\s*[-–—/]\s*\d{2,4}\b/g, " ")
    .replace(
      /\b(?:hi|hello|hey|please|tell|show|give|me|what|how|much|is|are|was|were|the|of|in|during|for|and|its|our|company|indianoil|indian|oil|corporation|limited|iocl|s|annual|financial|year|years|fy|report|reported|total|standalone|consolidated|both|amount|rs|inr|crore|rupees|can|you|provide|figures|figure|value|overall|compare|to|vs|with)\b/g,
      " ",
    );
  return /[\p{L}\d%]/u.test(rest) ? [] : selected;
}
function period(label: string) {
  const [start, end] = label.split("-");
  return Number(start) + 1 ===
    Number(end.length === 2 ? String(Number(start) + 1).slice(0, 2) + end : end)
    ? start + "-" + end.slice(-2)
    : null;
}
const amount = String.raw`(?:\d+|\d{1,3}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+)\.\d{2}`;
const number = "(?:" + amount + "|\\(" + amount + "\\))";
const values = new RegExp("^(.+?)\\s+(" + number + ")\\s+(" + number + ")$");
export function parseStatement(text: string, year: string) {
  const lines = text.split(/\r?\n/).map((s) => s.trim().replace(/\s+/g, " "));
  const index = lines.findIndex((l) =>
    /^(standalone|consolidated) financial statements$/i.test(l),
  );
  if (index < 0) return;
  const basis = lines[index].split(" ")[0].toLowerCase();
  const ending = lines[index + 1]?.match(
    /^statement of profit and loss for the year ended march 31, (\d{4})$/i,
  );
  const columns = lines[index + 3]?.match(
    /^particulars note no\. (\d{4}-\d{2,4}) (\d{4}-\d{2,4})$/i,
  );
  if (
    !ending ||
    !columns ||
    Number(ending[1]) !== Number(year.slice(0, 4)) + 1 ||
    !/^\((?:J|₹|INR|Rs\.?) in crore\)$/i.test(lines[index + 2])
  )
    return;
  const periods = columns.slice(1).map(period);
  const column = periods.indexOf(year);
  if (
    column < 0 ||
    periods.includes(null) ||
    new Set(periods).size !== 2 ||
    !periods.includes(
      String(Number(year.slice(0, 4)) - 1) + "-" + year.slice(2, 4),
    )
  )
    return;
  const entries = lines.slice(index + 4).flatMap((line) => {
    const match = line.match(values);
    if (!match) return [];
    const label = match[1]
      .replace(/^[IVX]+\.?\s+/i, "")
      .replace(/\s+(?:\d+|\([IVX+\-]+\))$/i, "");
    return [
      { label, line, value: match[2 + column].replace(/^\((.+)\)$/, "-$1") },
    ];
  });
  return { basis, entries };
}

export async function statementAnswer(
  db: Pool,
  reports: Report[],
  question: string,
  basis: string,
) {
  const requested = requestedMetrics(question);
  if (!requested.length) return;
  const { rows } = await db.query(
    "select id,document_id,physical_page,raw_text from document_pages where document_id=any($1::uuid[]) and raw_text ilike '%statement of profit and loss for the year ended%' order by physical_page",
    [reports.map((d) => d.id)],
  );
  const citations: ReturnType<typeof citation>[] = [];
  const output: string[] = [],
    limitations: string[] = [];
  for (const report of reports) {
    const year = report.report_year;
    const pages = rows
      .filter((p) => p.document_id === report.id)
      .map((p) => ({ p, statement: parseStatement(p.raw_text, year) }));
    for (const scope of basis === "all"
      ? ["standalone", "consolidated"]
      : [basis]) {
      for (const metric of requested) {
        const matches = pages.flatMap(({ p, statement }) =>
          statement?.basis === scope
            ? statement.entries
                .filter((e) => metric.row.test(e.label))
                .map((e) => ({ p, ...e }))
            : [],
        );
        const title =
          "FY " + year + " · " + scope[0].toUpperCase() + scope.slice(1);
        if (matches.length !== 1) {
          limitations.push(
            "Could not verify " +
              metric.name.toLowerCase() +
              " for " +
              title +
              ".",
          );
          continue;
        }
        const { p, line, value } = matches[0];
        const source: Source = {
          documentId: report.id,
          version: report.version,
          reportYear: year,
          pdfPage: p.physical_page,
          pageId: p.id,
          sourceElementId: p.id,
          contentType: "statement",
          boundingBox: null,
          text: p.raw_text,
        };
        const id = "C" + (citations.length + 1);
        citations.push(citation(new Map([[id, source]]), id, line));
        output.push(
          title +
            " — " +
            metric.name +
            " was ₹" +
            value +
            " crore [" +
            id +
            "]",
        );
      }
    }
  }
  return {
    status: "success",
    answer:
      output.join("\n\n") ||
      "I couldn't verify the requested amount in the selected financial statements.",
    citations,
    limitations,
    tables: [],
    charts: [],
    evidenceStatus: !output.length
      ? "insufficient_evidence"
      : limitations.length
        ? "partially_supported"
        : "statement_match",
    metadata: {
      tools: ["read_financial_statements"],
      toolCalls: 1,
      retrievalRounds: 1,
    },
  };
}
