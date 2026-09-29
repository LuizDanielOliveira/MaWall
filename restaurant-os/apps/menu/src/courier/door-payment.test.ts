import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

import { mountCourierApp, type CourierAppDeps } from "./app.ts";
import { CourierRunError, parseRunView, type CourierRunView } from "./api.ts";
import fixture from "./fixtures/run.json" with { type: "json" };
import { renderApp } from "./render.ts";
import { initialState, reduce, type AppState } from "./state.ts";

/*
 * A PORTA NO PORTAL (Entregas V3, incremento 4), lida no HTML como texto.
 */

const SP = "America/Sao_Paulo";
const env = () => ({ nowPerf: 1000, timeZone: SP });

/** A view da fixture com a parada ativa (`del-1042`) pagando como `payment`. */
function viewWith(payment: Record<string, unknown>): CourierRunView {
  const raw = structuredClone(fixture) as {
    run: { stops: Array<Record<string, unknown>> };
  };
  for (const stop of raw.run.stops)
    if (stop.deliveryId === "del-1042") stop.payment = payment;
  return parseRunView(raw);
}

function ready(view: CourierRunView, patch: Partial<AppState> = {}): AppState {
  return {
    ...reduce(initialState(), {
      type: "snapshot",
      view,
      receivedAt: 1000,
      generation: 0,
      startedEpoch: 0,
    }),
    ...patch,
  };
}

/** A porta como o servidor 4.2 a manda, com o estado e a base. */
function door(state: string, dueCents: number | null, method = "UNKNOWN") {
  return {
    method: state === "PAID" ? "PREPAID" : method,
    changeForCents: null,
    totalCents: dueCents,
    declared: null,
    needsDeclaration: false,
    state,
    dueCents,
    expected: method,
    allowedMethods: ["CASH", "CREDIT_MACHINE", "DEBIT_MACHINE", "PIX_EXTERNAL"],
    basis: { dueCents, state, declarationRevision: null },
    declaration: null,
    proven: { paidCents: 0, online: "NONE" },
  };
}

test("V3-PAY05: o DOM nunca diz 'Já pago' fora do estado PAID do servidor", () => {
  const cases: Array<[string, number | null, string]> = [
    ["DUE", 7000, "CASH_ON_DELIVERY"],
    ["ONLINE_PENDING", 7000, "UNKNOWN"],
    ["COURTESY", null, "COURTESY"],
    ["PARTNER", null, "PREPAID"],
    ["PARTNER", 7000, "CASH_ON_DELIVERY"],
    ["UNKNOWN", null, "UNKNOWN"],
    ["PAID", null, "PREPAID"],
  ];
  for (const [state, due, method] of cases) {
    const html = renderApp(ready(viewWith(door(state, due, method))), env());
    // A parada ativa e a unica com pagamento aberto na fixture.
    assert.equal(
      html.includes("Já pago"),
      state === "PAID",
      `${state}/${method}: "Já pago" ${state === "PAID" ? "ausente" : "presente"}`,
    );
  }
  // O Pix online nao confirmado diz o que e, com o valor a receber.
  const pendente = renderApp(
    ready(viewWith(door("ONLINE_PENDING", 7000))),
    env(),
  ).replace(/\u00a0/g, " ");
  assert.ok(pendente.includes("<b>Pagamento online não confirmado</b>"));
  assert.ok(
    pendente.includes('<strong class="crun-payment-value">R$ 70,00</strong>'),
  );
  // A cortesia e cortesia, nao "pago".
  assert.ok(
    renderApp(
      ready(viewWith(door("COURTESY", null, "COURTESY"))),
      env(),
    ).includes("<b>Cortesia</b>"),
  );
});

