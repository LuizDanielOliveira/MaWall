import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();

const { applyRunToSnapshot, isStrictlyNewer, monotonicSnapshot } =
  await import("../components/delivery/snapshot-monotonic.ts");
const { replaceEqualDeep } = await import("@tanstack/react-query");

/*
 * P18 — O INSTANTANEO ATRASADO NAO REGRIDE (27/09/2026).
 *
 * O que estes testes prendem: a versao do servidor decide, e so quando o
 * cache e ESTRITAMENTE mais novo; a corrida mantida leva as paradas dela no
 * empate; ausencia segue o servidor; e nada e copiado sem necessidade (o
 * structural sharing continua reconhecendo o que nao mudou).
 */

const run = (id, version, over = {}) => ({
  id,
  legacy: false,
  version,
  courierId: `courier-${id}`,
  dispatchedAt: "2026-09-27T10:00:00.000Z",
  stopIds: [`${id}-s1`, `${id}-s2`],
  changeFundCents: 2000,
  returnDueAt: null,
  courierReportedReturnAt: null,
  returnedAt: null,
  collectedAt: null,
  collectionReceiptId: null,
  settlementPendingReason: null,
  closedAt: null,
  phase: "RETURNING",
  collect: { summaryVersion: `sv-${id}-${version}`, expectedCashCents: 10000 },
  ...over,
});
const delivery = (id, version, over = {}) => ({
  id,
  version,
  code: id,
  status: "DELIVERED",
  settledAt: null,
  returnedAt: null,
  ...over,
});
const snap = (runs, deliveries, over = {}) => ({
  serverNow: "2026-09-27T10:30:00.000Z",
  stats: { dispatched: runs.length },
  runs,
  deliveries,
  ...over,
});

test("isStrictlyNewer: so versao maior e legivel dos DOIS lados", () => {
  assert.equal(isStrictlyNewer({ version: 5 }, { version: 4 }), true);
  assert.equal(isStrictlyNewer({ version: 4 }, { version: 4 }), false);
  assert.equal(isStrictlyNewer({ version: 3 }, { version: 4 }), false);
  assert.equal(isStrictlyNewer({}, { version: 4 }), false);
  assert.equal(isStrictlyNewer({ version: 5 }, {}), false);
  assert.equal(isStrictlyNewer({ version: Number.NaN }, { version: 1 }), false);
  assert.equal(isStrictlyNewer(null, { version: 1 }), false);
});

test("P18: o poll que saiu antes do 409 chega depois e NAO desfaz a corrida v5 do cache", () => {
  // O cache ja tem a corrida gravada por applyRunCurrent (v5, resumo novo).
  const cachedRun = run("a", 5, {
    collect: { summaryVersion: "sv-a-5", expectedCashCents: 12000 },
  });
  const cachedStops = [delivery("a-s1", 7), delivery("a-s2", 4)];
  const cached = snap(
    [cachedRun, run("b", 2)],
    [...cachedStops, delivery("b-s1", 1)],
  );
  // O poll atrasado traz a corrida v4 e as paradas da mesma era.
  const late = snap(
    [run("a", 4), run("b", 3)],
    [
      delivery("a-s1", 7, { settledAt: null }),
      delivery("a-s2", 4),
      delivery("b-s1", 2),
    ],
    { serverNow: "2026-09-27T10:31:00.000Z" },
  );
  const merged = monotonicSnapshot(cached, late);
  assert.notEqual(merged, late);
  assert.equal(
    merged.runs[0],
    cachedRun,
    "a corrida mais nova do cache fica, inteira",
  );
  assert.equal(merged.runs[0].collect.expectedCashCents, 12000);
  assert.equal(
    merged.runs[1],
    late.runs[1],
    "a outra corrida subiu de versao: vale a que chegou",
  );
  // As paradas da corrida mantida ficam no empate; a da outra corrida segue o servidor.
  assert.equal(merged.deliveries[0], cachedStops[0]);
  assert.equal(merged.deliveries[1], cachedStops[1]);
  assert.equal(merged.deliveries[2], late.deliveries[2]);
  // O resto do instantaneo e o que chegou.
  assert.equal(merged.serverNow, "2026-09-27T10:31:00.000Z");
  assert.equal(merged.stats, late.stats);
});

