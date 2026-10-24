import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

import { mountCourierApp, type CourierAppDeps } from "./app.ts";
import { CourierRunError, parseRunView, type CourierRunView } from "./api.ts";
import fixture from "./fixtures/run.json" with { type: "json" };
import { renderApp } from "./render.ts";
import { initialState, reduce, type AppState } from "./state.ts";

/*
 * A PORTA NO PORTAL (Entregas V3, incremento 4; Portal v2): o pagamento e o
 * passo 2 da porta empurrada. "pay-ok" confere o rascunho e nao manda nada;
 * o "Entreguei" do passo 3 e o unico envio, com o pagamento e a base.
 */

const { JSDOM } = createRequire(
  new URL("../../../web/package.json", import.meta.url),
)("jsdom");
const SP = "America/Sao_Paulo";
const env = () => ({ nowPerf: 1000, timeZone: SP });
const STOP = "del-1042";
const ARRIVED = "2026-09-18T22:55:00.000Z";
const text = (node: Element | null | undefined) =>
  (node?.textContent ?? "").replace(/ /g, " ");

/** A view da fixture com a parada ativa (`del-1042`) pagando como `payment`. */
function viewWith(
  payment: Record<string, unknown>,
  stop: Record<string, unknown> = {},
): CourierRunView {
  const raw = structuredClone(fixture) as {
    run: { stops: Array<Record<string, unknown>> };
  };
  for (const entry of raw.run.stops)
    if (entry.deliveryId === STOP) Object.assign(entry, { payment }, stop);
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

/** O que diz "ja esta pago" em qualquer superficie do desenho v2. */
const PAID_CLAIM = /Já pago|Pago online/;

/** A parada `del-1042` nas tres superficies: a rota, o detalhe e a porta. */
function surfaces(view: CourierRunView) {
  const read = (patch: Partial<AppState>) =>
    new JSDOM(renderApp(ready(view, patch), env())).window.document;
  return {
    home: read({}).querySelector(`[data-stop="${STOP}"]`),
    detail: read({ screen: { type: "stop", id: STOP } }).querySelector(
      "section.crun-detail",
    ),
    door: read({ screen: { type: "door", id: STOP } }).querySelector(
      "section.crun-door",
    ),
  };
}

test("V3-PAY05 (v2): nenhuma superficie da parada diz que esta pago fora do estado PAID do servidor", () => {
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
    const shown = surfaces(viewWith(door(state, due, method)));
    for (const [name, node] of Object.entries(shown)) {
      assert.ok(node, `${state}/${method}: ${name} desenhada`);
      if (state === "PAID" && name === "door") continue;
      assert.equal(
        PAID_CLAIM.test(text(node)),
        state === "PAID",
        `${state}/${method} em ${name}: "pago" ${state === "PAID" ? "ausente" : "presente"}`,
      );
    }
  }
  // O Pix online nao confirmado diz o que e, com o valor a receber.
  const pendente = surfaces(viewWith(door("ONLINE_PENDING", 7000)));
  assert.equal(
    text(pendente.home?.querySelector(".crun-payline")),
    "Pagamento online não confirmado · R$ 70,00",
  );
  assert.equal(
    text(pendente.door?.querySelector(".crun-door__title")),
    "Receba R$ 70,00 na entrega",
  );
  // A cortesia e cortesia, nao "pago".
  const cortesia = surfaces(viewWith(door("COURTESY", null, "COURTESY")));
  assert.equal(text(cortesia.home?.querySelector(".crun-payline")), "Cortesia");
  assert.equal(
    text(cortesia.detail?.querySelector(".crun-payblock__label")),
    "Cortesia",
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
 * O PASSO DO PAGAMENTO v2 (Entregas V3 4.3, 3.7 incorporado), no DOM de
 * verdade (jsdom) e com a API dublada: o que a porta diz, o que o
 * "Entreguei" manda, e o que ele NAO manda.
 * ──────────────────────────────────────────────────────────────────────── */

const RUN = "5d7b3c2a-1f4e-4c8b-9a6d-2e1f0c9b8a71";
const DOOR = `[data-action="door"][data-id="${STOP}"]`;
const PAY_OK = `[data-action="pay-ok"][data-id="${STOP}"]`;
const DELIVER = `[data-action="deliver"][data-id="${STOP}"]`;
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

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
    // Ja na porta: o botao preso da rota e "Concluir entrega".
    if (stop.deliveryId === STOP)
      Object.assign(stop, { payment, arrivedAt: ARRIVED }, options.stop ?? {});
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
  const click = (selector: string) => {
    const target = root.querySelector(selector) as HTMLElement | null;
    assert.ok(target, `missing control: ${selector}`);
    target.click();
  };
  return {
    root,
    window,
    app,
    calls,
    codes,
    set(next: CourierRunView) {
      view = next;
    },
    /**
     * O dedo encosta (`pointerdown`) e so depois solta (`click`). Se o botao
     * saiu da tela no meio do gesto, o clique nao cai em controle nenhum.
     */
    press(selector: string) {
      const target = root.querySelector(selector) as HTMLElement | null;
      assert.ok(target, `missing control: ${selector}`);
      target.dispatchEvent(new window.Event("pointerdown", { bubbles: true }));
      return () =>
        (root.querySelector(selector) as HTMLElement | null)?.click();
    },
    click,
    type(selector: string, value: string) {
      const field = root.querySelector(selector) as HTMLInputElement | null;
      assert.ok(field, `missing field: ${selector}`);
      field.value = value;
      field.dispatchEvent(new window.Event("input", { bubbles: true }));
    },
    /** A rota → "Concluir entrega" → a porta empurrada. */
    openDoor() {
      click(DOOR);
      assert.equal(root.firstElementChild?.getAttribute("data-screen"), "door");
    },
    /** O passo da porta na tela (`code`, `pay`, `final`). */
    step(): string | null {
      const key =
        root.querySelector(".crun-door__step")?.getAttribute("data-key") ?? "";
      return key ? (key.split(":")[1] ?? null) : null;
    },
    door: () => root.querySelector(`section.crun-door[data-stop="${STOP}"]`),
    /** O botao preso embaixo da tela. */
    cta: () => root.querySelector<HTMLElement>(".crun-dock .crun-cta"),
    /** "Ao concluir, você informa: …" — o que o Entreguei vai declarar. */
    commit: () => text(root.querySelector(".crun-door .crun-commit")),
    /** O que ficou feito antes do Entreguei (passo 3). */
    done: () =>
      [...root.querySelectorAll(".crun-door__done li")].map((node) =>
        text(node),
      ),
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
  `[data-action="pay"][data-id="${STOP}"][data-method="${value}"]`;
const TENDERED = `input[data-action="declare-tendered"][data-id="${STOP}"]`;
const BASIS_7000 = { dueCents: 7000, state: "DUE", declarationRevision: null };

test("V3-PAY08 (porta v2): dinheiro com nota combinada — o passo diz o troco e o que vai ser declarado; o corpo leva a base e a intencao da chave", async () => {
  const h = await mount(
    v2({ ...door("DUE", 7000, "CASH_ON_DELIVERY"), changeForCents: 10000 }),
  );
  try {
    h.openDoor();
    assert.equal(h.step(), "pay");
    assert.equal(
      text(h.door()?.querySelector(".crun-door__title")),
      "Receba R$ 70,00 em dinheiro",
    );
    // A nota combinada aparece E identificada: e o que o cliente vai dar, nao
    // prova de nada.
    assert.equal(
      text(h.door()?.querySelector(".crun-door__sub")),
      "O cliente vai pagar com uma nota maior. Confira o troco antes de entregar.",
    );
    assert.deepEqual(
      [...h.root.querySelectorAll(".crun-lines__row")].map((row) => [
        text(row.querySelector("span")),
        text(row.querySelector("b")),
      ]),
      [
        ["Cliente paga com", "R$ 100,00"],
        ["Devolva de troco", "R$ 30,00"],
      ],
    );
    assert.equal(
      h.commit(),
      "Ao concluir, você informa: recebeu R$ 70,00 em dinheiro.",
    );
    assert.equal(text(h.cta()), "Recebi e dei o troco");
    h.click(PAY_OK);
    assert.equal(h.calls.length, 0, "confirmar o pagamento e local");
    assert.equal(h.step(), "final");
    assert.deepEqual(h.done(), ["✓ Dinheiro recebido · troco R$ 30,00"]);
    assert.equal(text(h.cta()), "Entreguei");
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

test("V3-PAY10 (porta v2): a base mudou entre encostar e soltar o Entreguei — nenhum POST, a porta volta ao pagamento com 'O valor mudou — confira' e o gesto seguinte leva a base nova", async () => {
  const h = await mount(v2(door("DUE", 7000, "CASH_ON_DELIVERY")));
  try {
    h.openDoor();
    h.click(PAY_OK);
    const release = h.press(DELIVER);
    // A leitura chega com o dedo na tela: agora faltam R$ 60,00. A
    // confirmacao era de R$ 70,00 — ela cai ja na leitura, e o "Entreguei"
    // sai de baixo do dedo.
    h.set(v2(door("DUE", 6000, "CASH_ON_DELIVERY"), { revision: 11 }));
    await h.app.refresh();
    assert.equal(h.step(), "pay", "a leitura ja devolve a porta ao pagamento");
    release();
    await tick();
    assert.equal(h.calls.length, 0, "nada saiu do aparelho");
    assert.equal(h.step(), "pay", "ele confere o valor novo antes");
    assert.equal(h.app.state().doorPaid, null);
    assert.match(text(h.door()), /O valor mudou — confira/);
    assert.equal(
      text(h.door()?.querySelector(".crun-door__title")),
      "Receba R$ 60,00 em dinheiro",
    );
    assert.equal(
      h.commit(),
      "Ao concluir, você informa: recebeu R$ 60,00 em dinheiro.",
    );
    // O gesto seguinte: intencao nova, com a base que ele esta vendo.
    h.click(PAY_OK);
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

for (const change of ["method", "change", "basis"] as const) {
  test(`porta v2: ${change} muda depois do Recebi com o mesmo total — exige nova conferencia antes de declarar`, async () => {
    const initial = door("DUE", 7000, "CASH_ON_DELIVERY");
    const updated = {
      ...initial,
      ...(change === "method" ? { method: "PIX_ON_DELIVERY" } : {}),
      ...(change === "change" ? { changeForCents: 10000 } : {}),
      ...(change === "basis"
        ? { basis: { ...BASIS_7000, declarationRevision: 2 } }
        : {}),
    };
    const h = await mount(v2(initial));
    try {
      h.openDoor();
      h.click(PAY_OK);
      assert.equal(h.step(), "final");
      h.set(v2(updated, { revision: 11 }));
      await h.app.refresh();
      assert.equal(
        h.step(),
        "pay",
        "o total igual nao conserva outro pagamento",
      );
      assert.equal(h.app.state().doorPaid, null);
      assert.equal(h.root.querySelector(DELIVER), null);
      assert.equal(h.calls.length, 0, "a leitura nunca declara dinheiro");
      assert.match(text(h.door()), /O valor mudou — confira/);

      h.click(PAY_OK);
      assert.equal(h.step(), "final");
      h.click(DELIVER);
      await tick();
      assert.equal(h.calls.length, 1);
      assert.deepEqual(h.calls[0]!.body?.paymentBasis, updated.basis);
      assert.deepEqual(h.calls[0]!.body?.payment, {
        outcome: "RECEIVED",
        parts: [
          {
            method: change === "method" ? "PIX_EXTERNAL" : "CASH",
            amountCents: 7000,
            ...(change === "change" ? { tenderedCents: 10000 } : {}),
          },
        ],
      });
    } finally {
      h.close();
    }
  });
}

test("porta v2: uma revisao nova da rota com o mesmo pagamento conserva a conferencia", async () => {
  const payment = door("DUE", 7000, "CASH_ON_DELIVERY");
  const h = await mount(v2(payment));
  try {
    h.openDoor();
    h.click(PAY_OK);
    const confirmed = h.app.state().doorPaid;
    h.set(v2(payment, { revision: 11 }));
    await h.app.refresh();
    assert.equal(h.step(), "final");
    assert.deepEqual(h.app.state().doorPaid, confirmed);
    assert.equal(h.calls.length, 0);
  } finally {
    h.close();
  }
});

test("porta v2: pagamento atualizado nao troca o envelope de uma entrega sem resposta", async () => {
  const calls: Call[] = [];
  const current = v2(door("DUE", 7000, "CASH_ON_DELIVERY"));
  const updated = v2(door("DUE", 7000, "PIX_ON_DELIVERY"), { revision: 11 });
  const h = await mount(current, {
    reportDelivered: async (_token, _id, _declaration, deps) => {
      calls.push({
        key: deps?.idempotencyKey ?? "",
        body: JSON.parse(deps!.body!),
      });
      if (calls.length === 1) throw new CourierRunError("network", 0);
      return structuredClone(updated);
    },
  });
  try {
    h.openDoor();
    h.click(PAY_OK);
    h.click(DELIVER);
    await tick();
    assert.equal(calls.length, 1);
    const pending = h.app.state().commands[0]!.envelope;
    h.set(updated);
    await h.app.refresh();
    assert.equal(h.step(), "pay");
    assert.equal(h.app.state().commands[0]!.envelope, pending);
    assert.equal(calls.length, 1, "a leitura nao cria nova intencao");
    h.click('[data-action="reconcile"]');
    await tick();
    assert.equal(calls.length, 2);
    assert.deepEqual(
      calls[1],
      calls[0],
      "mesma chave e mesmos bytes do dinheiro confirmado",
    );
    assert.deepEqual(calls[1]!.body?.payment, {
      outcome: "RECEIVED",
      parts: [{ method: "CASH", amountCents: 7000 }],
    });
  } finally {
    h.close();
  }
});

test("V3-PAY10 (409, porta v2): a base recusada pelo servidor e definitiva — a recusa fica na porta, o rascunho (Pix) fica, e o gesto seguinte e outra intencao com o mesmo Pix", async () => {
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
    h.openDoor();
    // "Pagou de outro jeito?": o cliente pagou no Pix, nao em dinheiro.
    h.click(pay("method:PIX_EXTERNAL"));
    assert.equal(
      h.commit(),
      "Ao concluir, você informa: recebeu R$ 70,00 em Pix.",
    );
    h.click(PAY_OK);
    h.click(DELIVER);
    await tick();
    await tick();
    assert.equal(calls.length, 1);
    assert.match(text(h.door()), /O valor mudou — confira/);
    assert.equal(h.app.state().screen?.type, "door", "a porta continua aberta");
    // O rascunho fica: o Pix continua escolhido.
    assert.equal(h.app.state().declarationDraft?.method, "PIX_EXTERNAL");
    // Hoje a recusa do servidor deixa a porta no Entreguei (o `doorPaid` fica);
    // se ela voltar ao passo do pagamento, o Pix tem de estar marcado la.
    if (h.step() === "pay") {
      assert.equal(
        h.root
          .querySelector(pay("method:PIX_EXTERNAL"))
          ?.getAttribute("aria-pressed"),
        "true",
      );
      h.click(PAY_OK);
    }
    h.click(DELIVER);
    await tick();
    assert.equal(calls.length, 2);
    assert.notEqual(calls[1]!.key, calls[0]!.key, "outra intencao");
    assert.notEqual(calls[1]!.body?.intentId, calls[0]!.body?.intentId);
    assert.deepEqual(calls[1]!.body?.payment, {
      outcome: "RECEIVED",
      parts: [{ method: "PIX_EXTERNAL", amountCents: 7000 }],
    });
  } finally {
    h.close();
  }
});

test("V3-PAY01 (porta v2): so as formas aceitas aparecem, cartao oferece so as bandeiras aceitas, e cada escolha reescreve o que sera declarado", async () => {
  const h = await mount(
    v2({
      ...door("DUE", 7000, "CARD_ON_DELIVERY"),
      allowedMethods: ["CASH", "DEBIT_MACHINE", "PIX_EXTERNAL"],
    }),
  );
  try {
    h.openDoor();
    assert.equal(h.step(), "pay");
    assert.equal(
      text(h.door()?.querySelector(".crun-door__title")),
      "Cobre R$ 70,00 no cartão",
    );
    // Sem a bandeira, o passo nao fecha: nenhum Entreguei ainda, e o botao
    // cinza diz o que falta.
    assert.equal(h.root.querySelector(DELIVER), null);
    assert.equal(h.cta()?.getAttribute("aria-disabled"), "true");
    assert.equal(
      h.cta()?.getAttribute("data-hint"),
      "Escolha crédito ou débito",
    );
    h.click(PAY_OK);
    assert.equal(h.app.state().doorPaid, null);
    assert.equal(h.app.state().toast?.title, "Falta um passo");
    // Credito nao e aceito: nao aparece em lugar nenhum.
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
    h.click(pay("method:DEBIT_MACHINE"));
    assert.equal(
      h.commit(),
      "Ao concluir, você informa: recebeu R$ 70,00 em débito.",
    );
    assert.equal(h.cta()?.hasAttribute("aria-disabled"), false);
    h.click(pay("method:PIX_EXTERNAL"));
    assert.equal(
      h.commit(),
      "Ao concluir, você informa: recebeu R$ 70,00 em Pix.",
    );
    h.click(PAY_OK);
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

/*
 * A FORMA TROCADA NA PORTA ("Pagou de outro jeito?" → outra forma so): o
 * corpo declara a forma escolhida, e a tela que ele ve antes de tocar nao
 * pode dizer outra — nem o botao do passo, nem o "o que ficou feito" do
 * Entreguei.
 */
test("porta v2: a forma trocada em 'Pagou de outro jeito?' e a que o passo final diz ter recebido", async () => {
  for (const [method, chosen, said, contradicts] of [
    ["CASH_ON_DELIVERY", "PIX_EXTERNAL", /Pix/i, /[Dd]inheiro|troco/],
    ["CARD_ON_DELIVERY", "CASH", /[Dd]inheiro/, /Cartão aprovado/],
    ["CARD_ON_DELIVERY", "PIX_EXTERNAL", /Pix/i, /Cartão aprovado/],
  ] as const) {
    const h = await mount(v2(door("DUE", 7000, method)));
    try {
      h.openDoor();
      h.click(pay(`method:${chosen}`));
      const label = text(h.cta());
      h.click(PAY_OK);
      assert.equal(h.step(), "final");
      // O que ficou feito nao contradiz o que o corpo declara.
      const done = h.done().join(" | ");
      assert.match(done, said, `${method} → ${chosen}: "${done}"`);
      assert.doesNotMatch(
        done,
        contradicts,
        `${method} → ${chosen}: "${done}"`,
      );
      if (chosen !== "CASH")
        assert.doesNotMatch(label, /[Dd]inheiro|troco/, `botao: "${label}"`);
      h.click(DELIVER);
      await tick();
      assert.equal(
        (h.calls[0]!.body?.payment as { parts: Array<{ method: string }> })
          .parts[0]!.method,
        chosen,
      );
    } finally {
      h.close();
    }
  }
});

test("V3-PAY02 (porta v2): dividir em duas formas — valor, a outra forma, o medidor e as duas partes no corpo", async () => {
  const h = await mount(v2(door("DUE", 7000, "CASH_ON_DELIVERY")));
  try {
    h.openDoor();
    h.click(pay("mode:split"));
    h.type(`input[data-action="pay-amount"][data-id="${STOP}"]`, "30");
    h.click(pay("method2:DEBIT_MACHINE"));
    assert.equal(
      h.commit(),
      "Ao concluir, você informa: R$ 30,00 dinheiro + R$ 40,00 débito.",
    );
    assert.match(text(h.door()), /R\$ 30,00 \+ R\$ 40,00 = R\$ 70,00 ✓/);
    h.click(PAY_OK);
    assert.equal(h.step(), "final");
    assert.deepEqual(h.done(), [
      "✓ Pagamento · R$ 30,00 dinheiro + R$ 40,00 débito",
    ]);
    h.click(DELIVER);
    await tick();
    assert.deepEqual(h.calls[0]!.body?.payment, {
      outcome: "RECEIVED",
      parts: [
        { method: "CASH", amountCents: 3000 },
        { method: "DEBIT_MACHINE", amountCents: 4000 },
      ],
    });
  } finally {
    h.close();
  }
});

/*
 * A NOTA DO DINHEIRO SO EXISTE NA FORMA UNICA (o campo some ao dividir). O
 * que ele digitou antes de abrir "Dividir em duas formas" nao pode viajar
 * escondido no corpo ("50": a nota de R$ 50,00 iria sem estar na tela) nem
 * travar o passo com uma recusa sobre um campo que ele nao ve ("20": menor
 * que a parte em dinheiro).
 */
test("porta v2: a nota digitada antes de dividir nao viaja escondida no corpo nem trava o passo", async () => {
  for (const note of ["50", "20"]) {
    const h = await mount(v2(door("DUE", 7000, "CASH_ON_DELIVERY")));
    try {
      h.openDoor();
      h.type(TENDERED, note);
      h.click(pay("mode:split"));
      h.type(`input[data-action="pay-amount"][data-id="${STOP}"]`, "30");
      h.click(pay("method2:DEBIT_MACHINE"));
      // Ou a nota esta na tela (e ele a ve e corrige), ou ela nao conta.
      if (h.root.querySelector(TENDERED) !== null) continue;
      assert.equal(
        h.cta()?.hasAttribute("aria-disabled"),
        false,
        `nota ${note}: ${h.cta()?.getAttribute("data-hint")}`,
      );
      h.click(PAY_OK);
      assert.equal(h.step(), "final");
      h.click(DELIVER);
      await tick();
      assert.deepEqual(
        h.calls[0]!.body?.payment,
        {
          outcome: "RECEIVED",
          parts: [
            { method: "CASH", amountCents: 3000 },
            { method: "DEBIT_MACHINE", amountCents: 4000 },
          ],
        },
        `nota ${note}`,
      );
    } finally {
      h.close();
    }
  }
});

test("V3-PAY04 (porta v2): nao recebi — motivo, a dica, o que fica dito no passo final, e o corpo NOT_RECEIVED", async () => {
  const h = await mount(v2(door("DUE", 7000, "CASH_ON_DELIVERY")));
  try {
    h.openDoor();
    h.click(pay("mode:none"));
    h.click(pay("reason:CUSTOMER_REFUSED"));
    assert.equal(
      h.commit(),
      "Ao concluir, você informa: não recebeu o pagamento.",
    );
    assert.match(
      text(h.door()),
      /A entrega fica registrada; a loja trata o pagamento/,
    );
    // Nao e um recebimento: o botao diz o que ele confirma, no tom de aviso.
    assert.equal(text(h.cta()), "Confirmar que não recebi");
    assert.equal(h.cta()?.getAttribute("data-tone"), "warn");
    h.click(PAY_OK);
    assert.equal(h.step(), "final");
    assert.deepEqual(h.done(), ["✓ Pagamento · não recebeu o pagamento"]);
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

test("V3-PAY05/D4 (porta v2): pago e uma porta de um passo sem pagamento no corpo; Pix online nao confirmado exige escolha", async () => {
  const paga = await mount(v2(door("PAID", null)));
  try {
    paga.openDoor();
    assert.equal(paga.step(), "final");
    assert.equal(
      text(paga.root.querySelector(".crun-door__step .crun-eyebrow")),
      "Passo 1 de 1",
    );
    assert.equal(text(paga.cta()), "Entreguei");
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
    online.openDoor();
    assert.equal(online.step(), "pay");
    assert.equal(online.cta()?.getAttribute("aria-disabled"), "true");
    assert.equal(
      online.cta()?.getAttribute("data-hint"),
      "Escolha como o cliente pagou",
    );
    assert.equal(online.commit(), "", "nada a declarar antes da escolha");
    online.click(PAY_OK);
    assert.equal(online.step(), "pay");
    assert.equal(online.root.querySelector(DELIVER), null);
    online.click(pay("mode:none"));
    online.click(pay("reason:CUSTOMER_CLAIMS_PAID_ONLINE"));
    online.click(PAY_OK);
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

test("porta v2: o 'pay-ok' recusa a nota ilegivel ou menor que a conta — nada sai e a recusa fica no passo", async () => {
  for (const [note, refusal] of [
    ["abc", "Confira a nota recebida: só números, em reais."],
    ["50", "A nota é menor que o valor recebido."],
  ] as const) {
    const h = await mount(v2(door("DUE", 7000, "CASH_ON_DELIVERY")));
    try {
      h.openDoor();
      h.type(TENDERED, note);
      h.click(PAY_OK);
      assert.equal(h.step(), "pay", `nota ${note}`);
      assert.equal(h.app.state().doorPaid, null);
      assert.equal(
        text(h.door()?.querySelector(".crun-declare__err")),
        refusal,
      );
      assert.equal(h.app.state().toast?.sub, refusal);
      assert.equal(h.root.querySelector(DELIVER), null);
      assert.equal(h.calls.length, 0);
    } finally {
      h.close();
    }
  }
});

/*
 * A NOTA CORRIGIDA AVANCA NO PRIMEIRO TOQUE. O campo da nota so atualiza o
 * rascunho (sem redesenhar); o botao do passo, desenhado cinza com a recusa
 * anterior, nao pode recusar o toque seguinte com a frase velha.
 */
test("porta v2: corrigida a nota recusada, o primeiro toque no 'pay-ok' avanca", async () => {
  const h = await mount(v2(door("DUE", 7000, "CASH_ON_DELIVERY")));
  try {
    h.openDoor();
    h.type(TENDERED, "abc");
    h.click(PAY_OK);
    assert.equal(h.step(), "pay");
    h.type(TENDERED, "100");
    h.click(PAY_OK);
    assert.equal(
      h.step(),
      "final",
      `recusado com: ${h.app.state().toast?.title} / ${h.app.state().toast?.sub}`,
    );
    assert.equal(h.calls.length, 0);
    h.click(DELIVER);
    await tick();
    assert.deepEqual(h.calls[0]!.body?.payment, {
      outcome: "RECEIVED",
      parts: [{ method: "CASH", amountCents: 7000, tenderedCents: 10000 }],
    });
  } finally {
    h.close();
  }
});

test("porta v2 na API anterior: o seletor antigo ('declare') e o 'pay-ok' com declarationRequest — a nota ilegivel nao passa e o corpo e o de antes", async () => {
  const cartao = await mount(
    viewWith(
      {
        method: "CARD_ON_DELIVERY",
        changeForCents: null,
        totalCents: 7000,
        declared: null,
        needsDeclaration: true,
      },
      { arrivedAt: ARRIVED },
    ),
  );
  try {
    cartao.openDoor();
    assert.equal(cartao.step(), "pay");
    assert.deepEqual(
      [...cartao.root.querySelectorAll('[data-action="declare"]')].map((node) =>
        node.getAttribute("data-method"),
      ),
      ["CREDIT_MACHINE", "DEBIT_MACHINE"],
    );
    assert.equal(cartao.root.querySelector('[data-action="pay"]'), null);
    cartao.click(`[data-action="declare"][data-method="DEBIT_MACHINE"]`);
    cartao.click(PAY_OK);
    cartao.click(DELIVER);
    await tick();
    assert.deepEqual(cartao.calls[0]!.body, { paymentMethod: "DEBIT_MACHINE" });
    assert.doesNotMatch(cartao.calls[0]!.key, /^courier\.v2\./);
  } finally {
    cartao.close();
  }
  const dinheiro = await mount(
    viewWith(
      {
        method: "CASH_ON_DELIVERY",
        changeForCents: null,
        totalCents: 7000,
        declared: null,
        needsDeclaration: true,
      },
      { arrivedAt: ARRIVED },
    ),
  );
  try {
    dinheiro.openDoor();
    dinheiro.type(TENDERED, "abc");
    dinheiro.click(PAY_OK);
    assert.equal(dinheiro.step(), "pay");
    assert.equal(
      text(dinheiro.door()?.querySelector(".crun-declare__err")),
      "Confira a nota recebida: só números, em reais.",
    );
    dinheiro.type(TENDERED, "100");
    dinheiro.click(PAY_OK);
    assert.equal(dinheiro.step(), "final");
    dinheiro.click(DELIVER);
    await tick();
    assert.deepEqual(dinheiro.calls[0]!.body, {
      paymentMethod: "CASH",
      tenderedCents: 10000,
    });
  } finally {
    dinheiro.close();
  }
});

test("V3-CMD04/V4 (porta v2): o codigo sai sozinho e nao conclui; a entrega incerta reconcilia o mesmo envelope sem segunda verificacao", async () => {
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
    h.openDoor();
    assert.equal(h.step(), "code");
    h.type('input[data-action="code"][data-id="del-1042"]', "482915");
    h.root
      .querySelector("form[data-code]")!
      .dispatchEvent(
        new h.window.Event("submit", { bubbles: true, cancelable: true }),
      );
    await tick();
    await tick();
    assert.deepEqual(h.codes, ["482915"]);
    assert.equal(calls.length, 0, "o codigo nao conclui a entrega");
    // Pago: do codigo direto para a entrega, com o codigo dito como feito.
    assert.equal(h.step(), "final");
    assert.equal(
      text(h.root.querySelector(".crun-door__step .crun-eyebrow")),
      "Passo 2 de 2",
    );
    assert.deepEqual(h.done(), ["✓ Código conferido"]);
    assert.equal(h.root.querySelector('input[data-action="code"]'), null);
    h.click(DELIVER);
    await tick();
    assert.equal(calls.length, 1);
    // A conclusao ficou sem resposta: o estado intermediario continua dito.
    assert.match(
      text(h.door()),
      /Envio sem confirmação: não sabemos se a loja recebeu/,
    );
    assert.deepEqual(h.done(), ["✓ Código conferido"]);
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
