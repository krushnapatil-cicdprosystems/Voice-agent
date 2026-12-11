import test from "node:test";
import assert from "node:assert/strict";
import {
  resolveQuestion,
  conversational,
} from "../../backend/dist/services/ai/intent.js";
import {
  parseStatement,
  requestedMetrics,
  statementAnswer,
} from "../../backend/dist/services/finance/statements.js";
const years = ["2024-25", "2023-24", "2022-23"];
test("greetings stay separate from report questions", () => {
  assert.ok(conversational("Hi!"));
  assert.ok(conversational("Hello, how are you?"));
  assert.ok(!conversational("Hello what was net profit?"));
});
test("honour explicit fiscal years, correct invalid ranges without guessing", () => {
  assert.deepEqual(resolveQuestion("revenue FY2024–25", years).years, [
    years[0],
  ]);
  assert.deepEqual(resolveQuestion("revenue in FY24", years).years, [years[1]]);
  assert.ok(resolveQuestion("what is the net profit of 2024-23?", years).error);
  assert.ok(resolveQuestion("Revenue 2022-23", [years[0]]).error);
  const corrected = resolveQuestion(
    "2023-24",
    years,
    "what is the net profit of 2024-23?",
  );
  assert.equal(
    requestedMetrics(corrected.question)[0].name,
    "Net profit for the year",
  );
  assert.deepEqual(corrected.years, ["2023-24"]);
  assert.equal(requestedMetrics("net profit margin 2023-24").length, 0);
  assert.equal(requestedMetrics("revenue growth in 2023-24").length, 0);
});
const sample = [
  "Standalone Financial Statements",
  "Statement of Profit and Loss for the Year Ended March 31, 2001",
  "(J in crore)",
  "Particulars Note No. 1999-2000 2000-01",
  "I. Revenue From Operations 2 12.50 19.24",
  "VII. Profit / (Loss) for the Year (V-VI) 1.23 (2.35)",
].join("\n");
test("read the named column, preserve signs and reject ambiguous units, periods and duplicates", async () => {
  const parsed = parseStatement(sample, "2000-01");
  assert.deepEqual(
    parsed.entries.map((e) => e.value),
    ["19.24", "-2.35"],
  );
  assert.equal(
    parseStatement(sample.replace("crore", "million"), "2000-01"),
    undefined,
  );
  assert.equal(
    parseStatement(sample.replace("1999-2000", "2000-01"), "2000-01"),
    undefined,
  );
  const page = {
    document_id: "doc",
    raw_text: sample,
    id: "p",
    physical_page: 7,
  };
  const report = { id: "doc", report_year: "2000-01", version: "1" };
  const query = (rows) =>
    statementAnswer(
      { query: async () => ({ rows }) },
      [report],
      "Revenue for 2000-01",
      "standalone",
    );
  assert.equal((await query([page, page])).citations.length, 0);
  assert.match((await query([page])).answer, /₹19\.24 crore/);
});
