/**
 * Lista os SITES de uma regra de lint que o orcamento apenas CONTA.
 *
 * POR QUE ISTO PRECISOU EXISTIR. `lint-budget.mjs` e um gate de contagem: ele
 * so poe em `blockingDiagnostics` a mensagem cujo `ruleId` NAO esta no
 * orcamento. Regra orcada apenas incrementa um contador e sai impressa como
 * `ruleId: 11/5`. Ou seja, no dia em que uma regra estoura o teto, o gate diz
 * QUANTO estourou e nao diz ONDE — e a instrucao natural ("rode o gate para
 * listar os sites novos") e literalmente impossivel de seguir.
 *
 * Isso apareceu em 09/08/2026 com `@typescript-eslint/unbound-method` saindo de
 * 5 para 11 no PR de bumps do Dependabot. Sem este script, o caminho era
 * comentar regras do orcamento uma a uma para forca-las a virar bloqueantes —
 * mexer no gate para conseguir ler o gate.
 *
 * O QUE ELE NAO E: um jeito de contornar o teto. Ele nao muda nada, nao escreve
 * nada e nao decide nada; so responde "quais linhas". Baixar o teto continua
 * sendo o unico movimento legitimo, e ele agora fica possivel de executar.
 *
 * USO (de dentro de services/api):
 *   node scripts/list-rule-sites.mjs
 *   node scripts/list-rule-sites.mjs @typescript-eslint/no-floating-promises
 *   node scripts/list-rule-sites.mjs --todas
 */
import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';

const projectDirectory = fileURLToPath(new URL('../', import.meta.url));
const argumentos = process.argv.slice(2);
const todas = argumentos.includes('--todas');
const regra =
  argumentos.find((argumento) => !argumento.startsWith('--')) ??
  '@typescript-eslint/unbound-method';

const eslint = new ESLint({
  cwd: projectDirectory,
  errorOnUnmatchedPattern: true,
  fix: false,
});

// Os MESMOS globs do gate. Divergir aqui produziria uma lista que nao explica o
// numero que o gate imprime — o defeito mais provavel de um script auxiliar.
const resultados = await eslint.lintFiles(['src/**/*.ts', 'test/**/*.ts']);

const porRegra = new Map();
for (const resultado of resultados) {
  for (const mensagem of resultado.messages) {
    const id = mensagem.ruleId ?? '(fatal)';
    if (!todas && id !== regra) continue;
    const relativo = resultado.filePath
      .slice(projectDirectory.length)
      .replaceAll('\\', '/');
    const lista = porRegra.get(id) ?? [];
    lista.push(`${relativo}:${mensagem.line}:${mensagem.column}`);
    porRegra.set(id, lista);
  }
}

if (porRegra.size === 0) {
  console.log(`${regra}: 0 site(s).`);
  process.exit(0);
}

for (const [id, sites] of [...porRegra].sort(
  (esquerda, direita) => direita[1].length - esquerda[1].length,
)) {
  console.log(`${id}: ${sites.length}`);
  for (const site of sites.sort()) console.log(`  ${site}`);
}
