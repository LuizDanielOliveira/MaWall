import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import {
  click,
  input,
  loadComponent,
  mount,
  React,
  waitFor,
} from "./test-support/component-harness.mjs";
import {
  grantDaysLeft,
  grantDefaultExpiryDate,
  grantExpiryIso,
  grantNeedsWaiver,
  grantRenewalGroups,
  grantRowState,
  GRANT_MAX_DAYS,
  GRANT_WAIVER_REASON_MIN,
} from "./ifood-production-grant-ui.js";

/*
 * PEDIDOS DO IFOOD: O GRANT POR LOJA (25/09/2026).
 *
 * O grant vale no maximo 30 dias e, vencido, a loja para de receber pedidos
 * sem aviso. Ate esta data ele so existia como rota. Estes casos prendem: o
 * estado de cada linha (o mesmo veredito do agendador, vindo do servidor), o
 * corpo exato de emitir, renovar e revogar, e que nada sai sem evidencia.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const t = (key) => key;
const prefix = "platformPage.tenant.ifoodOrders.";
const NOW = new Date("2026-09-25T15:00:00.000Z");

test("the default expiry is the last Brasília day that still fits in 30 days", () => {
  assert.equal(GRANT_MAX_DAYS, 30);
  // 25/09 12:00 em Brasilia -> 24/10, e o fim desse dia cabe nos 30 dias.
  assert.equal(grantDefaultExpiryDate(NOW), "2026-10-24");
  const end = new Date(grantExpiryIso("2026-10-24"));
  assert.equal(end.toISOString(), "2026-10-25T02:59:00.000Z");
  assert.ok(end.getTime() - NOW.getTime() < 30 * 86_400_000);
  // Mesmo no primeiro minuto do dia em Brasilia, ainda cabe.
  const earliest = new Date("2026-09-25T03:00:00.000Z");
  assert.ok(
    new Date(grantExpiryIso(grantDefaultExpiryDate(earliest))).getTime() -
      earliest.getTime() <
      30 * 86_400_000,
  );
  assert.equal(grantExpiryIso("24/10/2026"), "");
  assert.equal(grantDaysLeft("2026-09-30T15:00:00.000Z", NOW), 5);
  assert.equal(grantDaysLeft("2026-09-20T15:00:00.000Z", NOW), 0);
});

test("row state follows the server verdict and warns five days ahead", () => {
  const grant = (extra) => ({
    valid: true,
    expired: false,
    expiresAt: "2026-10-20T15:00:00.000Z",
    ...extra,
  });
  const state = (connection) => grantRowState(connection, NOW);
  assert.equal(state({ identityError: null, grant: null }), "none");
  assert.equal(state({ identityError: null, grant: grant() }), "valid");
  assert.equal(
    state({
      identityError: null,
      grant: grant({ expiresAt: "2026-09-30T15:00:00.000Z" }),
    }),
    "expiring",
  );
  assert.equal(
    state({
      identityError: null,
      grant: grant({
        valid: false,
        expired: true,
        expiresAt: "2026-09-24T15:00:00.000Z",
      }),
    }),
    "expired",
  );
  assert.equal(
    state({ identityError: null, grant: grant({ valid: false }) }),
    "stale",
  );
  assert.equal(
    state({ identityError: "IFOOD_PRODUCTION_KEY_MISSING", grant: grant() }),
    "blocked",
  );
});

const overview = () => ({
  generatedAt: NOW.toISOString(),
  connections: [
    {
      branchId: "branch-1",
      branchName: "Matriz",
      publicId: "pub-1",
      displayName: "Loja piloto",
      status: "DRAFT",
      executionRevision: 4,
      adapterVersion: 2,
      merchantId: "merchant-1",
      clientId: "client-aprovado",
      identityError: null,
      grant: null,
    },
    {
      branchId: "branch-2",
      branchName: "Filial",
      publicId: "pub-2",
      displayName: "Loja com grant",
      status: "ACTIVE",
      executionRevision: 7,
      adapterVersion: 2,
      merchantId: "merchant-2",
      clientId: "client-aprovado",
      identityError: null,
      grant: {
        id: "grant-2",
        grantedAt: "2026-09-20T12:00:00.000Z",
        expiresAt: "2026-09-28T12:00:00.000Z",
        valid: true,
        expired: false,
        clientId: "client-aprovado",
        merchantId: "merchant-2",
        executionRevision: 7,
        adapterVersion: 2,
        applicationApprovalEvidence: "E-mail do iFood de 25/09/2026.",
        merchantAuthorizationEvidence: "Loja autorizou no Portal.",
        reason: "Piloto de pedidos reais.",
      },
    },
    {
      branchId: "branch-3",
      branchName: "Sem chave",
      publicId: "pub-3",
      displayName: "Loja bloqueada",
      status: "DRAFT",
      executionRevision: 1,
      adapterVersion: 2,
      merchantId: "merchant-3",
      clientId: null,
      identityError: "IFOOD_PRODUCTION_KEY_MISSING",
      grant: null,
    },
    // 26/09: o iFood nao liberou a consulta de lojas (modulo Merchant).
    {
      branchId: "branch-4",
      branchName: "Sem Merchant",
      publicId: "pub-4",
      displayName: "Loja sem modulo",
      status: "DRAFT",
      executionRevision: 2,
      adapterVersion: 2,
      merchantId: "merchant-4",
      clientId: "client-aprovado",
      identityError: null,
      merchantProbe: "MODULE_REFUSED",
      merchantAuthorizationConfirmedAt: null,
      grant: null,
    },
    {
      branchId: "branch-5",
      branchName: "Confirmada",
      publicId: "pub-5",
      displayName: "Loja confirmada",
      status: "ACTIVE",
      executionRevision: 3,
      adapterVersion: 2,
      merchantId: "merchant-5",
      clientId: "client-aprovado",
      identityError: null,
      merchantProbe: "MODULE_REFUSED",
      merchantAuthorizationConfirmedAt: "2026-09-25T13:00:00.000Z",
      grant: {
        id: "grant-5",
        grantedAt: "2026-09-25T12:00:00.000Z",
        expiresAt: "2026-10-20T12:00:00.000Z",
        valid: true,
        expired: false,
        clientId: "client-aprovado",
        merchantId: "merchant-5",
        executionRevision: 3,
        adapterVersion: 2,
        applicationApprovalEvidence: "E-mail do iFood de 25/09/2026.",
        merchantAuthorizationEvidence: "Loja autorizou no Portal.",
        reason: "Piloto de pedidos reais.",
        merchantProbeWaiver: {
          reason: "Dono confirmou a autorizacao por telefone.",
          grantedAt: "2026-09-25T12:00:00.000Z",
        },
      },
    },
  ],
});

test("module selection isolates evidence, resets drafts and revokes only the selected grant", async () => {
  const data = overview();
  const connection = data.connections[1];
  connection.moduleGrants = [
    {
      module: "REVIEW",
      grant: {
        ...connection.grant,
        id: "grant-review",
        module: "REVIEW",
        applicationApprovalEvidence: "Review approved separately.",
        reason: "Review module authorization.",
      },
    },
    { module: "CATALOG", grant: null },
  ];
  const subject = await panel({ platformIfoodProductionGrants: () => data });
  try {
    const select = subject.view.element.querySelector("select");
    await click(subject.button(subject.row("Loja com grant"), "renew"));
    await input(select, "REVIEW");
    assert.equal(subject.row("Loja com grant").querySelector("form"), null);
    await click(subject.button(subject.row("Loja com grant"), "renew"));
    assert.equal(
      subject.row("Loja com grant").querySelector("textarea").value,
      "Review approved separately.",
    );
    await input(select, "CATALOG");
    await click(subject.button(subject.row("Loja com grant"), "issue"));
    assert.equal(
      subject.row("Loja com grant").querySelector("textarea").value,
      "",
    );
    await input(select, "REVIEW");
    await click(subject.button(subject.row("Loja com grant"), "revoke"));
    const form = subject.row("Loja com grant").querySelector("form");
    await input(
      form.querySelector("textarea"),
      "Revoking only the Review module.",
    );
    await click(subject.button(form, "revokeConfirm"));
    await waitFor(() =>
      subject.calls.some(
        ({ method }) => method === "platformRevokeIfoodProductionGrant",
      ),
    );
    assert.equal(
      subject.calls.find(
        ({ method }) => method === "platformRevokeIfoodProductionGrant",
      ).args[3],
      "grant-review",
    );
    assert.equal(
      subject.calls.filter(
        ({ method }) => method === "platformIssueIfoodProductionGrant",
      ).length,
      0,
    );
  } finally {
    await subject.cleanup();
  }
});

test("management grants send only the selected module and never an Orders waiver", async () => {
  for (const module of ["MERCHANT", "REVIEW", "CATALOG"]) {
    const subject = await panel();
    try {
      await input(subject.view.element.querySelector("select"), module);
      await click(subject.button(subject.row("Loja sem modulo"), "issue"));
      const form = subject.row("Loja sem modulo").querySelector("form");
      assert.equal(form.querySelector('input[type="checkbox"]'), null);
      const fields = form.querySelectorAll("textarea");
      for (const field of fields)
        await input(field, `Evidence for ${module} at the selected store.`);
      await click(form.querySelector('button[type="submit"]'));
      await waitFor(() =>
        subject.calls.some(
          ({ method }) => method === "platformIssueIfoodProductionGrant",
        ),
      );
      const body = subject.calls.find(
        ({ method }) => method === "platformIssueIfoodProductionGrant",
      ).args[4];
      assert.equal(body.module, module);
      assert.equal("merchantProbeWaiver" in body, false);
    } finally {
      await subject.cleanup();
    }
  }
});

async function panel(handlers = {}) {
  const calls = [];
  const api = new Proxy(
    {},
    {
      get(_target, method) {
        return async (...args) => {
          calls.push({ method, args });
          const handler = {
            platformIfoodProductionGrants: () => overview(),
            platformIssueIfoodProductionGrant: (_t, _tenant, _b, _p, body) => ({
              renewed: false,
              id: "grant-new",
              executionRevision: 4,
              expiresAt: body.expiresAt,
              modules: ["ORDER", "EVENTS"],
            }),
            platformRevokeIfoodProductionGrant: () => ({ revoked: true }),
            ...handlers,
          }[method];
          assert.ok(handler, `unexpected request: ${String(method)}`);
          return handler(...args);
        };
      },
    },
  );
  const { PlatformTenantIfoodOrdersPanel } = loadComponent(
    "components/platform/PlatformTenantIfoodOrdersPanel.tsx",
    {
      "react-i18next": {
        useTranslation: () => ({ t, i18n: { language: "pt-BR" } }),
      },
      "../../lib/api": {
        api,
        apiFetch: async (...args) => {
          calls.push({ method: "apiFetch", args });
          assert.ok(handlers.apiFetch, `unexpected request: ${args[0]}`);
          return handlers.apiFetch(...args);
        },
      },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  const view = await mount(
    PlatformTenantIfoodOrdersPanel,
    { token: "fixture-token", tenantId: "tenant-1" },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  await waitFor(() => view.element.querySelector(".pt-ifood-list"));
  return {
    view,
    calls,
    row: (name) =>
      [...view.element.querySelectorAll(".pt-ifood-row")].find(
        (node) => node.querySelector("header strong")?.textContent === name,
      ),
    button: (root, key) =>
      [...root.querySelectorAll("button")].find((node) =>
        node.textContent.includes(prefix + key),
      ),
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

test("each store shows its grant state; a blocked identity cannot be issued", async () => {
  const subject = await panel();
  try {
    assert.equal(subject.row("Loja piloto").className, "pt-ifood-row is-none");
    assert.equal(
      subject.row("Loja com grant").className,
      "pt-ifood-row is-expiring",
    );
    assert.equal(
      subject.row("Loja bloqueada").className,
      "pt-ifood-row is-blocked",
    );
    assert.ok(
      subject
        .row("Loja bloqueada")
        .textContent.includes(prefix + "identity.IFOOD_PRODUCTION_KEY_MISSING"),
    );
    assert.equal(
      subject.button(subject.row("Loja bloqueada"), "issue").disabled,
      true,
    );
    assert.ok(subject.button(subject.row("Loja com grant"), "renew"));
    assert.ok(subject.button(subject.row("Loja com grant"), "revoke"));
    assert.equal(
      subject.button(subject.row("Loja piloto"), "revoke"),
      undefined,
    );
  } finally {
    await subject.cleanup();
  }
});

test("issuing sends the tested revision, the effective identity and the evidence", async () => {
  const subject = await panel();
  try {
    const row = subject.row("Loja piloto");
    await click(subject.button(row, "issue"));
    const form = subject.row("Loja piloto").querySelector("form");
    const submit = [...form.querySelectorAll("button")].find(
      (node) => node.type === "submit",
    );
    assert.equal(submit.disabled, true, "sem evidencia nada sai");
    const [approval, merchant, reason] = form.querySelectorAll("textarea");
    await input(approval, "E-mail do iFood de 25/09/2026: aprovado.");
    await input(merchant, "Loja autorizou o app no Portal em 25/09.");
    await input(reason, "curto");
    assert.equal(submit.disabled, true, "motivo curto nao sai");
    await input(reason, "Piloto de pedidos reais na loja piloto.");
    await click(submit);
    await waitFor(() =>
      subject.calls.some(
        ({ method }) => method === "platformIssueIfoodProductionGrant",
      ),
    );
    const call = subject.calls.find(
      ({ method }) => method === "platformIssueIfoodProductionGrant",
    );
    const [token, tenantId, branchId, publicId, body] = call.args;
    assert.deepEqual(
      [token, tenantId, branchId, publicId],
      ["fixture-token", "tenant-1", "branch-1", "pub-1"],
    );
    assert.equal(body.expectedExecutionRevision, 4);
    assert.equal(body.module, "ORDERS");
    assert.equal(body.clientId, "client-aprovado");
    assert.equal(body.merchantId, "merchant-1");
    assert.equal(
      body.expiresAt,
      grantExpiryIso(grantDefaultExpiryDate(new Date())),
    );
    assert.equal(
      body.applicationApprovalEvidence,
      "E-mail do iFood de 25/09/2026: aprovado.",
    );
    assert.equal(body.reason, "Piloto de pedidos reais na loja piloto.");
    // Com a consulta de lojas em dia, nenhum waiver vai no corpo.
    assert.equal("merchantProbeWaiver" in body, false);
    await waitFor(() =>
      subject.view.element.textContent.includes(prefix + "notice.granted"),
    );
  } finally {
    await subject.cleanup();
  }
});

test("renewing starts from the live grant's evidence", async () => {
  const subject = await panel();
  try {
    await click(subject.button(subject.row("Loja com grant"), "renew"));
    const [approval, merchant, reason] = subject
      .row("Loja com grant")
      .querySelectorAll("form textarea");
    assert.equal(approval.value, "E-mail do iFood de 25/09/2026.");
    assert.equal(merchant.value, "Loja autorizou no Portal.");
    assert.equal(reason.value, "Piloto de pedidos reais.");
  } finally {
    await subject.cleanup();
  }
});

test("revoking needs a reason and sends it with the grant id", async () => {
  const subject = await panel();
  try {
    await click(subject.button(subject.row("Loja com grant"), "revoke"));
    const form = subject.row("Loja com grant").querySelector("form");
    const confirm = subject.button(form, "revokeConfirm");
    assert.equal(confirm.disabled, true);
    await input(form.querySelector("textarea"), "Loja saiu do piloto hoje.");
    await click(confirm);
    await waitFor(() =>
      subject.calls.some(
        ({ method }) => method === "platformRevokeIfoodProductionGrant",
      ),
    );
    const call = subject.calls.find(
      ({ method }) => method === "platformRevokeIfoodProductionGrant",
    );
    assert.deepEqual(call.args, [
      "fixture-token",
      "tenant-1",
      "branch-2",
      "grant-2",
      { reason: "Loja saiu do piloto hoje." },
    ]);
  } finally {
    await subject.cleanup();
  }
});

test("the Merchant module refusal is shown per store, with the confirmation and the waiver of the live grant", async () => {
  // A mesma regra do servidor: sair do DRAFT sempre pede a confirmacao; na
  // conexao viva, so a renovacao sob grant ja dispensado passa sem outra.
  const waived = { valid: true, merchantProbeWaiver: { reason: "ok" } };
  const needs = (extra) =>
    grantNeedsWaiver({ merchantProbe: "MODULE_REFUSED", ...extra });
  assert.equal(needs({ status: "DRAFT", grant: null }), true);
  assert.equal(needs({ status: "DRAFT", grant: waived }), true);
  assert.equal(needs({ status: "ACTIVE", grant: null }), true);
  assert.equal(needs({ status: "ACTIVE", grant: { valid: true } }), true);
  assert.equal(
    needs({ status: "ACTIVE", grant: { ...waived, valid: false } }),
    true,
  );
  assert.equal(needs({ status: "ACTIVE", grant: waived }), false);
  assert.equal(grantNeedsWaiver({ merchantProbe: "OWNED" }), false);
  assert.equal(grantNeedsWaiver({}), false);
  const subject = await panel();
  try {
    const refused = subject.row("Loja sem modulo");
    assert.ok(refused.textContent.includes(prefix + "probeRefused"));
    assert.equal(refused.textContent.includes(prefix + "confirmedAt"), false);
    // Sem grant e sem identidade quebrada: emitir continua possivel.
    assert.equal(subject.button(refused, "issue").disabled, false);

    const confirmed = subject.row("Loja confirmada");
    assert.ok(confirmed.textContent.includes(prefix + "confirmedAt"));
    assert.ok(confirmed.textContent.includes(prefix + "waiver"));
    assert.equal(
      subject.row("Loja piloto").textContent.includes(prefix + "probeRefused"),
      false,
    );
  } finally {
    await subject.cleanup();
  }
});

test("with the Merchant module refused, issuing needs the owner's confirmation and a reason of 20+ characters", async () => {
  const subject = await panel();
  try {
    await click(subject.button(subject.row("Loja sem modulo"), "issue"));
    const form = subject.row("Loja sem modulo").querySelector("form");
    assert.ok(form.textContent.includes(prefix + "form.waiverNote"));
    const submit = [...form.querySelectorAll("button")].find(
      (node) => node.type === "submit",
    );
    const check = form.querySelector('input[type="checkbox"]');
    const [approval, merchant, reason, waiver] =
      form.querySelectorAll("textarea");
    await input(approval, "E-mail do iFood de 25/09/2026: aprovado.");
    await input(merchant, "Loja autorizou o app no Portal em 25/09.");
    await input(reason, "Piloto de pedidos reais na loja sem modulo.");
    assert.equal(submit.disabled, true, "sem a confirmacao nada sai");
    await click(check);
    assert.equal(check.checked, true);
    assert.equal(submit.disabled, true, "sem motivo nada sai");
    await input(waiver, "x".repeat(GRANT_WAIVER_REASON_MIN - 1));
    assert.equal(submit.disabled, true, "motivo curto nao sai");
    await input(waiver, "Dono confirmou a autorizacao por telefone.");
    assert.equal(submit.disabled, false);
    await click(submit);
    await waitFor(() =>
      subject.calls.some(
        ({ method }) => method === "platformIssueIfoodProductionGrant",
      ),
    );
    const call = subject.calls.find(
      ({ method }) => method === "platformIssueIfoodProductionGrant",
    );
    const [, , branchId, publicId, body] = call.args;
    assert.deepEqual([branchId, publicId], ["branch-4", "pub-4"]);
    assert.equal(body.expectedExecutionRevision, 2);
    assert.deepEqual(body.merchantProbeWaiver, {
      reason: "Dono confirmou a autorizacao por telefone.",
    });
  } finally {
    await subject.cleanup();
  }

  // Renovar sob o grant ja dispensado nao pede outra confirmacao e nao manda
  // waiver: a dispensa gravada continua valendo (regra do servidor).
  const renewing = await panel();
  try {
    await click(renewing.button(renewing.row("Loja confirmada"), "renew"));
    const form = renewing.row("Loja confirmada").querySelector("form");
    assert.equal(form.querySelector('input[type="checkbox"]'), null);
    assert.equal(form.querySelectorAll("textarea").length, 3);
    assert.ok(form.textContent.includes(prefix + "form.waiverKept"));
    assert.equal(form.textContent.includes(prefix + "form.checkNote"), false);
    const submit = [...form.querySelectorAll("button")].find(
      (node) => node.type === "submit",
    );
    assert.equal(submit.disabled, false);
    await click(submit);
    await waitFor(() =>
      renewing.calls.some(
        ({ method }) => method === "platformIssueIfoodProductionGrant",
      ),
    );
    const [, , branchId, publicId, body] = renewing.calls.find(
      ({ method }) => method === "platformIssueIfoodProductionGrant",
    ).args;
    assert.deepEqual([branchId, publicId], ["branch-5", "pub-5"]);
    assert.equal(body.expectedExecutionRevision, 3);
    assert.equal("merchantProbeWaiver" in body, false);
  } finally {
    await renewing.cleanup();
  }
});

/*
 * 07/11/2026: a recusa do diagnostico e desfeita junto com a requisicao, entao
 * `merchantProbe: MODULE_REFUSED` nunca chega gravado. A resposta do grant
 * (IFOOD_MERCHANT_WAIVER_REQUIRED) e quem abre a confirmacao do dono, sem
 * perder o que foi digitado, e o segundo envio leva o waiver.
 */
