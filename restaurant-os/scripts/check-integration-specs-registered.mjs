#!/usr/bin/env node
/**
 * Impede que um spec de integracao nasca MORTO.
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
 * Este gate compara o que existe no disco com o que a lista declara e reprova a
 * diferenca nos DOIS sentidos — arquivo orfao e entrada apontando para arquivo
 * que nao existe mais.
 *
 * Uso: node scripts/check-integration-specs-registered.mjs
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import process from 'node:process';

const ROOT = new URL('..', import.meta.url).pathname.replace(
  /^\/([A-Za-z]:)/,
  '$1',
);
const API_SRC = join(ROOT, 'services', 'api', 'src');

const TEST_DIR = join(ROOT, 'services', 'api', 'test');
const SUFIXO = '.integration.spec.ts';

/**
 * TODAS as configuracoes de jest sao lidas, e nao so a de integracao.
 *
 * A primeira versao deste gate carregava so `jest-integration.json` e mantinha
 * uma lista de excecoes escrita a mao — e acusou dois specs de Redis que rodam,
 * corretamente, em suites proprias. Lista de excecao a mao tem o mesmo defeito
 * do problema que este arquivo veio resolver: ela envelhece calada.
 *
 * A pergunta certa nao e "esta na suite de integracao?", e sim "ALGUMA suite
 * executa este arquivo?".
 */
function configuracoesDeJest() {
  return readdirSync(TEST_DIR)
    .filter((nome) => nome.startsWith('jest-') && nome.endsWith('.json'))
    .map((nome) => join(TEST_DIR, nome));
}

function varrer(dir, saida = []) {
  for (const entrada of readdirSync(dir)) {
    const caminho = join(dir, entrada);
    if (statSync(caminho).isDirectory()) varrer(caminho, saida);
    else saida.push(caminho);
  }
  return saida;
}

const falhas = [];

/** Onde cada spec e declarado: caminho relativo -> arquivo de configuracao. */
const declaradoPor = new Map();
for (const config of configuracoesDeJest()) {
  const conteudo = JSON.parse(readFileSync(config, 'utf8'));
  for (const padrao of conteudo.testMatch ?? []) {
    const rel = padrao.replace('<rootDir>/', '').replaceAll('\\', '/');
    declaradoPor.set(rel, config);
  }
}

const noDisco = varrer(API_SRC)
  .filter((caminho) => caminho.endsWith(SUFIXO))
  .map((caminho) => relative(API_SRC, caminho).replaceAll('\\', '/'));

for (const rel of noDisco) {
  if (!declaradoPor.has(rel)) {
    falhas.push(`${rel} existe e NENHUMA suite o executa.`);
  }
}

const existentes = new Set(noDisco);
for (const [rel, config] of declaradoPor) {
  if (!rel.endsWith(SUFIXO)) continue;
  if (!existentes.has(rel)) {
    falhas.push(
      `${relative(ROOT, config).replaceAll('\\', '/')} aponta para ${rel}, que nao existe mais.`,
    );
  }
}

if (falhas.length > 0) {
  console.error('[integration-specs] FALHA — spec de integracao fora da suite:');
  for (const falha of falhas) console.error(`  ✗ ${falha}`);
  console.error(
    '\nA suite seleciona por lista manual. Toda vez que a lista e a pasta se',
  );
  console.error(
    'separam, um teste some em silencio e continua parecendo cobertura.',
  );
  process.exit(1);
}

console.log(
  '[integration-specs] OK — todo spec de integracao esta declarado na suite.',
);