test("a porta do servidor 4.2 e lida inteira; campos ausentes (API anterior) viram nulo", () => {
  const nova = viewWith({
    ...door("DUE", 7000, "CASH_ON_DELIVERY"),
    allowedMethods: ["CASH", "PIX_ONLINE", "VOUCHER"],
    declaration: {
      id: "decl-1",
      revision: 2,
      outcome: "RECEIVED",
      reasonCode: null,
      parts: [{ method: "CASH", amountCents: 7000, tenderedCents: 10000 }],
      receivedCents: 7000,
      changeCents: 3000,
      at: "2026-09-28T12:00:00.000Z",
      correctable: true,
    },
  });
  const payment = nova.run.stops.find(
    (stop) => stop.deliveryId === "del-1042",
  )?.payment;
  assert.deepEqual(
    {
      state: payment?.state,
      // So as formas de porta sobrevivem: o que nao se declara nao entra.
      allowedMethods: payment?.allowedMethods,
      basis: payment?.basis,
      declaration: payment?.declaration,
    },
    {
      state: "DUE",
      allowedMethods: ["CASH", "VOUCHER"],
      basis: { dueCents: 7000, state: "DUE", declarationRevision: null },
      declaration: {
        revision: 2,
        outcome: "RECEIVED",
        receivedCents: 7000,
        parts: [{ method: "CASH", amountCents: 7000, tenderedCents: 10000 }],
        correctable: true,
      },
    },
  );
  const antiga = parseRunView(fixture).run.stops[0]?.payment;
  assert.deepEqual(
    {
      state: antiga?.state,
      allowedMethods: antiga?.allowedMethods,
      basis: antiga?.basis,
      declaration: antiga?.declaration,
    },
    { state: null, allowedMethods: null, basis: null, declaration: null },
  );
});

/* ────────────────────────────────────────────────────────────────────────
 * O BLOCO DE PAGAMENTO v2 (Entregas V3 4.3, 3.7 incorporado), no DOM de
 * verdade (jsdom) e com a API dublada: o que o "Concluir" diz, o que ele
 * manda, e o que ele NAO manda.
 * ──────────────────────────────────────────────────────────────────────── */

const { JSDOM } = createRequire(
  new URL("../../../web/package.json", import.meta.url),
)("jsdom");
const RUN = "5d7b3c2a-1f4e-4c8b-9a6d-2e1f0c9b8a71";
const DELIVER = '[data-action="deliver"][data-id="del-1042"]';
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const text = (node: Element | null | undefined) =>
  (node?.textContent ?? "").replace(/ /g, " ");

/** A view de uma API 4.3: revisao, tentativa e a capacidade `doorPaymentV2`. */
function v2(
  payment: Record<string, unknown>,
  options: Readonly<{ revision?: number; stop?: Record<string, unknown> }> = {},
): CourierRunView {
  const raw = structuredClone(fixture) as Record<string, unknown> & {
    run: Record<string, unknown> & { stops: Array<Record<string, unknown>> };
  };
  raw.sync = { revision: options.revision ?? 10, channel: null };
  raw.capabilities = { doorPaymentV2: true };
  raw.run.id = RUN;
  raw.run.dispatchedAt = "2026-09-18T22:30:00.000Z";
  raw.run.legacy = false;
  for (const stop of raw.run.stops) {
    stop.attempt = { runId: RUN, no: 1 };
    if (stop.deliveryId === "del-1042")
      Object.assign(stop, { payment }, options.stop ?? {});
  }
  return parseRunView(raw);
}

type Call = Readonly<{ key: string; body: Record<string, unknown> | null }>;

async function mount(
  initial: CourierRunView,
  api: Partial<NonNullable<CourierAppDeps["api"]>> = {},
) {
  const dom = new JSDOM("<!doctype html><main id='root'></main>", {
    url: "https://portal.example/pedir/e/token-da-porta-20260928",
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const root = window.document.getElementById("root") as HTMLElement;
  const previous = new Map<string, PropertyDescriptor | undefined>();
  const install = (name: string, value: unknown) => {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value,
    });
  };
  for (const name of [
    "window",
    "document",
    "navigator",
    "location",
    "Element",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLImageElement",
  ])
    install(name, window[name]);
  install("setInterval", () => 0);
  install("clearInterval", () => undefined);
  window.scrollTo = () => undefined;
  let view = initial;
  const calls: Call[] = [];
  const codes: string[] = [];
  const app = mountCourierApp(root, "token-da-porta-20260928", {
    api: {
      fetchRun: async () => structuredClone(view),
      reportArrived: async () => structuredClone(view),
      reportDelivered: async (_token, _id, _declaration, deps) => {
        calls.push({
          key: deps?.idempotencyKey ?? "",
          body: deps?.body ? JSON.parse(deps.body) : null,
        });
        return structuredClone(view);
      },
      reportReturn: async () => structuredClone(view),
      verifyDeliveryCode: async (_token, _id, code) => {
        codes.push(code);
        return structuredClone(view);
      },
      sendPosition: async () => null,
      ...api,
    },
    store: null,
    geolocation: null,
    now: () => 1000,
    timeZone: SP,
  });
  await tick();
  return {
    root,
    window,
    app,
    calls,
    codes,
    set(next: CourierRunView) {
      view = next;
    },
    /** O dedo encosta (`pointerdown`) e so depois solta (`click`). */
    press(selector: string) {
      const target = root.querySelector(selector) as HTMLElement | null;
      assert.ok(target, `missing control: ${selector}`);
      target.dispatchEvent(new window.Event("pointerdown", { bubbles: true }));
      return () => (root.querySelector(selector) as HTMLElement).click();
    },
    click(selector: string) {
      const target = root.querySelector(selector) as HTMLElement | null;
      assert.ok(target, `missing control: ${selector}`);
      target.click();
    },
    type(selector: string, value: string) {
      const field = root.querySelector(selector) as HTMLInputElement | null;
      assert.ok(field, `missing field: ${selector}`);
      field.value = value;
      field.dispatchEvent(new window.Event("input", { bubbles: true }));
    },
    card: () => root.querySelector('[data-stop="del-1042"]'),
    close() {
      app.destroy();
      window.close();
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    },
  };
}

