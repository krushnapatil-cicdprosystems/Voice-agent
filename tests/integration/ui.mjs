import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "msedge",
});
const p = await browser.newPage({ viewport: { width: 1366, height: 850 } });
const errors = [];
p.on("pageerror", (e) => {
  errors.push(e.message);
  console.error(e.message);
});
p.on("console", (e) => {
  if (e.type() === "error") console.log(e.text().slice(0, 200));
});
const btn = (name) => p.getByRole("button", { name, exact: true });
const click = (name) => btn(name).click();
const snap = (name) => p.screenshot({ path: "test-results/" + name + ".png" });
const rendered = async (page) => {
  const canvas = p.locator('[data-page-number="' + page + '"] canvas');
  await canvas.waitFor({ state: "visible", timeout: 60000 });
  await p.waitForFunction((page) => {
    const canvas = document.querySelector(
      '[data-page-number="' + page + '"] canvas',
    );
    return canvas?.style.visibility !== "hidden" && canvas?.width > 0;
  }, page);
};
try {
  await mkdir("test-results", { recursive: true });
  await p.goto("http://127.0.0.1:5199/");
  await p.locator(".card").first().waitFor();
  await p.waitForLoadState("networkidle");
  assert.equal(await p.locator(".card").count(), 3);
  await snap("desktop");
  await p.setViewportSize({ width: 390, height: 844 });
  await snap("mobile");
  assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
  assert.equal(
    (await p.request.get("http://127.0.0.1:5199/api/reports")).status(),
    403,
  );
  await p.locator(".pill").click();
  const option = p.locator(".options button").first();
  await option.click();
  assert.match(await p.locator(".pill").innerText(), /2 reports/);
  await option.click();
  await p.locator(".pill").click();
  await p.getByLabel("Reporting basis").selectOption("consolidated");
  await p.getByLabel("Reporting basis").selectOption("all");
  await p.locator(".card").first().click();
  await rendered(1);
  await p.getByLabel("PDF page", { exact: true }).fill("3");
  await p.getByLabel("PDF page", { exact: true }).press("Enter");
  await rendered(3);
  await click("Close viewer");
  console.log(
    "Layout, scope, basis, direct PDF navigation and origin check passed",
  );
  if (!process.argv.includes("--layout")) {
    for (const [year, question, pattern, page] of [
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
    ]) {
      const mobile = year === "2023-24";
      if (mobile) await click("Toggle sidebar");
      await click("New chat");
      if (mobile) await click("Toggle sidebar");
      const boxes = p.getByRole("checkbox");
      for (const box of await boxes.all()) {
        const label = box.locator("..");
        if (
          (await box.isChecked()) !== (await label.innerText()).includes(year)
        )
          await label.click();
      }
      if (mobile) await click("Close menu");
      await p.getByLabel("Question", { exact: true }).fill(question);
      const reply = p.waitForResponse((r) => r.url().endsWith("/api/chat"), {
        timeout: 255000,
      });
      await click("Send");
      const response = await reply;
      assert.equal(response.status(), 200);
      assert.deepEqual(response.request().postDataJSON().financialYears, [
        year,
      ]);
      assert.ok(!response.request().headers()["authorization"]);
      const result = await response.json();
      assert.match(await p.locator(".answer").innerText(), pattern);
      const c = result.citations[0];
      assert.equal(c.reportYear, year);
      assert.equal(c.pdfPage, page);
      await snap("answer-" + year);
      const pdf = p.waitForResponse(
        (r) => r.url().endsWith("/api/reports/" + c.documentId + "/pdf"),
        { timeout: 60000 },
      );
      await p.locator(".cite").first().click();
      assert.equal((await pdf).status(), 200);
      await rendered(page);
      await snap("source-" + year);
      await click("Next page");
      await rendered(page + 1);
      await click("Cited page " + page);
      await rendered(page);
      await click("Zoom in");
      await click("Close viewer");
      console.log(year, "answer and cited PDF page", page, "passed");
      if (mobile) await p.setViewportSize({ width: 1366, height: 850 });
    }
    assert.equal(await p.locator("nav button").count(), 3);
  }
  assert.deepEqual(errors, []);
} catch (e) {
  await snap("failure");
  throw e;
} finally {
  await browser.close();
}