test("a grant refused for want of the owner's confirmation opens it on the same form, and the next submit carries the waiver", async () => {
  const bodies = [];
  const subject = await panel({
    platformIssueIfoodProductionGrant: (_t, _tenant, _b, _p, body) => {
      bodies.push(body);
      if (bodies.length === 1) {
        const error = new Error("O app nao tem o modulo Merchant.");
        error.status = 400;
        error.code = "http_400";
        error.payload = {
          code: "IFOOD_MERCHANT_WAIVER_REQUIRED",
          message: "O app nao tem o modulo Merchant.",
        };
        throw error;
      }
      return {
        renewed: false,
        id: "grant-new",
        executionRevision: 4,
        expiresAt: body.expiresAt,
        modules: ["ORDER", "EVENTS"],
      };
    },
  });
  try {
    await click(subject.button(subject.row("Loja piloto"), "issue"));
    let form = subject.row("Loja piloto").querySelector("form");
    assert.equal(form.querySelector('input[type="checkbox"]'), null);
    const [approval, merchant, reason] = form.querySelectorAll("textarea");
    await input(approval, "E-mail do iFood de 25/09/2026: aprovado.");
    await input(merchant, "Loja autorizou o app no Portal em 25/09.");
    await input(reason, "Piloto de pedidos reais na loja piloto.");
    let submit = [...form.querySelectorAll("button")].find(
      (node) => node.type === "submit",
    );
    await click(submit);
    await waitFor(() => bodies.length === 1);
    assert.equal("merchantProbeWaiver" in bodies[0], false);

    await waitFor(() =>
      subject
        .row("Loja piloto")
        .querySelector("form")
        ?.querySelector('input[type="checkbox"]'),
    );
    assert.ok(
      subject.view.element.textContent.includes(prefix + "waiverRequired"),
    );
    form = subject.row("Loja piloto").querySelector("form");
    const texts = form.querySelectorAll("textarea");
    assert.equal(texts.length, 4);
    assert.equal(texts[0].value, "E-mail do iFood de 25/09/2026: aprovado.");
    submit = [...form.querySelectorAll("button")].find(
      (node) => node.type === "submit",
    );
    assert.equal(submit.disabled, true, "sem a confirmacao nada sai");
    await click(form.querySelector('input[type="checkbox"]'));
    await input(texts[3], "Dono confirmou a autorizacao no Portal hoje.");
    assert.equal(submit.disabled, false);
    await click(submit);
    await waitFor(() => bodies.length === 2);
    assert.deepEqual(bodies[1].merchantProbeWaiver, {
      reason: "Dono confirmou a autorizacao no Portal hoje.",
    });
  } finally {
    await subject.cleanup();
  }
});

