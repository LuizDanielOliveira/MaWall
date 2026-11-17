import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  initPtBrI18n,
  registerTsxHooks,
  staticMarkup,
} from "./testing/mount-tsx.mjs";

/**
 * A COZINHA CONTA PELA HORA DO SERVIDOR (cacada de 16/11/2026, H3a-1 e H5b-1).
 *
 * K1 do pronto pelo tempo: "a hora do servidor manda; nada vence antes". A
 * Tela de Tudo ja somava a diferenca servidor - aparelho; o KDS lia o
 * `Date.now` do aparelho. Com o aparelho 10 min adiantado, a faixa "Ja deu o
 * tempo · confirme se saiu" e o anel em atencao acendiam ~8 min antes do
 * "deve estar pronto" do servidor (a Tela de Tudo dizia "pronto em 8 min");
 * atrasado 10 min, a comanda vencida ficava sem faixa.
 *
 * O que estas provas travam:
 *  1. o relogio do KDS (`useKdsNow`, `useKdsWallClock`) conta pela diferenca
 *     medida na resposta de GET /kitchen/ready-clock; a faixa e o anel do
 *     cartao seguem o "deve" do servidor, nos dois sentidos;
 *  2. o desfazer de 5 s continua do aparelho (o `commitAt` nasce do
 *     `Date.now`), mesmo com a diferenca de 10 min;
 *  3. o relogio grosso do board (a ordem, os contadores e o som) soma a mesma
 *     diferenca;
 *  4. a falha passageira da rota (rede, 5xx) tenta de novo em 15 s tambem com
 *     o tempo real ligado; a recusa (401, 403, 404) nao martela a rota;
 *  5. o board entrega `serverNow` e `dataUpdatedAt` ao relogio.
 */
registerTsxHooks({
  stubs: {
    "/app/use-branch-settings-context.ts":
      'export function useBranchSettingsContext() { return { regionalization: { locale: "pt-BR", timeZone: "America/Sao_Paulo" }, settings: null, isLoading: false, isRegionalizationLoading: false }; }',
    "/lib/api.ts":
      "export const api = {}; export class ApiError extends Error {}",
    "/components/documents/PrintButton.tsx":
      "export function PrintButton() { return null; }",
  },
});

const { createElement } = await import("react");
const { buildTicketVM } = await import("../kds/kds-model.ts");
const {
  KdsReadyClockContext,
  READY_CLOCK_RETRY_MS,
  readyClockRefetchMs,
} = await import("../kds/kds-ready-clock-context.ts");
const clock = await import("../kds/kds-clock.ts");
const { useCoarseNow } = await import("../kds/use-coarse-now.ts");
const { KdsTicketCard } = await import("../kds/KdsTicketCard.tsx");
await initPtBrI18n();

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );

const MINUTE = 60_000;
const iso = (ms) => new Date(ms).toISOString();
const BAND = /class="kds-ticket-band is-due"/g;

/**
 * O aparelho adiantado `minutes` (negativo: atrasado): a resposta do servidor
 * chega agora (hora do aparelho) dizendo a hora certa. Devolve a hora do
 * servidor neste instante.
 */
function deviceAhead(minutes) {
  const device = Date.now();
  const server = device - minutes * MINUTE;
  clock.setKdsServerTime(iso(server), device);
  return server;
}

/** Volta o relogio do modulo a diferenca zero (o modulo e um so no processo). */
function resetOffset() {
  const device = Date.now();
  clock.setKdsServerTime(iso(device), device);
}

function ticket({ start, status = "IN_PREPARATION", due = 40, deadline = 60 }) {
  return {
    id: "t1",
    orderId: "order-t1",
    kitchenStationId: "st-grill",
    kitchenStation: { id: "st-grill", name: "Grelha" },
    status,
    priority: 0,
    createdAt: iso(start),
    startedAt: iso(start),
    updatedAt: iso(start),
    readyAt: null,
    readyDueAt: iso(start + due * MINUTE),
    readyDeadlineAt: iso(start + deadline * MINUTE),
    readyHow: null,
    order: {
      id: "order-t1",
      code: "412",
      channel: "DELIVERY",
      origin: "INTERNAL",
      status: "IN_PREPARATION",
      session: null,
    },
    items: [
      {
        id: "ti-t1",
        orderItemId: "oi-t1",
        orderItem: {
          id: "oi-t1",
          status: "IN_PREPARATION",
          quantity: 1,
          cancelledAt: null,
          product: { name: "Prato de teste", preparationTimeMinutes: 12 },
          modifiers: [],
          notes: null,
        },
      },
    ],
  };
}

