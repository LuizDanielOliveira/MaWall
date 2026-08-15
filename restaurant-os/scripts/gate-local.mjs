#!/usr/bin/env node
/**
 * A PROVA QUE O CI FAZIA, agora obrigatoria antes do push.
 *
 * POR QUE ISTO EXISTE. Em 10/08/2026 a conta esgotou a cota do GitHub Actions e
 * o dono decidiu nao aumentar o plano. Todo push passou a abrir um run que morre
 * em ~3 segundos sem executar um unico step. E como o Railway espera o check
 * suite do commit antes de publicar, e um check suite que FALHA e um "nao" (e
 * nao um "sem resposta"), o deploy parou de acontecer em silencio: main andou
 * dois commits e producao seguiu servindo o anterior, sem erro visivel.
 *
 * O disparo automatico foi desligado em `.github/workflows/ci.yml`. Isto aqui e
 * a outra metade da decisao: a verificacao nao pode simplesmente sumir junto.
 *
 * REGRA DE OURO: rodar ANTES de `git push`. Verde aqui e a unica coisa que hoje
 * separa um deploy bom de um deploy quebrado.
 *
 * O QUE ELE NAO COBRE, e esta escrito para nao ser esquecido:
 *  - suites que precisam de Postgres (`test:integration`, `test:e2e`) e de Redis
 *    ficam de fora do caminho padrao porque exigem servico de pe. Use
 *    `--com-banco` quando a mudanca tocar schema, migracao ou consulta;
 *  - os gates de navegador exigem o container Linux (a geometria da baseline e
 *    gravada la). Rode `pnpm check:web:browser:rebaseline` quando mexer em
 *    layout.
 */

import { spawnSync } from 'node:child_process';
import process from 'node:process';

const comBanco = process.argv.includes('--com-banco');

/**
 * A ordem importa: o que falha rapido e barato vem antes. Nao adianta esperar
 * 90 segundos de suite unitaria para descobrir que o typecheck ja estava
 * quebrado.
 */
const ETAPAS = [
  { nome: 'typecheck do front', comando: 'pnpm', args: ['exec', 'tsc', '--noEmit', '-p', 'apps/web/tsconfig.json'] },
  { nome: 'build da API (typecheck do back)', comando: 'pnpm', args: ['--filter', 'api', 'build'] },
  { nome: 'escopo de tenant', comando: 'node', args: ['./scripts/check-tenant-query-scoping.mjs'] },
  { nome: 'specs de integracao registrados', comando: 'node', args: ['./scripts/check-integration-specs-registered.mjs'] },
  // Ate 15/08/2026 este contrato existia e NAO era executado por lugar nenhum:
  // so aparecia como comando avulso no README de packages/help-catalog. Gate que
  // ninguem roda tem exatamente o mesmo valor de um teste fora da suite.
  { nome: 'catalogo de ajuda', comando: 'node', args: ['./scripts/check-help-catalog.mjs'] },
  // Mesma historia: existia o script e o atalho `check:provider-goldens`, e
  // nenhum runner o chamava — nem gate:local, nem release:verify, nem o CI da
  // raiz. Golden de provedor que ninguem confere e fixture que envelhece calada.
  { nome: 'goldens de provedor de IA', comando: 'node', args: ['./services/api/scripts/check-provider-goldens.mjs'] },
  { nome: 'adocao de i18n', comando: 'node', args: ['./scripts/check-i18n-adoption.mjs'] },
  { nome: 'adocao de tokens', comando: 'node', args: ['./scripts/check-token-adoption.mjs'] },
  { nome: 'contrato de design', comando: 'node', args: ['./scripts/check-web-design-contract.mjs'] },
  { nome: 'contrato de acessibilidade', comando: 'node', args: ['./scripts/check-web-accessibility-contract.mjs'] },
  { nome: 'seguranca do front', comando: 'node', args: ['./scripts/check-web-security-baseline.mjs'] },
  { nome: 'exposicao de segredo no front', comando: 'node', args: ['./scripts/check-frontend-secret-exposure.mjs'] },
  { nome: 'orcamento de lint da API', comando: 'pnpm', args: ['--filter', 'api', 'lint'] },
  { nome: 'orcamento de lint do front', comando: 'pnpm', args: ['--filter', 'web', 'lint'] },
  { nome: 'contratos do front', comando: 'pnpm', args: ['--filter', 'web', 'test'] },
  { nome: 'unitarios da API', comando: 'pnpm', args: ['--filter', 'api', 'test:unit'] },
];

if (comBanco) {
  ETAPAS.push({
    nome: 'integracao (Postgres real)',
    comando: 'pnpm',
    args: ['--filter', 'api', 'test:integration'],
    exigeBanco: true,
  });
  // A jornada da conta RECEM-PROVISIONADA. Toda suite acima roda sobre o tenant
  // demo, cheio de dados; esta cria um tenant do zero pelo caminho real de
  // producao e o opera pela rota HTTP. Exige tambem REDIS_URL — sem ele o
  // proprio processo recusa a partida em vez de pular calado.
  ETAPAS.push({
    nome: 'conta nova ponta a ponta (Postgres + Redis reais)',
    comando: 'pnpm',
    args: ['test:fresh-account:gate'],
    exigeBanco: true,
  });
}

const inicio = Date.now();
const falhas = [];

for (const [indice, etapa] of ETAPAS.entries()) {
  const rotulo = `[${indice + 1}/${ETAPAS.length}] ${etapa.nome}`;
  process.stdout.write(`${rotulo}...\n`);

  if (etapa.exigeBanco && !process.env.TEST_DATABASE_URL) {
    falhas.push(
      `${etapa.nome}: TEST_DATABASE_URL nao definida — a suite nao roda sem banco, e pular em silencio seria o mesmo erro que este arquivo veio consertar.`,
    );
    continue;
  }

  const resultado = spawnSync(etapa.comando, etapa.args, {
    stdio: 'inherit',
    // `shell` no Windows porque `pnpm` e um .cmd — sem isto o spawn falha com
    // ENOENT e parece que a ferramenta nao existe.
    shell: process.platform === 'win32',
  });

  if (resultado.status !== 0) {
    falhas.push(`${etapa.nome}: saiu com codigo ${resultado.status ?? 'nulo'}`);
    // Nao para na primeira: ver TODAS as falhas de uma vez economiza rodadas.
  }
}

const minutos = ((Date.now() - inicio) / 60000).toFixed(1);

if (falhas.length > 0) {
  console.error(`\n[gate:local] FALHA em ${falhas.length} etapa(s) (${minutos} min):`);
  for (const falha of falhas) console.error(`  ✗ ${falha}`);
  console.error('\nNAO empurre. Com o CI fora do ar, este e o unico gate que existe.');
  process.exit(1);
}

console.log(`\n[gate:local] OK — ${ETAPAS.length} etapas verdes em ${minutos} min.`);
if (!comBanco) {
  console.log(
    '[gate:local] Lembrete: mexeu em schema, migracao ou consulta? rode com --com-banco.',
  );
}
console.log(
  '[gate:local] Lembrete: mexeu em layout? regrave a baseline no container (pnpm check:web:browser:rebaseline).',
);