/*
 * UMA LOJA POR MARCA, ATE DOZE RENOVACOES POR MES (04/11/2026).
 *
 * A linha diz de qual marca e a loja, e "Renovar todas desta conta" renova os
 * grants vivos de uma vez. Quem decide cada linha e o servidor; estes casos
 * prendem que a tela mostra a previa antes de confirmar, manda so a validade e
 * o motivo, e deixa o resultado por linha na propria tela, sem toast.
 */
const renewalLine = (publicId, displayName, extra) => ({
  branchId: "branch-1",
  branchName: "Sorocaba",
  publicId,
  displayName,
  brandName: null,
  mainStore: false,
  module: "ORDERS",
  grantId: `grant-${publicId}`,
  expiresAt: "2026-09-28T12:00:00.000Z",
  code: null,
  ...extra,
});

const withRenewalPlan = () => ({
  ...overview(),
  renewalPlan: [
    renewalLine("pub-2", "Loja com grant", { brandName: "Dom Vitorio" }),
    renewalLine("pub-2", "Loja com grant", {
      brandName: "Dom Vitorio",
      module: "REVIEW",
      grantId: "grant-review",
    }),
    renewalLine("pub-5", "Loja confirmada", {
      mainStore: true,
      code: "IDENTITY_CHANGED",
    }),
  ],
});

