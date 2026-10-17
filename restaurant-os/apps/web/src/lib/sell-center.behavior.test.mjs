import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import {
  React,
  act,
  click,
  deferred,
  flush,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const presence = loadComponent("ui/dialog-presence.tsx");
const translate = (key, values) =>
  values ? `${key} ${Object.values(values).join(" ")}` : key;
const available = {
  id: "water",
  name: "Water",
  priceCents: 1000,
  isActive: true,
  isAvailable: true,
};
const unavailable = {
  id: "juice",
  name: "Juice",
  priceCents: 2000,
  isActive: true,
  isAvailable: false,
};

function withChoice(required) {
  const id = required ? "burger" : "coffee";
  const modifier = {
    id: `${id}-extra`,
    name: `${id} option`,
    priceCents: 200,
    isActive: true,
  };
  const group = {
    id: `${id}-group`,
    name: `${id} options`,
    isActive: true,
    isRequired: required,
    minSelected: required ? 1 : 0,
    maxSelected: 1,
    modifiers: [modifier],
  };
  return {
    ...available,
    id,
    name: id,
    modifierGroups: [{ modifierGroup: group }],
  };
}

async function setup(t, products = [available, unavailable], options = {}) {
  const requests = [];
  /*
   * O RECEBIMENTO GANHOU DUBLES PROPRIOS (17/09/2026).
   *
   * `useOperationalFlags` e `useAuth` sao dublados porque o dublê do harness e
   * por STRING de especificador: a tela importa "../../lib/api", que e
   * substituido, mas `use-operational-flags` importa "./api" — outro
   * especificador — e arrastaria o `api.ts` real, que usa `import.meta.env` e
   * nao sobrevive ao `vm.Script`.
   *
   * `RegisterPaymentForm` e `payment-error-code` NAO sao dublados de proposito:
   * o formulario de dinheiro e o classificador de erro sao exatamente o que
   * estes testes precisam exercitar de verdade.
   */
  const payments = [];
  const closings = [];
  let receivedCents = options.alreadyPaidCents ?? 0;
  let lastBill = null;
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const { SellCenter } = loadComponent("components/sell/SellCenter.tsx", {
    "../../ui/dialog-presence": presence,
    "../../lib/api": {
      api: {
        // `options.gate` segura o catalogo: e assim que o teste do esqueleto
        // ve a tela ANTES de os produtos chegarem.
        products: async () => {
          await options.gate?.promise;
          return products;
        },
        product: async (_token, id) =>
          products.find((product) => product.id === id),
        // Sem categorias a tela fica como era (sem chip, sem grupo, sem tom);
        // os testes de cor passam o cardapio inteiro por `options.categories`.
        categories: async () => options.categories ?? [],
        /*
         * O DUBLE PASSA A GUARDAR A CHAVE DE IDEMPOTENCIA.
         *
         * Ate 17/09/2026 ele engolia o terceiro argumento, e por isso o teste
         * logo abaixo — "retry resends the same intent" — passava sem nunca
         * olhar a unica coisa que decide se a retentativa cria um pedido novo.
         * Ele provava que o CORPO era o mesmo; o corpo sempre foi. O que
         * mudava a cada tentativa era a chave, sorteada por `apiFetch`.
         */
        /*
         * O DUBLE GUARDA OS DOIS PASSOS SEPARADOS. Sem isso, "recebeu" e
         * "liberou a chave" viram a mesma coisa no teste — e o defeito que o
         * segundo passo existe para impedir passaria despercebido.
         */
        registerBillPayment: async (_token, billId, body) => {
          const attempt = {
            billId,
            body: structuredClone(body),
            confirmed: false,
          };
          payments.push(attempt);
          if (options.failFirstWithoutWallet && !body.walletReason) {
            const error = new Error("cash register required");
            error.payload = { code: "CASH_REGISTER_REQUIRED" };
            throw error;
          }
          const paid = Math.min(
            options.billTotalCents ?? 1000,
            receivedCents + body.amountCents,
          );
          receivedCents = paid;
          lastBill = {
            id: billId,
            status:
              paid >= (options.billTotalCents ?? 1000)
                ? "PAID"
                : "PARTIALLY_PAID",
            totalCents: options.billTotalCents ?? 1000,
            paidCents: paid,
            payments: payments
              .filter(
                (p) => !options.failFirstWithoutWallet || p.body.walletReason,
              )
              .map((p, index) => ({
                id: `payment-${index}`,
                amountCents: p.body.amountCents,
                method: p.body.method,
              })),
          };
          return {
            bill: lastBill,
            idempotencyKey: `key-${payments.length}`,
          };
        },
        closeBill: async (_token, billId) => {
          closings.push(billId);
          return { ...lastBill, id: billId, status: "CLOSED" };
        },
        bill: async () => lastBill,
        documents: {
          finalBill: async () => ({ data: lastBill }),
          paymentReceipt: async (_token, id) => ({ data: { id } }),
        },
        confirmBillPaymentIntent: async (billId, body, idempotencyKey) => {
          const attempt = payments.find(
            (entry) =>
              entry.billId === billId &&
              JSON.stringify(entry.body) === JSON.stringify(body) &&
              !entry.confirmed,
          );
          if (attempt) {
            attempt.confirmed = true;
            attempt.idempotencyKey = idempotencyKey;
          }
        },
        createDirectOrder: (_token, body, options = {}) => {
          const request = {
            body: structuredClone(body),
            idempotencyKey: options.idempotencyKey,
            ...deferred(),
          };
          requests.push(request);
          return request.promise;
        },
      },
    },
    "../../lib/use-operational-flags": {
      useOperationalFlags: () => ({
        allowOverpayment: options.allowOverpayment ?? false,
      }),
    },
    "../../auth/use-auth": {
      useAuth: () => ({
        user: {
          permissions: options.permissions ?? [
            "bill.payment.register",
            "bill.close",
            "bill.view",
            "document.print_bill",
          ],
        },
      }),
    },
    "../../app/use-branch-settings-context": {
      useBranchSettingsContext: () => ({
        settings: { printCustomerBill: options.printCustomerBill ?? true },
      }),
    },
    "../settings/fiscal/fiscal-bill-entry": {
      loadFiscalBillStrip: async () => ({ default: () => null }),
    },
    "../documents/PrintButton": {
      PrintButton: (props) =>
        React.createElement(
          "button",
          {
            "data-print": props.escposPath,
            "data-auto-open": String(Boolean(props.autoOpen)),
            onClick: () => props.onClosed?.({ impresso: true }),
          },
          props.label,
        ),
    },
    "react-i18next": { useTranslation: () => ({ t: translate }) },
    "../../i18n": {
      __esModule: true,
      default: { t: translate, addResourceBundle() {} },
    },
    /*
     * `billing.utils` REEXPORTA daqui, e o formulario de dinheiro real depende
     * dos tres. Com o duble antigo (so `formatCurrency`), `parseMoneyInput`
     * chegava `undefined` e o painel quebrava dentro do teste — sem que nada
     * estivesse errado na tela.
     */
    "../../ui/formatters": {
      formatCurrency: (cents) => (cents / 100).toFixed(2),
      parseMoneyInput: (value) => {
        const cents = Math.round(Number(String(value).replace(",", ".")) * 100);
        return Number.isFinite(cents) && cents >= 0
          ? { ok: true, cents }
          : { ok: false, code: "INVALID_FORMAT" };
      },
      moneyInputErrorKey: (code) => `common.moneyInput.${code}`,
      formatDateTime: (value) => String(value),
      formatTime: (value) => String(value),
      getActiveFormatting: () => ({ locale: "pt-BR", currency: "BRL" }),
    },
    "../menu/menu.utils": {
      formatMenuMoney: (cents) => (cents / 100).toFixed(2),
    },
    "../remote-data/RemoteDataBoundary": {
      RemoteDataBoundary: ({ children }) => children,
    },
    "../../ui/components": {
      Modal: ({ children, footer, title }) =>
        React.createElement(
          presence.DialogSurface,
          { as: "div", role: "dialog", "aria-label": title },
          children,
          footer,
        ),
    },
  });
  const ui = await mount(SellCenter, { token: "fixture" }, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  t.after(async () => {
    await ui.unmount();
    client.clear();
  });
  await waitFor(() =>
    ui.element.querySelector(options.gate ? ".sell-skeleton" : ".sell-product"),
  );
  const product = (id) =>
    [...ui.element.querySelectorAll(".sell-product")].find((button) =>
      button.textContent.includes(
        products.find((item) => item.id === id)?.name,
      ),
    );
  const cart = () => ui.element.querySelector(".sell-cart");
  const register = () => ui.element.querySelector(".sell-confirm");
  async function refresh(next) {
    products = next;
    await act(async () => {
      await client.refetchQueries({ queryKey: ["sell", "products"] });
    });
    await flush();
  }
  const receive = () => ui.element.querySelector(".sell-receive");
  return {
    ...ui,
    requests,
    payments,
    closings,
    client,
    product,
    cart,
    register,
    receive,
    refresh,
  };
}

test("Sell hides inactive and unavailable products and re-enables after a real query refresh", async (t) => {
  const inactive = {
    ...available,
    id: "inactive",
    name: "Inactive",
    isActive: false,
  };
  const ui = await setup(t, [available, unavailable, inactive]);
  assert.equal(ui.element.querySelectorAll(".sell-product").length, 1);
  assert.equal(ui.product("juice"), undefined);
  assert.equal(ui.product("inactive"), undefined);
  await ui.refresh([
    available,
    { ...unavailable, isAvailable: true },
    inactive,
  ]);
  assert.equal(ui.product("juice").disabled, false);
  await click(ui.product("juice"));
  assert.match(ui.cart().textContent, /Juice/);
  assert.equal(ui.register().disabled, false);
});

test("pending submission freezes the exact customer and cart snapshot until success", async (t) => {
  const ui = await setup(t);
  await click(ui.product("water"));
  await input(ui.element.querySelector(".sell-customer input"), "Customer A");
  await click(ui.register());
  await waitFor(() => ui.requests.length === 1 && ui.product("water").disabled);
  assert.deepEqual(ui.requests[0].body, {
    channel: "COUNTER",
    customerName: "Customer A",
    items: [{ productId: "water", quantity: 1 }],
  });
  assert.equal(
    ui.element.querySelector(".sell-page").getAttribute("aria-busy"),
    "true",
  );
  assert.match(ui.register().textContent, /sell.registering/);
  const customer = ui.element.querySelector(".sell-customer input");
  assert.equal(customer.disabled, true);
  for (const button of ui.element.querySelectorAll(
    ".sell-cart-controls button",
  )) {
    assert.equal(button.disabled, true);
    await click(button);
  }
  await click(ui.product("water"));
  await click(ui.register());
  // Programmatic input also exercises the synchronous handler guard.
  await input(customer, "Unsent customer");
  assert.equal(customer.value, "Customer A");
  assert.equal(
    ui.element.querySelector(".sell-cart-controls b").textContent,
    "1",
  );
  assert.equal(ui.requests.length, 1);
  await act(async () => {
    ui.requests[0].resolve({ order: { id: "saved", code: "A-101" } });
  });
  await waitFor(() => ui.cart() === null);
  assert.match(
    ui.element.querySelector('[role="status"]').textContent,
    /A-101/,
  );
  await click(ui.product("water"));
  assert.equal(ui.element.querySelector(".sell-customer input").value, "");
});

for (const failure of ["HTTP rejection", "lost response"]) {
  test(`${failure} preserves the full draft and retry resends the same intent`, async (t) => {
    const configured = withChoice(true);
    const ui = await setup(t, [available, configured]);
    await click(ui.product(configured.id));
    await waitFor(() => ui.element.querySelector('[role="dialog"] input'));
    await click(ui.element.querySelector('[role="dialog"] input'));
    await click(ui.element.querySelector('[role="dialog"] .is-primary'));
    await input(
      ui.element.querySelector(".sell-customer input"),
      "Retry customer",
    );
    await click(
      ui.element.querySelector(".sell-cart-controls button:last-child"),
    );
    await click(ui.register());
    await waitFor(() => ui.requests.length === 1);
    const snapshot = ui.requests[0].body;
    const error =
      failure === "HTTP rejection"
        ? Object.assign(new Error("Rejected"), { status: 400 })
        : new TypeError("Failed to fetch");
    await act(async () => {
      ui.requests[0].reject(error);
    });
    await waitFor(
      () =>
        !ui.register().disabled && ui.element.querySelector('[role="alert"]'),
    );
    assert.equal(
      ui.element.querySelector(".sell-customer input").value,
      "Retry customer",
    );
    assert.equal(
      ui.element.querySelector(".sell-cart-controls b").textContent,
      "2",
    );
    assert.match(
      ui.element.querySelector(".sell-cart-choice").textContent,
      /burger option/,
    );
    assert.equal(ui.element.querySelector('[role="status"]'), null);
    await click(ui.register());
    await waitFor(() => ui.requests.length === 2);
    assert.deepEqual(ui.requests[1].body, snapshot);
    /*
     * A METADE QUE FALTAVA. Mesmo corpo com chave nova e um pedido NOVO para o
     * servidor: `POST /orders/direct` deduplica por (escopo, chave) mais a
     * impressao digital, entao a retentativa depois de resposta perdida
     * cobrava duas vezes.
     */
    assert.ok(
      ui.requests[0].idempotencyKey,
      "a primeira tentativa tem de levar chave; sem ela `apiFetch` sorteia um UUID",
    );
    assert.equal(
      ui.requests[1].idempotencyKey,
      ui.requests[0].idempotencyKey,
      "a retentativa do MESMO rascunho tem de reusar a chave",
    );
    assert.deepEqual(snapshot.items, [
      {
        productId: "burger",
        quantity: 2,
        modifiers: [{ modifierId: "burger-extra", quantity: 1 }],
      },
    ]);
    await act(async () => {
      ui.requests[1].resolve({ order: { id: "retry", code: "A-102" } });
    });
    await waitFor(() => ui.cart() === null);
  });
}

test("availability changes flag affected cart lines, block increases and submit, retain choices, and permit removal", async (t) => {
  const ui = await setup(t, [available]);
  await click(ui.product("water"));
  await click(ui.product("water"));
  await ui.refresh([{ ...available, isAvailable: false }]);
  assert.match(
    ui.cart().querySelector('[role="alert"]').textContent,
    /sell.unavailableCart Water/,
  );
  assert.equal(
    ui.element.querySelector(".sell-cart-controls b").textContent,
    "2",
  );
  assert.equal(
    ui.element.querySelector(".sell-cart-controls button:last-child").disabled,
    true,
  );
  assert.equal(ui.register().disabled, true);
  await click(ui.register());
  assert.equal(ui.requests.length, 0);
  await ui.refresh([available]);
  assert.equal(ui.cart().querySelector('[role="alert"]'), null);
  assert.equal(ui.register().disabled, false);
  assert.equal(
    ui.element.querySelector(".sell-cart-controls b").textContent,
    "2",
  );
  // An inactive product disappears from the isActive query entirely.
  await ui.refresh([]);
  assert.match(ui.cart().querySelector('[role="alert"]').textContent, /Water/);
  const remove = ui.element.querySelector(
    ".sell-cart-controls button:first-child",
  );
  assert.equal(remove.getAttribute("aria-label"), "sell.remove Water");
  assert.equal(remove.disabled, false);
  await click(remove);
  assert.equal(
    ui.cart(),
    null,
    "remove discards the entire unavailable line, including quantity two",
  );
});

for (const required of [false, true]) {
  test(`${required ? "required" : "optional"} modifiers remain sellable; submit waits for the modifier dialog`, async (t) => {
    const configured = withChoice(required);
    const ui = await setup(t, [available, configured]);
    await click(ui.product("water"));
    await click(ui.product(configured.id));
    await waitFor(() => ui.element.querySelector('[role="dialog"] input'));
    assert.equal(ui.register().disabled, true);
    await click(ui.register());
    assert.equal(ui.requests.length, 0);
    if (required) {
      await click(ui.element.querySelector('[role="dialog"] .is-primary'));
      assert.ok(
        ui.element.querySelector('[role="dialog"]'),
        "required selection cannot be bypassed",
      );
    }
    await click(ui.element.querySelector('[role="dialog"] input'));
    await click(ui.element.querySelector('[role="dialog"] .is-primary'));
    const exiting = ui.element.querySelector('[role="dialog"]');
    assert.ok(exiting?.hasAttribute("inert"));
    assert.equal(exiting.getAttribute("aria-hidden"), "true");
    await click(exiting.querySelector(".is-primary"));
    assert.equal(
      ui.requests.length,
      0,
      "stale confirmation cannot submit during its exit",
    );
    assert.equal(ui.register().disabled, false);
    await click(ui.register());
    await waitFor(
      () => ui.requests.length === 1 && ui.product(configured.id).disabled,
    );
    await click(ui.product(configured.id));
    assert.ok(!ui.element.querySelector('[role="dialog"]:not([inert])'));
    assert.deepEqual(ui.requests[0].body.items[1], {
      productId: configured.id,
      quantity: 1,
      modifiers: [{ modifierId: `${configured.id}-extra`, quantity: 1 }],
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 180)));
    assert.ok(
      !ui.element.querySelector('[role="dialog"]'),
      "exit finally removes the retained surface",
    );
    await act(async () => {
      ui.requests[0].resolve({ order: { id: "configured" } });
    });
    await waitFor(() => ui.cart() === null);
  });
}

/*
 * O BALCAO RECEBE (17/09/2026).
 *
 * A venda direta abre a conta em PAYMENT_REQUESTED: ela nasce COBRADA. Ate
 * aqui a Vender registrava a venda e mandava o operador — com o cliente na
 * frente e dinheiro na mao — procurar a conta em outra tela.
 */

const bill = {
  id: "bill-1",
  status: "PAYMENT_REQUESTED",
  totalCents: 1000,
  paidCents: 0,
  payments: [],
};
const vender = async (ui, code = "A-101", saleBill = bill) => {
  await click(ui.product("water"));
  await click(ui.register());
  await waitFor(() => ui.requests.length === 1);
  await act(async () => {
    ui.requests[0].resolve({ order: { id: "saved", code, bill: saleBill } });
  });
  await waitFor(() => ui.receive());
};

test("a venda abre o painel de recebimento com o saldo do servidor", async (t) => {
  const ui = await setup(t);
  assert.equal(ui.receive() == null, true, "sem venda nao ha o que receber");
  await vender(ui);
  const head = ui.receive().querySelector(".sell-receive-head");
  assert.match(
    head.textContent,
    /A-101/,
    "o codigo que o operador le em voz alta",
  );
  assert.match(
    head.textContent,
    /sell\.receive\.remaining 10\.00/,
    "o saldo sai de total menos pago, e nao do total do pedido",
  );
});

test("receber registra e CONFIRMA a intencao, nessa ordem", async (t) => {
  const ui = await setup(t);
  await vender(ui);
  await click(ui.receive().querySelector(".payment-form-actions .is-primary"));
  await waitFor(() => ui.payments.length === 1);
  await flush();
  assert.equal(ui.payments[0].billId, "bill-1");
  assert.equal(ui.payments[0].body.amountCents, 1000);
  assert.equal(
    ui.payments[0].confirmed,
    true,
    "sem o confirm a chave fica presa e o proximo recebimento igual seria deduplicado contra este",
  );
  await waitFor(() => /sell\.receive\.settled/.test(ui.receive().textContent));
});

test("caixa fechado vira escolha, e o motivo viaja nos DOIS passos", async (t) => {
  const ui = await setup(t, [available, unavailable], {
    failFirstWithoutWallet: true,
  });
  await vender(ui);
  await click(ui.receive().querySelector(".payment-form-actions .is-primary"));
  await waitFor(() => ui.element.querySelector(".sell-wallet-prompt"));
  const prompt = ui.element.querySelector(".sell-wallet-prompt");
  const confirmar = [...prompt.querySelectorAll("button")].at(-1);
  assert.equal(
    confirmar.disabled,
    true,
    "guardar na carteira sem motivo e perder o rastro do dinheiro",
  );
  await input(prompt.querySelector("input"), "caixa ainda nao aberto");
  assert.equal(confirmar.disabled, false);
  await click(confirmar);
  await waitFor(() => ui.payments.length === 2);
  await flush();
  assert.equal(ui.payments[1].body.walletReason, "caixa ainda nao aberto");
  assert.equal(
    ui.payments[1].confirmed,
    true,
    "o motivo entra na identidade da chave: confirmar sem ele limparia outra chave e deixaria a verdadeira presa",
  );
});

test("sem a permissao de receber, a tela diz onde o dinheiro ficou", async (t) => {
  const ui = await setup(t, [available, unavailable], { permissions: [] });
  await vender(ui);
  // `== null`, e nao o no: quando falha, o assert inspecionaria o jsdom
  // inteiro e o processo estouraria a memoria em vez de reprovar.
  assert.equal(
    ui.receive().querySelector(".register-payment-form") == null,
    true,
    "porta pintada e pior que porta ausente: o servidor recusaria",
  );
  assert.match(ui.receive().textContent, /sell\.receive\.noPermission/);
});

/*
 * O que `vender-recebe-o-dinheiro.contract.test.mjs` prendia por regex no
 * `SellCenter.tsx` e estes casos ainda nao afirmavam (auditoria de testes,
 * item 12, fase 2, continuacao): o saldo e o do SERVIDOR mesmo quando a
 * conta ja nasce com pagamento, o balcao nao perdoa conta e o motivo da
 * carteira tem piso.
 */
test("o saldo a receber e total menos pago da conta do servidor, nao o total do pedido", async (t) => {
  const ui = await setup(t);
  await vender(ui, "A-102", { id: "bill-1", totalCents: 1000, paidCents: 400 });
  assert.match(
    ui.receive().querySelector(".sell-receive-head").textContent,
    /sell\.receive\.remaining 6\.00/,
  );
});

test("o balcao recebe, nao perdoa: cortesia fica fora dos metodos", async (t) => {
  const ui = await setup(t);
  await vender(ui);
  const offered = [
    ...ui.receive().querySelectorAll(".register-payment-form option"),
  ].map((option) => option.value);
  assert.ok(offered.includes("CASH"), "o formulario de receber esta na tela");
  assert.equal(offered.includes("COURTESY"), false);
});

test("guardar na carteira pede um motivo de pelo menos 3 letras", async (t) => {
  const ui = await setup(t, [available, unavailable], {
    failFirstWithoutWallet: true,
  });
  await vender(ui);
  await click(ui.receive().querySelector(".payment-form-actions .is-primary"));
  await waitFor(() => ui.element.querySelector(".sell-wallet-prompt"));
  const prompt = ui.element.querySelector(".sell-wallet-prompt");
  const confirmar = [...prompt.querySelectorAll("button")].at(-1);
  await input(prompt.querySelector("input"), "  ab  ");
  assert.equal(confirmar.disabled, true, "espacos nao contam como motivo");
  await input(prompt.querySelector("input"), "abc");
  assert.equal(confirmar.disabled, false);
});

test("a venda seguinte nao apaga a conta que ainda deve", async (t) => {
  const ui = await setup(t);
  await vender(ui);
  await click(ui.product("water"));
  assert.equal(ui.receive() == null, true, "a sacola volta a ocupar a coluna");
  assert.match(
    ui.element.querySelector(".sell-receipt").textContent,
    /sell\.receive\.owedChip .*10\.00/,
    "a faixa e a unica pista, na tela, de que dinheiro ficou para tras",
  );
});

/*
 * COR QUE SIGNIFICA (17/09/2026).
 *
 * A categoria e dado dinamico: o tom sai da POSICAO da categoria na ordem do
 * cardapio (`sortOrder`), nunca do nome, e a mesma categoria tem o mesmo tom
 * no ladrilho, no chip e na linha da sacola. Os testes montam sete categorias
 * de proposito: a setima volta ao primeiro tom.
 */

const categoria = (n, nome) => ({
  id: `cat-${n}`,
  name: nome,
  // Fora de ordem no cadastro para provar que o tom segue `sortOrder`, e nao
  // a ordem em que o servidor devolve a lista.
  sortOrder: n,
  isActive: true,
});
const cardapio = [
  categoria(3, "Pratos"),
  categoria(1, "Bebidas"),
  categoria(2, "Lanches"),
  categoria(4, "Sobremesas"),
  categoria(5, "Porcoes"),
  categoria(6, "Combos"),
  categoria(7, "Extras"),
];
const comCategoria = (id, name, cat) => ({
  ...available,
  id,
  name,
  categoryId: cat ? `cat-${cat}` : undefined,
});
const vitrine = [
  comCategoria("cafe", "Cafe", 1),
  comCategoria("suco", "Suco", 1),
  comCategoria("xburger", "X-Burger", 2),
  comCategoria("feijoada", "Feijoada", 3),
  comCategoria("pudim", "Pudim", 4),
  comCategoria("batata", "Batata", 5),
  comCategoria("combo1", "Combo 1", 6),
  comCategoria("molho", "Molho", 7),
  comCategoria("sacola", "Sacola", null),
];
const tomDe = (ui, id) => ui.product(id).getAttribute("data-cat");

test("cada ladrilho emite data-cat de 1 a 6 pela ordem do cardapio, e a setima categoria volta ao primeiro tom", async (t) => {
  const ui = await setup(t, vitrine, { categories: cardapio });
  assert.equal(
    tomDe(ui, "cafe"),
    "1",
    "Bebidas e a primeira pela sortOrder, mesmo chegando em segundo",
  );
  assert.equal(tomDe(ui, "suco"), "1", "a mesma categoria recebe o mesmo tom");
  assert.equal(tomDe(ui, "xburger"), "2");
  assert.equal(
    tomDe(ui, "feijoada"),
    "3",
    "Pratos chega primeiro do servidor e ainda assim e o terceiro",
  );
  assert.equal(tomDe(ui, "pudim"), "4");
  assert.equal(tomDe(ui, "batata"), "5");
  assert.equal(tomDe(ui, "combo1"), "6");
  assert.equal(
    tomDe(ui, "molho"),
    "1",
    "a setima categoria volta ao primeiro tom (index % 6 + 1)",
  );
  assert.equal(tomDe(ui, "sacola"), null, "sem categoria, sem cor a inventar");
  for (const tile of ui.element.querySelectorAll(".sell-product[data-cat]")) {
    assert.match(tile.getAttribute("data-cat"), /^[1-6]$/);
  }
});

test("a mesma categoria tem o mesmo data-cat no ladrilho, no chip e na linha da sacola", async (t) => {
  const ui = await setup(t, vitrine, { categories: cardapio });
  const chips = [...ui.element.querySelectorAll(".sell-categories button")];
  const chip = (nome) =>
    chips.find((button) => button.textContent.startsWith(nome));
  assert.equal(chip("Bebidas").getAttribute("data-cat"), "1");
  assert.equal(chip("Combos").getAttribute("data-cat"), "6");
  assert.equal(chip("Extras").getAttribute("data-cat"), "1");
  assert.equal(
    chip("sell.allCategories").getAttribute("data-cat"),
    null,
    '"Todos" fica neutro',
  );
  assert.equal(chip("sell.uncategorized").getAttribute("data-cat"), null);
  await click(ui.product("pudim"));
  await click(ui.product("sacola"));
  const linhas = [...ui.cart().querySelectorAll("li")];
  const linha = (nome) => linhas.find((li) => li.textContent.includes(nome));
  assert.equal(linha("Pudim").getAttribute("data-cat"), tomDe(ui, "pudim"));
  assert.match(
    linha("Pudim").querySelector(".sell-cart-cat").textContent,
    /Sobremesas/,
    "a linha diz a categoria em texto, alem do tom",
  );
  assert.equal(linha("Sacola").getAttribute("data-cat"), null);
  assert.equal(linha("Sacola").querySelector(".sell-cart-cat"), null);
  // O selo de quantidade vive no ladrilho com tom: e ele que herda a cor.
  assert.ok(ui.product("pudim").querySelector(".sell-product-qty"));
});

test('com "Todos" a grade vem agrupada por categoria, na ordem dos chips, com a contagem batendo', async (t) => {
  const ui = await setup(t, vitrine, { categories: cardapio });
  const grupos = [...ui.element.querySelectorAll(".sell-group")];
  const cabecalhos = grupos.map(
    (group) => group.querySelector(".sell-group-head")?.textContent ?? null,
  );
  assert.deepEqual(cabecalhos, [
    "Bebidas2",
    "Lanches1",
    "Pratos1",
    "Sobremesas1",
    "Porcoes1",
    "Combos1",
    "Extras1",
    "sell.uncategorized1",
  ]);
  for (const group of grupos) {
    const contagem = Number(
      group.querySelector(".sell-group-head b").textContent,
    );
    assert.equal(
      contagem,
      group.querySelectorAll(".sell-product").length,
      "a contagem do cabecalho e o numero de ladrilhos abaixo dele",
    );
    assert.equal(
      group.getAttribute("data-cat"),
      group.querySelector(".sell-product").getAttribute("data-cat"),
      "o grupo e os ladrilhos dele tem o mesmo tom",
    );
  }
  // A busca filtra DENTRO dos grupos: o grupo sem resultado some, e a
  // contagem do que ficou e a do que a busca deixou.
  await input(ui.element.querySelector(".sell-search input"), "su");
  const restantes = [...ui.element.querySelectorAll(".sell-group")];
  assert.deepEqual(
    restantes.map(
      (group) => group.querySelector(".sell-group-head").textContent,
    ),
    ["Bebidas1"],
  );
});

test("com uma categoria selecionada so ela aparece, com o cabecalho dela", async (t) => {
  const ui = await setup(t, vitrine, { categories: cardapio });
  const chip = [...ui.element.querySelectorAll(".sell-categories button")].find(
    (button) => button.textContent.startsWith("Lanches"),
  );
  await click(chip);
  assert.equal(chip.getAttribute("aria-pressed"), "true");
  const grupos = [...ui.element.querySelectorAll(".sell-group")];
  assert.equal(grupos.length, 1);
  assert.equal(grupos[0].getAttribute("data-cat"), "2");
  assert.equal(
    grupos[0].querySelector(".sell-group-head").textContent,
    "Lanches1",
  );
  assert.deepEqual(
    [...ui.element.querySelectorAll(".sell-product")].map(
      (tile) => tile.querySelector(".sell-product-name").textContent,
    ),
    ["X-Burger"],
  );
});

test("esgotar uma categoria no meio do turno nao recolore as seguintes, e a sacola dela guarda tom e rotulo", async (t) => {
  const ui = await setup(t, vitrine, { categories: cardapio });
  const chip = (nome) =>
    [...ui.element.querySelectorAll(".sell-categories button")].find((button) =>
      button.textContent.startsWith(nome),
    );
  const tonsAntes = Object.fromEntries(
    [
      "Bebidas",
      "Lanches",
      "Pratos",
      "Sobremesas",
      "Porcoes",
      "Combos",
      "Extras",
    ].map((nome) => [nome, chip(nome).getAttribute("data-cat")]),
  );
  assert.equal(tonsAntes.Lanches, "2");
  // O X-Burger entra na sacola ANTES de esgotar: a linha tem de sobreviver.
  await click(ui.product("xburger"));
  // O cardapio recarrega (150 s) e Lanches ficou sem produto vendavel.
  await ui.refresh(
    vitrine.map((product) =>
      product.id === "xburger" ? { ...product, isAvailable: false } : product,
    ),
  );
  assert.equal(chip("Lanches"), undefined, "sem produto vendavel, o chip some");
  for (const [nome, tom] of Object.entries(tonsAntes)) {
    if (nome === "Lanches") continue;
    assert.equal(
      chip(nome).getAttribute("data-cat"),
      tom,
      `${nome} mudou de tom porque Lanches esgotou: o tom sairia dos chips visiveis, nao do cardapio`,
    );
  }
  assert.equal(
    tomDe(ui, "feijoada"),
    "3",
    "o ladrilho de Pratos segue no terceiro tom",
  );
  assert.equal(
    tomDe(ui, "molho"),
    "1",
    "a setima categoria continua voltando ao primeiro tom",
  );
  const linha = [...ui.cart().querySelectorAll("li")].find((li) =>
    li.textContent.includes("X-Burger"),
  );
  assert.equal(
    linha.getAttribute("data-cat"),
    "2",
    "a linha da sacola guarda o tom de Lanches",
  );
  assert.match(
    linha.querySelector(".sell-cart-cat").textContent,
    /Lanches/,
    "a linha continua dizendo a categoria em texto, mesmo sem chip dela",
  );
  assert.ok(
    linha.querySelector(".sell-error"),
    "e a linha avisa que o item ficou indisponivel",
  );
});

test("sem categoria cadastrada a grade fica como era: um grupo, sem cabecalho, sem tom", async (t) => {
  const ui = await setup(t, [available, unavailable]);
  assert.equal(ui.element.querySelector(".sell-categories"), null);
  assert.equal(ui.element.querySelectorAll(".sell-group").length, 1);
  assert.equal(ui.element.querySelector(".sell-group-head"), null);
  assert.equal(ui.element.querySelector("[data-cat]"), null);
});

/* --- 17/09/2026, segunda rodada: esqueleto, brasa e saida da sacola --- */

test("enquanto o catalogo carrega, a grade e um esqueleto anunciado com a forma dos ladrilhos", async (t) => {
  const gate = deferred();
  const ui = await setup(t, [available], { gate });
  const esqueleto = ui.element.querySelector(".sell-skeleton");
  assert.equal(esqueleto.getAttribute("role"), "status");
  assert.match(
    esqueleto.querySelector(".ros-sr-only").textContent,
    /sell\.loading/,
    "a frase de carregar existe so para o leitor de tela",
  );
  assert.equal(
    esqueleto.querySelectorAll(".sell-grid > li > .ds-skeleton").length,
    6,
    "seis blocos na grade dos ladrilhos",
  );
  assert.equal(ui.element.querySelector(".sell-product"), null);
  assert.equal(ui.element.querySelector(".sell-empty"), null);
  await act(async () => {
    gate.resolve();
  });
  await waitFor(() => ui.element.querySelector(".sell-product"));
  assert.equal(ui.element.querySelector(".sell-skeleton"), null);
  assert.equal(
    ui.element.querySelector('[role="status"]'),
    null,
    "o anuncio de carregar sai junto com o esqueleto",
  );
});

test("chip e controles da sacola acendem a brasa no toque e apagam ao soltar", async (t) => {
  const ui = await setup(t, vitrine, { categories: cardapio });
  await click(ui.product("pudim"));
  const chip = ui.element.querySelector(".sell-categories button");
  const mais = ui.element.querySelector(
    ".sell-cart-controls button:last-child",
  );
  const menos = ui.element.querySelector(
    ".sell-cart-controls button:first-child",
  );
  for (const alvo of [chip, mais, menos]) {
    await act(async () => {
      alvo.dispatchEvent(
        new window.MouseEvent("pointerdown", { bubbles: true, button: 0 }),
      );
    });
    assert.ok(
      alvo.classList.contains("is-pressed"),
      `${alvo.className} nao acendeu no toque`,
    );
    await act(async () => {
      window.dispatchEvent(new window.Event("pointerup"));
    });
    assert.ok(
      !alvo.classList.contains("is-pressed"),
      `${alvo.className} ficou aceso depois de soltar`,
    );
  }
  // Botao direito nao e um toque de acao (ui/press-ember.ts).
  await act(async () => {
    chip.dispatchEvent(
      new window.MouseEvent("pointerdown", { bubbles: true, button: 2 }),
    );
  });
  assert.ok(!chip.classList.contains("is-pressed"));
});

test("remover uma linha da sacola sai pela transicao de vista; um passo de quantidade nao", async (t) => {
  const tea = { ...available, id: "tea", name: "Tea" };
  const ui = await setup(t, [available, tea]);
  const marcas = [];
  document.startViewTransition = (callback) => {
    // O que a sacola tem no instante da foto: e isto que a folha le.
    marcas.push(ui.cart()?.getAttribute("data-vt") ?? null);
    callback();
    return { finished: Promise.resolve() };
  };
  t.after(() => {
    delete document.startViewTransition;
  });
  await click(ui.product("water"));
  await click(ui.product("water"));
  await click(ui.product("tea"));
  const linha = (nome) =>
    [...ui.cart().querySelectorAll("li")].find((li) =>
      li.textContent.includes(nome),
    );
  const menosDe = (nome) =>
    linha(nome).querySelector(".sell-cart-controls button:first-child");
  // 2 -> 1 nao desmonta linha nenhuma: sem transicao.
  await click(menosDe("Water"));
  assert.deepEqual(marcas, []);
  assert.equal(
    linha("Water").querySelector(".sell-cart-controls b").textContent,
    "1",
  );
  // 1 -> 0 remove: a sacola entra em `data-vt` durante a troca e sai depois.
  await click(menosDe("Water"));
  assert.deepEqual(marcas, ["on"]);
  assert.equal(linha("Water"), undefined);
  assert.ok(linha("Tea"));
  assert.equal(
    ui.cart().getAttribute("data-vt"),
    null,
    "a marca sai quando a transicao termina: nome persistente fatiaria a troca de tema",
  );
  // Limpar a sacola e a mesma saida.
  await click(ui.element.querySelector(".sell-cart-head .ds-btn"));
  assert.deepEqual(marcas, ["on", "on"]);
  assert.equal(ui.cart(), null);
});

test("com movimento reduzido a remocao nao abre transicao de vista", async (t) => {
  const ui = await setup(t, [available]);
  let aberturas = 0;
  document.startViewTransition = (callback) => {
    aberturas += 1;
    callback();
    return {};
  };
  globalThis.matchMedia = () => ({ matches: true });
  t.after(() => {
    delete document.startViewTransition;
    delete globalThis.matchMedia;
  });
  await click(ui.product("water"));
  await click(
    ui.element.querySelector(".sell-cart-controls button:first-child"),
  );
  assert.equal(aberturas, 0, "a tela checa a preferencia antes de abrir");
  assert.equal(ui.cart(), null, "e a remocao acontece do mesmo jeito");
});

test("pagamento parcial permanece recebivel; quitar so habilita finalizar e nao fecha sozinho", async (t) => {
  const ui = await setup(t);
  await vender(ui);
  await input(ui.receive().querySelector('input[inputmode="decimal"]'), "4.00");
  await click(ui.receive().querySelector(".payment-form-actions .is-primary"));
  await waitFor(() => ui.payments.length === 1 && ui.payments[0].confirmed);
  assert.equal(ui.closings.length, 0);
  assert.equal(Boolean(ui.element.querySelector(".sell-finish-action")), false);
  await input(ui.receive().querySelector('input[inputmode="decimal"]'), "6.00");
  await click(ui.receive().querySelector(".payment-form-actions .is-primary"));
  await waitFor(() => ui.payments.length === 2 && ui.payments[1].confirmed);
  await waitFor(() => ui.element.querySelector(".sell-finish-action"));
  assert.deepEqual(
    ui.payments.map((payment) => payment.body.amountCents),
    [400, 600],
  );
  assert.equal(ui.closings.length, 0);
  await click(ui.element.querySelector(".sell-finish-action"));
  await waitFor(() =>
    ui.element.querySelector(
      '[data-print$="final-bill"][data-auto-open="true"]',
    ),
  );
  assert.deepEqual(ui.closings, ["bill-1"]);
  assert.equal(ui.payments.length, 2);
});

test("conta paga continua visivel ate finalizar e impede registrar a proxima sacola", async (t) => {
  const ui = await setup(t);
  await vender(ui);
  await click(ui.receive().querySelector(".payment-form-actions .is-primary"));
  await waitFor(() => ui.element.querySelector(".sell-finish-action"));
  assert.equal(ui.element.querySelector(".sell-bar").hidden, true);
  await click(ui.product("water"));
  assert.equal(ui.element.querySelector(".sell-bar").hidden, false);
  assert.ok(ui.element.querySelector(".sell-bar.is-awaiting-close"));
  assert.ok(ui.element.querySelector(".sell-completion"));
  assert.equal(ui.register().disabled, true);
  assert.match(ui.element.textContent, /sell\.finish\.beforeNextSale/);
  await click(ui.element.querySelector(".sell-finish-action"));
  await waitFor(() =>
    ui.element.querySelector(
      '[data-print$="final-bill"][data-auto-open="true"]',
    ),
  );
  assert.equal(
    ui.register().disabled,
    true,
    "queued preview retains the completed sale",
  );
  assert.equal(
    ui.product("water").disabled,
    true,
    "the current receipt retains the product controls too",
  );
  await click(ui.element.querySelector('[data-print$="final-bill"]'));
  await waitFor(() => ui.register().disabled === false);
  assert.equal(ui.product("water").disabled, false);
  assert.equal(ui.element.querySelector(".sell-bar").hidden, false);
  assert.equal(ui.element.querySelector(".sell-bar.is-awaiting-close"), null);
  assert.equal(ui.payments.length, 1);
});

test("a barra da sacola vazia sai durante atendimento e documentos; volta com o proximo item", async (t) => {
  const ui = await setup(t);
  assert.equal(ui.element.querySelector(".sell-bar").hidden, false);
  await vender(ui);
  assert.equal(ui.element.querySelector(".sell-bar").hidden, true);
  assert.ok(ui.receive().querySelector(".payment-form-actions .is-primary"));
  await click(ui.receive().querySelector(".payment-form-actions .is-primary"));
  await waitFor(() => ui.element.querySelector(".sell-finish-action"));
  assert.equal(ui.element.querySelector(".sell-bar").hidden, true);
  await click(ui.element.querySelector(".sell-finish-action"));
  await waitFor(() =>
    ui.element.querySelector(
      '[data-print$="final-bill"][data-auto-open="true"]',
    ),
  );
  await click(ui.element.querySelector('[data-print$="final-bill"]'));
  assert.equal(ui.element.querySelector(".sell-bar").hidden, true);
  await click(ui.product("water"));
  assert.equal(ui.element.querySelector(".sell-bar").hidden, false);
  assert.equal(ui.register().disabled, false);
});
