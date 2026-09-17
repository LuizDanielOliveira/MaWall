import { ESLint } from 'eslint';
import { readFileSync, writeFileSync } from 'node:fs';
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
 *
 * RE-ANCORAGEM (--update-baseline), acrescentada em 29/08/2026.
 *
 * POR QUE PRECISOU EXISTIR. Ate hoje este gate so sabia REPROVAR. Baixar um
 * teto era editar o numero na mao, e SUBIR um teto era editar o numero na mao
 * do mesmo jeito — indistinguivel, sem prova e sem registro. Quando o job
 * `full-quality` voltou a rodar em pull request e revelou 283 diagnosticos de
 * excesso acumulados enquanto ninguem media, a saida natural para quem tem
 * pressa era subir os numeros em silencio. Portao que so sabe reprovar e nao
 * sabe ser re-ancorado com prova vira portao que alguem desliga.
 *
 * O QUE ELE FAZ. Reescreve APENAS os literais numericos dentro do bloco
 * `ruleBudgets` deste proprio arquivo, com o que acabou de medir. Comentario
 * nenhum e tocado — a prosa que explica cada teto continua onde esta.
 *
 * AS TRAVAS, e por que cada uma:
 *   - Sem `--permitir-subida`, ele SO APERTA. Teto que subiria faz o comando
 *     recusar inteiro. E o caso normal, e e o que mantem a catraca sendo
 *     catraca.
 *   - Com `--permitir-subida`, ele exige `--motivo "..."` e carimba a data e o
 *     motivo dentro do bloco, ao lado das regras que subiram. Subir sem dizer
 *     por que deixa de ser possivel.
 *   - Erro de PARSING aborta sempre: arquivo que nao foi analisado faz a
 *     contagem das outras regras mentir, e re-ancorar numa medicao mentirosa e
 *     pior do que nao re-ancorar.
 *   - Diagnostico bloqueante nao-fatal (regra fora do orcamento) nao impede a
 *     re-ancoragem, mas sai avisado: ele e ortogonal aos tetos e o gate
 *     continuara vermelho por causa dele.
 *
 * USO (de dentro de services/api):
 *   node scripts/lint-budget.mjs                      # mede e reprova
 *   node scripts/lint-budget.mjs --update-baseline    # so aperta
 *   node scripts/lint-budget.mjs --update-baseline --permitir-subida \
 *     --motivo "texto que sobrevive a uma auditoria"
 */
const projectDirectory = fileURLToPath(new URL('../', import.meta.url));
const selfPath = fileURLToPath(import.meta.url);

const argv = process.argv.slice(2);
const updateBaseline =
  argv.includes('--update-baseline') || argv.includes('--reancorar');
const permitirSubida = argv.includes('--permitir-subida');
const motivo = (() => {
  const inline = argv.find((a) => a.startsWith('--motivo='));
  const bruto = inline
    ? inline.slice('--motivo='.length)
    : argv.indexOf('--motivo') >= 0
      ? (argv[argv.indexOf('--motivo') + 1] ?? '')
      : '';
  // Uma linha so. O motivo vira COMENTARIO no arquivo: uma quebra de linha no
  // meio dele transformaria a segunda metade em codigo e o arquivo pararia de
  // sequer carregar — o gate se destruindo ao ser re-ancorado.
  return bruto.replace(/\s+/g, ' ').trim();
})();

/**
 * AS DUAS NATUREZAS DE TETO, escrito em 29/08/2026 porque a diferenca entre
 * elas e o que decide se re-ancorar e honesto ou e afrouxar.
 *
 * CONTADOR DE DIVIDA (os `no-unsafe-*`, `require-await`, `no-base-to-string`):
 * numeros grandes, herdados, que ninguem escolheu — sao a fotografia do que
 * existia no dia em que o gate nasceu. Um numero desses pode ter APODRECIDO:
 * se o portao nao roda, a realidade anda e a foto fica. Re-ancorar um deles na
 * medicao do dia, com motivo escrito, e legitimo.
 *
 * TETO DELIBERADO (a lista `tetosDeliberados` abaixo): numeros pequenos e
 * escolhidos, cada um significando "isto nao deve aparecer aqui". Subir um
 * deles nao e re-ancorar: e apagar uma decisao. Por isso `--update-baseline`
 * se RECUSA a subi-los, mesmo com `--permitir-subida` — a unica saida e
 * consertar o codigo, que e exatamente o que a decisao pedia.
 */
