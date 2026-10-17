import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { mountCourierApp, type CourierAppDeps } from "./app.ts";
import { CourierRunError, parseRunView, type CourierRunView } from "./api.ts";
import fixture from "./fixtures/run.json" with { type: "json" };
import { renderApp } from "./render.ts";
import { initialState, reduce } from "./state.ts";

/*
 * O RECIBO DA CORRIDA NO PORTAL (Entregas V3 6.6, FIN06; 6.7, FIN07): o que
 * a volta e o historico mostram vem da projecao canonica do servidor
 * (`GET .../runs/:id/receipt`), verbatim — a tela nao soma nada. A custodia
 * (o dinheiro da loja) e o ganho dele sao blocos separados, e o ganho nunca
 * diz "pago".
 */

const SP = "America/Sao_Paulo";
const RUN = "5d7b3c2a-1f4e-4c8b-9a6d-2e1f0c9b8a71";
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const count = (haystack: string, needle: string) =>
  haystack.split(needle).length - 1;
const text = (node: Element | null | undefined) =>
  (node?.textContent ?? "").replace(/ /g, " ");

type Raw = Record<string, unknown> & {
  run: Record<string, unknown> & { stops: Array<Record<string, unknown>> };
};

/** A vista de uma API V3 com a corrida na volta (tudo relatado). */
function voltando(
  mutate: (raw: Raw) => void = () => {},
  revision = 10,
): CourierRunView {
  const raw = structuredClone(fixture) as Raw;
  raw.sync = { revision, channel: null };
  raw.capabilities = { doorPaymentV2: true, incidents: true };
  raw.run.id = RUN;
  for (const stop of raw.run.stops) {
    stop.attempt = { runId: RUN, no: 1 };
    stop.courierReportedDeliveredAt ??= "2026-09-18T22:55:00.000Z";
    stop.canArrive = false;
    stop.canDeliver = false;
  }
  raw.run.canReturn = true;
  mutate(raw);
  return parseRunView(raw);
}

/** O recibo como `toCourierView` o manda (so os campos que a tela le e alguns a mais). */
function receipt(
  fields: Readonly<{
    source?: string;
    financial?: string;
    custody?: Record<string, unknown>;
    electronic?: unknown[];
    unknown?: unknown[];
    notReceived?: unknown[];
    remuneration?: Record<string, unknown>;
    runId?: string;
  }> = {},
) {
  return {
    schema: 2,
    scope: "COURIER",
    legacy: false,
    run: {
      id: fields.runId ?? RUN,
      code: "9B8A71",
      dispatchedAt: "2026-09-18T22:30:00.000Z",
      dispatchedBy: { kind: "USER" },
      phase: "RETURNING",
      stopCount: 3,
      version: 3,
    },
    times: {
      courierReportedReturnAt: null,
      returnedAt: null,
      returnSource: null,
      returnedBy: null,
      collectedAt: null,
      collectedBy: null,
      settledAt: null,
      closedAt: null,
    },
    state: {
      financial: fields.financial ?? "NOT_COLLECTED",
      settlement: null,
      pendingReason: null,
    },
    current: {
      source: fields.source ?? "LIVE",
      receiptId: null,
      receiptCode: null,
      seq: null,
      partial: false,
      custody: {
        expectedCashCents: 11_490,
        cashSalesCents: 8_490,
        changeFundCents: 3_000,
        changeFundReturnedCents: null,
        count: null,
        ...fields.custody,
      },
      electronic: fields.electronic ?? [
        {
          deliveryId: "del-1045",
          stopCode: "#D-1045",
          method: "CREDIT_MACHINE",
          cents: 12_990,
          source: "COURIER_DECLARED",
          settled: false,
        },
      ],
      prepaid: [],
      notReceived: fields.notReceived ?? [],
      unknown: fields.unknown ?? [],
      stops: [],
    },
    revisions: [],
    remuneration: {
      state: "CALCULATED",
      cents: 2_450,
      calculatedCents: null,
      model: "PER_KM",
      perStop: [],
      reasons: [],
      paid: "NOT_TRACKED",
      ...fields.remuneration,
    },
  };
}

const { JSDOM } = createRequire(
  new URL("../../../web/package.json", import.meta.url),
)("jsdom");

