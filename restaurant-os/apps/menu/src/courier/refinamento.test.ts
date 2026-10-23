import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

import { mountCourierApp, type CourierAppDeps } from "./app.ts";
import { parseRunView, type CourierRunView } from "./api.ts";
import fixture from "./fixtures/run.json" with { type: "json" };
import type { GeolocationLike } from "./position.ts";
import { POSITION_ROUTE_INTERVAL_MS } from "./position.ts";
import { renderApp, type RenderEnv } from "./render.ts";
import { initialState, reduce, type AppState } from "./state.ts";
import { CONSENT_KEY } from "./storage.ts";

/*
 * O REFINAMENTO VISUAL E DE ACESSIBILIDADE DO PORTAL (Entregas V3,
 * incremento 7, 28/09/2026). DOM de verdade (jsdom) com a API dublada, e o
 * HTML que `render.ts` desenha lido como documento:
 *
 *   - V3-UX07: o desfecho de A e a proxima tarefa ditos UMA vez, numa regiao
 *     pequena; a lista nao e regiao viva; o relogio (atraso, "ha N s", "ha N
 *     min") anda sem ser narrado;
 *   - V3-UX05: concluir A com movimento ligado ou reduzido deixa B utilizavel
 *     na mesma volta do laco, e a enfase de A -> B e so cor, curta, e so com
 *     movimento ligado;
 *   - V3-UX01: na parada da vez, endereco, navegacao e acao vem antes dos
 *     itens;
 *   - V3-INC02: a correcao do destino pela loja e dita no cartao, junto do
 *     endereco novo;
 *   - V3-UX09: no alto contraste do sistema a escolha feita, a aba atual e o
 *     cartao continuam distinguiveis (as medidas no navegador ficam em
 *     `scripts/capture-courier-portal.mjs --forced-colors`).
 */

const SP = "America/Sao_Paulo";
const { JSDOM } = createRequire(
  new URL("../../../web/package.json", import.meta.url),
)("jsdom");
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const text = (node: Element | null | undefined) =>
  (node?.textContent ?? "").replace(/ /g, " ").replace(/\s+/g, " ").trim();

/** Uma regiao viva, como o leitor de tela a trata. */
const LIVE =
  '[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]';

const OUTCOME = "Entrega #D-1042 registrada. Próxima: #D-1045 · Pinheiros";

const view = (): CourierRunView => parseRunView(structuredClone(fixture));

/** A da vez ja na porta: no Portal v2 a porta abre depois da chegada. */
function atDoor(from: CourierRunView): CourierRunView {
  return {
    ...from,
    run: {
      ...from.run,
      stops: from.run.stops.map((stop) =>
        stop.deliveryId === "del-1042"
          ? { ...stop, arrivedAt: from.serverNow, canArrive: false }
          : stop,
      ),
    },
  };
}

/**
 * CONCLUIR A NO PORTAL v2: abrir a porta, confirmar o pagamento (dinheiro, na
 * API anterior sem seletor) e tocar "Entreguei" — o unico que envia.
 */
const conclude = (h: { click(selector: string): void }) => {
  h.click('[data-action="door"][data-id="del-1042"]');
  h.click('[data-action="pay-ok"][data-id="del-1042"]');
  h.click('[data-action="deliver"][data-id="del-1042"]');
};

/** A entregue, B na vez (o que o servidor devolve ao "Entreguei" de A). */
function delivered(from: CourierRunView): CourierRunView {
  return {
    ...from,
    run: {
      ...from.run,
      stops: from.run.stops.map((stop) =>
        stop.deliveryId === "del-1042"
          ? {
              ...stop,
              courierReportedDeliveredAt: from.serverNow,
              canArrive: false,
              canDeliver: false,
            }
          : stop.deliveryId === "del-1045"
            ? { ...stop, canArrive: true }
            : stop,
      ),
    },
  };
}

/** Todas relatadas e a volta 12 min atrasada, pelo servidor. */
function lateReturn(): CourierRunView {
  const base = view();
  return {
    ...base,
    run: {
      ...base.run,
      canReturn: true,
      returnLate: true,
      returnDueAt: new Date(
        Date.parse(base.serverNow) - 12 * 60_000,
      ).toISOString(),
      stops: base.run.stops.map((stop) => ({
        ...stop,
        courierReportedDeliveredAt:
          stop.courierReportedDeliveredAt ?? base.serverNow,
        canArrive: false,
        canDeliver: false,
      })),
    },
  };
}

