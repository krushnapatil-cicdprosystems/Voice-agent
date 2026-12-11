import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "msedge",
});
const p = await browser.newPage({ viewport: { width: 1366, height: 850 } });
try {
  await mkdir("test-results", { recursive: true });
  await p.goto("http://127.0.0.1:5199/");
  await p.locator(".choice").first().waitFor();
  for (const label of await p.locator(".choice").all()) {
    if (!(await label.innerText()).includes("2022-23")) await label.click();
  }
  for (const [question, page, type] of [
    [
      "Verify table 2 on physical PDF page 159. Quote the complete row for Chairman.",
      159,
      "grid_ocr_headers",
    ],
    [
      "Visually verify the printed annual report title on physical PDF page 1. Quote the line containing the year.",
      1,
      "vision_ocr",
    ],
  ]) {
    await p.getByLabel("Question", { exact: true }).fill(question);
    const response = p.waitForResponse((r) => r.url().endsWith("/api/chat"), {
      timeout: 250000,
    });
    await p.getByRole("button", { name: "Send", exact: true }).click();
    const result = await (await response).json();
    console.log(
      result.metadata,
      result.evidenceStatus,
      result.citations?.map((c) => c.verification),
    );
    if (type === "grid_ocr_headers")
      assert.ok(
        result.citations.length === 1 &&
          result.citations[0].evidenceText.includes("Chairman"),
      );
    const citation = result.citations.find((c) => c.verification === type);
    assert.equal(citation?.pdfPage, page);
    assert.equal(citation.reportYear, "2022-23");
    await p.locator("article").last().locator(".cite").first().click();
    await p
      .locator('[data-page-number="' + page + '"] canvas')
      .waitFor({ state: "visible", timeout: 60000 });
    const hit = p.locator(".visual-hit");
    await hit.waitFor();
    const box = await hit.boundingBox();
    assert.ok(
      box.width > 0 && box.height > 0 && box.y < 850 && box.y + box.height > 0,
    );
    await p.screenshot({ path: "test-results/verified-" + page + ".png" });
    await p.getByLabel("Close viewer").click();
  }
} finally {
  await browser.close();
}
