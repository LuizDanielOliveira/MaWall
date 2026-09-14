import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A FAIXA DE ORIGEM NAO AFIRMA NUMERO QUE A TELA NAO PODE GARANTIR.
 *
 * O dono viu "Todos 0 · iFood 0 · Loja online 0 · Casa 0" ao lado de "Prontos
 * p/ sair 5". Com dados frescos isso e impossivel (as tres origens sao todas
 * as origens, e cada agregado inclui o READY): so sai de consulta com erro que
 * guardou o dado velho, de consulta sem resposta ou de consulta atrasada. A
 * regra e avaliada aqui de verdade, com as mesmas formas que o react-query
 * entrega (`data`, `isError`, `dataUpdatedAt`).
 */
registerTsxHooks();

const {
  ORIGIN_COUNT_STALE_MS,
  activeFromSummary,
  activeByOriginFromSummary,
  buildOriginCounts,
  needsLegacyOriginSummaries,
  originActiveCount,
} = await import("../components/orders/orders-origin-counts.ts");

const T0 = Date.parse("2026-09-12T19:00:00.000Z");

const resumo = (byStatus, extra = {}) => ({
  data: { byStatus },
  isError: false,
  dataUpdatedAt: T0,
  ...extra,
});

const cinco = { READY: 5, DELIVERED: 7, CANCELLED: 2 };
const zero = { DELIVERED: 1 };

test("caminho feliz: cada origem conta os ATIVOS e Todos e a soma", () => {
  const counts = buildOriginCounts({
    ifood: resumo({ DRAFT: 1, IN_PREPARATION: 2, DELIVERED: 9 }),
    link: resumo({ SENT: 1, PARTIALLY_READY: 1 }),
    house: resumo(cinco),
    total: resumo({ DRAFT: 1, SENT: 1, IN_PREPARATION: 2, PARTIALLY_READY: 1, READY: 5 }),
  });
  assert.deepEqual(counts, { ALL: 10, IFOOD: 3, PUBLIC_LINK: 2, INTERNAL: 5 });
  // Entregues e cancelados nunca entram: sao historico, nao decisao.
  assert.equal(activeFromSummary({ byStatus: { DELIVERED: 40, CANCELLED: 3 } }), 0);
});

test("consulta com erro nao vira zero: a origem fica sem numero, e Todos tambem", () => {
  const counts = buildOriginCounts({
    // O react-query guarda o dado velho depois de um refetch que falhou.
    ifood: resumo(zero, { isError: true }),
    link: resumo(zero),
    house: resumo(cinco),
    total: resumo(cinco),
  });
  assert.equal(counts.IFOOD, undefined, "erro afirmou um numero");
  assert.equal(counts.PUBLIC_LINK, 0, "a origem sadia perdeu o numero");
  assert.equal(counts.INTERNAL, 5);
  assert.equal(counts.ALL, undefined, "Todos somou uma parte desconhecida");
});

test("consulta sem resposta nao vira zero", () => {
  const counts = buildOriginCounts({
    ifood: { data: undefined, isError: false, dataUpdatedAt: 0 },
    link: resumo(zero),
    house: resumo(cinco),
    total: resumo(cinco),
  });
  assert.equal(counts.IFOOD, undefined);
  assert.equal(counts.ALL, undefined);
});

test("troca de periodo nao apresenta o placeholder do periodo anterior como contagem atual", () => {
  const placeholder = resumo(cinco, { isPlaceholderData: true, dataUpdatedAt: 0 });
  const counts = buildOriginCounts({
    ifood: placeholder,
    link: placeholder,
    house: placeholder,
    total: placeholder,
  });
  assert.deepEqual(counts, {
    ALL: undefined,
    IFOOD: undefined,
    PUBLIC_LINK: undefined,
    INTERNAL: undefined,
  });
  // Uma resposta nova nao legitima as partes ainda emprestadas do outro periodo.
  assert.equal(originActiveCount(placeholder, resumo(cinco)), undefined);
  assert.equal(originActiveCount(resumo(cinco, { isPlaceholderData: true }), resumo(cinco)), undefined);
});

test("legado DELIVERED ainda operacional invalida somente o agregado da origem e Todos", () => {
  const counts = buildOriginCounts({
    ifood: resumo({ READY: 2, DELIVERED: 1 }),
    link: resumo({ SENT: 1 }),
    house: resumo({ IN_PREPARATION: 1 }),
    total: resumo({ READY: 2, SENT: 1, IN_PREPARATION: 1, DELIVERED: 1 }),
    visibleOperationalOrders: [{ id: "6374", origin: "IFOOD", status: "DELIVERED" }],
  });
  assert.deepEqual(counts, { ALL: undefined, IFOOD: undefined, PUBLIC_LINK: 1, INTERNAL: 1 });
});

