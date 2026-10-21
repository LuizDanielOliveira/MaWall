import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { brotliDecompressSync } from "node:zlib";
import { precompressBundle } from "../../build-precompress.mjs";
import { createSpaServer } from "../../serve.mjs";

/*
 * O painel sai do build com `assets/*.br` em brotli 11 e o Caddy de producao
 * os entrega com `precompressed br` (o `encode` dele so fala gzip e zstd).
 * Aqui: o build so grava `.br` que encolhe e so para `assets/`, e o servidor
 * local entrega os mesmos bytes, respeitando `br;q=0`.
 */

const JS = `export const linhas = ${JSON.stringify(
  Array.from({ length: 400 }, (_, index) => `pedido-${index}-mesa-${index % 30}`),
)};\n`;

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "mawall-br-"));
  await mkdir(join(dir, "assets"));
  await writeFile(join(dir, "assets", "grande-abc123.js"), JS);
  await writeFile(join(dir, "assets", "pequeno-abc123.js"), "export{};\n");
  await writeFile(join(dir, "index.html"), `<!doctype html><title>x</title>${"<p>a</p>".repeat(400)}`);
  return dir;
}

test("o build grava .br so para assets/ que encolhem e passam do piso", async (t) => {
  const dir = await fixture();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const result = await precompressBundle(dir, [
    "assets/grande-abc123.js",
    "assets/pequeno-abc123.js",
    "index.html",
  ]);
  assert.equal(result.files, 1);
  const br = await readFile(join(dir, "assets", "grande-abc123.js.br"));
  assert.equal(brotliDecompressSync(br).toString(), JS);
  assert.ok(br.byteLength < Buffer.byteLength(JS) / 4);
  await assert.rejects(stat(join(dir, "assets", "pequeno-abc123.js.br")));
  await assert.rejects(stat(join(dir, "index.html.br")));
});

test("o serve.mjs entrega o .br do build e recusa brotli com q=0", async (t) => {
  const dir = await fixture();
  t.after(() => rm(dir, { recursive: true, force: true }));
  await precompressBundle(dir, ["assets/grande-abc123.js"]);
  const server = createSpaServer(dir);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/assets/grande-abc123.js`;
  const precompressed = await readFile(join(dir, "assets", "grande-abc123.js.br"));

  const brotli = await fetch(url, { headers: { "accept-encoding": "gzip, br" } });
  assert.equal(brotli.headers.get("content-encoding"), "br");
  assert.equal(Number(brotli.headers.get("content-length")), precompressed.byteLength);
  assert.equal(await brotli.text(), JS);

  const refused = await fetch(url, { headers: { "accept-encoding": "br;q=0, gzip" } });
  assert.equal(refused.headers.get("content-encoding"), "gzip");
  assert.equal(await refused.text(), JS);
});
