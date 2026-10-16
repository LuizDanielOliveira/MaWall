#!/usr/bin/env node
/**
 * Prévia no navegador: sobe o servidor local e imprime o endereço do palco.
 *   node serve.mjs [--port 8790] [--film F]
 * Abra o endereço; espaço toca, ← → andam quadro a quadro, o seletor "Vista"
 * mostra o quadro dentro do login (1440×900, 1920×1080, 1024×768, celular).
 * Recarregue a página para ver arte nova em src/art/. Ctrl+C encerra.
 * --film (nome de art/site-motions ou caminho, src/film-node.mjs): imprime o
 * endereço do palco daquele filme (?film=…), com as vistas da seção medida.
 */
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "./src/server.mjs";
import { filmArg, resolveFilm, filmPaths } from "./src/film-node.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const i = process.argv.indexOf("--port");
const port = i > 0 ? Number(process.argv[i + 1]) : 8790;
const film = filmArg();
const s = await startServer(root, { port });
console.log(`Palco: ${s.url}/stage.html`);
console.log(`Só marcadores: ${s.url}/stage.html?art=placeholders`);
if (film) console.log(`Filme: ${s.url}/stage.html?film=${filmPaths(resolveFilm(film)).rel}`);
console.log("Ctrl+C para encerrar.");