const pay = (value: string) =>
  `[data-action="pay"][data-id="del-1042"][data-method="${value}"]`;
const BASIS_7000 = { dueCents: 7000, state: "DUE", declarationRevision: null };

test("V3-PAY08 no portal: dinheiro com nota combinada — o botao diz o que declara e o corpo leva a base e a intencao da chave", async () => {
  const h = await mount(
    v2({ ...door("DUE", 7000, "CASH_ON_DELIVERY"), changeForCents: 10000 }),
  );
  try {
    const button = h.root.querySelector(DELIVER);
    assert.equal(text(button), "Concluir entrega");
    assert.equal(
      text(h.card()?.querySelector(".crun-payment-commit")),
      "Ao concluir, você informa: recebeu R$ 70,00 em dinheiro.",
    );
    assert.match(
      (button?.getAttribute("aria-label") ?? "").replaceAll("\u00a0", " "),
      /Concluir entrega.*recebi R\$ 70,00 em dinheiro/,
    );
    // A nota combinada vem preenchida E identificada: nao e prova de nada.
    assert.match(text(h.card()), /combinada no pedido: R\$ 100,00/);
    assert.equal(
      text(h.card()?.querySelector(".crun-payment-note")),
      "Você informa: nota R$ 100,00 · troco R$ 30,00.",
      "the progressive field never hides the declaration's note or change",
    );
    h.click(DELIVER);
    await tick();
    assert.equal(h.calls.length, 1);
    const [call] = h.calls;
    assert.match(
      call!.key,
      new RegExp(
        `^courier\\.v2\\.deliver\\.${RUN}\\.del-1042\\.1\\.[0-9a-f]{32}$`,
      ),
    );
    assert.deepEqual(call!.body, {
      runId: RUN,
      attempt: 1,
      paymentBasis: BASIS_7000,
      payment: {
        outcome: "RECEIVED",
        parts: [{ method: "CASH", amountCents: 7000, tenderedCents: 10000 }],
      },
      intentId: call!.key.split(".").at(-1),
    });
  } finally {
    h.close();
  }
});

test("V3-PAY10: a base mudou entre encostar e soltar — nenhum POST e a tela diz 'O valor mudou — confira'; o gesto seguinte leva a base nova", async () => {
  const h = await mount(v2(door("DUE", 7000, "CASH_ON_DELIVERY")));
  try {
    const release = h.press(DELIVER);
    // A leitura chega com o dedo na tela: agora faltam R$ 60,00.
    h.set(v2(door("DUE", 6000, "CASH_ON_DELIVERY"), { revision: 11 }));
    await h.app.refresh();
    release();
    await tick();
    assert.equal(h.calls.length, 0, "nada saiu do aparelho");
    assert.match(text(h.card()), /O valor mudou — confira/);
    assert.equal(
      text(h.card()?.querySelector(".crun-payment-commit")),
      "Ao concluir, você informa: recebeu R$ 60,00 em dinheiro.",
    );
    // O gesto seguinte: intencao nova, com a base que ele esta vendo.
    h.press(DELIVER)();
    await tick();
    assert.equal(h.calls.length, 1);
    assert.deepEqual(h.calls[0]!.body?.paymentBasis, {
      dueCents: 6000,
      state: "DUE",
      declarationRevision: null,
    });
  } finally {
    h.close();
  }
});

