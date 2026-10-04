// Gera uma copia do gate do painel que, alem de medir, fotografa o estado
// "previa" da aba Loja publica (so para o relatorio; nada disto vai para o
// repositorio). Uso: node make-capture.mjs <saida-png-dir>
import { readFileSync, writeFileSync } from "node:fs";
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
  "          for (const issue of bench.issues) failures.push(`${label}: ${issue}`);",
  `          for (const issue of bench.issues) failures.push(\`\${label}: \${issue}\`);
          if (["previa", "inicio"].includes(state.name)) {
            const shot = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true });
            const { writeFile: save } = await import("node:fs/promises");
            await save(${JSON.stringify(out)} + "/" + process.env.CAPTURE_LABEL + "-" + requestedTheme + "-" + size.name + "-" + state.name + ".png", Buffer.from(shot.data, "base64"));
            console.error("CAPTURE " + size.name + "/" + state.name + " " + JSON.stringify(bench.summary));
          }`,
);
writeFileSync(`${out}/../capture-gate.mjs`, source);
console.log("ok");
