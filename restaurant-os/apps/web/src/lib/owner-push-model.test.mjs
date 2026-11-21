import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_QUIET,
  PUSH_SEVERITIES,
  clockToMinutes,
  minutesToClock,
  pushCheckStillValid,
  pushNeedsOwnerDestination,
  pushPolicyFrom,
  pushSettingsFailure,
  pushStateFromCheck,
  pushView,
  quietCrossesMidnight,
  quietDraftCheck,
  quietHoldsSomething,
  settingsIntent,
} from "./owner-push-model.js";

test("lista de aparelhos sem resposta: 'nao deu para conferir' com Tentar de novo, NUNCA 'Ligado'", () => {
  const base = { iosNeedsInstall: false, supported: true, configured: true, canReceive: true, permission: "granted", subscribed: true };
  const state = pushStateFromCheck({ ...base, registered: null });
  assert.ok(state === "check-failed", `ficou ${state}: o dono acharia que vai ser avisado`);
  assert.ok(pushView(state).retry === true && pushView(state).toggle === false, "Tentar de novo no lugar da chave");
  assert.ok(pushStateFromCheck({ ...base, registered: true }) === "on");
  assert.ok(pushStateFromCheck({ ...base, registered: false }) === "off");
  assert.ok(pushStateFromCheck({ ...base, subscribed: false, registered: null }) === "off", "sem inscricao no navegador nao precisa da lista");
  assert.ok(pushStateFromCheck({ ...base, registered: undefined }) === "off", "ausente nao vira ligado de brinde");
});

test("corrida: conferencia que comecou antes de ligar/desligar (ou durante) nao grava por cima", () => {
  assert.ok(pushCheckStillValid({ startedAt: 3, actions: 3, busy: false }) === true);
  assert.ok(pushCheckStillValid({ startedAt: 3, actions: 4, busy: false }) === false, "ligar comecou depois: 'off' velho nao apaga o 'on'");
  assert.ok(pushCheckStillValid({ startedAt: 3, actions: 3, busy: true }) === false, "acao em andamento");
});

test("destino do toque: aparelho conferido como ligado (ate pelo painel) grava o app do dono; os outros estados nao", () => {
  assert.ok(pushNeedsOwnerDestination("on") === true);
  for (const state of ["off", "check-failed", "denied", "no-role", "unconfigured", "error", "off-error"]) {
    assert.ok(pushNeedsOwnerDestination(state) === false, state);
  }
});

/*
 * O AJUSTE DO PUSH DA FILIAL (gravidade minima e silencio). Cada teste nomeia o
 * defeito que pega. A regra de entrega de verdade mora no servidor
 * (`alert-delivery.policy.ts`); estes testes prendem a tela a ela.
 */

test("leitura: sem gravidade gravada vale o padrao do servidor (CRITICAL), nao 'Tudo'", () => {
  const policy = pushPolicyFrom({ alertDeliveryMinSeverity: null, alertQuietHoursStart: null, alertQuietHoursEnd: null });
  assert.ok(policy.minSeverity === "CRITICAL", policy.minSeverity);
  assert.ok(policy.available === true, "o campo existe (mesmo nulo): o servidor conhece");
  assert.ok(pushPolicyFrom({ alertDeliveryMinSeverity: "LIXO" }).minSeverity === "CRITICAL", "valor desconhecido nao vira outro nivel");
  assert.ok(pushPolicyFrom({ alertDeliveryMinSeverity: "WARNING" }).minSeverity === "WARNING");
});

test("leitura: servidor que nem devolve o campo fica 'indisponivel' (nao finge que gravou)", () => {
  assert.ok(pushPolicyFrom({ timezone: "America/Sao_Paulo" }).available === false);
  assert.ok(pushPolicyFrom(null).available === false);
});

test("leitura: silencio meio nulo ou com inicio = fim e 'sem silencio', como o envio entende", () => {
  const half = pushPolicyFrom({ alertDeliveryMinSeverity: "INFO", alertQuietHoursStart: 60, alertQuietHoursEnd: null });
  assert.ok(half.quietStart === null && half.quietEnd === null, "meio par ligado na tela e desligado no envio");
  const same = pushPolicyFrom({ alertDeliveryMinSeverity: "INFO", alertQuietHoursStart: 600, alertQuietHoursEnd: 600 });
  assert.ok(same.quietStart === null, "inicio igual ao fim nao silencia nada");
  const night = pushPolicyFrom({ alertDeliveryMinSeverity: "INFO", alertQuietHoursStart: 1380, alertQuietHoursEnd: 480 });
  assert.ok(night.quietStart === 1380 && night.quietEnd === 480);
  const out = pushPolicyFrom({ alertDeliveryMinSeverity: "INFO", alertQuietHoursStart: 1440, alertQuietHoursEnd: 10 });
  assert.ok(out.quietStart === null, "1440 nao e minuto do dia");
});

