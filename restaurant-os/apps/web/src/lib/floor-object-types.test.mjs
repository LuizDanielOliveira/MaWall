import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Contrato lido direto das fontes (padrão do repo): o front não importa o DTO
// da API, então a única forma de garantir que as duas listas canônicas não
// divirjam é comparar o código-fonte dos dois lados.
const [dtoSource, webTypesSource, canvasSource, errorsSource] =
  await Promise.all([
    readFile(
      new URL(
        "../../../../services/api/src/floor-maps/dto/floor-object.dto.ts",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../components/floor-map/floor-object-types.ts",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL("../components/floor-map/FloorMapCanvas.tsx", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../components/floor-map/floor-errors.ts", import.meta.url),
      "utf8",
    ),
  ]);

function extractCanonicalList(source, label) {
  const match = source.match(
    /FLOOR_OBJECT_TYPES\s*=\s*\[([\s\S]*?)\]\s*as const/,
  );
  assert.ok(match, `${label}: lista FLOOR_OBJECT_TYPES não encontrada`);
  return [...match[1].matchAll(/['"]([a-z_]+)['"]/g)].map((entry) => entry[1]);
}

function extractAliases(source) {
  const match = source.match(
    /LEGACY_FLOOR_TYPE_ALIASES[^=]*=\s*\{([\s\S]*?)\}/,
  );
  assert.ok(match, "LEGACY_FLOOR_TYPE_ALIASES não encontrado no módulo web");
  const aliases = {};
  for (const entry of match[1].matchAll(
    /(?:^|\s|,)["']?([a-z_]+)["']?\s*:\s*['"]([a-z_]+)['"]/g,
  )) {
    aliases[entry[1]] = entry[2];
  }
  return aliases;
}

const apiList = extractCanonicalList(dtoSource, "DTO da API");
const webList = extractCanonicalList(webTypesSource, "módulo web");
const aliases = extractAliases(webTypesSource);
const canonical = new Set(webList);

test("web e API compartilham exatamente a mesma lista canônica de tipos", () => {
  assert.ok(apiList.length > 0, "lista da API vazia");
  assert.deepEqual(webList, apiList);
  // A ordem alfabética é parte do contrato (facilita o diff das duas fontes).
  assert.deepEqual(apiList, [...apiList].sort());
  // Sem duplicatas.
  assert.equal(new Set(apiList).size, apiList.length);
});

test("todo alias legado aponta para um tipo canônico e nunca colide com um", () => {
  assert.ok(Object.keys(aliases).length > 0, "nenhum alias extraído");
  for (const [from, to] of Object.entries(aliases)) {
    assert.ok(
      canonical.has(to),
      `alias "${from}" aponta para "${to}", que não é canônico`,
    );
    assert.ok(
      !canonical.has(from),
      `alias "${from}" colide com um tipo canônico`,
    );
  }
  // Mapeamentos dos quais o wiring da UI depende explicitamente.
  assert.equal(aliases.waiting, "waiting_area");
  assert.equal(aliases.decor, "decoration");
});

test("FloorMapCanvas só referencia tipos canônicos ou aliases conhecidos", () => {
  const referenced = new Set();
  // Itens da biblioteca do editor e literais `type: "x"` avulsos.
  for (const entry of canvasSource.matchAll(/\btype:\s*"([a-z_-]+)"/g)) {
    referenced.add(entry[1]);
  }
  // Comparações de tipo em renderização/sinais.
  for (const entry of canvasSource.matchAll(
    /\btype\s*[!=]==?\s*"([a-z_-]+)"/g,
  )) {
    referenced.add(entry[1]);
  }
  assert.ok(referenced.size > 0, "nenhuma string de tipo extraída do canvas");

  const unknownTypes = [...referenced].filter(
    (type) => !canonical.has(type) && !(type in aliases),
  );
  assert.deepEqual(
    unknownTypes,
    [],
    `FloorMapCanvas usa tipos fora do contrato: ${unknownTypes.join(", ")}`,
  );
});

test("normalização preserva o objeto: fallback decoration + originalType auditável", () => {
  assert.match(webTypesSource, /normalizeFloorObjectType/);
  assert.match(webTypesSource, /normalizeFloorObjectsForSave/);
  // Desconhecido nunca é descartado — vira decoration sinalizado.
  assert.match(
    webTypesSource,
    /type:\s*"decoration",\s*changed:\s*true,\s*unknown:\s*true/,
  );
  // O tipo original sobrevive em metadata.originalType quando há mudança.
  assert.match(webTypesSource, /metadata\.originalType/);
});

test("tradutor de erros nunca expõe o texto cru do class-validator", () => {
  assert.match(errorsSource, /describeFloorSaveError/);
  // Detecta a validação de tipo, o conflito de versão e a sessão expirada.
  assert.match(errorsSource, /must be one of/);
  assert.match(errorsSource, /FLOOR_MAP_VERSION_CONFLICT/);
  assert.match(errorsSource, /401/);
  // O texto técnico fica isolado no campo `technical`.
  assert.match(errorsSource, /technical\s*=\s*String\(error\)/);
});
