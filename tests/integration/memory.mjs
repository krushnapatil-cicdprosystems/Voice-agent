import { Client } from "pg";
import assert from "node:assert/strict";
import {
  learnedAnswer,
  feedbackWeights,
  rate,
  scopeFor,
} from "../../backend/dist/services/ai/memory.js";
import { passages } from "../../backend/dist/services/ai/orchestrator.js";
const db = new Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  await db.query("begin");
  const { rows: docs } = await db.query(
    "select id,report_year from documents where status in ('ready','partial_success') order by report_year",
  );
  assert.equal(docs.length, 3);
  const ids = docs.map((d) => d.id);
  for (const doc of docs) {
    const input = {
      question: "Revenue for " + doc.report_year,
      reportingBasis: "all",
      financialYears: docs.map((d) => d.report_year),
    };
    const scope = await scopeFor(db, input, ids);
    // Isolate existing ratings for this test inside the rollback-only transaction.
    await db.query(
      "update copilot_private.answer_events set created_at=now()-interval '31 days' where scope_key=$1",
      [scope.key],
    );
    const run = () => learnedAnswer(db, input, ids, AbortSignal.timeout(5000));
    const boardInput = {
      ...input,
      question: "Who is the director of " + doc.report_year + "?",
    };
    const boardScope = await scopeFor(db, boardInput, ids);
    await db.query(
      "update copilot_private.answer_events set created_at=now()-interval '31 days' where scope_key=$1",
      [boardScope.key],
    );
    const board = () =>
      learnedAnswer(db, boardInput, ids, AbortSignal.timeout(5000));
    const initial = await board();
    assert.equal(initial.evidenceStatus, "board_match");
    assert.equal((await board()).memory, "reused");
    await db.query(
      "update copilot_private.answer_events set payload=jsonb_set(payload,'{citations,0,evidenceText}',to_jsonb($2::text)) where id=$1",
      [initial.answerId, "Deliberately mismatched test excerpt"],
    );
    const refreshed = await board();
    assert.equal(refreshed.memory, "verified");
    assert.deepEqual(initial.citations, refreshed.citations);
    console.log(
      doc.report_year,
      "board reuse and mismatched citation rejection passed",
    );
    const first = await run();
    assert.equal(first.memory, "verified");
    assert.equal(first.citations.length, 2);
    const repeat = await run();
    assert.equal(repeat.memory, "reused");
    assert.equal(repeat.answer, first.answer);
    assert.deepEqual(repeat.citations, first.citations);
    assert.notEqual(repeat.answerId, first.answerId);
    const vote = { answerId: repeat.answerId, vote: -1 };
    assert.equal(
      await rate(
        db,
        ids.filter((id) => id !== doc.id),
        vote,
      ),
      false,
    );
    assert.ok(await rate(db, ids, vote));
    assert.ok(await rate(db, ids, vote));
    const rechecked = await run();
    assert.equal(rechecked.memory, "rechecked");
    assert.equal(rechecked.metadata.feedbackPages, 2);
    assert.ok(await rate(db, ids, { answerId: rechecked.answerId, vote: 1 }));
    assert.equal((await run()).memory, "reused");
    assert.ok(
      await rate(db, ids, { answerId: rechecked.answerId, vote: null }),
    );
    assert.equal((await run()).memory, "rechecked");
    const p = first.citations[0].pageId;
    await db.query(
      "update document_pages set raw_text=raw_text||' ' where id=$1",
      [p],
    );
    const changed = await run();
    assert.equal(changed.memory, "verified");
    assert.equal(changed.metadata.feedbackPages, 0);
    // Exercise actual search candidates without storing a model-generated answer.
    const { rows } = await db.query(
      "select id,raw_text from document_pages where document_id=$1 and raw_text ilike '%revenue from operations%' order by physical_page limit 6",
      [doc.id],
    );
    const sources = new Map(
      rows.map((r) => [
        r.id,
        { documentId: doc.id, pageId: r.id, text: r.raw_text },
      ]),
    );
    const before = passages(sources, "Revenue from operations");
    const preferred = before.find((o) => o.source !== before[0].source);
    assert.ok(preferred);
    const current = await scopeFor(db, input, ids);
    for (const [pageId, vote] of [
      [before[0].source, -1],
      [preferred.source, 1],
    ]) {
      const {
        rows: [event],
      } = await db.query(
        "insert into copilot_private.answer_events(scope_key,document_ids,page_ids) values($1,$2,$3) returning id",
        [current.key, [doc.id], [pageId]],
      );
      await rate(db, ids, { answerId: event.id, vote });
    }
    const { weights } = await feedbackWeights(db, current.key);
    const after = passages(sources, "Revenue from operations", weights);
    assert.notEqual(after[0].source, before[0].source);
    console.log(
      doc.report_year,
      "reuse, negative rating, reversal, isolation, revision invalidation and candidate reranking passed",
    );
  }
} finally {
  await db.query("rollback");
  await db.end();
}
