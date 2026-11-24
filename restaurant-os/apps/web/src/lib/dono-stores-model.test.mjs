import assert from "node:assert/strict";
import test from "node:test";

import pt from "../dono/screens/texts.pt-BR.ts";
import {
  DONO_UNDO_MS,
  applyPause,
  applyReopen,
  channelLine,
  doneLine,
  durationOptions,
  effectiveState,
  failedLine,
  groupPairs,
  homeStoresFrom,
  intentRequests,
  isReplayable,
  makeIntent,
  pauseButton,
  pauseChips,
  pauseEndMs,
  pausePairs,
  pauseTiming,
  readWriteResult,
  reopenPairs,
  repauseIntent,
  retryIntent,
  rollbackPairs,
  storesStrip,
  undoPauseIntent,
  writeErrorLine,
} from "./dono-stores-model.js";
import { clockSkewMs, serverNowMs } from "./dono-time.js";

/** O `t` do app: `{nome}` trocado; valor `{ key }` e outro texto do catalogo. */
function say(phrase) {
  if (!phrase) return null;
  const template = pt[phrase.key];
  assert.ok(template !== undefined, `chave sem texto: ${phrase.key}`);
  return template.replace(/\{(\w+)\}/g, (whole, name) => {
    const value = phrase.vars?.[name];
    if (value === undefined) return whole;
    return typeof value === "object" ? say({ key: value.key, vars: value.vars ?? {} }) : String(value);
  });
}

const SP = { timeZone: "America/Sao_Paulo", locale: "pt-BR" };
const NOW = Date.parse("2026-11-27T23:14:00Z"); // 20:14 em SP
const at = (minutes) => new Date(NOW + minutes * 60_000).toISOString();
const ctx = { nowMs: NOW, region: SP };

const issue = (over) => ({ storeId: "b-dom", storeName: "Dom Vitório", channel: "ifood", state: "closed", until: null, since: null, byName: null, ...over });
const home = (stores, open = "open") => ({ stores, open: { state: open, opensAt: null, closesAt: null } });

/* ---------------------------------------------------------- faixa de lojas */

test("faixa: tudo vendendo", () => {
  const strip = storesStrip(home({ selling: 3, total: 3, issues: [] }), ctx);
  assert.equal(say(strip.main), "3 lojas vendendo");
  assert.equal(strip.tone, "ok");
  assert.equal(strip.action, null);
  assert.equal(say(storesStrip(home({ selling: 1, total: 1, issues: [] }), ctx).main), "Sua loja está vendendo");
});

test("faixa: sem loja nenhuma some", () => {
  assert.equal(storesStrip(home({ selling: 0, total: 0, issues: [] }), ctx), null);
  assert.equal(storesStrip(null, ctx), null);
});

test("faixa: um problema (iFood fechou ha 12 min) abre a loja", () => {
  const strip = storesStrip(home({ selling: 3, total: 3, issues: [issue({ since: at(-12) })] }), ctx);
  assert.equal(say(strip.main), "iFood da Dom Vitório fechou há 12 min");
  assert.equal(strip.tone, "alert");
  assert.deepEqual(strip.action, { kind: "see", storeId: "b-dom" });
  assert.equal(strip.extra, null);
  assert.equal(say(storesStrip(home({ selling: 3, total: 3, issues: [issue({ since: at(0) })] }), ctx).main), "iFood da Dom Vitório fechou agora");
  assert.equal(say(storesStrip(home({ selling: 3, total: 3, issues: [issue()] }), ctx).main), "iFood da Dom Vitório não está vendendo");
});

test("faixa: problema + pausa mostra os dois; varios problemas contam o resto", () => {
  const pause = issue({ storeId: "b-cas", storeName: "Caseritta", channel: "online", state: "paused", until: at(60) });
  const one = storesStrip(home({ selling: 3, total: 3, issues: [issue({ since: at(-12) }), pause] }), ctx);
  assert.equal(say(one.main), "iFood da Dom Vitório fechou há 12 min");
  assert.equal(say(one.extra), "Loja online da Caseritta em pausa até 21:14");
  const many = storesStrip(
    home({ selling: 3, total: 3, issues: [issue({ since: at(-12) }), issue({ storeId: "b-sab", storeName: "Sabor", channel: "ninetynine", state: "offline" }), pause] }),
    ctx,
  );
  assert.equal(say(many.extra), "E mais 2 avisos nas lojas");
  // Fechado vence fora do ar e sem resposta.
  const order = storesStrip(home({ selling: 2, total: 2, issues: [issue({ state: "unknown" }), issue({ storeId: "x", storeName: "Sabor", since: at(-3) })] }), ctx);
  assert.equal(say(order.main), "iFood da Sabor fechou há 3 min");
  assert.equal(say(order.extra), "E mais 1 aviso nas lojas");
});

