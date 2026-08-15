#!/usr/bin/env node
/**
 * Impede que um spec nasca MORTO.
 *
 * O QUE ACONTECEU. `services/api/test/jest-integration.json` seleciona os
 * arquivos por uma LISTA MANUAL (`testMatch`), nao por padrao. Em 10/08/2026 um
 * spec de 226 linhas e 5 testes — `feature-flags.integration.spec.ts`, cobrindo
 * tabela append-only, trigger PL/pgSQL, lock consultivo e guard de rollback —
 * entrou no repositorio sem ser adicionado a lista. Resultado: ele nunca rodou.
 * Rodar por nome devolvia literalmente "0 matches".
 *
 * E o pior modo de falha possivel para um teste: ele APARECE no diff, aparece na
 * contagem de linhas, aparece na revisao. Parece cobertura. Nao ter o teste
 * seria melhor, porque a ausencia e visivel.
 *
 * A LISTA MANUAL E DELIBERADA e nao vai embora: ela e o que impede um spec caro
 * de entrar por acidente numa suite que roda em todo push. O conserto nao e
 * trocar a lista por um padrao — e fazer a divergencia entre a lista e a pasta
 * gritar em SEGUNDOS, e nao 40 minutos depois, no meio da bateria.
 *
 * COMO ELE FALA COM VOCE (as tres portas, da mais barata para a mais cara):
 *   1. `pnpm check:integration-registration` — ~1s, roda antes de escrever o
 *      primeiro `it()`, ou logo depois de criar o arquivo;
 *   2. `pretest:db-suite` em services/api/package.json — QUALQUER suite de banco
 *      (`test:integration`, `test:e2e`, ...) passa por aqui antes de criar o
 *      banco descartavel. E a porta que fecha o buraco de verdade: o
 *      desenvolvedor que roda a suite para "ver passar" descobre na hora, e nao
 *      recebe mais um "0 matches" sem explicacao;
 *   3. `pnpm gate:local` e `pnpm release:verify` — a rede de seguranca.
 *
 * O QUE ELE VERIFICA, nos tres sentidos:
 *   - todo `*.spec.ts` no disco e executado por ALGUMA suite de jest VIVA;
 *   - toda entrada de `testMatch` aponta para um arquivo que existe;
 *   - toda configuracao `jest-*.json` e invocada por algum script.
 *
 * POR QUE "ALGUMA SUITE", e nao "a suite de integracao". A primeira versao deste
 * gate carregava so `jest-integration.json` e mantinha uma lista de excecoes
 * escrita a mao — e acusou dois specs de Redis que rodam, corretamente, em
 * suites proprias. Lista de excecao a mao tem o mesmo defeito do problema que
 * este arquivo veio resolver: ela envelhece calada.
 *
 * POR QUE `*.spec.ts`, e nao so `*.integration.spec.ts`. A versao anterior so
 * olhava para o sufixo de integracao, e com isso deixava aberto um buraco da
 * mesma familia: `jest-unit.json` exclui por `testPathIgnorePatterns` uma lista
 * MANUAL de specs de projecao (`deadline.projection.spec.ts` e companhia) que
 * moram na suite de integracao. Tirar um deles do `testMatch` da integracao —
 * ou renomear o arquivo — deixava o spec excluido da unitaria e nao incluido em
 * lugar nenhum, exatamente o mesmo teste-fantasma, e o gate antigo passava
 * verde porque o nome nao terminava em `.integration.spec.ts`.
 *
 * Uso: pnpm check:integration-registration
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// `fileURLToPath`, e nao `URL#pathname`: o pathname vem percent-encoded, entao
// um checkout debaixo de "C:\Users\Joao Silva\" virava ".../Joao%20Silva/..." e
// o gate morria com ENOENT falando de um caminho que existe.
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const API = join(ROOT, 'services', 'api');
const TEST_DIR = join(API, 'test');
const SUFIXO_INTEGRACAO = '.integration.spec.ts';
const SUITE_PADRAO = join(TEST_DIR, 'jest-integration.json');

/** Pastas varridas atras de spec. Caminho absoluto -> rotulo para mensagem. */
const PASTAS_DE_SPEC = [join(API, 'src'), TEST_DIR];

const posix = (caminho) => caminho.replaceAll('\\', '/');
const doRepo = (caminho) => posix(relative(ROOT, caminho));

function varrer(dir, saida = []) {
  for (const entrada of readdirSync(dir)) {
    const caminho = join(dir, entrada);
    if (statSync(caminho).isDirectory()) varrer(caminho, saida);
    else saida.push(caminho);
  }
  return saida;
}

const falhas = [];

/**
 * Cada `jest-*.json` de services/api/test vira um descritor com o suficiente
 * para responder "esta suite executaria este arquivo?" do mesmo jeito que o
 * jest responderia: `rootDir` resolvido, `testMatch` literal, `testRegex` e
 * `testPathIgnorePatterns` como expressoes regulares sobre o caminho completo.
 */