const renewAllButton = (subject) =>
  subject.button(subject.view.element, "renewAll.open");

const REASON_TYPED = "Renovacao mensal das lojas da conta.";

test("the preview groups come from the server's verdict on each line", () => {
  assert.deepEqual(grantRenewalGroups(undefined), { renew: [], skip: [] });
  const { renew, skip } = grantRenewalGroups(withRenewalPlan().renewalPlan);
  assert.equal(renew.length, 2);
  assert.deepEqual(
    skip.map((line) => line.code),
    ["IDENTITY_CHANGED"],
  );
});

test("a date that would shorten a grant moves the line out of the renewal, and the same date has nothing to do", () => {
  const plan = [
    renewalLine("pub-1", "Vinte dias", {
      expiresAt: "2026-11-24T12:00:00.000Z",
    }),
    renewalLine("pub-2", "Na data", { expiresAt: "2026-11-05T02:59:00.000Z" }),
    renewalLine("pub-3", "Curta", { expiresAt: "2026-11-05T02:58:00.000Z" }),
    renewalLine("pub-4", "Sem grant", {
      expiresAt: null,
      code: "NO_LIVE_GRANT",
    }),
  ];
  const { renew, skip } = grantRenewalGroups(plan, "2026-11-05T02:59:00.000Z");
  assert.deepEqual(
    renew.map((line) => line.displayName),
    ["Curta"],
  );
  assert.deepEqual(
    skip.map((line) => [line.displayName, line.code]),
    [
      ["Vinte dias", "WOULD_SHORTEN_EXPIRY"],
      ["Na data", "ALREADY_AT_EXPIRY"],
      ["Sem grant", "NO_LIVE_GRANT"],
    ],
  );
  // Sem data escolhida, ou com data ilegivel, nao ha o que comparar.
  assert.equal(grantRenewalGroups(plan, "").renew.length, 3);
  assert.equal(grantRenewalGroups(plan, "amanha").renew.length, 3);
});