async function mount(
  initial: CourierRunView,
  api: Partial<Record<string, unknown>> = {},
  hash = "",
) {
  const dom = new JSDOM("<!doctype html><main id='root'></main>", {
    url: `https://portal.example/pedir/e/token-do-recibo-20260928${hash}`,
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
  const app = mountCourierApp(root, "token-do-recibo-20260928", {
    api: {
      fetchRun: async () => structuredClone(view),
      reportArrived: async () => structuredClone(view),
      reportDelivered: async () => structuredClone(view),
      reportReturn: async () => structuredClone(view),
      verifyDeliveryCode: async () => structuredClone(view),
      sendPosition: async () => null,
      ...api,
    } as NonNullable<CourierAppDeps["api"]>,
    store: null,
    geolocation: null,
    now: () => 1000,
    timeZone: SP,
  });
  await tick();
  await tick();
  return {
    root,
    window,
    app,
    set(next: CourierRunView) {
      view = next;
    },
    click(selector: string) {
      const target = root.querySelector(selector) as HTMLElement | null;
      assert.ok(target, `missing control: ${selector}`);
      target.click();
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

const custody = (root: HTMLElement) =>
  root.querySelector('[data-section="custody"]');

/*
 * O PORTAL v2 (30/09/2026) mostra o dinheiro da loja DEPOIS do "Voltei", na
 * espera pela loja: a linha "Dinheiro para acertar" (o esperado do recibo) e
 * a custodia inteira recolhida em "Ver o recibo do dinheiro". Na volta, antes
 * do toque, o desenho e so o caminho ate a loja — o recibo ja e lido ali.
 */
const esperando = (raw: Raw) => {
  raw.run.canReturn = false;
  raw.run.courierReportedReturnAt = "2026-09-18T23:10:00.000Z";
};

test("V3-FIN06: na espera da loja, a custodia do SERVIDOR — esperado, vendas, fundo e os eletronicos por parada", async () => {
  const asked: string[] = [];
  const h = await mount(voltando(esperando), {
    fetchReceipt: async (_token: string, runId: string) => {
      asked.push(runId);
      return receipt();
    },
  });
  try {
    assert.deepEqual(asked, [RUN], "o recibo DESTA corrida, uma vez");
    const block = custody(h.root);
    assert.ok(block, "o bloco da custodia existe");
    assert.ok(
      block.closest('details[data-detail="custody"]'),
      "recolhida em Ver o recibo do dinheiro",
    );
    // A linha do desenho le o MESMO esperado do servidor.
    assert.match(
      text(h.root.querySelector(".crun-ledger")),
      /Dinheiro para acertar\s*R\$ 114,90/,
    );
    const said = text(block);
    assert.match(said, /Esperado pela loja\s*R\$ 114,90/);
    assert.match(said, /Vendas em dinheiro\s*R\$ 84,90/);
    assert.match(said, /Fundo de troco a devolver\s*R\$ 30,00/);
    assert.match(said, /#D-1045 · Crédito · R\$ 129,90/);
    assert.match(said, /Aguardando recolhimento/);
    // Antes do recolhimento nao ha contado: nada de "Contado" nem diferenca.
    assert.doesNotMatch(said, /Contado|Diferença/);
  } finally {
    h.close();
  }
});

test("V3-FIN06: esperado nulo (parada sem forma) vira frase, nunca numero", async () => {
  const h = await mount(voltando(esperando), {
    fetchReceipt: async () =>
      receipt({
        custody: { expectedCashCents: null },
        unknown: [{ deliveryId: "del-1042", stopCode: "#D-1042", remainingCents: 8_490, reason: "NO_METHOD", declaredTenderedCents: null }],
      }),
  });
  try {
    const said = text(custody(h.root));
    assert.match(said, /A loja confere 1 parada na volta/);
    assert.doesNotMatch(said, /Esperado pela loja/);
    // E a linha do desenho tambem nao inventa numero.
    assert.match(
      text(h.root.querySelector(".crun-ledger")),
      /Dinheiro para acertar\s*a loja confere/,
    );
  } finally {
    h.close();
  }
});

test("V3-FIN05 / FIN06: recolhida com acerto pendente — o contado e a diferenca da LOJA, e nunca 'encerrada' nem 'pago'", async () => {
  const collectedRun = "0f1e2d3c-4b5a-4968-8776-655443322110";
  const asked: string[] = [];
  const h = await mount(
    voltando((raw) => {
      raw.run.stops = [];
      raw.run.id = null;
      raw.run.canReturn = false;
      raw.run.settlement = {
        runId: collectedRun,
        collectedAt: "2026-09-18T23:20:00.000Z",
        reason: "CASH_REGISTER_CLOSED",
        pending: [],
      };
    }),
    {
      fetchReceipt: async (_token: string, runId: string) => {
        asked.push(runId);
        return receipt({
          runId: collectedRun,
          source: "REVISION",
          financial: "PENDING_REGISTER_CLOSED",
          custody: {
            expectedCashCents: 10_000,
            cashSalesCents: 7_000,
            count: {
              kind: "COUNTED",
              countedCashCents: 9_000,
              differenceCents: -1_000,
              hasReason: true,
              fromSeq: 1,
              fromReceiptId: "r1",
            },
          },
        });
      },
    },
  );
  try {
    assert.deepEqual(asked, [collectedRun]);
    const block = custody(h.root);
    assert.ok(block?.closest('[data-key="stl"]'), "no bloco do acerto");
    const said = text(block);
    assert.match(said, /Contado pela loja\s*R\$ 90,00/);
    assert.match(said, /Diferença\s*-R\$ 10,00/);
    assert.match(said, /Recolhida · acerto pendente na loja/);
    assert.doesNotMatch(said, /[Ee]ncerrad|\b[Pp]ag[oa]\b|[Tt]ransferid/);
  } finally {
    h.close();
  }
});

test("o recibo que nao vem (404, rede) diz que o resumo esta indisponivel — e o portal NAO vira 'link vencido'", async () => {
  const h = await mount(voltando(esperando), {
    fetchReceipt: async () => {
      throw new CourierRunError("gone", 404);
    },
  });
  try {
    assert.equal(h.app.state().phase, "ready");
    assert.match(text(h.root.querySelector("main")), /Resumo do dinheiro indisponível agora/);
    // Sem recibo, nenhum numero na linha do dinheiro.
    assert.match(
      text(h.root.querySelector(".crun-ledger")),
      /Dinheiro para acertar\s*—/,
    );
  } finally {
    h.close();
  }
});

test("o recibo e relido quando a revisao da vista muda — e so entao; na rua (sem volta) nao e lido", async () => {
  const asked: number[] = [];
  let revision = 10;
  const naRua = voltando((raw) => {
    raw.run.canReturn = false;
    raw.run.stops[1]!.courierReportedDeliveredAt = null;
    raw.run.stops[1]!.canDeliver = true;
  });
  const h = await mount(naRua, {
    fetchReceipt: async () => {
      asked.push(revision);
      return receipt();
    },
  });
  try {
    assert.deepEqual(asked, [], "na rua o foco e a proxima parada");
    h.set(voltando(() => {}, 11));
    revision = 11;
    await h.app.refresh();
    await tick();
    h.set(voltando(() => {}, 11));
    await h.app.refresh();
    await tick();
    h.set(voltando(() => {}, 12));
    revision = 12;
    await h.app.refresh();
    await tick();
    assert.deepEqual(asked, [11, 12]);
  } finally {
    h.close();
  }
});

test("V3-FIN06 / FIN07: 'Suas corridas' so carrega sob demanda, pagina pelo cursor, e o detalhe separa o dinheiro da loja do ganho dele", async () => {
  const pages: Array<string | null> = [];
  const other = "7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d";
  const h = await mount(
    voltando((raw) => {
      raw.run.canReturn = false;
    }),
    {
      fetchRuns: async (_token: string, cursor: string | null) => {
        pages.push(cursor);
        return cursor === null
          ? {
              items: [
                {
                  runId: RUN,
                  code: "9B8A71",
                  dispatchedAt: "2026-09-18T22:30:00.000Z",
                  returnedAt: "2026-09-18T23:20:00.000Z",
                  collectedAt: "2026-09-18T23:20:00.000Z",
                  closedAt: null,
                  stopCount: 3,
                  financialState: "PENDING_REGISTER_CLOSED",
                  pendingReason: "CASH_REGISTER_CLOSED",
                  expectedCashCents: 10_000,
                  countedCashCents: 9_000,
                  differenceCents: -1_000,
                },
              ],
              nextCursor: "c2",
              hasMore: true,
              asOf: "2026-09-18T23:30:00.000Z",
              pendingCount: 1,
            }
          : {
              items: [
                {
                  runId: other,
                  code: "4B3C2D",
                  dispatchedAt: "2026-09-17T20:00:00.000Z",
                  returnedAt: "2026-09-17T21:00:00.000Z",
                  collectedAt: "2026-09-17T21:00:00.000Z",
                  closedAt: "2026-09-17T21:00:00.000Z",
                  stopCount: 2,
                  financialState: "SETTLED",
                  pendingReason: null,
                  expectedCashCents: 5_000,
                  countedCashCents: 5_000,
                  differenceCents: 0,
                },
              ],
              nextCursor: null,
              hasMore: false,
              asOf: "2026-09-18T23:30:00.000Z",
              pendingCount: 1,
            };
      },
      fetchReceipt: async () =>
        receipt({
          source: "REVISION",
          financial: "PENDING_REGISTER_CLOSED",
          custody: {
            expectedCashCents: 10_000,
            count: {
              kind: "COUNTED",
              countedCashCents: 9_000,
              differenceCents: -1_000,
              hasReason: true,
              fromSeq: 1,
              fromReceiptId: "r1",
            },
          },
        }),
    },
    "#hoje",
  );
  try {
    assert.deepEqual(pages, [], "nada e lido ao abrir a aba");
    h.click('[data-action="runs"]');
    await tick();
    await tick();
    assert.deepEqual(pages, [null]);
    const list = () => text(h.root.querySelector('[data-key="runs"]'));
    assert.match(list(), /9B8A71/);
    assert.match(list(), /Recolhida · acerto pendente na loja/);
    h.click('[data-action="runs"][data-id="more"]');
    await tick();
    await tick();
    assert.deepEqual(pages, [null, "c2"]);
    assert.match(list(), /4B3C2D/);
    assert.match(list(), /Acerto concluído na loja/);
    assert.equal(h.root.querySelector('[data-action="runs"][data-id="more"]'), null);
    h.click(`[data-action="run"][data-id="${RUN}"]`);
    await tick();
    await tick();
    const detail = h.root.querySelector('[data-key="runs"]');
    const money = detail?.querySelector('[data-section="custody"]');
    const earnings = detail?.querySelector('[data-section="earnings"]');
    assert.ok(money && earnings, "dois blocos");
    assert.equal(money.contains(earnings), false);
    assert.equal(earnings.contains(money), false);
    assert.match(text(money), /Contado pela loja\s*R\$ 90,00/);
    assert.match(text(earnings), /Seu ganho nesta corrida/);
    assert.match(text(earnings), /R\$ 24,50/);
    assert.match(text(earnings), /Calculado\. Não sai do dinheiro da loja\./);
    assert.doesNotMatch(text(earnings), /\b[Pp]ag[oa]\b|[Tt]ransferid|R\$ 90|R\$ 100/);
  } finally {
    h.close();
  }
});

test("V3-FIN07: ganho sem valor ou em parte nunca vira numero cheio, e nunca 'pago'", async () => {
  const h = await mount(
    voltando((raw) => {
      raw.run.canReturn = false;
    }),
    {
      fetchRuns: async () => ({
        items: [
          {
            runId: RUN,
            code: "9B8A71",
            dispatchedAt: "2026-09-18T22:30:00.000Z",
            returnedAt: null,
            collectedAt: "2026-09-18T23:20:00.000Z",
            closedAt: null,
            stopCount: 3,
            financialState: "PENDING_NOT_RECEIVED",
            pendingReason: "STOP_NOT_RECEIVED",
            expectedCashCents: 10_000,
            countedCashCents: 10_000,
            differenceCents: 0,
          },
        ],
        nextCursor: null,
        hasMore: false,
        asOf: "2026-09-18T23:30:00.000Z",
        pendingCount: 1,
      }),
      fetchReceipt: async () =>
        receipt({
          remuneration: { state: "PARTIAL", cents: null, calculatedCents: 1_200 },
        }),
    },
    "#hoje",
  );
  try {
    h.click('[data-action="runs"]');
    await tick();
    await tick();
    h.click(`[data-action="run"][data-id="${RUN}"]`);
    await tick();
    await tick();
    const earnings = text(h.root.querySelector('[data-section="earnings"]'));
    assert.match(earnings, /R\$ 12,00/);
    assert.match(earnings, /Calculado em parte/);
    assert.doesNotMatch(earnings, /\b[Pp]ag[oa]\b|[Tt]ransferid/);
  } finally {
    h.close();
  }
});

/*
 * V3-FIN07 NO "HOJE" (Entregas V3 6.7): o servidor passou a contar a entrega
 * FEITA (o toque dele ou a baixa), nao a acertada, e marca cada linha como
 * ESTIMADA ate a volta registrada e CALCULADA depois. A tela diz isso — e nao
 * pode mais prometer que a relatada "entra quando o restaurante confirmar":
 * ela ja entrou. O que espera a loja e o acerto do dinheiro, e isso e da loja.
 */
test("V3-FIN07: o ganho do Hoje segue a entrega — a linha estimada diz 'estimado', a legenda conta as estimadas, e nada de 'entra quando o restaurante confirmar' nem 'pago'", () => {
  const raw = structuredClone(fixture) as Raw;
  raw.today = {
    delivered: 3,
    reported: 1,
    estimated: 1,
    km: 10.5,
    pay: {
      model: "FIXED_PER_DELIVERY",
      estado: "completo",
      cents: 2_100,
      calculadas: 3,
      pendentes: 0,
      motivos: [],
    },
  };
  const row = (code: string, km: number, payState: string) => ({
    deliveryId: `del-${code}`,
    code,
    neighborhood: "Pinheiros",
    dispatchedAt: "2026-09-18T22:31:00.000Z",
    deliveredAt: "2026-09-18T22:52:00.000Z",
    km,
    kmIncludesReturn: payState === "CALCULATED",
    payCents: 700,
    payReason: null,
    payState,
  });
  raw.history = [
    row("#D-2001", 2.1, "ESTIMATED"),
    row("#D-2002", 4.2, "CALCULATED"),
    row("#D-2003", 4.2, "CALCULATED"),
  ];
  const state = {
    ...reduce(initialState(), {
      type: "snapshot",
      view: parseRunView(raw),
      receivedAt: 1000,
      generation: 0,
      startedEpoch: 0,
    }),
    tab: "hoje" as const,
  };
  const html = renderApp(state, { nowPerf: 1000, timeZone: SP }).replace(
    / /g,
    " ",
  );
  // A linha ainda sem a volta: valor ESTIMADO, dito na propria linha (abaixo
  // do valor, em linha propria — ao lado do km ela espremia o bairro, 4.7).
  assert.equal(count(html, 'data-pay="estimated"'), 1);
  assert.ok(html.includes("R$ 7,00<small>estimado</small>"));
  assert.ok(html.includes("#D-2001 · 19:31 → 19:52 · 2,1 km"));
  // A que voltou: o valor, sem palavra nenhuma a mais — nunca "pago".
  assert.equal(count(html, '<span class="crun-hist__pay">R$ 7,00</span>'), 2);
  // O total e da mesma coorte da Central, e a legenda conta a estimada.
  assert.ok(html.includes("R$ 21,00"));
  assert.ok(html.includes("3 entregas com valor · 1 estimada até a volta"));
  // V3-UX08: entregas FEITAS; a relatada sem acerto e dinheiro da loja.
  assert.ok(html.includes("<p><b>3</b><span>entregas</span><small>1 ainda sem acerto com a loja</small></p>"));
  assert.doesNotMatch(html, /restaurante confirmar|entregas confirmadas/);
  const pay = html.slice(html.indexOf('class="crun-earncard"'));
  assert.doesNotMatch(pay, /\b[Pp]ago\b|[Tt]ransferid/);
});

test("nenhuma calculadora paralela: o portal nao faz conta com os numeros da custodia", () => {
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const fields =
    "expectedCashCents|cashSalesCents|changeFundCents|countedCashCents|differenceCents|calculatedCents";
  const arithmetic = new RegExp(
    `(?:\\b(?:${fields})\\b\\s*[-+*/]|[-+*/]\\s*[\\w.?]*\\b(?:${fields})\\b)`,
  );
  for (const name of readdirSync(dir).filter(
    (file) => file.endsWith(".ts") && !file.endsWith(".test.ts"),
  )) {
    const source = readFileSync(`${dir}${name}`, "utf8").replace(
      /\/\*[\s\S]*?\*\/|\/\/.*$/gm,
      "",
    );
    assert.doesNotMatch(source, arithmetic, name);
  }
});

test("V4: recibo informa espera local, fecha sem reabrir, mostra falha e permite nova leitura", async () => {
  const pending: Array<{
    resolve(value: unknown): void;
    reject(error: Error): void;
  }> = [];
  const h = await mount(
    parseRunView(structuredClone(fixture)),
    {
      fetchRuns: async () => ({
        items: [{ runId: RUN, code: "9B8A71", dispatchedAt: "2026-09-18T22:30:00.000Z", financialState: "NOT_COLLECTED" }],
        nextCursor: null,
      }),
      fetchReceipt: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
    },
    "#hoje",
  );
  const selector = `[data-action="run"][data-id="${RUN}"]`;
  const row = () => h.root.querySelector(selector)!.parentElement!;
  const button = () => h.root.querySelector(selector)!;
  try {
    h.click('[data-action="runs"]');
    await tick();
    h.click(selector);
    assert.equal(pending.length, 1);
    assert.equal(button().getAttribute("aria-expanded"), "true");
    assert.equal(button().getAttribute("aria-busy"), "true");
    assert.equal(text(row().querySelector('[role="status"]')), "Carregando recibo…");
    assert.equal(row().querySelector('[data-section="custody"]'), null);
    assert.equal(row().querySelector('[data-section="earnings"]'), null);

    h.click(selector);
    assert.equal(button().getAttribute("aria-expanded"), "false");
    assert.equal(button().hasAttribute("aria-busy"), false);
    assert.equal(row().querySelector('[role="status"]'), null);
    pending[0]!.resolve(receipt());
    await tick();
    assert.equal(row().querySelector('[data-section="custody"]'), null, "a resposta tardia não reabre a linha");

    h.click(selector);
    assert.equal(pending.length, 2);
    pending[1]!.reject(new Error("offline"));
    await tick();
    assert.equal(button().hasAttribute("aria-busy"), false);
    assert.equal(row().querySelector('[role="status"]'), null);
    assert.match(text(row()), /Resumo do dinheiro indisponível agora/);
    assert.equal(row().querySelector('[data-section="custody"]'), null);

    h.click(selector);
    h.click(selector);
    assert.equal(pending.length, 3);
    assert.equal(button().getAttribute("aria-busy"), "true");
    assert.equal(text(row().querySelector('[role="status"]')), "Carregando recibo…");
    assert.doesNotMatch(text(row()), /indisponível/);
    pending[2]!.resolve(receipt());
    await tick();
    assert.equal(button().hasAttribute("aria-busy"), false);
    assert.equal(row().querySelector('[role="status"]'), null);
    assert.ok(row().querySelector('[data-section="custody"]'));
    assert.ok(row().querySelector('[data-section="earnings"]'));

    // A mesma corrida tem outro GET ao reabrir: o mais antigo responde por último.
    h.click(selector);
    h.click(selector);
    const oldRead = pending[3]!;
    h.click(selector);
    h.click(selector);
    assert.equal(pending.length, 5);
    pending[4]!.resolve(receipt({ custody: { expectedCashCents: 22_000 } }));
    await tick();
    assert.match(text(row().querySelector('[data-section="custody"]')), /R\$ 220,00/);
    oldRead.resolve(receipt({ custody: { expectedCashCents: 11_000 } }));
    await tick();
    assert.match(text(row().querySelector('[data-section="custody"]')), /R\$ 220,00/);
    assert.doesNotMatch(text(row().querySelector('[data-section="custody"]')), /R\$ 110,00/);
  } finally {
    h.close();
  }
});
