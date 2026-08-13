// Grava o build-info.json no fim do buildCommand dos servicos Railway.
//
// Existe como ARQUIVO (e nao `node -e "..."` inline) porque o Railpack passa o
// buildCommand por duas avaliacoes de shell e come as aspas simples do
// one-liner — `require('node:fs')` chegava ao node como `require(node:fs)` e
// derrubava o build dos 5 servicos de API/workers (deployment d8e1efb7,
// 07/08/2026). Script-arquivo nao tem aspas para comer.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { schemaIdentity } from './lib/schema-identity.mjs';

const target = process.argv[2];
if (!target) {
  console.error('uso: node scripts/write-build-info.mjs <caminho/build-info.json>');
  process.exit(1);
}

const explicit = (process.env.APP_GIT_SHA || '').trim().toLowerCase();
const platform = (process.env.RAILWAY_GIT_COMMIT_SHA || '').trim().toLowerCase();
const pattern = /^[0-9a-f]{40}$/;
for (const [name, value] of [
  ['APP_GIT_SHA', explicit],
  ['RAILWAY_GIT_COMMIT_SHA', platform],
]) {
  if (value && !pattern.test(value)) {
    console.error(`build-info: ${name} nao e SHA completo`);
    process.exit(1);
  }
}
if (explicit && platform && explicit !== platform) {
  console.error('build-info: APP_GIT_SHA diverge de RAILWAY_GIT_COMMIT_SHA');
  process.exit(1);
}
const commit = explicit || platform || null;
if (
  !commit &&
  (process.env.NODE_ENV === 'production' ||
    process.env.RELEASE_CANDIDATE === 'true')
) {
  console.error('build-info: candidato sem procedencia de commit');
  process.exit(1);
}

const migrationsDirectory = resolve(dirname(target), '..', 'prisma', 'migrations');
const schema = schemaIdentity(migrationsDirectory);

mkdirSync(dirname(target), { recursive: true });
writeFileSync(
  target,
  `${JSON.stringify({
    commit,
    builtAt: new Date().toISOString(),
    migrationHead: schema.migrationHead,
    schemaFingerprint: schema.schemaFingerprint,
    datamodelFingerprint: schema.datamodelFingerprint,
  })}\n`,
);
console.log(
  `build-info: ${target} commit=${commit ?? 'desconhecido'} schema=${schema.migrationHead}`,
);