type Harness = Awaited<ReturnType<typeof mount>>;

async function mount(
  options: Readonly<{
    view: CourierRunView;
    api?: Partial<NonNullable<CourierAppDeps["api"]>>;
    now?: () => number;
    geolocation?: GeolocationLike | null;
    consent?: boolean;
    reduceMotion?: boolean;
  }>,
) {
  const dom = new JSDOM("<!doctype html><main id='root'></main>", {
    url: "https://portal.example/pedir/e/token-do-refinamento-2026",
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
  const timers = new Map<number, { handler: () => void; ms: number }>();
  let timerId = 0;
  install("setInterval", (handler: () => void, ms: number) => {
    const id = ++timerId;
    timers.set(id, { handler, ms });
    return id;
  });
  install("clearInterval", (id: number) => timers.delete(id));
  window.scrollTo = () => undefined;
  // O aparelho: movimento reduzido ou nao. O portal nao le isto em JS — e
  // e exatamente o que o V3-UX05 prova: o caminho do toque e o mesmo.
  window.matchMedia = (query: string) =>
    ({
      matches: query.includes("reduced-motion")
        ? options.reduceMotion === true
        : false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }) as unknown as MediaQueryList;
  const stored = new Map<string, string>(
    options.consent ? [[CONSENT_KEY, "on"]] : [],
  );
  const calls: string[] = [];
  const api: NonNullable<CourierAppDeps["api"]> = {
    fetchRun: async () => structuredClone(options.view),
    reportArrived: async (_token, id) => {
      calls.push(`arrive:${id}`);
      return structuredClone(options.view);
    },
    reportDelivered: async (_token, id) => {
      calls.push(`deliver:${id}`);
      return structuredClone(options.view);
    },
    reportReturn: async () => structuredClone(options.view),
    verifyDeliveryCode: async () => structuredClone(options.view),
    sendPosition: async () => null,
    ...options.api,
  };
  const app = mountCourierApp(root, "token-do-refinamento-2026", {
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
    timeZone: SP,
  });
  await tick();
  await tick();
  return {
    root,
    window,
    app,
    calls,
    click(selector: string) {
      const target = root.querySelector(selector) as HTMLElement | null;
      assert.ok(target, `controle ausente: ${selector}`);
      target.click();
    },
    tab(name: string) {
      window.location.hash = name;
      window.dispatchEvent(new window.HashChangeEvent("hashchange"));
    },
    interval(ms: number) {
      for (const timer of [...timers.values()])
        if (timer.ms === ms) timer.handler();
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

/**
 * O QUE O LEITOR DE TELA OUVIRIA: toda mutacao (texto, no novo) dentro de
 * uma regiao viva, ou de um no novo que e regiao viva, vira o texto da regiao.
 */
function listen(h: Harness) {
  const spoken: string[] = [];
  const hear = (records: MutationRecord[]) => {
    for (const record of records)
      for (const node of [record.target, ...record.addedNodes]) {
        const element =
          node.nodeType === 1
            ? (node as Element)
            : (node as ChildNode).parentElement;
        const region = element?.closest(LIVE);
        const said = text(region);
        if (region && said && spoken.at(-1) !== said) spoken.push(said);
      }
  };
  const observer = new h.window.MutationObserver(hear);
  observer.observe(h.root, {
    subtree: true,
    childList: true,
    characterData: true,
  });
  return {
    spoken: () => {
      hear(observer.takeRecords());
      return spoken;
    },
    stop: () => observer.disconnect(),
  };
}

/* ── V3-UX07 ──────────────────────────────────────────────────────────── */

test("V3-UX07: o desfecho de A e a proxima tarefa sao ditos UMA vez, numa regiao pequena; a lista, a festa e o aviso nao repetem", async () => {
  const before = atDoor(view());
  const h = await mount({
    view: before,
    api: {
      reportDelivered: async () => structuredClone(delivered(before)),
    },
  });
  try {
    const list = h.root.querySelector(".crun-stops");
    assert.ok(list);
    assert.equal(
      list.closest(LIVE),
      null,
      "a lista de paradas nao mora numa regiao viva",
    );
    h.click('[data-action="door"][data-id="del-1042"]');
    h.click('[data-action="pay-ok"][data-id="del-1042"]');
    const heard = listen(h);
    h.click('[data-action="deliver"][data-id="del-1042"]');
    await tick();
    await tick();
    const holders = [...h.root.querySelectorAll(LIVE)].filter((node) =>
      text(node).includes(OUTCOME),
    );
    assert.equal(holders.length, 1, "uma regiao so diz o desfecho");
    assert.equal(holders[0]!.getAttribute("data-key"), "announce");
    // O que se ouve do gesto: o desfecho com a proxima tarefa — nada da
    // lista, nada repetido pela faixa do topo.
    assert.deepEqual(heard.spoken(), [OUTCOME]);
    heard.stop();
    // O foco foi para a proxima tarefa (a porta fechou de volta para a rota).
    assert.equal(
      h.window.document.activeElement?.getAttribute("data-stop"),
      "del-1045",
    );
    // Quem ve a tela le a festa do desenho — e ela e so para os olhos.
    const party = h.root.querySelector(".crun-celebrate");
    assert.equal(party?.getAttribute("aria-hidden"), "true");
    assert.match(
      text(party),
      /Entrega concluída\s*#D-1042 · próxima parada aberta/,
    );
    // Nenhuma faixa repete o desfecho de um toque aceito.
    assert.equal(h.root.querySelector(".crun-banner"), null);
  } finally {
    h.close();
  }
});

test("V3-UX07 / V2-U14 no portal: o relogio anda sem ser narrado — o atraso da volta e o 'ha N s' do GPS mudam fora de regiao viva", async () => {
  let perf = 1_000;
  const geolocation: GeolocationLike = {
    getCurrentPosition(fix) {
      fix({ coords: { latitude: -23.56, longitude: -46.69, accuracy: 12 }, timestamp: Date.now() });
    },
  };
  const h = await mount({
    view: lateReturn(),
    now: () => perf,
    geolocation,
    consent: true,
  });
  try {
    const late = () => text(h.root.querySelector(".crun-ret"));
    assert.match(late(), /12 min atrasado · a loja já sabe/);
    const heard = listen(h);
    // Dois minutos depois, a batida do GPS redesenha a tela: o atraso anda.
    perf += 2 * 60_000;
    h.interval(POSITION_ROUTE_INTERVAL_MS);
    await tick();
    await tick();
    assert.match(late(), /14 min atrasado/, "o atraso anda na tela");
    // Na aba Posicao o "ha N s" anda a cada segundo.
    h.tab("posicao");
    await tick();
    const pill = () => text(h.root.querySelector("[data-live-seconds]"));
    const first = pill();
    assert.match(first, /há \d+ s/);
    perf += 7_000;
    h.interval(1_000);
    await tick();
    assert.notEqual(pill(), first, "o 'ha N s' anda na tela");
    assert.deepEqual(heard.spoken(), [], "nenhum segundo ou minuto narrado");
    heard.stop();
  } finally {
    h.close();
  }
});

function ready(from: CourierRunView = view()): AppState {
  return reduce(initialState(), {
    type: "snapshot",
    view: from,
    receivedAt: 0,
    generation: 0,
    startedEpoch: 0,
  });
}

const env = (nowPerf = 0): RenderEnv => ({ nowPerf, timeZone: SP });

const documentOf = (html: string): Document =>
  new JSDOM(`<!doctype html><body>${html}</body>`).window.document;

test("V3-UX07: a faixa de conexao so fala de estado — 'Atualizado ha N min' nao e regiao viva; a queda e a volta sao", () => {
  const base = ready({
    ...view(),
    sync: { revision: 10, channel: "changes-v1" },
  });
  const conn = (connection: AppState["sync"]["connection"]) =>
    documentOf(
      renderApp(
        {
          ...base,
          sync: { ...base.sync, connection, lastSyncedAt: 0 },
        },
        env(3 * 60_000),
      ),
    ).querySelector('[data-key="conn"]');
  // No Portal v2 a conexao vem colada no nome dele, curta e minuscula.
  const polling = conn("polling");
  assert.equal(text(polling), "· atualizado há 3 min");
  assert.equal(polling?.closest(LIVE), null, "a idade nao e narrada");
  for (const [connection, said] of [
    ["offline", "· sem conexão"],
    ["reconnecting", "· reconectando…"],
    ["live", "· ao vivo"],
  ] as const) {
    const node = conn(connection);
    assert.equal(text(node), said);
    assert.ok(node?.closest(LIVE), `${connection} e dito ao leitor de tela`);
  }
});

/* ── V3-UX05 ──────────────────────────────────────────────────────────── */

for (const reduceMotion of [false, true])
  test(`V3-UX05: concluir A com movimento ${reduceMotion ? "reduzido" : "ligado"} — B ja e a da vez e o toque nela sai na hora`, async () => {
    const before = atDoor(view());
    const sent: string[] = [];
    const h = await mount({
      view: before,
      reduceMotion,
      api: {
        reportDelivered: async (_token, id) => {
          sent.push(`deliver:${id}`);
          return structuredClone(delivered(before));
        },
        reportArrived: async (_token, id) => {
          sent.push(`arrive:${id}`);
          return structuredClone(delivered(before));
        },
      },
    });
    try {
      conclude(h);
      await tick();
      const next = h.root.querySelector('.crun-stop[data-stop="del-1045"]');
      assert.equal(next?.getAttribute("data-state"), "active");
      assert.equal(h.window.document.activeElement, next);
      // O "Cheguei no local" de B e o botao preso embaixo, ja aceso — a festa
      // de A esta na tela, mas nao segura o toque (pointer-events: none).
      const arrive = h.root.querySelector(
        '.crun-cta[data-action="arrive"][data-id="del-1045"]',
      );
      assert.ok(arrive, "o Cheguei de B ja esta la");
      assert.equal(arrive.hasAttribute("disabled"), false);
      assert.ok(h.root.querySelector(".crun-celebrate"));
      // Nenhuma espera de animacao: o toque em B sai na mesma volta.
      h.click('[data-action="arrive"][data-id="del-1045"]');
      await tick();
      assert.deepEqual(sent, ["deliver:del-1042", "arrive:del-1045"]);
    } finally {
      h.close();
    }
  });

const sheet = (name: string) =>
  readFileSync(new URL(`./${name}`, import.meta.url), "utf8");

/** Os blocos `@media (...) { ... }` de uma folha, com o corpo inteiro. */
function mediaBlocks(css: string): Array<{ query: string; body: string }> {
  const out: Array<{ query: string; body: string }> = [];
  const pattern = /@media\s*([^{]+)\{/g;
  for (let match = pattern.exec(css); match; match = pattern.exec(css)) {
    let depth = 1;
    let index = pattern.lastIndex;
    while (depth > 0 && index < css.length) {
      if (css[index] === "{") depth += 1;
      else if (css[index] === "}") depth -= 1;
      index += 1;
    }
    out.push({
      query: match[1]!.trim(),
      body: css.slice(pattern.lastIndex, index - 1),
    });
  }
  return out;
}

test("V3-UX05: a enfase de A -> B e so cor, ate 220 ms e so com movimento ligado — nunca segura o ponteiro nem o foco", () => {
  const css = sheet("courier.css") + sheet("journey.css");
  const motion = mediaBlocks(css).filter((block) =>
    block.query.includes("prefers-reduced-motion: no-preference"),
  );
  const emphasis = motion
    .map((block) =>
      /\.crun-stop(?:,\s*\.crun-stop::before)?\s*\{[^}]*transition:\s*([^;]+);/.exec(
        block.body,
      ),
    )
    .find(Boolean);
  assert.ok(emphasis, "a parada da vez tem enfase com movimento ligado");
  const parts = emphasis![1]!.split(",").map((part) => part.trim());
  for (const part of parts) {
    const [property, duration] = part.split(/\s+/);
    assert.match(
      property!,
      /^(background-color|box-shadow|border-color|color)$/,
      `so cor e sombra: ${part}`,
    );
    const ms = duration!.endsWith("ms")
      ? Number(duration!.slice(0, -2))
      : Number(duration!.slice(0, -1)) * 1000;
    assert.ok(ms > 0 && ms <= 220, `ate 220 ms: ${part}`);
  }
  // Fora do bloco de movimento, nenhuma transicao na parada.
  const outside = css.replace(
    /@media\s*\(prefers-reduced-motion: no-preference\)\s*\{[\s\S]*?\n {2}\}/g,
    "",
  );
  assert.doesNotMatch(outside, /\.crun-stop[^{]*\{[^}]*transition/);
  // Nenhum codigo espera o fim de animacao ou transicao para liberar nada.
  for (const file of ["app.ts", "render.ts", "patch.ts", "state.ts"])
    assert.doesNotMatch(
      sheet(file),
      /animationend|transitionend|getAnimations|\.finished\b/,
      file,
    );
});

/* ── V3-UX09 ──────────────────────────────────────────────────────────── */

test("V3-UX09: no alto contraste do sistema, a escolha feita, a aba atual e o cartao continuam distinguiveis", () => {
  // O navegador troca os fundos pelas cores do sistema: o polegar claro da
  // escolha, a sombra do cartao e a borda de estado (um fundo) somem. A
  // medida no navegador e a da captura (`--forced-colors`); aqui, a regra.
  const forced = mediaBlocks(sheet("courier.css") + sheet("journey.css"))
    .filter((block) => block.query.includes("forced-colors: active"))
    .map((block) => block.body)
    .join("\n");
  assert.ok(forced, "a folha trata o alto contraste");
  assert.match(
    forced,
    /\[aria-pressed=['"]true['"]\][^{]*\{[^}]*(outline|border)[^;]*Highlight/,
    "a escolha feita ganha contorno na cor de destaque do sistema",
  );
  assert.match(
    forced,
    /\[aria-current\][^{]*\{[^}]*(outline|border)[^;]*Highlight/,
    "a aba atual tambem",
  );
  assert.match(
    forced,
    /\.crun-stop[^{]*\{[^}]*border[^;]*CanvasText/,
    "o cartao ganha borda",
  );
  // No Portal v2 o estado mora em marcas pintadas (as barras da rota e da
  // porta, o ponto da pilula e do pagamento): elas continuam pintadas.
  const painted = /([^{}]+)\{[^}]*forced-color-adjust:\s*none/.exec(forced);
  assert.ok(painted, "as marcas de estado continuam pintadas");
  for (const mark of [
    ".crun-route__bars i",
    ".crun-door__steps i",
    ".crun-pill i",
  ])
    assert.ok(painted[1]!.includes(mark), `${mark} sem forced-color-adjust`);
  // E o festejo nao segura o toque da proxima parada (V3-UX05).
  assert.match(
    sheet("courier.css"),
    /\.crun-celebrate\s*\{[^}]*pointer-events:\s*none/,
  );
});

/* ── V3-UX01 ──────────────────────────────────────────────────────────── */

test("V3-UX01: na parada da vez, endereco, navegacao, o que cobrar e a acao — os itens ficam no detalhe", () => {
  const doc = documentOf(renderApp(ready(), env()));
  const card = doc.querySelector('.crun-stop[data-stop="del-1042"]');
  assert.ok(card);
  // A acao e o botao preso embaixo (Portal v2): sempre a vista, depois do
  // cartao na leitura. Os itens moram no detalhe e na porta.
  const order = [
    card.querySelector(".crun-stop__addr"),
    card.querySelector(".crun-acts"),
    card.querySelector(".crun-payline"),
    doc.querySelector('.crun-dock [data-action="arrive"][data-id="del-1042"]'),
  ].map((node, index) => {
    assert.ok(node, `falta o passo ${index}`);
    return node;
  });
  assert.equal(card.querySelector(".crun-stop__items, .crun-items"), null);
  const detail = documentOf(
    renderApp({ ...ready(), screen: { type: "stop", id: "del-1042" } }, env()),
  );
  assert.match(text(detail.querySelector(".crun-items")), /2×\s*Marmita P/);
  for (let index = 1; index < order.length; index += 1)
    assert.ok(
      order[index - 1]!.compareDocumentPosition(order[index]!) &
        doc.defaultView!.Node.DOCUMENT_POSITION_FOLLOWING,
      `${order[index - 1]!.className || order[index - 1]!.tagName} antes de ${order[index]!.className || order[index]!.tagName}`,
    );
});

test("V3-UX01: com a API de hoje, 'Tive um problema na corrida' vem depois das paradas — o topo e da parada da vez", () => {
  const raw = structuredClone(fixture) as Record<string, unknown> & {
    run: Record<string, unknown> & { stops: Array<Record<string, unknown>> };
  };
  raw.sync = { revision: 10, channel: null };
  raw.capabilities = { doorPaymentV2: true, incidents: true };
  raw.run.id = "run-4-7";
  raw.run.incidents = [];
  for (const stop of raw.run.stops) {
    stop.attempt = { runId: "run-4-7", no: 1 };
    stop.incidents = [];
  }
  const doc = documentOf(renderApp(ready(parseRunView(raw)), env()));
  const trigger = doc.querySelector(
    '[data-action="incident-open"][data-id="run"]',
  );
  assert.ok(trigger, "a saida continua na aba Agora");
  assert.equal(trigger.closest(".crun-route"), null, "fora do resumo do topo");
  const list = doc.querySelector(".crun-stops")!;
  assert.ok(
    list.compareDocumentPosition(trigger) &
      doc.defaultView!.Node.DOCUMENT_POSITION_FOLLOWING,
    "depois da lista de paradas",
  );
  // O acompanhamento de uma ocorrencia da corrida continua no topo.
  raw.run.incidents = [
    {
      id: "inc-run",
      intentId: "1".repeat(32),
      kind: "COURIER_UNABLE",
      status: "IN_REVIEW",
      stage: "SEEN",
      notifiedAt: "2026-09-18T22:50:00.000Z",
      seenAt: "2026-09-18T22:51:00.000Z",
      instruction: null,
      resolution: null,
      goodsCustody: null,
      version: 2,
    },
  ];
  const withIncident = documentOf(renderApp(ready(parseRunView(raw)), env()));
  assert.ok(withIncident.querySelector('.crun-route [data-key="i:inc-run"]'));
});

/* ── V3-INC02 ─────────────────────────────────────────────────────────── */

/**
 * A vista que o servidor do 4.6 manda depois da correcao: o destino novo na
 * propria linha e a ocorrencia resolvida com `ADDRESS_CORRECTED` (a forma
 * conferida em `delivery-run-replan.integration.spec.ts`, V3-INC02).
 */
function corrected(stage: "open" | "fixed"): CourierRunView {
  const raw = structuredClone(fixture) as Record<string, unknown> & {
    run: { stops: Array<Record<string, unknown>> };
  };
  const current = raw.run.stops.find((stop) => stop.deliveryId === "del-1042")!;
  current.attempt = { runId: "run-4-6", no: 1 };
  current.incidents = [
    {
      id: "inc-1",
      intentId: "0".repeat(32),
      kind: "WRONG_ADDRESS",
      status: stage === "fixed" ? "RESOLVED" : "OPEN",
      stage: stage === "fixed" ? "RESOLVED" : "SEEN",
      notifiedAt: "2026-09-18T22:50:00.000Z",
      seenAt: "2026-09-18T22:51:00.000Z",
      instruction: null,
      resolution:
        stage === "fixed"
          ? { code: "ADDRESS_CORRECTED", at: "2026-09-18T22:56:00.000Z" }
          : null,
      goodsCustody: null,
      version: stage === "fixed" ? 3 : 2,
    },
  ];
  if (stage === "fixed") {
    current.address = "Rua Corrigida, 99";
    current.neighborhood = "Vila Nova";
  }
  return parseRunView(raw);
}

test("V3-INC02 / V3-UX07 no portal: a correcao que chega com ele na rua e dita UMA vez no anunciador", async () => {
  let current = corrected("open");
  const h = await mount({
    view: current,
    api: { fetchRun: async () => structuredClone(current) },
  });
  try {
    const announcer = () => text(h.root.querySelector('[data-key="announce"]'));
    assert.equal(announcer(), "", "a primeira leitura nao anuncia nada");
    current = corrected("fixed");
    h.interval(60_000);
    await tick();
    await tick();
    assert.equal(announcer(), "Endereço de #D-1042 corrigido pela loja.");
    assert.match(
      text(
        h.root.querySelector(
          '.crun-stop[data-stop="del-1042"] .crun-stop__open',
        ),
      ),
      /Rua Corrigida, 99.*Endereço corrigido pela loja/,
    );
    // A mesma vista de novo nao e outra correcao: nada muda no anunciador.
    const heard = listen(h);
    h.interval(60_000);
    await tick();
    await tick();
    assert.deepEqual(heard.spoken(), []);
    heard.stop();
  } finally {
    h.close();
  }
});

test("V3-INC02 no portal: a correcao do destino pela loja e dita no cartao, junto do endereco novo, uma vez so", () => {
  const doc = documentOf(
    renderApp({ ...ready(corrected("fixed")), navigationApp: "google" }, env()),
  );
  const card = doc.querySelector('.crun-stop[data-stop="del-1042"]');
  assert.ok(card);
  // O destino do cartao (endereco, bairro, cliente e a frase) e um bloco so.
  const who = card.querySelector(".crun-stop__open");
  assert.match(text(who), /Rua Corrigida, 99/);
  assert.match(
    text(who),
    /Endereço corrigido pela loja/,
    "a frase mora com o endereco, e nao so na linha da ocorrencia",
  );
  assert.equal(
    text(card).split("Endereço corrigido pela loja").length - 1,
    1,
    "uma vez so no cartao",
  );
  // O Maps e o Waze levam ao endereco novo.
  assert.ok(
    card.querySelector(
      '[aria-label="Navegar com Google Maps até Rua Corrigida, 99"]',
    ),
  );
});

/* ── V3-UX02 ──────────────────────────────────────────────────────────── */

/**
 * Os comprimentos do caso "textos-longos" de `scripts/capture-courier-portal.mjs`
 * (dados sinteticos): os que um cadastro de verdade traz e que cortavam ou
 * espremiam o cartao.
 */
const LONG = {
  reportedName: "Maria Aparecida dos Santos Albuquerque de Oliveira",
  name: "Rafael Guimarães de Albuquerque Cavalcanti Monteiro",
  address:
    "Rua Doutor Oswaldo Cruz de Albuquerque Maranhão, 1234 · Bloco C, apartamento 1502, Condomínio Residencial Jardim das Palmeiras",
  hood: "Jardim Paulista Alto da Boa Vista",
  note: "Portão azul ao lado da padaria. Interfone quebrado: ligue ao chegar. Cachorro bravo no quintal, não entre sem o cliente.",
};

function longTexts(): CourierRunView {
  const raw = structuredClone(fixture) as Record<string, unknown> & {
    run: { stops: Array<Record<string, unknown>> };
  };
  const byId = (id: string) =>
    raw.run.stops.find((stop) => stop.deliveryId === id)!;
  byId("del-1041").customerName = LONG.reportedName;
  const current = byId("del-1042");
  current.customerName = LONG.name;
  current.address = LONG.address;
  current.neighborhood = LONG.hood;
  current.note = LONG.note;
  return parseRunView(raw);
}

test("V3-UX02: nome, endereco, bairro e recado longos chegam inteiros ao cartao e ao detalhe, no corpo visivel", () => {
  const doc = documentOf(renderApp(ready(longTexts()), env()));
  const card = doc.querySelector('.crun-stop[data-stop="del-1042"]');
  assert.ok(card);
  assert.equal(text(card.querySelector(".crun-stop__who")), LONG.name);
  // O desenho poe a rua com o numero no titulo e o complemento embaixo, com o
  // bairro: nenhuma letra do endereco fica de fora.
  const [street, rest] = LONG.address.split(" · ");
  assert.equal(text(card.querySelector(".crun-stop__addr")), street);
  assert.equal(
    text(card.querySelector(".crun-stop__hood")),
    `${rest} · ${LONG.hood}`,
  );
  // O recado mora no detalhe da entrega, inteiro.
  const detail = documentOf(
    renderApp(
      { ...ready(longTexts()), screen: { type: "stop", id: "del-1042" } },
      env(),
    ),
  );
  assert.equal(
    text(detail.querySelector(".crun-note p:last-child")),
    `“${LONG.note}”`,
  );
  assert.equal(text(detail.querySelector(".crun-contact__who b")), LONG.name);
  assert.equal(text(detail.querySelector(".crun-detail__addr")), street);
  // Na parada ja relatada (sem baixa) o nome continua inteiro no detalhe.
  const reported = documentOf(
    renderApp(
      { ...ready(longTexts()), screen: { type: "stop", id: "del-1041" } },
      env(),
    ),
  );
  assert.equal(
    text(reported.querySelector(".crun-contact__who b")),
    LONG.reportedName,
  );
});

/** As regras mais internas (`seletor { corpo }`), sem comentarios. */
function innerRules(css: string): Array<{ selector: string; body: string }> {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Array<{ selector: string; body: string }> = [];
  for (const match of plain.matchAll(/([^{}]+)\{([^{}]*)\}/g))
    out.push({ selector: match[1]!.trim(), body: match[2]! });
  return out;
}

/**
 * O valor em px de um `font-size` (rem, px ou token `--store-text-*` /
 * `--crun-fs-*` do Portal v2); clamp vale o piso.
 */
function fontPx(value: string, tokens: Map<string, string>): number | null {
  const token = /^var\((--store-text-[a-z]+|--crun-fs-[0-9-]+)\)$/.exec(
    value.trim(),
  );
  if (token) {
    const resolved = tokens.get(token[1]!);
    return resolved === undefined ? null : fontPx(resolved, tokens);
  }
  const clamp = /^clamp\(\s*([^,]+),/.exec(value.trim());
  if (clamp) return fontPx(clamp[1]!, tokens);
  const rem = /^([\d.]+)rem$/.exec(value.trim());
  if (rem) return Number(rem[1]) * 16;
  const px = /^([\d.]+)px$/.exec(value.trim());
  return px ? Number(px[1]) : null;
}

test("V3-UX02: as folhas do portal nao cortam nem encolhem o essencial da parada (sem reticencias, sem linha unica, 14 px no minimo)", () => {
  const tokens = new Map<string, string>();
  const tokenSources =
    readFileSync(new URL("../shop-tokens.css", import.meta.url), "utf8") +
    sheet("courier.css") +
    sheet("journey.css");
  for (const match of tokenSources.matchAll(
    /(--store-text-[a-z]+|--crun-fs-[0-9-]+):\s*([^;]+);/g,
  ))
    if (!tokens.has(match[1]!)) tokens.set(match[1]!, match[2]!.trim());
  const rules = innerRules(sheet("courier.css") + sheet("journey.css"));
  // O essencial da parada no Portal v2: no cartao da vez (cliente, rua,
  // complemento e bairro) e no detalhe (rua, bairro, recado, contato).
  const ESSENTIAL = [
    "crun-stop__who",
    "crun-stop__addr",
    "crun-stop__hood",
    "crun-detail__addr",
    "crun-detail__hood",
    "crun-note",
    "crun-contact__who",
  ];
  // A regra estiliza o PROPRIO no essencial quando a classe esta no ultimo
  // composto do seletor (".crun-stop-instructions b" estiliza o rotulo).
  const targets = (selector: string) =>
    selector.split(",").some((part) => {
      const last =
        part
          .trim()
          .split(/[\s>+~]+/)
          .pop() ?? "";
      return ESSENTIAL.some((name) =>
        new RegExp(`\\.${name}(?![\\w-])`).test(last),
      );
    });
  const styled = rules.filter((rule) => targets(rule.selector));
  assert.ok(styled.length >= 7, `regras achadas: ${styled.length}`);
  for (const rule of styled) {
    assert.doesNotMatch(
      rule.body,
      /text-overflow\s*:\s*ellipsis/,
      rule.selector,
    );
    assert.doesNotMatch(rule.body, /line-clamp/, rule.selector);
    assert.doesNotMatch(rule.body, /white-space\s*:\s*nowrap/, rule.selector);
    assert.doesNotMatch(
      rule.body,
      /overflow(-x)?\s*:\s*(hidden|clip)/,
      rule.selector,
    );
    const size = /font-size\s*:\s*([^;]+)/.exec(rule.body)?.[1];
    if (size === undefined) continue;
    const px = fontPx(size, tokens);
    assert.ok(
      px !== null,
      `${rule.selector}: font-size ${size} sem valor conhecido`,
    );
    assert.ok(px >= 14, `${rule.selector}: ${size} = ${px} px`);
  }
  // Nome, endereco e recado quebram a palavra que sozinha nao cabe.
  for (const selector of [
    ".crun-stop__who",
    ".crun-stop__addr",
    ".crun-detail__addr",
    ".crun-note p:last-child",
    ".crun-row__body b",
  ])
    assert.ok(
      rules.some(
        (rule) =>
          rule.selector === selector &&
          /overflow-wrap\s*:\s*break-word/.test(rule.body),
      ),
      `${selector} sem overflow-wrap`,
    );
  // A linha de cada parada compacta (o endereco, ou o bairro depois da baixa)
  // tambem nao corta nem vira linha unica.
  const row = rules.find((rule) => rule.selector === ".crun-row__body b");
  assert.ok(row);
  assert.doesNotMatch(
    row.body,
    /white-space\s*:\s*nowrap|text-overflow|line-clamp/,
  );
  assert.ok(
    (fontPx(/font-size\s*:\s*([^;]+)/.exec(row.body)![1]!, tokens) ?? 0) >= 14,
  );
});
