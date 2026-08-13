import assert from "node:assert/strict";
import { brotliCompressSync, constants } from "node:zlib";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const DIST = fileURLToPath(new URL("./dist/", import.meta.url));
const LIMITS = { js: 90 * 1024, css: 40 * 1024, fonts: 120 * 1024 };

function filesUnder(path) {
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = join(path, entry.name);
    return entry.isDirectory() ? filesUnder(child) : [child];
  });
}

test("bundle publico respeita budgets de JS, CSS e fontes", (context) => {
  if (!existsSync(DIST)) {
    if (process.env.MENU_ARTIFACT_REQUIRED === "1") {
      assert.fail("dist ausente depois da fase build-storefront");
    }
    context.skip("dist ausente; o gate de build mede o artefato gerado");
    return;
  }
  const files = filesUnder(DIST);
  const compressed = (extension) =>
    files
      .filter((file) => extname(file) === extension)
      .reduce(
        (sum, file) =>
          sum +
          brotliCompressSync(readFileSync(file), {
            params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
          }).byteLength,
        0,
      );
  const fontBytes = files
    .filter((file) => /\.(?:woff2?|ttf|otf)$/i.test(file))
    .reduce((sum, file) => sum + readFileSync(file).byteLength, 0);
  const js = compressed(".js");
  const css = compressed(".css");
  assert.ok(js <= LIMITS.js, `JS Brotli ${js} > ${LIMITS.js}`);
  assert.ok(css <= LIMITS.css, `CSS Brotli ${css} > ${LIMITS.css}`);
  assert.ok(fontBytes <= LIMITS.fonts, `fontes ${fontBytes} > ${LIMITS.fonts}`);
});
