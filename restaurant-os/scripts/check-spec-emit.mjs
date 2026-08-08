#!/usr/bin/env node
/**
 * Gate: todo spec compila para JavaScript VALIDO.
 *
 * POR QUE EXISTE: `tsconfig.build.json` nao inclui arquivos de teste, entao
 * `pnpm typecheck` nunca olha para eles. Um `await` dentro da arrow SINCRONA de
 * um `expect(() => ...)` passa batido por lint e typecheck e so aparece no CI
 * como "Test suite failed to run: SyntaxError: missing ) after argument list",
 * depois de 20 minutos de fila — foi o que derrubou o lote de conformidade em
 * 08/08/2026.
 *
 * O QUE ELE FAZ: transpila cada spec e pede ao motor para PARSEAR o resultado.
 * Nao executa nada (o `new Function` compila e descarta), entao e barato e
 * roda em segundos. Erro semantico de tipo continua sendo assunto do
 * typecheck; aqui a pergunta e sO uma — isto vira JS que existe?
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const ROOT = new URL('..', import.meta.url).pathname.replace(
  /^\/([A-Za-z]:)/,
  '$1',
);

const specs = execFileSync(
  'git',
  ['ls-files', '-z', '--', '*.spec.ts', '*.spec.tsx', '*.e2e-spec.ts'],
  { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
)
  .split('\0')
  .filter(Boolean);

const broken = [];
for (const relative of specs) {
  const source = readFileSync(`${ROOT}/${relative}`, 'utf8');
  const emitted = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  try {
    // Compila e descarta: valida a sintaxe sem executar uma linha do teste.
    new Function(emitted);
  } catch (error) {
    broken.push({ relative, message: error.message });
  }
}

if (broken.length > 0) {
  console.error('[spec-emit] spec que NAO vira JavaScript valido:');
  for (const hit of broken) {
    console.error(`  ${hit.relative}: ${hit.message}`);
  }
  console.error('');
  console.error(
    'Causa comum: `await` dentro de arrow sincrona (ex.: expect(() => ...)).',
  );
  console.error('Resolva o valor ANTES do expect, ou torne a arrow async.');
  process.exit(1);
}

console.log(`[spec-emit] OK — ${specs.length} specs compilam para JS valido.`);
