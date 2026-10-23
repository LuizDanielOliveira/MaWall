import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

import {
  mountCourierApp,
  REFRESH_INTERVAL_MS,
  type CourierAppDeps,
} from "./app.ts";
import { CourierRunError, parseRunView, sendPosition as sendPositionClient, type CourierRunView } from "./api.ts";
import {
  TRACKING_CONSENT_VERSION,
  type CourierJourney,
  type CourierTracking,
} from "./journey-types.ts";
import type { GeolocationLike } from "./position.ts";
import { CONSENT_KEY } from "./storage.ts";
import fixture from "./fixtures/run.json" with { type: "json" };

const { JSDOM } = createRequire(
  new URL("../../../web/package.json", import.meta.url),
)("jsdom");
const TOKEN = "private-portal-credential-20260922";
const TRACKING_OFF: CourierTracking = {
  enabled: false,
  consentVersion: TRACKING_CONSENT_VERSION,
  acceptedAt: null,
  retentionDays: 30,
};
const TRACKING_ON: CourierTracking = {
  ...TRACKING_OFF,
  enabled: true,
  acceptedAt: "2026-09-22T12:00:00.000Z",
};
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function makeView(raw: unknown = fixture): CourierRunView {
  const original = parseRunView(raw);
  return {
    ...original,
    tracking: TRACKING_OFF,
    branch: {
      ...original.branch,
      address: "Rua da Loja, 10",
      lat: -23.5,
      lng: -47.45,
    },
    history: original.history.map((entry, index) => ({
      ...entry,
      deliveryId: `history-${index}`,
    })),
  };
}

/*
 * O PORTAL v2 (Claude Design, 30/09/2026): o botao preso da parada da vez so
 * vira "Concluir entrega" depois do "Cheguei" aceito, e e ele que abre a
 * PORTA — codigo, pagamento e entrega, um passo por vez. `noLocal` e a parada
 * com a chegada ja registrada pelo servidor.
 */
function noLocal(view: CourierRunView, id = "del-1042"): CourierRunView {
  return {
    ...view,
    run: {
      ...view.run,
      stops: view.run.stops.map((stop) =>
        stop.deliveryId === id
          ? { ...stop, arrivedAt: view.serverNow, canArrive: false }
          : stop,
      ),
    },
  };
}

function journey(id = "del-1042"): CourierJourney {
  const outbound = {
    segments: [
      [
        [-47.45, -23.5],
        [-47.451, -23.501],
      ],
    ] as [number, number][][],
    meters: 150,
    samples: 2,
    gaps: 0,
    limited: false,
    firstAt: "2026-09-22T12:00:00.000Z",
    lastAt: "2026-09-22T12:00:30.000Z",
  };
  return {
    deliveryId: id,
    code: "DEL-1042",
    neighborhood: "Centro",
    origin: { lat: -23.5, lng: -47.45 },
    destination: { lat: -23.51, lng: -47.46 },
    planned: {
      outbound: [
        [-47.45, -23.5],
        [-47.46, -23.51],
      ],
      returning: [
        [-47.46, -23.51],
        [-47.45, -23.5],
      ],
      outboundMeters: 1800,
      returnMeters: 2100,
      source: "mapbox",
    },
    observed: {
      outbound,
      returning: {
        segments: [],
        meters: 0,
        samples: 0,
        gaps: 0,
        limited: false,
        firstAt: null,
        lastAt: null,
      },
      totalMeters: 150,
      expiresAt: "2026-10-22T12:00:00.000Z",
      completeness: "partial",
      affectsPay: false,
    },
    timeline: {
      dispatchedAt: "2026-09-22T12:00:00.000Z",
      arrivedAt: null,
      deliveredAt: null,
      reportedReturnAt: null,
      returnedAt: null,
    },
  };
}

type HarnessOptions = {
  view?: CourierRunView;
  api?: Partial<NonNullable<CourierAppDeps["api"]>>;
  geolocation?: GeolocationLike | null;
  hash?: string;
  savedPositionConsent?: boolean;
    hidden?: boolean;
    online?: boolean;
  /** O link aberto (padrao: TOKEN). D02 abre o link REEMITIDO no mesmo aparelho. */
  token?: string;
  /** O armazenamento do aparelho, compartilhado entre duas aberturas (D02). */
  stored?: Map<string, string>;
  /** A espera entre reenvios da conferencia (V3 3.3). */
  wait?: (ms: number) => Promise<void>;
  /** Relogios e sorteio do canal de mudancas (V3 3.6). */
  syncTimers?: CourierAppDeps["syncTimers"];
  /** O relogio da pagina (`performance.now()`); padrao: 1000 fixo. */
  now?: () => number;
};

