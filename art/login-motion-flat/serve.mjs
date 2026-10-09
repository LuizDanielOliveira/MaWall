#!/usr/bin/env node
/**
 * Prévia no navegador: sobe o servidor local e imprime o endereço do palco.
 *   node serve.mjs [--port 8790]
 * Abra o endereço; espaço toca, ← → andam quadro a quadro, o seletor "Vista"
 * mostra o quadro dentro do login (1440×900, 1920×1080, 1024×768, celular).
 * Recarregue a página para ver arte nova em src/art/. Ctrl+C encerra.
 */
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "./src/server.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const i = process.argv.indexOf("--port");
const port = i > 0 ? Number(process.argv[i + 1]) : 8790;
const s = await startServer(root, { port });
console.log(`Palco: ${s.url}/stage.html`);
console.log(`Só marcadores: ${s.url}/stage.html?art=placeholders`);
console.log("Ctrl+C para encerrar.");
