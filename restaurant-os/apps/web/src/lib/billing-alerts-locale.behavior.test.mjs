import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();
const { default: i18n, initI18n, setAppLanguage, withLocalePart } = await import("../i18n/index.ts");
const catalogs = {};
for (const locale of ["pt-BR", "en-US"]) {
  catalogs[locale] = {};
  for (const part of ["core", "billing", "alerts"]) {
    catalogs[locale][part] = (await import(part === "core" ? `../i18n/locales/${locale}.ts` : `../i18n/locales/parts/${locale}.${part}.ts`)).default;
  }
}
const leaves = (node, prefix = "") => Object.entries(node).flatMap(([key, value]) =>
  value && typeof value === "object" ? leaves(value, `${prefix}${key}.`) : [[`${prefix}${key}`, value]]);
const get = (node, path) => path.split(".").reduce((value, key) => value?.[key], node);
const source = ts.createSourceFile("dashboard.tsx", readFileSync(new URL("../pages/OperationalDashboard.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function configuredPart(name) {
  let result;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) {
      const lazy = node.initializer;
      assert.ok(ts.isCallExpression(lazy));
      const localized = lazy.arguments[0];
      assert.ok(ts.isCallExpression(localized));
      assert.equal(localized.expression.getText(source), "withLocalePart");
      assert.ok(ts.isStringLiteral(localized.arguments[0]));
      result = localized.arguments[0].text;
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(result, `${name} must load its own catalog before rendering`);
  return result;
}

test("account and alert parts preserve PT/EN key parity while shared consumers keep core text", () => {
  for (const part of ["billing", "alerts"]) {
    assert.deepEqual(leaves(catalogs["pt-BR"][part]).map(([key]) => key), leaves(catalogs["en-US"][part]).map(([key]) => key));
    for (const locale of ["pt-BR", "en-US"]) {
      const core = catalogs[locale].core;
      for (const [key] of leaves(catalogs[locale][part])) assert.equal(get(core, key), undefined, `${locale}:${key} must not remain in initial payload`);
      for (const key of ["billing.detail.loading", "billing.status.open", "billing.paymentMethod.cash", "billing.paymentMethod.pixExternal", "alerts.bell.aria", "alerts.control.refresh", "alerts.refundDeadLetter.redrive", "alerts.toasts.refundRedriven"]) {
        assert.equal(typeof get(core, key), "string", `${locale}:${key} is used outside the route`);
      }
      assert.ok(Object.keys(core.billing.paymentMethod).length > 0);
      for (const branch of ["severity", "status", "module"]) assert.ok(Object.keys(core.alerts[branch]).length > 0);
    }
  }
});

test("moved branches have no source consumers outside their route components", () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const errors = [];
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(ts|tsx|js)$/.test(entry.name) || /\.d\.ts$/.test(entry.name)) continue;
    const file = join(entry.parentPath ?? entry.path, entry.name);
    const local = relative(root, file).replaceAll("\\", "/");
    if (local.startsWith("i18n/")) continue;
    const text = readFileSync(file, "utf8");
    for (const part of ["billing", "alerts"]) {
      if (local.startsWith(`components/${part}/`)) continue;
      for (const branch of Object.keys(catalogs["pt-BR"][part][part])) {
        const pattern = new RegExp('["\'`]'+part+'\\.'+branch+'\\.([^"\'`\\s]+)', 'g');
        for (const match of text.matchAll(pattern)) {
          if (part === "billing" && branch === "detail" && match[1] === "loading") continue;
          errors.push(`${local}: ${part}.${branch}.${match[1]}`);
        }
      }
    }
  }
  assert.deepEqual(errors, []);
});

test("actual route declarations wait for catalog and module, then survive live language switching", async () => {
  await initI18n();
  assert.equal(i18n.exists("billing.hero.title"), false);
  assert.equal(i18n.exists("alerts.center.restrictedBody"), false);
  assert.equal(i18n.exists("alerts.bell.aria"), true);
  for (const [component, part] of [["BillingCenter", "billing"], ["AlertsCenter", "alerts"]]) {
    assert.equal(configuredPart(component), part);
    let release;
    const moduleReady = new Promise(done => { release = done; });
    let resolved = false;
    const module = { name: component };
    const pending = withLocalePart(configuredPart(component), async () => { await moduleReady; return module; })().then(value => { resolved = true; return value; });
    await Promise.resolve();
    assert.equal(resolved, false, "the route cannot mount before its loader finishes");
    release();
    assert.equal(await pending, module);
    for (const [key, value] of leaves(catalogs["pt-BR"][part])) assert.equal(i18n.getResource("pt-BR", "translation", key), value, key);
  }
  for (const locale of ["en-US", "pt-BR"]) {
    await setAppLanguage(locale);
    for (const part of ["billing", "alerts"]) for (const [key, value] of leaves(catalogs[locale][part])) {
      assert.equal(i18n.getResource(locale, "translation", key), value, `${locale}:${key}`);
    }
  }
});