test("V3-PAY10 (409): a base recusada pelo servidor e definitiva — rascunho mantido e sinalizado, e o gesto seguinte e outra intencao", async () => {
  let refuse = true;
  const calls: Call[] = [];
  const h = await mount(v2(door("DUE", 7000, "CASH_ON_DELIVERY")), {
    reportDelivered: async (_token, _id, _declaration, deps) => {
      calls.push({
        key: deps?.idempotencyKey ?? "",
        body: deps?.body ? JSON.parse(deps.body) : null,
      });
      if (refuse) {
        refuse = false;
        throw new CourierRunError(
          "conflict",
          409,
          null,
          "COURIER_PAYMENT_BASIS_CHANGED",
        );
      }
      return structuredClone(v2(door("DUE", 7000, "CASH_ON_DELIVERY")));
    },
  });
  try {
    h.click(pay("method:PIX_EXTERNAL"));
    h.click(DELIVER);
    await tick();
    await tick();
    assert.match(text(h.card()), /O valor mudou — confira/);
    // O rascunho fica: o Pix continua escolhido.
    assert.equal(
      h.root
        .querySelector(pay("method:PIX_EXTERNAL"))
        ?.getAttribute("aria-pressed"),
      "true",
    );
    h.click(DELIVER);
    await tick();
    assert.equal(calls.length, 2);
    assert.notEqual(calls[1]!.key, calls[0]!.key, "outra intencao");
    assert.notEqual(calls[1]!.body?.intentId, calls[0]!.body?.intentId);
  } finally {
    h.close();
  }
});

test("V3-PAY01 no portal: so as formas aceitas aparecem, cartao oferece so as bandeiras aceitas, e cada escolha reescreve o botao", async () => {
  const h = await mount(
    v2({
      ...door("DUE", 7000, "CARD_ON_DELIVERY"),
      allowedMethods: ["CASH", "DEBIT_MACHINE", "PIX_EXTERNAL"],
    }),
  );
  try {
    // Card subtype is selected before the single finish action. Credit is not allowed.
    const buttons = [...h.root.querySelectorAll(DELIVER)].map(text);
    assert.deepEqual(buttons, ["Concluir entrega"]);
    assert.equal(
      (h.root.querySelector(DELIVER) as HTMLButtonElement).disabled,
      true,
    );
    assert.ok(h.root.querySelector(pay("method:DEBIT_MACHINE")));
    assert.equal(h.root.querySelector(pay("method:CREDIT_MACHINE")), null);
    const chips = [
      ...h.root.querySelectorAll('[data-action="pay"][data-method^="method:"]'),
    ].map((node) => node.getAttribute("data-method"));
    assert.deepEqual(chips, [
      "method:DEBIT_MACHINE",
      "method:CASH",
      "method:PIX_EXTERNAL",
    ]);
    h.click(pay("method:PIX_EXTERNAL"));
    assert.equal(
      text(h.card()?.querySelector(".crun-payment-commit")),
      "Ao concluir, você informa: recebeu R$ 70,00 em Pix.",
    );
    h.click(DELIVER);
    await tick();
    assert.deepEqual(h.calls[0]!.body?.payment, {
      outcome: "RECEIVED",
      parts: [{ method: "PIX_EXTERNAL", amountCents: 7000 }],
    });
    assert.deepEqual(h.calls[0]!.body?.paymentBasis, BASIS_7000);
  } finally {
    h.close();
  }
});

test("V3-PAY02 no portal: dividir em duas formas — valor, nota, a outra forma, o medidor e as duas partes no corpo", async () => {
  const h = await mount(v2(door("DUE", 7000, "CASH_ON_DELIVERY")));
  try {
    h.click(pay("mode:split"));
    h.type('input[data-action="pay-amount"][data-id="del-1042"]', "30");
    h.type('input[data-action="declare-tendered"][data-id="del-1042"]', "50");
    h.click(pay("method2:DEBIT_MACHINE"));
    assert.equal(
      text(h.card()?.querySelector(".crun-payment-commit")),
      "Ao concluir, você informa: R$ 30,00 dinheiro + R$ 40,00 débito.",
    );
    assert.match(text(h.card()), /R\$ 30,00 \+ R\$ 40,00 = R\$ 70,00 ✓/);
    h.click(DELIVER);
    await tick();
    assert.deepEqual(h.calls[0]!.body?.payment, {
      outcome: "RECEIVED",
      parts: [
        { method: "CASH", amountCents: 3000, tenderedCents: 5000 },
        { method: "DEBIT_MACHINE", amountCents: 4000 },
      ],
    });
  } finally {
    h.close();
  }
});

