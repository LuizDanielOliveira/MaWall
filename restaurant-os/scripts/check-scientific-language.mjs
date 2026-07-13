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
    `Scientific language contract: PASS (${SCOPES.length} source scopes)\n`,
  );
}