test("faixa: sem resposta e fora do ar", () => {
  assert.equal(say(storesStrip(home({ selling: 1, total: 1, issues: [issue({ state: "unknown" })] }), ctx).main), "iFood da Dom Vitório sem resposta");
  const off = storesStrip(home({ selling: 1, total: 1, issues: [issue({ state: "offline", channel: "online" })] }), ctx);
  assert.equal(say(off.main), "Loja online da Dom Vitório está fora do ar");
  assert.equal(off.tone, "alert");
});

test("faixa: pausa de uma loja em varios canais, com Reabrir e os pares", () => {
  const issues = ["online", "ifood"].map((channel) => issue({ storeId: "b-cas", storeName: "Caseritta", channel, state: "paused", until: at(60), byName: "Ana" }));
  const strip = storesStrip(home({ selling: 2, total: 3, issues }), ctx);
  assert.equal(say(strip.main), "Caseritta pausada até 21:14");
  assert.equal(strip.tone, "warn");
  assert.deepEqual(strip.action, { kind: "reopen", storeIds: ["b-cas"], pairs: [{ storeId: "b-cas", channel: "online" }, { storeId: "b-cas", channel: "ifood" }] });
});

test("faixa: pausa que vira o dia, sem fim e de varias lojas", () => {
  const late = [issue({ storeId: "b-cas", storeName: "Caseritta", channel: "online", state: "paused", until: at(4 * 60 + 16) })];
  assert.equal(say(storesStrip(home({ selling: 2, total: 3, issues: late }), ctx).main), "Loja online da Caseritta em pausa até amanhã, 00:30");
  const open = ["online", "ninetynine"].map((channel) => issue({ storeId: "b-cas", storeName: "Caseritta", channel, state: "paused", until: channel === "online" ? at(30) : null }));
  assert.equal(say(storesStrip(home({ selling: 2, total: 3, issues: open }), ctx).main), "Caseritta pausada até alguém reabrir");
  const two = [issue({ storeId: "a", storeName: "A", state: "paused", until: at(30) }), issue({ storeId: "b", storeName: "B", state: "paused", until: at(30) })];
  const strip = storesStrip(home({ selling: 1, total: 3, issues: two }), ctx);
  assert.equal(say(strip.main), "2 lojas em pausa");
  assert.deepEqual(strip.action.storeIds, ["a", "b"]);
});

test("faixa: pausa vencida (servidor ainda nao releu) nao aparece como pausa", () => {
  const stale = [issue({ storeId: "b-cas", storeName: "Caseritta", channel: "online", state: "paused", until: at(-2) })];
  assert.equal(say(storesStrip(home({ selling: 3, total: 3, issues: stale }), ctx).main), "3 lojas vendendo");
});

test("faixa: relogio do aparelho 2 h adiantado nao some com a pausa", () => {
  const device = NOW + 2 * 3_600_000;
  const skew = clockSkewMs(new Date(NOW).toISOString(), device);
  const issues = [issue({ storeId: "b-cas", storeName: "Caseritta", channel: "online", state: "paused", until: at(60) })];
  // Com o relogio cru do aparelho a pausa pareceria vencida...
  assert.equal(say(storesStrip(home({ selling: 3, total: 3, issues }), { nowMs: device, region: SP }).main), "3 lojas vendendo");
  // ...com o agora do servidor, ela continua.
  const strip = storesStrip(home({ selling: 3, total: 3, issues }), { nowMs: serverNowMs(device, skew), region: SP });
  assert.equal(say(strip.main), "Loja online da Caseritta em pausa até 21:14");
});

test("faixa: fora do expediente, fechado e normal; pausa esquecida ainda aparece", () => {
  const closed = [issue({ state: "closed", since: at(-300) }), issue({ storeId: "b-cas", storeName: "Caseritta", channel: "online", state: "closed" })];
  const strip = storesStrip(home({ selling: 0, total: 3, issues: closed }, "closed"), ctx);
  assert.equal(say(strip.main), "Fora do horário de venda");
  assert.equal(strip.tone, "info");
  const forgotten = [...closed, issue({ storeId: "b-sab", storeName: "Sabor", channel: "ifood", state: "paused", until: at(600) })];
  assert.equal(say(storesStrip(home({ selling: 0, total: 3, issues: forgotten }, "closed"), ctx).main), "iFood da Sabor em pausa até amanhã, 06:14");
  // Estado do expediente desconhecido: fechado conta como problema.
  assert.equal(storesStrip(home({ selling: 2, total: 3, issues: closed }, "unknown"), ctx).tone, "alert");
});

