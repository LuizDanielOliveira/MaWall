import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * O TETO DE AI_MODE E DITO A QUEM TEM PERMISSAO.
 *
 * A unica frase de "so leitura" da escada de autonomia era disparada por
 * permissao (`!canManage`). O gerente com permissao via as chaves como se
 * pudessem agir e descobria o teto de release (`read-only`) pela recusa.
 */
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const autonomy = read("../components/brain/ShiftAutonomy.tsx");
const ptBR = read("../i18n/locales/parts/pt-BR.brain.ts");
const enUS = read("../i18n/locales/parts/en-US.brain.ts");

test("o aviso vem da capability do servidor, nunca de um default fechado", () => {
  assert.match(autonomy, /releaseCapabilityQueryPolicy\(flags, "AI_MODE", \["autonomous"\]\)/);
  assert.match(autonomy, /===\s*"unavailable"\s*\?\s*flags\.releaseCapabilities\.AI_MODE\s*:\s*null/);
  // e so para quem PODE mexer: quem nao pode ja tem a frase de permissao
  assert.match(autonomy, /\{canManage && aiModeCeiling && \(/);
  assert.match(autonomy, /data-ai-mode=\{aiModeCeiling\}/);
});

test("cada modo abaixo do teto tem a sua frase, nos dois catalogos", () => {
  for (const key of ["off", "shadow", "readOnly"]) {
    assert.match(autonomy, new RegExp(`shift\\.autonomy\\.ceiling\\.${key}`));
    for (const [name, source] of [["pt-BR", ptBR], ["en-US", enUS]]) {
      const block = source.slice(source.indexOf("      ceiling: {"), source.indexOf("      ceiling: {") + 1200);
      assert.match(block, new RegExp(`\\n        ${key}:`), `${name} shift.autonomy.ceiling.${key}`);
    }
  }
});
