import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import {
  React,
  click,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * O cartao da Point Mini NFC 2 (decisao do dono de 15/10/2026): a faixa que
 * acha o pagamento na conta do Mercado Pago e registra o cartao com o
 * comprovante. Componente montado de verdade; so a API e dublada.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

let candidates = [];
let searchError = null;
let registerError = null;
let calls = [];

const apiStub = {
  "react-i18next": {
    useTranslation: () => ({
      t: (key, values) => (values ? `${key}|${JSON.stringify(values)}` : key),
    }),
  },
  "../../lib/card-machine-api": {
    cardMachineApi: {
      cardMachineAvailability: async () => ({ available: true }),
      cardMachineCandidates: async (...args) => {
        calls.push(["candidates", ...args]);
        if (searchError) throw searchError;
        return { candidates: structuredClone(candidates) };
      },
      registerCardMachinePayment: async (...args) => {
        calls.push(["register", ...args]);
        if (registerError) throw registerError;
        return { id: "bill-1", totalCents: 4500, paidCents: 4500 };
      },
    },
  },
  "../../lib/operator-error": {
    operatorErrorMessage: (error, _t, fallback) => error?.mensagem ?? fallback,
  },
  "../../ui/formatters": {
    formatCurrency: (cents) => `R$ ${(cents / 100).toFixed(2)}`,
    formatTime: () => "14:32",
  },
};
const { CardMachineLinkPicker } = loadComponent(
  "components/billing/CardMachineLinkPicker.tsx",
  apiStub,
);
const { cardBrandLabel, cardMachineReceiptLabel } = loadComponent(
  "components/billing/card-machine-labels.ts",
  apiStub,
);

const candidate = {
  providerPaymentId: "9876543210",
  approvedAt: "2026-10-15T17:32:00.000Z",
  cardType: "debit",
  cardBrand: "debelo",
  cardLast4: "1234",
  installments: 1,
};

async function render(props = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const linked = [];
  const view = await mount(
    CardMachineLinkPicker,
    {
      token: "fixture",
      billId: "bill-1",
      amountCents: 4500,
      onLinked: (bill) => linked.push(bill),
      ...props,
    },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  return {
    ...view,
    linked,
    async close() {
      await view.unmount();
      client.clear();
    },
  };
}

function reset() {
  candidates = [];
  searchError = null;
  registerError = null;
  calls = [];
}

test("mostra os pagamentos da conta e registra o escolhido com o comprovante", async () => {
  reset();
  candidates = [candidate];
  const view = await render({ billSplitId: "split-1" });
  try {
    await waitFor(() =>
      view.element.querySelector(".card-machine-picker-candidate"),
    );
    const button = view.element.querySelector(".card-machine-picker-candidate");
    assert.match(button.textContent, /cardMachine\.candidate/);
    assert.match(button.textContent, /"brand":"Elo"/);
    assert.match(button.textContent, /"last4":"1234"/);
    assert.deepEqual(calls[0], ["candidates", "fixture", "bill-1", 4500]);
    await click(button);
    await waitFor(() => view.linked.length === 1);
    assert.deepEqual(calls[1], [
      "register",
      "fixture",
      "bill-1",
      {
        providerPaymentId: "9876543210",
        amountCents: 4500,
        billSplitId: "split-1",
      },
    ]);
    assert.equal(view.linked[0].id, "bill-1");
  } finally {
    await view.close();
  }
});

test("sem pagamento na conta, diz o que falta e nunca bloqueia o registro manual", async () => {
  reset();
  const view = await render();
  try {
    await waitFor(() => /cardMachine\.none/.test(view.element.textContent));
    assert.match(view.element.textContent, /R\$ 45\.00/);
    assert.equal(
      view.element.querySelector(".card-machine-picker-candidate"),
      null,
    );
  } finally {
    await view.close();
  }
});

test("a recusa do vinculo aparece no proprio bloco, como alerta", async () => {
  reset();
  candidates = [candidate];
  registerError = { mensagem: "Este pagamento já foi usado em outra conta." };
  const view = await render();
  try {
    await waitFor(() =>
      view.element.querySelector(".card-machine-picker-candidate"),
    );
    await click(view.element.querySelector(".card-machine-picker-candidate"));
    await waitFor(() => view.element.querySelector('[role="alert"]'));
    assert.match(
      view.element.querySelector('[role="alert"]').textContent,
      /já foi usado em outra conta/,
    );
    assert.equal(view.linked.length, 0);
  } finally {
    await view.close();
  }
});

test("sem valor valido, a faixa nao aparece nem pergunta ao provedor", async () => {
  reset();
  const view = await render({ amountCents: null });
  try {
    assert.equal(view.element.querySelector(".card-machine-picker"), null);
    assert.equal(calls.length, 0);
  } finally {
    await view.close();
  }
});

test("bandeira e comprovante em palavras de balcao", () => {
  assert.equal(cardBrandLabel("debmaster"), "Mastercard");
  assert.equal(cardBrandLabel("visa"), "Visa");
  assert.equal(cardBrandLabel("debelo"), "Elo");
  assert.equal(cardBrandLabel(null), "");
  const t = (key, values) => `${key}|${JSON.stringify(values)}`;
  assert.equal(
    cardMachineReceiptLabel(
      {
        providerPaymentId: "1",
        cardType: "credit",
        cardBrand: "master",
        cardLast4: "4321",
        installments: 2,
        authorizationCode: "654321",
      },
      t,
    ),
    'cardMachine.receipt|{"brand":"Mastercard","last4":"4321","auth":"654321"}',
  );
  assert.equal(
    cardMachineReceiptLabel(
      {
        providerPaymentId: "1",
        cardType: "debit",
        cardBrand: null,
        cardLast4: null,
        installments: null,
        authorizationCode: null,
      },
      t,
    ),
    null,
  );
});
