import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';

/**
 * Gate de lint da API — espelho do que `apps/web/scripts/lint-budget.mjs` faz.
 *
 * POR QUE ISTO EXISTE. O script de lint daqui era `eslint "{src,apps,libs,test}
 * /**\/*.ts"` cru, sem teto e sem baseline. Como o comando saia com codigo 1, o
 * passo `pnpm lint:check` do CI reprovava, o check suite do GitHub ficava
 * vermelho e o Railway — que roda com `checkSuites: true` — marcava TODO deploy
 * automatico como SKIPPED ("CI check suite failed"). Producao so subia por
 * deploy manual, e ninguem percebia porque o erro estava a tres camadas de
 * distancia do sintoma.
 *
 * A divida ja formatavel foi PAGA (`eslint --fix` resolveu 574 diagnosticos de
 * prettier e asserts redundantes, com tsc e 2466 testes verdes depois). O que
 * sobrou e divida de tipagem real, que exige mudar codigo com contexto e nao
 * cabe num varrer de madrugada. Entao ela fica CONGELADA aqui: o gate aceita
 * exatamente o que existe hoje e reprova qualquer aumento.
 *
 * Diferenca proposital para o gate do frontend: la so warning entra no
 * orcamento, porque erro e sempre bloqueante. Aqui as regras type-aware do
 * @typescript-eslint estao configuradas como ERRO, entao o orcamento precisa
 * contar por REGRA independentemente da severidade — senao seria impossivel ter
 * gate algum sem antes reescrever 1332 pontos.
 *
 * COMO USAR: abaixe um teto na MESMA mudanca que remove os diagnosticos. Nunca
 * suba um teto para fazer o CI passar — se subir, o gate perdeu a serventia.
 *
 * PRIMEIRAS DIVIDAS A PAGAR (pequenas e com risco real, nao so ruido):
 *   - no-floating-promises (3): promessa sem await engole falha silenciosamente.
 *   - only-throw-error (1) e no-unused-vars (4): triviais.
 *   - unbound-method (5): `this` perdido em callback.
 */
const projectDirectory = fileURLToPath(new URL('../', import.meta.url));

const ruleBudgets = Object.freeze({
  // Tetos abaixados em 20/08/2026 na mesma mudanca que pagou a divida: o
  // grosso era o import de '@jest/globals' (nao instalado; pnpm estrito) que
  // tornava describe/it/expect error-typed em 3 specs, mais o harness untipado
  // de channel-order-review — tipados na fonte, sem disable e sem `as any`.
  '@typescript-eslint/no-unsafe-argument': 176,
  '@typescript-eslint/no-unsafe-member-access': 212,
  '@typescript-eslint/require-await': 180,
  '@typescript-eslint/no-unsafe-assignment': 128,
  '@typescript-eslint/no-unsafe-call': 31,
  '@typescript-eslint/no-unsafe-return': 29,
  '@typescript-eslint/no-base-to-string': 14,
  // ZERO desde 09/08/2026. Os 5 sites (11 com typescript-eslint 8.66) eram
  // todos a MESMA coisa: `Reflect.getMetadata(CHAVE, Controller.prototype.m)`
  // em spec de contrato de rota, lendo metadado de decorator. A regra procura
  // `this` perdido em callback; ali o metodo nunca e chamado, e o conserto que
  // ela sugere (`.bind()`) quebraria os testes de verdade — bind devolve outra
  // funcao e o metadado ficou na original. A intencao virou um helper unico com
  // um disable justificado (test/controller-metadata.ts).
  '@typescript-eslint/unbound-method': 0,
  '@typescript-eslint/no-unused-vars': 3,
  '@typescript-eslint/no-floating-promises': 3,
  '@typescript-eslint/only-throw-error': 1,
  'no-control-regex': 1,
});

const eslint = new ESLint({
  cwd: projectDirectory,
  errorOnUnmatchedPattern: true,
  fix: false,
});

// So `src` e `test` existem. O glob antigo herdado do scaffold do Nest citava
// tambem `apps` e `libs`, que nunca foram criados aqui; com
// `errorOnUnmatchedPattern` ligado isso viraria erro. Manter a flag ligada e
// listar apenas o que existe faz um diretorio renomeado por engano REPROVAR, em
// vez de silenciosamente deixar de ser analisado.
const results = await eslint.lintFiles(['src/**/*.ts', 'test/**/*.ts']);

const blockingDiagnostics = [];
const counts = new Map(Object.keys(ruleBudgets).map((ruleId) => [ruleId, 0]));

for (const result of results) {
  for (const message of result.messages) {
    const diagnostic = { filePath: result.filePath, message };

    // Erro de parsing nunca entra em orcamento: significa que o arquivo sequer
    // foi analisado, entao o numero de diagnosticos das outras regras mente.
    if (message.fatal || !message.ruleId) {
      blockingDiagnostics.push(diagnostic);
      continue;
    }

    if (!(message.ruleId in ruleBudgets)) {
      blockingDiagnostics.push(diagnostic);
      continue;
    }

    counts.set(message.ruleId, (counts.get(message.ruleId) ?? 0) + 1);
  }
}

const exceeded = Object.entries(ruleBudgets).filter(
  ([ruleId, limit]) => (counts.get(ruleId) ?? 0) > limit,
);

console.log('API lint gate (read-only)');
let total = 0;
for (const [ruleId, limit] of Object.entries(ruleBudgets)) {
  const count = counts.get(ruleId) ?? 0;
  total += count;
  const mark = count < limit ? ' (abaixo do teto — abaixe o teto)' : '';
  console.log(`  ${ruleId}: ${count}/${limit}${mark}`);
}
console.log(`  divida total: ${total}`);

if (blockingDiagnostics.length > 0) {
  console.error('\nDiagnosticos bloqueantes (regra fora do orcamento):');
  for (const { filePath, message } of blockingDiagnostics.slice(0, 50)) {
    const relativePath = filePath.slice(projectDirectory.length);
    console.error(
      `  ${relativePath}:${message.line}:${message.column} ${message.ruleId ?? 'fatal'} ${message.message}`,
    );
  }
  if (blockingDiagnostics.length > 50) {
    console.error(`  ... e mais ${blockingDiagnostics.length - 50}`);
  }
}

if (exceeded.length > 0) {
  console.error('\nOrcamento de divida de lint estourado:');
  for (const [ruleId, limit] of exceeded) {
    console.error(`  ${ruleId}: ${counts.get(ruleId) ?? 0} > ${limit}`);
  }
}

if (blockingDiagnostics.length > 0 || exceeded.length > 0) {
  process.exitCode = 1;
} else {
  console.log('  status: PASS');
}
