import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readFile, readdir, mkdir } from "node:fs/promises";
const browser = await chromium.launch({ channel: "msedge" });
const p = await browser.newPage({ viewport: { width: 1120, height: 860 } });
const folders = new Map();
for (const d of await readdir("ingestion/data"))
  if (d.length === 64) {
    const dir = "ingestion/data/" + d;
    folders.set(
      JSON.parse(await readFile(dir + "/manifest.json", "utf8")).document_id,
      dir,
    );
  }
async function ask(q) {
  const start = Date.now();
  await p.getByLabel("Question", { exact: true }).fill(q);
  const response = p.waitForResponse((r) => r.url().endsWith("/api/chat"), {
    timeout: 245000,
  });
  await p.getByRole("button", { name: "Send", exact: true }).click();
  const r = await response;
  assert.equal(r.status(), 200);
  const body = await r.json();
  await p.locator("article").last().locator(".answer").waitFor();
  console.log(q, Date.now() - start, body.answer.slice(0, 220));
  return body;
}
async function check(body, year, metric) {
  assert.equal(body.evidenceStatus, "statement_match");
  assert.equal(body.citations.length, 2);
  for (const [i, c] of body.citations.entries()) {
    assert.equal(c.reportYear, year);
    const file =
      folders.get(c.documentId) +
      "/pages/" +
      String(c.pdfPage).padStart(5, "0") +
      ".json";
    const { text } = JSON.parse(await readFile(file, "utf8"));
    assert.ok(text.replace(/\s+/g, " ").includes(c.evidenceText));
    assert.match(c.evidenceText, metric);
    const line = body.answer.split("\n\n")[i];
    assert.ok(line.includes("[" + c.id + "]"));
    const amount = line.match(/₹([\d,.]+) crore/)[1];
    assert.equal(amount, c.evidenceText.split(" ").at(-2));
    assert.ok(
      text
        .toLowerCase()
        .includes(
          (i ? "consolidated" : "standalone") + " financial statements",
        ),
    );
  }
}
try {
  await mkdir("test-results", { recursive: true });
  await p.goto("http://127.0.0.1:5199/");
  await p.locator(".card").first().waitFor();
  const start = Date.now();
  const hello = await ask("Hi");
  assert.ok(Date.now() - start < 3000);
  assert.doesNotMatch(hello.answer, /the user|i should/i);
  assert.match(hello.answer, /reports are selected/i);
  assert.equal(hello.evidenceStatus, "conversation");
  assert.equal(hello.citations.length, 0);
  const revenue = await ask("what is the revenue of 2024-25?");
  await check(revenue, "2024-25", /Revenue From Operations/i);
  await p.locator(".cite").first().click();
  await p
    .locator('[data-page-number="' + revenue.citations[0].pdfPage + '"] canvas')
    .waitFor({ timeout: 60000 });
  await p.getByLabel("Close viewer").click();
  const invalid = await ask("what is the net profit of 2024-23?");
  assert.equal(invalid.evidenceStatus, "clarification");
  assert.equal(invalid.citations.length, 0);
  const corrected = await ask("2023-24");
  await check(corrected, "2023-24", /profit.*for the year/i);
  await p.screenshot({ path: "test-results/repaired-chat.png" });
  for (const year of ["2024-25", "2023-24", "2022-23"]) {
    await check(await ask("revenue " + year), year, /revenue from operations/i);
    await check(
      await ask("Net profit for FY " + year),
      year,
      /profit.*for the year/i,
    );
  }
  const partial = await ask("consolidated revenue FY25");
  assert.equal(partial.citations.length, 1);
  assert.match(partial.answer, /Consolidated/);
  const thanks = await ask("Thank you!");
  assert.equal(thanks.evidenceStatus, "conversation");
  assert.doesNotMatch(thanks.answer, /the user|i should|reports are selected/i);
  const casual = await ask("How are you?");
  assert.equal(casual.evidenceStatus, "conversation");
  assert.doesNotMatch(casual.answer, /the user|i should|reports are selected/i);
} finally {
  await browser.close();
}
