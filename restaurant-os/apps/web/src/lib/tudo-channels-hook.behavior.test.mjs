import assert from "node:assert/strict";
import test from "node:test";
import { act, flush, loadComponent, mount } from "./test-support/component-harness.mjs";

/**
 * O GANCHO DOS CANAIS, RODANDO DE VERDADE (27/11/2026): a espera de 5 s antes
 * de enviar, o Desfazer, o envio ao sair da tela, a 99Food fora da pausa com
 * hora, as recusas do parceiro e o reabrir.
 *
 * Duas regras protegem a loja de verdade, e cada uma tem o seu caso (os dois
 * nasceram da revisao independente, que mostrou a versao anterior passando com
 * o codigo errado):
 *  - H4: o 409 da integracao BLOQUEADA nao e "ja estava pausada" -- e falha, a
 *    loja continua aberta e a tela diz isso;
 *  - H6: "Reabrir" nao apaga a pausa do feriado agendada no portal do iFood.
 *
 * O relogio da janela (`window.setTimeout`) e trocado por uma fila que o teste
 * dispara na mao: nada aqui dorme 5 s, e o teste prova que NADA sai antes de a
 * espera acabar.
 */

class ApiError extends Error {
  constructor(message, status, payload) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

const sent = [];
const failures = new Map();
const interruptions = new Map();
const api = {
  createMerchantInterruption(token, publicId, body) {
    sent.push(["pause", publicId, body]);
    const failure = failures.get(publicId);
    return failure ? Promise.reject(failure) : Promise.resolve({ id: `int-${publicId}` });
  },
  listMerchantInterruptions(token, publicId) {
    sent.push(["list", publicId]);
    return Promise.resolve(interruptions.get(publicId) ?? []);
  },
  deleteMerchantInterruption(token, publicId, id) {
    sent.push(["reopen", publicId, id]);
    return Promise.resolve({ removed: true });
  },
};
/** O cache do TanStack, o bastante para o gancho: ler, gravar e atualizar por chave. */
const cache = new Map();
const OVERVIEW = JSON.stringify(["integrations", "stores-overview", "all"]);
const ISSUES = JSON.stringify(["tudo", "channel-issues"]);
const invalidated = [];
const stubs = {
  "@tanstack/react-query": {
    useQuery: (options) => ({ data: cache.get(JSON.stringify(options.queryKey)) }),
    useQueryClient: () => ({
      getQueryData: (key) => cache.get(JSON.stringify(key)),
      setQueryData: (key, updater) => {
        const id = JSON.stringify(key);
        cache.set(id, typeof updater === "function" ? updater(cache.get(id)) : updater);
      },
      invalidateQueries: (filter) => invalidated.push(JSON.stringify(filter.queryKey)),
    }),
  },
  "../../lib/api": { api },
  "../../lib/api-error": { ApiError },
  "./tudo-client": { tudoChannelsApi: { overview: () => Promise.resolve(cache.get(OVERVIEW)) } },
};
const { useTudoChannels, CHANNEL_HOLD_MS, PAUSE_DESCRIPTION } = loadComponent("features/tudo/use-tudo-channels.ts", stubs);

const NOW = Date.parse("2026-11-27T21:40:00.000Z");
const realNow = Date.now;
function card(provider, publicId, state = "OPEN", pausedUntil = null) {
  return {
    connection: { publicId, provider, displayName: publicId, status: "ACTIVE", brandId: null, brandName: null },
    partner: { state, pausedUntil, pauseDescription: null, reason: null },
  };
}

/** A fila que substitui o relogio da janela enquanto o teste roda. */
function fakeTimers() {
  const queue = [];
  const real = { set: window.setTimeout, clear: window.clearTimeout };
  window.setTimeout = (fn, ms) => queue.push({ fn, ms }) - 1 + 1000;
  window.clearTimeout = (id) => {
    if (queue[id - 1000]) queue[id - 1000] = null;
  };
  return {
    pending: () => queue.filter(Boolean),
    async run(ms) {
      for (const [index, timer] of queue.entries()) {
        if (!timer || timer.ms !== ms) continue;
        queue[index] = null;
        await act(async () => {
          timer.fn();
        });
        await flush();
      }
    },
    restore() {
      window.setTimeout = real.set;
      window.clearTimeout = real.clear;
    },
  };
}

async function setup(stores, options = {}) {
  sent.length = 0;
  invalidated.length = 0;
  failures.clear();
  interruptions.clear();
  if (!options.keepCache) cache.clear();
  cache.set(OVERVIEW, { stores });
  Date.now = () => NOW;
  const linkCalls = [];
  let hook = null;
  function Probe() {
    hook = useTudoChannels({
      token: "tok",
      enabled: true,
      canManagePartners: true,
      hasStorefront: true,
      linkPausedUntil: null,
      nowMs: NOW,
      pauseLink: (minutes) => {
        linkCalls.push(minutes);
        return Promise.resolve(options.linkFails ? false : true);
      },
      errorText: (error) => `erro:${error.message}`,
    });
    return null;
  }
  const timers = fakeTimers();
  const view = await mount(Probe);
  return {
    get hook() {
      return hook;
    },
    linkCalls,
    timers,
    view,
    statuses: (key) => hook.channels.find((channel) => channel.key === key).stores.map((store) => store.status),
    channel: (key) => hook.channels.find((channel) => channel.key === key),
    restore() {
      timers.restore();
      Date.now = realNow;
    },
    async done() {
      await view.unmount();
      timers.restore();
      Date.now = realNow;
    },
  };
}
const doing = async (fn) => {
  await act(async () => {
    await fn();
  });
  await flush();
};
const pauseAfterHold = async (stage, request) => {
  await doing(() => stage.hook.request(request));
  await stage.timers.run(5000);
};

test("H1: pedir a pausa nao envia nada; so depois dos 5 s o link e o iFood pausam -- e a 99Food fica de fora", async () => {
  const stage = await setup([card("ifood", "if-1"), card("ifood", "if-2"), card("ninetynine-food", "nn-1")]);
  assert.equal(CHANNEL_HOLD_MS, 5000);
  await doing(() => stage.hook.request({ keys: ["link", "ifood", "ninetynine"], minutes: 15 }));
  assert.deepEqual(stage.hook.pending, { keys: ["link", "ifood", "ninetynine"], minutes: 15 });
  assert.deepEqual(sent, []);
  assert.deepEqual(stage.linkCalls, []);
  assert.deepEqual(
    stage.timers.pending().map((timer) => timer.ms),
    [5000],
  );
  await stage.timers.run(5000);
  assert.equal(stage.hook.pending, null);
  assert.deepEqual(stage.linkCalls, [15]);
  assert.deepEqual(sent, [
    ["pause", "if-1", { description: "Pausa pelo MaWall", minutes: 15 }],
    ["pause", "if-2", { description: "Pausa pelo MaWall", minutes: 15 }],
  ]);
  // O retrato local ja mostra o iFood em pausa ate a hora pedida, e a 99Food continua aberta.
  assert.deepEqual(
    stage.hook.channels.map((channel) => [channel.key, channel.status]),
    [
      ["link", "open"],
      ["ifood", "paused"],
      ["ninetynine", "open"],
    ],
  );
  assert.equal(stage.channel("ifood").until, new Date(NOW + 15 * 60_000).toISOString());
  assert.equal(stage.hook.issues.size, 0);
  // E a releitura do parceiro fica agendada.
  await stage.timers.run(12000);
  assert.deepEqual(invalidated, [OVERVIEW]);
  await stage.done();
});

test("H2: Desfazer dentro dos 5 s cancela: nada sai, e o relogio da espera e limpo", async () => {
  const stage = await setup([card("ifood", "if-1")]);
  await doing(() => stage.hook.request({ keys: ["link", "ifood"], minutes: 30 }));
  await doing(() => stage.hook.undo());
  assert.equal(stage.hook.pending, null);
  assert.deepEqual(stage.timers.pending(), []);
  await stage.timers.run(5000);
  assert.deepEqual(sent, []);
  assert.deepEqual(stage.linkCalls, []);
  await stage.done();
});

test("H3: sair da tela no meio da espera ENVIA; se falhar, o aviso fica guardado e aparece ao voltar", async () => {
  const stage = await setup([card("ifood", "if-1")]);
  await doing(() => stage.hook.request({ keys: ["link", "ifood"], minutes: 60 }));
  assert.deepEqual(sent, []);
  failures.set("if-1", new ApiError("sem rede", 503, null));
  await stage.view.unmount();
  await flush();
  assert.deepEqual(stage.linkCalls, [60]);
  assert.deepEqual(sent, [["pause", "if-1", { description: "Pausa pelo MaWall", minutes: 60 }]]);
  stage.restore();
  // A tela ja tinha saido: o aviso foi para o cache, nao se perdeu.
  assert.deepEqual(cache.get(ISSUES).get("ifood"), { kind: "failed", text: "erro:sem rede" });
  const back = await setup([card("ifood", "if-1")], { keepCache: true });
  assert.deepEqual(back.hook.issues.get("ifood"), { kind: "failed", text: "erro:sem rede" });
  await back.done();
});

test("H4: integracao BLOQUEADA (409) e falha -- a loja continua aberta e a tela diz; so o 409 de sobreposicao conta como pausada", async () => {
  const blocked = await setup([card("ifood", "if-1")]);
  failures.set("if-1", new ApiError("Integracao bloqueada", 409, { code: "INTEGRATION_EFFECT_BLOCKED" }));
  await pauseAfterHold(blocked, { keys: ["ifood"], minutes: 15 });
  assert.deepEqual(blocked.hook.issues.get("ifood"), { kind: "failed", text: "erro:Integracao bloqueada" });
  assert.deepEqual(blocked.statuses("ifood"), ["open"], "o retrato mentiu: mostrou pausada sem pausar");
  await blocked.done();

  // 409 sem codigo nenhum tambem nao e sucesso.
  const bare = await setup([card("ifood", "if-1")]);
  failures.set("if-1", new ApiError("conflito", 409, null));
  await pauseAfterHold(bare, { keys: ["ifood"], minutes: 15 });
  assert.equal(bare.hook.issues.get("ifood").kind, "failed");
  assert.deepEqual(bare.statuses("ifood"), ["open"]);
  await bare.done();

  const overlap = await setup([card("ifood", "if-1")]);
  failures.set("if-1", new ApiError("x", 409, { code: "IFOOD_INTERRUPTION_OVERLAP" }));
  await pauseAfterHold(overlap, { keys: ["ifood"], minutes: 15 });
  assert.equal(overlap.hook.issues.size, 0);
  assert.equal(overlap.channel("ifood").status, "paused");
  // A hora e a da pausa que ja existia, nao a que foi pedida: sem hora ate a releitura.
  assert.equal(overlap.channel("ifood").until, null);
  await overlap.done();

  const unconfirmed = await setup([card("ifood", "if-1"), card("ifood", "if-2")]);
  failures.set("if-1", new ApiError("x", 409, { code: "CHANNEL_MERCHANT_PAUSE_UNCONFIRMED" }));
  await pauseAfterHold(unconfirmed, { keys: ["ifood"], minutes: 15 });
  assert.deepEqual(unconfirmed.hook.issues.get("ifood"), { kind: "unconfirmed", text: null });
  // A loja que respondeu pausou; a que nao confirmou continua como estava.
  assert.deepEqual(unconfirmed.statuses("ifood"), ["open", "paused"]);
  await unconfirmed.done();

  const broken = await setup([card("ifood", "if-1")]);
  failures.set("if-1", new ApiError("sem rede", 503, null));
  await pauseAfterHold(broken, { keys: ["ifood"], minutes: 15 });
  assert.deepEqual(broken.hook.issues.get("ifood"), { kind: "failed", text: "erro:sem rede" });
  assert.deepEqual(broken.statuses("ifood"), ["open"]);
  await broken.done();
});

test("H5: fechar a 99Food (sem hora) envia so a ela; o link nao e tocado", async () => {
  const stage = await setup([card("ninetynine-food", "nn-1")]);
  await pauseAfterHold(stage, { keys: ["link", "ninetynine"], minutes: null });
  assert.deepEqual(stage.linkCalls, []);
  assert.deepEqual(sent, [["pause", "nn-1", { description: "Pausa pelo MaWall", minutes: 10080 }]]);
  assert.equal(stage.channel("ninetynine").status, "paused");
  assert.equal(stage.channel("ninetynine").until, null);
  await stage.done();
});

test("H6: Reabrir apaga SO a pausa desta tela que ja comecou -- o feriado agendado e a pausa de outro motivo ficam", async () => {
  assert.equal(PAUSE_DESCRIPTION, "Pausa pelo MaWall");
  const until = new Date(NOW + 15 * 60_000).toISOString();
  const started = new Date(NOW - 60_000).toISOString();
  const tomorrow = new Date(NOW + 24 * 3_600_000).toISOString();
  const stage = await setup([
    card("ifood", "if-1", "PAUSED", until),
    card("ifood", "if-2", "PAUSED", until),
    card("ifood", "if-3", "PAUSED", until),
    card("ifood", "if-4", "PAUSED", until),
  ]);
  // if-1: a nossa, em curso, MAIS o feriado agendado no portal -- so a nossa sai.
  interruptions.set("if-1", [
    { id: "nossa", description: "Pausa pelo MaWall", start: started, end: until },
    { id: "feriado", description: "Feriado", start: tomorrow, end: new Date(NOW + 48 * 3_600_000).toISOString() },
  ]);
  // if-2: pausa do proprio iFood (nao reabre por API).
  interruptions.set("if-2", [{ id: "ifood", description: "iFood", start: started, end: until, reopenable: false }]);
  // if-3: pausa feita em Integracoes, com outro motivo.
  interruptions.set("if-3", [{ id: "motivo", description: "Cozinha lotada", start: started, end: until }]);
  // if-4: com o nosso texto, mas agendada para amanha (o "Pausar todas" de outro dia).
  interruptions.set("if-4", [{ id: "futura", description: "Pausa pelo MaWall: feriado", start: tomorrow, end: null }]);
  await doing(() => stage.hook.reopen(["link", "ifood"]));
  assert.deepEqual(stage.linkCalls, [0]);
  assert.deepEqual(
    sent.filter((entry) => entry[0] === "reopen"),
    [["reopen", "if-1", "nossa"]],
    "Reabrir apagou pausa que nao era desta tela",
  );
  assert.deepEqual(stage.hook.issues.get("ifood"), { kind: "foreign", text: null });
  // Nenhuma loja e dada como reaberta: a if-1 ainda tem o feriado na lista.
  assert.deepEqual(stage.statuses("ifood"), ["paused", "paused", "paused", "paused"]);
  await stage.done();

  // So a nossa: reabre e o retrato mostra aberta.
  const clean = await setup([card("ifood", "if-1", "PAUSED", until)]);
  interruptions.set("if-1", [{ id: "nossa", description: "Pausa pelo MaWall", start: started, end: until }]);
  await doing(() => clean.hook.reopen(["ifood"]));
  assert.deepEqual(sent, [
    ["list", "if-1"],
    ["reopen", "if-1", "nossa"],
  ]);
  assert.equal(clean.hook.issues.size, 0);
  assert.deepEqual(clean.statuses("ifood"), ["open"]);
  await clean.done();
});

test("H7: reabrir a 99Food reabre (ela nao tem pausa com dono); parceiro sem resposta e falha, nao 'pausa de outro'", async () => {
  const stage = await setup([card("ninetynine-food", "nn-1", "PAUSED", null)]);
  interruptions.set("nn-1", [{ id: "99food-loja-fechada", description: "Loja fechada na 99Food ate reabrir", start: null, end: null }]);
  await doing(() => stage.hook.reopen(["ninetynine"]));
  assert.deepEqual(sent, [
    ["list", "nn-1"],
    ["reopen", "nn-1", "99food-loja-fechada"],
  ]);
  assert.equal(stage.hook.issues.size, 0);
  assert.equal(stage.channel("ninetynine").status, "open");
  await stage.done();

  const silent = await setup([card("ifood", "if-1", "PAUSED", new Date(NOW + 900_000).toISOString())]);
  interruptions.set("if-1", { unavailable: true, reason: "PARTNER_TIMEOUT" });
  await doing(() => silent.hook.reopen(["ifood"]));
  assert.deepEqual(silent.hook.issues.get("ifood"), { kind: "failed", text: null });
  assert.ok(!sent.some((entry) => entry[0] === "reopen"));
  await silent.done();
});

test("H8: a pausa do link que falha marca a loja online, e o iFood segue; o aviso some sozinho em 30 s", async () => {
  const stage = await setup([card("ifood", "if-1")], { linkFails: true });
  await pauseAfterHold(stage, { keys: ["link", "ifood"], minutes: 15 });
  assert.deepEqual(stage.hook.issues.get("link"), { kind: "failed", text: null });
  assert.equal(stage.channel("ifood").status, "paused");
  assert.ok(stage.timers.pending().some((timer) => timer.ms === 30000), "o aviso ficaria para sempre");
  await stage.timers.run(30000);
  assert.equal(stage.hook.issues.size, 0);
  assert.equal(cache.get(ISSUES).size, 0);
  await stage.done();
});
