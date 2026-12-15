import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import axe from "axe-core";

export async function checkBrowser(base) {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const failures = [];
    const marker = "local-canary-7263";
    page.on("pageerror", error => failures.push(error.message));
    await context.route("**/*", route => {
      const request = route.request();
      if (new URL(request.url()).origin !== base || request.method() !== "GET" ||
          (request.url() + JSON.stringify(request.headers()) + request.postData()).includes(marker)) {
        failures.push("Unexpected request");
        return route.abort();
      }
      return route.continue();
    });
    await page.goto(base);
    const search = page.getByRole("searchbox");
    const result = page.locator(".result");
    await page.getByRole("button", { name: "Next match" }).click();
    await result.getByText("Recovering a failed write").waitFor();
    for (const width of [1365, 390]) {
      await page.setViewportSize({ width, height: 820 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.evaluate(axe.source);
      const violations = await page.evaluate(async () => (await window.axe.run()).violations.map(v => v.id));
      assert.deepEqual(violations, []);
    }
    const picker = page.locator('input[type="file"]');
    await picker.setInputFiles({ name: marker + ".md", mimeType: "text/plain",
      buffer: Buffer.from("first\n\n" + marker + ' <img src="invalid">') });
    await page.getByText("Your files", { exact: true }).waitFor();
    await search.fill(marker);
    await result.getByText("Line 3").waitFor();
    assert.equal(await result.locator("img, a, script").count(), 0);
    await context.setOffline(true);
    await search.fill("first");
    await result.getByText("Line 1").waitFor();
    const storage = await page.evaluate(() => [location.search, location.hash, localStorage.length, sessionStorage.length]);
    assert.deepEqual(storage, ["", "", 0, 0]);
    assert.deepEqual(await context.cookies(), []);
    await page.locator(".finder").getByText("Clear files", { exact: true }).click();
    assert.ok(!(await page.content()).includes(marker));
    assert.deepEqual(failures, []);
    console.log("Chrome checked desktop and mobile accessibility, file privacy, safe rendering, offline search and clearing.");
  } finally {
    await browser.close();
  }
}
