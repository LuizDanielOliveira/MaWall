import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * OS CANAIS NA BARRA DA TELA DE TUDO: A DECISAO, CONTRA EXPECTATIVAS ESCRITAS
 * A MAO (27/11/2026).
 *
 * Cada caso diz em literal o que o botao da loja escreve e quem pode ser
 * pausado -- nunca "o que o modulo calcula". O caso C6 e a regra que protege a
 * loja: a 99Food nao tem pausa com hora, e uma pausa de 15 min nela ficaria
 * fechada para sempre.
 */
registerTsxHooks();

const model = await import("../features/tudo/tudo-channels.ts");
const { channelsFromOverview, channelPill, timedPauseTargets, patchOverviewPause, channelTakesTimedPause } = model;

const NOW = Date.parse("2026-11-27T21:40:00.000Z");
const at = (minutes) => new Date(NOW + minutes * 60_000).toISOString();

function card(provider, publicId, state, pausedUntil = null, brandName = null) {
  return {
    connection: {
      publicId,
      provider,
      displayName: `${provider} ${publicId}`,
      status: "ACTIVE",
      brandId: brandName ? `brand-${brandName}` : null,
      brandName,
      lastSuccessfulSyncAt: null,
      lastErrorCode: null,
    },
    receiving: state === "OPEN",
    partner: { state, pausedUntil, pauseDescription: null, reason: null },
    publicStore: { pausedUntil: null, branchPausedUntil: null, live: true },
    today: { orders: 0, grossCents: null },
    awaiting: 0,
    held: 0,
    disputes: 0,
    reviewsUnanswered: 0,
    grant: { state: "VALID", daysLeft: 30, expiresAt: null },
  };
}
const overview = (stores) => ({
  generatedAt: at(0),
  day: "2026-11-27",
  branchName: "Matriz",
  branchPausedUntil: null,
  stores,
  totals: { stores: stores.length, receiving: 0, paused: 0, orders: 0, grossCents: null, awaiting: 0, held: 0, disputes: 0, reviewsUnanswered: 0 },
});
const build = (stores, linkPausedUntil = null, hasStorefront = true) =>
  channelsFromOverview({ overview: overview(stores), hasStorefront, linkPausedUntil, nowMs: NOW });

test("C1: tres portas abertas -- o botao diz que esta recebendo", () => {
  const channels = build([card("ifood", "if-1", "OPEN"), card("ninetynine-food", "nn-1", "OPEN")]);
  assert.deepEqual(
    channels.map((channel) => [channel.key, channel.status]),
    [
      ["link", "open"],
      ["ifood", "open"],
      ["ninetynine", "open"],
    ],
  );
  assert.deepEqual(channelPill(channels), { kind: "open" });
});

test("C2: sem 99Food conectada, o canal nem aparece; sem link, a loja online nao aparece", () => {
  assert.deepEqual(
    build([card("ifood", "if-1", "OPEN")]).map((channel) => channel.key),
    ["link", "ifood"],
  );
  assert.deepEqual(
    build([card("ifood", "if-1", "OPEN")], null, false).map((channel) => channel.key),
    ["ifood"],
  );
  // Conexao de pagamento ou fiscal nao e porta de pedido.
  assert.deepEqual(
    build([card("mercadopago", "mp-1", "OPEN")]).map((channel) => channel.key),
    ["link"],
  );
});

test("C3: so o iFood em pausa -- o botao nomeia o canal e a hora", () => {
  const channels = build([card("ifood", "if-1", "PAUSED", at(15)), card("ninetynine-food", "nn-1", "OPEN")]);
  assert.deepEqual(channelPill(channels), { kind: "one", channel: "ifood", until: at(15) });
});

test("C4: tudo em pausa ate a mesma hora -- uma frase so, com a hora", () => {
  const channels = build([card("ifood", "if-1", "PAUSED", at(30))], at(30));
  assert.deepEqual(channelPill(channels), { kind: "allPaused", until: at(30) });
  // Horas diferentes: o botao nao inventa uma hora comum.
  const mixed = build([card("ifood", "if-1", "PAUSED", at(15))], at(30));
  assert.deepEqual(channelPill(mixed), { kind: "allPaused", until: null });
});

test("C5: tres marcas no iFood, uma em pausa -- o canal conta como em pausa, pela metade", () => {
  const channels = build([
    card("ifood", "if-1", "PAUSED", at(15), "Caserita"),
    card("ifood", "if-2", "OPEN", null, "Sabor"),
    card("ifood", "if-3", "OPEN", null, "Dom Vitorio"),
  ]);
  const ifood = channels.find((channel) => channel.key === "ifood");
  assert.equal(ifood.status, "paused");
  assert.equal(ifood.pausedStores, 1);
  assert.deepEqual(
    ifood.stores.map((store) => [store.name, store.status]),
    [
      ["Caserita", "paused"],
      ["Sabor", "open"],
      ["Dom Vitorio", "open"],
    ],
  );
  assert.deepEqual(channelPill(channels), { kind: "one", channel: "ifood", until: at(15) });
});

