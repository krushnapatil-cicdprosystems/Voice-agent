import { spawn } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { once } from "node:events";
import { readFile, readdir } from "node:fs/promises";
import assert from "node:assert/strict";
const root = "ingestion/data/";
const read = async (f) => JSON.parse(await readFile(f, "utf8"));
const reports = new Map();
for (const name of await readdir(root))
  if (name.length === 64) {
    const m = await read(root + name + "/manifest.json");
    reports.set(m.report_year, m);
  }
const token = randomBytes(32).toString("hex");
const server = spawn(process.execPath, ["backend/dist/server.js"], {
  env: {
    ...process.env,
    PORT: "5198",
    CHAT_API_TOKEN: token,
    CHAT_DOCUMENT_IDS: [...reports.values()]
      .map((m) => m.document_id)
      .join(","),
  },
  stdio: ["ignore", "pipe", "inherit"],
});
const base = "http://127.0.0.1:5198/api";
const headers = {
  authorization: "Bearer " + token,
  "content-type": "application/json",
};
const ask = (year, question) =>
  fetch(base + "/chat", {
    method: "POST",
    headers,
    body: JSON.stringify({ financialYears: [year], question }),
  });
try {
  await Promise.race([
    once(server.stdout, "data"),
    once(server, "exit").then(() => {
      throw Error("Server exited");
    }),
  ]);
  assert.equal((await fetch(base + "/chat", { method: "POST" })).status, 401);
  assert.equal((await ask("bad", "test")).status, 400);
  assert.equal(
    (await (await ask("1900-01", "What was reported?")).json()).evidenceStatus,
    "insufficient_evidence",
  );
  const financial = await read(
    root + reports.get("2022-23").content_hash + "/pages/00032.json",
  );
  const amounts = ["Equity capital", "Retained earnings"].map((metric) => {
    const match = financial.text
      .split(metric)[1]
      .match(/^\s*J\s+([\d,]+)\s+Crore/);
    assert.ok(match);
    return BigInt(match[1].replaceAll(",", ""));
  });
  const expectedSum = new RegExp(
    "= " + (amounts[0] + amounts[1]).toString() + " crore",
    "i",
  );
  const tests = [
    [
      "2023-24",
      "On physical PDF page 20, what is the name of the FIM Category 2 racing fuel? Quote the sentence.",
      /STORM/i,
      20,
    ],
    [
      "2024-25",
      "On physical PDF page 40, what policy did IndianOil adopt to manage risks? Quote the sentence.",
      /enterprise risk management/i,
      40,
    ],
    [
      "2022-23",
      "On physical PDF page 20, which partner is named in the joint venture to develop SAF? Quote the sentence.",
      /Praj/i,
      20,
    ],
    [
      "2022-23",
      "On physical PDF page 32 calculate the sum of Equity capital and Retained earnings in Crore. Read the page and use calculate.",
      expectedSum,
      32,
    ],
    [
      "2023-24",
      "Search for STORM Ultimate Racing Fuel. Which category of race fuel was introduced? Quote the report.",
      /category 2/i,
      null,
    ],
  ];
  let failures = 0,
    executed = 0;
  for (const [year, question, pattern, page] of tests) {
    if (
      process.env.CHAT_TEST_CASE &&
      !question.includes(process.env.CHAT_TEST_CASE)
    )
      continue;
    executed++;
    const report = reports.get(year);
    const res = await ask(year, question);
    const result = await res.json();
    console.log(
      year,
      question.slice(0, 45),
      res.status,
      result.metadata,
      result.answer?.slice(0, 240),
    );
    try {
      assert.equal(res.status, 200);
      assert.match(result.answer, pattern);
      assert.ok(result.citations.length > 0);
      if (page) assert.ok(result.citations.some((c) => c.pdfPage === page));
      for (const c of result.citations) {
        assert.equal(c.documentId, report.document_id);
        const source = await read(
          root +
            report.content_hash +
            "/pages/" +
            String(c.pdfPage).padStart(5, "0") +
            ".json",
        );
        assert.ok(source.text.replace(/\s+/g, " ").includes(c.evidenceText));
        assert.ok(result.answer.includes("[" + c.id + "]"));
        assert.equal(
          c.url,
          "/api/reports/" + report.document_id + "/pdf#page=" + c.pdfPage,
        );
      }
      if (page === 20 || page === 40) {
        const pdf = await fetch(
          "http://127.0.0.1:5198" + result.citations[0].url,
          { headers },
        );
        assert.equal(pdf.status, 200);
        assert.equal(
          createHash("sha256")
            .update(Buffer.from(await pdf.arrayBuffer()))
            .digest("hex"),
          report.content_hash,
        );
      }
    } catch (e) {
      failures++;
      console.error(e.message.slice(0, 200));
    }
  }
  assert.equal(failures, 0);
  assert.ok(executed > 0, "No matching test");
  console.log(executed, "live chat cases passed");
} finally {
  server.kill();
}
