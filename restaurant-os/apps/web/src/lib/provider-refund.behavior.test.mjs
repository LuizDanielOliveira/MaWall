import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  click,
  deferred,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * O BOTAO QUE DEVOLVE DINHEIRO, MONTADO (auditoria de testes, item 12, fase 2).
 *
 * `refund-provider-contract.test.mjs` provava estas regras lendo o
 * `BillDetailPanel.tsx` como texto (`void devolver(charge)` depois de
 * `billing-confirmation`, `enviandoRef.current = true;`...). Aqui o painel real
 * e montado com a cobranca na conta e o cliente HTTP real e chamado com o
 * `fetch` trocado: o que se afirma e o que o operador ve e o que sai pela rede.
 * O que continua la e so o cruzamento tela x servidor (listas copiadas e a
 * rota com a permissao), que nenhum teste de uma camada so enxerga.
 */
const translate = (key, options) =>
  options ? `${key} ${Object.values(options).join(" ")}` : key;
const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": { __esModule: true, default: { t: translate } },
});
formatting.configureFormatting({
  locale: "en-US",
  currency: "USD",
  timeZone: "UTC",
});

function charge(overrides = {}) {
  return {
    id: "charge-1",
    billId: "bill-A",
    publicOrderTicketId: null,
    provider: "mercadopago",
    providerChargeId: "mp-1",
    rail: "PIX",
    amountCents: 4200,
    feeCents: null,
    netCents: null,
    settlementDate: null,
    status: "PAID",
    settleError: null,
    refundIntent: null,
    ...overrides,
  };
}

const bill = (charges) => ({
  id: "bill-A",
  status: "PAID",
  totalCents: 4200,
  paidCents: 4200,
  subtotalCents: 4200,
  serviceFeeCents: 0,
  discountCents: 0,
  tableSessionId: null,
  orderId: null,
  channel: "COUNTER",
  createdAt: "2026-09-05T10:00:00Z",
  updatedAt: "2026-09-05T10:00:00Z",
  items: [],
  payments: [],
  splits: [],
  paymentCharges: charges,
});

async function painel({ charges, canReverse = true, refundCharge } = {}) {
  const calls = [];
  const invalidated = [];
  const toasts = [];
  const { BillDetailPanel } = loadComponent(
    "components/billing/BillDetailPanel.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: translate }) },
      "../../i18n": { __esModule: true, default: { t: translate } },
      "../i18n": { __esModule: true, default: { t: translate } },
      "../../ui/formatters": formatting,
      "../../auth/use-auth": {
        useAuth: () => ({ token: "fixture", user: { permissions: [] } }),
      },
      "@tanstack/react-query": {
        useQueryClient: () => ({
          invalidateQueries: async ({ queryKey }) => {
            invalidated.push(queryKey);
          },
        }),
      },
      "../../app/use-branch-settings-context": {
        useBranchSettingsContext: () => ({ settings: {} }),
      },
      "../../lib/api": {
        api: {
          payments: {
            refundCharge: async (...args) => {
              calls.push(args);
              return refundCharge
                ? refundCharge(...args)
                : {
                    refundIntent: {
                      id: "ri-1",
                      status: "PENDING",
                      outcome: null,
                    },
                    replayed: false,
                  };
            },
          },
        },
      },
      "../../ui/components": {
        useToast: () => ({
          success: (message) => toasts.push(["success", message]),
          danger: (message) => toasts.push(["danger", message]),
        }),
        Skeleton: () => null,
        SkeletonText: () => null,
        StatusBadge: () => null,
      },
      "../documents/PrintButton": { PrintButton: () => null },
      // Fiscal reads have their own suite; keep this harness on the real refund flow.
      "../settings/fiscal/fiscal-bill-entry": {
        loadFiscalBillStrip: async () => ({ default: () => null }),
      },
      "./PixChargeButton": { PixChargeButton: () => null },
    },
  );
  const ui = await mount(BillDetailPanel, {
    bill: bill(charges),
    loading: false,
    busyAction: null,
    permissions: {
      canRegisterPayment: true,
      canSplit: false,
      canApplyDiscount: false,
      canReversePayment: canReverse,
    },
    allowCourtesy: false,
    onRegisterPayment: async () => true,
    onCreateSplit: async () => true,
    onApplyDiscount: async () => true,
    onReversePayment: async () => true,
    onClose() {},
    onOpenTable() {},
  });
  const buttons = () => [...ui.element.querySelectorAll("button")];
  return {
    ui,
    calls,
    invalidated,
    toasts,
    offer: () =>
      buttons().find((b) =>
        b.textContent.includes("billing.providerRefund.action"),
      ),
    confirm: () =>
      buttons().find(
        (b) =>
          b.classList.contains("is-danger") &&
          b.closest(".billing-confirmation"),
      ),
    reason: () => ui.element.querySelector(".billing-confirmation input"),
    section: () => ui.element.querySelector(".bil-pay-list [data-method]"),
  };
}