test("C6: a 99Food nunca entra na pausa com hora", () => {
  assert.equal(channelTakesTimedPause("ninetynine"), false);
  assert.equal(channelTakesTimedPause("ifood"), true);
  assert.equal(channelTakesTimedPause("link"), true);
  const channels = build([card("ifood", "if-1", "OPEN"), card("ninetynine-food", "nn-1", "OPEN")]);
  assert.deepEqual(timedPauseTargets(channels), ["link", "ifood"]);
  // Canal ja em pausa nao e pausado de novo.
  const half = build([card("ifood", "if-1", "PAUSED", at(15)), card("ninetynine-food", "nn-1", "OPEN")]);
  assert.deepEqual(timedPauseTargets(half), ["link"]);
});

test("C7: a 99Food fechada (sem hora) conta como parada, sem hora no botao", () => {
  const channels = build([card("ifood", "if-1", "OPEN"), card("ninetynine-food", "nn-1", "PAUSED", null)]);
  assert.deepEqual(channelPill(channels), { kind: "one", channel: "ninetynine", until: null });
  const two = build([card("ifood", "if-1", "PAUSED", at(15)), card("ninetynine-food", "nn-1", "PAUSED", null), card("ifood", "if-2", "OPEN")], null);
  assert.deepEqual(channelPill(two), { kind: "some", count: 2 });
});

test("C8: fora do horario do parceiro ou sem resposta nao e pausa nossa", () => {
  const channels = build([card("ifood", "if-1", "CLOSED"), card("ninetynine-food", "nn-1", "UNKNOWN")]);
  assert.deepEqual(
    channels.map((channel) => channel.status),
    ["open", "closed", "unknown"],
  );
  assert.deepEqual(channelPill(channels), { kind: "open" });
  // E nenhum dos dois e alvo de pausa: nao se pausa o que nao esta recebendo.
  assert.deepEqual(timedPauseTargets(channels), ["link"]);
});

test("C9: pausa vencida que o parceiro ainda mostra ja conta como aberta", () => {
  const channels = build([card("ifood", "if-1", "PAUSED", at(-1))]);
  assert.equal(channels.find((channel) => channel.key === "ifood").status, "open");
  assert.deepEqual(channelPill(channels), { kind: "open" });
});

test("C10: o retrato local mostra a pausa antes de o parceiro confirmar, e a reabertura tambem", () => {
  const base = overview([card("ifood", "if-1", "OPEN"), card("ifood", "if-2", "OPEN")]);
  const paused = patchOverviewPause(base, ["if-1"], at(15), true);
  assert.deepEqual(
    paused.stores.map((store) => [store.connection.publicId, store.partner.state, store.partner.pausedUntil]),
    [
      ["if-1", "PAUSED", at(15)],
      ["if-2", "OPEN", null],
    ],
  );
  // O original nao muda (o cache do TanStack compara por referencia).
  assert.equal(base.stores[0].partner.state, "OPEN");
  const reopened = patchOverviewPause(paused, ["if-1"], null, false);
  assert.equal(reopened.stores[0].partner.state, "OPEN");
  assert.equal(reopened.stores[0].partner.pausedUntil, null);
});

test("C11: tres marcas pausadas em sequencia (fins a segundos um do outro) mostram UMA hora, a mais cedo", () => {
  const { sharedUntil } = model;
  const a = new Date(NOW + 15 * 60_000 + 1_200).toISOString();
  const b = new Date(NOW + 15 * 60_000 + 4_800).toISOString();
  const c = new Date(NOW + 15 * 60_000 + 9_900).toISOString();
  const channels = build([card("ifood", "if-1", "PAUSED", b), card("ifood", "if-2", "PAUSED", a), card("ifood", "if-3", "PAUSED", c)], a);
  assert.equal(channels.find((channel) => channel.key === "ifood").until, a);
  assert.deepEqual(channelPill(channels), { kind: "allPaused", until: a });
  // Minutos diferentes continuam sem hora comum; pausa sem hora tambem.
  assert.equal(sharedUntil([a, at(30)]), null);
  assert.equal(sharedUntil([a, null]), null);
  assert.equal(sharedUntil([]), null);
});

test("C12: nenhum canal recebendo (fora do horario, sem resposta) nao e 'recebendo pedidos'", () => {
  const closed = build([card("ifood", "if-1", "CLOSED"), card("ninetynine-food", "nn-1", "UNKNOWN")], null, false);
  assert.deepEqual(channelPill(closed), { kind: "idle" });
  // Basta um canal aberto para o botao dizer que recebe.
  const one = build([card("ifood", "if-1", "CLOSED")], null, true);
  assert.deepEqual(channelPill(one), { kind: "open" });
});