test("faixa: contagem incoerente sem avisos diz o numero", () => {
  assert.equal(say(storesStrip(home({ selling: 2, total: 3, issues: [] }), ctx).main), "2 de 3 lojas vendendo");
});

/* ------------------------------------------------------- linha de canal */

const channel = (over) => ({ key: "ifood", state: "open", until: null, since: null, byName: null, canPause: true, canReopen: true, note: null, ...over });

test("linha de canal: estado, prazo e quem fez", () => {
  assert.equal(say(channelLine(channel(), ctx).main), "Vendendo");
  const other = channelLine(channel({ state: "paused", until: at(60), since: at(-4), byName: "Ana" }), { ...ctx, userName: "Luiz" });
  assert.equal(say(other.main), "Em pausa até 21:14");
  assert.equal(say(other.by), "por Ana às 20:10");
  assert.equal(other.tone, "warn");
  const mine = channelLine(channel({ state: "paused", until: at(60), since: at(-4), byName: "luiz " }), { ...ctx, userName: "Luiz" });
  assert.equal(say(mine.by), "por você às 20:10");
  assert.equal(say(channelLine(channel({ state: "paused", until: null }), ctx).main), "Em pausa até alguém reabrir");
  assert.equal(say(channelLine(channel({ state: "paused", until: at(-1) }), ctx).main), "A pausa acabou. Voltando a vender");
  assert.equal(say(channelLine(channel({ state: "closed", since: at(-30) }), ctx).main), "Fechado desde 19:44");
  assert.equal(say(channelLine(channel({ state: "offline" }), ctx).main), "Fora do ar");
  assert.equal(say(channelLine(channel({ state: "esquisito" }), ctx).main), "Sem resposta agora");
  assert.equal(channelLine(channel({ state: "closed", note: " Fechada pelo próprio iFood: abra no app do iFood " }), ctx).note, "Fechada pelo próprio iFood: abra no app do iFood");
  assert.equal(effectiveState(null, NOW), "unknown");
});

/* -------------------------------------------------------- folha de pausa */

const STORES = {
  asOf: at(0),
  closesAt: at(150),
  stores: [
    {
      id: "main",
      name: "Casa",
      logoUrl: null,
      channels: [channel({ key: "online" }), channel({ key: "ifood" })],
    },
    {
      id: "b-cas",
      name: "Caseritta",
      logoUrl: null,
      channels: [
        channel({ key: "online" }),
        channel({ key: "ifood", state: "paused", until: at(30) }),
        channel({ key: "ninetynine", state: "closed", canPause: false, canReopen: false, note: "Fechada pelo próprio 99Food" }),
      ],
    },
    { id: "b-dom", name: "Dom Vitório", logoUrl: null, channels: [channel({ key: "online" })] },
  ],
};

test("chips: so canais conectados, na ordem; abertos pre-marcados", () => {
  const chips = pauseChips(STORES, "b-cas", NOW);
  assert.deepEqual(chips.map((chip) => [chip.key, chip.selectable, chip.preselected]), [
    ["online", true, true],
    ["ifood", true, false],
    ["ninetynine", false, false],
  ]);
  assert.equal(chips[2].note, "Fechada pelo próprio 99Food");
  assert.equal(chips[0].nameKey, "ch.online");
});

test("chips: loja sem parceiro so tem a loja online", () => {
  const chips = pauseChips(STORES, "b-dom", NOW);
  assert.deepEqual(chips.map((chip) => chip.key), ["online"]);
  assert.equal(chips[0].preselected, true);
});