test("the preview follows the chosen date, and the submit counts only what still renews", async () => {
  const farAhead = new Date(Date.now() + 25 * 86_400_000).toISOString();
  const subject = await panel({
    platformIfoodProductionGrants: () => ({
      ...overview(),
      renewalPlan: [
        renewalLine("pub-2", "Loja com grant", { expiresAt: farAhead }),
      ],
    }),
  });
  try {
    await click(renewAllButton(subject));
    const form = subject.view.element.querySelector("form.pt-ifood-renew-all");
    await input(form.querySelector("textarea"), REASON_TYPED);
    // A data padrao vai alem da validade atual: a linha renova.
    assert.equal(form.querySelector('button[type="submit"]').disabled, false);
    await input(
      form.querySelector('input[type="date"]'),
      grantDefaultExpiryDate(new Date(), 1),
    );
    assert.ok(
      form.textContent.includes("renewAll.reasons.WOULD_SHORTEN_EXPIRY"),
    );
    assert.equal(form.querySelector('button[type="submit"]').disabled, true);
  } finally {
    await subject.cleanup();
  }
});

test("an incomplete round says to click again, and clicking again keeps the date and the reason", async () => {
  const subject = await panel({
    platformIfoodProductionGrants: () => withRenewalPlan(),
    apiFetch: (_path, { body }) => ({
      generatedAt: NOW.toISOString(),
      expiresAt: body.expiresAt,
      totals: { renewed: 1, skipped: 2, failed: 0 },
      incomplete: true,
      lines: [
        {
          ...renewalLine("pub-2", "Loja com grant"),
          outcome: "RENEWED",
          expiresAt: body.expiresAt,
        },
        {
          ...renewalLine("pub-2", "Loja com grant", {
            module: "REVIEW",
            code: "TIME_BUDGET_EXHAUSTED",
          }),
          outcome: "SKIPPED",
          expiresAt: null,
        },
      ],
    }),
  });
  try {
    await click(renewAllButton(subject));
    const form = subject.view.element.querySelector("form.pt-ifood-renew-all");
    const date = grantDefaultExpiryDate(new Date(), 10);
    await input(form.querySelector('input[type="date"]'), date);
    await input(form.querySelector("textarea"), REASON_TYPED);
    await click(form.querySelector('button[type="submit"]'));
    await waitFor(() =>
      subject.view.element.querySelector("section.pt-ifood-renew-all"),
    );
    const result = subject.view.element.querySelector(
      "section.pt-ifood-renew-all",
    );
    assert.ok(result.textContent.includes("renewAll.incomplete"));
    assert.ok(
      result.textContent.includes("renewAll.reasons.TIME_BUDGET_EXHAUSTED"),
    );

    await click(renewAllButton(subject));
    const again = subject.view.element.querySelector("form.pt-ifood-renew-all");
    assert.equal(again.querySelector('input[type="date"]').value, date);
    assert.equal(again.querySelector("textarea").value, REASON_TYPED);
  } finally {
    await subject.cleanup();
  }
});

