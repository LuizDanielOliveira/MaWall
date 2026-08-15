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
 * O QUE ELE FAZ: pergunta ao proprio compilador do TypeScript, e filtra a
 * resposta por uma LISTA FECHADA de codigos que impedem o arquivo de virar JS
 * executavel (TS1308 `await` fora de funcao async, e os erros de sintaxe pura).
 * Nao ha avaliacao dinamica aqui: a primeira versao deste gate usava
 * `new Function(emitted)` e foi corretamente reprovada pela regra
 * `no-dynamic-code-evaluation` do semgrep — analisar codigo nunca precisa
 * compilar codigo.
 *
 * O QUE ELE NAO FAZ: erro de TIPO em spec continua fora do teto (specs nao
 * entram no tsconfig de build, e incluir todos de uma vez traria centenas de
 * erros legados). A pergunta aqui e sO uma: isto vira JavaScript que existe?
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");

// `decodeURIComponent` antes do replace: `URL#pathname` vem percent-encoded, e
// sem isto um checkout debaixo de "C:\Users\Joao Silva\" vira ".../Joao%20Silva"
// e o gate morre com ENOENT apontando para um caminho que existe.
const ROOT = decodeURIComponent(
  new URL("..", import.meta.url).pathname,
).replace(/^\/([A-Za-z]:)/, "$1");

const specs = execFileSync(
  "git",
  ["ls-files", "-z", "--", "*.spec.ts", "*.spec.tsx", "*.e2e-spec.ts"],
  { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
)
  .split("\0")
  .filter(Boolean);

/**
 * Codigos que impedem o arquivo de virar JS executavel. Lista FECHADA de
 * proposito: alargar isto transformaria o gate num typecheck de specs pela
 * porta dos fundos, com centenas de erros legados e nenhum sinal util.
 *   1308 — `await` fora de funcao async (o que derrubou o CI em 08/08/2026)
 *   1005/1109/1128/1435 — sintaxe pura: falta token, falta expressao, falta
 *                          declaracao, palavra reservada fora de lugar
 */
const FATAL_CODES = new Set([1308, 1005, 1109, 1128, 1435]);

const absolutes = specs.map((relative) => `${ROOT}/${relative}`);
const program = ts.createProgram(absolutes, {
  noEmit: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.CommonJS,
  // `noResolve` mantem o gate barato: nao seguimos imports, so lemos os specs.
  noResolve: true,
  skipLibCheck: true,
  allowJs: true,
});

const broken = [];
for (const [index, absolute] of absolutes.entries()) {
  const sourceFile = program.getSourceFile(absolute);
  if (!sourceFile) continue;
  const diagnostics = [
    ...program.getSyntacticDiagnostics(sourceFile),
    ...program.getSemanticDiagnostics(sourceFile),
  ].filter((diagnostic) => FATAL_CODES.has(diagnostic.code));

  for (const diagnostic of diagnostics) {
    const { line } = sourceFile.getLineAndCharacterOfPosition(
      diagnostic.start ?? 0,
    );
    broken.push({
      relative: `${specs[index]}:${line + 1}`,
      message: `TS${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`,
    });
  }
}

if (broken.length > 0) {
  console.error("[spec-emit] spec que NAO vira JavaScript valido:");
  for (const hit of broken) {
    console.error(`  ${hit.relative}: ${hit.message}`);
  }
  console.error("");
  console.error(
    "Causa comum: `await` dentro de arrow sincrona (ex.: expect(() => ...)).",
  );
  console.error("Resolva o valor ANTES do expect, ou torne a arrow async.");
  process.exit(1);
}

console.log(`[spec-emit] OK — ${specs.length} specs compilam para JS valido.`);
