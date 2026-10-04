// O CAMINHO DE CONTEINER do `record-browser-baseline.mjs`, passada a passada,
// SEM o `docker build` (a imagem `mawall-gate:latest` existe; reconstrui-la
// baixaria a imagem base nova do Node e o Chrome — proibido nesta tarefa).
// Mesmo `docker run`, mesmo bind mount, mesma conferencia da assinatura do
// `apps/web/dist` antes e depois, e a saida inteira num recibo.
import { spawn } from "node:child_process";
import { createWriteStream, statSync } from "node:fs";
import { resolve } from "node:path";

const root = "C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os";
const [receipt, ...gateArgs] = process.argv.slice(2);
const dist = resolve(root, "apps/web/dist/index.html");
const sig = () => { const s = statSync(dist); return `${s.mtimeMs}:${s.size}`; };
const before = sig();
const out = createWriteStream(receipt);
const started = new Date().toISOString();
out.write(`# docker run mawall-gate:latest node scripts/check-web-browser-quality.mjs ${gateArgs.join(" ")}\n# inicio ${started} dist ${before}\n`);
const child = spawn("docker", ["run", "--rm", "--volume", `${root}:/repo`, "--workdir", "/repo", "mawall-gate:latest", "node", "scripts/check-web-browser-quality.mjs", ...gateArgs], { cwd: root });
child.stdout.pipe(out, { end: false });
child.stderr.pipe(out, { end: false });
child.on("close", (code) => {
  const after = sig();
  out.end(`\n# fim ${new Date().toISOString()} exit=${code} dist ${after} ${after === before ? "ESTAVEL" : "MUDOU — passada invalida"}\n`);
  process.exitCode = code ?? 1;
});