function carregarSuites() {
  return readdirSync(TEST_DIR)
    .filter((nome) => nome.startsWith('jest-') && nome.endsWith('.json'))
    .map((nome) => {
      const arquivo = join(TEST_DIR, nome);
      const conteudo = JSON.parse(readFileSync(arquivo, 'utf8'));
      const rootDir = resolve(TEST_DIR, conteudo.rootDir ?? '.');
      return {
        arquivo,
        rotulo: doRepo(arquivo),
        rootDir,
        testMatch: (conteudo.testMatch ?? []).map((padrao) => ({
          padrao,
          absoluto: resolve(rootDir, padrao.replace('<rootDir>/', '')),
        })),
        testRegex: conteudo.testRegex ? new RegExp(conteudo.testRegex) : null,
        ignorar: (conteudo.testPathIgnorePatterns ?? []).map(
          (padrao) => new RegExp(padrao),
        ),
      };
    });
}

/**
 * Uma configuracao `jest-*.json` que NINGUEM invoca e o teste-fantasma com
 * outra roupa: os specs declarados nela parecem registrados — para este gate,
 * inclusive — e nao rodam nunca. Cada configuracao precisa ser citada por algum
 * script de `services/api/package.json` ou pela lista `ALLOWED_SUITES` do runner
 * de banco, que e quem de fato decide o que pode rodar contra Postgres.
 */
const invocadores = [
  Object.values(
    JSON.parse(readFileSync(join(API, 'package.json'), 'utf8')).scripts ?? {},
  ).join('\n'),
  readFileSync(join(TEST_DIR, 'run-db-suite.mjs'), 'utf8'),
].join('\n');

const todasAsSuites = carregarSuites();
for (const suite of todasAsSuites) {
  const nome = suite.rotulo.split('/').pop();
  suite.viva = invocadores.includes(nome);
  if (!suite.viva) {
    falhas.push(
      `${suite.rotulo} existe e NENHUM script a invoca.\n` +
        `      Os specs declarados nela estao mortos e parecem cobertura.\n` +
        `      Conserto: cite-a num script de services/api/package.json (e em ALLOWED_SUITES\n` +
        `      de services/api/test/run-db-suite.mjs, se ela precisar de banco), ou apague o arquivo.`,
    );
  }
}
// So as suites vivas contam como "alguem executa este spec".
const suites = todasAsSuites.filter((suite) => suite.viva);

/**
 * `testMatch` do jest aceita glob. Aqui ele e comparado como caminho LITERAL de
 * proposito — e a lista e manual justamente para nao ter padrao. Se algum dia
 * alguem escrever um glob, o gate para e diz isso, em vez de casar por engano
 * (ou deixar de casar) e voltar a esconder spec morto.
 */
for (const suite of suites) {
  for (const { padrao } of suite.testMatch) {
    if (/[*?[\]{}!]/.test(padrao)) {
      falhas.push(
        `${suite.rotulo} usa glob em testMatch ("${padrao}"). Este gate compara caminho literal; troque por caminhos explicitos ou ensine o glob a ele.`,
      );
    }
  }
}

function suitesQueExecutam(absoluto) {
  const alvo = posix(absoluto);
  return suites.filter((suite) => {
    if (!alvo.startsWith(`${posix(suite.rootDir)}/`)) return false;
    if (suite.ignorar.some((regex) => regex.test(alvo))) return false;
    if (suite.testMatch.length > 0) {
      return suite.testMatch.some(
        ({ absoluto: esperado }) => posix(esperado) === alvo,
      );
    }
    return suite.testRegex ? suite.testRegex.test(alvo) : false;
  });
}

const noDisco = PASTAS_DE_SPEC.flatMap((pasta) => varrer(pasta)).filter(
  (caminho) => caminho.endsWith('.spec.ts'),
);

for (const absoluto of noDisco) {
  if (suitesQueExecutam(absoluto).length > 0) continue;

  const rotulo = doRepo(absoluto);
  if (absoluto.endsWith(SUFIXO_INTEGRACAO)) {
    const entrada = `"<rootDir>/${posix(relative(join(API, 'src'), absoluto))}"`;
    falhas.push(
      `${rotulo} existe e NENHUMA suite o executa.\n` +
        `      Conserto: acrescente ${entrada} ao "testMatch" de ${doRepo(SUITE_PADRAO)}\n` +
        `      (ou de outra suite, se ele precisar de Redis/Kafka em vez de so Postgres).`,
    );
  } else {
    falhas.push(
      `${rotulo} existe e NENHUMA suite o executa.\n` +
        `      Ele nao casa com nenhum testMatch/testRegex, ou algum testPathIgnorePatterns o exclui.`,
    );
  }
}

const existentes = new Set(noDisco.map(posix));
for (const suite of suites) {
  for (const { padrao, absoluto } of suite.testMatch) {
    if (existentes.has(posix(absoluto))) continue;
    falhas.push(
      `${suite.rotulo} aponta para ${padrao}, que nao existe mais.\n` +
        `      Conserto: remova a linha, ou corrija o caminho se o arquivo foi movido.`,
    );
  }
}

if (falhas.length > 0) {
  console.error('[integration-specs] FALHA — spec fora de toda suite:');
  for (const falha of falhas) console.error(`  ✗ ${falha}`);
  console.error(
    '\nA suite seleciona por lista manual, e isso e deliberado. Toda vez que a',
  );
  console.error(
    'lista e a pasta se separam, um teste some em silencio e continua parecendo',
  );
  console.error('cobertura no diff, na contagem de linhas e na revisao.');
  console.error(
    '\nDepois de editar a lista, confira em ~1s: pnpm check:integration-registration',
  );
  process.exit(1);
}

console.log(
  `[integration-specs] OK — ${noDisco.length} specs no disco, todos executados por alguma das ${suites.length} suites vivas.`,
);
