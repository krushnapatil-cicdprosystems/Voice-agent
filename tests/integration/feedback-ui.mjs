import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "msedge",
});
const page = await browser.newPage({ viewport: { width: 1140, height: 850 } });
const base = "http://127.0.0.1:5199/";
const last = page.locator("article").last();
async function ask(question) {
  await page.getByLabel("Question", { exact: true }).fill(question);
  const response = page.waitForResponse((r) => r.url().endsWith("/api/chat"), {
    timeout: 250000,
  });
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const r = await response;
  assert.equal(r.status(), 200);
  const body = await r.json();
  console.log(body.memory, body.evidenceStatus, body.metadata);
  await last.locator(".feedback").waitFor({ timeout: 5000 });
  assert.ok(body.answerId);
  return body;
}
async function vote(name, expected) {
  const response = page.waitForResponse((r) =>
    r.url().endsWith("/api/feedback"),
  );
  await last.getByRole("button", { name, exact: true }).click();
  const r = await response;
  assert.equal(r.status(), 200);
  assert.equal((await r.json()).vote, expected);
  await last
    .getByText(
      expected === 1
        ? "Marked helpful"
        : expected === -1
          ? "Marked for a fresh lookup"
          : "Rating removed",
      { exact: true },
    )
    .waitFor();
}
try {
  await mkdir("test-results", { recursive: true });
  await page.goto(base);
  await page.locator(".card").first().waitFor();
  assert.equal(
    (
      await page.request.post(base + "api/feedback", { data: { vote: 1 } })
    ).status(),
    403,
  );
  const q = "Show me the revenue from operations for FY 2024-25";
  const first = await ask(q);
  const repeated = await ask(q);
  assert.equal(repeated.memory, "reused");
  assert.deepEqual(repeated.citations, first.citations);
  await vote("Not helpful", -1);
  const fresh = await ask(q);
  assert.equal(fresh.memory, "rechecked");
  assert.ok(fresh.metadata.tools.includes("read_financial_statements"));
  await vote("Helpful", 1);
  await vote("Helpful", null);
  await page
    .locator("article")
    .nth(1)
    .getByRole("button", { name: "Not helpful", exact: true })
    .click();
  await page.locator("article").nth(1).getByText("Rating removed").waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = await ask(q);
  assert.equal(mobile.memory, "reused");
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await page.screenshot({ path: "test-results/feedback-mobile.png" });
  await page.setViewportSize({ width: 1140, height: 850 });
  await page.reload();
  await page.locator(".card").first().waitFor();
  const quote =
    "On physical PDF page 20 of 2023-24, what is the name of the FIM Category 2 racing fuel? Quote the sentence.";
  const result = await ask(quote);
  assert.match(result.answer, /STORM/i);
  await vote("Helpful", 1);
  await page.reload();
  await page.locator(".card").first().waitFor();
  const reused = await ask(quote);
  assert.equal(reused.memory, "reused");
  assert.equal(reused.answer, result.answer);
  await page.screenshot({ path: "test-results/feedback-desktop.png" });
  const status = await page.evaluate(
    async (answerId) =>
      (
        await fetch("/api/feedback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ answerId, vote: null }),
        })
      ).status,
    result.answerId,
  );
  assert.equal(status, 200);
  console.log("feedback browser checks passed");
} finally {
  await browser.close();
}
