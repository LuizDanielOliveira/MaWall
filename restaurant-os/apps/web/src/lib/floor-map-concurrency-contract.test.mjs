import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const [canvasSource, apiSource, updateDtoSource, serviceSource] =
  await Promise.all([
    readFile(
      new URL("../components/floor-map/FloorMapCanvas.tsx", import.meta.url),
      "utf8",
    ),
    readFile(new URL("./api.ts", import.meta.url), "utf8"),
    readFile(
      new URL(
        "../../../../services/api/src/floor-maps/dto/update-floor-map.dto.ts",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../../../../services/api/src/floor-maps/floor-maps.service.ts",
        import.meta.url,
      ),
      "utf8",
    ),
  ]);

test("floor layout saves carry the version read by the editor", () => {
  assert.match(
    apiSource,
    /type SaveFloorMapLayoutInput = \{[\s\S]*?expectedVersion: number/,
  );
  assert.equal(
    canvasSource.match(/expectedVersion: Number\(map\.version\)/g)?.length,
    2,
  );
});

test("the generic floor-map update exposes metadata only", () => {
  const inputType = apiSource.match(
    /type UpdateFloorMapInput = \{[\s\S]*?\n\};/,
  )?.[0];

  assert.ok(inputType);
  assert.match(inputType, /name\?: string/);
  assert.match(inputType, /isActive\?: boolean/);
  assert.doesNotMatch(inputType, /data/);
  assert.match(apiSource, /updateFloorMap\([\s\S]*?body: UpdateFloorMapInput/);

  const updateMethod = serviceSource.match(
    /async update\([\s\S]*?\n  async saveLayout\(/,
  )?.[0];
  assert.ok(updateMethod);
  assert.doesNotMatch(updateDtoSource, /\bdata\??:/);
  assert.doesNotMatch(updateMethod, /dto\.data|data\.data/);
});

test("a 409 reloads the winning map instead of silently overwriting it", () => {
  assert.match(canvasSource, /error instanceof ApiError/);
  assert.match(canvasSource, /error\.status !== 409/);
  assert.match(canvasSource, /FLOOR_MAP_VERSION_CONFLICT/);
  assert.match(canvasSource, /dirtyRef\.current = false/);
  assert.match(canvasSource, /await refreshMap\(\)/);
  assert.match(canvasSource, /floor\.canvas\.messages\.layoutConflict/);
});

test("table creation compensates if the layout save does not complete", () => {
  assert.match(canvasSource, /let createdTableId: string \| null = null/);
  assert.match(canvasSource, /createdTableId = table\.id/);
  assert.match(
    canvasSource,
    /if \(createdTableId\)[\s\S]*await api\.deleteTable\(token, createdTableId\)/,
  );
  assert.match(canvasSource, /floor\.canvas\.messages\.createRollbackError/);
});

test("layout migration preserves unknown map data and removes legacy geometry arrays", () => {
  assert.match(
    canvasSource,
    /\.\.\.floorMapDataWithoutLegacyGeometry\(map\.data\)/,
  );
  assert.equal(
    canvasSource.match(/floorMapDataWithoutLegacyGeometry\(map\.data\)/g)
      ?.length,
    2,
  );
  assert.match(canvasSource, /delete preserved\.objects/);
  assert.match(canvasSource, /delete preserved\.fixedObjects/);
});
