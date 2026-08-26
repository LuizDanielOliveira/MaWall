#!/usr/bin/env node
/**
 * MONEY-01 — QUEM AINDA NAO CABE NA REGRA, ANTES DE A REGRA PASSAR A VALER.
 *
 * As 32 restricoes `*_money01_check` existem no banco desde agosto e TODAS
 * estao `NOT VALID`. Isso significa uma coisa precisa: o Postgres as cobra de
 * toda linha NOVA e nunca conferiu as ANTIGAS. A afirmacao "nenhum valor
 * monetario invalido existe neste sistema" e, hoje, uma esperanca — e o unico
 * teste que a sustenta (`money01-regionalization.integration.spec.ts`) valida
 * as restricoes num banco DESCARTAVEL e limpo, ou seja, prova que os
 * predicados sao satisfaziveis, e nao que a producao os satisfaz.
 *
 * `ALTER TABLE ... VALIDATE CONSTRAINT` transforma a esperanca em fato — e e
 * uma operacao que NAO pode ser tentada as cegas. Ela varre a tabela inteira
 * sob `SHARE UPDATE EXCLUSIVE` e ABORTA na primeira linha que nao cabe. Numa
 * migration isso nao e um erro recuperavel: e um deploy que para no meio, com
 * parte das restricoes validadas e parte nao.
 *
 * Este relatorio existe para que a pergunta seja respondida ANTES: quantas
 * linhas, em quais tabelas, quebrariam. Ele e SOMENTE LEITURA — nao abre
 * transacao de escrita, nao cria nem altera nada.
 *
 * COMO ELE FUNCIONA. Le a definicao REAL de cada restricao no catalogo do
 * proprio banco (`pg_get_constraintdef`) e conta as linhas que a NEGAM. Nao ha
 * lista de predicados escrita a mao aqui de proposito: uma copia envelheceria
 * em silencio, e o relatorio passaria a medir uma regra que nao e mais a do
 * banco — exatamente o tipo de mentira que ele existe para evitar.
 *
 * `NULL` nao conta como violacao, e a omissao e deliberada: um CHECK em SQL
 * aceita nulo (a logica ternaria devolve NULL, nao FALSE), entao contar nulos
 * reportaria como divida o que o banco vai aceitar sem reclamar.
 *
 * USO:
 *   node scripts/money01-drift-report.mjs postgres://...
 *   node scripts/money01-drift-report.mjs postgres://... --json
 *
 * Sem argumento, usa DATABASE_URL.
 */

import { spawnSync } from 'node:child_process';
import process from 'node:process';

const args = process.argv.slice(2);
const JSON_OUT = args.includes('--json');
const url = args.find((a) => !a.startsWith('--')) ?? process.env.DATABASE_URL;

/** Uma consulta, uma linha de saida. `psql` porque e o que o repo ja usa. */
function consultar(sql) {
  const resultado = spawnSync(
    'psql',
    [url, '--no-psqlrc', '--quiet', '--tuples-only', '--no-align', '--command', sql],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
  );
  if (resultado.status !== 0) {
    const detalhe = (resultado.stderr || '').trim().split('\n').slice(0, 3).join(' ');
    throw new Error(`psql falhou: ${detalhe}`);
  }
  return resultado.stdout.trim();
}

/*
 * SO AS NAO VALIDADAS. Uma ja validada nao pode ter linha invalida — o proprio
 * banco garante —, e inclui-la gastaria uma varredura de tabela inteira para
 * confirmar o que ja e certo.
 */
const SQL_CONSTRAINTS = `
  SELECT c.conname
      || E'\\t' || c.conrelid::regclass::text
      || E'\\t' || regexp_replace(pg_get_constraintdef(c.oid), E'\\\\s+', ' ', 'g')
  FROM pg_constraint c
  WHERE c.conname LIKE '%money01%'
    AND c.contype = 'c'
    AND NOT c.convalidated
  ORDER BY c.conrelid::regclass::text, c.conname
`;

