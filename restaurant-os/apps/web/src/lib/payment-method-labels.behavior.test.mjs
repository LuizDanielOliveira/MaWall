import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  click,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { loadCatalogWithParts } from "./locale-catalog.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * TODO METODO DE PAGAMENTO TEM NOME, E O QUE A LIQUIDACAO PRODUZ NAO VIRA
 * BOTAO — executado (auditoria de testes, item 12, fase 2, continuacao).
 *
 * Substitui `table-payment-method-labels.test.mjs` e o caso "os quatro mapas
 * exaustivos" de `overview-payment-methods-contract.test.mjs`, que liam o
 * `PaymentPanel.tsx`, o `api.ts` e os `*.utils.ts` como texto. Aqui:
 *
 *   - a lista de metodos e o enum do SERVIDOR (`schema.prisma`), lido como
 *     dado; cada um dos quatro rotuladores reais (contas, caixa, documentos e
 *     o mapa da interface) e chamado com o i18next real e o catalogo real nos
 *     dois idiomas;
 *   - o painel de pagamento da mesa e montado: o historico nomeia o que a
 *     liquidacao produziu (antes chamava de "Pendente" — visto em producao no
 *     primeiro Pix online), e o operador so consegue REGISTRAR os metodos que
 *     ele mesmo digita.
 *
 * O cruzamento enum do servidor x tipo do painel x lista da visao geral fica
 * no contrato da visao geral: o tipo nao existe em tempo de execucao.
 */
registerTsxHooks();
const require = createRequire(import.meta.url);
const i18next = require("i18next");

const schema = readFileSync(
  new URL("../../../../services/api/prisma/schema.prisma", import.meta.url),
  "utf8",
).replace(/\r\n/g, "\n");
const ENUM = /enum PaymentMethod \{([\s\S]*?)\n\}/
  .exec(schema)[1]
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => /^[A-Z_]+$/.test(line));

const NASCEM_DA_LIQUIDACAO = [
  "PIX_ONLINE",
  "CARD_ONLINE",
  "CARD_TERMINAL_CREDIT",
  "CARD_TERMINAL_DEBIT",
];

const partsDir = fileURLToPath(
  new URL("../i18n/locales/parts/", import.meta.url),
);
const parts = [
  ...new Set(
    readdirSync(partsDir)
      .map((name) => /^pt-BR\.(.+)\.ts$/.exec(name)?.[1])
      .filter(Boolean),
  ),
];

async function realI18n(locale) {
  const instance = i18next.createInstance();
  await instance.init({
    lng: locale,
    resources: {
      [locale]: { translation: await loadCatalogWithParts(locale, parts) },
    },
    interpolation: { escapeValue: false },
  });
  return instance;
}

const formattersStub = {
  formatCurrency: (cents) => `R$${cents}`,
  formatDateTime: (iso) => iso,
  formatTime: (iso) => iso,
  parseMoneyInput: () => ({ ok: false }),
  getActiveFormatting: () => ({
    locale: "pt-BR",
    currency: "BRL",
    timeZone: "UTC",
  }),
  moneyInputErrorKey: () => "invalid",
};

function labelers(i18n) {
  const i18nModule = { __esModule: true, default: i18n };
  const t = i18n.t.bind(i18n);
  const billing = loadComponent("components/billing/billing.utils.ts", {
    "../../ui/formatters": formattersStub,
  });
  const cash = loadComponent("components/cash/cash.utils.ts", {
    "../../ui/formatters": formattersStub,
  });
  const documents = loadComponent("components/documents/documents.utils.ts", {
    "../../i18n": i18nModule,
  });
  const status = loadComponent("ui/status.ts", { "../i18n": i18nModule });
  return {
    "billing.utils": (method) => billing.paymentMethodLabel(t, method),
    "cash.utils": (method) => cash.paymentMethodLabel(t, method),
    "documents.utils": (method) => documents.paymentMethodLabel(method),
    "ui/status": (method) => status.paymentMethodLabel[method],
  };
}

