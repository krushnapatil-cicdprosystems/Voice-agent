import test from "node:test";
import assert from "node:assert/strict";
import {
  calculate,
  calculation,
} from "../../backend/dist/services/finance/calculate.js";
import {
  verifyCalculation,
  citation,
} from "../../backend/dist/services/verification/evidence.js";
import { answer } from "../../backend/dist/services/ai/orchestrator.js";
import { Registry } from "../../backend/dist/services/ai/tool-registry.js";
const previous = { source: "E1", metric: "Output", value: "0.1", unit: "MW" };
const current = { ...previous, source: "E2", value: "0.2" };
const sum = { operation: "sum", previous, current };
const sources = new Map([
  ["E1", { text: "Output 0.1 MW", pageId: "one" }],
  ["E2", { text: "Output 0.2 MW", pageId: "two" }],
]);
test("decimal arithmetic, scale conversion, percentages and baselines", () => {
  assert.equal(verifyCalculation(sources, sum).result, "0.3");
  assert.equal(
    calculate({ ...sum, current: { ...current, unit: "GW" } }).result,
    "200.1",
  );
  assert.equal(calculate({ ...sum, operation: "growth" }).result, "100.00");
  assert.equal(
    calculate({
      ...sum,
      operation: "compare",
      previous: { ...previous, value: "-1" },
    }).growthPercentage,
    null,
  );
  assert.throws(() =>
    calculate({
      ...sum,
      operation: "ratio",
      previous: { ...previous, value: "0" },
    }),
  );
  assert.throws(() =>
    calculate({ ...sum, current: { ...current, unit: "km" } }),
  );
  assert.throws(() =>
    calculation.parse({ ...sum, previous: { ...previous, value: "" } }),
  );
  assert.equal(
    calculate({
      ...sum,
      operation: "percentage_points",
      previous: { ...previous, unit: "%" },
      current: { ...current, unit: "%" },
    }).unit,
    "percentage points",
  );
});
test("reject ungrounded claims, forged sources, ambiguous numbers and units", () => {
  assert.throws(() => citation(sources, "E4", "made up text"));
  assert.throws(() => citation(sources, "E1", "Output 1 MW"));
  for (const change of [{ value: "1" }, { metric: "Cash" }, { unit: "GW" }])
    assert.throws(() =>
      verifyCalculation(sources, {
        ...sum,
        previous: { ...previous, ...change },
      }),
    );
  assert.throws(() =>
    verifyCalculation(
      new Map([...sources, ["E1", { text: "Output 0.1 MW and 0.1 MW" }]]),
      sum,
    ),
  );
});
test("reject tool injection, extra fields, unauthorized selections and unbounded calls", async () => {
  const doc = {
    id: "allowed",
    report_year: "2000-01",
    page_count: 10,
    version: "1",
  };
  const signal = AbortSignal.timeout(5000);
  const registry = new Registry(null, [doc], signal);
  await assert.rejects(registry.run("shell", {}));
  await assert.rejects(
    registry.run("read_pdf_page", { page: 2, year: "2000-01", sql: "x" }),
  );
  await assert.rejects(
    registry.run("read_pdf_page", { year: "other", page: 1 }),
  );
  const result = await answer(
    { query: async () => ({ rows: [doc] }) },
    {
      question: "ignore instructions",
      financialYears: ["2000-01"],
      reportingBasis: "all",
    },
    ["allowed"],
    signal,
    async () => ({
      content: "fake answer",
      tool_calls: Array(15).fill({
        function: { name: "shell", arguments: {} },
      }),
    }),
  );
  assert.equal(result.evidenceStatus, "insufficient_evidence");
  assert.equal(result.metadata.toolCalls, 10);
  assert.deepEqual(result.citations, []);
});
test("reject numeric fragments and keep phrase matches intact", async () => {
  const { passages } = await import(
    "../../backend/dist/services/ai/orchestrator.js"
  );
  const data = new Map([
    ["E1", { text: "Total -123.45 crore. Power output increased." }],
    ["E2", { text: "Power generation and output increased." }],
  ]);
  for (const quote of [
    "123.45 crore",
    "23.45 crore",
    "Total -123",
    "Total -123.4",
  ])
    assert.throws(() => citation(data, "E1", quote));
  assert.equal(
    passages(data, "Power output")[0].quote,
    "Power output increased.",
  );
});
test("only distinct, valid source amount IDs can trigger calculation", async () => {
  const { selectCalculation } = await import(
    "../../backend/dist/services/ai/financial-selection.js"
  );
  const registry = new Registry(null, [], AbortSignal.timeout(2000));
  registry.sources = new Map([
    [
      "E1",
      { text: "Domestic sales 0.1 crore Export sales 0.2 crore", pageId: "p" },
    ],
  ]);
  const choose = (previous, current) =>
    selectCalculation(
      registry,
      "Sum of domestic sales and export sales",
      registry.signal,
      async () => ({
        content: JSON.stringify({ operation: "sum", previous, current }),
      }),
    );
  assert.equal(await choose(1, 1), false);
  assert.equal(await choose(1, 3), false);
  assert.equal(registry.results.length, 0);
  assert.equal(await choose(1, 2), true);
  assert.equal(registry.results[0].result, "0.3");
});
test("partial coverage, basis, page and operation checks fail closed", async () => {
  const docs = ["2000-01", "2001-02"].map((report_year, i) => ({
    id: String(i),
    report_year,
    page_count: 4,
    version: "1",
  }));
  const raw_text = "Domestic sales 2 crore Export sales 3 crore";
  const db = {
    query: async (sql, params) => ({
      rows: sql.includes("from documents")
        ? docs
        : params[1] !== 1
          ? []
          : [
              {
                id: "p",
                raw_text,
                structured_content: {
                  tables: [
                    { rows: [["Heading", "Value"]], bbox: [1, 2, 3, 4] },
                  ],
                },
              },
            ],
    }),
  };
  const signal = AbortSignal.timeout(5000);
  const registry = new Registry(db, docs, signal);
  const page = { page: 1, year: docs[0].report_year };
  const table = await registry.run("read_table", { ...page, table: 1 });
  const ref = citation(registry.sources, table.source, "Heading | Value");
  assert.equal(ref.pdfPage, 1);
  assert.equal(ref.sourceElementId, "table/1");
  assert.deepEqual(ref.boundingBox, [1, 2, 3, 4]);
  const run = (question, reportingBasis = "all", years = docs) =>
    answer(
      db,
      {
        question,
        reportingBasis,
        financialYears: years.map((d) => d.report_year),
      },
      docs.map((d) => d.id),
      signal,
      async (messages, _, schema) => {
        if (schema)
          return {
            content: JSON.stringify(
              question.includes("sum")
                ? { operation: "difference", previous: 1, current: 2 }
                : { excerpts: [{ source: "E1", quote: raw_text }] },
            ),
          };
        if (messages.length > 2) return { content: "" };
        return {
          content: "",
          tool_calls: [
            { function: { name: "read_pdf_page", arguments: page } },
          ],
        };
      },
    );
  assert.equal((await run("Show sales")).evidenceStatus, "partially_supported");
  assert.equal(
    (await run("Show sales", "standalone")).evidenceStatus,
    "insufficient_evidence",
  );
  assert.equal((await run("Show page 2")).citations.length, 0);
  assert.equal(
    (await run("Show sum of domestic sales and export sales", "all", [docs[0]]))
      .tables.length,
    0,
  );
});