test("o botao so aparece para provedor que estorna e cobranca que tem o que devolver", async (t) => {
  for (const [label, charges, offered] of [
    ["mercadopago pago", [charge()], true],
    [
      "pagseguro liquidado",
      [charge({ provider: "pagseguro", status: "SETTLED" })],
      true,
    ],
    ["provedor sem estorno integrado", [charge({ provider: "stone" })], false],
    ...["PENDING", "EXPIRED", "CANCELLED", "FAILED"].map((status) => [
      `cobranca ${status}`,
      [charge({ status })],
      false,
    ]),
    ["sem cobranca conhecida", [], false],
  ]) {
    const p = await painel({ charges });
    t.after(() => p.ui.unmount());
    assert.equal(Boolean(p.offer()), offered, label);
    if (!offered) {
      assert.equal(
        p.ui.element.textContent.includes("billing.providerRefund.title"),
        false,
        `${label}: a secao nem aparece`,
      );
    }
  }
});

test("estorno em andamento nao vira botao de pedir outro", async (t) => {
  for (const settleError of [
    "REFUND_ATTEMPT: 1",
    "REFUND_UNSETTLED: aguardando",
  ]) {
    const p = await painel({ charges: [charge({ settleError })] });
    t.after(() => p.ui.unmount());
    assert.equal(Boolean(p.offer()), false, settleError);
    assert.match(p.section().textContent, /billing\.providerRefund\.inFlight/);
  }
});

test("sem a permissao de estorno o botao existe mas nao dispara", async (t) => {
  const p = await painel({ charges: [charge()], canReverse: false });
  t.after(() => p.ui.unmount());
  assert.equal(p.offer().disabled, true);
});

test("ninguem dispara sem confirmar; a confirmacao diz quanto, por onde e por qual provedor, e exige motivo", async (t) => {
  const p = await painel({
    charges: [charge({ rail: "CARD", provider: "pagseguro" })],
  });
  t.after(() => p.ui.unmount());
  await click(p.offer());
  assert.equal(p.calls.length, 0, "abrir a confirmacao nao estorna");
  const box = p.ui.element.querySelector(".billing-confirmation");
  assert.ok(box);
  assert.match(
    box.textContent,
    /billing\.providerRefund\.confirmTitle \$42\.00/,
  );
  assert.match(
    box.textContent,
    /billing\.providerRefund\.confirmBody billing\.providerRefund\.railCard PagSeguro/,
  );
  assert.match(box.textContent, /billing\.providerRefund\.confirmWarning/);
  await input(p.reason(), "ab");
  assert.equal(p.confirm().disabled, true, "motivo com menos de 3 letras");
  await click(p.confirm());
  assert.equal(p.calls.length, 0);
  await input(p.reason(), "  Cliente desistiu  ");
  await click(p.confirm());
  await waitFor(() => p.calls.length === 1);
  assert.deepEqual(p.calls, [
    ["fixture", "charge-1", { reason: "Cliente desistiu" }],
  ]);
  await waitFor(() => p.invalidated.length > 0);
  assert.deepEqual(p.invalidated, [["bills"], ["billing"]]);
  assert.match(p.section().textContent, /billing\.providerRefund\.registered/);
  assert.equal(Boolean(p.offer()), false, "registrado, o botao nao volta");
});

test("dois cliques no mesmo quadro nao viram dois estornos", async (t) => {
  const pending = deferred();
  const p = await painel({
    charges: [charge()],
    refundCharge: () => pending.promise,
  });
  t.after(() => p.ui.unmount());
  await click(p.offer());
  await input(p.reason(), "Duplicado");
  const confirm = p.confirm();
  await act(async () => {
    confirm.click();
    confirm.click();
  });
  assert.equal(p.calls.length, 1);
  await act(async () =>
    pending.resolve({
      refundIntent: { id: "ri", status: "PENDING", outcome: null },
      replayed: false,
    }),
  );
});

test("o erro que aparece e a causa que a API deu, e nada e invalidado", async (t) => {
  const p = await painel({
    charges: [charge()],
    refundCharge: async () => {
      throw new Error("Caixa fechado: abra o caixa para estornar.");
    },
  });
  t.after(() => p.ui.unmount());
  await click(p.offer());
  await input(p.reason(), "Cliente desistiu");
  await click(p.confirm());
  await waitFor(() =>
    p.ui.element.querySelector('.billing-confirmation [role="alert"]'),
  );
  assert.equal(
    p.ui.element.querySelector('.billing-confirmation [role="alert"]')
      .textContent,
    "Caixa fechado: abra o caixa para estornar.",
  );
  assert.deepEqual(p.invalidated, []);
});