async function mount(options: HarnessOptions = {}) {
  const token = options.token ?? TOKEN;
  const dom = new JSDOM("<!doctype html><main id='root'></main>", {
    url: `https://portal.example/pedir/e/${token}${options.hash ?? ""}`,
    pretendToBeVisual: true,
  });
  const { window } = dom;
  if (options.hidden !== undefined) Object.defineProperty(window.document, "visibilityState", {
    configurable: true, value: options.hidden ? "hidden" : "visible",
  });
  if (options.online !== undefined) Object.defineProperty(window.navigator, "onLine", {
    configurable: true, value: options.online,
  });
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
  const timers = new Map<number, { handler: () => void; ms: number }>();
  let timerId = 0;
  install("setInterval", (handler: () => void, ms: number) => {
    const id = ++timerId;
    timers.set(id, { handler, ms });
    return id;
  });
  install("clearInterval", (id: number) => timers.delete(id));
  const scrolls: number[] = [];
  window.scrollTo = (value: ScrollToOptions) => scrolls.push(value.top ?? 0);
  Object.defineProperty(window, "scrollY", { configurable: true, value: 325 });
  const view = options.view ?? makeView();
  const stored =
    options.stored ??
    new Map<string, string>(
      options.savedPositionConsent ? [[CONSENT_KEY, "on"]] : [],
    );
  const api: NonNullable<CourierAppDeps["api"]> = {
    fetchRun: async () => structuredClone(view),
    reportArrived: async () => structuredClone(view),
    reportDelivered: async () => structuredClone(view),
    reportReturn: async () => structuredClone(view),
    verifyDeliveryCode: async () => structuredClone(view),
    sendPosition: async () => null,
    fetchJourney: async (_token, id) => journey(id),
    setTracking: async (_token, enabled) =>
      enabled ? TRACKING_ON : TRACKING_OFF,
    ...options.api,
  };
  const app = mountCourierApp(root, token, {
    api,
    store: {
      getItem: (key) => stored.get(key) ?? null,
      setItem: (key, value) => {
        stored.set(key, value);
      },
      removeItem: (key) => {
        stored.delete(key);
      },
    },
    geolocation: options.geolocation ?? null,
    now: options.now ?? (() => 1000),
    ...(options.wait ? { wait: options.wait } : {}),
    ...(options.syncTimers ? { syncTimers: options.syncTimers } : {}),
    timeZone: "America/Sao_Paulo",
    mapToken: "pk.test-public-mapbox-token",
  });
  await tick();
  const click = (selector: string) => {
    const target = root.querySelector(selector) as HTMLElement | null;
    assert.ok(target, `missing control: ${selector}`);
    target.click();
  };
  /** Abre a porta da parada pelo botao preso "Concluir entrega". */
  const door = (id = "del-1042") =>
    click(`[data-action="door"][data-id="${id}"]`);
  /**
   * A porta ate o "Entreguei": abre e, quando ha o que receber, confirma o
   * passo do pagamento (local — nada sai do aparelho nesse toque).
   */
  const toDeliver = (id = "del-1042") => {
    door(id);
    if (root.querySelector(`[data-action="pay-ok"][data-id="${id}"]`))
      click(`[data-action="pay-ok"][data-id="${id}"]`);
    assert.ok(
      root.querySelector(`[data-action="deliver"][data-id="${id}"]`),
      "a porta chegou ao passo da entrega",
    );
  };
  /** A viagem de uma entrega: o detalhe dela (tela empurrada) e, dele, o trajeto. */
  const trip = (id = "del-1042") => {
    click(`[data-action="open-stop"][data-id="${id}"]`);
    click(`[data-action="journey"][data-id="${id}"]`);
  };
  return {
    root,
    window,
    view,
    app,
    stored,
    scrolls,
    click,
    door,
    toDeliver,
    trip,
    tab(name: string) {
      window.location.hash = name;
      window.dispatchEvent(new window.HashChangeEvent("hashchange"));
    },
    interval(ms: number) {
      for (const timer of [...timers.values()])
        if (timer.ms === ms) timer.handler();
    },
    intervalCount(ms: number) {
      return [...timers.values()].filter((timer) => timer.ms === ms).length;
    },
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

test("accepted delivery advances focus to the next stop and then to the return card", async () => {
  let view = noLocal(makeView());
  const pending = deferred<CourierRunView>();
  const h = await mount({
    view,
    api: { reportDelivered: async () => pending.promise },
  });
  try {
    const action = '[data-action="deliver"][data-id="del-1042"]';
    h.toDeliver();
    const button = h.root.querySelector(action) as HTMLElement;
    button.focus();
    h.click(action);
    await tick();
    assert.ok(h.root.querySelector(`${action}[aria-busy="true"]`));
    // Sem resposta, nada adianta: a porta continua a da 1042.
    assert.equal(
      h.root.querySelector(".crun-door")?.getAttribute("data-stop"),
      "del-1042",
    );
    view = {
      ...view,
      run: {
        ...view.run,
        stops: view.run.stops.map((stop) =>
          stop.deliveryId === "del-1042"
            ? {
                ...stop,
                courierReportedDeliveredAt: view.serverNow,
                canDeliver: false,
              }
            : stop.deliveryId === "del-1045"
              ? { ...stop, canArrive: true, canDeliver: true }
              : stop,
        ),
      },
    };
    pending.resolve(view);
    await tick();
    // Aceita: a porta fecha de volta para a rota, a festa sobe e o foco vai
    // para o proximo destino.
    assert.equal(h.app.state().screen, null);
    assert.equal(h.app.state().celebrate?.title, "Entrega concluída");
    assert.equal(
      h.window.document.activeElement?.getAttribute("data-stop"),
      "del-1045",
    );
  } finally {
    h.close();
  }

  const finalView = noLocal(
    {
      ...view,
      run: {
        ...view.run,
        stops: view.run.stops.map((stop) => ({ ...stop, requiresCode: false })),
      },
    },
    "del-1045",
  );
  const last = await mount({
    view: finalView,
    api: {
      reportDelivered: async () => ({
        ...finalView,
        run: {
          ...finalView.run,
          canReturn: true,
          stops: finalView.run.stops.map((stop) => ({
            ...stop,
            courierReportedDeliveredAt: view.serverNow,
            canDeliver: false,
          })),
        },
      }),
    },
  });
  try {
    last.toDeliver("del-1045");
    last.click('[data-action="deliver"][data-id="del-1045"]');
    await tick();
    assert.equal(last.window.document.activeElement?.className, "crun-ret");
    // O "Voltei para a loja" e o botao preso; o cartao da volta leva o
    // caminho ate a loja uma vez so.
    assert.ok(last.root.querySelector('.crun-dock [data-action="return"]'));
    assert.equal(
      last.root.querySelectorAll('.crun-ret [data-id="branch"]').length,
      1,
    );
  } finally {
    last.close();
  }
});

/*
 * O SELETOR "COMO O CLIENTE PAGOU" (26/09/2026), costurado: o toque escolhe, o
 * "Entreguei" leva o corpo, a falha preserva a escolha para a retentativa, e a
 * resposta aponta a proxima parada. No portal v2 o seletor mora no passo do
 * pagamento da porta, e o "Entreguei" e o passo seguinte: o corpo que sai e o
 * da escolha feita no passo anterior.
 */
function withPayment(
  view: CourierRunView,
  id: string,
  payment: Partial<
    NonNullable<CourierRunView["run"]["stops"][number]["payment"]>
  > & {
    method: string;
  },
): CourierRunView {
  return {
    ...view,
    run: {
      ...view.run,
      stops: view.run.stops.map((stop) =>
        stop.deliveryId === id
          ? {
              ...stop,
              payment: {
                changeForCents: null,
                totalCents: 8490,
                declared: null,
                needsDeclaration: true,
                ...payment,
              },
            }
          : stop,
      ),
    },
  };
}

test("a payment choice rides on Entreguei, survives a failed tap and is re-sent unchanged on retry", async () => {
  const view = withPayment(noLocal(makeView()), "del-1042", {
    method: "UNKNOWN",
  });
  const sent: unknown[] = [];
  const keys: unknown[] = [];
  let offline = true;
  const h = await mount({
    view,
    api: {
      reportDelivered: async (_token, _id, declaration, deps) => {
        sent.push(declaration);
        keys.push(deps?.idempotencyKey);
        if (offline) throw new CourierRunError("network", 0);
        return structuredClone(view);
      },
    },
  });
  try {
    const debit = '[data-action="declare"][data-method="DEBIT_MACHINE"]';
    h.door();
    (h.root.querySelector(debit) as HTMLElement).focus();
    h.click(debit);
    assert.equal(
      h.root.querySelector(debit)?.getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(
      h.window.document.activeElement?.getAttribute("data-method"),
      "DEBIT_MACHINE",
      "the tapped choice keeps focus through the rerender",
    );
    h.click('[data-action="pay-ok"][data-id="del-1042"]');
    assert.deepEqual(sent, [], "confirming the payment step sends nothing");
    h.click('[data-action="deliver"][data-id="del-1042"]');
    await tick();
    assert.deepEqual(sent, [{ paymentMethod: "DEBIT_MACHINE" }]);
    // Offline: the choice stays in the draft, the door stays on this stop,
    // and the retry sends the SAME declaration (same key inside api.ts).
    // Entregas V3 3.3: the drop is UNCERTAIN, not "not registered" — the door
    // says so and offers "Conferir envio", which is now the retry gesture;
    // the warning toast drops from the top.
    assert.equal(
      h.root.querySelector(".crun-door .crun-unsettled span")?.textContent,
      "Sem confirmação do envio. Ainda não sabemos se o restaurante recebeu.",
    );
    assert.equal(h.app.state().toast?.kind, "warn");
    assert.equal(h.app.state().toast?.title, "Sem confirmação do envio");
    assert.deepEqual(h.app.state().declarationDraft, {
      stopId: "del-1042",
      method: "DEBIT_MACHINE",
      tendered: null,
    });
    assert.equal(
      h.root.querySelector(".crun-door")?.getAttribute("data-stop"),
      "del-1042",
    );
    offline = false;
    h.click('[data-action="reconcile"]');
    await tick();
    assert.deepEqual(sent, [
      { paymentMethod: "DEBIT_MACHINE" },
      { paymentMethod: "DEBIT_MACHINE" },
    ]);
    assert.equal(keys.length, 2);
    assert.equal(keys[1], keys[0], "the retry is the SAME intention: same key");
  } finally {
    h.close();
  }
});

/*
 * D02 DO ROTEIRO (27/09/2026): LINK REVOGADO E COMANDO OFFLINE ANTIGO.
 *
 * O "Entreguei" que falhou sem rede fica pendente na tela (a escolha da forma
 * sobrevive para a retentativa, com a MESMA chave). Se, antes da retentativa,
 * a loja revogou o link ou gerou outro, o servidor responde o 404 uniforme:
 * o portal descarta o rascunho, diz com todas as letras que o link nao vale
 * mais, e NAO leva o comando para lugar nenhum — nem para o link novo aberto
 * depois no mesmo aparelho, que comeca do servidor, sem nada da pagina velha.
 */
test("D02 (roteiro): 'Entreguei' pendente de offline enviado depois que o link foi revogado recebe 404 — o rascunho e descartado com mensagem clara e nada e reenviado ao link novo", async () => {
  const view = withPayment(noLocal(makeView()), "del-1042", {
    method: "UNKNOWN",
  });
  const NEW_TOKEN = "private-portal-credential-20260927-reissued";
  const deliveredCalls: Array<{
    token: string;
    id: string;
    declaration: unknown;
  }> = [];
  const runReads: string[] = [];
  const server = { offline: true, revoked: new Set<string>() };
  const api = {
    fetchRun: async (token: string) => {
      runReads.push(token);
      if (server.revoked.has(token)) throw new CourierRunError("gone", 404);
      return structuredClone(view);
    },
    reportDelivered: async (
      token: string,
      id: string,
      declaration: unknown,
    ) => {
      deliveredCalls.push({ token, id, declaration });
      if (server.offline) throw new CourierRunError("network", 0);
      if (server.revoked.has(token)) throw new CourierRunError("gone", 404);
      return structuredClone(view);
    },
  } as Partial<NonNullable<CourierAppDeps["api"]>>;
  const stored = new Map<string, string>();
  const h = await mount({ view, api, stored });
  const deliver = '[data-action="deliver"][data-id="del-1042"]';
  const debit = '[data-action="declare"][data-method="DEBIT_MACHINE"]';
  try {
    // A porta: a forma no passo do pagamento, depois o "Entreguei".
    h.door();
    h.click(debit);
    assert.equal(
      h.root.querySelector(debit)?.getAttribute("aria-pressed"),
      "true",
    );
    h.click('[data-action="pay-ok"][data-id="del-1042"]');
    h.click(deliver);
    await tick();
    // Offline: o comando ficou pendente na tela, com a escolha guardada.
    assert.equal(deliveredCalls.length, 1);
    assert.equal(
      h.root.querySelector(".crun-door .crun-unsettled span")?.textContent,
      "Sem confirmação do envio. Ainda não sabemos se o restaurante recebeu.",
    );
    assert.deepEqual(h.app.state().declarationDraft, {
      stopId: "del-1042",
      method: "DEBIT_MACHINE",
      tendered: null,
    });

    // A loja revogou este link (ou gerou outro) enquanto ele estava sem rede.
    // Desde Entregas V3 3.3 a retentativa do envio incerto e o "Conferir
    // envio" (o MESMO envelope); o "Entreguei" fica travado ate o desfecho.
    server.offline = false;
    server.revoked.add(TOKEN);
    assert.ok(h.root.querySelector(`${deliver}[disabled]`));
    h.click('[data-action="reconcile"]');
    await tick();
    assert.equal(deliveredCalls.length, 2);
    assert.deepEqual(
      deliveredCalls.map((call) => call.token),
      [TOKEN, TOKEN],
      "o comando so foi ao link em que nasceu",
    );
    // 404: o rascunho sai, a rota sai, e a frase diz o que fazer.
    const state = h.app.state();
    assert.equal(state.phase, "gone");
    assert.equal(state.declarationDraft, null, "o rascunho foi descartado");
    assert.equal(state.codeDraft, null);
    assert.equal(state.view, null, "nada da rota fica na tela");
    const screen = h.root.textContent ?? "";
    assert.match(screen, /Este link não vale mais/);
    assert.match(screen, /Ele venceu ou o restaurante gerou outro/);
    assert.equal(
      h.root.querySelector(deliver),
      null,
      "nao ha mais 'Entreguei' para tocar",
    );
    assert.equal(h.root.querySelector(debit), null);
    // Nada reenvia sozinho: nem a recarga, nem os 60 s, nem voltar a aba.
    await h.app.refresh();
    h.interval(REFRESH_INTERVAL_MS);
    h.window.document.dispatchEvent(new h.window.Event("visibilitychange"));
    await tick();
    assert.equal(deliveredCalls.length, 2, "nenhuma retentativa depois do 404");
    // O aparelho nao guardou o comando: so a filial (para a tela de vencido).
    assert.deepEqual([...stored.keys()], ["courier:branch:v1"]);
    assert.doesNotMatch(
      [...stored.values()].join(" "),
      /DEBIT_MACHINE|del-1042|delivered/,
    );
  } finally {
    h.close();
  }

  // O link NOVO aberto no mesmo aparelho: comeca do servidor, e o comando da
  // pagina velha nao vai junto.
  const reads = runReads.length;
  const fresh = await mount({ view, api, stored, token: NEW_TOKEN });
  try {
    assert.equal(runReads.length, reads + 1);
    assert.equal(runReads.at(-1), NEW_TOKEN);
    assert.equal(
      deliveredCalls.length,
      2,
      "o link novo nao recebeu o 'Entreguei' antigo",
    );
    assert.equal(fresh.app.state().declarationDraft, null);
    assert.equal(
      fresh.root
        .querySelector('.crun-stop[data-state="arrived"]')
        ?.getAttribute("data-stop"),
      "del-1042",
      "a parada continua a da vez: so um toque novo, no link novo, a entrega",
    );
    // A porta do link novo comeca do passo do pagamento, sem nada marcado.
    fresh.door();
    assert.equal(
      fresh.root.querySelector(debit)?.getAttribute("aria-pressed"),
      "false",
      "a escolha da pagina velha nao reaparece pre-marcada",
    );
    assert.equal(fresh.root.querySelector(deliver), null);
  } finally {
    fresh.close();
  }
});

test("Entreguei without a choice still goes out with no body, names the next stop and lands on it at the top of the route", async () => {
  const view = withPayment(noLocal(makeView()), "del-1042", {
    method: "CARD_ON_DELIVERY",
  });
  const sent: unknown[] = [];
  const after: CourierRunView = {
    ...view,
    run: {
      ...view.run,
      stops: view.run.stops.map((stop) =>
        stop.deliveryId === "del-1042"
          ? {
              ...stop,
              courierReportedDeliveredAt: view.serverNow,
              canDeliver: false,
            }
          : stop.deliveryId === "del-1045"
            ? { ...stop, canArrive: true, canDeliver: true }
            : stop,
      ),
    },
  };
  const h = await mount({
    view,
    api: {
      reportDelivered: async (_token, _id, declaration) => {
        sent.push(declaration);
        return structuredClone(after);
      },
    },
  });
  try {
    h.door();
    assert.ok(
      h.root.querySelector(
        '[data-action="declare"][data-method="CREDIT_MACHINE"]',
      ),
    );
    // The payment step does not demand a choice from the old API either.
    h.click('[data-action="pay-ok"][data-id="del-1042"]');
    h.click('[data-action="deliver"][data-id="del-1042"]');
    await tick();
    assert.deepEqual(
      sent,
      [null],
      "no choice, no body — the declaration never blocks",
    );
    // V3-CMD07: a frase nomeia a entrega TOCADA (#D-1042) e aponta a próxima.
    assert.equal(
      h.root.querySelector('[role="status"][data-key="announce"]')?.textContent,
      "Entrega #D-1042 registrada. Próxima: #D-1045 · Pinheiros",
    );
    assert.equal(
      h.window.document.activeElement?.getAttribute("data-stop"),
      "del-1045",
    );
    // Portal v2: the door closes back to the route, which starts at the top —
    // the next destination is the first thing under the header. The route's
    // old offset (325) is NOT restored: it would hide the next stop.
    assert.equal(h.scrolls.at(-1), 0);
    assert.ok(!h.scrolls.includes(325), "the old list offset is not restored");
    assert.equal(h.app.state().declarationDraft, null);
  } finally {
    h.close();
  }
});

test("cash without a combined note: Entreguei sends CASH with the prefilled total; a garbled note is refused inside the door without a POST", async () => {
  const view = withPayment(noLocal(makeView()), "del-1042", {
    method: "CASH_ON_DELIVERY",
    changeForCents: null,
  });
  const sent: unknown[] = [];
  const h = await mount({
    view,
    api: {
      reportDelivered: async (_token, _id, declaration) => {
        sent.push(declaration);
        return structuredClone(view);
      },
    },
  });
  try {
    h.door();
    const field = h.root.querySelector(
      '[data-action="declare-tendered"][data-id="del-1042"]',
    ) as HTMLInputElement;
    assert.equal(field.value, "84,90");
    field.value = "abc";
    field.dispatchEvent(new h.window.Event("input", { bubbles: true }));
    // The payment step validates with the SAME rule the delivery body uses:
    // a garbled note never advances to "Entreguei".
    h.click('[data-action="pay-ok"][data-id="del-1042"]');
    await tick();
    assert.deepEqual(sent, [], "a note the page cannot read is never sent");
    assert.equal(
      h.root.querySelector(".crun-door .crun-declare__err[role='alert']")
        ?.textContent,
      "Confira a nota recebida: só números, em reais.",
    );
    assert.equal(
      h.root.querySelector('[data-action="deliver"][data-id="del-1042"]'),
      null,
    );
    assert.equal(h.app.state().toast?.title, "Falta um passo");
    // He fixes the note: the same field, the same steps.
    const again = h.root.querySelector(
      '[data-action="declare-tendered"][data-id="del-1042"]',
    ) as HTMLInputElement;
    again.value = "100";
    again.dispatchEvent(new h.window.Event("input", { bubbles: true }));
    h.click('[data-action="pay-ok"][data-id="del-1042"]');
    h.click('[data-action="deliver"][data-id="del-1042"]');
    await tick();
    assert.deepEqual(sent, [{ paymentMethod: "CASH", tenderedCents: 10000 }]);
  } finally {
    h.close();
  }
  // Untouched: the total shown on screen is what goes out.
  const plain = await mount({
    view,
    api: {
      reportDelivered: async (_token, _id, declaration) => {
        sent.push(declaration);
        return structuredClone(view);
      },
    },
  });
  try {
    plain.toDeliver();
    plain.click('[data-action="deliver"][data-id="del-1042"]');
    await tick();
    assert.deepEqual(sent.at(-1), {
      paymentMethod: "CASH",
      tenderedCents: 8490,
    });
  } finally {
    plain.close();
  }
});

test("after the last stop the success line points to the return and the return card carries the summary", async () => {
  const view = makeView();
  const finalView: CourierRunView = {
    ...view,
    run: {
      ...view.run,
      canReturn: true,
      returnDueAt: "2026-09-18T23:14:00.000Z",
      stops: view.run.stops.map((stop) => ({
        ...stop,
        courierReportedDeliveredAt: view.serverNow,
        canArrive: false,
        canDeliver: false,
        requiresCode: false,
      })),
    },
  };
  const h = await mount({
    view: noLocal({
      ...view,
      run: {
        ...view.run,
        stops: view.run.stops.map((stop) => ({ ...stop, requiresCode: false })),
      },
    }),
    api: { reportDelivered: async () => structuredClone(finalView) },
  });
  try {
    h.toDeliver();
    h.click('[data-action="deliver"][data-id="del-1042"]');
    await tick();
    assert.equal(
      h.root.querySelector('[role="status"][data-key="announce"]')?.textContent,
      "Entrega #D-1042 registrada. Foi a última parada — use Voltei para a loja ao chegar.",
    );
    assert.equal(h.window.document.activeElement?.className, "crun-ret");
    // O resumo da saida (desenho v2): uma linha por parada, as tres entregues.
    const rows = [
      ...h.root.querySelectorAll(".crun-sum .crun-sum__row"),
    ] as HTMLElement[];
    assert.equal(rows.length, 3);
    assert.ok(rows.every((row) => row.dataset.tone === "done"));
    assert.ok(h.root.querySelector('.crun-dock [data-action="return"]'));
  } finally {
    h.close();
  }
});

test("a failed delivery keeps its controls and does not advance to a new destination", async () => {
  const h = await mount({
    view: noLocal(makeView()),
    api: {
      reportDelivered: async () => {
        throw new Error("offline");
      },
    },
  });
  try {
    const action = '[data-action="deliver"][data-id="del-1042"]';
    h.toDeliver();
    (h.root.querySelector(action) as HTMLElement).focus();
    h.click(action);
    await tick();
    /*
     * Entregas V3 3.3: a failure without an answer is UNCERTAIN. The door
     * keeps its "Entreguei" (locked until the outcome is known, so no second
     * intention goes out on top of it) and the control that acts now is
     * "Conferir envio", enabled, in the same door. The page says it does not
     * know — never "not registered".
     */
    assert.ok(h.root.querySelector(`${action}[disabled]`));
    const door = h.root.querySelector('.crun-door[data-stop="del-1042"]');
    assert.ok(door?.querySelector('[data-action="reconcile"]:not([disabled])'));
    assert.equal(h.root.querySelector(".crun-ret"), null);
    assert.equal(
      h.root.querySelector('[role="status"][data-key="announce"]')?.textContent,
      "Sem confirmação do envio. Ainda não sabemos se o restaurante recebeu.",
    );
    assert.doesNotMatch(h.root.textContent ?? "", /Não foi registrado/);
    // Back on the route the same stop is still the one of the turn, and its
    // card carries the same "Conferir envio".
    h.click('[data-action="back"]');
    const card = h.root.querySelector('.crun-stop[data-stop="del-1042"]');
    assert.equal(card?.getAttribute("data-state"), "arrived");
    assert.ok(card?.querySelector('[data-action="reconcile"]:not([disabled])'));
    assert.equal(h.root.querySelector(".crun-ret"), null);
  } finally {
    h.close();
  }
});

/*
 * A parada relatada `del-1041` com o pagamento ja informado e ainda
 * corrigivel (porta v2): o detail dela tem a dobra "Corrigir pagamento" — uma
 * `<details>` do motoboy na mesma tela do "Ver trajeto desta entrega".
 */
function withCorrectableDeclaration(): CourierRunView {
  const raw = structuredClone(fixture) as {
    capabilities?: unknown;
    run: { stops: Array<Record<string, unknown>> };
  };
  raw.capabilities = { doorPaymentV2: true };
  for (const stop of raw.run.stops)
    if (stop.deliveryId === "del-1041")
      stop.payment = {
        method: "CASH_ON_DELIVERY",
        changeForCents: null,
        totalCents: 7000,
        declared: null,
        needsDeclaration: false,
        state: "DUE",
        dueCents: 7000,
        expected: "CASH_ON_DELIVERY",
        allowedMethods: ["CASH", "CREDIT_MACHINE", "DEBIT_MACHINE"],
        basis: { dueCents: 7000, state: "DUE", declarationRevision: 2 },
        declaration: {
          id: "decl-1",
          revision: 2,
          outcome: "RECEIVED",
          reasonCode: null,
          parts: [{ method: "CASH", amountCents: 7000, tenderedCents: 10000 }],
          receivedCents: 7000,
          changeCents: 3000,
          at: "2026-09-18T22:51:00.000Z",
          correctable: true,
        },
        proven: { paidCents: 0, online: "NONE" },
      };
  return makeView(raw);
}

test("opening a trip and going back preserves the active tab, the stop screen it came from, an open disclosure and the original focus", async () => {
  const h = await mount({ view: withCorrectableDeclaration() });
  try {
    // Portal v2: o trajeto mora no detalhe da entrega (tela empurrada).
    h.click('[data-action="open-stop"][data-id="del-1041"]');
    assert.deepEqual(h.app.state().screen, { type: "stop", id: "del-1041" });
    const fold = h.root.querySelector(
      'details[data-detail="fix:del-1041"]',
    ) as HTMLDetailsElement;
    assert.ok(fold);
    fold.open = true;
    const trigger = '[data-action="journey"][data-id="del-1041"]';
    (h.root.querySelector(trigger) as HTMLElement).focus();
    h.click(trigger);
    await tick();
    assert.equal(h.app.state().journey?.id, "del-1041");
    assert.equal(
      h.window.document.activeElement?.getAttribute("data-action"),
      "journey-close",
    );
    // O "voltar" da viagem fica no cabecalho empurrado.
    assert.ok(
      h.root.querySelector('header .crun-back[data-action="journey-close"]'),
    );
    h.click('[data-action="journey-close"]');
    assert.equal(h.app.state().tab, "agora");
    assert.equal(h.app.state().journey, null);
    assert.deepEqual(h.app.state().screen, { type: "stop", id: "del-1041" });
    assert.ok(h.root.querySelector('.crun-detail[data-stop="del-1041"]'));
    assert.equal(
      (
        h.root.querySelector(
          'details[data-detail="fix:del-1041"]',
        ) as HTMLDetailsElement
      ).open,
      true,
    );
    assert.equal(
      h.window.document.activeElement?.getAttribute("data-action"),
      "journey",
    );
    assert.equal(
      h.window.document.activeElement?.getAttribute("data-id"),
      "del-1041",
    );
    assert.equal(h.scrolls.at(-1), 325);
  } finally {
    h.close();
  }
});

test("trip close reveals its trigger after an in-flight delivery becomes reported", async () => {
  let view = noLocal(makeView());
  const pending = deferred<CourierRunView>();
  const h = await mount({
    view,
    api: {
      fetchRun: async () => view,
      reportDelivered: async () => pending.promise,
    },
  });
  try {
    // O "Entreguei" sai e fica em voo; ele volta da porta, abre o detalhe da
    // mesma entrega e, dele, a viagem.
    h.toDeliver();
    h.click('[data-action="deliver"][data-id="del-1042"]');
    h.click('[data-action="back"]');
    h.click('[data-action="open-stop"][data-id="del-1042"]');
    h.click('[data-action="journey"][data-id="del-1042"]');
    await tick();
    view = {
      ...view,
      run: {
        ...view.run,
        stops: view.run.stops.map((stop) =>
          stop.deliveryId === "del-1042"
            ? {
                ...stop,
                courierReportedDeliveredAt: view.serverNow,
                canDeliver: false,
              }
            : stop,
        ),
      },
    };
    pending.resolve(view);
    await tick();
    assert.equal(h.app.state().journey?.id, "del-1042");
    h.click('[data-action="journey-close"]');
    /*
     * A entrega virou relatada com a viagem aberta. Fechar a viagem devolve
     * o foco ao gatilho dela (o "Ver trajeto desta entrega") ou, se a tela
     * dele saiu, a propria parada — nunca ao `body`.
     */
    const focused = () => h.window.document.activeElement as HTMLElement | null;
    const ownedBy1042 = () =>
      focused()?.getAttribute("data-id") === "del-1042" ||
      focused()?.closest("[data-stop]")?.getAttribute("data-stop") ===
        "del-1042";
    assert.ok(
      ownedBy1042(),
      `foco perdido ao fechar a viagem: <${focused()?.tagName}>`,
    );
    view = { ...view, serverNow: "2026-09-22T20:00:00.000Z" };
    await h.app.refresh();
    assert.ok(ownedBy1042(), "a leitura seguinte nao tira o foco dali");
  } finally {
    h.close();
  }
});

test("trip close restores history tab and selected period", async () => {
  const h = await mount({ hash: "#hoje" });
  try {
    h.click('[data-period="days30"]');
    h.click('[data-action="journey"]');
    await tick();
    h.click('[data-action="journey-close"]');
    assert.equal(h.app.state().tab, "hoje");
    assert.equal(h.app.state().period, "days30");
    assert.equal(
      h.root
        .querySelector('[data-period="days30"]')
        ?.getAttribute("aria-pressed"),
      "true",
    );
  } finally {
    h.close();
  }
});

test("a late trip response cannot reopen a closed view", async () => {
  const response = deferred<CourierJourney>();
  const h = await mount({ api: { fetchJourney: () => response.promise } });
  try {
    h.trip();
    h.click('[data-action="journey-close"]');
    response.resolve(journey());
    await tick();
    assert.equal(h.app.state().journey, null);
    assert.equal(h.root.querySelector("[data-journey]"), null);
    assert.ok(h.root.querySelector('[data-stop="del-1042"]'));
  } finally {
    h.close();
  }
});

test("GPS recording starts only after the server accepts the consent", async () => {
  const response = deferred<CourierTracking>();
  const geoReads: Parameters<GeolocationLike["getCurrentPosition"]>[0][] = [];
  let writes = 0;
  const h = await mount({
    hash: "#posicao",
    geolocation: {
      getCurrentPosition(fix) {
        geoReads.push(fix);
      },
    },
    api: {
      setTracking: () => response.promise,
      sendPosition: async () => {
        writes++;
        return null;
      },
    },
  });
  try {
    h.click('[data-action="toggle-tracking"]');
    assert.equal(h.app.state().trackingBusy, true);
    assert.equal(h.app.state().view?.tracking?.enabled, false);
    assert.equal(h.app.state().position.consent, false);
    assert.equal(geoReads.length, 0);
    assert.equal(writes, 0);
    response.resolve(TRACKING_ON);
    await tick();
    assert.equal(h.app.state().view?.tracking?.enabled, true);
    assert.equal(h.app.state().position.consent, true);
    assert.equal(geoReads.length, 1);
    assert.equal(h.stored.get(CONSENT_KEY), "on");
  } finally {
    h.close();
  }
});

test("failed opt-in never grants tracking or starts local GPS", async () => {
  let geoReads = 0;
  const h = await mount({
    hash: "#posicao",
    geolocation: {
      getCurrentPosition() {
        geoReads++;
      },
    },
    api: {
      setTracking: async () => {
        throw new CourierRunError("network", 0);
      },
    },
  });
  try {
    h.click('[data-action="toggle-tracking"]');
    await tick();
    assert.equal(h.app.state().trackingBusy, false);
    assert.equal(h.app.state().view?.tracking?.enabled, false);
    assert.equal(h.app.state().position.consent, false);
    assert.equal(geoReads, 0);
    assert.match(h.root.textContent ?? "", /Não foi possível ativar/);
  } finally {
    h.close();
  }
});

test("opt-out stops GPS immediately and stays off after a failed server request or refresh", async () => {
  const response = deferred<CourierTracking>();
  const reads: Parameters<GeolocationLike["getCurrentPosition"]>[0][] = [];
  let writes = 0;
  const h = await mount({
    hash: "#posicao",
    savedPositionConsent: true,
    view: { ...makeView(), tracking: TRACKING_ON },
    geolocation: {
      getCurrentPosition(fix) {
        reads.push(fix);
      },
    },
    api: {
      setTracking: () => response.promise,
      sendPosition: async () => {
        writes++;
        return null;
      },
    },
  });
  try {
    assert.equal(reads.length, 1);
    h.click('[data-action="toggle-tracking"]');
    assert.equal(h.app.state().position.consent, false);
    assert.equal(h.stored.has(CONSENT_KEY), false);
    reads[0]!({
      coords: { latitude: -23.5, longitude: -47.45, accuracy: 10 },
      timestamp: Date.now(),
    });
    response.reject(new CourierRunError("network", 0));
    await tick();
    await h.app.refresh();
    h.interval(30000);
    assert.equal(writes, 0);
    assert.equal(reads.length, 1);
    assert.equal(h.app.state().position.consent, false);
    assert.equal(
      h.app.state().view?.tracking?.enabled,
      true,
      "the UI must not pretend the server confirmed revocation",
    );
  } finally {
    h.close();
  }
});

test("a run GET started before revocation cannot restore stale server consent", async () => {
  const stale = deferred<CourierRunView>();
  const initial = { ...makeView(), tracking: TRACKING_ON };
  let reads = 0;
  const h = await mount({
    hash: "#posicao",
    view: initial,
    api: {
      fetchRun: async () => (++reads === 1 ? initial : stale.promise),
      setTracking: async () => TRACKING_OFF,
    },
  });
  try {
    const refresh = h.app.refresh();
    h.click('[data-action="toggle-tracking"]');
    await tick();
    assert.equal(h.app.state().view?.tracking?.enabled, false);
    stale.resolve({
      ...initial,
      courier: { ...initial.courier, name: "Updated courier name" },
    });
    await refresh;
    assert.equal(
      h.app.state().view?.tracking?.enabled,
      false,
      "the pre-revocation GET is not fresh consent authority",
    );
    assert.equal(
      h.app.state().view?.courier.name,
      "Updated courier name",
      "unrelated fresh run data must still update",
    );
    assert.equal(h.app.state().position.consent, false);
  } finally {
    h.close();
  }
});

test("switching local GPS off while opt-in is pending wins over its late success", async () => {
  const consent = deferred<CourierTracking>();
  const reads: Parameters<GeolocationLike["getCurrentPosition"]>[0][] = [];
  let writes = 0;
  const h = await mount({
    hash: "#posicao",
    savedPositionConsent: true,
    geolocation: {
      getCurrentPosition(fix) {
        reads.push(fix);
      },
    },
    api: {
      setTracking: () => consent.promise,
      sendPosition: async () => {
        writes++;
        return null;
      },
    },
  });
  try {
    assert.equal(reads.length, 1);
    h.click('[data-action="toggle-tracking"]');
    h.click('[data-action="toggle-position"]');
    assert.equal(h.app.state().position.consent, false);
    consent.resolve(TRACKING_ON);
    await tick();
    assert.equal(
      h.app.state().view?.tracking?.enabled,
      true,
      "server authorization and local sharing remain separate",
    );
    assert.equal(
      h.app.state().position.consent,
      false,
      "the latest explicit device choice wins",
    );
    assert.equal(h.stored.has(CONSENT_KEY), false);
    reads[0]!({
      coords: { latitude: -23.5, longitude: -47.45, accuracy: 10 },
      timestamp: Date.now(),
    });
    await tick();
    h.interval(30000);
    assert.equal(writes, 0);
    assert.equal(reads.length, 1);
  } finally {
    h.close();
  }
});

test("selected route source and return leg survive polling and fresh journey data", async () => {
  let reads = 0;
  const h = await mount({
    api: {
      fetchJourney: async (_token, id) => {
        reads++;
        return journey(id);
      },
    },
  });
  try {
    h.trip();
    await tick();
    h.click('[data-action="journey-source"][data-id="planned"]');
    const returnControl = '[data-action="journey-leg"][data-id="returning"]';
    (h.root.querySelector(returnControl) as HTMLElement).focus();
    h.click(returnControl);
    assert.equal(
      h.window.document.activeElement?.getAttribute("data-id"),
      "returning",
      "rerender must keep focus on Volta, not on the first control in the group",
    );
    h.interval(REFRESH_INTERVAL_MS);
    await tick();
    assert.equal(reads, 2);
    assert.equal(h.app.state().journey?.source, "planned");
    assert.equal(h.app.state().journey?.leg, "returning");
    assert.equal(
      h.window.document.activeElement?.getAttribute("data-action"),
      "journey-leg",
    );
    assert.equal(
      h.window.document.activeElement?.getAttribute("data-id"),
      "returning",
      "polling must also preserve the exact selected control",
    );
    assert.equal(
      h.root
        .querySelector('[data-action="journey-source"][data-id="planned"]')
        ?.getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(
      h.root
        .querySelector('[data-action="journey-leg"][data-id="returning"]')
        ?.getAttribute("aria-pressed"),
      "true",
    );
  } finally {
    h.close();
  }
});

/*
 * Os numeros da viagem (desenho v2): valor, distancia e duracao, nessa ordem.
 * A distancia e o SEGUNDO bloco.
 */
const tripDistance = (root: HTMLElement) =>
  root.querySelector(".crun-trip-metrics > div:nth-child(2) b")?.textContent;

test("a missing planned leg cannot appear as a complete round-trip distance", async () => {
  for (const missing of ["outboundMeters", "returnMeters"] as const) {
    const data = journey();
    data.planned[missing] = null;
    const h = await mount({ api: { fetchJourney: async () => data } });
    try {
      h.trip();
      await tick();
      h.click('[data-action="journey-source"][data-id="planned"]');
      assert.equal(
        tripDistance(h.root),
        "—",
        "ida e volta must not sum an unknown distance as zero",
      );
      assert.match(
        h.root.textContent ?? "",
        missing === "returnMeters"
          ? /A distância prevista de volta não está disponível\. Selecione Ida/
          : /A distância prevista de ida não está disponível\. Selecione Volta/,
      );
      const available = missing === "returnMeters" ? "outbound" : "returning";
      h.click(`[data-action="journey-leg"][data-id="${available}"]`);
      assert.equal(
        tripDistance(h.root),
        missing === "returnMeters" ? "1,8 km" : "2,1 km",
        "the known leg remains available independently",
      );
      assert.doesNotMatch(
        h.root.textContent ?? "",
        /A distância prevista de (ida|volta) não está disponível/,
      );
    } finally {
      h.close();
    }
  }
});

test("complete planned legs add up and a zero-distance leg remains known", async () => {
  for (const returnMeters of [2100, 0]) {
    const data = journey();
    data.planned.returnMeters = returnMeters;
    const h = await mount({ api: { fetchJourney: async () => data } });
    try {
      h.trip();
      await tick();
      h.click('[data-action="journey-source"][data-id="planned"]');
      assert.equal(
        tripDistance(h.root),
        returnMeters === 0 ? "1,8 km" : "3,9 km",
      );
      assert.doesNotMatch(
        h.root.textContent ?? "",
        /A distância prevista de (ida|volta) não está disponível/,
      );
    } finally {
      h.close();
    }
  }
});

test("GPS sample and interruption counts use singular and plural correctly", async () => {
  for (const count of [1, 2]) {
    const data = journey();
    data.observed.outbound.samples = count;
    data.observed.outbound.gaps = count;
    const h = await mount({ api: { fetchJourney: async () => data } });
    try {
      h.trip();
      await tick();
      h.click('[data-action="journey-source"][data-id="observed"]');
      assert.match(
        h.root.textContent ?? "",
        count === 1
          ? /1 posição · 1 interrupção\./
          : /2 posições · 2 interrupções\./,
      );
    } finally {
      h.close();
    }
  }
});

test("journey fetch failure keeps the route available and supports retry", async () => {
  let reads = 0;
  const h = await mount({
    api: {
      fetchJourney: async (_token, id) => {
        reads++;
        if (reads === 1) throw new CourierRunError("unavailable", 503);
        return journey(id);
      },
    },
  });
  try {
    h.trip();
    await tick();
    assert.equal(h.app.state().phase, "ready");
    assert.ok(h.app.state().view?.run.stops.length);
    assert.match(h.root.textContent ?? "", /Não consegui abrir a viagem/);
    h.click('[data-action="journey-retry"]');
    await tick();
    assert.equal(h.app.state().journey?.data?.deliveryId, "del-1042");
    h.click('[data-action="journey-close"]');
    assert.ok(h.root.querySelector('[data-stop="del-1042"]'));
  } finally {
    h.close();
  }
});

test("image loading failure leaves trip details usable and hides the broken image", async () => {
  const h = await mount();
  try {
    h.trip();
    await tick();
    const image = h.root.querySelector("img[data-journey-map]");
    assert.ok(image);
    assert.equal(image.getAttribute("referrerpolicy"), "origin");
    assert.ok(!image.getAttribute("src")?.includes(TOKEN));
    image.dispatchEvent(new h.window.Event("error"));
    assert.equal(h.app.state().journey?.mapFailed, true);
    assert.equal(h.root.querySelector("img[data-journey-map]"), null);
    assert.match(h.root.textContent ?? "", /A imagem do mapa não carregou/);
    // O resto da viagem continua de pe: os numeros e a linha do tempo.
    assert.ok(h.root.querySelector(".crun-trip-metrics"));
    assert.match(
      h.root.querySelector(".crun-trip-timeline")?.textContent ?? "",
      /Linha do tempo.*Saiu da loja/,
    );
    h.click('[data-action="journey-close"]');
    assert.equal(h.app.state().journey, null);
  } finally {
    h.close();
  }
});

test("external navigation is allowlisted and does not expose the private portal referrer", async () => {
  const h = await mount();
  const check = (links: HTMLAnchorElement[]) => {
    for (const link of links) {
      const url = new URL(link.href);
      assert.ok(
        ["https://www.google.com", "https://waze.com"].includes(url.origin),
      );
      assert.equal(link.target, "_blank");
      assert.ok(link.relList.contains("noopener"));
      assert.ok(link.relList.contains("noreferrer"));
      assert.equal(link.getAttribute("referrerpolicy"), "no-referrer");
      assert.ok(!link.href.includes(TOKEN));
    }
  };
  try {
    // Portal v2: sem app escolhido, "Navegar" abre a folha com as opcoes.
    h.click('[data-action="nav-sheet"][data-id="del-1042"]');
    const options = [
      ...h.root.querySelectorAll<HTMLAnchorElement>(
        '.crun-sheet a[data-action="navigate"][href^="https:"]',
      ),
    ];
    assert.equal(options.length, 2);
    check(options);
    // Com o app lembrado, o "Navegar" do cartao vira o link direto — com as
    // mesmas regras.
    h.click('.crun-sheet a[data-action="navigate"][data-provider="waze"]');
    await tick();
    assert.equal(h.app.state().sheet, null);
    assert.equal(h.stored.get("courier:navigation:v1"), "waze");
    const direct = [
      ...h.root.querySelectorAll<HTMLAnchorElement>(
        'a[data-action="navigate"][href^="https:"]',
      ),
    ];
    assert.ok(direct.length >= 1);
    assert.ok(direct.every((link) => link.dataset.provider === "waze"));
    check(direct);
  } finally {
    h.close();
  }
});

test("hostile journey names render as text, with no extra elements or event handlers", async () => {
  const hostile = '\"><img src=x onerror="alert(1)"><script>alert(1)</script>&';
  const h = await mount({
    api: {
      fetchJourney: async (_token, id) => ({
        ...journey(id),
        code: hostile,
        neighborhood: hostile,
      }),
    },
  });
  try {
    h.trip();
    await tick();
    // Desenho v2: o codigo abre a linha de cima da viagem ("<codigo> · dia")
    // e o bairro e o titulo dela.
    assert.ok(
      h.root
        .querySelector(".crun-trip-route__head p")
        ?.textContent?.startsWith(`${hostile} · `),
    );
    assert.equal(
      h.root.querySelector(".crun-trip-route__head h2")?.textContent,
      hostile,
    );
    assert.equal(
      h.root.querySelectorAll("script,[onerror],[onload],[onclick]").length,
      0,
    );
    assert.equal(
      h.root.querySelectorAll("img").length,
      1,
      "only the allowlisted map image exists",
    );
    assert.equal(
      new URL(h.root.querySelector("img")!.src).origin,
      "https://api.mapbox.com",
    );
  } finally {
    h.close();
  }
});

/*
 * V3-SYN01 / V3-SYN02 — A LEITURA NAO VENCE O COMANDO (27/09/2026).
 *
 * Reproducao da ordem adversa do roteiro V3 (secao 10): uma leitura periodica
 * (GET A) comeca ANTES do "Entreguei" e termina DEPOIS da resposta do
 * comando. A resposta do comando ja trouxe a parada seguinte; a leitura
 * atrasada ainda traz a parada entregue como ativa. E a ordem inversa: a
 * leitura responde com o comando ainda em voo.
 */
function deliveredFirstStop(view: CourierRunView): CourierRunView {
  return {
    ...view,
    run: {
      ...view.run,
      stops: view.run.stops.map((stop) =>
        stop.deliveryId === "del-1042"
          ? {
              ...stop,
              courierReportedDeliveredAt: view.serverNow,
              canArrive: false,
              canDeliver: false,
            }
          : stop.deliveryId === "del-1045"
            ? {
                ...stop,
                canArrive: true,
                canDeliver: true,
                requiresCode: false,
              }
            : stop,
      ),
    },
  };
}

test("V3-SYN01: GET antigo que termina depois do POST de conclusao nao regride a parada", async () => {
  const before = noLocal(makeView());
  const after = deliveredFirstStop(before);
  const staleRead = deferred<CourierRunView>();
  const command = deferred<CourierRunView>();
  let reads = 0;
  const h = await mount({
    view: before,
    api: {
      // A primeira leitura e a da montagem; a SEGUNDA e a leitura periodica
      // que fica pendurada ate depois do comando.
      fetchRun: async () => {
        reads += 1;
        return reads === 1 ? structuredClone(before) : staleRead.promise;
      },
      reportDelivered: async () => command.promise,
    },
  });
  try {
    h.interval(REFRESH_INTERVAL_MS); // GET A comeca
    await tick();
    h.toDeliver();
    h.click('[data-action="deliver"][data-id="del-1042"]'); // POST comeca
    await tick();
    command.resolve(structuredClone(after)); // POST responde: parada 2 ativa
    await tick();
    assert.equal(
      h.root
        .querySelector('.crun-stop[data-state="active"]')
        ?.getAttribute("data-stop"),
      "del-1045",
    );
    staleRead.resolve(structuredClone(before)); // GET A termina com o antes
    await tick();
    assert.equal(
      h.root
        .querySelector('.crun-stop[data-state="active"]')
        ?.getAttribute("data-stop"),
      "del-1045",
      "a leitura antiga nao pode devolver a parada entregue como ativa",
    );
    assert.equal(
      h.root.querySelector('[data-action="door"][data-id="del-1042"]'),
      null,
      "a parada entregue nao pode voltar a oferecer Concluir entrega",
    );
    assert.equal(
      h.root.querySelector('[data-action="deliver"][data-id="del-1042"]'),
      null,
      "nem o Entreguei",
    );
  } finally {
    h.close();
  }
});

test("V3-SYN02: GET que responde com o POST em voo nao libera o comando nem um segundo envio", async () => {
  const before = noLocal(makeView());
  const command = deferred<CourierRunView>();
  let delivers = 0;
  const h = await mount({
    view: before,
    api: {
      reportDelivered: async () => {
        delivers += 1;
        return command.promise;
      },
    },
  });
  try {
    const action = '[data-action="deliver"][data-id="del-1042"]';
    h.toDeliver();
    h.click(action); // POST em voo
    await tick();
    assert.ok(h.root.querySelector(`${action}[aria-busy="true"]`));
    h.interval(REFRESH_INTERVAL_MS); // leitura responde no meio do comando
    await tick();
    await tick();
    assert.ok(
      h.root.querySelector(`${action}[aria-busy="true"]`),
      "a leitura nao pode apagar o estado do comando em voo",
    );
    h.click(action); // o segundo toque nao pode virar segundo envio
    await tick();
    assert.equal(delivers, 1);
    command.resolve(structuredClone(deliveredFirstStop(before)));
    await tick();
  } finally {
    h.close();
  }
});

/*
 * V3-SYN04 — O PEDIDO DE RELER QUE CHEGA NO MEIO DE UMA LEITURA NAO SE PERDE.
 *
 * Ate a V3 o `loading` simplesmente engolia o pedido: a mudanca que o servidor
 * gravou entre a foto em voo e o pedido so aparecia 60 s depois. Agora os
 * pedidos do meio viram UMA releitura, logo depois — nem zero, nem uma por
 * pedido.
 */
test("V3-SYN04: pedidos de leitura com outra em voo viram exatamente UMA releitura", async () => {
  const view = makeView();
  const changed: CourierRunView = {
    ...view,
    courier: { ...view.courier, name: "Mudou durante a leitura" },
  };
  const slow = deferred<CourierRunView>();
  let reads = 0;
  const h = await mount({
    view,
    api: {
      fetchRun: async () => {
        reads += 1;
        if (reads === 2) return slow.promise;
        return structuredClone(reads === 3 ? changed : view);
      },
    },
  });
  try {
    assert.equal(reads, 1, "a leitura da montagem");
    h.interval(REFRESH_INTERVAL_MS); // a leitura 2 fica pendurada
    await tick();
    assert.equal(reads, 2);
    // Quatro pedidos no meio dela: foco, aba visivel, a recarga e os 60 s.
    h.window.dispatchEvent(new h.window.Event("focus"));
    h.window.document.dispatchEvent(new h.window.Event("visibilitychange"));
    const round = h.app.refresh();
    h.interval(REFRESH_INTERVAL_MS);
    await tick();
    assert.equal(reads, 2, "nenhuma leitura em paralelo");
    slow.resolve(structuredClone(view));
    await round;
    assert.equal(
      reads,
      3,
      "exatamente uma releitura depois da que estava em voo",
    );
    assert.equal(h.app.state().view?.courier.name, "Mudou durante a leitura");
    await tick();
    await tick();
    assert.equal(reads, 3, "e nenhuma a mais");
  } finally {
    h.close();
  }
});

/*
 * V3-CMD02 — O MESMO GESTO REPETIDO E UM ENVIO SO.
 *
 * Toque duplo de luva, e o Enter do teclado numerico que manda o formulario
 * mesmo com o "Conferir" apagado. A trava nao e so o `disabled` do DOM: um
 * clique que chegue ao manipulador (DOM atrasado, botao reabilitado) tambem
 * nao vira segundo comando, porque quem decide e `canStart`.
 */
test("V3-CMD02: toque duplo no Entreguei e Enter repetido no codigo fazem UMA chamada cada", async () => {
  const view = noLocal(makeView());
  const command = deferred<CourierRunView>();
  let delivers = 0;
  const h = await mount({
    view,
    api: {
      reportDelivered: async () => {
        delivers += 1;
        return command.promise;
      },
    },
  });
  try {
    const action = '[data-action="deliver"][data-id="del-1042"]';
    h.toDeliver();
    h.click(action);
    h.click(action);
    // Um clique que escapa do `disabled` (DOM atrasado) chega ao manipulador:
    const stale = h.root.querySelector(action) as HTMLElement;
    stale.removeAttribute("disabled");
    stale.dispatchEvent(new h.window.MouseEvent("click", { bubbles: true }));
    await tick();
    assert.equal(delivers, 1, "um gesto, um envio");
    command.resolve(structuredClone(view));
    await tick();
    // Com o desfecho, um gesto NOVO sai normalmente: a trava nao prende. A
    // porta fechou com o aceite; ele a abre de novo.
    assert.equal(h.app.state().screen, null);
    h.toDeliver();
    h.click(action);
    await tick();
    assert.equal(delivers, 2);
  } finally {
    h.close();
  }

  const pede: CourierRunView = {
    ...view,
    run: {
      ...view.run,
      stops: view.run.stops.map((stop) =>
        stop.deliveryId === "del-1042" ? { ...stop, requiresCode: true } : stop,
      ),
    },
  };
  const check = deferred<CourierRunView>();
  const codes: string[] = [];
  const c = await mount({
    view: pede,
    api: {
      verifyDeliveryCode: async (_token, _id, code) => {
        codes.push(code);
        return check.promise;
      },
    },
  });
  try {
    c.door(); // a porta abre no passo do codigo
    const field = c.root.querySelector(
      'input[data-action="code"][data-id="del-1042"]',
    ) as HTMLInputElement;
    field.value = "482 915";
    field.dispatchEvent(new c.window.Event("input", { bubbles: true }));
    const enter = () =>
      c.root
        .querySelector("form[data-code]")!
        .dispatchEvent(
          new c.window.Event("submit", { bubbles: true, cancelable: true }),
        );
    enter();
    await tick();
    enter(); // o Enter de novo, com o primeiro "Conferir" em voo
    await tick();
    assert.deepEqual(codes, ["482915"], "o segundo Enter nao sai");
    assert.equal(
      c.root.querySelector(".crun-code__err")?.textContent,
      "Ainda estou enviando o toque anterior. Espere antes de concluir a entrega.",
      "e ele nao e mudo",
    );
    check.resolve(structuredClone(view));
    await tick();
  } finally {
    c.close();
  }
});

/*
 * V3-SYN08 — DEPOIS DO 404, NADA DA SESSAO ANTERIOR REAPARECE.
 *
 * O link morreu com uma leitura (ou um comando) ainda em voo. O que voltar
 * depois nao pode repovoar a tela, nem regravar a filial no aparelho, nem
 * trocar a tela "Vencido" por "falhou" — e o que estava em voo e cancelado.
 */
test("V3-SYN08: a leitura e o comando que estavam em voo quando o link morreu nao reaparecem", async () => {
  const view = makeView();
  const late: CourierRunView = {
    ...view,
    branch: { ...view.branch, name: "Filial da resposta atrasada" },
  };
  const lateRead = deferred<CourierRunView>();
  const signals: (AbortSignal | undefined)[] = [];
  let reads = 0;
  const stored = new Map<string, string>();
  const h = await mount({
    view,
    stored,
    api: {
      fetchRun: async (_token, deps) => {
        signals.push(deps?.signal);
        return ++reads === 2 ? lateRead.promise : structuredClone(view);
      },
      reportArrived: async () => {
        throw new CourierRunError("gone", 404);
      },
    },
  });
  try {
    const branchBefore = stored.get("courier:branch:v1");
    h.interval(REFRESH_INTERVAL_MS); // leitura em voo
    await tick();
    h.click('[data-action="arrive"][data-id="del-1042"]'); // 404: link morto
    await tick();
    assert.equal(h.app.state().phase, "gone");
    assert.equal(signals[1]?.aborted, true, "a leitura em voo foi cancelada");
    lateRead.resolve(structuredClone(late));
    await tick();
    assert.equal(h.app.state().phase, "gone");
    assert.equal(h.app.state().view, null);
    assert.match(h.root.textContent ?? "", /Este link não vale mais/);
    assert.equal(h.root.querySelector("[data-stop]"), null);
    assert.equal(stored.get("courier:branch:v1"), branchBefore);
    assert.doesNotMatch(h.root.textContent ?? "", /resposta atrasada/);
  } finally {
    h.close();
  }

  // O inverso: o comando em voo, e a LEITURA descobre o 404.
  const lateCommand = deferred<CourierRunView>();
  let second = 0;
  const g = await mount({
    view,
    api: {
      fetchRun: async () => {
        if (++second === 2) throw new CourierRunError("gone", 404);
        return structuredClone(view);
      },
      reportArrived: async () => lateCommand.promise,
    },
  });
  try {
    g.click('[data-action="arrive"][data-id="del-1042"]');
    await tick();
    g.interval(REFRESH_INTERVAL_MS);
    await tick();
    assert.equal(g.app.state().phase, "gone");
    lateCommand.resolve(structuredClone(late));
    await tick();
    assert.equal(g.app.state().phase, "gone");
    assert.equal(
      g.app.state().notice,
      null,
      "nenhuma frase de sucesso de um link morto",
    );
    assert.doesNotMatch(
      g.root.textContent ?? "",
      /Chegada registrada|resposta atrasada/,
    );
  } finally {
    g.close();
  }
});

/*
 * ENTREGAS V3.5 — A TELA MUDA SO ONDE MUDOU.
 *
 * Ate aqui cada leitura trocava a raiz inteira: o campo em que ele digita o
 * codigo era recriado debaixo do dedo. Estes casos prendem o redesenho
 * localizado (`patch.ts`) no app montado, com o DOM de verdade (jsdom).
 */
const nbspFree = (text: string | null | undefined) =>
  (text ?? "").replace(/ /g, " ");

function pedindoCodigo(view: CourierRunView): CourierRunView {
  return {
    ...view,
    run: {
      ...view.run,
      stops: view.run.stops.map((stop) =>
        stop.deliveryId === "del-1042" ? { ...stop, requiresCode: true } : stop,
      ),
    },
  };
}

test("V3-UX03 / V3-SYN06: a view nova com o campo do codigo focado mantem o no, os digitos e o cursor — e a mudanca aparece", async () => {
  const pede = pedindoCodigo(noLocal(makeView()));
  // O pagamento da parada muda na loja enquanto ele digita o codigo: o
  // cliente pagou online, e a porta perde o passo do pagamento.
  const mudou: CourierRunView = {
    ...pede,
    run: {
      ...pede.run,
      stops: pede.run.stops.map((stop) =>
        stop.deliveryId === "del-1042"
          ? {
              ...stop,
              payment: {
                ...stop.payment!,
                method: "PAID_ONLINE",
                changeForCents: null,
                totalCents: null,
              },
            }
          : stop,
      ),
    },
  };
  let reads = 0;
  const h = await mount({
    view: pede,
    api: {
      fetchRun: async () => structuredClone(++reads === 1 ? pede : mudou),
    },
  });
  const steps = () =>
    [...h.root.querySelectorAll(".crun-door__steps > span")].map((step) =>
      step.textContent?.trim(),
    );
  try {
    h.door();
    assert.deepEqual(steps(), ["Código", "Pagamento", "Entrega"]);
    const selector = 'input[data-action="code"][data-id="del-1042"]';
    const field = h.root.querySelector(selector) as HTMLInputElement;
    field.focus();
    field.value = "4829";
    field.dispatchEvent(new h.window.Event("input", { bubbles: true }));
    field.setSelectionRange(2, 2);
    await h.app.refresh();
    assert.equal(reads, 2);
    assert.equal(
      h.root.querySelector(selector),
      field,
      "o MESMO no, nao uma copia",
    );
    assert.equal(h.window.document.activeElement, field, "o teclado nao fecha");
    assert.equal(field.value, "4829", "os digitos ficam");
    assert.equal(field.selectionStart, 2, "o cursor fica onde estava");
    assert.equal(field.selectionEnd, 2);
    // E a mudanca critica aparece na porta, sem esperar ele terminar: nada
    // mais a receber, o passo do pagamento sai.
    assert.deepEqual(steps(), ["Código", "Entrega"]);
    assert.match(
      nbspFree(h.root.querySelector(".crun-door")?.textContent),
      /Passo 1 de 2/,
    );
  } finally {
    h.close();
  }
});

test("V3-UX04 / V3-SYN09: so a posicao mudou — so a pilula do GPS e tocada", async () => {
  const view = makeView();
  const fixes: Parameters<GeolocationLike["getCurrentPosition"]>[0][] = [];
  const h = await mount({
    hash: "#posicao",
    savedPositionConsent: true,
    view,
    geolocation: {
      getCurrentPosition(fix) {
        fixes.push(fix);
      },
    },
    // A posicao responde a view inteira (igual): tambem ela nao pode mexer
    // em nada alem do GPS.
    api: { sendPosition: async () => structuredClone(view) },
  });
  try {
    const gps = h.root.querySelector('[data-key="gps"]');
    assert.match(gps?.textContent ?? "", /Localizando o aparelho/);
    const records: MutationRecord[] = [];
    const observer = new h.window.MutationObserver((list: MutationRecord[]) =>
      records.push(...list),
    );
    observer.observe(h.root, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    fixes[0]!({
      coords: { latitude: -23.5, longitude: -47.45, accuracy: 10 },
      timestamp: Date.now(),
    });
    await tick();
    await tick();
    records.push(...observer.takeRecords());
    observer.disconnect();
    assert.equal(
      h.root.querySelector('[data-key="gps"]'),
      gps,
      "a regiao e a mesma",
    );
    assert.match(gps?.textContent ?? "", /Última leitura aceita há 0 s/);
    assert.ok(records.length > 0, "a pilula mudou");
    for (const record of records) {
      const target =
        record.target.nodeType === 1
          ? (record.target as Element)
          : record.target.parentElement;
      assert.ok(
        gps?.contains(target),
        `mutacao fora da regiao do GPS: ${record.type} em ${target?.outerHTML.slice(0, 80)}`,
      );
    }
  } finally {
    h.close();
  }
});

test("V3-UX06: uma mudanca de fundo na fila nao rouba foco nem scroll, nem poe o botao de outra parada sob o dedo", async () => {
  const view = makeView();
  // A loja reordenou a fila: a 1045 passa na frente da 1042.
  const [first, d1042, d1045] = view.run.stops;
  const reordered: CourierRunView = {
    ...view,
    run: {
      ...view.run,
      stops: [
        first!,
        { ...d1045!, canArrive: true, canDeliver: true, requiresCode: false },
        { ...d1042!, canArrive: false, canDeliver: false },
      ],
    },
  };
  const serverNews = { ...view, serverNow: "2026-09-18T22:59:00.000Z" };
  let reads = 0;
  const h = await mount({
    view,
    api: {
      fetchRun: async () =>
        structuredClone([view, serverNews, reordered][Math.min(reads++, 2)]!),
    },
  });
  const proto = h.window.HTMLElement.prototype;
  let focusCalls = 0;
  let scrolled = 0;
  const focus = proto.focus;
  try {
    // 1) O foco num controle que SOBREVIVE a leitura: nada o toca.
    const tab = h.root.querySelector('[data-tab="hoje"]') as HTMLElement;
    tab.focus();
    proto.focus = function (this: HTMLElement, options?: FocusOptions) {
      focusCalls++;
      return focus.call(this, options);
    };
    proto.scrollIntoView = () => {
      scrolled++;
    };
    await h.app.refresh();
    assert.equal(h.window.document.activeElement, tab);
    assert.equal(focusCalls, 0, "nenhum focus() numa mudanca de fundo");
    assert.equal(scrolled, 0);
    assert.deepEqual(h.scrolls, [], "nenhum scrollTo");
    // 2) O foco no "Cheguei no local" da 1042 (o botao preso embaixo, no
    // desenho v2), e a fila muda por baixo: o botao da 1042 some e nasce o da
    // 1045 no mesmo lugar. O foco NAO pode cair no "Cheguei" da 1045.
    (
      h.root.querySelector(
        '[data-action="arrive"][data-id="del-1042"]',
      ) as HTMLElement
    ).focus();
    await h.app.refresh();
    const active = h.window.document.activeElement as HTMLElement | null;
    assert.notEqual(
      active?.getAttribute("data-id"),
      "del-1045",
      `o foco caiu no controle de outra parada: ${active?.outerHTML.slice(0, 120)}`,
    );
    assert.equal(
      active?.closest("[data-stop]")?.getAttribute("data-stop"),
      "del-1042",
      "o foco fica com a parada em que ele estava",
    );
    assert.equal(scrolled, 0, "nenhum scroll para a parada nova");
    assert.deepEqual(h.scrolls, []);
  } finally {
    proto.focus = focus;
    h.close();
  }
});

/*
 * V3-SYN05 — A LOJA LIBERA O CODIGO ENQUANTO ELE DIGITA.
 *
 * Com a raiz inteira sendo trocada, a pagina SUSPENDIA a leitura de 60 s
 * enquanto o dedo estava no campo — e a liberacao da loja so aparecia quando
 * ele saisse dele. Com o redesenho localizado a suspensao sai: a leitura de
 * rotina passa, o campo continua o mesmo enquanto a parada pedir codigo, e a
 * porta avanca para o passo seguinte assim que a loja libera.
 */
test("V3-SYN05: a leitura de 60 s passa com o dedo no campo do codigo, sem perder o campo, e a liberacao da loja aparece", async () => {
  const pede = pedindoCodigo(noLocal(makeView()));
  const liberada = noLocal(makeView());
  let reads = 0;
  const h = await mount({
    view: pede,
    api: {
      fetchRun: async () => structuredClone(++reads <= 2 ? pede : liberada),
    },
  });
  try {
    h.door();
    const selector = 'input[data-action="code"][data-id="del-1042"]';
    const field = h.root.querySelector(selector) as HTMLInputElement;
    field.focus();
    field.value = "48";
    field.dispatchEvent(new h.window.Event("input", { bubbles: true }));
    field.setSelectionRange(2, 2);
    // Os 60 s passam com ele digitando: a leitura SAI, e o campo fica.
    h.interval(REFRESH_INTERVAL_MS);
    await tick();
    assert.equal(reads, 2, "a leitura de rotina nao espera ele sair do campo");
    assert.equal(h.root.querySelector(selector), field);
    assert.equal(h.window.document.activeElement, field);
    assert.equal(field.value, "48");
    assert.equal(field.selectionStart, 2);
    // A loja liberou: a proxima leitura troca o campo pelo passo seguinte
    // da porta (o pagamento desta parada).
    h.interval(REFRESH_INTERVAL_MS);
    await tick();
    assert.equal(reads, 3);
    assert.equal(h.root.querySelector(selector), null);
    assert.ok(
      h.root.querySelector('[data-action="pay-ok"][data-id="del-1042"]'),
    );
    assert.equal(h.app.state().codeDraft, null, "o rascunho sai com o campo");
    // O foco fica na porta da parada em que ele estava — nunca num botao, e
    // nunca no `body`.
    const focused = h.window.document.activeElement as HTMLElement | null;
    assert.equal(
      focused?.getAttribute("data-stop"),
      "del-1042",
      `foco fora da porta: ${focused?.outerHTML.slice(0, 80)}`,
    );
  } finally {
    h.close();
  }
});

/*
 * ENTREGAS V3 3.3 — O ENVELOPE V2, O INCERTO E A CONFERENCIA.
 *
 * O servidor destes casos e um duble com RECIBO: a chave de idempotencia que
 * ele ja viu devolve o desfecho gravado, sem gravar de novo — o comportamento
 * do kernel de verdade, provado do lado da API em
 * `courier-portal-commands.integration.spec.ts`. A view e a da API V3
 * (`sync`, `run.id`, `stop.attempt`), que e o que liga o envelope v2.
 */
const RUN_A = "5d7b3c2a-1f4e-4c8b-9a6d-2e1f0c9b8a71";
const RUN_B = "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b";
const UNCERTAIN =
  "Sem confirmação do envio. Ainda não sabemos se o restaurante recebeu.";
const DELIVERED_NEXT =
  "Entrega #D-1042 registrada. Próxima: #D-1045 · Pinheiros";
const STALE =
  "Esta entrega mudou (outra tentativa ou corrida). A tela foi atualizada.";

function v3(
  view: CourierRunView,
  revision = 10,
  runId = RUN_A,
  attempt = 1,
): CourierRunView {
  return {
    ...view,
    sync: { revision, channel: null },
    run: {
      ...view.run,
      id: runId,
      dispatchedAt: "2026-09-18T22:30:00.000Z",
      legacy: false,
      stops: view.run.stops.map((stop) => ({
        ...stop,
        attempt: { runId, no: attempt },
      })),
    },
  };
}

type Sent = { key: string; body: string | null | undefined; payload: unknown };

const unsettledText = (root: HTMLElement) =>
  root.querySelector(".crun-unsettled span")?.textContent ?? null;
const announced = (root: HTMLElement) =>
  root.querySelector('[role="status"][data-key="announce"]')?.textContent;
const activeStop = (root: HTMLElement) =>
  root
    .querySelector('.crun-stop[data-state="active"]')
    ?.getAttribute("data-stop");
/** A porta aberta (Portal v2): de qual parada ela e — nada adianta sem desfecho. */
const doorOf = (root: HTMLElement) =>
  root.querySelector(".crun-door")?.getAttribute("data-stop");

test("V3-CMD01: o Entreguei commitou e a resposta se perdeu — 'Sem confirmacao', e o Conferir envio leva a MESMA chave e o MESMO corpo e confirma", async () => {
  const before = v3(noLocal(makeView()));
  const after = v3(deliveredFirstStop(makeView()), 11);
  // O servidor: a primeira chamada GRAVA e a resposta se perde no caminho (o
  // celular estoura a espera); a mesma chave depois devolve o recibo.
  const server = { facts: 0, receipts: new Map<string, CourierRunView>() };
  const sent: Sent[] = [];
  let reads = 0;
  const h = await mount({
    view: before,
    api: {
      fetchRun: async () => {
        reads += 1;
        return structuredClone(server.facts > 0 ? after : before);
      },
      reportDelivered: async (_token, _id, declaration, deps) => {
        const key = deps?.idempotencyKey ?? "";
        sent.push({ key, body: deps?.body, payload: declaration });
        const receipt = server.receipts.get(key);
        if (receipt)
          return {
            ...structuredClone(receipt),
            command: {
              outcome: "replayed",
              target: { deliveryId: "del-1042", runId: RUN_A, attempt: 1 },
            },
          };
        server.facts += 1;
        server.receipts.set(key, after);
        throw new CourierRunError("network", 0);
      },
    },
  });
  try {
    const deliver = '[data-action="deliver"][data-id="del-1042"]';
    h.toDeliver();
    h.click(deliver);
    await tick();
    assert.equal(server.facts, 1, "o servidor gravou");
    // A tela NAO sabe — e diz isso, na porta, sem mentir para nenhum lado.
    assert.equal(unsettledText(h.root), UNCERTAIN);
    assert.equal(announced(h.root), UNCERTAIN);
    assert.doesNotMatch(h.root.textContent ?? "", /Não foi registrado/);
    assert.ok(h.root.querySelector(`${deliver}[disabled]`), "Entreguei trava");
    assert.equal(doorOf(h.root), "del-1042", "nada adiantado");
    assert.equal(h.app.state().celebrate, null, "nenhuma festa sem desfecho");
    // O envelope v2: chave da intencao, corpo com a tentativa.
    assert.match(
      sent[0]!.key,
      new RegExp(
        `^courier\\.v2\\.deliver\\.${RUN_A}\\.del-1042\\.1\\.[0-9a-f]{32}$`,
      ),
    );
    assert.deepEqual(JSON.parse(sent[0]!.body!), { runId: RUN_A, attempt: 1 });

    // "Conferir envio" — tocado duas vezes: sai UM reenvio, identico.
    h.click('[data-action="reconcile"]');
    h.click('[data-action="reconcile"]');
    await tick();
    assert.equal(sent.length, 2);
    assert.equal(sent[1]!.key, sent[0]!.key, "a mesma chave");
    assert.equal(sent[1]!.body, sent[0]!.body, "os mesmos bytes");
    assert.equal(server.facts, 1, "efeito unico");
    // Confirmado pelo recibo: a porta fecha e a parada seguinte e a da vez.
    assert.equal(h.root.querySelector(".crun-unsettled"), null);
    assert.equal(doorOf(h.root), undefined);
    assert.equal(activeStop(h.root), "del-1045");
    assert.equal(announced(h.root), DELIVERED_NEXT);
    assert.equal(h.app.state().celebrate?.title, "Entrega concluída");
    assert.deepEqual(h.app.state().commands, []);
    assert.equal(reads, 1, "o recibo resolveu, sem leitura a mais");
    // O envelope nunca foi para o aparelho: so a filial fica guardada.
    assert.deepEqual([...h.stored.keys()], ["courier:branch:v1"]);
  } finally {
    h.close();
  }
});

test("V3-CMD02 (reenvio): a MESMA intencao, reenviada ate dar certo, e sempre a mesma chave e o mesmo corpo — e nenhum toque cria outra por cima", async () => {
  const before = withPayment(v3(noLocal(makeView())), "del-1042", {
    method: "UNKNOWN",
  });
  const after = v3(deliveredFirstStop(makeView()), 11);
  const sent: Sent[] = [];
  let failures = 3;
  const h = await mount({
    view: before,
    api: {
      reportDelivered: async (_token, _id, declaration, deps) => {
        sent.push({
          key: deps?.idempotencyKey ?? "",
          body: deps?.body,
          payload: declaration,
        });
        if (failures-- > 0) throw new CourierRunError("unavailable", 503);
        return structuredClone(after);
      },
    },
  });
  try {
    const deliver = '[data-action="deliver"][data-id="del-1042"]';
    h.door();
    h.click('[data-action="declare"][data-method="PIX_EXTERNAL"]');
    h.click('[data-action="pay-ok"][data-id="del-1042"]');
    h.click(deliver);
    await tick();
    assert.equal(
      unsettledText(h.root),
      UNCERTAIN,
      "503 nao prova que nao gravou",
    );
    // Mudar de ideia depois do toque nao muda o que esta em voo: o seletor
    // ficou no passo anterior, e a porta segue no "Entreguei" travado. E um
    // toque que escape do `disabled` nao vira outra intencao.
    assert.equal(h.root.querySelector('[data-action="declare"]'), null);
    assert.equal(h.root.querySelector('[data-action="pay-ok"]'), null);
    const stale = h.root.querySelector(deliver) as HTMLElement;
    stale.removeAttribute("disabled");
    stale.dispatchEvent(new h.window.MouseEvent("click", { bubbles: true }));
    await tick();
    assert.equal(sent.length, 1);
    for (let round = 0; round < 3; round += 1) {
      h.click('[data-action="reconcile"]');
      await tick();
    }
    assert.equal(sent.length, 4);
    assert.equal(new Set(sent.map((call) => call.key)).size, 1);
    assert.equal(new Set(sent.map((call) => call.body)).size, 1);
    assert.deepEqual(JSON.parse(sent[0]!.body!), {
      runId: RUN_A,
      attempt: 1,
      paymentMethod: "PIX_EXTERNAL",
    });
    assert.equal(activeStop(h.root), "del-1045");
  } finally {
    h.close();
  }
});

test("V3-CMD05: o codigo errado reenviado (mesma intencao) recebe a MESMA recusa sem gastar tentativa; um gesto novo e outra chave", async () => {
  const view = v3(pedindoCodigo(noLocal(makeView())));
  // O servidor: conta a tentativa na primeira vez que ve a chave e guarda a
  // recusa no recibo; a primeira resposta se perde na rede.
  const server = {
    attempts: 0,
    receipts: new Map<string, CourierRunError>(),
    dropNext: true,
  };
  const sent: Sent[] = [];
  const h = await mount({
    view,
    api: {
      verifyDeliveryCode: async (_token, _id, code, deps) => {
        const key = deps?.idempotencyKey ?? "";
        sent.push({ key, body: deps?.body, payload: code });
        const known = server.receipts.get(key);
        if (known) throw known;
        server.attempts += 1;
        const refusal = new CourierRunError(
          "other",
          400,
          null,
          "DELIVERY_CODE_WRONG",
          5 - server.attempts,
        );
        server.receipts.set(key, refusal);
        if (server.dropNext) {
          server.dropNext = false;
          throw new CourierRunError("network", 0);
        }
        throw refusal;
      },
    },
  });
  const field = () =>
    h.root.querySelector(
      'input[data-action="code"][data-id="del-1042"]',
    ) as HTMLInputElement;
  const type = (value: string) => {
    field().value = value;
    field().dispatchEvent(new h.window.Event("input", { bubbles: true }));
  };
  const submit = () =>
    h.root
      .querySelector("form[data-code]")!
      .dispatchEvent(
        new h.window.Event("submit", { bubbles: true, cancelable: true }),
      );
  const refusal = () => h.root.querySelector(".crun-code__err")?.textContent;
  try {
    h.door(); // a porta abre no passo do codigo
    type("111111");
    submit();
    await tick();
    // Sem resposta: o campo trava mostrando o que FOI enviado.
    assert.equal(unsettledText(h.root), UNCERTAIN);
    assert.equal(field().disabled, true);
    assert.equal(field().value, "111111");
    assert.equal(refusal(), "", "nao se sabe se estava errado");

    // A conferencia reenvia a MESMA intencao: a MESMA recusa, do recibo.
    h.click('[data-action="reconcile"]');
    await tick();
    assert.equal(sent.length, 2);
    assert.equal(sent[1]!.key, sent[0]!.key);
    assert.equal(sent[1]!.body, sent[0]!.body);
    assert.equal(server.attempts, 1, "o reenvio nao gastou outra tentativa");
    assert.equal(refusal(), "Código errado. Restam 4 tentativas.");
    assert.equal(field().disabled, false);
    assert.equal(field().value, "", "quem errou redigita");

    // Um GESTO NOVO e outra intencao: chave nova, tentativa nova — o erro
    // novo nao fica preso no recibo antigo.
    type("222222");
    submit();
    await tick();
    assert.equal(sent.length, 3);
    assert.notEqual(sent[2]!.key, sent[0]!.key);
    assert.match(
      sent[2]!.key,
      new RegExp(
        `^courier\\.v2\\.code\\.${RUN_A}\\.del-1042\\.1\\.[0-9a-f]{32}$`,
      ),
    );
    assert.deepEqual(JSON.parse(sent[2]!.body!), {
      runId: RUN_A,
      attempt: 1,
      code: "222222",
    });
    assert.equal(server.attempts, 2);
    assert.equal(refusal(), "Código errado. Restam 3 tentativas.");
    // O codigo nunca sai da memoria da aba: nem aparelho, nem URL, nem chave.
    assert.doesNotMatch([...h.stored.values()].join(" "), /111111|222222/);
    assert.doesNotMatch(h.window.location.href, /111111|222222/);
    for (const call of sent) assert.doesNotMatch(call.key, /111111|222222/);
  } finally {
    h.close();
  }
});

test("V3-CMD06: digitar (ou colar) os seis digitos nao confere nem entrega nada — so o gesto explicito", async () => {
  const view = v3(pedindoCodigo(noLocal(makeView())));
  // O codigo aceito: o servidor tira o pedido de codigo daquela parada.
  const accepted = v3(noLocal(makeView()));
  const codes: string[] = [];
  let delivers = 0;
  const h = await mount({
    view,
    api: {
      verifyDeliveryCode: async (_token, _id, code) => {
        codes.push(code);
        return structuredClone(accepted);
      },
      reportDelivered: async () => {
        delivers += 1;
        return structuredClone(view);
      },
    },
  });
  try {
    h.door();
    const field = h.root.querySelector(
      'input[data-action="code"][data-id="del-1042"]',
    ) as HTMLInputElement;
    const go = '[data-action="code-go"][data-id="del-1042"]';
    for (const typed of ["4", "48", "482", "4829", "48291"]) {
      field.value = typed;
      field.dispatchEvent(new h.window.Event("input", { bubbles: true }));
    }
    // Menos de seis digitos: o "Conferir codigo" fica cinza e o toque nele
    // diz o que falta — e nada sai.
    assert.equal(
      h.root.querySelector(go)?.getAttribute("aria-disabled"),
      "true",
    );
    h.click(go);
    await tick();
    assert.deepEqual(codes, [], "cinco digitos nunca saem");
    assert.equal(h.app.state().toast?.title, "Falta um passo");
    for (const typed of ["482915", "482 915"]) {
      field.value = typed;
      field.dispatchEvent(new h.window.Event("input", { bubbles: true }));
    }
    // O tempo passa, a aba volta, a recarga roda: nada sai.
    h.interval(REFRESH_INTERVAL_MS);
    h.window.dispatchEvent(new h.window.Event("focus"));
    h.window.document.dispatchEvent(new h.window.Event("visibilitychange"));
    await tick();
    await tick();
    assert.equal(field.value, "482915");
    assert.deepEqual(codes, [], "o sexto digito nao confere sozinho");
    assert.equal(delivers, 0, "e muito menos entrega");
    assert.deepEqual(h.app.state().commands, []);
    assert.equal(
      h.root.querySelector(go)?.hasAttribute("aria-disabled"),
      false,
    );
    // So o gesto explicito ("Conferir codigo"/Enter) manda — o codigo
    // SOZINHO; conferir nao entrega.
    h.click(go);
    await tick();
    assert.deepEqual(codes, ["482915"]);
    assert.equal(delivers, 0);
    // Aceito, a porta passa ao pagamento: a entrega e um gesto adiante.
    assert.equal(h.root.querySelector('input[data-action="code"]'), null);
    assert.ok(
      h.root.querySelector('[data-action="pay-ok"][data-id="del-1042"]'),
    );
    assert.equal(h.app.state().toast?.title, "Código correto");
    assert.equal(delivers, 0);
  } finally {
    h.close();
  }
});

test("conferencia por observacao: a leitura da volta ao foco ja mostra o Entreguei na mesma tentativa — confirmado sem reenviar, anunciado uma vez", async () => {
  const before = v3(noLocal(makeView()));
  const after = v3(deliveredFirstStop(makeView()), 11);
  let delivers = 0;
  let committed = false;
  const h = await mount({
    view: before,
    api: {
      fetchRun: async () => structuredClone(committed ? after : before),
      reportDelivered: async () => {
        delivers += 1;
        committed = true;
        throw new CourierRunError("network", 0);
      },
    },
  });
  try {
    h.toDeliver();
    h.click('[data-action="deliver"][data-id="del-1042"]');
    await tick();
    assert.equal(unsettledText(h.root), UNCERTAIN);
    const announcer = h.root.querySelector('[data-key="announce"]')!;
    const changes: MutationRecord[] = [];
    const watcher = new h.window.MutationObserver((records: MutationRecord[]) =>
      changes.push(...records),
    );
    watcher.observe(announcer, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    // Ele volta para a pagina: a leitura mostra o efeito na MESMA tentativa.
    h.window.dispatchEvent(new h.window.Event("focus"));
    await tick();
    await tick();
    assert.equal(delivers, 1, "nada foi reenviado");
    assert.deepEqual(h.app.state().commands, []);
    assert.equal(h.root.querySelector(".crun-unsettled"), null);
    assert.equal(activeStop(h.root), "del-1045");
    assert.equal(announced(h.root), DELIVERED_NEXT);
    // A leitura seguinte (a mesma verdade) nao repete o desfecho.
    h.interval(REFRESH_INTERVAL_MS);
    await tick();
    await tick();
    watcher.disconnect();
    assert.equal(changes.length, 1, "um desfecho, um anuncio");
  } finally {
    h.close();
  }
});

test("conferencia com a entrega ja em OUTRA tentativa: recusado sem reenviar, a tela diz por que, e o toque novo e da tentativa nova", async () => {
  const before = v3(noLocal(makeView()));
  const again = v3(noLocal(makeView()), 11, RUN_B, 2);
  let moved = false;
  const sent: Sent[] = [];
  const h = await mount({
    view: before,
    api: {
      fetchRun: async () => structuredClone(moved ? again : before),
      reportDelivered: async (_token, _id, declaration, deps) => {
        sent.push({
          key: deps?.idempotencyKey ?? "",
          body: deps?.body,
          payload: declaration,
        });
        throw new CourierRunError("network", 0);
      },
    },
  });
  try {
    const deliver = '[data-action="deliver"][data-id="del-1042"]';
    h.toDeliver();
    h.click(deliver);
    await tick();
    assert.equal(unsettledText(h.root), UNCERTAIN);
    // A loja tirou a entrega da corrida e despachou de novo (tentativa 2).
    moved = true;
    h.window.document.dispatchEvent(new h.window.Event("visibilitychange"));
    await tick();
    await tick();
    assert.equal(sent.length, 1, "a intencao velha nao sai de novo");
    assert.deepEqual(h.app.state().commands, []);
    // A porta era da corrida anterior: fecha, e a tela diz por que.
    assert.equal(h.app.state().screen, null);
    assert.equal(h.root.querySelector(".crun-door"), null);
    assert.equal(
      h.root.querySelector(".crun-banner")?.textContent?.includes(STALE),
      true,
    );
    assert.equal(announced(h.root), STALE);
    // O gesto novo e da tentativa NOVA: o pagamento confirmado era da
    // tentativa velha, e a porta reabre no passo dele.
    assert.equal(h.app.state().doorPaid, null);
    h.click('.crun-dock [data-action="door"][data-id="del-1042"]');
    h.click('[data-action="pay-ok"][data-id="del-1042"]');
    assert.ok(h.root.querySelector(`${deliver}:not([disabled])`));
    h.click(deliver);
    await tick();
    assert.match(
      sent[1]!.key,
      new RegExp(`^courier\\.v2\\.deliver\\.${RUN_B}\\.del-1042\\.2\\.`),
    );
  } finally {
    h.close();
  }

  // O servidor e quem descobre (a view ainda nao sabia): 409 da tentativa
  // velha no reenvio — recusado, relido, e nada mais sai.
  let reads = 0;
  let calls = 0;
  const g = await mount({
    view: before,
    api: {
      fetchRun: async () => {
        reads += 1;
        return structuredClone(reads > 1 ? again : before);
      },
      reportDelivered: async () => {
        calls += 1;
        throw calls === 1
          ? new CourierRunError("network", 0)
          : new CourierRunError(
              "conflict",
              409,
              null,
              "COURIER_STOP_ATTEMPT_STALE",
            );
      },
    },
  });
  try {
    g.toDeliver();
    g.click('[data-action="deliver"][data-id="del-1042"]');
    await tick();
    g.click('[data-action="reconcile"]');
    await tick();
    await tick();
    assert.equal(calls, 2);
    assert.equal(reads, 2, "a recusa da tentativa velha rele a rota");
    assert.deepEqual(g.app.state().commands, []);
    assert.equal(announced(g.root), STALE);
  } finally {
    g.close();
  }
});

test("conferencia com o kernel ainda segurando o envio: 1, 2, 4 e 8 s entre cinco envios, 'Conferindo…' no meio, e volta a incerto", async () => {
  const before = v3(noLocal(makeView()));
  const waits: number[] = [];
  const gates: Array<{ resolve: (value: void) => void }> = [];
  let calls = 0;
  const keys = new Set<string>();
  const h = await mount({
    view: before,
    wait: (ms) => {
      waits.push(ms);
      const gate = deferred<void>();
      gates.push(gate);
      return gate.promise;
    },
    api: {
      reportDelivered: async (_token, _id, _declaration, deps) => {
        calls += 1;
        keys.add(deps?.idempotencyKey ?? "");
        throw new CourierRunError(
          "conflict",
          409,
          null,
          "IDEMPOTENCY_COMMAND_PENDING",
        );
      },
    },
  });
  try {
    h.toDeliver();
    h.click('[data-action="deliver"][data-id="del-1042"]');
    await tick();
    // PENDING no primeiro envio: incerto, nunca recusa.
    assert.equal(unsettledText(h.root), UNCERTAIN);
    h.click('[data-action="reconcile"]');
    await tick();
    // Esperando o primeiro intervalo: a faixa diz que esta conferindo.
    assert.deepEqual(waits, [1_000]);
    assert.equal(unsettledText(h.root), "Conferindo com o restaurante…");
    assert.ok(h.root.querySelector('[data-action="reconcile"][disabled]'));
    for (let index = 0; index < 4; index += 1) {
      gates[index]!.resolve();
      await tick();
    }
    assert.deepEqual(waits, [1_000, 2_000, 4_000, 8_000]);
    assert.equal(calls, 6, "o toque e cinco envios da conferencia");
    assert.equal(keys.size, 1, "todos com a mesma chave");
    assert.equal(h.app.state().commands[0]?.phase, "uncertain");
    assert.equal(unsettledText(h.root), UNCERTAIN);
    assert.ok(
      h.root.querySelector('[data-action="reconcile"]:not([disabled])'),
    );
  } finally {
    h.close();
  }
});

/* ── Entregas V3 3.6: o canal de mudanças ───────────────────────────────── */

/** O relogio dos laços do canal: o tempo anda so quando o teste manda. */
function syncClock() {
  let now = 0;
  let id = 0;
  const timers = new Map<number, { at: number; handler: () => void }>();
  return {
    now: () => now,
    random: () => 0.5,
    setTimeout(handler: () => void, ms: number) {
      const key = ++id;
      timers.set(key, { at: now + ms, handler });
      return key;
    },
    clearTimeout(handle: unknown) {
      timers.delete(handle as number);
    },
    pending: () => [...timers.values()].map((timer) => timer.at - now),
    async advance(ms: number) {
      const target = now + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= target)
          .sort(([, a], [, b]) => a.at - b.at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].handler();
        await tick();
      }
      now = target;
      await tick();
    },
  };
}

/** O servidor do canal: cada pergunta fica pendurada ate o teste responder. */
function changesServer() {
  type Call = {
    after: number;
    settled: boolean;
    resolve(revision: number): void;
    reject(error: Error): void;
  };
  const calls: Call[] = [];
  const fetchChanges: NonNullable<
    NonNullable<CourierAppDeps["api"]>["fetchChanges"]
  > = (_token, after, deps = {}) =>
    new Promise((resolve, reject) => {
      const call: Call = {
        after,
        settled: false,
        resolve(revision) {
          if (call.settled) return;
          call.settled = true;
          resolve({ revision, serverNow: "2026-09-18T22:58:00.000Z" });
        },
        reject(error) {
          if (call.settled) return;
          call.settled = true;
          reject(error);
        },
      };
      calls.push(call);
      // Abortado pelo aparelho: o fetch de verdade falha como rede.
      deps.signal?.addEventListener("abort", () =>
        call.reject(new CourierRunError("network", 0)),
      );
    });
  return {
    calls,
    fetchChanges,
    open: () => calls.filter((call) => !call.settled),
  };
}

function channelView(
  revision: number,
  change: (view: CourierRunView) => CourierRunView = (view) => view,
): CourierRunView {
  return change({ ...makeView(), sync: { revision, channel: "changes-v1" } });
}

const arrived1042 = (view: CourierRunView): CourierRunView => ({
  ...view,
  run: {
    ...view.run,
    stops: view.run.stops.map((stop) =>
      stop.deliveryId === "del-1042"
        ? { ...stop, arrivedAt: view.serverNow, canArrive: false }
        : stop,
    ),
  },
});

function pageshow(window: Window, persisted: boolean): Event {
  const event = new window.Event("pageshow");
  Object.defineProperty(event, "persisted", { value: persisted });
  return event;
}

/*
 * A conexao colada no nome (desenho v2): " · ao vivo", " · reconectando…",
 * " · atualizado há N min". O separador e da composicao, nao do estado.
 */
const conn = (root: HTMLElement) =>
  root.querySelector('[data-key="conn"]')?.textContent?.replace(/^ · /, "") ??
  null;

test("V3-SYN04: a mudanca entre a leitura e a escuta volta pelo cursor — o canal pergunta com a revisao da tela e a tela le a nova", async () => {
  const clock = syncClock();
  const server = changesServer();
  let serverRevision = 10;
  let reads = 0;
  const h = await mount({
    view: channelView(10),
    api: {
      fetchRun: async () => {
        reads += 1;
        return structuredClone(
          serverRevision === 10
            ? channelView(10)
            : channelView(11, arrived1042),
        );
      },
      fetchChanges: server.fetchChanges,
    },
    syncTimers: clock,
  });
  try {
    // A leitura da montagem mostrou a 10; a loja mexeu (11) antes de o canal
    // abrir. O cursor e a revisao DA TELA: o servidor responde na hora.
    serverRevision = 11;
    assert.deepEqual(
      server.calls.map((call) => call.after),
      [10],
    );
    assert.equal(
      h.root
        .querySelector('.crun-stop[data-stop="del-1042"]')
        ?.getAttribute("data-state"),
      "active",
    );
    server.calls[0]!.resolve(11);
    await tick();
    await tick();
    assert.equal(reads, 2, "o aviso virou UMA leitura");
    assert.equal(h.app.state().sync.revision, 11);
    assert.equal(
      h.root
        .querySelector('.crun-stop[data-stop="del-1042"]')
        ?.getAttribute("data-state"),
      "arrived",
    );
    // A pergunta seguinte ja vai com a revisao nova.
    assert.deepEqual(
      server.calls.map((call) => call.after),
      [10, 11],
    );
    assert.equal(conn(h.root), "ao vivo");
    // Com o canal de pe, a recarga de 60 s nao le por conta propria.
    h.interval(REFRESH_INTERVAL_MS);
    await tick();
    assert.equal(reads, 2);
  } finally {
    h.close();
  }
});

test("V3-SYN07: 404 do canal — a pagina vira Vencido, a rota some, e nenhuma chamada sai depois", async () => {
  const clock = syncClock();
  const server = changesServer();
  let revoked = false;
  let reads = 0;
  const h = await mount({
    view: channelView(10),
    api: {
      fetchRun: async () => {
        reads += 1;
        if (revoked) throw new CourierRunError("gone", 404);
        return structuredClone(channelView(10));
      },
      fetchChanges: server.fetchChanges,
    },
    syncTimers: clock,
  });
  try {
    assert.ok(h.root.textContent?.includes("Rafael Guimarães"));
    // Revogado com o pedido segurado: o servidor responde o 404 do guard.
    revoked = true;
    server.calls[0]!.reject(new CourierRunError("gone", 404));
    await tick();
    await tick();
    assert.equal(h.app.state().phase, "gone");
    assert.equal(h.app.state().view, null);
    for (const pii of ["Rafael Guimarães", "Rua Harmonia", "Marina Lopes"])
      assert.ok(!h.root.textContent?.includes(pii), pii);
    const before = { reads, changes: server.calls.length };
    await clock.advance(180_000);
    h.interval(REFRESH_INTERVAL_MS);
    h.window.dispatchEvent(new h.window.Event("focus"));
    h.window.document.dispatchEvent(new h.window.Event("visibilitychange"));
    h.window.dispatchEvent(pageshow(h.window, true));
    await tick();
    assert.deepEqual({ reads, changes: server.calls.length }, before);
    assert.deepEqual(clock.pending(), []);
  } finally {
    h.close();
  }
});

test("V3-SYN08: depois do Vencido, a leitura que o canal acordou chega atrasada e nada dela reaparece", async () => {
  const clock = syncClock();
  const server = changesServer();
  const late = deferred<CourierRunView>();
  let reads = 0;
  const h = await mount({
    view: channelView(10),
    api: {
      fetchRun: async () => {
        reads += 1;
        return reads === 1 ? structuredClone(channelView(10)) : late.promise;
      },
      fetchChanges: server.fetchChanges,
      reportArrived: async () => {
        throw new CourierRunError("gone", 404);
      },
    },
    syncTimers: clock,
  });
  try {
    server.calls[0]!.resolve(11);
    await tick();
    assert.equal(reads, 2, "a leitura acordada pelo canal esta em voo");
    // O link morre por outro caminho (o toque recebe o 404).
    h.click('[data-action="arrive"][data-id="del-1042"]');
    await tick();
    await tick();
    assert.equal(h.app.state().phase, "gone");
    // A resposta atrasada chega: nada volta.
    late.resolve(structuredClone(channelView(12, arrived1042)));
    await tick();
    await tick();
    assert.equal(h.app.state().phase, "gone");
    assert.equal(h.app.state().view, null);
    assert.ok(!h.root.textContent?.includes("Rafael Guimarães"));
    assert.equal(server.open().length, 0, "e o canal esta parado");
    const calls = server.calls.length;
    await clock.advance(120_000);
    assert.equal(server.calls.length, calls);
  } finally {
    h.close();
  }
  // Desmontada com o canal segurado, a resposta tambem nao mexe em nada.
  const other = changesServer();
  const g = await mount({
    view: channelView(10),
    api: { fetchChanges: other.fetchChanges },
    syncTimers: syncClock(),
  });
  const pendurado = other.calls[0]!;
  g.close();
  assert.equal(pendurado.settled, true, "desmontar aborta o pedido");
  assert.equal(other.calls.length, 1);
});

test("V3-SYN12: volta do Maps/Waze e bfcache repetidos — exatamente UM long-poll em voo; pagehide aborta e para os relogios", async () => {
  const clock = syncClock();
  const server = changesServer();
  const h = await mount({
    view: channelView(10),
    api: { fetchChanges: server.fetchChanges },
    syncTimers: clock,
  });
  try {
    assert.equal(server.open().length, 1);
    // Sem pagehide no meio: pageshow, foco e aba visivel repetidos.
    for (let index = 0; index < 3; index += 1)
      h.window.dispatchEvent(pageshow(h.window, true));
    h.window.document.dispatchEvent(new h.window.Event("visibilitychange"));
    h.window.dispatchEvent(new h.window.Event("focus"));
    await tick();
    await tick();
    assert.equal(server.open().length, 1);
    // Foi para o Waze: o pedido segurado e abortado e nada fica marcado.
    h.window.dispatchEvent(new h.window.Event("pagehide"));
    await tick();
    assert.equal(server.open().length, 0);
    assert.deepEqual(clock.pending(), []);
    // Voltou do bfcache — varias vezes: um laco so.
    for (let index = 0; index < 4; index += 1)
      h.window.dispatchEvent(pageshow(h.window, true));
    await tick();
    await tick();
    assert.equal(server.open().length, 1);
    // O pageshow de uma carga normal nao religa nada.
    h.window.dispatchEvent(new h.window.Event("pagehide"));
    await tick();
    h.window.dispatchEvent(pageshow(h.window, false));
    await tick();
    assert.equal(server.open().length, 0);
  } finally {
    h.close();
  }
});

test("canal caido: 'reconectando…' no recuo, depois leitura periodica com 'atualizado há N min', e de volta 'ao vivo'", async () => {
  const clock = syncClock();
  const server = changesServer();
  let perf = 1000;
  let reads = 0;
  const h = await mount({
    view: channelView(10),
    api: {
      fetchRun: async () => {
        reads += 1;
        return structuredClone(channelView(10));
      },
      fetchChanges: server.fetchChanges,
    },
    syncTimers: clock,
    now: () => perf,
  });
  const network = () => new CourierRunError("network", 0);
  try {
    // A vista acabou de chegar; o canal ainda nao respondeu.
    assert.equal(conn(h.root), "atualizado agora");
    server.calls[0]!.reject(network());
    await tick();
    assert.equal(conn(h.root), "reconectando…");
    assert.deepEqual(clock.pending(), [1_000]);
    await clock.advance(1_000);
    server.calls[1]!.reject(network());
    await tick();
    assert.deepEqual(clock.pending(), [1_500]);
    await clock.advance(1_500);
    // A terceira falha: leitura periodica. A ultima leitura foi ha 3 min.
    perf += 3 * 60_000;
    server.calls[2]!.reject(network());
    await tick();
    assert.equal(h.app.state().sync.connection, "polling");
    assert.equal(conn(h.root), "atualizado há 3 min");
    const before = reads;
    await clock.advance(15_000);
    assert.equal(reads, before + 1);
    assert.equal(conn(h.root), "atualizado agora");
    await clock.advance(22_500);
    assert.equal(reads, before + 2);
    assert.equal(server.calls.length, 3, "o canal espera o minuto");
    await clock.advance(33_750);
    assert.equal(reads, before + 3);
    // Um minuto depois da ultima tentativa, o canal de novo — e ele voltou.
    assert.equal(server.calls.length, 4);
    server.calls[3]!.resolve(10);
    await tick();
    assert.equal(conn(h.root), "ao vivo");
    assert.equal(server.open().length, 1);
  } finally {
    h.close();
  }
});

test("aba escondida pausa o canal: o pedido segurado e abortado, nada sai escondido, e a volta rele e religa", async () => {
  const clock = syncClock();
  const server = changesServer();
  let reads = 0;
  let hidden = false;
  const h = await mount({
    view: channelView(10),
    api: {
      fetchRun: async () => {
        reads += 1;
        return structuredClone(channelView(10));
      },
      fetchChanges: server.fetchChanges,
    },
    syncTimers: clock,
  });
  Object.defineProperty(h.window.document, "visibilityState", {
    configurable: true,
    get: () => (hidden ? "hidden" : "visible"),
  });
  try {
    assert.equal(server.open().length, 1);
    hidden = true;
    h.window.document.dispatchEvent(new h.window.Event("visibilitychange"));
    await tick();
    assert.equal(server.open().length, 0);
    const calls = server.calls.length;
    const readsHidden = reads;
    await clock.advance(180_000);
    h.interval(REFRESH_INTERVAL_MS);
    h.window.dispatchEvent(new h.window.Event("focus"));
    h.window.dispatchEvent(pageshow(h.window, true));
    await tick();
    assert.equal(server.calls.length, calls, "nenhum pedido escondido");
    assert.equal(reads, readsHidden, "nenhuma leitura escondida");
    hidden = false;
    h.window.document.dispatchEvent(new h.window.Event("visibilitychange"));
    await tick();
    await tick();
    assert.equal(reads, readsHidden + 1);
    assert.equal(server.open().length, 1);
  } finally {
    h.close();
  }
});

test("API sem canal (sem sync.channel): o canal nunca liga, e a recarga de 60 s continua", async () => {
  for (const view of [
    // A API de hoje: revisao sem canal anunciado.
    { ...makeView(), sync: { revision: 10, channel: null } },
    // A API anterior a revisao.
    makeView(),
  ] as CourierRunView[]) {
    const server = changesServer();
    let reads = 0;
    const h = await mount({
      view,
      api: {
        fetchRun: async () => {
          reads += 1;
          return structuredClone(view);
        },
        fetchChanges: server.fetchChanges,
      },
      syncTimers: syncClock(),
    });
    try {
      h.window.dispatchEvent(pageshow(h.window, true));
      h.window.document.dispatchEvent(new h.window.Event("visibilitychange"));
      h.window.dispatchEvent(new h.window.Event("focus"));
      await tick();
      assert.equal(server.calls.length, 0);
      const before = reads;
      h.interval(REFRESH_INTERVAL_MS);
      await tick();
      assert.equal(reads, before + 1);
      assert.equal(conn(h.root), "atualizado agora");
    } finally {
      h.close();
    }
  }
});

test("um aviso do canal rele a vista E confere o comando incerto — com a mesma chave, sem gesto novo", async () => {
  const clock = syncClock();
  const server = changesServer();
  const keys: Array<string | undefined> = [];
  const h = await mount({
    view: channelView(10, noLocal),
    api: {
      fetchRun: async () => structuredClone(channelView(10, noLocal)),
      fetchChanges: server.fetchChanges,
      reportDelivered: async (_token, _id, _declaration, deps) => {
        keys.push(deps?.idempotencyKey);
        if (keys.length === 1) throw new CourierRunError("network", 0);
        return structuredClone(
          channelView(11, (view) => ({
            ...view,
            run: {
              ...view.run,
              stops: view.run.stops.map((stop) =>
                stop.deliveryId === "del-1042"
                  ? {
                      ...stop,
                      status: "DELIVERED",
                      courierReportedDeliveredAt: view.serverNow,
                      canArrive: false,
                      canDeliver: false,
                    }
                  : stop,
              ),
            },
          })),
        );
      },
    },
    syncTimers: clock,
  });
  try {
    h.toDeliver();
    h.click('[data-action="deliver"][data-id="del-1042"]');
    await tick();
    assert.equal(h.app.state().commands[0]?.phase, "uncertain");
    // O canal acorda (o servidor ja gravou): leitura + conferencia.
    server.calls[0]!.resolve(11);
    await tick();
    await tick();
    await tick();
    assert.equal(keys.length, 2, "o MESMO envelope saiu de novo");
    assert.equal(keys[0], keys[1]);
    assert.deepEqual(h.app.state().commands, []);
    assert.equal(h.app.state().sync.revision, 11);
    assert.equal(
      h.root.querySelector('[role="status"][data-key="announce"]')?.textContent,
      "Entrega #D-1042 registrada. Próxima: #D-1045 · Pinheiros",
    );
  } finally {
    h.close();
  }
});

/*
 * A ROTA ATUALIZADA PELA LOJA, MONTADA (Entregas V3 5.7).
 *
 * A vista com uma revisao que o aparelho ainda nao carimbou manda o
 * "recebido" sozinho — sem toque — e o anunciador diz a frase uma vez. O
 * "Entendi" manda a ciencia e rele a view: o botao sai quando o servidor diz
 * que a ciencia existe, nunca antes. Nenhum dos dois trava "Cheguei".
 */
const PLAN_RUN = "7d1c9e4a-2b3f-4c5d-8e6f-7a8b9c0d1e2f";

function withPlan(
  view: CourierRunView,
  stamps: Partial<{ receivedAt: string; acknowledgedAt: string }> = {},
): CourierRunView {
  return {
    ...view,
    run: {
      ...view.run,
      id: PLAN_RUN,
      removedStops: [{ code: "#D-1043", goodsOnBoard: true }],
    },
    planUpdate: {
      runId: PLAN_RUN,
      revision: 2,
      appliedAt: "2026-09-18T23:10:00.000Z",
      ackRequired: true,
      receivedAt: stamps.receivedAt ?? null,
      acknowledgedAt: stamps.acknowledgedAt ?? null,
    },
  };
}

test("5.7: a revisao nova manda o recebido sozinho e e anunciada; carimbada, nada se repete", async () => {
  let current = withPlan(makeView());
  const stamps: string[] = [];
  const h = await mount({
    view: current,
    api: {
      fetchRun: async () => structuredClone(current),
      stampPlan: async (token, kind, plan) => {
        stamps.push(`${token}:${kind}:${plan.runId}:${plan.revision}`);
        current = withPlan(makeView(), {
          receivedAt: "2026-09-18T23:10:02.000Z",
        });
        return structuredClone(current);
      },
    },
  });
  try {
    await tick();
    assert.deepEqual(stamps, [`${TOKEN}:received:${PLAN_RUN}:2`]);
    assert.equal(
      h.root.querySelector('[role="status"][data-key="announce"]')?.textContent,
      "Rota atualizada pela loja.",
    );
    assert.ok(h.root.querySelector(`[data-key="plan:${PLAN_RUN}:2"]`));
    // "Cheguei" continua na parada ativa: a ciencia nunca e condicao.
    assert.ok(
      h.root.querySelector('[data-action="arrive"][data-id="del-1042"]'),
    );

    await h.app.refresh();
    await tick();
    assert.equal(
      stamps.length,
      1,
      "carimbada, a leitura seguinte nao manda outro",
    );
    assert.equal(
      h.root.querySelector('[role="status"][data-key="announce"]')?.textContent,
      "",
    );
  } finally {
    h.close();
  }
});

test("5.7: o recebido que falhou sai de novo na proxima leitura, com a MESMA revisao", async () => {
  const view = withPlan(makeView());
  const stamps: string[] = [];
  const h = await mount({
    view,
    api: {
      stampPlan: async (_token, kind, plan) => {
        stamps.push(`${kind}:${plan.revision}`);
        throw new CourierRunError("network", 0);
      },
    },
  });
  try {
    await tick();
    assert.deepEqual(stamps, ["received:2"]);
    // A falha nao vira aviso nem trava a tela.
    assert.equal(h.app.state().notice, null);
    await h.app.refresh();
    await tick();
    assert.deepEqual(stamps, ["received:2", "received:2"]);
  } finally {
    h.close();
  }
});

test("5.7: Entendi manda a ciencia da revisao e rele; o botao sai com a resposta do servidor", async () => {
  let current = withPlan(makeView(), {
    receivedAt: "2026-09-18T23:10:02.000Z",
  });
  const stamps: string[] = [];
  let reads = 0;
  const h = await mount({
    view: current,
    api: {
      fetchRun: async () => {
        reads += 1;
        return structuredClone(current);
      },
      stampPlan: async (_token, kind, plan) => {
        stamps.push(`${kind}:${plan.runId}:${plan.revision}`);
        current = withPlan(makeView(), {
          receivedAt: "2026-09-18T23:10:02.000Z",
          acknowledgedAt: "2026-09-18T23:11:00.000Z",
        });
        return structuredClone(current);
      },
    },
  });
  try {
    await tick();
    assert.deepEqual(stamps, [], "ja recebida: nenhum carimbo sozinho");
    const readsBefore = reads;
    h.click('[data-action="plan-ack"]');
    await tick();
    await tick();
    assert.deepEqual(stamps, [`ack:${PLAN_RUN}:2`]);
    assert.equal(
      reads,
      readsBefore + 1,
      "a ciencia e seguida de UMA releitura",
    );
    assert.equal(h.root.querySelector('[data-action="plan-ack"]'), null);
    assert.ok(h.root.querySelector(`[data-key="plan:${PLAN_RUN}:2"]`));
  } finally {
    h.close();
  }
});

test("5.7: Entendi que falhou rele assim mesmo e o botao continua", async () => {
  const view = withPlan(makeView(), { receivedAt: "2026-09-18T23:10:02.000Z" });
  let reads = 0;
  const h = await mount({
    view,
    api: {
      fetchRun: async () => {
        reads += 1;
        return structuredClone(view);
      },
      stampPlan: async () => {
        throw new CourierRunError("network", 0);
      },
    },
  });
  try {
    await tick();
    const readsBefore = reads;
    h.click('[data-action="plan-ack"]');
    await tick();
    await tick();
    assert.equal(reads, readsBefore + 1);
    assert.ok(h.root.querySelector('[data-action="plan-ack"]'));
  } finally {
    h.close();
  }
});

function gpsVisibility(h: Awaited<ReturnType<typeof mount>>, visible: boolean) {
  Object.defineProperty(h.window.document, "visibilityState", {
    configurable: true,
    value: visible ? "visible" : "hidden",
  });
  h.window.document.dispatchEvent(new h.window.Event("visibilitychange"));
}
function gpsOnline(h: Awaited<ReturnType<typeof mount>>, online: boolean) {
  Object.defineProperty(h.window.navigator, "onLine", {
    configurable: true,
    value: online,
  });
  h.window.dispatchEvent(new h.window.Event(online ? "online" : "offline"));
}

test("GPS visible/online resume is immediate, singleflight and does not create route-history consent", async () => {
  const reads: Parameters<GeolocationLike["getCurrentPosition"]>[0][] = [];
  let writes = 0;
  let historyChoices = 0;
  let perf = 10_000;
  const h = await mount({
    hash: "#posicao",
    savedPositionConsent: true,
    hidden: true,
    now: () => perf,
    geolocation: {
      getCurrentPosition(fix, _fail, options) {
        assert.equal(options?.enableHighAccuracy, true);
        assert.equal(options?.maximumAge, 0);
        reads.push(fix);
      },
    },
    api: {
      sendPosition: async () => {
        writes++;
        return null;
      },
      setTracking: async () => {
        historyChoices++;
        return TRACKING_ON;
      },
    },
  });
  try {
    assert.equal(
      reads.length,
      0,
      "hidden mount must not start GPS even with saved consent",
    );
    assert.equal(h.app.state().position.status, "paused");
    gpsOnline(h, true);
    assert.equal(reads.length, 0);
    gpsVisibility(h, true);
    assert.equal(reads.length, 1);
    assert.equal(h.app.state().position.status, "resuming");
    for (let i = 0; i < 5; i++) {
      h.window.dispatchEvent(new h.window.Event("focus"));
      h.window.dispatchEvent(pageshow(h.window, true));
      gpsVisibility(h, true);
      gpsOnline(h, true);
    }
    assert.equal(reads.length, 1);
    assert.equal(h.intervalCount(10_000), 1);
    reads[0]!({
      coords: { latitude: -23.5, longitude: -47.45, accuracy: 10 },
      timestamp: Date.now() - 8_000,
    });
    await tick();
    assert.equal(writes, 1);
    const observedAt = h.app.state().position.lastObservedAt;
    assert.ok(observedAt !== null && observedAt <= 2000);
    assert.match(
      h.root.querySelector('[data-key="gps"]')?.textContent ?? "",
      /Última leitura aceita há 8 s/,
    );
    gpsOnline(h, false);
    assert.equal(h.app.state().position.status, "offline");
    assert.equal(h.intervalCount(10_000), 0);
    assert.equal(h.app.state().position.lastObservedAt, observedAt);
    gpsVisibility(h, false);
    gpsOnline(h, true);
    assert.equal(reads.length, 1);
    assert.equal(h.app.state().position.status, "paused");
    perf += 12_000;
    gpsVisibility(h, true);
    assert.equal(reads.length, 2);
    assert.equal(h.app.state().position.status, "resuming");
    assert.match(
      h.root.querySelector('[data-key="gps"]')?.textContent ?? "",
      /Última leitura aceita há 20 s/,
    );
    reads[0]!({ coords: { latitude: 0, longitude: 0 } });
    h.click('[data-action="toggle-position"]');
    reads[1]!({ coords: { latitude: 0, longitude: 0 } });
    await tick();
    gpsOnline(h, false);
    gpsOnline(h, true);
    gpsVisibility(h, false);
    gpsVisibility(h, true);
    assert.equal(
      reads.length,
      2,
      "network/visibility cannot restore revoked consent",
    );
    assert.equal(writes, 1);
    assert.equal(historyChoices, 0);
    assert.equal(h.app.state().view?.tracking?.enabled, false);
    assert.equal(h.app.state().position.lastObservedAt, null);
  } finally {
    h.close();
  }
});

test("GPS bfcache resume waits only for an existing HTTP request and ignores its old outcome", async () => {
  const reads: Parameters<GeolocationLike["getCurrentPosition"]>[0][] = [];
  const pending = deferred<CourierRunView | null>();
  const h = await mount({
    hash: "#posicao",
    savedPositionConsent: true,
    geolocation: {
      getCurrentPosition(fix) {
        reads.push(fix);
      },
    },
    api: { sendPosition: () => pending.promise },
  });
  try {
    reads[0]!({
      coords: { latitude: -23.5, longitude: -47.45, accuracy: 10 },
      timestamp: Date.now(),
    });
    h.window.dispatchEvent(new h.window.Event("pagehide"));
    assert.equal(h.app.state().position.status, "paused");
    h.window.dispatchEvent(new h.window.Event("focus"));
    assert.equal(
      h.intervalCount(10_000),
      0,
      "focus cannot resume a suspended page",
    );
    h.window.dispatchEvent(pageshow(h.window, true));
    assert.equal(reads.length, 1);
    assert.equal(h.app.state().position.status, "resuming");
    pending.resolve(null);
    await tick();
    assert.equal(reads.length, 2);
    assert.equal(h.app.state().position.lastObservedAt, null);
    assert.equal(h.app.state().position.status, "resuming");
    assert.equal(h.intervalCount(10_000), 1);
  } finally {
    h.close();
  }
});

test("GPS 2xx accepted:false and unusable fixes preserve the last real observation in the mounted portal", async () => {
  const reads: Parameters<GeolocationLike["getCurrentPosition"]>[0][] = [];
  let response = 0;
  let perf = 1000;
  const h = await mount({
    hash: "#posicao",
    savedPositionConsent: true,
    now: () => perf,
    geolocation: {
      getCurrentPosition(fix) {
        reads.push(fix);
      },
    },
    api: {
      sendPosition: (token, fix, deps) =>
        sendPositionClient(token, fix, {
          ...deps,
          fetcher: async () => {
            response++;
            const body =
              response === 3
                ? { code: "COURIER_POSITION_UNUSABLE" }
                : {
                    ok: true,
                    serverNow: "2026-10-23T12:00:00.000Z",
                    ...(response === 2 ? { accepted: false } : {}),
                  };
            return new Response(JSON.stringify(body), {
              status: response === 3 ? 400 : 200,
              headers: { "content-type": "application/json" },
            });
          },
        }),
    },
  });
  try {
    reads[0]!({
      coords: { latitude: -23.5, longitude: -47.45, accuracy: 10 },
      timestamp: Date.now(),
    });
    await tick();
    assert.equal(h.app.state().position.status, "sent");
    const observation = h.app.state().position.lastObservedAt;
    for (let i = 1; i <= 2; i++) {
      perf += 10_000;
      h.interval(10_000);
      reads[i]!({
        coords: { latitude: -23.5, longitude: -47.45, accuracy: 200 },
        timestamp: Date.now(),
      });
      await tick();
      assert.equal(h.app.state().position.status, "discarded");
      assert.equal(h.app.state().position.lastObservedAt, observation);
      assert.match(
        h.root.querySelector('[data-key="gps"]')?.textContent ?? "",
        /Leitura descartada/,
      );
    }
    assert.match(
      h.root.querySelector('[data-key="gps"]')?.textContent ?? "",
      /Última leitura aceita há 20 s/,
    );
  } finally {
    h.close();
  }
});

test("depart only changes cadence for existing sharing and never opts into GPS or route history", async () => {
  for (const consent of [false, true]) {
    const base = makeView();
    const view = {
      ...base,
      run: {
        ...base.run,
        stops: base.run.stops.map((stop) => ({
          ...stop,
          arrivedAt: null,
          courierReportedDeliveredAt: null,
          deliveredAt: null,
          incidents: [],
        })),
      },
    };
    let geoReads = 0;
    let historyChoices = 0;
    const h = await mount({
      view,
      savedPositionConsent: consent,
      geolocation: {
        getCurrentPosition() {
          geoReads++;
        },
      },
      api: {
        setTracking: async () => {
          historyChoices++;
          return TRACKING_ON;
        },
      },
    });
    try {
      assert.equal(h.intervalCount(30_000), consent ? 1 : 0);
      for (const stop of view.run.stops)
        h.click(`[data-action="bag"][data-id="${stop.deliveryId}"]`);
      h.click('[data-action="depart"]');
      assert.equal(h.app.state().position.consent, consent);
      assert.equal(h.intervalCount(30_000), 0);
      assert.equal(h.intervalCount(10_000), consent ? 1 : 0);
      assert.equal(geoReads, consent ? 1 : 0);
      assert.equal(historyChoices, 0);
      assert.equal(h.app.state().view?.tracking?.enabled, false);
    } finally {
      h.close();
    }
  }
});

test("GPS token expiry and destruction cannot be undone by connectivity or visibility events", async () => {
  const reads: Parameters<GeolocationLike["getCurrentPosition"]>[0][] = [];
  const h = await mount({
    hash: "#posicao",
    savedPositionConsent: true,
    geolocation: {
      getCurrentPosition(fix) {
        reads.push(fix);
      },
    },
    api: {
      sendPosition: async () => {
        throw new CourierRunError("gone", 404);
      },
    },
  });
  try {
    reads[0]!({ coords: { latitude: -23.5, longitude: -47.45 } });
    await tick();
    assert.equal(h.app.state().phase, "gone");
    gpsOnline(h, false);
    gpsOnline(h, true);
    gpsVisibility(h, false);
    gpsVisibility(h, true);
    h.window.dispatchEvent(pageshow(h.window, true));
    assert.equal(reads.length, 1);
    assert.equal(h.intervalCount(10_000), 0);
    h.app.destroy();
    gpsOnline(h, false);
    gpsOnline(h, true);
    h.window.dispatchEvent(new h.window.Event("focus"));
    assert.equal(reads.length, 1);
    assert.equal(h.root.children.length, 0);
  } finally {
    h.close();
  }
});
