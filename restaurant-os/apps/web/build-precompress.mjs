/**
 * BROTLI PRE-COMPRIMIDO NO BUILD (19/10/2026).
 *
 * Em producao quem serve o painel e o Caddy do Railpack (ver `Caddyfile`), e o
 * `encode` dele so fala gzip e zstd: o Caddy padrao nao traz codificador
 * brotli. Comprimir brotli na hora custaria CPU por requisicao; comprimir AQUI,
 * uma vez por build e no nivel maximo, custa so tempo de build. O Caddy entrega
 * o `.br` ao lado do arquivo com `file_server { precompressed br }` e cai no
 * `encode` (gzip/zstd) para quem nao aceita brotli.
 *
 * Medido no build de 19/10/2026: as 30 descidas do primeiro carregamento
 * (`index.html` + modulepreload) caem de 269 KiB em gzip para 228 KiB em brotli
 * 11 (-15%); o grafo inteiro que a instalacao do PWA baixa cai de 2,93 MiB para
 * 2,53 MiB. `apps/menu` ja servia brotli 11 (PERF-002); o painel nao.
 *
 * So `assets/` entra: o nome tem hash, entao o `.br` nunca descreve outro
 * conteudo. `index.html`, `sw.js` e o carimbo de release ficam de fora de
 * proposito; sao pequenos, sem hash, e o `encode` ja os comprime.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';

const compress = promisify(brotliCompress);

/** Mesmo piso do `serve.mjs`: abaixo disso o cabecalho come o ganho. */
export const PRECOMPRESS_MIN_BYTES = 1024;
export const PRECOMPRESS_PATTERN = /^assets\/[^/]+\.(?:js|css|svg|json)$/;

export async function brotliFile(path, raw) {
  const compressed = await compress(raw, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
      [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
      [constants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength,
    },
  });
  // Arquivo que nao encolhe nao ganha `.br`: o Caddy serve o original.
  if (compressed.byteLength >= raw.byteLength) return null;
  await writeFile(`${path}.br`, compressed);
  return compressed.byteLength;
}

/**
 * Comprime os arquivos de `assets/` do bundle ja gravado em `outDir`.
 * Devolve o total antes/depois para o log do build.
 */
export async function precompressBundle(outDir, fileNames) {
  const targets = fileNames.filter((fileName) => PRECOMPRESS_PATTERN.test(fileName));
  let raw = 0;
  let brotli = 0;
  let files = 0;
  await Promise.all(
    targets.map(async (fileName) => {
      const path = join(outDir, fileName);
      const content = await readFile(path);
      if (content.byteLength < PRECOMPRESS_MIN_BYTES) return;
      const size = await brotliFile(path, content);
      if (size === null) return;
      raw += content.byteLength;
      brotli += size;
      files += 1;
    }),
  );
  return { files, raw, brotli };
}

/** @returns {import('vite').Plugin} */
export function precompressAssetsPlugin() {
  return {
    name: 'precompress-brotli-assets',
    apply: 'build',
    async writeBundle(options, bundle) {
      if (!options.dir) return;
      const result = await precompressBundle(options.dir, Object.keys(bundle));
      this.info(
        `brotli: ${result.files} arquivos, ${(result.raw / 1024).toFixed(0)} KiB -> ${(result.brotli / 1024).toFixed(0)} KiB`,
      );
    },
  };
}
