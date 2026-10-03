// Playwright driver for the final prototype (playwright-core + the system Chrome; nothing is downloaded at run time).
// PW_CORE points at an installed playwright-core (the repo has none in node_modules).
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
export const PAGE = pathToFileURL(join(here, "..", "index.html")).href;
const req = createRequire(import.meta.url);
const core = process.env.PW_CORE || "C:/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad/pw/node_modules/playwright-core";
const { chromium } = req(core);
const exe = [process.env.CHROME_BIN, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].filter(Boolean).find(existsSync);

export async function open() {
  const browser = await chromium.launch({ executablePath: exe, headless: true, args: ["--allow-file-access-from-files", "--force-color-profile=srgb", "--hide-scrollbars"] });
  return browser;
}
export const SIZES = { 1440: { width: 1440, height: 900 }, 1280: { width: 1280, height: 800 }, 390: { width: 390, height: 844 } };
export async function pageAt(browser, size, opts = {}) {
  const ctx = await browser.newContext({ viewport: SIZES[size] || size, deviceScaleFactor: opts.dpr || 1, reducedMotion: "reduce", hasTouch: size === 390, isMobile: false });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.errors = errors;
  return page;
}
export async function go(page, hash) {
  await page.goto(PAGE + "#" + hash, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(260);
}
