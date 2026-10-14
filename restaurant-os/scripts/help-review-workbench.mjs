import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  HELP_CATALOG,
  canonicalJson,
} from "../packages/help-catalog/dist/index.js";
import { runBounded } from "./lib/bounded-process.mjs";

const root = resolve(import.meta.dirname, "..");
const output = resolve(root, "artifacts/agency-evolution/help-review");
const git = await runBounded("git", ["rev-parse", "HEAD"], {
  cwd: root,
  timeoutMs: 5000,
});
if (git.status !== 0)
  throw new Error("Cannot bind review workbench to a checkout");
const hash = (value) =>
  createHash("sha256").update(canonicalJson(value)).digest("hex");
const payload = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  head: git.stdout.trim(),
  catalogRelease: HELP_CATALOG.releaseSha,
  catalogHash: hash(HELP_CATALOG),
  pages: HELP_CATALOG.pages.map((page) => ({
    ...page,
    sourceHash: hash(page),
  })),
};
const json = JSON.stringify(payload).replaceAll("<", "\\u003c");
const style = await readFile(
  new URL("./lib/help-review-workbench.css", import.meta.url),
  "utf8",
);
const script = await readFile(
  new URL("./lib/help-review-workbench.js", import.meta.url),
  "utf8",
);
const scriptHash = createHash("sha256").update(script).digest("base64");
const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${scriptHash}'; img-src data:; connect-src 'none'"><title>Revisão operacional da ajuda — MaWall</title><style>${style}</style>
<header><p>MAWALL · REVISÃO INTERNA</p><h1>Ajuda que acompanha a operação</h1><p>Execute cada instrução no ambiente autorizado e registre o resultado. Este caderno não altera o catálogo nem concede aprovação.</p><small id="binding"></small></header>
<main><aside><label for="search">Encontrar página</label><input id="search" type="search" autocomplete="off"><nav id="pages" aria-label="Páginas da ajuda"></nav></aside>
<section><div id="content"></div><form id="review"><h2>Recibo desta tentativa</h2><p>Dados ficam nesta aba até baixar o recibo. Evite nomes de clientes, tokens e capturas com dados pessoais.</p>
<label>Responsável pela revisão<input name="reviewer" required maxlength="100"></label><label>Papel de domínio<input name="role" required maxlength="100" placeholder="Ex.: operação de caixa"></label>
<label>Ambiente e versão executada<input name="environment" required maxlength="200" placeholder="Homologação, versão, permissão usada"></label>
<label>Evidência local ou ID do teste<input name="evidence" required maxlength="240" placeholder="Caminho do recibo, sem credenciais"></label>
<label>Resultado<select name="result"><option value="passed">Passos executados conforme descrito</option><option value="failed">Instrução incorreta ou incompleta</option><option value="blocked">Não foi possível executar</option></select></label>
<label>Limites, falhas e recuperação<textarea name="notes" required maxlength="2000" rows="4"></textarea></label>
<button type="submit">Baixar recibo para revisão</button><p id="status" role="status"></p></form></section></main>
<script type="application/json" id="catalog">${json}</script><script>${script}</script></html>`;
await mkdir(output, { recursive: true });
await writeFile(resolve(output, "index.html"), html);
await writeFile(
  resolve(output, "catalog-snapshot.json"),
  JSON.stringify(payload, null, 2) + "\n",
);
console.log(
  JSON.stringify({
    output,
    pages: payload.pages.length,
    reviewed: payload.pages.filter((page) => page.contentStatus === "REVIEWED")
      .length,
    catalogHash: payload.catalogHash,
  }),
);