test("each store shows its brand; no brand in a branch with brands is the main store; no brands shows nothing new", async () => {
  const data = overview();
  data.connections[1].brandName = "Dom Vitorio";
  data.connections[4].mainStore = true;
  const subject = await panel({ platformIfoodProductionGrants: () => data });
  try {
    const brandOf = (name) =>
      subject.row(name).querySelector(".pt-ifood-brand")?.textContent;
    assert.equal(brandOf("Loja com grant"), "Dom Vitorio");
    assert.equal(brandOf("Loja confirmada"), `${prefix}mainStore`);
    assert.equal(brandOf("Loja piloto"), undefined);
  } finally {
    await subject.cleanup();
  }
});

test("renew all shows what renews and what stays out, and sends one expiry and one reason only after confirming", async () => {
  const subject = await panel({
    platformIfoodProductionGrants: () => withRenewalPlan(),
    apiFetch: (_path, { body }) => ({
      generatedAt: NOW.toISOString(),
      expiresAt: body.expiresAt,
      totals: { renewed: 1, skipped: 1, failed: 1 },
      lines: [
        {
          ...renewalLine("pub-2", "Loja com grant", {
            brandName: "Dom Vitorio",
          }),
          outcome: "RENEWED",
          expiresAt: body.expiresAt,
        },
        {
          ...renewalLine("pub-2", "Loja com grant", {
            module: "REVIEW",
            code: "IFOOD_MERCHANT_NOT_OWNED",
          }),
          outcome: "FAILED",
          expiresAt: null,
        },
        {
          ...renewalLine("pub-5", "Loja confirmada", {
            mainStore: true,
            code: "IDENTITY_CHANGED",
          }),
          outcome: "SKIPPED",
          expiresAt: null,
        },
      ],
    }),
  });
  const renewAllCalls = () =>
    subject.calls.filter(({ method }) => method === "apiFetch");
  try {
    await click(renewAllButton(subject));
    const form = subject.view.element.querySelector("form.pt-ifood-renew-all");
    const [renew, skip] = form.querySelectorAll(".pt-ifood-renew-group");
    assert.ok(
      renew.querySelector("strong").textContent.includes("renewAll.willRenew"),
    );
    assert.equal(renew.querySelectorAll("li").length, 2);
    assert.ok(renew.textContent.includes("Dom Vitorio"));
    assert.ok(
      skip.querySelector("strong").textContent.includes("renewAll.willSkip"),
    );
    assert.equal(skip.querySelectorAll("li").length, 1);
    assert.ok(skip.textContent.includes("renewAll.reasons.IDENTITY_CHANGED"));
    assert.ok(skip.textContent.includes(`${prefix}mainStore`));

    const submit = form.querySelector('button[type="submit"]');
    assert.equal(submit.disabled, true, "sem motivo nada sai");
    await input(form.querySelector("textarea"), "curto");
    assert.equal(submit.disabled, true, "motivo curto nao sai");
    assert.equal(renewAllCalls().length, 0, "nada sai antes de confirmar");
    await input(form.querySelector("textarea"), REASON_TYPED);
    assert.equal(submit.disabled, false);
    await click(submit);
    await waitFor(() =>
      subject.view.element.querySelector("section.pt-ifood-renew-all"),
    );

    assert.equal(renewAllCalls().length, 1);
    assert.deepEqual(renewAllCalls()[0].args, [
      "/platform/tenants/tenant-1/integrations/ifood-production-grants/renew-all",
      {
        method: "POST",
        token: "fixture-token",
        body: {
          expiresAt: grantExpiryIso(grantDefaultExpiryDate(new Date())),
          reason: REASON_TYPED,
        },
        timeoutMs: 60_000,
      },
    ]);
    // A renovacao em lote nao passa pela rota unitaria.
    assert.equal(
      subject.calls.filter(
        ({ method }) => method === "platformIssueIfoodProductionGrant",
      ).length,
      0,
    );

    const result = subject.view.element.querySelector(
      "section.pt-ifood-renew-all",
    );
    assert.equal(result.getAttribute("role"), "status");
    assert.ok(result.textContent.includes("renewAll.resultSummary"));
    const lines = [...result.querySelectorAll("li")];
    assert.deepEqual(
      lines.map((line) => line.className),
      ["is-renewed", "is-failed", "is-skipped"],
    );
    assert.ok(lines[0].textContent.includes("renewAll.renewed"));
    assert.ok(lines[1].textContent.includes("renewAll.failed"));
    assert.ok(
      lines[2].textContent.includes("renewAll.reasons.IDENTITY_CHANGED"),
    );
    // A previa fecha, e o quadro e relido para mostrar a validade nova.
    assert.equal(
      subject.view.element.querySelector("form.pt-ifood-renew-all"),
      null,
    );
    await waitFor(
      () =>
        subject.calls.filter(
          ({ method }) => method === "platformIfoodProductionGrants",
        ).length >= 3,
    );

    await click(subject.button(result, "renewAll.close"));
    assert.equal(
      subject.view.element.querySelector("section.pt-ifood-renew-all"),
      null,
    );
  } finally {
    await subject.cleanup();
  }
});