test("o enum do servidor foi lido (inclusive o pre-pago do marketplace)", () => {
  assert.ok(ENUM.length >= 12, `so ${ENUM.length} metodos`);
  for (const method of [
    ...NASCEM_DA_LIQUIDACAO,
    "CHANNEL_PREPAID",
    "PENDING",
  ]) {
    assert.ok(ENUM.includes(method), method);
  }
});

for (const locale of ["pt-BR", "en-US"]) {
  test(`os quatro rotuladores dao nome de gente a todo metodo do servidor (${locale})`, async () => {
    const i18n = await realI18n(locale);
    for (const [name, label] of Object.entries(labelers(i18n))) {
      const seen = new Map();
      for (const method of ENUM) {
        const text = label(method);
        assert.equal(typeof text, "string", `${name} ${method}`);
        assert.ok(text.trim().length > 0, `${name} ${method}: vazio`);
        assert.notEqual(text, method, `${name} ${method}: devolveu o codigo`);
        assert.doesNotMatch(
          text,
          /^[a-z]+(\.[A-Za-z]+)+$/,
          `${name} ${method}: chave crua "${text}"`,
        );
        seen.set(method, text);
      }
      // Dois metodos nunca dividem o mesmo nome — em especial o que ja
      // liquidou (ou o marketplace ja recebeu) e o "Pendente".
      const byLabel = new Map();
      for (const [method, text] of seen) {
        assert.equal(
          byLabel.get(text),
          undefined,
          `${name}: ${method} e ${byLabel.get(text)} dividem "${text}"`,
        );
        byLabel.set(text, method);
      }
    }
  });
}

const translate = (key, options) =>
  options ? `${key} ${Object.values(options).join(" ")}` : key;

async function tablePanel({ payments = [], registered = [] } = {}) {
  const current = {
    id: "table-bill",
    status: payments.length ? "PARTIALLY_PAID" : "PAYMENT_REQUESTED",
    totalCents: 10000,
    paidCents: payments.reduce((sum, row) => sum + row.amountCents, 0),
    subtotalCents: 10000,
    serviceFeeCents: 0,
    discountCents: 0,
    tableSessionId: "session-1",
    orderId: null,
    channel: "TABLE",
    createdAt: "2026-09-05T10:00:00Z",
    updatedAt: "2026-09-05T10:00:00Z",
    items: [],
    payments,
    splits: [],
  };
  const formatting = loadComponent("ui/formatters.ts", {
    "../i18n": { __esModule: true, default: { t: translate } },
  });
  formatting.configureFormatting({
    locale: "en-US",
    currency: "USD",
    timeZone: "UTC",
  });
  const { PaymentPanel } = loadComponent(
    "components/table-action/PaymentPanel.tsx",
    {
      "../../lib/terminal-manual-api": { terminalManualApi: { live: async () => ({ charges: [], truncated: false }) } },
      "react-i18next": { useTranslation: () => ({ t: translate }) },
      "../../i18n": { __esModule: true, default: { t: translate } },
      "../i18n": { __esModule: true, default: { t: translate } },
      "../../ui/formatters": formatting,
      "../../auth/use-auth": {
        useAuth: () => ({
          token: "fixture",
          user: { permissions: ["bill.courtesy.apply"] },
        }),
      },
      "@tanstack/react-query": {
        useQueryClient: () => ({ invalidateQueries: async () => {} }),
      },
      "../../lib/use-operational-flags": {
        useOperationalFlags: () => ({ allowCourtesy: true }),
      },
      "../../app/use-effective-feature-flags": {
        useEffectiveFeatureFlags: () => ({
          releaseCapabilitiesKnown: true,
          releaseCapabilities: { PUBLIC_PIX_ONLINE: false },
        }),
      },
      "../../lib/api": {
        api: {
          registerBillPayment: async (_token, _id, payment) => {
            registered.push(payment.method);
            return { bill: current, idempotencyKey: `k-${registered.length}` };
          },
          confirmBillPaymentIntent: async () => {},
        },
      },
      "../../ui/components": {
        useToast: () => ({ success() {}, danger() {} }),
        Skeleton: () => null,
        SkeletonText: () => null,
        StatusBadge: () => null,
      },
      "../documents/PrintButton": { PrintButton: () => null },
  // O quadro da nota fiscal chega por import(); aqui fica de fora.
  "../settings/fiscal/fiscal-bill-entry": {
    loadFiscalBillStrip: async () => ({ default: () => null }),
  },
      "../billing/PixChargeButton": { PixChargeButton: () => null },
      // A faixa da maquininha tem prova propria (card-machine-link-picker.behavior).
      "../billing/CardMachineLinkPicker": { CardMachineLinkPicker: () => null },
      "../billing/card-machine-labels": {
        useCardMachineAvailability: () => false,
        cardMachineReceiptLabel: () => null,
      },
    },
  );
  return mount(PaymentPanel, {
    token: "fixture",
    bill: current,
    canRegister: true,
    canSplit: true,
    onBillChange() {},
    onNotify() {},
  });
}

