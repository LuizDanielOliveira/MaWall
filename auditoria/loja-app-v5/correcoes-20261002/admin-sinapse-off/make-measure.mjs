// Copia do gate do painel que grava a baseline numa COPIA em scratch (nunca
// na do repositorio): serve para medir um caso isolado com --update-baseline
// e ler o contrato estrutural dele. Uso: node make-measure.mjs <scratch-dir>
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const repo = "C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os";
const out = process.argv[2];
let source = readFileSync(`${repo}/scripts/check-web-browser-quality.mjs`, "utf8");
const swap = (from, to) => {
  if (!source.includes(from)) throw new Error(`ancora ausente: ${from}`);
  source = source.split(from).join(to);
};
swap('from "./lib/', `from "${pathToFileURL(`${repo}/scripts/lib/`).href}`);
swap(
  'const root = resolve(fileURLToPath(new URL("..", import.meta.url)));',
  `const root = ${JSON.stringify(repo)};`,
);
swap(
  'light: resolve(root, "scripts/baselines/web-browser-quality.json"),',
  `light: ${JSON.stringify(`${out}/measure-baseline.json`)},`,
);
swap(
  'dark: resolve(root, "scripts/baselines/web-browser-quality.dark.json"),',
  `dark: ${JSON.stringify(`${out}/measure-baseline.dark.json`)},`,
);
copyFileSync(`${repo}/scripts/baselines/web-browser-quality.json`, `${out}/measure-baseline.json`);
copyFileSync(`${repo}/scripts/baselines/web-browser-quality.dark.json`, `${out}/measure-baseline.dark.json`);
writeFileSync(`${out}/measure-gate.mjs`, source);
console.log("ok");
