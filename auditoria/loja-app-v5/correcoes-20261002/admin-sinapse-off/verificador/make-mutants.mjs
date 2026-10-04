// Dois mutantes do gate (so em scratch) para provar que as regras novas pegam:
//  A) o paginador some  -> "a previa nao mostrou o celular com o paginador embaixo"
//  B) o recuo antigo de 5,75rem volta -> "o paginador da previa esta Npx fora do eixo"
//  C) o botao flutuante volta (um .sinapse-fab desenhado) -> "o botao flutuante da Sinapse voltou"
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname } from "node:path";
const here = dirname(fileURLToPath(import.meta.url));
const repo = "C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os";
const base = readFileSync(`${repo}/scripts/check-web-browser-quality.mjs`, "utf8");
const build = (name, edits) => {
  let source = base;
  const swap = (from, to) => {
    if (!source.includes(from)) throw new Error(`ancora ausente: ${from}`);
    source = source.split(from).join(to);
  };
  swap('from "./lib/', `from "${pathToFileURL(`${repo}/scripts/lib/`).href}`);
  swap('const root = resolve(fileURLToPath(new URL("..", import.meta.url)));', `const root = ${JSON.stringify(repo)};`);
  for (const [from, to] of edits) swap(from, to);
  writeFileSync(`${here}/mutant-${name}.mjs`, source);
};
const benchStart = "async function browserStorefrontBench(colorToolsFactory, options) {";
build("A", [[benchStart, `${benchStart}\n  for (const n of document.querySelectorAll(".sfx-preview .sfx-pvnav")) n.style.display = "none";`]]);
build("B", [[benchStart, `${benchStart}\n  for (const n of document.querySelectorAll(".sfx-preview .sfx-pvnav")) n.style.paddingRight = "5.75rem";`]]);
build("C", [[benchStart, `${benchStart}\n  if (!document.querySelector(".sinapse-fab")) { const b = document.createElement("button"); b.className = "sinapse-fab"; b.textContent = "x"; b.style.cssText = "position:fixed;right:24px;bottom:24px;width:50px;height:50px"; document.body.append(b); }`]]);
console.log("ok");
