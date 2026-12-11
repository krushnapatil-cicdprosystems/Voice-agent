import assert from "node:assert/strict";
import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "msedge",
});
const page = await browser.newPage({ viewport: { width: 1100, height: 850 } });
async function ask(question) {
  await page.getByLabel("Question", { exact: true }).fill(question);
  const response = page.waitForResponse((r) => r.url().endsWith("/api/chat"));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const r = await response;
  assert.equal(r.status(), 200);
  const result = await r.json();
  await page.locator("article").last().locator(".answer").waitFor();
  console.log(question, result.evidenceStatus, result.answer.slice(0, 115));
  return result;
}
try {
  await page.goto("http://127.0.0.1:5199/");
  await page.locator(".card").first().waitFor();
  const prompt = "who is the director of 2023-24?";
  const first = await ask(prompt);
  assert.equal(first.citations[0].pdfPage, 155);
  assert.match(
    first.answer,
    /16 directors.*Shrikant Madhav Vaidya was Chairman/i,
  );
  assert.doesNotMatch(first.answer, /remuneration|audit committee/i);
  await page.getByLabel("Reporting basis").selectOption("consolidated");
  const repeated = await ask(prompt);
  assert.deepEqual(first.citations, repeated.citations);
  assert.equal(first.answer, repeated.answer);
  const finance = await ask("Finance");
  assert.match(finance.answer, /Anuj Jain/);
  assert.equal(finance.citations[0].reportYear, "2023-24");
  await mkdir("test-results", { recursive: true });
  await page.screenshot({ path: "test-results/board-answer.png" });
  await page.locator(".cite").last().click();
  await page
    .locator('[data-page-number="155"] canvas')
    .waitFor({ timeout: 60000 });
  await page.getByLabel("Close viewer").click();
  const typo = await ask("revenue of 20243-24");
  assert.equal(typo.evidenceStatus, "clarification");
  assert.equal(typo.citations.length, 0);
  const correction = await ask("2023-24");
  assert.equal(correction.evidenceStatus, "statement_match");
  assert.equal(correction.citations.length, 1);
  for (const year of ["2022-23", "2023-24", "2024-25"]) {
    const board = await ask("list all directors for " + year);
    assert.equal(board.evidenceStatus, "board_match");
    assert.ok(board.citations.every((c) => c.reportYear === year));
    assert.equal(
      board.answer.split("•").length,
      Number(board.answer.match(/had (\d+)/)[1]),
    );
  }
} finally {
  await browser.close();
}
