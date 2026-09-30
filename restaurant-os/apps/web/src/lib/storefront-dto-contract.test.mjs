import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const ts = createRequire(import.meta.url)("typescript");
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const dto = ts.createSourceFile("dto.ts", read("../../../../services/api/src/public-store/dto/update-storefront.dto.ts"), ts.ScriptTarget.Latest, true);
const client = ts.createSourceFile("api.ts", read("./api.ts"), ts.ScriptTarget.Latest, true);
const classDto = dto.statements.find((node) => ts.isClassDeclaration(node) && node.name?.text === "UpdateStorefrontDto");
const dtoKeys = new Set(classDto.members.filter(ts.isPropertyDeclaration).map((node) => node.name.getText(dto)));
function keysFor(name, seen = new Set()) {
  if (seen.has(name)) return []; seen.add(name);
  const node = client.statements.find((node) => ts.isTypeAliasDeclaration(node) && node.name.text === name);
  assert.ok(node, name);
  function extract(type) {
    if (ts.isTypeLiteralNode(type)) return type.members.filter(ts.isPropertySignature).map((node) => node.name.getText(client));
    if (ts.isIntersectionTypeNode(type)) return type.types.flatMap(extract);
    if (ts.isTypeReferenceNode(type)) return keysFor(type.typeName.getText(client), seen);
    throw Error("Unexpected storefront input type " + type.getText(client));
  }
  return extract(node.type);
}
test("every writable storefront client key exists in the server whitelist", () => {
  const keys = keysFor("StorefrontConfigInput"); assert.ok(keys.length >= 55, "old financial/defense fields and v5 fields must remain reachable");
  for (const key of keys) assert.ok(dtoKeys.has(key), `Unknown PUT property: ${key}`);
  for (const readonly of ["slug", "retiredSlugs", "funnel", "quoteQuota", "rating", "activeTableQrCount", "freeDeliveryAboveCents", "imageStorageActive"]) assert.ok(!keys.includes(readonly), `${readonly} is GET-only`);
});
test("the panel never invents a persisted focal point for logo or cover", () => {
  for (const path of ["../components/settings/StorefrontIdentityBlock.tsx", "../components/settings/StorefrontPanel.tsx"]) {
    const source = read(path); assert.doesNotMatch(source, /(?:onCommit|mutate)\(\{\s*(?:focalX|focalY|coverFocal)/);
  }
  assert.match(read("./store-media-upload.ts"), /context\.drawImage\(/);
});
test("every input field used by A1 is writable and translated in both lazy catalogs", () => {
  const keys = new Set(keysFor("StorefrontConfigInput"));
  const catalogs = ["pt-BR", "en-US"].map((locale) => read(`../i18n/locales/parts/${locale}.storefrontV5.ts`));
  for (const file of ["StorefrontIdentityBlock", "StorefrontVitrineBlock", "StorefrontScheduleBlock", "StorefrontTrackingBlock", "StorefrontPanel"]) {
    for (const [, field] of read(`../components/settings/${file}.tsx`).matchAll(/field="([A-Za-z]+)"/g)) {
      assert.ok(keys.has(field), `unwritable ${file}.${field}`);
      for (const catalog of catalogs) assert.ok(catalog.includes(`${field}:`) || catalog.includes(`"${field}":`), `missing label ${field}`);
    }
  }
});
