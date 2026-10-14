import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(
  process.env.PLAYWRIGHT_MODULE_PATH || "playwright",
);
const html = await readFile(
  "artifacts/agency-evolution/help-review/index.html",
);
const output = resolve("artifacts/agency-evolution/help-review/browser");
await mkdir(output, { recursive: true });
const server = createServer((req, res) => {
  if (req.url !== "/") {
    res.writeHead(404).end();
    return;
  }
  res
    .writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    })
    .end(html);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  headless: true,
  ...(process.env.AGENCY_CHROMIUM_BIN
    ? { executablePath: process.env.AGENCY_CHROMIUM_BIN }
    : {}),
});
const report = {
  schema: 1,
  observedAt: new Date().toISOString(),
  node: process.version,
  os: process.platform,
  browser: browser.version(),
  htmlSha256: createHash("sha256").update(html).digest("hex"),
  checks: [],
  errors: [],
  blockedExternalRequests: 0,
  externalResponses: 0,
  blockedOrigins: [],
  limits: [
    "Synthetic reviewer and blocked result, not domain approval or a session with a human participant.",
    "Chromium Windows with touch emulation, not iOS or physical hardware.",
    "All off-origin requests are intercepted and aborted, including any requests added by host software; blocked attempts are reported separately from responses.",
  ],
};
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      hasTouch: width === 390,
      reducedMotion: "reduce",
      serviceWorkers: "block",
      acceptDownloads: true,
    });
    await context.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === origin)
        return route.continue();
      report.blockedExternalRequests++;
      report.blockedOrigins.push(new URL(route.request().url()).origin);
      return route.abort();
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => report.errors.push(error.message));
    page.on("response", (response) => {
      if (new URL(response.url()).origin !== origin) report.externalResponses++;
    });
    await page.goto(origin);
    await page.locator("#pages button").first().waitFor();
    assert.equal(await page.locator("#pages button").count(), 30);
    assert.ok(await page.locator("#content").textContent());
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    );
    assert.ok(overflow <= 1, `overflow ${width}: ${overflow}`);
    await page.screenshot({ path: resolve(output, `${width}.png`) });
    await page.locator("#search").fill("caixa");
    assert.ok((await page.locator("#pages button").count()) > 0);
    await page.locator("#pages button").first().click();
    await page.locator('[name="reviewer"]').fill("QA sintético local");
    await page.locator('[name="role"]').fill("Teste do formulário");
    await page
      .locator('[name="environment"]')
      .fill("Fixture local sem dados reais");
    await page
      .locator('[name="evidence"]')
      .fill("check-help-review-browser.mjs");
    await page.locator('[name="result"]').selectOption("blocked");
    await page
      .locator('[name="notes"]')
      .fill("Teste mecânico: não constitui revisão humana de procedimentos.");
    const waitDownload = page.waitForEvent("download");
    await page.locator('button[type="submit"]').click();
    const download = await waitDownload;
    const file = resolve(output, `synthetic-blocked-${width}.json`);
    await download.saveAs(file);
    const receipt = JSON.parse(await readFile(file, "utf8"));
    assert.equal(receipt.approval, "PENDING_DOMAIN_REVIEW");
    assert.equal(receipt.result, "blocked");
    report.checks.push({
      width,
      overflow,
      pages: 30,
      filter: "pass",
      blockedReceipt: receipt.approval,
    });
    await context.close();
  }
  assert.equal(report.errors.length, 0);
  assert.equal(report.externalResponses, 0);
  report.passed = true;
} finally {
  await writeFile(
    resolve(output, "receipt.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
console.log(
  JSON.stringify({
    passed: report.passed,
    checks: report.checks.length,
    runtimeErrors: report.errors.length,
    blockedExternalRequests: report.blockedExternalRequests,
    externalResponses: report.externalResponses,
  }),
);
