/*
 * RODADA 3, AGENTE B — reaproveita a bancada `check-web-mac-intel-smoothness.mjs`
 * SEM copiar o codigo dela: le o arquivo do worktree, aponta o import do gate
 * para o caminho absoluto e exporta as funcoes internas (abrir aba com o Mac
 * Intel emulado, fixtures do turno cheio, trace). Assim a medicao do estilo
 * usa exatamente o mesmo proxi do Mac que o orcamento.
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
source += `
export {
  SCREENS, SWITCH_ORDER, openBrowser, closeBrowser, openTab, closeTab, openScreen,
  waitReady, waitFetchQuiet, evaluate, sleep, startTrace, stopTrace, mainThreadSelfTime,
  locate, clickAt, pressEscape, startCompressedPreview, stopPreview, availablePort, waitForHttp,
  framesDrawn,
};
`;
const out = join(process.env.R3_SCRATCH ?? join(here, ".lib"), "bench-lib.mjs");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, source);
export const lib = await import(pathToFileURL(out).href);