test("V3-PAY04 no portal: nao recebi — motivo, 'Concluir sem receber' em perigo, a dica, e o corpo NOT_RECEIVED", async () => {
  const h = await mount(v2(door("DUE", 7000, "CASH_ON_DELIVERY")));
  try {
    h.click(pay("mode:none"));
    h.click(pay("reason:CUSTOMER_REFUSED"));
    const button = h.root.querySelector(DELIVER);
    assert.equal(text(button), "Concluir entrega");
    assert.equal(
      text(h.card()?.querySelector(".crun-payment-commit")),
      "Ao concluir, você informa: não recebeu o pagamento.",
    );
    assert.match(button?.getAttribute("class") ?? "", /crun-btn--danger/);
    assert.match(
      text(h.card()),
      /A entrega fica registrada; a loja trata o pagamento/,
    );
    h.click(DELIVER);
    await tick();
    assert.deepEqual(h.calls[0]!.body?.payment, {
      outcome: "NOT_RECEIVED",
      reasonCode: "CUSTOMER_REFUSED",
    });
  } finally {
    h.close();
  }
});

test("V3-PAY05/D4 no portal: pago e 'Concluir entrega' sem pagamento no corpo; Pix online nao confirmado exige escolha", async () => {
  const paga = await mount(v2(door("PAID", null)));
  try {
    assert.equal(text(paga.root.querySelector(DELIVER)), "Concluir entrega");
    paga.click(DELIVER);
    await tick();
    assert.deepEqual(paga.calls[0]!.body, {
      runId: RUN,
      attempt: 1,
      paymentBasis: {
        dueCents: null,
        state: "PAID",
        declarationRevision: null,
      },
      intentId: paga.calls[0]!.key.split(".").at(-1),
    });
  } finally {
    paga.close();
  }
  const online = await mount(v2(door("ONLINE_PENDING", 7000)));
  try {
    const button = online.root.querySelector(DELIVER) as HTMLButtonElement;
    assert.equal(text(button), "Concluir entrega");
    assert.equal(
      text(online.card()?.querySelector(".crun-payment-commit")),
      "Escolha como o cliente pagou",
    );
    assert.equal(button.disabled, true);
    online.click(pay("mode:none"));
    online.click(pay("reason:CUSTOMER_CLAIMS_PAID_ONLINE"));
    online.click(DELIVER);
    await tick();
    assert.deepEqual(online.calls[0]!.body?.payment, {
      outcome: "NOT_RECEIVED",
      reasonCode: "CUSTOMER_CLAIMS_PAID_ONLINE",
    });
  } finally {
    online.close();
  }
});

test("V3-CMD04/V4: um submit confere codigo e conclui; resultado incerto reconcilia o mesmo envelope sem segunda verificacao", async () => {
  const pedindo = v2(door("PAID", null), { stop: { requiresCode: true } });
  const liberada = v2(door("PAID", null), { revision: 11 });
  let drop = true;
  const calls: Call[] = [];
  const h = await mount(pedindo, {
    reportDelivered: async (_token, _id, _declaration, deps) => {
      calls.push({
        key: deps?.idempotencyKey ?? "",
        body: deps?.body ? JSON.parse(deps.body) : null,
      });
      if (drop) {
        drop = false;
        throw new CourierRunError("network", 0);
      }
      return structuredClone(liberada);
    },
  });
  try {
    h.set(liberada);
    h.type('input[data-action="code"][data-id="del-1042"]', "482915");
    h.root
      .querySelector("form[data-code]")!
      .dispatchEvent(
        new h.window.Event("submit", { bubbles: true, cancelable: true }),
      );
    await tick();
    await tick();
    assert.deepEqual(h.codes, ["482915"]);
    assert.equal(calls.length, 1, "o primeiro submit ja enviou a conclusao");
    // A conclusao ficou sem resposta: o estado intermediario continua dito.
    assert.match(
      text(h.card()),
      /Código conferido · falta confirmar a entrega/,
    );
    assert.match(text(h.card()), /Sem confirmação do envio/);
    assert.equal(h.root.querySelector('input[data-action="code"]'), null);
    h.click('[data-action="reconcile"]');
    await tick();
    assert.equal(calls.length, 2);
    assert.equal(calls[1]!.key, calls[0]!.key, "o mesmo envelope");
    assert.deepEqual(calls[1]!.body, calls[0]!.body);
    assert.deepEqual(h.codes, ["482915"], "nenhuma tentativa de codigo a mais");
  } finally {
    h.close();
  }
});
