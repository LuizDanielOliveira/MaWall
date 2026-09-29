import { readdir, readFile } from 'node:fs/promises';
import { extname, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const SCOPES = [
  'apps/web/src',
  'services/api/src/brain',
  'services/api/src/core-ai',
];
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx']);

const FORBIDDEN_CLAIMS = [
  {
    pattern: /\befeito causal\b/giu,
    guidance: 'use "associação observada" ou "diferença entre grupos"',
  },
  {
    pattern: /\bhip[oó]teses? causais\b/giu,
    guidance: 'use "padrões observacionais"',
  },
  {
    pattern: /\bpadr[aã]o causal\b/giu,
    guidance: 'use "padrão observacional"',
  },
  {
    pattern: /\bcausalmente\b/giu,
    guidance: 'descreva a associação sem inferir causalidade',
  },
];

/*
 * SINAPSE CHEGADA (Entregas V3 8.5, V3-AI06): o texto da Sinapse fala de
 * risco na chegada por REGRA da loja ("minutos depois de pronto"). Nas partes
 * de locale `sinapse` e `sinapseConfig` nao entra temperatura (nenhum
 * cronometro mede o alimento) nem percentual (uma taxa observada se diz
 * "N de M", com a amostra a vista). So o TEXTO conta: linhas de comentario
 * ficam de fora.
 */
const SINAPSE_LOCALE_PARTS = /^(?:pt-BR|en-US)\.sinapse[A-Za-z]*\.ts$/u;
const SINAPSE_PARTS_DIR = 'apps/web/src/i18n/locales/parts';
const SINAPSE_FORBIDDEN = [
  {
    pattern: /°/gu,
    guidance: 'sem temperatura: o limite e regra da loja em minutos',
  },
  {
    pattern: /\btemperatur[ae]s?\b/giu,
    guidance: 'sem temperatura: nenhum cronometro mede o alimento',
  },
  {
    pattern: /%/gu,
    guidance: 'sem percentual: uma taxa observada se diz "N de M"',
  },
];

function isCommentLine(line) {
  const trimmed = line.trim();
  return (
    trimmed.startsWith('//') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('*')
  );
}

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await sourceFiles(path)));
    else if (SOURCE_EXTENSIONS.has(extname(entry.name))) files.push(path);
  }
  return files;
}

const violations = [];
for (const scope of SCOPES) {
  for (const file of await sourceFiles(resolve(ROOT, scope))) {
    const content = await readFile(file, 'utf8');
    const lines = content.split(/\r?\n/u);
    for (const [index, line] of lines.entries()) {
      for (const claim of FORBIDDEN_CLAIMS) {
        claim.pattern.lastIndex = 0;
        if (claim.pattern.test(line)) {
          violations.push({
            file: relative(ROOT, file).replaceAll('\\', '/'),
            line: index + 1,
            guidance: claim.guidance,
          });
        }
      }
    }
  }
}

const sinapseParts = (await readdir(resolve(ROOT, SINAPSE_PARTS_DIR))).filter(
  (name) => SINAPSE_LOCALE_PARTS.test(name),
);
if (sinapseParts.length === 0) {
  violations.push({
    file: SINAPSE_PARTS_DIR,
    line: 0,
    guidance: 'nenhuma parte de locale da Sinapse encontrada para verificar',
  });
}
for (const name of sinapseParts) {
  const file = resolve(ROOT, SINAPSE_PARTS_DIR, name);
  const lines = (await readFile(file, 'utf8')).split(/\r?\n/u);
  for (const [index, line] of lines.entries()) {
    if (isCommentLine(line)) continue;
    for (const claim of SINAPSE_FORBIDDEN) {
      claim.pattern.lastIndex = 0;
      if (claim.pattern.test(line)) {
        violations.push({
          file: relative(ROOT, file).replaceAll('\\', '/'),
          line: index + 1,
          guidance: claim.guidance,
        });
      }
    }
  }
}

if (violations.length > 0) {
  process.stderr.write('Scientific language contract: FAIL\n');
  for (const violation of violations) {
    process.stderr.write(
      `  ${violation.file}:${violation.line} — ${violation.guidance}\n`,
    );
  }
  process.exitCode = 1;
} else {
  process.stdout.write(
    `Scientific language contract: PASS (${SCOPES.length} source scopes, ${sinapseParts.length} Sinapse locale parts)\n`,
  );
}