test("chips: tudo pausado pre-marca os pausaveis (prolongar); sem resposta conta como aberto", () => {
  const paused = { ...STORES, stores: [{ id: "x", name: "X", logoUrl: null, channels: [channel({ key: "online", state: "paused", until: at(10) }), channel({ key: "ifood", state: "paused", until: at(10) })] }] };
  assert.deepEqual(pauseChips(paused, "x", NOW).map((chip) => chip.preselected), [true, true]);
  const unknown = { ...STORES, stores: [{ id: "x", name: "X", logoUrl: null, channels: [channel({ key: "online", state: "paused", until: at(10) }), channel({ key: "ifood", state: "unknown" })] }] };
  assert.deepEqual(pauseChips(unknown, "x", NOW).map((chip) => chip.preselected), [false, true]);
  const strange = { ...STORES, stores: [{ id: "x", name: "X", logoUrl: null, channels: [channel({ key: "rappi" })] }] };
  assert.equal(pauseChips(strange, "x", NOW)[0].nameKey, "ch.other");
  assert.deepEqual(pauseChips(STORES, "sumiu", NOW), []);
});

test("D1: pausar so a loja online da principal manda SO a loja online", () => {
  const pairs = pausePairs(STORES, "main", ["online"]);
  assert.deepEqual(pairs, [{ storeId: "main", channel: "online" }]);
  const requests = intentRequests(makeIntent("pause", pairs, { minutes: 60 }, "k1"));
  assert.deepEqual(requests, [{ key: "k1", body: { storeIds: ["main"], channels: ["online"], minutes: 60 } }]);
});

test("pares: canal que nao pode pausar fica de fora; todas as lojas agrupam pelo conjunto", () => {
  const pairs = pausePairs(STORES, "all", ["online", "ifood", "ninetynine"]);
  assert.deepEqual(pairs.map((pair) => `${pair.storeId}/${pair.channel}`), ["main/online", "main/ifood", "b-cas/online", "b-cas/ifood", "b-dom/online"]);
  assert.deepEqual(groupPairs(pairs), [
    { storeIds: ["main", "b-cas"], channels: ["online", "ifood"] },
    { storeIds: ["b-dom"], channels: ["online"] },
  ]);
  const requests = intentRequests(makeIntent("pause", pairs, { untilClose: true }, "k2"));
  assert.deepEqual(requests.map((request) => request.key), ["k2.1", "k2.2"]);
  assert.deepEqual(requests[0].body, { storeIds: ["main", "b-cas"], channels: ["online", "ifood"], untilClose: true });
  const reopen = intentRequests(makeIntent("reopen", [{ storeId: "b-cas", channel: "ifood" }], null, "k3"));
  assert.deepEqual(reopen, [{ key: "k3", body: { storeIds: ["b-cas"], channels: ["ifood"] } }]);
});

test("pares do reabrir: so o que esta em pausa e pode reabrir", () => {
  assert.deepEqual(reopenPairs(STORES, "all", null, NOW), [{ storeId: "b-cas", channel: "ifood" }]);
  assert.deepEqual(reopenPairs(STORES, "all", ["online"], NOW), []);
});

test("prazos: 'Ate fechar hoje' so com fechamento informado e a mais de 5 min", () => {
  assert.deepEqual(durationOptions(null, NOW, SP).map((option) => option.id), ["30", "60", "120"]);
  assert.deepEqual(durationOptions(at(3), NOW, SP).map((option) => option.id), ["30", "60", "120"]);
  assert.deepEqual(durationOptions(at(150), NOW, SP).map((option) => option.id), ["30", "60", "120", "close"]);
  assert.deepEqual(durationOptions(at(-10), NOW, SP).map((option) => option.id), ["30", "60", "120"]);
  // Fecha depois da meia-noite (01:00): ainda e "fechar hoje".
  assert.deepEqual(durationOptions(at(286), NOW, SP).map((option) => option.id), ["30", "60", "120", "close"]);
  assert.equal(pauseEndMs("close", NOW, at(150)), NOW + 150 * 60_000);
  assert.equal(pauseEndMs("30", NOW, null), NOW + 30 * 60_000);
  assert.deepEqual(pauseTiming("close"), { untilClose: true });
  assert.deepEqual(pauseTiming("120"), { minutes: 120 });
  assert.deepEqual(pauseTiming("lixo"), { minutes: 60 });
});