/*
 * O `regexp_replace` acima NAO e cosmetico.
 *
 * `pg_get_constraintdef` quebra a definicao em varias linhas quando ela e
 * longa, e a saida do `psql` e lida linha a linha aqui. Sem colapsar o espaco
 * em branco, UMA restricao com CHECK multilinha vira TRES linhas de relatorio:
 * duas delas com nome e tabela sem sentido, contadas como "definicao ilegivel".
 *
 * Foi exatamente o que aconteceu na primeira execucao deste script: 36
 * restricoes onde o banco tem 32, e cinco "ilegiveis" que eram pedacos das
 * outras. O relatorio inventava divida.
 */

function extrairExpressao(definition) {
  const match = /^CHECK\s*\((.*?)\)\s*(?:NOT VALID\s*)?$/is.exec(
    String(definition ?? '').trim(),
  );
  return match ? match[1] : null;
}

function main() {
  if (!url) {
    console.error(
      '[money01] sem URL de banco. Este relatorio le um banco REAL; contra um vazio ele nao tem valor nenhum.',
    );
    console.error('  uso: node scripts/money01-drift-report.mjs postgres://...');
    process.exit(2);
  }

  const linhas = consultar(SQL_CONSTRAINTS).split('\n').filter(Boolean);
  const findings = [];

  for (const linha of linhas) {
    const [name, table, definition] = linha.split('\t');
    const expressao = extrairExpressao(definition);
    if (!expressao) {
      findings.push({
        name,
        table,
        violations: null,
        note: 'definicao fora do formato esperado; confira a mao antes de validar',
      });
      continue;
    }
    /*
     * `NOT (expr)` e nao `expr = false`: os dois sao equivalentes para
     * booleano, e o primeiro deixa o NULL de fora sozinho — que e exatamente o
     * comportamento do proprio CHECK.
     */
    const total = consultar(
      `SELECT count(*) FROM ${table} WHERE NOT (${expressao})`,
    );
    findings.push({
      name,
      table,
      violations: Number(total),
      note: null,
    });
  }

  if (JSON_OUT) {
    console.log(JSON.stringify({ constraints: findings }, null, 2));
  } else {
    imprimir(findings);
  }

  /*
   * SAIDA 1 QUANDO HA DIVIDA. Um relatorio que sempre sai 0 vira uma etapa que
   * ninguem le; este e feito para poder entrar num pipeline e PARA-LO antes da
   * migration de validacao.
   */
  const comDivida = findings.filter(
    (f) => f.violations === null || f.violations > 0,
  );
  process.exit(comDivida.length > 0 ? 1 : 0);
}

function imprimir(findings) {
  console.log('MONEY-01 — DIVIDA HISTORICA ANTES DA VALIDACAO\n');
  if (findings.length === 0) {
    console.log('  Nenhuma restricao money01 pendente de validacao.');
    console.log(
      '\nVEREDITO: nada a fazer — ou elas ja foram validadas, ou este banco nao as tem.',
    );
    return;
  }
  for (const f of findings) {
    const contagem =
      f.violations === null ? 'ILEGIVEL' : String(f.violations).padStart(8);
    console.log(`  ${contagem}  ${f.name}  (${f.table})`);
    if (f.note) console.log(`            ${f.note}`);
  }
  const sujas = findings.filter((f) => f.violations !== 0);
  console.log('');
  if (sujas.length === 0) {
    console.log(
      `VEREDITO: ${findings.length} restricoes conferidas, nenhuma linha fora da regra.`,
    );
    console.log(
      'A migration de VALIDATE pode rodar: ela vai confirmar o que ja e verdade.',
    );
    return;
  }
  console.log(
    `VEREDITO: ${sujas.length} de ${findings.length} restricoes tem linha que NAO cabe.`,
  );
  console.log(
    'NAO rode a migration de VALIDATE antes de corrigir ou reclassificar essas linhas:',
  );
  console.log(
    'ela aborta na primeira, e o deploy para no meio — parte validada, parte nao.',
  );
}

try {
  main();
} catch (error) {
  console.error('[money01] falha ao gerar o relatorio:', error?.message ?? error);
  process.exit(2);
}