test("P18: a parada de uma corrida mantida que chegou com versao MAIOR continua vencendo", () => {
  const cached = snap(
    [run("a", 5)],
    [delivery("a-s1", 7), delivery("a-s2", 4)],
  );
  const late = snap([run("a", 4)], [delivery("a-s1", 8), delivery("a-s2", 4)]);
  const merged = monotonicSnapshot(cached, late);
  assert.equal(merged.runs[0], cached.runs[0]);
  assert.equal(
    merged.deliveries[0],
    late.deliveries[0],
    "v8 > v7: a que chegou",
  );
  assert.equal(
    merged.deliveries[1],
    cached.deliveries[1],
    "empate da corrida mantida: a do cache",
  );
});

test("V3 5.4: a fusao e SIMETRICA — a parada mantida do cache leva a corrida dela (mesma era do `progress`)", () => {
  /*
   * O relato de A sobe a versao da PARADA (v3); a corrida pode nao subir
   * (v2), mas o `progress` dela ja diz "proxima: B". Uma replica atrasada
   * devolve A v2 (na rua) e a corrida v2 com "proxima: A". Sem a regra
   * simetrica, A ficava a do cache (entregue) e a corrida a que chegou
   * (proxima A): a moto voltaria para uma casa ja entregue.
   */
  const cached = snap(
    [run("a", 2, { progress: { next: { kind: "STOP", deliveryId: "a-s2" } } })],
    [
      delivery("a-s1", 3, { status: "DELIVERED" }),
      delivery("a-s2", 1, { status: "DISPATCHED" }),
    ],
  );
  const late = snap(
    [run("a", 2, { progress: { next: { kind: "STOP", deliveryId: "a-s1" } } })],
    [
      delivery("a-s1", 2, { status: "DISPATCHED" }),
      delivery("a-s2", 1, { status: "DISPATCHED", code: "igual" }),
    ],
  );
  const merged = monotonicSnapshot(cached, late);
  assert.equal(merged.deliveries[0], cached.deliveries[0], "v3 > v2: a do cache");
  assert.equal(
    merged.runs[0],
    cached.runs[0],
    "a parada mantida do cache leva a corrida da mesma era",
  );
  assert.equal(merged.runs[0].progress.next.deliveryId, "a-s2");
  // E a corrida mantida leva as paradas dela no empate, como sempre.
  assert.equal(merged.deliveries[1], cached.deliveries[1]);

  // A corrida que chegou ESTRITAMENTE mais nova nunca regride por isso.
  const nova = snap(
    [run("a", 3, { progress: { next: { kind: "RETURN" } } })],
    [
      delivery("a-s1", 2, { status: "DISPATCHED" }),
      delivery("a-s2", 1, { status: "DISPATCHED" }),
    ],
  );
  const fundida = monotonicSnapshot(cached, nova);
  assert.equal(fundida.runs[0], nova.runs[0], "corrida v3 > v2: a que chegou");
  assert.equal(fundida.deliveries[0], cached.deliveries[0]);
});

test("P18: entrega sem corrida tambem nao regride por versao; empate segue o servidor", () => {
  const cached = snap(
    [],
    [delivery("x", 3, { status: "DISPATCHED" }), delivery("y", 2)],
  );
  const late = snap(
    [],
    [
      delivery("x", 2, { status: "ASSIGNED" }),
      delivery("y", 2, { code: "novo" }),
    ],
  );
  const merged = monotonicSnapshot(cached, late);
  assert.equal(merged.deliveries[0], cached.deliveries[0]);
  assert.equal(merged.deliveries[0].status, "DISPATCHED");
  assert.equal(merged.deliveries[1], late.deliveries[1]);
  assert.equal(merged.deliveries[1].code, "novo");
});

