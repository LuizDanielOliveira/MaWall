import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

/**
 * O GATE DE ISOLAMENTO DO STOREFRONT PROVA O PROPRIO MECANISMO (Loja App v5,
 * onda 0 — 29/09/2026, plano 09-plan-v1 §3.2 / D24).
 *
 * `check-public-store-isolation.mjs` carrega os proprios casos de prova
 * (`SELF_TEST_CASES`) antes de varrer o modulo, e `--selftest` roda so eles.
 * Este teste e o que faz esses casos correrem tambem no `check:recovery-contract`
 * (o glob `scripts/tests/*.test.mjs`), em vez de so quando alguem chama o gate
 * — e le no fonte do gate as duas regras que a onda 0 acrescentou, para que
 * apaga-las por acidente seja uma falha de teste e nao um verde mais frouxo.
 */

const GATE = fileURLToPath(new URL('../check-public-store-isolation.mjs', import.meta.url));

function runGate(...args) {
  const result = spawnSync(process.execPath, [GATE, ...args], {
    encoding: 'utf8',
    windowsHide: true,
  });
  return { ...result, output: `${result.stdout}\n${result.stderr}` };
}

test('o autoteste do gate passa e cobre os casos da TENANT_WIDE_ALLOWLIST', () => {
  const { status, output } = runGate('--selftest');
  assert.equal(status, 0, output);
  assert.match(output, /autoteste do gate: (\d+) casos OK/);
  const casos = Number(output.match(/autoteste do gate: (\d+) casos OK/)[1]);
  // 8 casos de antes + 12 da onda 0 + 12 da revisao adversarial (chave
  // estrutural: OR, NOT, comentario, valor, AND, unica composta, Branch por
  // id, createMany por .map/lista, container opaco). Menos que isso e caso
  // apagado.
  assert.ok(casos >= 32, `esperava >= 32 casos de autoteste, achei ${casos}`);
});

test('o gate inteiro esta verde na arvore atual, com ZERO leituras de tenant inteiro autorizadas', () => {
  const { status, output } = runGate();
  assert.equal(status, 0, output);
  assert.match(output, /0 violacoes/);
  assert.match(output, /0 leitura\(s\) de tenant inteiro autorizada\(s\)/);
  assert.match(output, /OK — baseline zero mantido/);
});

test('as regras da onda 0 continuam escritas no gate', () => {
  const source = readFileSync(GATE, 'utf8');
  // A lista existe, nasce vazia, e as duas regras dela tem nome.
  assert.match(source, /const TENANT_WIDE_ALLOWLIST = \[\];/);
  assert.match(source, /"sem-identidade"/);
  assert.match(source, /"allowlist-invalida"/);
  // Uma entrada relaxa SO o branchId: o tenantId continua sendo cobrado
  // ANTES do desvio para a regra de identidade — e as chaves sao lidas da
  // ARVORE (primeiro nivel + AND), nunca do texto do container (revisao
  // adversarial da onda 0, M2).
  assert.match(source, /const entries = containerEntries\(property\.initializer\);[\s\S]*?if \(!keys\.has\("tenantId"\)\)[\s\S]*?if \(tenantWide\)[\s\S]*?identityKeys\.some\(\(key\) => keys\.has\(key\)\)/);
  assert.doesNotMatch(source, /containerText\.includes\(/);
  assert.doesNotMatch(source, /new RegExp\(`\(\^\|\[\^A-Za-z0-9_\$\]\)\$\{key\}/);
  // Allowlist morta vale para as duas listas.
  assert.match(source, /deadEntries\(allowlist, "GLOBAL_SWEEP_ALLOWLIST"\)/);
  assert.match(source, /deadEntries\(tenantWide, "TENANT_WIDE_ALLOWLIST"\)/);
});
