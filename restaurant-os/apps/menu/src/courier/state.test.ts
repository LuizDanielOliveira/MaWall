import assert from "node:assert/strict";
import test from "node:test";

import { parseRunView } from "./api.ts";
import fixture from "./fixtures/run.json" with { type: "json" };
import { failureMessage, initialState, isTab, reduce } from "./state.ts";

const view = parseRunView(fixture);

test("nasce carregando, com a aba do hash e o consentimento guardado", () => {
  const state = initialState({ tab: "hoje", consent: true });
  assert.equal(state.phase, "loading");
  assert.equal(state.tab, "hoje");
  assert.equal(state.position.consent, true);
  assert.equal(state.position.status, "off");
});

test("a view do servidor e a unica coisa que poe a tela em 'ready' — e guarda a filial", () => {
  const state = reduce(initialState(), { type: "view", view, receivedAt: 42 });
  assert.equal(state.phase, "ready");
  assert.equal(state.receivedAt, 42);
  assert.deepEqual(state.goneBranch, { name: "Cantina da Vila · Pinheiros", phone: "(11) 3815-2040" });
});

test("404 vira a tela 'Vencido' e apaga a rota da memoria", () => {
  const ready = reduce(initialState(), { type: "view", view, receivedAt: 1 });
  const gone = reduce(ready, { type: "gone" });
  assert.equal(gone.phase, "gone");
  assert.equal(gone.view, null);
  assert.equal(gone.position.status, "off");
  // A filial da ultima leitura valida continua la para a tela ligar.
  assert.equal(gone.goneBranch?.phone, "(11) 3815-2040");
});

test("429 na primeira leitura: tela de falha com a frase honesta de espera", () => {
  const state = reduce(initialState(), { type: "load-failed", kind: "rate", retryAfterSeconds: 60 });
  assert.equal(state.phase, "failed");
  assert.equal(state.failure, "rate");
  assert.equal(failureMessage(state.failure), "Muitas tentativas. Espere um minuto e tente de novo.");
});

test("falha de rede COM leitura anterior mantem a tela e avisa que ela envelheceu", () => {
  const ready = reduce(initialState(), { type: "view", view, receivedAt: 1 });
  const state = reduce(ready, { type: "load-failed", kind: "network" });
  assert.equal(state.phase, "ready");
  assert.equal(state.view, view);
  assert.deepEqual(state.notice, { tone: "error", text: "Sem conexão agora — mostrando a última leitura." });
});

test("acao em voo: busy carrega o id; a resposta do servidor limpa o busy", () => {
  const ready = reduce(initialState(), { type: "view", view, receivedAt: 1 });
  const busy = reduce(ready, { type: "busy", id: "deliver:del-1042" });
  assert.equal(busy.busy, "deliver:del-1042");
  // Nada muda na parada enquanto o POST viaja: sem estado otimista.
  assert.equal(busy.view?.run.stops[1]?.courierReportedDeliveredAt, null);
  const after = reduce(busy, { type: "view", view, receivedAt: 2 });
  assert.equal(after.busy, null);
});

test("o relato que deu certo poe a frase de sucesso; a leitura seguinte a tira", () => {
  const ready = reduce(initialState(), { type: "view", view, receivedAt: 1 });
  const busy = reduce(ready, { type: "busy", id: "arrive:del-1042" });
  // A view que o POST devolveu vem com a frase do proprio relato: e a unica
  // resposta visivel de um toque que deu certo.
  const ok = reduce(busy, {
    type: "view",
    view,
    receivedAt: 2,
    success: "Chegada registrada. O restaurante já está vendo.",
  });
  assert.equal(ok.busy, null);
  assert.deepEqual(ok.notice, {
    tone: "info",
    text: "Chegada registrada. O restaurante já está vendo.",
  });
  // A recarga de rotina nao carrega frase nenhuma — e apaga a que ja foi lida.
  assert.equal(reduce(ok, { type: "view", view, receivedAt: 3 }).notice, null);
  // E um erro de rede continua apagando o sucesso a favor da verdade nova.
  const stale = reduce(ok, { type: "load-failed", kind: "network" });
  assert.equal(stale.notice?.tone, "error");
});

test("acao que falha: a tela fica como estava, com o aviso certo", () => {
  const ready = reduce(initialState(), { type: "view", view, receivedAt: 1 });
  const busy = reduce(ready, { type: "busy", id: "arrive:del-1042" });
  const network = reduce(busy, { type: "action-failed", kind: "network" });
  assert.equal(network.busy, null);
  assert.equal(network.view, view);
  assert.equal(network.notice?.text, "Não foi registrado. Confira a internet e toque de novo.");
  const rate = reduce(busy, { type: "action-failed", kind: "rate" });
  assert.equal(rate.notice?.text, "Muitas tentativas. Espere um minuto e tente de novo.");
});

test("409 de parada pendente no Voltei diz o que falta; outro conflito nao inventa motivo", () => {
  const ready = reduce(initialState(), { type: "view", view, receivedAt: 1 });
  const busy = reduce(ready, { type: "busy", id: "return" });
  const pending = reduce(busy, {
    type: "action-failed",
    kind: "conflict",
    code: "COURIER_RUN_STOPS_PENDING",
  });
  assert.equal(
    pending.notice?.text,
    "Ainda falta relatar uma entrega. Confira as paradas acima.",
  );
  assert.equal(pending.busy, null);
  assert.equal(pending.view, view, "a rota continua na tela");
  const outro = reduce(busy, { type: "action-failed", kind: "conflict", code: null });
  assert.equal(outro.notice?.text, "Isso mudou no restaurante. Atualizei a tela.");
});

test("desligar a posicao zera o estado dela; ligar nao envia nada por si", () => {
  const on = reduce(initialState(), { type: "position-consent", consent: true });
  assert.equal(on.position.status, "off", "ligar so registra a escolha; quem envia e o app, e so visivel");
  const sent = reduce(on, { type: "position-status", status: "sent", at: 5000 });
  assert.equal(sent.position.lastSentAt, 5000);
  const off = reduce(sent, { type: "position-consent", consent: false });
  assert.equal(off.position.status, "off");
  assert.equal(off.position.lastSentAt, null);
});

test("abas conhecidas e periodo: transicoes idempotentes", () => {
  const state = initialState();
  assert.equal(reduce(state, { type: "tab", tab: "agora" }), state);
  assert.equal(reduce(state, { type: "period", period: "days7" }).period, "days7");
  assert.equal(isTab("posicao"), true);
  assert.equal(isTab("carrinho"), false);
});
