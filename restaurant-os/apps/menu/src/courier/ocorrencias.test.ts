import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

import { mountCourierApp, type CourierAppDeps } from "./app.ts";
import { CourierRunError, parseRunView, type CourierRunView } from "./api.ts";
import fixture from "./fixtures/run.json" with { type: "json" };
import { renderApp } from "./render.ts";
import { initialState, reduce } from "./state.ts";

/*
 * AS OCORRENCIAS NO PORTAL (Entregas V3 4.7): "Tive um problema" na parada e
 * na corrida, o acompanhamento (nao um toast), a instrucao da loja com
 * "Entendi", a volta com a mercadoria, o acerto pendente e a correcao da
 * declaracao da porta. DOM de verdade (jsdom), API dublada: o que a tela diz,
 * o que ela manda e o que ela NAO manda.
 */

const SP = "America/Sao_Paulo";
const RUN = "5d7b3c2a-1f4e-4c8b-9a6d-2e1f0c9b8a71";
const KEY = (kind: string, target: string, attempt: number) =>
  new RegExp(
    `^courier\\.v2\\.${kind}\\.${RUN}\\.${target}\\.${attempt}\\.[0-9a-f]{32}$`,
  );
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const text = (node: Element | null | undefined) =>
  (node?.textContent ?? "").replace(/ /g, " ");

type Raw = Record<string, unknown> & {
  run: Record<string, unknown> & { stops: Array<Record<string, unknown>> };
};

/** A vista de uma API 4.5+: revisao, tentativa e as capacidades anunciadas. */
function v3(
  mutate: (raw: Raw) => void = () => {},
  options: Readonly<{ revision?: number; incidents?: boolean }> = {},
): CourierRunView {
  const raw = structuredClone(fixture) as Raw;
  raw.sync = { revision: options.revision ?? 10, channel: null };
  raw.capabilities = {
    doorPaymentV2: true,
    incidents: options.incidents ?? true,
  };
  raw.run.id = RUN;
  raw.run.dispatchedAt = "2026-09-18T22:30:00.000Z";
  raw.run.legacy = false;
  raw.run.incidents = [];
  raw.run.goodsToReturn = [];
  raw.run.settlement = null;
  for (const stop of raw.run.stops) {
    stop.attempt = { runId: RUN, no: 1 };
    stop.incidents = [];
    stop.returningGoods = false;
    stop.attemptEndedAt = null;
  }
  mutate(raw);
  return parseRunView(raw);
}

const stopOf = (raw: Raw, id: string) =>
  raw.run.stops.find((stop) => stop.deliveryId === id)!;

/** A ocorrencia como a vista do servidor a manda (`courierIncidentView`). */
function incident(
  fields: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    id: "inc-1",
    intentId: "0".repeat(32),
    kind: "CUSTOMER_ABSENT",
    status: "OPEN",
    stage: "SENT",
    notifiedAt: null,
    seenAt: null,
    instruction: null,
    resolution: null,
    goodsCustody: null,
    version: 1,
    ...fields,
  };
}

type Call = Readonly<{
  path: string;
  key: string;
  body: Record<string, unknown> | null;
}>;

const { JSDOM } = createRequire(
  new URL("../../../web/package.json", import.meta.url),
)("jsdom");