test("a renew-all refusal stays on the screen, with the typed reason kept, and the board is read again", async () => {
  const subject = await panel({
    platformIfoodProductionGrants: () => withRenewalPlan(),
    apiFetch: () => {
      throw new Error("recusado");
    },
  });
  try {
    await click(renewAllButton(subject));
    const form = subject.view.element.querySelector("form.pt-ifood-renew-all");
    await input(form.querySelector("textarea"), REASON_TYPED);
    await click(form.querySelector('button[type="submit"]'));
    await waitFor(() => subject.view.element.querySelector(".pt-inline-error"));
    assert.ok(
      subject.view.element
        .querySelector(".pt-inline-error")
        .textContent.includes(`${prefix}errors.generic`),
    );
    assert.equal(
      subject.view.element.querySelector("form.pt-ifood-renew-all textarea")
        .value,
      REASON_TYPED,
    );
    await waitFor(
      () =>
        subject.calls.filter(
          ({ method }) => method === "platformIfoodProductionGrants",
        ).length >= 3,
    );
  } finally {
    await subject.cleanup();
  }
});

test("with nothing live, the preview says why and there is nothing to confirm", async () => {
  const subject = await panel({
    platformIfoodProductionGrants: () => ({
      ...overview(),
      renewalPlan: [
        renewalLine("pub-1", "Loja piloto", {
          grantId: null,
          expiresAt: null,
          code: "NO_LIVE_GRANT",
        }),
      ],
    }),
  });
  try {
    await click(renewAllButton(subject));
    const form = subject.view.element.querySelector("form.pt-ifood-renew-all");
    assert.ok(form.textContent.includes("renewAll.nothing"));
    assert.ok(form.textContent.includes("renewAll.reasons.NO_LIVE_GRANT"));
    await input(form.querySelector("textarea"), REASON_TYPED);
    assert.equal(form.querySelector('button[type="submit"]').disabled, true);
  } finally {
    await subject.cleanup();
  }
});

