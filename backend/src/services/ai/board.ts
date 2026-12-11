import { createHash } from "node:crypto";
import type { Pool } from "pg";
import {
  citation,
  normalize,
  type Source,
  type Report,
} from "../verification/evidence.js";
import { message } from "./intent.js";

type Member = { name: string; role: string; raw: string };
export function parseBoard(text: string, year: string) {
  const lines = text.split(/\r?\n/).map(normalize);
  const date = "31.03." + (Number(year.slice(0, 4)) + 1);
  const start = lines.findIndex((l) =>
    l.startsWith("As on " + date + ", the Board of the Company had "),
  );
  if (start < 0) return;
  const total = Number(lines[start].match(/had (\d+)\b/)?.[1]);
  const first = lines.findIndex((l, i) => i > start && /^1\.? /.test(l));
  if (!total || first <= start || first - start > 12) return;
  const header = lines.slice(start, first).join(" ");
  if (
    !/Name Designation Category/i.test(header) ||
    !/Tenure as on/i.test(header)
  )
    return;
  const members: Member[] = [];
  for (let i = first; i < lines.length && members.length < total; i++) {
    const line = lines[i];
    if (/^\(Note [\d-]+\)$/i.test(line)) continue;
    const m = line.match(
      /^(\d+)\.?\s+(.+?)\s+(Chairman|(?:Govt\. Nominee |Independent )?Director(?: \(.*?)?)\s+(?:Whole-time|Non-Executive) Director \d{2}\.\d{2}\.\d{4}\s/i,
    );
    if (!m || Number(m[1]) !== members.length + 1) return;
    let role = m[3].replace(/\s+\(Note[- ]\d+\)$/i, ""),
      raw = line;
    if (role === "Director" || (role.includes("(") && !role.endsWith(")"))) {
      const continuation = lines[++i];
      if (!continuation || !/^[(\p{L}][\p{L} &-]*\)$/u.test(continuation))
        return;
      role += " " + continuation;
      raw += " " + continuation;
    }
    if (role.startsWith("Director") && !/^Director \([^()]+\)$/.test(role))
      return;
    members.push({ name: m[2], role, raw });
  }
  if (
    members.length !== total ||
    members.filter((m) => m.role === "Chairman").length !== 1 ||
    new Set(members.map((m) => m.name)).size !== total
  )
    return;
  const full = normalize(text);
  const end = full.indexOf(members.at(-1)!.raw, full.indexOf(header));
  if (end < 0 || members.length < 2) return;
  return {
    members,
    header,
    date,
    excerpt: full.slice(full.indexOf(header), end + members.at(-1)!.raw.length),
  };
}

// Only data derived from authorized source pages enters this bounded process cache.
const cache = new Map<string, NonNullable<ReturnType<typeof parseBoard>>>();
function roster(doc: Report, pageId: string, text: string) {
  const key = createHash("sha256")
    .update(
      JSON.stringify([doc.id, doc.version, doc.report_year, pageId, text]),
    )
    .digest("hex");
  const saved = cache.get(key);
  if (saved) return saved;
  const board = parseBoard(text, doc.report_year);
  if (board) {
    if (cache.size >= 48) cache.delete(cache.keys().next().value!);
    cache.set(key, board);
  }
  return board;
}
function topic(q: string) {
  if (!/\b(?:directors?|chairman|chairperson|board members?)\b/i.test(q))
    return;
  const rest = q
    .toLowerCase()
    .replace(/\b(?:fy\s*)?\d{4}\s*[-–—/]\s*\d{2,4}\b/g, " ")
    .replace(
      /\b(?:who|what|are|were|is|was|the|of|on|at|in|for|as|and|all|a|an|to|me|give|tell|show|list|name|names|please|iocl|indianoil|indian|oil|corporation|limited|s|company|financial|during|fy|year|annual|report|directors?|board|members?|how|many|total|number)\b/g,
      " ",
    )
    .replace(/[?.,'’()&]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!rest) return "all";
  if (/^(?:chairman|chairperson)$/.test(rest)) return "chairman";
  if (
    /^(?:marketing|finance|pipelines|refineries|research development|planning business development|human resources|independent|government nominee|functional|whole[- ]time)$/.test(
      rest,
    )
  )
    return rest;
}
export async function boardAnswer(
  db: Pool,
  reports: Report[],
  question: string,
) {
  const target = topic(question);
  if (!target) return;
  const { rows } = await db.query(
    "select document_id,id,physical_page,raw_text from document_pages where document_id=any($1::uuid[]) and raw_text ilike '%board of the company had%' and raw_text ilike '%name designation category%'",
    [reports.map((r) => r.id)],
  );
  const citations: ReturnType<typeof citation>[] = [];
  const sections: string[] = [],
    limitations: string[] = [];
  for (const doc of reports) {
    const matches = rows
      .filter(
        (p) =>
          p.document_id === doc.id &&
          p.physical_page >= 1 &&
          p.physical_page <= doc.page_count,
      )
      .flatMap((p) => {
        const board = roster(doc, p.id, p.raw_text);
        return board ? [{ p, board }] : [];
      });
    if (matches.length !== 1) {
      limitations.push(
        "No unique year-end board roster for FY " + doc.report_year + ".",
      );
      continue;
    }
    const [{ p, board }] = matches;
    function cite(text: string) {
      const source: Source = {
        documentId: doc.id,
        reportYear: doc.report_year,
        version: doc.version,
        pageId: p.id,
        pdfPage: p.physical_page,
        sourceElementId: p.id,
        contentType: "board",
        text: p.raw_text,
        boundingBox: null,
      };
      const id = "C" + (citations.length + 1);
      citations.push(citation(new Map([[id, source]]), id, text));
      return " [" + id + "]";
    }
    const selected = board.members.filter(({ role }) => {
      if (target === "all") return true;
      if (/^(?:functional|whole[- ]time)$/.test(target))
        return /^(Chairman|Director )/.test(role);
      return role
        .toLowerCase()
        .replace("govt.", "government")
        .replace(/ (?:and|&) /g, " ")
        .includes(target);
    });
    if (!selected.length) {
      limitations.push("No matching role for FY " + doc.report_year + ".");
      continue;
    }
    const intro =
      "IndianOil had " +
      board.members.length +
      " directors as of " +
      board.date +
      ".";
    const summary = selected.map(({ role, name }) => role + " — " + name);
    if (target === "all") {
      const chair = selected.find((m) => m.role === "Chairman")!;
      const line =
        intro +
        " " +
        chair.name +
        " was Chairman." +
        cite(board.header + " " + chair.raw);
      if (/\b(?:how many|number of)\b/i.test(question)) {
        sections.push(line);
        continue;
      }
      if (
        /\bdirector\b/i.test(question) &&
        !/\b(?:list|all|directors|members)\b/i.test(question)
      ) {
        sections.push(
          line +
            "\n\nWhich director do you mean? You can ask for a department or the full board.",
        );
        continue;
      }
      const other = selected.filter((m) => m !== chair);
      sections.push(
        line +
          "\n\n" +
          other.map((m) => "• " + m.role + " — " + m.name).join("\n") +
          cite(board.excerpt),
      );
    } else {
      sections.push(
        "As of " +
          board.date +
          "\n" +
          summary.map((s, i) => s + cite(selected[i].raw)).join("\n"),
      );
    }
  }
  if (!sections.length)
    return message(
      "I couldn't verify that role from the selected year-end board rosters.",
      "insufficient_evidence",
    );
  return {
    status: "success",
    answer: sections.join("\n\n"),
    citations,
    limitations,
    tables: [],
    charts: [],
    evidenceStatus: limitations.length ? "partially_supported" : "board_match",
    metadata: {
      toolCalls: 1,
      tools: ["read_board_roster"],
      retrievalRounds: 1,
    },
  };
}
