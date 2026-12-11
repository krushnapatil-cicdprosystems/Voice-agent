import { test } from "node:test";
import assert from "node:assert/strict";
import {
  matchedRows,
  supportedLines,
  loadVisual,
} from "../../backend/dist/services/verification/vision.js";
import { Registry } from "../../backend/dist/services/ai/tool-registry.js";
import { verifyCalculation } from "../../backend/dist/services/verification/evidence.js";
const cell = (text) => ({
  box: [1, 2, 3, 4],
  text,
  ocr: text,
  confidence: 0.95,
  matched: true,
});
test("table checks preserve columns and reject shifted, merged, uncertain or changed values", () => {
  const header = [cell("Location"), cell("Volume")];
  const rows = [
    header,
    [cell("Alpha"), cell("0.12")],
    [cell("Beta"), null],
    [cell("Gamma")],
    [cell("Delta"), { ...cell("2.4"), ocr: "24" }],
    [cell("E"), { ...cell("5"), confidence: 0.6 }],
  ];
  const data = { tables: [{ rows, box: [1, 2, 3, 4] }] };
  const matches = matchedRows(data, 1);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].text, "Location = Alpha | Volume = 0.12");
  header[0].matched = false;
  assert.equal(matchedRows(data, 1)[0].text, "Alpha | 0.12");
  assert.deepEqual(matchedRows(data, 2), []);
});
test("vision requires complete matching OCR lines and keeps punctuation and signs", () => {
  const data = {
    lines: [
      cell("Power output"),
      cell("-14.3%"),
      { ...cell("faint"), confidence: 0.51 },
    ],
  };
  assert.deepEqual(
    supportedLines(data, "Power output\n14.3%\nfaint").map((l) => l.text),
    ["Power output"],
  );
  assert.deepEqual(supportedLines(data, "Power output increased"), []);
  assert.deepEqual(supportedLines(data, "-143%"), []);
});
test("visual tools reject invalid paths, unauthorized years and unsupported calculations", async () => {
  const signal = AbortSignal.timeout(1000);
  await assert.rejects(loadVisual("../report", 1, signal));
  const reg = new Registry(null, [], signal);
  await assert.rejects(reg.run("verify_visual", { year: "2000-01", page: 1 }));
  await assert.rejects(
    reg.run("verify_table", { year: "2000-01", page: 1, table: 0 }),
  );
  const amount = { source: "E1", metric: "Power", value: "2", unit: "MW" };
  const sources = new Map([
    ["E1", { text: "Power 2 MW", verification: "ocr_only" }],
    ["E2", { text: "Power 3 MW" }],
  ]);
  assert.throws(
    () =>
      verifyCalculation(sources, {
        operation: "sum",
        previous: amount,
        current: { ...amount, value: "3", source: "E2" },
      }),
    /inline evidence/,
  );
});