test("a server without the renewal plan shows no renew-all action", async () => {
  const subject = await panel();
  try {
    assert.equal(renewAllButton(subject), undefined);
  } finally {
    await subject.cleanup();
  }
});

test("opening a store's form closes the renew-all preview and the other way around", async () => {
  const subject = await panel({
    platformIfoodProductionGrants: () => withRenewalPlan(),
  });
  try {
    await click(renewAllButton(subject));
    await click(subject.button(subject.row("Loja com grant"), "renew"));
    assert.equal(
      subject.view.element.querySelector("form.pt-ifood-renew-all"),
      null,
    );
    assert.ok(subject.row("Loja com grant").querySelector("form"));
    await click(renewAllButton(subject));
    assert.equal(subject.row("Loja com grant").querySelector("form"), null);
    assert.ok(subject.view.element.querySelector("form.pt-ifood-renew-all"));
  } finally {
    await subject.cleanup();
  }
});

test("the renew-all call stays out of the api object, which ships in the initial bundle", () => {
  assert.doesNotMatch(
    readFileSync(new URL("./api.ts", import.meta.url), "utf8"),
    /renew-all/,
  );
});

/** Linha a 360 px com a fonte de aviso do painel (10 px): cerca de 55 caracteres. */
const TWO_LINES_AT_360 = 110;

test("every skip code the server can send has copy in both languages, and each notice fits two lines", () => {
  const service = readFileSync(
    new URL(
      "../../../../services/api/src/integrations/ifood-production-grants.service.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const declared = service
    .slice(
      service.indexOf("export type IfoodRenewalSkipCode"),
      service.indexOf("/** Uma linha da conta"),
    )
    .match(/'[A-Z_]+'/g)
    .map((code) => code.slice(1, -1));
  assert.equal(declared.length, 13);
  for (const locale of ["pt-BR", "en-US"]) {
    const copy = loadComponent(`i18n/locales/parts/${locale}.platform.ts`)
      .default.platformPage.tenant.ifoodOrders;
    assert.equal(typeof copy.mainStore, "string");
    for (const code of declared)
      assert.equal(
        typeof copy.renewAll.reasons[code],
        "string",
        `${locale}: ${code}`,
      );
    for (const text of [
      ...Object.values(copy.renewAll).filter(
        (value) => typeof value === "string",
      ),
      ...Object.values(copy.renewAll.reasons),
    ])
      assert.ok(text.length <= TWO_LINES_AT_360, `${locale}: ${text}`);
  }
});