/*
 * O CLIENTE HTTP REAL. A rota e o corpo saem daqui: estorno so com motivo,
 * nunca com valor — o piloto do servidor so aceita estorno total, e um numero
 * calculado na tela so criaria formas novas de errar. E o par Accept/
 * Content-Type que `http-error-boundary-contract.test.mjs` prendia por regex:
 * GET sem corpo nao declara Content-Type (nao forca preflight), POST declara.
 */
function client() {
  const http = loadComponent("lib/http-contract.ts");
  const errors = loadComponent("lib/api-error.ts", {
    "./http-contract.ts": http,
  });
  return loadComponent("lib/api.ts", {
    "./config": { config: { apiUrl: "http://fixture.invalid" } },
    "../i18n": { __esModule: true, default: { t: (key) => key } },
    "./payment-intent-idempotency.js": {},
    "./cursor-page.js": {},
    "./auth-refresh-policy.js": {},
    "./http-contract": http,
    "./api-error.ts": errors,
  });
}

test("o cliente manda so o motivo, na rota de estorno da cobranca; GET nao declara Content-Type", async (t) => {
  const { api } = client();
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({
      url: String(url),
      method: init.method ?? "GET",
      headers: { ...init.headers },
      body: init.body,
    });
    return new Response(
      JSON.stringify({
        refundIntent: { id: "ri", status: "PENDING", outcome: null },
        replayed: false,
      }),
      {
        status: 200,
        headers: { "content-type": "application/json" },
      },
    );
  };
  await api.payments.refundCharge("token", "charge-9", {
    reason: "Cliente desistiu",
  });
  await api.paymentAccount.mercadoPagoStatus("token");
  const [post, get] = sent;
  assert.equal(post.method, "POST");
  assert.match(post.url, /\/payments\/charges\/charge-9\/refund$/);
  assert.deepEqual(JSON.parse(post.body), { reason: "Cliente desistiu" });
  assert.equal(post.headers["Content-Type"], "application/json");
  assert.equal(post.headers.Accept, "application/json");
  assert.equal(get.method, "GET");
  assert.equal(get.body, undefined);
  assert.equal(get.headers.Accept, "application/json");
  assert.equal("Content-Type" in get.headers, false);
});

/*
 * O CAMINHO MANUAL COM NSU continua inteiro ao lado: dinheiro capturado fora
 * daqui (maquininha, voucher, Pix na chave da casa) so tem esta saida, e o
 * servidor recusa o estorno dele sem o comprovante do provedor.
 */
test("estorno manual de maquininha pede o NSU antes de enviar; dinheiro nao pede", async (t) => {
  const reversals = [];
  const { BillAdjustmentsPanel } = loadComponent(
    "components/billing/BillAdjustmentsPanel.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: translate }) },
      "../../ui/formatters": formatting,
    },
  );
  const ui = await mount(BillAdjustmentsPanel, {
    bill: {
      ...bill([]),
      status: "PAID",
      payments: [
        {
          id: "pay-terminal",
          method: "CARD_TERMINAL_CREDIT",
          amountCents: 3000,
          reversals: [],
        },
        { id: "pay-cash", method: "CASH", amountCents: 1200, reversals: [] },
      ],
    },
    canDiscount: false,
    canReverse: true,
    busy: false,
    onDiscount: async () => true,
    onReverse: async (paymentId, payload) => {
      reversals.push([paymentId, payload]);
      return true;
    },
  });
  t.after(() => ui.unmount());
  const form = () =>
    ui.element.querySelector(".bill-adjustment-form.is-reversal");
  const field = (aria) =>
    form().querySelector(`[aria-label="billing.adjustments.${aria}"]`);
  const confirm = () =>
    [...form().querySelectorAll("button")].find((b) =>
      b.textContent.includes("billing.adjustments.confirm"),
    );

  await input(form().querySelector("select"), "pay-terminal");
  assert.ok(field("providerReferenceAria"), "maquininha mostra o campo do NSU");
  await input(field("reversalReasonAria"), "Cobrado em dobro");
  await click(confirm());
  assert.deepEqual(reversals, [], "sem NSU nada vai ao servidor");
  await input(field("providerReferenceAria"), " NSU-778 ");
  await click(confirm());
  assert.deepEqual(reversals, [
    [
      "pay-terminal",
      {
        kind: "VOID",
        amountCents: 3000,
        reason: "Cobrado em dobro",
        providerReference: "NSU-778",
      },
    ],
  ]);

  await input(form().querySelector("select"), "pay-cash");
  assert.equal(
    Boolean(field("providerReferenceAria")),
    false,
    "dinheiro nao tem provedor",
  );
  await input(field("reversalReasonAria"), "Troco errado");
  await click(confirm());
  assert.deepEqual(reversals[1], [
    "pay-cash",
    { kind: "VOID", amountCents: 1200, reason: "Troco errado" },
  ]);
});