async function mount(
  initial: CourierRunView,
  post: (call: Call) => CourierRunView | Promise<CourierRunView> = () =>
    structuredClone(initial),
  api: Partial<NonNullable<CourierAppDeps["api"]>> = {},
) {
  const dom = new JSDOM("<!doctype html><main id='root'></main>", {
    url: "https://portal.example/pedir/e/token-da-ocorrencia-2026",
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
  const record = async (
    path: string,
    deps?: { idempotencyKey?: string; body?: string | null },
  ) => {
    const call = {
      path,
      key: deps?.idempotencyKey ?? "",
      body: deps?.body
        ? (JSON.parse(deps.body) as Record<string, unknown>)
        : null,
    };
    calls.push(call);
    return structuredClone(await post(call));
  };
  const app = mountCourierApp(root, "token-da-ocorrencia-2026", {
    api: {
      fetchRun: async () => structuredClone(view),
      reportArrived: async () => structuredClone(view),
      reportDelivered: async (_token, id, _declaration, deps) =>
        record(`/stops/${id}/delivered`, deps),
      reportReturn: async () => structuredClone(view),
      verifyDeliveryCode: async () => structuredClone(view),
      sendPosition: async () => null,
      postCommand: async (
        _token: string,
        path: string,
        deps?: { idempotencyKey?: string; body?: string | null },
      ) => record(path, deps),
      ...api,
    } as NonNullable<CourierAppDeps["api"]>,
    store: null,
    geolocation: null,
    now: () => 1000,
    timeZone: SP,
  });
  await tick();
  const control = (selector: string) => {
    const target = root.querySelector(selector) as HTMLElement | null;
    assert.ok(target, `missing control: ${selector}`);
    return target;
  };
  return {
    root,
    window,
    app,
    calls,
    set(next: CourierRunView) {
      view = next;
    },
    click(selector: string) {
      control(selector).click();
    },
    control,
    type(selector: string, value: string) {
      const field = control(selector) as HTMLInputElement;
      field.value = value;
      field.dispatchEvent(new window.Event("input", { bubbles: true }));
    },
    card: (id = "del-1042") => root.querySelector(`[data-stop="${id}"]`),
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

const inc = (id: string, value: string) =>
  `[data-action="inc"][data-id="${id}"][data-method="${value}"]`;
const REPORT = '[data-action="report"][data-id="del-1042"]';
/*
 * NO PORTAL v2 (30/09/2026) "Tive um problema" e uma FOLHA de baixo: na
 * parada da vez ela abre do detalhe da entrega (ou da porta); a da corrida,
 * do fim da rota. O acompanhamento continua no contexto da parada.
 */
const OPEN_DETAIL = '[data-action="open-stop"][data-id="del-1042"]';
const OPEN_SHEET = '[data-action="incident-open"][data-id="del-1042"]';
const SHEET = '.crun-sheet[data-sheet="incident"]';

test("V3-INC01 no portal: relatar na parada leva o envelope v2 e o acompanhamento fica NO CARTAO, de 'Enviado' a 'Em analise', a cada leitura", async () => {
  const sent = (
    stage: string,
    revision: number,
    extra: Record<string, unknown> = {},
  ) =>
    v3(
      (raw) => {
        stopOf(raw, "del-1042").incidents = [
          incident({ stage, intentId: intent, ...extra }),
        ];
      },
      { revision },
    );
  let intent = "";
  const h = await mount(v3(), (call) => {
    intent = String(call.body?.intentId ?? "");
    return sent("SENT", 11);
  });
  try {
    // A folha abre do detalhe da parada da vez — e nao de outra parada.
    h.click(OPEN_DETAIL);
    assert.match(text(h.control(OPEN_SHEET)), /Tive um problema/);
    h.click(OPEN_SHEET);
    const panel = h.control(SHEET);
    assert.match(text(panel.querySelector("h2")), /O que aconteceu\?/);
    assert.equal(
      panel.querySelector('[role="dialog"]')?.getAttribute("aria-modal"),
      "true",
    );
    // Sem tipo escolhido, "Avisar a loja" nao sai.
    assert.equal((h.control(REPORT) as HTMLButtonElement).disabled, true);
    h.click(inc("del-1042", "kind:CUSTOMER_ABSENT"));
    h.type(
      'input[data-action="inc-note"][data-id="del-1042"]',
      "Portão fechado",
    );
    h.click(REPORT);
    // Duplo toque: um POST so.
    h.click(REPORT);
    await tick();
    await tick();
    assert.equal(h.calls.length, 1);
    const [call] = h.calls;
    assert.equal(call!.path, "/stops/del-1042/incidents");
    assert.match(call!.key, KEY("incident", "del-1042", 1));
    assert.deepEqual(call!.body, {
      runId: RUN,
      attempt: 1,
      kind: "CUSTOMER_ABSENT",
      note: "Portão fechado",
      intentId: call!.key.split(".").at(-1),
    });
    // Aceito, a folha fecha: um segundo "Avisar" seria outro relato.
    assert.equal(h.root.querySelector(SHEET), null);
    // O acompanhamento e da parada, com identidade propria — nao um aviso da
    // pagina que a proxima leitura apaga.
    const strip = () => h.card()?.querySelector('[data-key="i:inc-1"]');
    assert.match(text(strip()), /Cliente não atende · Enviado à loja/);
    h.set(sent("NOTIFIED", 12, { notifiedAt: "2026-09-18T23:00:00.000Z" }));
    await h.app.refresh();
    assert.match(text(strip()), /Loja avisada/);
    h.set(sent("SEEN", 13, { seenAt: "2026-09-18T23:01:00.000Z" }));
    await h.app.refresh();
    assert.match(text(strip()), /Em análise pela loja/);
    assert.doesNotMatch(text(strip()), /Loja avisada|Enviado à loja/);
  } finally {
    h.close();
  }
});

test("V3-INC01 no portal: 'Tive um problema na corrida' manda COURIER_UNABLE pela rota da corrida, com a chave de nivel corrida", async () => {
  const h = await mount(v3(), (call) =>
    v3(
      (raw) => {
        raw.run.incidents = [
          incident({
            id: "inc-run",
            kind: "COURIER_UNABLE",
            intentId: call.body?.intentId,
          }),
        ];
      },
      { revision: 11 },
    ),
  );
  try {
    // "Não consigo seguir a rota", no fim da rota: a folha da corrida ja abre
    // com o unico tipo dela escolhido.
    h.click('[data-action="incident-open"][data-id="run"]');
    assert.equal(
      h.control(inc("run", "kind:COURIER_UNABLE")).getAttribute("aria-pressed"),
      "true",
    );
    h.click('[data-action="report"][data-id="run"]');
    await tick();
    await tick();
    assert.equal(h.calls.length, 1);
    const [call] = h.calls;
    assert.equal(call!.path, "/incidents");
    assert.match(call!.key, KEY("incident", "run", 0));
    assert.deepEqual(call!.body, {
      runId: RUN,
      attempt: 0,
      kind: "COURIER_UNABLE",
      intentId: call!.key.split(".").at(-1),
    });
    assert.match(
      text(h.root.querySelector('[data-key="i:inc-run"]')),
      /Não consigo seguir · Enviado à loja/,
    );
  } finally {
    h.close();
  }
});

test("V3-INC05 no portal: relato sem resposta fica incerto no cartao, com o painel travado no que foi enviado; 'Conferir envio' reenvia a MESMA chave e o MESMO corpo", async () => {
  let drop = true;
  const h = await mount(v3(), (call) => {
    if (drop) {
      drop = false;
      throw new CourierRunError("network", 0);
    }
    return v3(
      (raw) => {
        stopOf(raw, "del-1042").incidents = [
          incident({ intentId: call.body?.intentId, kind: "WRONG_ADDRESS" }),
        ];
      },
      { revision: 11 },
    );
  });
  try {
    h.click(OPEN_DETAIL);
    h.click(OPEN_SHEET);
    h.click(inc("del-1042", "kind:WRONG_ADDRESS"));
    h.click(REPORT);
    await tick();
    await tick();
    assert.match(
      text(h.card()),
      /Envio sem confirmação: não sabemos se a loja recebeu/,
    );
    // Sem desfecho, a folha fica aberta e travada no que saiu: outro tipo
    // agora seria outra intencao por cima.
    assert.ok(h.root.querySelector(SHEET));
    assert.equal(
      (h.control(inc("del-1042", "kind:CUSTOMER_ABSENT")) as HTMLButtonElement)
        .disabled,
      true,
    );
    assert.equal(
      h
        .control(inc("del-1042", "kind:WRONG_ADDRESS"))
        .getAttribute("aria-pressed"),
      "true",
    );
    h.click('[data-stop="del-1042"] [data-action="reconcile"]');
    await tick();
    await tick();
    assert.equal(h.calls.length, 2);
    assert.equal(h.calls[1]!.key, h.calls[0]!.key, "a mesma chave");
    assert.deepEqual(h.calls[1]!.body, h.calls[0]!.body, "o mesmo corpo");
    assert.doesNotMatch(
      text(h.card()),
      /Envio sem confirmação: não sabemos se a loja recebeu/,
    );
    assert.match(
      text(h.card()?.querySelector('[data-key="i:inc-1"]')),
      /Endereço errado · Enviado à loja/,
    );
  } finally {
    h.close();
  }
});

test("V3-INC05 no portal: a leitura que ja mostra a intencao confirma o relato incerto sem reenviar nada", async () => {
  let intent = "";
  const h = await mount(v3(), (call) => {
    intent = String(call.body?.intentId ?? "");
    throw new CourierRunError("network", 0);
  });
  try {
    h.click(OPEN_DETAIL);
    h.click(OPEN_SHEET);
    h.click(inc("del-1042", "kind:ACCESS_BLOCKED"));
    h.click(REPORT);
    await tick();
    await tick();
    assert.match(
      text(h.card()),
      /Envio sem confirmação: não sabemos se a loja recebeu/,
    );
    h.set(
      v3(
        (raw) => {
          stopOf(raw, "del-1042").incidents = [
            incident({
              intentId: intent,
              kind: "ACCESS_BLOCKED",
              stage: "NOTIFIED",
            }),
          ];
        },
        { revision: 11 },
      ),
    );
    await h.app.refresh();
    assert.equal(h.calls.length, 1, "nada foi reenviado");
    assert.doesNotMatch(
      text(h.card()),
      /Envio sem confirmação: não sabemos se a loja recebeu/,
    );
    assert.match(text(h.card()), /Não consigo entrar · Loja avisada/);
  } finally {
    h.close();
  }
});

test("V3-INC04 no portal: a instrucao da loja aparece no cartao com 'Entendi'; o ack leva a intencao e o numero da instrucao; depois diz a hora da confirmacao", async () => {
  const withInstruction = (acked: boolean, revision: number) =>
    v3(
      (raw) => {
        stopOf(raw, "del-1042").incidents = [
          incident({
            status: "IN_REVIEW",
            stage: "SEEN",
            notifiedAt: "2026-09-18T23:00:00.000Z",
            seenAt: "2026-09-18T23:01:00.000Z",
            instruction: {
              text: "Toque o interfone 2",
              seq: 1,
              at: "2026-09-18T23:02:00.000Z",
              acked,
              ackedAt: acked ? "2026-09-18T23:03:00.000Z" : null,
            },
          }),
        ];
      },
      { revision },
    );
  const h = await mount(withInstruction(false, 10), () =>
    withInstruction(true, 11),
  );
  try {
    const strip = () => h.card()?.querySelector('[data-key="i:inc-1"]');
    // Tres fatos, tres frases: a analise da loja, a instrucao, e (depois) a
    // confirmacao dele. Nenhuma implica a outra.
    assert.match(text(strip()), /Em análise pela loja/);
    assert.match(text(strip()), /Loja: “Toque o interfone 2”/);
    assert.doesNotMatch(text(strip()), /Você confirmou/);
    h.click('[data-action="ack"][data-id="inc-1"]');
    await tick();
    await tick();
    assert.equal(h.calls.length, 1);
    const [call] = h.calls;
    assert.equal(call!.path, "/incidents/inc-1/ack");
    assert.match(
      call!.key,
      /^courier\.v2\.ack\.[A-Za-z0-9._:-]+\.[0-9a-f]{32}$/,
    );
    assert.deepEqual(call!.body, {
      instructionSeq: 1,
      intentId: call!.key.split(".").at(-1),
    });
    assert.match(text(strip()), /Você confirmou às 20:03/);
    assert.equal(strip()?.querySelector('[data-action="ack"]'), null);
  } finally {
    h.close();
  }
});

test("V3-INC04 / V3-UX06: a instrucao que chega enquanto ele digita a observacao nao tira o foco, o texto nem o cursor", async () => {
  const h = await mount(v3());
  try {
    h.click(OPEN_DETAIL);
    h.click(OPEN_SHEET);
    h.click(inc("del-1042", "kind:ORDER_PROBLEM"));
    // A observacao mora em "Adicionar observação": ele abre e digita.
    (
      h.control(
        'details[data-detail="inc-note:del-1042"]',
      ) as HTMLDetailsElement
    ).open = true;
    const selector = 'input[data-action="inc-note"][data-id="del-1042"]';
    const field = h.control(selector) as HTMLInputElement;
    field.focus();
    field.value = "Falta o refri";
    field.dispatchEvent(new h.window.Event("input", { bubbles: true }));
    field.setSelectionRange(5, 5);
    h.set(
      v3(
        (raw) => {
          stopOf(raw, "del-1042").incidents = [
            incident({
              id: "inc-9",
              stage: "SEEN",
              instruction: {
                text: "Aguarde na portaria",
                seq: 1,
                at: "2026-09-18T23:02:00.000Z",
                acked: false,
                ackedAt: null,
              },
            }),
          ];
        },
        { revision: 11 },
      ),
    );
    await h.app.refresh();
    assert.match(text(h.card()), /Loja: “Aguarde na portaria”/);
    assert.equal(h.root.querySelector(selector), field, "o MESMO campo");
    assert.equal(h.window.document.activeElement, field);
    assert.equal(field.value, "Falta o refri");
    assert.equal(field.selectionStart, 5);
    // O sub-motivo do pedido continua escolhivel e o rascunho foi mantido.
    assert.equal(
      h
        .control(inc("del-1042", "kind:ORDER_PROBLEM"))
        .getAttribute("aria-pressed"),
      "true",
    );
    assert.ok(h.root.querySelector(inc("del-1042", "reason:ITEM_MISSING")));
  } finally {
    h.close();
  }
});

test("V3-INC03 no portal: a parada cuja volta a loja autorizou diz para voltar com a mercadoria — nao e a ativa — e a volta lista a mercadoria", async () => {
  const view = v3((raw) => {
    const back = stopOf(raw, "del-1042");
    back.returningGoods = true;
    back.attemptEndedAt = "2026-09-18T23:05:00.000Z";
    back.canArrive = false;
    back.incidents = [
      incident({
        status: "RESOLVED",
        stage: "RESOLVED",
        resolution: { code: "RETURN_TO_STORE", at: "2026-09-18T23:05:00.000Z" },
        goodsCustody: "WITH_COURIER",
      }),
    ];
    const last = stopOf(raw, "del-1045");
    last.courierReportedDeliveredAt = "2026-09-18T23:04:00.000Z";
    last.canDeliver = false;
    raw.run.canReturn = true;
    raw.run.goodsToReturn = [
      {
        deliveryId: "del-1042",
        code: "#D-1042",
        reason: "RETURN_AUTHORIZED",
        incidentId: "inc-1",
      },
    ];
  });
  const html = renderApp(
    reduce(initialState(), {
      type: "snapshot",
      view,
      receivedAt: 1000,
      generation: 0,
      startedEpoch: 0,
    }),
    { nowPerf: 1000, timeZone: SP },
  );
  // Todas as outras relatadas e o servidor libera o "Voltei": e a volta. A
  // parada da mercadoria esta no resumo da saida, com a resolucao da loja, e
  // nenhuma chegada e oferecida a ela.
  const row = html.slice(
    html.indexOf('data-id="del-1042"'),
    html.indexOf("</button>", html.indexOf('data-id="del-1042"')),
  );
  assert.match(
    row,
    /#D-1042 · Volte com a mercadoria para a loja · Loja: volte com a mercadoria/,
  );
  assert.doesNotMatch(html, /data-action="arrive"/);
  const inicio = html.indexOf('class="crun-goods"');
  assert.ok(inicio > 0, "a lista da mercadoria existe");
  const goods = html.slice(inicio, html.indexOf("</section>", inicio));
  assert.match(goods, /Leve de volta para a loja/);
  assert.match(goods, /#D-1042 · volta autorizada/);
  assert.match(html, /<section class="crun-ret" data-state="return"/);
  assert.match(html, /class="crun-cta" data-tone="warn" data-action="return"/);
});

test("V3-INC07 / V3-FIN05 no portal: recolhido com acerto pendente — o bloco lista o que a conta ainda deve, sem dizer 'encerrada' nem 'pago'", () => {
  const view = v3((raw) => {
    raw.run.stops = [];
    raw.run.canReturn = false;
    raw.run.settlement = {
      runId: RUN,
      collectedAt: "2026-09-18T23:20:00.000Z",
      reason: "STOP_NOT_RECEIVED",
      pending: [
        {
          deliveryId: "del-1042",
          code: "#D-1042",
          kind: "PAYMENT_NOT_RECEIVED",
          incidentId: "inc-7",
          openCents: 8490,
        },
      ],
    };
  });
  const html = renderApp(
    reduce(initialState(), {
      type: "snapshot",
      view,
      receivedAt: 1000,
      generation: 0,
      startedEpoch: 0,
    }),
    { nowPerf: 1000, timeZone: SP },
  ).replace(/ /g, " ");
  const inicio = html.indexOf('data-key="stl"');
  assert.ok(inicio > 0, "o bloco do acerto existe");
  const block = html.slice(inicio, html.indexOf("</section>", inicio));
  assert.match(block, /Acerto pendente com a loja/);
  assert.match(block, /#D-1042 · Pagamento não recebido · em aberto R\$ 84,90/);
  assert.doesNotMatch(block, /[Ee]ncerrad|[Pp]ago\b|[Aa]certad/);
});

test("sem a capacidade `incidents` (API anterior ao 4.5) o painel nao aparece e nada muda no cartao", () => {
  const html = renderApp(
    reduce(initialState(), {
      type: "snapshot",
      view: v3(() => {}, { incidents: false }),
      receivedAt: 1000,
      generation: 0,
      startedEpoch: 0,
    }),
    { nowPerf: 1000, timeZone: SP },
  );
  assert.doesNotMatch(html, /Tive um problema|data-action="report"/);
});

/* ── A correcao da declaracao (servidor do 4.3, D2) ─────────────────────── */

const DOOR = {
  method: "CASH_ON_DELIVERY",
  changeForCents: null,
  totalCents: 7000,
  declared: null,
  needsDeclaration: false,
  state: "DUE",
  dueCents: 7000,
  expected: "CASH_ON_DELIVERY",
  allowedMethods: ["CASH", "DEBIT_MACHINE", "PIX_EXTERNAL"],
  basis: { dueCents: 7000, state: "DUE", declarationRevision: 1 },
  proven: { paidCents: 0, online: "NONE" },
};

function declared(correctable: boolean, revision = 1, revisionOfView = 10) {
  return v3(
    (raw) => {
      stopOf(raw, "del-1041").payment = {
        ...DOOR,
        basis: { ...DOOR.basis, declarationRevision: revision },
        declaration: {
          id: "decl-1",
          revision,
          outcome: "RECEIVED",
          reasonCode: null,
          parts: [{ method: "CASH", amountCents: 7000, tenderedCents: 10000 }],
          receivedCents: 7000,
          changeCents: 3000,
          at: "2026-09-18T22:51:00.000Z",
          correctable,
        },
      };
    },
    { revision: revisionOfView },
  );
}

const FIX = '[data-action="payment"][data-id="del-1041"]';
const payChip = (value: string) =>
  `[data-action="pay"][data-id="del-1041"][data-method="${value}"]`;
// No Portal v2 a correcao mora no detalhe da entrega relatada.
const OPEN_DONE = '[data-action="open-stop"][data-id="del-1041"]';

test("correcao da declaracao (D2): a parada relatada diz o que foi informado, e 'Corrigir pagamento' manda o envelope v2 com a revisao na base", async () => {
  const h = await mount(declared(true), () => declared(true, 2, 11));
  try {
    h.click(OPEN_DONE);
    const card = () => h.card("del-1041");
    assert.equal(card()?.className, "crun-detail");
    assert.match(text(card()), /Informado: R\$ 70,00 em dinheiro/);
    assert.ok(card()?.querySelector('details[data-detail="fix:del-1041"]'));
    h.click(payChip("method:PIX_EXTERNAL"));
    assert.equal(text(h.control(FIX)), "Corrigir pagamento");
    assert.equal(
      text(card()?.querySelector(".crun-commit")),
      "Ao corrigir, você informa: recebeu R$ 70,00 em Pix.",
    );
    h.click(FIX);
    await tick();
    await tick();
    assert.equal(h.calls.length, 1);
    const [call] = h.calls;
    assert.equal(call!.path, "/stops/del-1041/payment");
    assert.match(call!.key, KEY("payment", "del-1041", 1));
    assert.deepEqual(call!.body, {
      runId: RUN,
      attempt: 1,
      paymentBasis: { dueCents: 7000, state: "DUE", declarationRevision: 1 },
      payment: {
        outcome: "RECEIVED",
        parts: [{ method: "PIX_EXTERNAL", amountCents: 7000 }],
      },
      intentId: call!.key.split(".").at(-1),
    });
  } finally {
    h.close();
  }
});

test("correcao da declaracao: a base recusada (409) diz 'O valor mudou — confira' no cartao; sem `correctable` nao ha correcao", async () => {
  const h = await mount(declared(true), () => {
    throw new CourierRunError(
      "conflict",
      409,
      null,
      "COURIER_PAYMENT_BASIS_CHANGED",
    );
  });
  try {
    h.click(OPEN_DONE);
    h.click(payChip("mode:none"));
    assert.equal(text(h.control(FIX)), "Corrigir pagamento");
    assert.equal(
      text(h.card("del-1041")?.querySelector(".crun-commit")),
      "Ao corrigir, você informa: não recebeu o pagamento.",
    );
    h.click(FIX);
    await tick();
    await tick();
    assert.match(text(h.card("del-1041")), /O valor mudou — confira/);
  } finally {
    h.close();
  }
  const html = renderApp(
    reduce(initialState(), {
      type: "snapshot",
      view: declared(false),
      receivedAt: 1000,
      generation: 0,
      startedEpoch: 0,
    }),
    { nowPerf: 1000, timeZone: SP },
  );
  assert.doesNotMatch(html, /data-detail="fix:|data-action="payment"/);
});

test("correcao da declaracao: depois do 'Concluir', a correcao comeca do zero — a escolha feita para concluir nao vira a correcao", async () => {
  const active = v3((raw) => {
    Object.assign(stopOf(raw, "del-1042"), {
      // Na porta: a chegada ja foi relatada.
      arrivedAt: "2026-09-18T23:02:00.000Z",
      canArrive: false,
      payment: {
        ...DOOR,
        basis: { ...DOOR.basis, declarationRevision: null },
        declaration: null,
      },
    });
  });
  const reported = v3(
    (raw) => {
      Object.assign(stopOf(raw, "del-1042"), {
        courierReportedDeliveredAt: "2026-09-18T23:06:00.000Z",
        canArrive: false,
        canDeliver: false,
        payment: {
          ...DOOR,
          declaration: {
            id: "decl-9",
            revision: 1,
            outcome: "RECEIVED",
            reasonCode: null,
            parts: [
              {
                method: "PIX_EXTERNAL",
                amountCents: 7000,
                tenderedCents: null,
              },
            ],
            receivedCents: 7000,
            changeCents: 0,
            at: "2026-09-18T23:06:00.000Z",
            correctable: true,
          },
        },
      });
    },
    { revision: 11 },
  );
  const h = await mount(active, () => reported);
  try {
    // A porta: "Pagou de outro jeito?" → Pix; o pagamento confirmado; "Entreguei".
    h.click('[data-action="door"][data-id="del-1042"]');
    h.click(
      '[data-action="pay"][data-id="del-1042"][data-method="method:PIX_EXTERNAL"]',
    );
    h.click('[data-action="pay-ok"][data-id="del-1042"]');
    h.click('[data-action="deliver"][data-id="del-1042"]');
    await tick();
    await tick();
    assert.equal(h.calls.length, 1);
    assert.deepEqual(
      (h.calls[0]!.body?.payment as { parts: unknown[] }).parts,
      [{ method: "PIX_EXTERNAL", amountCents: 7000 }],
    );
    // A porta fechou; o detalhe da relatada traz a correcao do zero.
    h.click('[data-action="open-stop"][data-id="del-1042"]');
    assert.match(text(h.card()), /Informado: R\$ 70,00 em Pix/);
    assert.equal(
      text(h.card()?.querySelector(".crun-commit")),
      "Ao corrigir, você informa: recebeu R$ 70,00 em dinheiro.",
      "a forma esperada da porta, nao a escolha do Concluir",
    );
  } finally {
    h.close();
  }
});

/* ── V3-UX08: entrega, presenca e dinheiro em eixos separados ─────────────── */

test("V3-UX08: a entrega relatada nao pede confirmacao do restaurante; a volta diz 'retorno informado' e 'aguardando recolhimento'", () => {
  const draw = (view: CourierRunView) =>
    renderApp(
      reduce(initialState(), {
        type: "snapshot",
        view,
        receivedAt: 1000,
        generation: 0,
        startedEpoch: 0,
      }),
      { nowPerf: 1000, timeZone: SP },
    );
  const rota = draw(v3());
  assert.doesNotMatch(rota, /o restaurante confirma|aguardando o restaurante/);
  // A pilula do Portal v2 e uma palavra; o "1 de 3 feitas" conta as relatadas.
  assert.match(
    rota,
    /<p class="crun-pill" data-tone="accent"><i aria-hidden="true"><\/i>Em rota<\/p>/,
  );
  assert.match(rota, /1 de 3 feitas/);
  assert.match(rota, /#D-1041 · entregue 19:51 · aguardando recolhimento/);
  const voltou = draw(
    v3((raw) => {
      for (const stop of raw.run.stops) {
        stop.courierReportedDeliveredAt ??= "2026-09-18T23:05:00.000Z";
        stop.canArrive = false;
        stop.canDeliver = false;
      }
      raw.run.courierReportedReturnAt = "2026-09-18T23:12:00.000Z";
    }),
  );
  // A espera pela loja: ele esta na loja; o que falta e o recolhimento.
  assert.match(
    voltou,
    /<p class="crun-pill" data-tone="ok"><i aria-hidden="true"><\/i>Na loja<\/p>/,
  );
  assert.match(voltou, /Retorno informado às 20:12 · aguardando recolhimento/);
  assert.doesNotMatch(voltou, /o restaurante confirma|Relatado às/);
});