test("botao: a frase exata do que vai acontecer", () => {
  const base = { nowMs: NOW, region: SP, closesAt: at(150) };
  assert.equal(say(pauseButton({ ...base, pairs: 2, optionId: "60" })), "Pausar 2 canais até 21:14");
  assert.equal(say(pauseButton({ ...base, pairs: [{ storeId: "a", channel: "online" }], optionId: "30" })), "Pausar 1 canal até 20:44");
  assert.equal(say(pauseButton({ ...base, pairs: 3, optionId: "close" })), "Pausar 3 canais até fechar hoje");
  assert.equal(say(pauseButton({ ...base, pairs: 1, optionId: "close" })), "Pausar 1 canal até fechar hoje");
  const late = { ...base, nowMs: Date.parse("2026-11-28T02:15:00Z") }; // 23:15
  assert.equal(say(pauseButton({ ...late, pairs: 2, optionId: "60" })), "Pausar 2 canais até amanhã, 00:15");
  const none = pauseButton({ ...base, pairs: 0, optionId: "60" });
  assert.equal(say(none), "Escolha um canal");
  assert.equal(none.disabled, true);
  const offline = pauseButton({ ...base, pairs: 2, optionId: "60", offline: true });
  assert.equal(say(offline), "Sem conexão agora");
  assert.equal(offline.disabled, true);
  assert.equal(pauseButton({ ...base, pairs: 2, optionId: "60" }).disabled, false);
});

/* ----------------------------------------------------- otimista e desfazer */

test("pausa otimista muda so os pares; reabrir volta a vender; nada muta a entrada", () => {
  const frozen = JSON.stringify(STORES);
  const next = applyPause(STORES, [{ storeId: "main", channel: "online" }], { untilIso: at(60), nowIso: at(0), byName: "Luiz" });
  assert.equal(JSON.stringify(STORES), frozen);
  const main = next.stores[0];
  assert.deepEqual([main.channels[0].state, main.channels[0].until, main.channels[0].byName], ["paused", at(60), "Luiz"]);
  assert.equal(main.channels[1].state, "open", "o iFood da principal nao pode pausar junto (D1)");
  const back = applyReopen(next, [{ storeId: "main", channel: "online" }]);
  assert.deepEqual([back.stores[0].channels[0].state, back.stores[0].channels[0].until], ["open", null]);
  assert.equal(applyPause(null, [], { untilIso: null, nowIso: at(0) }), null);
});

test("desfazer so os pares que falharam, voltando ao que eram", () => {
  const pairs = [{ storeId: "main", channel: "online" }, { storeId: "b-cas", channel: "online" }];
  const optimistic = applyPause(STORES, pairs, { untilIso: at(60), nowIso: at(0) });
  const rolled = rollbackPairs(optimistic, STORES, [pairs[1]]);
  assert.equal(rolled.stores[0].channels[0].state, "paused");
  assert.equal(rolled.stores[1].channels[0].state, "open");
  assert.equal(rolled.stores[1].channels[1].state, "paused", "o que nao estava no pedido fica como estava");
});

test("faixa da Agora acompanha a lista (vendendo = algum canal aberto)", () => {
  const derived = homeStoresFrom(STORES, NOW);
  assert.equal(derived.total, 3);
  assert.equal(derived.selling, 3);
  assert.deepEqual(derived.issues.map((item) => `${item.storeId}/${item.channel}/${item.state}`), ["b-cas/ifood/paused", "b-cas/ninetynine/closed"]);
  const allPaused = applyPause(STORES, pausePairs(STORES, "b-dom", ["online"]), { untilIso: at(60), nowIso: at(0) });
  assert.equal(homeStoresFrom(allPaused, NOW).selling, 2);
});

/* -------------------------------------------------------- resultado */

test("resultado parcial: o que falhou fica com a frase; par sem linha e falha", () => {
  const pairs = [{ storeId: "b-cas", channel: "online" }, { storeId: "b-cas", channel: "ifood" }, { storeId: "b-cas", channel: "ninetynine" }];
  const outcome = readWriteResult(
    [
      { storeId: "b-cas", channel: "online", ok: true, state: "paused", until: at(60), error: null },
      { storeId: "b-cas", channel: "ifood", ok: false, state: "open", until: null, error: { code: "PARTNER_REFUSED", message: "O iFood recusou agora. Tente de novo." } },
    ],
    pairs,
  );
  assert.equal(outcome.status, "partial");
  assert.deepEqual(outcome.ok.map((pair) => pair.channel), ["online"]);
  assert.deepEqual(outcome.failed.map((pair) => [pair.channel, pair.code, pair.message]), [
    ["ifood", "PARTNER_REFUSED", "O iFood recusou agora. Tente de novo."],
    ["ninetynine", "missing", null],
  ]);
  assert.equal(say(failedLine("pause", "ifood")), "iFood não pausou");
  assert.equal(say(failedLine("reopen", "online")), "Loja online não reabriu");
  assert.equal(readWriteResult([], pairs).status, "failed");
  assert.equal(readWriteResult(null, []).status, "done");
});