const vmOf = (raw) => buildTicketVM(raw, new Map(), 20);

function card(vm, pending = null) {
  return staticMarkup(
    createElement(
      KdsReadyClockContext.Provider,
      { value: "clock" },
      createElement(KdsTicketCard, {
        vm,
        kind: "kitchen",
        mode: "integrated",
        busy: false,
        recent: false,
        selected: false,
        demo: false,
        pending,
        permissions: { canStart: true, canReady: true, canDeliver: true },
        onAction: () => undefined,
        onUndo: () => undefined,
        onItemReady: () => undefined,
        onSelect: () => undefined,
        onOpenDetails: () => undefined,
      }),
    ),
  );
}

const bands = (markup) => (markup.match(BAND) ?? []).length;
const tone = (markup) => markup.match(/class="kds-timer tone-([a-z]+)/)?.[1] ?? null;

test("aparelho 10 min ADIANTADO: a faixa e o anel esperam o 'deve estar pronto' do servidor (faltam 8 min)", async () => {
  try {
    const server = deviceAhead(10);
    // Pela hora do servidor a comanda entrou ha 32 min: o "deve" (40) e daqui a 8.
    const vm = vmOf(ticket({ start: server - 32 * MINUTE }));
    const markup = await card(vm);
    assert.equal(bands(markup), 0, "a faixa acendeu pela hora do aparelho");
    assert.equal(tone(markup), "normal", "o anel ficou em atencao pela hora do aparelho");
    // O relogio do cartao diz o tempo do servidor (32 min), nao o do aparelho (42).
    assert.match(markup, /kds-timer-clock">32:0\d</);
  } finally {
    resetOffset();
  }
});

test("aparelho 10 min ATRASADO: a comanda que passou do 'deve' do servidor ganha a faixa e o anel em atencao", async () => {
  try {
    const server = deviceAhead(-10);
    // Pela hora do servidor a comanda entrou ha 42 min: o "deve" passou ha 2.
    const vm = vmOf(ticket({ start: server - 42 * MINUTE }));
    const markup = await card(vm);
    assert.equal(bands(markup), 1, "a comanda vencida no servidor ficou sem faixa");
    assert.equal(tone(markup), "attention");
  } finally {
    resetOffset();
  }
});

test("o desfazer de 5 s continua do aparelho, com a diferenca de 10 min", async () => {
  try {
    for (const minutes of [10, -10]) {
      const server = deviceAhead(minutes);
      const vm = vmOf(ticket({ start: server - 20 * MINUTE }));
      const markup = await card(vm, { action: "ready", commitAt: Date.now() + 5_000 });
      assert.match(markup, /envia em 5s/, `desfazer com o aparelho ${minutes} min`);
      assert.match(markup, /--kds-undo-left:(9\d|100)%/);
    }
  } finally {
    resetOffset();
  }
});

test("o relogio de parede e o de 1 s contam pela hora do servidor; a medida passageira (< 2 s) nao mexe", async () => {
  function Probe() {
    const now = clock.useKdsNow();
    const wall = clock.useKdsWallClock();
    return createElement("output", { "data-wall": wall }, String(now));
  }
  const wall = (ms) => {
    const date = new Date(ms);
    return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  };
  try {
    const server = deviceAhead(-90);
    const markup = await staticMarkup(createElement(Probe));
    const shown = Number(markup.match(/>(\d+)</)[1]);
    assert.ok(Math.abs(shown - server) < 1_000, `o 1 s nao contou pelo servidor: ${shown - server} ms`);
    // A hora do servidor 90 min a frente do aparelho: a parede diz a do servidor.
    assert.match(markup, new RegExp(`data-wall="(${wall(server)}|${wall(server + 1_000)})"`));
    // A diferenca vale tambem para quem le so o numero (o board).
    assert.ok(Math.abs(clock.kdsServerOffsetMs() - 90 * MINUTE) < 1_000);
    // Uma resposta que difere menos de 2 s (latencia) nao troca a diferenca.
    const device = Date.now();
    clock.setKdsServerTime(iso(device + 90 * MINUTE + 1_500), device);
    assert.ok(Math.abs(clock.kdsServerOffsetMs() - 90 * MINUTE) < 1_000);
  } finally {
    resetOffset();
  }
  assert.ok(Math.abs(clock.kdsServerOffsetMs()) < 1_000, "o reset voltou a diferenca a zero");
  // Resposta sem hora ou ilegivel: nada muda.
  clock.setKdsServerTime(undefined, Date.now());
  clock.setKdsServerTime("nao-e-data", Date.now());
  clock.setKdsServerTime(iso(Date.now() + 10 * MINUTE), 0);
  assert.ok(Math.abs(clock.kdsServerOffsetMs()) < 1_000);
});

test("o relogio grosso do board (ordem, contadores e som) soma a mesma diferenca", async () => {
  function Coarse({ offsetMs }) {
    return createElement("output", null, String(useCoarseNow([], { offsetMs })));
  }
  const before = Date.now();
  const markup = await staticMarkup(createElement(Coarse, { offsetMs: -10 * MINUTE }));
  const after = Date.now();
  const shown = Number(markup.match(/>(-?\d+)</)[1]);
  assert.ok(shown >= before - 10 * MINUTE && shown <= after - 10 * MINUTE, `relogio grosso fora: ${shown - before}`);
  // Sem diferenca, o de sempre.
  const plain = Number((await staticMarkup(createElement(Coarse, { offsetMs: undefined }))).match(/>(-?\d+)</)[1]);
  assert.ok(Math.abs(plain - Date.now()) < 1_000);
});

test("falha passageira da rota tenta de novo em 15 s, tambem com o tempo real ligado; a recusa nao martela", () => {
  const IDLE = 5 * MINUTE;
  const failed = (error) => ({ status: "error", error });
  assert.equal(READY_CLOCK_RETRY_MS, 15_000);
  // 503 (API reiniciando), 502 da borda, rede caida, 429 e 408: de novo em 15 s.
  for (const error of [
    { status: 503 },
    { status: 502 },
    { status: 0 },
    new TypeError("Failed to fetch"),
    { status: 429 },
    { status: 408 },
  ]) {
    assert.equal(readyClockRefetchMs(failed(error), true, IDLE), READY_CLOCK_RETRY_MS, JSON.stringify(error));
    assert.equal(readyClockRefetchMs(failed(error), false, IDLE), READY_CLOCK_RETRY_MS, JSON.stringify(error));
  }
  // Recusa de verdade (sem permissao, sem rota): o ritmo de sempre.
  for (const status of [401, 403, 404]) {
    assert.equal(readyClockRefetchMs(failed({ status }), true, IDLE), false, String(status));
    assert.equal(readyClockRefetchMs(failed({ status }), false, IDLE), IDLE, String(status));
  }
  // Respondeu: com tempo real o evento avisa; sem ele, de tempos em tempos.
  assert.equal(readyClockRefetchMs({ status: "success", error: null }, true, IDLE), false);
  assert.equal(readyClockRefetchMs({ status: "success", error: null }, false, IDLE), IDLE);
  assert.equal(readyClockRefetchMs({ status: "pending", error: null }, true, IDLE), false);
});

test("o board entrega serverNow e dataUpdatedAt ao relogio e tenta de novo depois do erro", () => {
  const board = read("../kds/KdsBoard.tsx");
  const query = board.slice(
    board.indexOf("const readyClockQuery = useQuery({"),
    board.indexOf("const readyMode = kdsReadyModeOf(readyClockQuery.data);"),
  );
  assert.ok(query.length > 0, "achou a consulta do relogio no board");
  assert.match(
    query,
    /refetchInterval: \(query\) =>\s*readyClockRefetchMs\(query\.state, realtime\.connected, 5 \* 60_000\)/,
  );
  assert.match(
    board,
    /setKdsServerTime\(readyClockQuery\.data\?\.serverNow, readyClockQuery\.dataUpdatedAt\)/,
  );
  assert.match(board, /useCoarseNow\(deadlines, \{[\s\S]*?offsetMs: serverOffsetMs,[\s\S]*?\}\)/);
  assert.match(board, /const serverOffsetMs = useKdsServerOffset\(\);/);
});