test("P18: fora de ordem nos dois sentidos — o mais novo vence em qualquer ordem de chegada", () => {
  const older = snap([run("a", 3)], [delivery("a-s1", 1), delivery("a-s2", 1)]);
  const newer = snap([run("a", 4)], [delivery("a-s1", 2), delivery("a-s2", 1)]);
  // Chegada em ordem: o novo substitui.
  const inOrder = monotonicSnapshot(older, newer);
  assert.equal(inOrder, newer, "nada a manter: o proprio objeto que chegou");
  // Chegada fora de ordem: o velho nao desfaz o novo.
  const outOfOrder = monotonicSnapshot(newer, older);
  assert.equal(outOfOrder.runs[0].version, 4);
  assert.equal(outOfOrder.deliveries[0].version, 2);
  // Tres respostas embaralhadas convergem para a maior versao de cada uma.
  const newest = snap(
    [run("a", 6)],
    [delivery("a-s1", 3), delivery("a-s2", 2)],
  );
  let cache;
  for (const arrived of [newer, newest, older, newer]) {
    cache = monotonicSnapshot(cache, arrived);
  }
  assert.equal(cache.runs[0].version, 6);
  assert.deepEqual(
    cache.deliveries.map((item) => item.version),
    [3, 2],
  );
});

test("P18: ausencia segue o servidor — corrida fechada nao ressuscita; servidor antigo sem versao nao segura nada", () => {
  const cached = snap([run("a", 9)], [delivery("a-s1", 5)]);
  const closed = snap([], []);
  assert.equal(monotonicSnapshot(cached, closed), closed);

  const legacyServer = snap(
    [{ ...run("a", 0), version: undefined }],
    [{ ...delivery("a-s1", 0), version: undefined }],
  );
  assert.equal(monotonicSnapshot(cached, legacyServer), legacyServer);
  const noRuns = { ...snap([], [delivery("a-s1", 1)]), runs: undefined };
  const merged = monotonicSnapshot(cached, noRuns);
  assert.equal(
    merged.runs,
    undefined,
    "servidor sem `runs` continua sem `runs`",
  );
  assert.equal(
    merged.deliveries[0],
    cached.deliveries[0],
    "a entrega v5 do cache vence a v1",
  );
  assert.equal(monotonicSnapshot(undefined, closed), closed);
  assert.equal(monotonicSnapshot(null, closed), closed);
});

test("P18: o resultado conserva o structural sharing (replaceEqualDeep devolve o cache quando nada mudou de fato)", () => {
  const cached = snap(
    [run("a", 5), run("b", 1)],
    [delivery("a-s1", 2), delivery("b-s1", 1)],
  );
  // Um poll atrasado, mas com o resto identico ao cache em VALOR.
  const late = structuredClone(cached);
  late.runs[0] = run("a", 4);
  const merged = monotonicSnapshot(cached, late);
  const shared = replaceEqualDeep(cached, merged);
  assert.equal(shared, cached, "nada mudou de fato: o React nao re-renderiza");
  // Com uma mudanca real noutra corrida, so ela troca de referencia.
  const moved = structuredClone(cached);
  moved.runs[0] = run("a", 4);
  moved.runs[1] = run("b", 2);
  const sharedMoved = replaceEqualDeep(
    cached,
    monotonicSnapshot(cached, moved),
  );
  assert.notEqual(sharedMoved, cached);
  assert.equal(sharedMoved.runs[0], cached.runs[0]);
  assert.notEqual(sharedMoved.runs[1], cached.runs[1]);
  assert.equal(sharedMoved.deliveries, cached.deliveries);
});

test("applyRunToSnapshot: grava a corrida nova, anexa a ausente e NAO desfaz versao maior", () => {
  const base = snap([run("a", 5)], []);
  assert.equal(applyRunToSnapshot(undefined, run("a", 6)), undefined);
  const newer = run("a", 6);
  assert.equal(applyRunToSnapshot(base, newer).runs[0], newer);
  const tie = run("a", 5, { phase: "AT_STORE" });
  assert.equal(
    applyRunToSnapshot(base, tie).runs[0],
    tie,
    "empate: vale a que chegou",
  );
  assert.equal(
    applyRunToSnapshot(base, run("a", 4)),
    base,
    "releitura atrasada: nada muda",
  );
  const other = run("z", 1);
  assert.deepEqual(
    applyRunToSnapshot(base, other).runs.map((item) => item.id),
    ["a", "z"],
  );
  const noRuns = { ...base, runs: undefined };
  assert.deepEqual(applyRunToSnapshot(noRuns, other).runs, [other]);
});
