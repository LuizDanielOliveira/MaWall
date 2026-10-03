import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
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
// Os paineis da casa nova (R2) entram nas mesmas varreduras: gravar campo e
// inventar ponto focal nao mudam de regra por terem mudado de arquivo.
const panelFiles = readdirSync(new URL("../components/settings/storefront/panels/", import.meta.url)).filter((name) => name.endsWith(".tsx")).map((name) => `../components/settings/storefront/panels/${name}`);
// O ponto focal da CAPA virou campo do contrato (c3: `coverFocal` {x,y}
// inteiros 0-100, o DTO valida com IsInt/Min/Max). A regra continua de pe para
// o que NAO existe no servidor: logo nao tem foco, e coordenadas soltas
// (focalX/focalY) ou fracoes 0..1 seriam recusadas pelo whitelist do PUT.
test("only the cover focal point is persisted, as c3 integers 0-100", () => {
  for (const path of ["../components/settings/StorefrontIdentityBlock.tsx", "../components/settings/StorefrontPanel.tsx", ...panelFiles]) {
    const source = read(path); assert.doesNotMatch(source, /(?:onCommit|mutate)\(\{\s*(?:focalX|focalY|logoFocal)/);
  }
  const identity = read("../components/settings/StorefrontIdentityBlock.tsx");
  assert.match(identity, /coverFocal: \{ x: Math\.round\(x \* 100\), y: Math\.round\(y \* 100\) \}/);
  assert.ok(dtoKeys.has("coverFocal"), "coverFocal precisa estar no whitelist do PUT");
  assert.match(read("./store-media-upload.ts"), /context\.drawImage\(/);
});
test("every input field used by A1 is writable and translated in both lazy catalogs", () => {
  const keys = new Set(keysFor("StorefrontConfigInput"));
  // O catalogo da aba e dividido por dono (R2): os rotulos dos paineis de
  // operacao moram em `storefront-v5/ops.<locale>.ts`, mesclados no lazy.
  const catalogs = ["pt-BR", "en-US"].map((locale) => read(`../i18n/locales/parts/${locale}.storefrontV5.ts`) + "\n" + read(`../i18n/locales/parts/storefront-v5/ops.${locale}.ts`));
  for (const file of ["StorefrontIdentityBlock", "StorefrontVitrineBlock", "StorefrontScheduleBlock", "StorefrontTrackingBlock", "StorefrontPanel"]) {
    for (const [, field] of read(`../components/settings/${file}.tsx`).matchAll(/field="([A-Za-z]+)"/g)) {
      assert.ok(keys.has(field), `unwritable ${file}.${field}`);
      for (const catalog of catalogs) assert.ok(catalog.includes(`${field}:`) || catalog.includes(`"${field}":`), `missing label ${field}`);
    }
  }
  // Nos paineis, todo `field` (inclusive o da linha de interruptor) e uma
  // chave GRAVAVEL; o rotulo do catalogo e cobrado dos campos da v5, que o
  // tiram de `storefrontV5.fields` (a linha de interruptor recebe o rotulo
  // pronto, do catalogo de Configuracoes).
  for (const path of panelFiles) {
    const source = read(path);
    for (const [, field] of source.matchAll(/field="([A-Za-z]+)"/g)) assert.ok(keys.has(field), `unwritable ${path}.${field}`);
    for (const [, field] of source.matchAll(/<Storefront\w+Field\b[^>]*?field="([A-Za-z]+)"/g)) {
      for (const catalog of catalogs) assert.ok(catalog.includes(`${field}:`) || catalog.includes(`"${field}":`), `missing label ${field}`);
    }
  }
});
