import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadComponent, mount, React } from "../apps/web/src/lib/test-support/component-harness.mjs";
import { printCorpus, qrFixture } from "./fixtures/agency-print-corpus.mjs";

// Execute product templates and styles, not a parallel PDF implementation.
// Native print dialogs, physical cutters and ESC/POS transports are excluded.
const webRequire = createRequire(resolve("apps/web/package.json"));
const require = createRequire(import.meta.url);
const { renderToStaticMarkup } = webRequire("react-dom/server");
const i18n = webRequire("i18next").createInstance();
await i18n.init({ lng: "pt-BR", fallbackLng: "pt-BR", interpolation: { escapeValue: false }, resources: { "pt-BR": { translation: { ...loadComponent("i18n/locales/pt-BR.ts").default, ...loadComponent("i18n/locales/parts/pt-BR.storefrontV5.ts").default } } } });
const t = i18n.t.bind(i18n);
const formatting = loadComponent("ui/formatters.ts", { "../i18n": { __esModule: true, default: i18n } });
formatting.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const stubs = { "react-i18next": { useTranslation: () => ({ t }) }, "../../i18n": { __esModule: true, default: i18n }, "../../ui/formatters": formatting, "../../lib/section-portals": { useSectionPortalTarget: () => document.body }, "../../ui/dialog-lifecycle": { useDialogLifecycle: () => undefined } };
const { DocumentPreviewModal } = loadComponent("components/documents/DocumentPreviewModal.tsx", stubs);
const { TableQrPrintDocument } = loadComponent("components/documents/TableQrPrintDocument.tsx", stubs);
const makeQr = webRequire("qrcode-generator");
const code = makeQr(0, "M");
const qrPayload = `${qrFixture.publicLink}#mesa=${encodeURIComponent(qrFixture.token)}`;
code.addData(qrPayload); code.make();
const output = resolve(process.env.AGENCY_PDF_OUTPUT || "artifacts/agency-evolution/ux/pdf");
await mkdir(output, { recursive: true });
const cssFiles = ["design-system/v2/tokens.css", "styles.css", "design-system/v2/design-100.css", "documents.print.css", "components/settings/storefront/storefront-panels.css"];
const sheets = await Promise.all(cssFiles.map(f => readFile(`apps/web/src/${f}`, "utf8")));
const hash = v => createHash("sha256").update(v).digest("hex");
const fixtures = [...printCorpus, { id: "table-qr", qr: true }];
const selected = process.env.AGENCY_PDF_CASES ? fixtures.filter(f => process.env.AGENCY_PDF_CASES.split(",").includes(f.id)) : fixtures;
const report = { schema: 1, startedAt: new Date().toISOString(), node: process.version, platform: process.platform, head: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(), trackedPatchSha256: hash(execFileSync("git", ["diff", "--binary", "HEAD"], { maxBuffer: 64000000 })), css: cssFiles.map((name, i) => ({ name, sha256: hash(sheets[i]) })), cases: [], limits: ["Synthetic fixtures; real React document templates and CSS, no authenticated API or fiscal service.", "Chromium PDF on Windows is not a physical 80mm printer/cutter, ESC/POS, browser print dialog or macOS/iOS proof.", "80mm x297mm is the test paper; 58mm is not a supported DocumentLayout. No PDF/UA or PDF/A claim.", "Screen theme selected on html. System fallback fonts are recorded after document.fonts.ready; no external fonts fetched."] };
const browser = await require(process.env.PLAYWRIGHT_MODULE_PATH || "playwright").chromium.launch({ executablePath: process.env.AGENCY_CHROMIUM_BIN, headless: true });
report.browser = browser.version();
try {
  for (const fixture of selected) for (const theme of (process.env.AGENCY_PDF_THEMES || "light,dark").split(",")) {
    const id = `${fixture.id}-${theme}`;
    const widthMm = fixture.envelope?.layout === "thermal-80mm" ? 80 : 210;
    let html;
    if (fixture.qr) html = renderToStaticMarkup(React.createElement(TableQrPrintDocument, { ...qrFixture, qr: code.createDataURL(8, 4) }));
    else {
      const mounted = await mount(DocumentPreviewModal, { envelope: fixture.envelope, reprint: true, onPrint() {}, onClose() {} });
      html = document.querySelector(".doc-modal-backdrop").outerHTML;
      await mounted.unmount();
    }
    const context = await browser.newContext({ viewport: { width: Math.round(widthMm / 25.4 * 96), height: 1123 }, colorScheme: theme, locale: "pt-BR" });
    await context.route("**/*", route => route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.setContent(`<!doctype html><html lang="pt-BR" data-theme="${theme}"><head><meta charset="utf-8"><style>${sheets.join("\n")}</style></head><body class="${fixture.qr ? "" : "printing-document"}">${html}</body></html>`);
    await page.emulateMedia({ media: "print" });
    await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map(i => i.decode())); });
    const metrics = await page.evaluate(() => {
      const root = document.querySelector(".print-area, .sfx-qrprint");
      const rect = root.getBoundingClientRect();
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const texts = []; let node;
      while ((node = walker.nextNode())) if (node.textContent.trim()) texts.push(node.textContent);
      const overflow = [...root.querySelectorAll("*")].filter(n => n.children.length === 0).flatMap(n => { const r = n.getBoundingClientRect(); return r.right > rect.right + 1 || r.left < rect.left - 1 ? [{ tag: n.tagName, class: n.className, text: n.textContent.slice(0, 80), x: r.x, right: r.right }] : []; });
      return { textNodes: texts, width: rect.width, height: rect.height, overflow, color: getComputedStyle(root).color, background: getComputedStyle(root).backgroundColor, fontFamily: getComputedStyle(root).fontFamily, fontsStatus: document.fonts.status };
    });
    const pdf = resolve(output, `${id}.pdf`);
    await page.pdf({ path: pdf, width: `${widthMm}mm`, height: "297mm", printBackground: true, preferCSSPageSize: true, displayHeaderFooter: false });
    await writeFile(resolve(output, `${id}.html`), await page.content());
    report.cases.push({ id, fixture: fixture.id, theme, widthMm, pdf, sha256: hash(await readFile(pdf)), itemCount: fixture.itemCount ?? 0, expectedText: metrics.textNodes, expectedQr: fixture.qr ? qrPayload : null, metrics: { ...metrics, textNodes: undefined }, errors });
    console.log(`${id}: PDF; ${metrics.overflow.length} DOM overflow candidates`);
    await context.close();
  }
} finally {
  report.finishedAt = new Date().toISOString();
  await writeFile(resolve(output, "receipt.json"), JSON.stringify(report, null, 2));
  await browser.close();
}
assert.ok(report.cases.length > 0);
assert.equal(report.cases.flatMap(c => c.errors).length, 0);
assert.equal(report.cases.flatMap(c => c.metrics.overflow).length, 0, "print content exceeds the printable document width");
