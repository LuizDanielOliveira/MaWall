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

/**
 * As entradas da TENANT_WIDE_ALLOWLIST, lidas do FONTE do gate.
 *
 * A onda 0 entregou a lista VAZIA e este teste cobrava `= [];`. A onda 1b
 * (29/09/2026) acrescentou as leituras de rede que o plano previu (filiais
 * irmas, clube de pontos, conta do cliente, historico da conta) — e o teste
 * passou a reprovar o PROGRESSO, nao um defeito. O que ele precisa proteger nao
 * e "a lista e vazia", e sim o contrato de cada entrada: mora em
 * `public-store/`, nomeia ao menos uma chave de identidade e escreve o motivo.
 * Entrada morta continua reprovando no proprio gate (`allowlist-morta`).
 */
function tenantWideEntries(source) {
  const start = source.indexOf('const TENANT_WIDE_ALLOWLIST = [');
  assert.notEqual(start, -1, 'TENANT_WIDE_ALLOWLIST sumiu do gate');
  const end = source.indexOf('\n];', start);
  assert.notEqual(end, -1, 'nao achei o fim da TENANT_WIDE_ALLOWLIST');
  const block = source.slice(start, end);
  return block
    .split(/\n  \{\n/)
    .slice(1)
    .map((entry) => ({
      file: entry.match(/file:\s*"([^"]+)"/)?.[1] ?? null,
      identityKeys: (entry.match(/identityKeys:\s*\[([^\]]*)\]/)?.[1] ?? '')
        .split(',')
        .map((key) => key.trim().replace(/^"|"$/g, ''))
        .filter(Boolean),
      // String JS com escape (`\"mostrar\"` aparece no motivo de uma entrada).
      reason: entry.match(/reason:\s*\n?\s*"((?:[^"\\]|\\.)*)"/)?.[1] ?? '',
    }));
}

test('o gate inteiro esta verde na arvore atual, e toda leitura de tenant inteiro e uma entrada viva', () => {
  const { status, output } = runGate();
  assert.equal(status, 0, output);
  assert.match(output, /0 violacoes/);
  assert.match(output, /OK — baseline zero mantido/);
  // A contagem impressa pelo gate e a de consultas AUTORIZADAS por entrada; a
  // lista tem de ter pelo menos uma entrada por consulta autorizada — nunca
  // consulta autorizada sem entrada escrita.
  const autorizadas = Number(
    output.match(/(\d+) leitura\(s\) de tenant inteiro autorizada\(s\)/)?.[1] ?? NaN,
  );
  assert.ok(Number.isInteger(autorizadas), output);
  const entradas = tenantWideEntries(readFileSync(GATE, 'utf8'));
  assert.ok(
    autorizadas >= entradas.length,
    `o gate autorizou ${autorizadas} consulta(s) para ${entradas.length} entrada(s): alguma entrada nao casou com consulta nenhuma`,
  );
});

test('cada entrada da TENANT_WIDE_ALLOWLIST mora em public-store, nomeia identidade e escreve o motivo', () => {
  const entradas = tenantWideEntries(readFileSync(GATE, 'utf8'));
  for (const [index, entrada] of entradas.entries()) {
    const rotulo = `entrada ${index + 1} (${entrada.file ?? 'sem file'})`;
    assert.ok(entrada.file, `${rotulo}: sem file`);
    assert.ok(
      entrada.file.startsWith('services/api/src/public-store/'),
      `${rotulo}: leitura de tenant inteiro FORA de public-store/ (D24 proibe mover o arquivo para fugir do gate)`,
    );
    assert.ok(entrada.identityKeys.length > 0, `${rotulo}: sem chave de identidade`);
    assert.ok(entrada.reason.length >= 40, `${rotulo}: motivo curto demais ou ausente`);
  }
});

test('as regras da onda 0 continuam escritas no gate', () => {
  const source = readFileSync(GATE, 'utf8');
  // A lista existe e as duas regras dela tem nome.
  assert.match(source, /const TENANT_WIDE_ALLOWLIST = \[/);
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
