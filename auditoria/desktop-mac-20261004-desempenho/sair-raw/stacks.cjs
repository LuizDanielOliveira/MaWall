'use strict';
// uso: node stacks.cjs <rotulo> [...]  → pilhas e caixas registradas, com o caminho do repositório encurtado.
const fs = require('node:fs');
const path = require('node:path');
const repo = 'C:\\Users\\Luiz\\Documents\\GitHub\\MaWall\\';
const short = (text) => String(text).split(repo).join('');
for (const label of process.argv.slice(2)) {
  console.log(`== ${label}`);
  const file = path.join(__dirname, 'out', `${label}.log`);
  for (const line of fs.readFileSync(file, 'utf8').trim().split('\n')) {
    const entry = JSON.parse(line);
    if (entry.kind === 'uncaughtException' || entry.kind === 'unhandledRejection') console.log(`[${entry.kind} t=${entry.t} ms]\n${short(entry.stack)}`);
    if (entry.kind === 'errorBox') console.log(`[caixa nativa t=${entry.t} ms] ${entry.title}\n${short(entry.content)}`);
    if (entry.name === 'quit') console.log(`[quit t=${entry.t} ms code=${entry.code}]`);
  }
}
