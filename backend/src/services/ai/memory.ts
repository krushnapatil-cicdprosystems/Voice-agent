import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import { answer, request } from "./orchestrator.js";
import { resolveQuestion, conversational } from "./intent.js";
import { normalize } from "../verification/evidence.js";

type Input = z.infer<typeof request>;
type Result = Awaited<ReturnType<typeof answer>>;
const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const feedback = z
  .object({
    answerId: z.string().uuid(),
    vote: z.union([z.literal(1), z.literal(-1), z.null()]),
  })
  .strict();

export async function rate(
  db: Pool,
  ids: string[],
  data: z.infer<typeof feedback>,
) {
  const result = await db.query(
    `update copilot_private.answer_events
 set vote=$2::smallint, voted_at=case when $2::smallint is null then null when vote=$2 then voted_at else clock_timestamp() end
 where id=$1 and document_ids <@ $3::uuid[] and created_at>now()-interval '30 days'`,
    [data.answerId, data.vote, ids],
  );
  return result.rowCount === 1;
}

export async function scopeFor(db: Pool, input: Input, ids: string[]) {
  if (conversational(input.question) || !input.financialYears.length) return;
  const scope = resolveQuestion(
    input.question,
    input.financialYears,
    input.previousQuestion,
  );
  if (scope.error !== undefined) return;
  // Include every selected page revision, including uncited pages that could introduce contradictions.
  const { rows } = await db.query(
    `select d.id,d.version,d.report_year,d.content_hash,d.page_count,
 md5(string_agg(concat_ws(':',p.id,p.physical_page,p.xmin::text),',' order by p.physical_page)) revisions
 from documents d join document_pages p on p.document_id=d.id
 where d.id=any($1::uuid[]) and d.report_year=any($2::text[]) and d.status in ('ready','partial_success')
 group by d.id order by d.id`,
    [ids, scope.years],
  );
  if (
    !scope.years.every(
      (y) => rows.filter((r) => r.report_year === y).length === 1,
    )
  )
    return;
  const question = normalize(scope.question)
    .toLowerCase()
    .replace(/[?!.]+$/u, "")
    .trim();
  return {
    key: digest(["answer-v1", question, input.reportingBasis, rows]),
    docs: rows.map((r) => r.id as string),
  };
}

async function supported(db: Pool, docs: string[], result: Result) {
  if (!result.citations.length) return false;
  if (result.evidenceStatus === "extraction_uncertain") {
    // Accept only complete verbatim text answers. The database lookup also requires an explicit helpful rating.
    if (
      result.tables.length ||
      result.citations.some(
        (c) =>
          c.verification ||
          c.contentType !== "text" ||
          c.evidenceText.length < 10,
      )
    )
      return false;
    if (
      result.answer !==
      result.citations
        .map((c) => c.reportYear + " — “" + c.evidenceText + "” [" + c.id + "]")
        .join("\n\n")
    )
      return false;
  } else if (
    !["board_match", "statement_match"].includes(result.evidenceStatus) ||
    result.limitations.length
  )
    return false;
  const { rows } = await db.query(
    `select p.id,p.raw_text,p.document_id,p.physical_page,d.report_year,d.version from document_pages p
 join documents d on d.id=p.document_id where p.id=any($1::uuid[]) and d.id=any($2::uuid[]) and d.status in ('ready','partial_success')`,
    [result.citations.map((c) => c.pageId), docs],
  );
  return (
    docs.every((id) => result.citations.some((c) => c.documentId === id)) &&
    result.citations.every((c) =>
      rows.some(
        (p) =>
          p.id === c.pageId &&
          p.document_id === c.documentId &&
          p.physical_page === c.pdfPage &&
          p.report_year === c.reportYear &&
          p.version === c.version &&
          c.evidenceText &&
          normalize(p.raw_text).includes(c.evidenceText) &&
          result.answer.includes("[" + c.id + "]"),
      ),
    )
  );
}

export async function feedbackWeights(db: Pool, key: string) {
  const weights = new Map<string, number>();
  const { rows } = await db.query(
    `select page_ids,vote from copilot_private.answer_events where scope_key=$1 and vote is not null and created_at>now()-interval '30 days' order by voted_at desc limit 20`,
    [key],
  );
  const blocked = rows[0]?.vote === -1;
  for (const row of rows)
    for (const id of row.page_ids)
      if (!weights.has(id)) weights.set(id, row.vote);
  return { weights, blocked };
}
export async function learnedAnswer(
  db: Pool,
  input: Input,
  ids: string[],
  signal: AbortSignal,
) {
  let scope;
  try {
    scope = await scopeFor(db, input, ids);
  } catch {
    console.warn("Answer memory unavailable");
  }
  if (!scope) return answer(db, input, ids, signal);
  const { key, docs } = scope;
  let weights = new Map<string, number>();
  let saved: Result | undefined;
  let blocked = false;
  try {
    ({ blocked, weights } = await feedbackWeights(db, key));
    if (!blocked) {
      const {
        rows: [entry],
      } = await db.query(
        `select payload from copilot_private.answer_events where scope_key=$1 and payload is not null and (payload->>'evidenceStatus' in ('board_match','statement_match') or vote=1) and created_at>now()-interval '30 days' order by voted_at desc nulls last,created_at desc limit 1`,
        [key],
      );
      if (entry && (await supported(db, docs, entry.payload)))
        saved = entry.payload;
    }
  } catch {
    console.warn("Could not validate answer memory");
  }
  signal.throwIfAborted();
  const result =
    saved ?? (await answer(db, input, ids, signal, undefined, weights));
  if (!result.citations.length) return result;
  try {
    const eligible = !!saved || (await supported(db, docs, result));
    const pages = [...new Set(result.citations.map((c) => c.pageId))];
    const {
      rows: [record],
    } = await db.query(
      `insert into copilot_private.answer_events(scope_key,document_ids,page_ids,payload)
 values ($1,$2,$3,$4) returning id`,
      [
        key,
        docs,
        pages,
        eligible && (!saved || result.evidenceStatus === "extraction_uncertain")
          ? result
          : null,
      ],
    );
    await db.query(
      "delete from copilot_private.answer_events where created_at<now()-interval '30 days'",
    );
    return {
      ...result,
      answerId: record.id,
      memory: saved
        ? "reused"
        : blocked
          ? "rechecked"
          : eligible && result.evidenceStatus !== "extraction_uncertain"
            ? "verified"
            : "fresh",
      metadata: saved
        ? {
            tools: ["verified_answer_memory"],
            toolCalls: 1,
            retrievalRounds: 0,
          }
        : { ...result.metadata, feedbackPages: weights.size },
    };
  } catch {
    console.warn("Could not record answer feedback handle");
    return result;
  }
}
