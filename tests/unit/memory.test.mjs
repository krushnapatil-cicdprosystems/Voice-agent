import test from "node:test";
import assert from "node:assert/strict";
import { feedback, scopeFor } from "../../backend/dist/services/ai/memory.js";
import { passages } from "../../backend/dist/services/ai/orchestrator.js";
test("a vote cannot supply an answer, a source, a query or a weight", () => {
  const answerId = "fa18f7d3-89ca-4aba-9157-d61ca4e1cf12";
  for (const vote of [1, -1, null])
    assert.ok(feedback.safeParse({ answerId, vote }).success);
  for (const change of [
    { answerId: "bad" },
    { vote: 0 },
    { vote: 5 },
    { answer: "fake" },
    { pageId: "fake" },
    { question: "fake" },
  ])
    assert.equal(
      feedback.safeParse({ answerId, vote: 1, ...change }).success,
      false,
    );
});
test("page feedback changes relevant passage order without adding evidence", () => {
  const sources = new Map([
    [
      "A",
      { documentId: "d", pageId: "a", text: "Progress on a solar project." },
    ],
    [
      "B",
      { documentId: "d", pageId: "b", text: "Capacity for the solar project." },
    ],
    ["C", { documentId: "d", pageId: "c", text: "Nothing in common." }],
  ]);
  const run = (weights) =>
    passages(sources, "solar project", new Map(weights)).map((p) => p.source);
  assert.equal(run([])[0], "A");
  assert.equal(run([["b", 1]])[0], "B");
  assert.equal(run([["a", -1]])[0], "B");
  assert.deepEqual(
    run([
      ["c", 1],
      ["fake", 1],
    ]),
    run([]),
  );
});
test("scope separates basis, revisions, selected reports and year corrections", async () => {
  const doc = {
    id: "d",
    version: "1",
    report_year: "2023-24",
    revisions: "first",
  };
  const db = { query: async () => ({ rows: [doc] }) };
  const run = async (question, extra = {}) =>
    (
      await scopeFor(
        db,
        {
          question,
          financialYears: ["2023-24"],
          reportingBasis: "all",
          ...extra,
        },
        ["d"],
      )
    )?.key;
  const key = await run("Revenue for 2023-24?");
  assert.ok(key);
  assert.equal(key, await run("  revenue   for 2023-24"));
  assert.notEqual(
    key,
    await run("revenue for 2023-24", { reportingBasis: "standalone" }),
  );
  assert.equal(await run("revenue for 2024-25"), undefined);
  assert.equal(await run("Hi"), undefined);
  assert.notEqual(
    await run("2023-24", { previousQuestion: "net profit" }),
    await run("2023-24", { previousQuestion: "revenue" }),
  );
  doc.revisions = "second";
  assert.notEqual(key, await run("revenue for 2023-24"));
});
