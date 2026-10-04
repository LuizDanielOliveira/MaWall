/*
 * RODADA 3, AGENTE C — reaproveita a bancada `check-web-mac-intel-smoothness.mjs`
 * SEM copiar o codigo dela (mesma receita do b-lib.mjs): le o arquivo do
 * worktree, aponta o import do gate para o caminho absoluto e exporta as
 * funcoes internas. Uma diferenca: `R3C_CHROME_ARGS` (separados por espaco)
 * entra na linha de comando do Chrome — e assim que a medida roda com
 * `--use-angle=swiftshader --enable-unsafe-swiftshader`, para o custo de
 * GPU (rasterizar e compor) aparecer como CPU do processo da GPU.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const WORKTREE = process.env.R3_WORKTREE ?? "C:/Users/Luiz/Documents/GitHub/MaWall-perf3/restaurant-os";
const benchPath = join(WORKTREE, "scripts/check-web-mac-intel-smoothness.mjs");
const gateUrl = pathToFileURL(join(WORKTREE, "scripts/check-web-browser-quality.mjs")).href;

let source = readFileSync(benchPath, "utf8");
source = source.replace(
  'new URL("./check-web-browser-quality.mjs", import.meta.url).href',
  JSON.stringify(gateUrl),
);
const marker = '"--enable-gpu",';
if (!source.includes(marker)) throw new Error("bancada mudou: --enable-gpu nao encontrado");
source = source.replace(
  marker,
  `${marker} ...(process.env.R3C_CHROME_ARGS ? process.env.R3C_CHROME_ARGS.split(" ").filter(Boolean) : []),`,
);
source += `
export {
  SCREENS, openBrowser, closeBrowser, openTab, closeTab, openScreen,
  waitReady, waitFetchQuiet, evaluate, sleep, startTrace, stopTrace, mainThreadSelfTime,
  locate, clickAt, pressEscape, startCompressedPreview, stopPreview, availablePort, waitForHttp,
  framesDrawn, metrics, idlePhase, Cdp,
};
`;
const out = join(process.env.R3_SCRATCH ?? join(here, ".lib"), "c-bench-lib.mjs");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, source);
export const lib = await import(pathToFileURL(out).href);