test("HH:MM <-> minutos: ida e volta nas pontas do dia e com zero a esquerda", () => {
  assert.ok(minutesToClock(0) === "00:00" && minutesToClock(1439) === "23:59" && minutesToClock(65) === "01:05");
  assert.ok(minutesToClock(null) === "" && minutesToClock(1440) === "" && minutesToClock(12.5) === "");
  assert.ok(clockToMinutes("01:00") === 60 && clockToMinutes("23:00") === 1380 && clockToMinutes("8:05") === 485);
  assert.ok(clockToMinutes("10:00:00") === 600, "navegador que manda segundos");
  assert.ok(clockToMinutes("24:00") === null && clockToMinutes("12:60") === null && clockToMinutes("") === null && clockToMinutes(null) === null);
  for (const minutes of [0, 59, 60, 479, 1380, 1439]) {
    assert.ok(clockToMinutes(minutesToClock(minutes)) === minutes, `ida e volta de ${minutes}`);
  }
});

test("validacao do silencio: os dois ou nenhum; inicio igual ao fim recusa; desligado limpa os dois", () => {
  assert.deepEqual(quietDraftCheck({ on: false, start: "23:00", end: "08:00" }), {
    ok: true,
    body: { alertQuietHoursStart: null, alertQuietHoursEnd: null },
  });
  assert.deepEqual(quietDraftCheck({ on: true, start: "23:00", end: "08:00" }), {
    ok: true,
    body: { alertQuietHoursStart: 1380, alertQuietHoursEnd: 480 },
  });
  assert.deepEqual(quietDraftCheck({ on: true, start: "01:00", end: "10:00" }), {
    ok: true,
    body: { alertQuietHoursStart: 60, alertQuietHoursEnd: 600 },
  });
  const half = quietDraftCheck({ on: true, start: "23:00", end: "" });
  assert.ok(half.ok === false && half.error === "incomplete", "so uma ponta nunca sai (o servidor recusaria)");
  const same = quietDraftCheck({ on: true, start: "07:30", end: "07:30" });
  assert.ok(same.ok === false && same.error === "same");
});

test("atravessa a meia-noite so quando o inicio e maior que o fim", () => {
  assert.ok(quietCrossesMidnight(1380, 480) === true);
  assert.ok(quietCrossesMidnight(60, 600) === false);
  assert.ok(quietCrossesMidnight(null, 600) === false);
});

test("o silencio NUNCA segura o critico: com 'So o critico' ele nao muda nada", () => {
  // Espelho de `decidirEntrega`: CRITICAL atravessa o silencio de proposito.
  assert.ok(quietHoldsSomething("CRITICAL") === false);
  assert.ok(quietHoldsSomething("WARNING") === true && quietHoldsSomething("INFO") === true);
  assert.ok(PUSH_SEVERITIES.join(",") === "CRITICAL,WARNING,INFO", "a ordem da tela e da mais grave para a menos");
  assert.ok(DEFAULT_QUIET.start > DEFAULT_QUIET.end, "a proposta padrao atravessa a noite");
});

test("falha da gravacao: 400 e o servidor antigo ('ainda nao disponivel'), 403 vira leitura, 0 e rede", () => {
  assert.ok(pushSettingsFailure(400) === "unavailable");
  assert.ok(pushSettingsFailure(403) === "forbidden");
  assert.ok(pushSettingsFailure(0) === "network");
  assert.ok(pushSettingsFailure(409) === "conflict");
  assert.ok(pushSettingsFailure(500) === "generic");
});

test("idempotencia do ajuste: mesmo corpo repete a chave; corpo novo, chave nova", () => {
  let n = 0;
  const make = () => `k${(n += 1)}`;
  const first = settingsIntent(null, { alertDeliveryMinSeverity: "WARNING" }, make);
  const retry = settingsIntent(first, { alertDeliveryMinSeverity: "WARNING" }, make);
  assert.ok(retry.key === "k1" && first.key === "k1", "tentar de novo depois da rede cair e a MESMA intencao");
  const other = settingsIntent(retry, { alertDeliveryMinSeverity: "INFO" }, make);
  assert.ok(other.key === "k2", "repetir a chave com outro corpo faria o servidor recusar");
});
