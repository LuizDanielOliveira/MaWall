#!/usr/bin/env node
/**
 * Versionamento dos goldens de provider (test/fixtures/providers).
 *
 * Todo golden e carregado em teste atraves de `goldenText`/`goldenJson`
 * (test/provider-harness/golden-fixtures.ts), que confere o sha256 do arquivo
 * contra o manifest.json. Isso transforma qualquer edicao de payload em um ato
 * DELIBERADO: mudar o arquivo sem regravar o manifesto derruba os testes com a
 * instrucao de como versionar, em vez de deixar um payload de contrato mudar
 * em silencio.
 *
 * Uso:
 *   node ./scripts/check-provider-goldens.mjs           # verifica (exit 1 se divergir)
 *   node ./scripts/check-provider-goldens.mjs --write   # regrava o manifesto
 *
 * O hash e calculado sobre o conteudo com quebras normalizadas para LF: o
 * autocrlf do git em Windows nao pode mudar a identidade de um golden.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROVIDERS_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'test',
  'fixtures',
  'providers',
);
const MANIFEST_PATH = join(PROVIDERS_ROOT, 'manifest.json');

function sha256(text) {
  return createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
}

function collectGoldens() {
  const entries = {};
  const providers = readdirSync(PROVIDERS_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const provider of providers) {
    const files = readdirSync(join(PROVIDERS_ROOT, provider), {
      withFileTypes: true,
    })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .sort();
    for (const file of files) {
      const key = `${provider}/${file}`;
      entries[key] = sha256(
        readFileSync(join(PROVIDERS_ROOT, provider, file), 'utf8'),
      );
    }
  }
  return entries;
}

const actual = collectGoldens();

if (process.argv.includes('--write')) {
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(actual, null, 2)}\n`);
  console.log(
    `manifesto regravado com ${Object.keys(actual).length} goldens em ${MANIFEST_PATH}`,
  );
  process.exit(0);
}

let manifest = {};
try {
  manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
} catch {
  console.error(
    'manifest.json ausente ou ilegivel. Rode "node ./scripts/check-provider-goldens.mjs --write".',
  );
  process.exit(1);
}

const problems = [];
for (const [key, hash] of Object.entries(actual)) {
  if (!manifest[key]) problems.push(`fora do manifesto: ${key}`);
  else if (manifest[key] !== hash) problems.push(`hash divergente: ${key}`);
}
for (const key of Object.keys(manifest)) {
  if (!actual[key]) problems.push(`no manifesto mas sem arquivo: ${key}`);
}

if (problems.length > 0) {
  console.error('goldens de provider divergem do manifesto:');
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error(
    'Se a mudanca e intencional, rode "node ./scripts/check-provider-goldens.mjs --write".',
  );
  process.exit(1);
}

console.log(
  `ok: ${Object.keys(actual).length} goldens conferem com o manifesto`,
);
