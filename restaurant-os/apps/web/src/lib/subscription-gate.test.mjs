import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  daysUntil,
  gateBlockedReasonKey,
  readSubscriptionGate,
  subscriptionDeadline,
} from "./subscription-gate.ts";
import { readCatalogSource } from "./locale-catalog.mjs";

/**
 * PORTAO DE ASSINATURA NA INTERFACE.
 *
 * Dois defeitos da mesma familia, os dois no unico estado em que a conta
 * precisa de socorro:
 *
 *  1. `subscriptionSummary` so devolvia assinatura EFETIVA. Com o portao
 *     fechado (suspensa, cancelada, periodo/carencia vencidos) a resposta era
 *     `subscription: null`, e o painel da plataforma apagava o cartao do plano
 *     JUNTO com o botao de agir sobre ele. O super-admin perdia a conta de
 *     vista exatamente quando precisava reativa-la.
 *  2. O botao de "reativar" da UI chamava o PATCH de status. Mudar status nao
 *     mexe no periodo vencido: gravava "Ativo", fechava o editor, escrevia
 *     auditoria de sucesso — e `findEffectiveSubscription` continuava
 *     devolvendo null. O dono lia "reativado" com o cliente ainda trancado.
 *
 * Assercoes tolerantes a fim de linha: a arvore no Windows e CRLF e no CI e LF.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");
const has = (source, needle) =>
  source.replace(/\s+/g, " ").includes(needle.replace(/\s+/g, " "));

const platformPanels = read("../components/platform/PlatformTenantPanels.tsx");
const subscriptionPanel = read(
  "../components/commercial/SubscriptionPanel.tsx",
);
const apiClient = read("./api.ts");
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

const line = (overrides = {}) => ({
  id: "sub-1",
  status: "ACTIVE",
  planCode: "FOUNDATION",
  periodStart: "2026-07-01T03:00:00.000Z",
  periodEnd: "2026-08-01T03:00:00.000Z",
  trialEndsAt: null,
  graceEndsAt: null,
  ...overrides,
});
const access = (overrides = {}) => ({
  effective: false,
  state: "SUSPENDED",
  blockedBy: "status",
  blockedAt: null,
  repairable: true,
  ...overrides,
});

test("portao aberto: a leitura nao muda o que ja funcionava", () => {
  const gate = readSubscriptionGate({
    subscription: line(),
    entitlements: [],
    overrides: [],
  });
  assert.equal(gate.open, true);
  assert.equal(gate.line?.planCode, "FOUNDATION");
  assert.equal(gate.hasSubscription, true);
  assert.equal(
    gate.canReactivate,
    false,
    "nao ha o que reativar com o portao aberto",
  );
  // Sem diagnostico do servidor a tela nao pode INVENTAR um motivo.
  assert.equal(gate.state, null);
});

test("suspensa: a conta continua na tela e a reativacao tem alvo", () => {
  const gate = readSubscriptionGate({
    subscription: null,
    current: {
      ...line({ status: "SUSPENDED" }),
      cancelledAt: null,
      access: access(),
    },
    access: {
      ...access(),
      hasSubscription: true,
      now: "2026-08-15T00:00:00.000Z",
    },
    entitlements: [],
    overrides: [],
  });
  // O defeito era exatamente isto virar "nada": sem linha, sem cartao, sem botao.
  assert.equal(gate.open, false);
  assert.equal(gate.line?.status, "SUSPENDED");
  assert.equal(gate.state, "SUSPENDED");
  assert.equal(gate.canReactivate, true);
  assert.equal(gate.repairable, true);
});

test("periodo vencido com status ACTIVE: portao fechado, e a tela sabe por que", () => {
  const gate = readSubscriptionGate({
    subscription: null,
    current: {
      ...line({ status: "ACTIVE" }),
      cancelledAt: null,
      access: access({
        state: "PERIOD_EXPIRED",
        blockedBy: "currentPeriodEnd",
        blockedAt: "2026-08-01T03:00:00.000Z",
      }),
    },
    entitlements: [],
    overrides: [],
  });
  assert.equal(gate.open, false, "status ACTIVE nao implica acesso");
  assert.equal(gate.state, "PERIOD_EXPIRED");
  assert.equal(gate.blockedAt, "2026-08-01T03:00:00.000Z");
  assert.equal(gate.canReactivate, true);
});

test("cancelada: terminal para reparo, mas ainda reativavel (assinatura nova)", () => {
  const gate = readSubscriptionGate({
    subscription: null,
    current: {
      ...line({ status: "CANCELLED" }),
      cancelledAt: "2026-08-10T00:00:00.000Z",
      access: access({ state: "CANCELLED", repairable: false }),
    },
    entitlements: [],
    overrides: [],
  });
  assert.equal(
    gate.repairable,
    false,
    "reparar em loco nao existe para CANCELLED",
  );
  assert.equal(
    gate.canReactivate,
    true,
    "o servidor reabre criando assinatura nova a partir do mesmo plano",
  );
});

test("conta sem assinatura nenhuma: nao existe botao para oferecer", () => {
  const gate = readSubscriptionGate({
    subscription: null,
    current: null,
    access: {
      effective: false,
      state: "NONE",
      blockedBy: null,
      blockedAt: null,
      repairable: false,
      hasSubscription: false,
      now: "2026-08-15T00:00:00.000Z",
    },
    entitlements: [],
    overrides: [],
  });
  assert.equal(gate.hasSubscription, false);
  assert.equal(
    gate.canReactivate,
    false,
    "a rota responde 400 sem assinatura: oferecer o botao seria outro beco",
  );
  assert.equal(gate.state, "NONE");
});

test("API antiga (sem `current`/`access`) degrada sem inventar estado", () => {
  const gate = readSubscriptionGate({
    subscription: null,
    entitlements: [],
    overrides: [],
  });
  assert.equal(gate.open, false);
  assert.equal(gate.line, null);
  assert.equal(gate.state, null);
  assert.equal(gate.canReactivate, false);
  // E o resumo ausente por completo nao pode explodir a tela.
  assert.equal(readSubscriptionGate(undefined).hasSubscription, false);
});

test("chave do motivo: com data, sem data, e sem diagnostico", () => {
  assert.equal(
    gateBlockedReasonKey("PERIOD_EXPIRED", "2026-08-01T03:00:00.000Z"),
    "commercial.gate.blocked.periodExpiredAt",
  );
  // Trial sem `trialEndsAt` e carencia sem `graceEndsAt` existem no servidor:
  // sem a variante, a tela imprimiria "vencido em ." na cara do operador.
  assert.equal(
    gateBlockedReasonKey("TRIAL_EXPIRED", null),
    "commercial.gate.blocked.trialExpired",
  );
  assert.equal(
    gateBlockedReasonKey("GRACE_EXPIRED", null),
    "commercial.gate.blocked.graceExpired",
  );
  assert.equal(
    gateBlockedReasonKey("SUSPENDED", null),
    "commercial.gate.blocked.suspended",
  );
  assert.equal(
    gateBlockedReasonKey("CANCELLED", null),
    "commercial.gate.blocked.cancelled",
  );
  assert.equal(
    gateBlockedReasonKey("NONE", null),
    "commercial.gate.blocked.none",
  );
  // Dizer "suspensa" por eliminacao seria inventar a causa.
  assert.equal(
    gateBlockedReasonKey(null, null),
    "commercial.gate.blocked.unknown",
  );
});

test("prazo: so aparece quando existe relogio que desliga a conta", () => {
  const healthy = readSubscriptionGate({
    subscription: line(),
    entitlements: [],
    overrides: [],
  });
  assert.equal(
    subscriptionDeadline(healthy),
    null,
    "conta ativa saudavel nao vira contagem regressiva",
  );

  const trial = readSubscriptionGate({
    subscription: line({
      status: "TRIAL",
      trialEndsAt: "2026-08-20T03:00:00.000Z",
    }),
    entitlements: [],
    overrides: [],
  });
  assert.deepEqual(subscriptionDeadline(trial), {
    kind: "trial",
    at: "2026-08-20T03:00:00.000Z",
  });

  const grace = readSubscriptionGate({
    subscription: line({
      status: "PAST_DUE",
      graceEndsAt: "2026-08-18T03:00:00.000Z",
    }),
    entitlements: [],
    overrides: [],
  });
  assert.deepEqual(subscriptionDeadline(grace), {
    kind: "grace",
    at: "2026-08-18T03:00:00.000Z",
  });

  const scheduled = readSubscriptionGate({
    subscription: line({ cancelAtPeriodEnd: true }),
    entitlements: [],
    overrides: [],
  });
  assert.deepEqual(subscriptionDeadline(scheduled), {
    kind: "cancelAtPeriodEnd",
    at: "2026-08-01T03:00:00.000Z",
  });

  // Trial SEM data: melhor nao dizer nada do que dizer "termina em null".
  const trialSemData = readSubscriptionGate({
    subscription: line({ status: "TRIAL", trialEndsAt: null }),
    entitlements: [],
    overrides: [],
  });
  assert.equal(subscriptionDeadline(trialSemData), null);

  // Portao fechado nao tem prazo: tem motivo.
  const blocked = readSubscriptionGate({
    subscription: null,
    current: {
      ...line({ status: "SUSPENDED" }),
      cancelledAt: null,
      access: access(),
    },
    entitlements: [],
    overrides: [],
  });
  assert.equal(subscriptionDeadline(blocked), null);
});

test("daysUntil arredonda para cima e recusa data invalida", () => {
  const now = Date.parse("2026-08-15T00:00:00.000Z");
  assert.equal(daysUntil("2026-08-18T00:00:00.000Z", now), 3);
  assert.equal(
    daysUntil("2026-08-15T01:00:00.000Z", now),
    1,
    "1h ainda e hoje-ish, nunca 0 dias por truncamento",
  );
  assert.equal(daysUntil("2026-08-14T00:00:00.000Z", now), -1);
  assert.ok(Number.isNaN(daysUntil("nao-e-data", now)));
});

test("painel da plataforma le a assinatura ADMINISTRAVEL, nao so a efetiva", () => {
  assert.ok(
    !has(platformPanels, "const current = subscription.data.subscription;"),
    "ler so a efetiva era o defeito: apagava cartao e botao quando o portao fechava",
  );
  assert.ok(
    has(
      platformPanels,
      "const gate = readSubscriptionGate(subscription.data);",
    ),
  );
  assert.ok(has(platformPanels, "const current = gate.line;"));
  // CANCELLED nao pode ganhar editor de status: SUBSCRIPTION_TRANSITIONS.CANCELLED
  // e vazio, entao o submit nasceria desabilitado para sempre ou levaria 400.
  assert.ok(
    has(
      platformPanels,
      "const canChangeStatus = current !== null && allowedStatuses(current.status).length > 1;",
    ),
  );
  assert.ok(has(platformPanels, "{canChangeStatus && current && ("));
});

test("reativar chama a rota que devolve acesso, nao o PATCH de status", () => {
  assert.ok(has(platformPanels, "{gate.canReactivate && ("));
  assert.ok(
    has(
      platformPanels,
      'commands.review("subscription.reactivate", { surfaceKey, target, body: {',
    ) &&
      has(
        readFileSync(
          new URL(
            "../components/platform/use-platform-command-attempt.ts",
            import.meta.url,
          ),
          "utf8",
        ),
        'case "subscription.reactivate": return api.platformReactivateTenantSubscription(token, tenantId, attempt.body, request);',
      ),
    "o botao precisa chamar a reativacao; o PATCH de status nao mexe no periodo vencido",
  );
  // A rota exata do servidor.
  assert.ok(
    has(
      apiClient,
      "`/platform/tenants/${encodeURIComponent(tenantId)}/commercial/subscription/reactivate`",
    ),
  );
  assert.ok(has(apiClient, "platformReactivateTenantSubscription("));

  // Desfecho HONESTO: as quatro respostas sao distintas na tela.
  assert.ok(has(platformPanels, "if (!outcome.access.effective) {"));
  assert.ok(
    has(platformPanels, 't("platformPage.tenant.plan.reactivateStillBlocked")'),
  );
  assert.ok(has(platformPanels, "outcome.created"));
  assert.ok(
    has(
      platformPanels,
      't("platformPage.tenant.plan.reactivateNoopBody", { until })',
    ),
  );
  assert.ok(
    has(
      platformPanels,
      't("platformPage.tenant.plan.reactivateDoneBody", { until })',
    ),
  );
  // Erro novo nao pode conviver com desfecho velho na mesma tela.
  assert.ok(
    has(
      platformPanels,
      'latest?.kind === "subscription.reactivate" && latest.phase === "succeeded"',
    ),
  );
});

test("cartao do plano nao pode chamar de efetivo o que nao concede acesso", () => {
  assert.ok(
    has(platformPanels, 't("platformPage.tenant.plan.contractedPlan")'),
  );
  assert.ok(has(platformPanels, 'gate.open ? "" : " is-gate-closed"'));
  assert.ok(
    has(
      platformPanels,
      "t(gateBlockedReasonKey(gate.state, gate.blockedAt), {",
    ),
  );
});

test("tela do tenant conta o estado real e o prazo, em vez de 'nenhum plano'", () => {
  assert.ok(
    !has(subscriptionPanel, "const current = subscription.data.subscription;"),
  );
  assert.ok(
    has(
      subscriptionPanel,
      "const gate = readSubscriptionGate(subscription.data);",
    ),
  );
  assert.ok(
    has(subscriptionPanel, "<SubscriptionDeadlineNotice gate={gate} />"),
  );
  assert.ok(
    has(subscriptionPanel, 't("commercial.subscription.blockedNextStep")'),
  );
  assert.ok(
    has(
      subscriptionPanel,
      "t(gateBlockedReasonKey(gate.state, gate.blockedAt), {",
    ),
  );
});

test("todas as chaves novas existem nos DOIS catalogos", () => {
  const chaves = [
    "reactivate:",
    "reactivateUntilLabel:",
    "reactivateReasonLabel:",
    "reactivating:",
    "confirmReactivateCta:",
    "confirmReactivate:",
    "confirmReactivateNew:",
    "reactivateDone:",
    "reactivateDoneBody:",
    "reactivateCreatedBody:",
    "reactivateNoop:",
    "reactivateNoopBody:",
    "reactivateStillBlocked:",
    "reactivateStillBlockedBody:",
    "reactivateNote:",
    "dismissOutcome:",
    "contractedPlan:",
    "blockedNextStep:",
    "periodExpiredAt:",
    "trialExpiredAt:",
    "graceExpiredAt:",
    "notStartedAt:",
    "cancelAtPeriodEnd:",
    "daysLeft_one:",
    "daysLeft_other:",
  ];
  for (const chave of chaves) {
    assert.ok(has(ptBR, chave), `pt-BR sem a chave ${chave}`);
    assert.ok(has(enUS, chave), `en-US sem a chave ${chave}`);
  }
  // Os rotulos SUSPENDED/CANCELLED existiam e eram inalcancaveis: agora ha um
  // caminho que os renderiza.
  assert.ok(has(ptBR, 'suspended: "Suspenso"'));
  assert.ok(has(enUS, 'suspended: "Suspended"'));
  // E o texto tecnico virou linguagem de operador com proximo passo.
  assert.ok(
    !has(
      ptBR,
      "O backend não encontrou assinatura ativa, trial válido ou período de carência.",
    ),
    "a frase que descrevia o backend em vez da conta nao pode voltar",
  );
  assert.ok(has(ptBR, "Fale com o responsável pelo plano"));
  assert.ok(has(enUS, "talk to whoever owns the plan"));
});