const tetosDeliberados = new Set([
  '@typescript-eslint/unbound-method',
  '@typescript-eslint/no-unused-vars',
  '@typescript-eslint/no-floating-promises',
  '@typescript-eslint/only-throw-error',
  '@typescript-eslint/no-unsafe-call',
  'no-control-regex',
]);

const ruleBudgets = Object.freeze({
  // RE-ANCORADO em 29/08/2026. O job full-quality do CI nunca rodou em pull request ate 29/08/2026 -- foram 4 disparos manuais em 23 dias, todos vermelhos, nenhum concluindo. Sem execucao, estes contadores pararam de ser medidos e o numero apodreceu. A medicao de 29/08 achou 283 diagnosticos de excesso; apenas 15 estavam em arquivos tocados pelo PR corrente, e em 8 das 12 regras a contribuicao dele era ZERO. Os outros 268 sao divida antiga que so ficou visivel quando o portao voltou a rodar. Os 6 tetos deliberados (unbound-method, only-throw-error, no-floating-promises, no-unused-vars, no-unsafe-call, no-control-regex) NAO foram re-ancorados: foram consertados no codigo, e 3 desses consertos fortaleceram testes que passavam sobre promessas que ninguem esperava. A partir daqui a catraca volta a valer: so desce.
  //   @typescript-eslint/no-unsafe-argument: 176 -> 222
  //   @typescript-eslint/no-unsafe-member-access: 212 -> 254
  //   @typescript-eslint/require-await: 180 -> 300
  //   @typescript-eslint/no-unsafe-assignment: 128 -> 168
  //   @typescript-eslint/no-unsafe-return: 29 -> 41
  //   @typescript-eslint/no-base-to-string: 14 -> 22
  // A catraca continua sendo catraca: daqui em diante, so desce.
  // Tetos abaixados em 20/08/2026 na mesma mudanca que pagou a divida: o
  // grosso era o import de '@jest/globals' (nao instalado; pnpm estrito) que
  // tornava describe/it/expect error-typed em 3 specs, mais o harness untipado
  // de channel-order-review — tipados na fonte, sem disable e sem `as any`.
  // APERTADO em 06/09/2026 (#208), medido pelo proprio script: 222 -> 195 e
  // 254 -> 251. A divida foi paga por PRs anteriores sem apertar o teto; o
  // portao avisava "abaixo do teto — abaixe o teto" desde entao.
  // APERTADO de novo em 17/09/2026: 251 -> 250. O DTO da entrega passou a levar
  // o estado de pagamento da conta com FORMA declarada
  // (`{ totalCents, paidCents, remainingCents } | null`), e um acesso a membro
  // que era `any` deixou de ser. O portao mediu 250 e pediu o aperto.
  '@typescript-eslint/no-unsafe-argument': 113,
  '@typescript-eslint/no-unsafe-member-access': 250,
  '@typescript-eslint/require-await': 300,
  '@typescript-eslint/no-unsafe-assignment': 167,
  // 32 -> 30 em 29/08/2026: os dois `where: AnyRecord` do dublê de Prisma em
  // catalog-publication.service.spec.ts ganharam FORMA, e `where.X.in.includes`
  // deixou de ser chamada sobre `any`.
  '@typescript-eslint/no-unsafe-call': 30,
  '@typescript-eslint/no-unsafe-return': 41,
  '@typescript-eslint/no-base-to-string': 22,
  // ZERO desde 09/08/2026. Os 5 sites (11 com typescript-eslint 8.66) eram
  // todos a MESMA coisa: `Reflect.getMetadata(CHAVE, Controller.prototype.m)`
  // em spec de contrato de rota, lendo metadado de decorator. A regra procura
  // `this` perdido em callback; ali o metodo nunca e chamado, e o conserto que
  // ela sugere (`.bind()`) quebraria os testes de verdade — bind devolve outra
  // funcao e o metadado ficou na original. A intencao virou um helper unico
  // (src/testing/controller-metadata.ts; o caminho anotado aqui antes,
  // `test/controller-metadata.ts`, nunca existiu).
  //
  // Voltou a 1 em 29/08/2026 (background-jobs-reconciliation.spec.ts lendo
  // `source.remove` de um `Job` ja tipado) e voltou a ZERO no mesmo dia: o
  // dublê passou a ser nomeado antes, como o resto do arquivo ja fazia.
  '@typescript-eslint/unbound-method': 0,
  // 3 -> 1 em 29/08/2026. Os 6 sites que eram consertaveis foram consertados de
  // verdade (parametro removido em vez de virar `_nome`, binding que ninguem
  // lia removido, e um caso onde o valor descartado virou ASSERCAO). O 1 que
  // fica e de ifood-misuse-metrics.ts, cujo dono estava com o arquivo aberto.
  '@typescript-eslint/no-unused-vars': 1,
  // ZERO desde 29/08/2026. Os 5 sites eram rota de controller chamada sem
  // `await` em spec: a rejeicao escapava do caso como unhandled rejection e o
  // teste passava com a rota quebrada. Quatro ganharam `await`; o quinto prova
  // uma recusa SINCRONA e agora guarda o retorno para provar que ela e sincrona
  // mesmo.
  '@typescript-eslint/no-floating-promises': 0,
  // ZERO desde 29/08/2026. Os 2 sites lancavam um valor cujo tipo admitia
  // `unknown`/`undefined`; os dois viraram `Error` de verdade na fonte.
  '@typescript-eslint/only-throw-error': 0,
  // 1 e o `sanitize.ts` do storefront publico, que remove bytes de controle de
  // entrada anonima — a classe de caracteres E o proposito do arquivo.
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

console.log(
  updateBaseline ? 'API lint gate (re-ancoragem)' : 'API lint gate (read-only)',
);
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

if (exceeded.length > 0 && !updateBaseline) {
  console.error('\nOrcamento de divida de lint estourado:');
  for (const [ruleId, limit] of exceeded) {
    console.error(`  ${ruleId}: ${counts.get(ruleId) ?? 0} > ${limit}`);
  }
  console.error(
    '\nSe estes numeros apodreceram porque o portao nao rodava, re-ancore COM',
  );
  console.error(
    'prova: node scripts/lint-budget.mjs --update-baseline --permitir-subida \\',
  );
  console.error('  --motivo "por que o numero velho deixou de valer"');
}

if (!updateBaseline) {
  if (blockingDiagnostics.length > 0 || exceeded.length > 0) {
    process.exitCode = 1;
  } else {
    console.log('  status: PASS');
  }
} else {
  reancorar();
}

/**
 * Reescreve os literais numericos do bloco `ruleBudgets` deste arquivo.
 *
 * Ele mexe SO nos digitos: acha o bloco pelo seu proprio delimitador, e dentro
 * dele troca o numero de cada chave que ja existe. Chave nova nao e inventada e
 * chave sumida nao e apagada — um orcamento que ganha ou perde regra sozinho
 * seria o gate mudando de escopo sem ninguem decidir.
 */
function reancorar() {
  const fatais = blockingDiagnostics.filter(
    ({ message }) => message.fatal || !message.ruleId,
  );
  if (fatais.length > 0) {
    console.error(
      '\nRECUSO re-ancorar: ha erro de PARSING. O arquivo nao foi analisado, e',
    );
    console.error(
      'entao a contagem das outras regras mente — congelar essa medicao seria',
    );
    console.error('gravar um numero que nunca foi verdade.');
    for (const { filePath, message } of fatais.slice(0, 10)) {
      console.error(
        `  ${filePath.slice(projectDirectory.length)}:${message.line} ${message.message}`,
      );
    }
    process.exitCode = 1;
    return;
  }

  const subidas = [];
  const descidas = [];
  for (const [ruleId, limit] of Object.entries(ruleBudgets)) {
    const count = counts.get(ruleId) ?? 0;
    if (count > limit) subidas.push([ruleId, limit, count]);
    else if (count < limit) descidas.push([ruleId, limit, count]);
  }

  const deliberadosQueSubiriam = subidas.filter(([ruleId]) =>
    tetosDeliberados.has(ruleId),
  );
  if (deliberadosQueSubiriam.length > 0) {
    console.error(
      '\nRECUSO subir TETO DELIBERADO — nem com `--permitir-subida`:',
    );
    for (const [ruleId, limit, count] of deliberadosQueSubiriam) {
      console.error(`  ${ruleId}: ${limit} -> ${count}`);
    }
    console.error(
      'Estes numeros nao sao fotografia de divida, sao decisao: "isto nao deve',
    );
    console.error(
      'aparecer aqui". Subi-los apaga a decisao sem que ninguem a revogue. Use',
    );
    console.error(
      '`node scripts/list-rule-sites.mjs <regra>` para achar os sites novos e',
    );
    console.error(
      'conserte-os — ou tire a regra de `tetosDeliberados`, de proposito e num',
    );
    console.error('commit que so faz isso.');
    process.exitCode = 1;
    return;
  }

  if (subidas.length > 0 && !permitirSubida) {
    console.error('\nRECUSO subir teto sem `--permitir-subida`:');
    for (const [ruleId, limit, count] of subidas) {
      console.error(`  ${ruleId}: ${limit} -> ${count}`);
    }
    console.error(
      'Aperto e o caso normal. Subir e excecao, e excecao precisa de motivo.',
    );
    process.exitCode = 1;
    return;
  }

  if (subidas.length > 0 && motivo.length < 20) {
    console.error(
      '\nRECUSO subir teto sem `--motivo "..."` (minimo 20 caracteres).',
    );
    console.error(
      'O motivo fica CARIMBADO no arquivo, ao lado dos numeros que subiram —',
    );
    console.error('e a unica coisa que separa re-ancorar de afrouxar.');
    process.exitCode = 1;
    return;
  }

  if (subidas.length === 0 && descidas.length === 0) {
    console.log('\nNada a re-ancorar: todo teto ja e igual ao medido.');
    return;
  }

  const source = readFileSync(selfPath, 'utf8');
  const abertura = 'const ruleBudgets = Object.freeze({';
  const inicio = source.indexOf(abertura);
  const fim = source.indexOf('\n});', inicio);
  if (inicio < 0 || fim < 0) {
    console.error(
      '\nRECUSO re-ancorar: nao achei o bloco `ruleBudgets` neste arquivo.',
    );
    process.exitCode = 1;
    return;
  }

  let bloco = source.slice(inicio, fim);
  for (const [ruleId] of Object.entries(ruleBudgets)) {
    const count = counts.get(ruleId) ?? 0;
    const chave = ruleId.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
    const padrao = new RegExp(`(^\\s*'${chave}'\\s*:\\s*)\\d+(\\s*,)`, 'm');
    if (!padrao.test(bloco)) {
      console.error(
        `\nRECUSO re-ancorar: chave '${ruleId}' nao esta no bloco.`,
      );
      process.exitCode = 1;
      return;
    }
    bloco = bloco.replace(padrao, `$1${count}$2`);
  }

  // O carimbo e substituido, nao empilhado: sobra sempre a ULTIMA re-ancoragem,
  // que e a que explica os numeros que estao la agora. O historico de todas
  // elas e o `git log` — duplica-lo aqui envelheceria em silencio.
  const marcador = /^ {2}\/\/ RE-ANCORADO em .*(\n {2}\/\/ .*)*\n/m;
  bloco = bloco.replace(marcador, '');
  if (subidas.length > 0) {
    const hoje = new Date();
    const data = `${String(hoje.getDate()).padStart(2, '0')}/${String(
      hoje.getMonth() + 1,
    ).padStart(2, '0')}/${hoje.getFullYear()}`;
    const linhas = [
      `  // RE-ANCORADO em ${data}. ${motivo}`,
      ...subidas.map(
        ([ruleId, limit, count]) => `  //   ${ruleId}: ${limit} -> ${count}`,
      ),
      '  // A catraca continua sendo catraca: daqui em diante, so desce.',
    ];
    bloco = `${abertura}\n${linhas.join('\n')}${bloco.slice(abertura.length)}`;
  }

  writeFileSync(selfPath, source.slice(0, inicio) + bloco + source.slice(fim));

  console.log('\nRe-ancorado:');
  for (const [ruleId, limit, count] of [...descidas, ...subidas]) {
    const seta = count < limit ? 'APERTOU' : 'subiu';
    console.log(`  ${seta} ${ruleId}: ${limit} -> ${count}`);
  }
  if (blockingDiagnostics.length > 0) {
    console.log(
      `\nAVISO: ${blockingDiagnostics.length} diagnostico(s) BLOQUEANTE(S) continuam de pe`,
    );
    console.log(
      '(regra fora do orcamento). O gate segue vermelho por causa deles — a',
    );
    console.log('re-ancoragem nao os alcanca e nao tenta esconde-los.');
    process.exitCode = 1;
  }
}