test("nova tentativa: transporte repete a MESMA chave; parcial cria intencao nova so com o que falhou", () => {
  const intent = makeIntent("pause", [{ storeId: "a", channel: "online" }, { storeId: "a", channel: "ifood" }], { minutes: 30 }, "k-original");
  assert.equal(retryIntent(intent, { error: { kind: "timeout" } }, "k-nova"), intent);
  assert.equal(retryIntent(intent, { error: { kind: "network" } }, "k-nova").key, "k-original");
  assert.equal(retryIntent(intent, { error: { kind: "rate" } }, "k-nova").key, "k-original");
  const partial = retryIntent(
    intent,
    { outcome: { status: "partial", ok: [{ storeId: "a", channel: "online" }], failed: [{ storeId: "a", channel: "ifood", code: "x", message: null }] } },
    "k-nova",
  );
  assert.equal(partial.key, "k-nova");
  assert.deepEqual(partial.pairs, [{ storeId: "a", channel: "ifood" }]);
  assert.deepEqual(partial.timing, { minutes: 30 });
  assert.equal(isReplayable({ kind: "forbidden" }), false);
  assert.equal(isReplayable({ kind: "server" }), true);
});

test("desfazer a pausa reabre o que pausou; pausar de novo usa o fim que a pausa tinha", () => {
  const outcome = { status: "partial", ok: [{ storeId: "b-cas", channel: "ifood", state: "paused", until: at(60) }], failed: [] };
  const undo = undoPauseIntent(outcome, "k-undo");
  assert.deepEqual([undo.kind, undo.key, undo.pairs], ["reopen", "k-undo", [{ storeId: "b-cas", channel: "ifood" }]]);
  // Antes de reabrir, o iFood da Caseritta ia ate +30 min.
  const again = repauseIntent(STORES, [{ storeId: "b-cas", channel: "ifood" }], { nowMs: NOW, closesAt: at(150), newKey: "k-re" });
  assert.deepEqual(again.timing, { minutes: 30 });
  const untilClose = applyPause(STORES, [{ storeId: "b-dom", channel: "online" }], { untilIso: at(150), nowIso: at(0) });
  assert.deepEqual(repauseIntent(untilClose, [{ storeId: "b-dom", channel: "online" }], { nowMs: NOW, closesAt: at(150), newKey: "k" }).timing, { untilClose: true });
  const expired = repauseIntent(STORES, [{ storeId: "b-cas", channel: "ifood" }], { nowMs: NOW + 3_600_000, closesAt: null, newKey: "k" });
  assert.deepEqual(expired.timing, { minutes: 30 });
  assert.equal(DONO_UNDO_MS, 10_000);
});

test("erros de transporte em frase; limite usa o Retry-After", () => {
  assert.equal(say(writeErrorLine({ kind: "rate", retryAfterSec: 30 })), "Muitas mudanças seguidas. Tente em 30 s.");
  assert.equal(say(writeErrorLine({ kind: "rate", retryAfterSec: 120 })), "Muitas mudanças seguidas. Tente em 2 min.");
  assert.equal(say(writeErrorLine({ kind: "rate", retryAfterSec: 61 })), "Muitas mudanças seguidas. Tente em 2 min.");
  assert.equal(say(writeErrorLine({ kind: "rate", retryAfterSec: 60 })), "Muitas mudanças seguidas. Tente em 1 min.");
  assert.equal(say(writeErrorLine({ kind: "rate" })), "Muitas mudanças seguidas. Tente em 1 min.");
  assert.equal(say(writeErrorLine({ kind: "network" })), "Sem conexão. Nada mudou.");
  assert.equal(say(writeErrorLine({ kind: "forbidden" })), "Sua conta não pode fazer isso.");
  assert.equal(say(writeErrorLine(null)), "Não deu certo. Tente de novo.");
});

test("retorno de sucesso no proprio elemento", () => {
  const ok = { status: "done", ok: [{ storeId: "a", channel: "online", until: at(60) }, { storeId: "a", channel: "ifood", until: at(60) }], failed: [] };
  assert.equal(say(doneLine("pause", ok, ctx)), "2 canais em pausa até 21:14");
  assert.equal(say(doneLine("pause", { ...ok, ok: [ok.ok[0]] }, ctx)), "1 canal em pausa até 21:14");
  assert.equal(say(doneLine("pause", { ...ok, ok: [{ storeId: "a", channel: "ninetynine", until: null }] }, ctx)), "1 canal em pausa");
  assert.equal(say(doneLine("reopen", ok, ctx)), "2 canais vendendo de novo");
});