test("a mesa nomeia o que a liquidacao produziu, em vez de chamar de Pendente", async () => {
  const payments = NASCEM_DA_LIQUIDACAO.map((method, index) => ({
    id: `p-${index}`,
    method,
    amountCents: 1000,
    createdAt: `2026-09-05T10:0${index}:00Z`,
    reversals: [],
  }));
  const ui = await tablePanel({ payments });
  try {
    const labels = [
      ...ui.element.querySelectorAll(
        ".paypanel-history-row .paypanel-history-main strong",
      ),
    ].map((node) => node.textContent);
    assert.deepEqual(labels, [
      "billing.paymentMethod.pixOnline",
      "billing.paymentMethod.cardOnline",
      "billing.paymentMethod.cardTerminalCredit",
      "billing.paymentMethod.cardTerminalDebit",
    ]);
  } finally {
    await ui.unmount();
  }
});

test("o operador so registra a mao o que ele mesmo digita; os trilhos que liquidam nao viram botao", async () => {
  const registered = [];
  const ui = await tablePanel({ registered });
  try {
    const toggle = ui.element.querySelector(".paypanel-more-toggle");
    if (toggle && toggle.getAttribute("aria-expanded") !== "true")
      await click(toggle);
    const offered = [...ui.element.querySelectorAll(".paypanel-method")].map(
      (node) => node.textContent.trim(),
    );
    assert.deepEqual(offered.sort(), [
      "tableOps.paypanel.methodCash",
      "tableOps.paypanel.methodCourtesy",
      "tableOps.paypanel.methodCredit",
      "tableOps.paypanel.methodDebit",
      "tableOps.paypanel.methodPix",
      "tableOps.paypanel.methodVoucher",
    ]);
    // E o que sai pela rede com cada botao (cortesia pede motivo; fica fora).
    for (const label of [
      "tableOps.paypanel.methodPix",
      "tableOps.paypanel.methodDebit",
      "tableOps.paypanel.methodCredit",
      "tableOps.paypanel.methodCash",
      "tableOps.paypanel.methodVoucher",
    ]) {
      const toggleNow = ui.element.querySelector(".paypanel-more-toggle");
      if (toggleNow && toggleNow.getAttribute("aria-expanded") !== "true")
        await click(toggleNow);
      const button = [...ui.element.querySelectorAll(".paypanel-method")].find(
        (node) => node.textContent.trim() === label,
      );
      await click(button);
      const before = registered.length;
      await click(ui.element.querySelector(".paypanel-register"));
      await waitFor(
        () => registered.length === before + 1,
        `${label} nao registrou`,
      );
    }
    assert.deepEqual(registered, [
      "PIX_EXTERNAL",
      "DEBIT_MACHINE",
      "CREDIT_MACHINE",
      "CASH",
      "VOUCHER",
    ]);
    for (const method of NASCEM_DA_LIQUIDACAO) {
      assert.equal(registered.includes(method), false, method);
    }
  } finally {
    await ui.unmount();
  }
});
