import { test } from "node:test";
import assert from "node:assert/strict";
import {
  boardAnswer,
  parseBoard,
} from "../../backend/dist/services/ai/board.js";
import { resolveQuestion } from "../../backend/dist/services/ai/intent.js";
const text =
  "As on 31.03.2001, the Board of the Company had 2 Directors\nName Designation Category Tenure as on\n1. Person One Chairman Whole-time Director 01.04.2000 1.00\n2. Person Two Director (Finance) Whole-time Director 01.04.2000 1.00";
test("ignore mismatched periods, incomplete grids and unrelated questions", async () => {
  assert.equal(parseBoard(text, "2000-01").members.length, 2);
  assert.equal(parseBoard(text, "2001-02"), undefined);
  assert.equal(
    parseBoard(text.replace("had 2", "had 3"), "2000-01"),
    undefined,
  );
  assert.equal(
    parseBoard(text.replace("2. Person", "4. Person"), "2000-01"),
    undefined,
  );
  assert.equal(
    await boardAnswer(null, [], "director remuneration for 2000-01"),
    undefined,
  );
});
test("repeat answers follow changed page evidence", async () => {
  const doc = { report_year: "2000-01", id: "a", page_count: 20, version: "1" };
  const page = { document_id: "a", id: "p", physical_page: 4, raw_text: text };
  const run = () =>
    boardAnswer(
      { query: async () => ({ rows: [page] }) },
      [doc],
      "who is the director of 2000-01?",
    );
  assert.match((await run()).answer, /Person One/);
  page.raw_text = text.replace("Person One", "Another Person");
  assert.match((await run()).answer, /Another Person/);
});
test("malformed starting year needs confirmation", () => {
  const q = "revenue of 20243-24";
  assert.match(
    resolveQuestion(q, ["2023-24"]).error,
    /Did you mean FY 2023-24/,
  );
  assert.match(resolveQuestion("2023-24", ["2023-24"], q).question, /revenue/);
});
