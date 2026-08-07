// Grava o build-info.json no fim do buildCommand dos servicos Railway.
//
// Existe como ARQUIVO (e nao `node -e "..."` inline) porque o Railpack passa o
// buildCommand por duas avaliacoes de shell e come as aspas simples do
// one-liner — `require('node:fs')` chegava ao node como `require(node:fs)` e
// derrubava o build dos 5 servicos de API/workers (deployment d8e1efb7,
// 07/08/2026). Script-arquivo nao tem aspas para comer.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const target = process.argv[2];
if (!target) {
  console.error('uso: node scripts/write-build-info.mjs <caminho/build-info.json>');
  process.exit(1);
}

const commit =
  (process.env.RAILWAY_GIT_COMMIT_SHA || process.env.APP_GIT_SHA || '').trim() ||
  null;

mkdirSync(dirname(target), { recursive: true });
writeFileSync(
  target,
  `${JSON.stringify({ commit, builtAt: new Date().toISOString() })}\n`,
);
console.log(`build-info: ${target} commit=${commit ?? 'desconhecido'}`);