test("origem atrasada mais de uma batida em relacao ao agregado dos chips perde o numero", () => {
  const velho = T0 - ORIGIN_COUNT_STALE_MS - 1;
  const total = resumo(cinco, { dataUpdatedAt: T0 });
  assert.equal(
    originActiveCount(resumo(zero, { dataUpdatedAt: velho }), total),
    undefined,
    "um zero de mais de 30 s atras contradiz o 'Prontos p/ sair 5' de agora",
  );
  // Dentro da mesma batida continua valendo.
  assert.equal(
    originActiveCount(resumo(zero, { dataUpdatedAt: T0 - ORIGIN_COUNT_STALE_MS }), total),
    0,
  );
  // Origem MAIS NOVA que o agregado nao e atraso.
  assert.equal(originActiveCount(resumo(cinco, { dataUpdatedAt: T0 + 60_000 }), total), 5);
});

test("a soma abaixo do total do periodo nao vira Todos (o caso da captura do dono)", () => {
  const counts = buildOriginCounts({
    ifood: resumo(zero),
    link: resumo(zero),
    house: resumo(zero),
    total: resumo(cinco),
  });
  assert.deepEqual(
    counts,
    { ALL: undefined, IFOOD: 0, PUBLIC_LINK: 0, INTERNAL: 0 },
    "Todos 0 ao lado de 5 prontos voltou",
  );
});

test("sem o agregado do periodo, Todos nao e afirmado", () => {
  for (const total of [
    undefined,
    { data: undefined, isError: false, dataUpdatedAt: 0 },
    resumo(cinco, { isError: true }),
  ]) {
    const counts = buildOriginCounts({
      ifood: resumo(zero),
      link: resumo(zero),
      house: resumo(cinco),
      total,
    });
    assert.equal(counts.ALL, undefined);
    assert.equal(counts.INTERNAL, 5, "a parte sadia nao depende do total");
  }
});

const unified = (extra = {}) => ({
  data: {
    byStatus: { DRAFT: 2, READY: 3, DELIVERED: 7, CANCELLED: 1 },
    activeByOrigin: { IFOOD: 2, PUBLIC_LINK: 0, INTERNAL: 3 },
  },
  isError: false, dataUpdatedAt: T0,
  ...extra,
});

test("resumo unificado fornece todas as origens sem respostas legadas", () => {
  const total = unified();
  assert.equal(needsLegacyOriginSummaries(total), false);
  assert.deepEqual(buildOriginCounts({ total }), { ALL: 5, IFOOD: 2, PUBLIC_LINK: 0, INTERNAL: 3 });
  assert.deepEqual(buildOriginCounts({
    total, ifood: resumo({ READY: 99 }), link: resumo({ READY: 99 }), house: resumo({ READY: 99 }),
    visibleOperationalOrders: [{ id: "legacy", origin: "IFOOD", status: "DELIVERED" }],
  }), { ALL: undefined, IFOOD: undefined, PUBLIC_LINK: 0, INTERNAL: 3 });
});

test("fallback aguarda resposta e preserva API antiga, erro e rollback", () => {
  assert.equal(needsLegacyOriginSummaries({ isError: false, dataUpdatedAt: 0 }), false);
  assert.equal(needsLegacyOriginSummaries(unified({ isPlaceholderData: true })), false);
  assert.equal(needsLegacyOriginSummaries(resumo(cinco)), true);
  assert.equal(needsLegacyOriginSummaries(unified({ isError: true })), true);
  assert.deepEqual(buildOriginCounts({ total: unified({ isError: true }) }), {
    ALL: undefined, IFOOD: undefined, PUBLIC_LINK: undefined, INTERNAL: undefined,
  });
  assert.deepEqual(buildOriginCounts({ total: unified({ isPlaceholderData: true }) }), {
    ALL: undefined, IFOOD: undefined, PUBLIC_LINK: undefined, INTERNAL: undefined,
  });
});

test("campo unificado parcial, negativo, decimal ou incoerente nao suprime fallback", () => {
  for (const activeByOrigin of [
    null, {}, [], { IFOOD: 2, INTERNAL: 3 },
    { IFOOD: -1, PUBLIC_LINK: 0, INTERNAL: 6 },
    { IFOOD: 2.5, PUBLIC_LINK: 0, INTERNAL: 2.5 },
    { IFOOD: "2", PUBLIC_LINK: 0, INTERNAL: 3 },
    { IFOOD: 0, PUBLIC_LINK: 0, INTERNAL: 0 },
  ]) {
    const source = unified();
    source.data.activeByOrigin = activeByOrigin;
    assert.equal(activeByOriginFromSummary(source.data), undefined);
    assert.equal(needsLegacyOriginSummaries(source), true);
  }
  const empty = { byStatus: {}, activeByOrigin: { IFOOD: 0, PUBLIC_LINK: 0, INTERNAL: 0 } };
  assert.deepEqual(activeByOriginFromSummary(empty), empty.activeByOrigin);
});
