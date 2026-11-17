import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  initPtBrI18n,
  registerTsxHooks,
  staticMarkup,
} from "./testing/mount-tsx.mjs";

/**
 * O PRONTO PELO TEMPO NA TELA DA COZINHA (15/11/2026), onda D1 do plano.
 *
 * O que estas provas travam:
 *  1. o anel le o prazo da comanda: normal ate "deve estar pronto", atencao
 *     ate o prazo, atrasado depois. Nos limites exatos, nos dois sentidos;
 *  2. `deadlineMs` e o `readyDeadlineAt` gravado na comanda; fora do relogio,
 *     o tempo do produto de sempre;
 *  3. a faixa "Ja deu o tempo · confirme se saiu" so no modo sem tela na
 *     cozinha, so com a comanda viva e vencida; o botao Pronto continua;
 *  4. a mesa (fora do relogio) nao muda nada, nem no modo sem tela;
 *  5. o passe com o Bar vivo em outra tela: o 409 do servidor da a frase da
 *     praca, e nao o generico "o ticket ja mudou de estado";
 *  6. os textos so nas partes do KDS, nunca no catalogo central.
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
const {
  buildTicketVM,
  isTicketLateVM,
  isTicketNearLateVM,
  ticketReadyClock,
  ticketTimerTone,
} = await import("../kds/kds-model.ts");
const {
  KDS_READY_CLOCK_KEY,
  KdsReadyClockContext,
  kdsChannelReadyRefusal,
  kdsReadyBandArmed,
  kdsReadyBandShown,
  kdsReadyModeOf,
} = await import("../kds/kds-ready-clock-context.ts");
const { KdsTicketCard } = await import("../kds/KdsTicketCard.tsx");
// A classe REAL: e com ela que `operator-error.ts` reconhece o erro da API.
const { ApiError } = await import("./api-error.ts");
const { default: ptBRCore } = await import("../i18n/locales/pt-BR.ts");
const { default: enUSCore } = await import("../i18n/locales/en-US.ts");
const { default: ptBRKds } = await import("../i18n/locales/parts/pt-BR.kds.ts");
const { default: enUSKds } = await import("../i18n/locales/parts/en-US.kds.ts");
await initPtBrI18n();

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );

const MINUTE = 60_000;
const START = Date.parse("2026-11-15T22:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();
const BAND_TEXT = "Já deu o tempo · confirme se saiu";

/**
 * Comanda crua como a API manda. Prato generico: nada de cardapio de cliente.
 * `clock` = minutos do "deve estar pronto" e do prazo, contados do inicio.
 */
function ticket({
  id = "t1",
  start = START,
  status = "IN_PREPARATION",
  channel = "DELIVERY",
  prep = 12,
  clock = null,
  session = null,
} = {}) {
  return {
    id,
    orderId: `order-${id}`,
    kitchenStationId: "st-grill",
    kitchenStation: { id: "st-grill", name: "Grelha" },
    status,
    priority: 0,
    createdAt: iso(start),
    startedAt: iso(start),
    updatedAt: iso(start),
    readyAt: null,
    readyDueAt: clock ? iso(start + clock.due * MINUTE) : null,
    readyDeadlineAt: clock ? iso(start + clock.deadline * MINUTE) : null,
    readyHow: null,
    order: {
      id: `order-${id}`,
      code: "412",
      channel,
      origin: "INTERNAL",
      status: "IN_PREPARATION",
      session,
    },
    items: [
      {
        id: `ti-${id}`,
        orderItemId: `oi-${id}`,
        orderItem: {
          id: `oi-${id}`,
          status: "IN_PREPARATION",
          quantity: 1,
          cancelledAt: null,
          product: { name: "Prato de teste", preparationTimeMinutes: prep },
          modifiers: [],
          notes: null,
        },
      },
    ],
  };
}

const vmOf = (raw) => buildTicketVM(raw, new Map(), 20);

const permissions = { canStart: true, canReady: true, canDeliver: true };

function card(vm, mode) {
  const element = createElement(KdsTicketCard, {
    vm,
    kind: "kitchen",
    mode: "integrated",
    busy: false,
    recent: false,
    selected: false,
    demo: false,
    pending: null,
    permissions,
    onAction: () => undefined,
    onUndo: () => undefined,
    onItemReady: () => undefined,
    onSelect: () => undefined,
    onOpenDetails: () => undefined,
  });
  return staticMarkup(
    mode === undefined
      ? element
      : createElement(KdsReadyClockContext.Provider, { value: mode }, element),
  );
}

const bands = (markup) =>
  (markup.match(/class="kds-ticket-band is-due"/g) ?? []).length;

test("o anel le o prazo da comanda: normal, atencao e atrasado nos limites exatos", () => {
  const vm = vmOf(ticket({ clock: { due: 40, deadline: 60 } }));
  const due = START + 40 * MINUTE;
  const deadline = START + 60 * MINUTE;

  assert.equal(ticketTimerTone(vm, due - 1), "normal");
  assert.equal(ticketTimerTone(vm, due), "attention");
  assert.equal(ticketTimerTone(vm, deadline - 1), "attention");
  assert.equal(ticketTimerTone(vm, deadline), "late");
  assert.equal(ticketTimerTone(vm, deadline + 30 * MINUTE), "late");

  // O som de atencao e o "Atrasados" do filtro seguem o mesmo relogio.
  assert.equal(isTicketNearLateVM(vm, due - 1), false);
  assert.equal(isTicketNearLateVM(vm, due), true);
  assert.equal(isTicketLateVM(vm, deadline - 1), false);
  assert.equal(isTicketLateVM(vm, deadline), true);

  // Pronta e pronta, com ou sem relogio.
  const ready = vmOf(ticket({ status: "READY", clock: { due: 40, deadline: 60 } }));
  assert.equal(ticketTimerTone(ready, deadline + MINUTE), "done");
});

test("bar e +5: o 'deve estar pronto' igual ao prazo pula direto para atrasado, e o +5 nunca apaga o atraso", () => {
  // Comanda do bar: due = prazo = maior tempo do produto.
  const bar = vmOf(ticket({ clock: { due: 8, deadline: 8 } }));
  assert.equal(ticketTimerTone(bar, START + 8 * MINUTE - 1), "normal");
  assert.equal(ticketTimerTone(bar, START + 8 * MINUTE), "late");

  // +5 antes do prazo: o "deve estar pronto" andou, o anel volta ao normal ate ele.
  const snoozed = vmOf(ticket({ clock: { due: 45, deadline: 60 } }));
  assert.equal(ticketTimerTone(snoozed, START + 44 * MINUTE), "normal");
  assert.equal(ticketTimerTone(snoozed, START + 45 * MINUTE), "attention");

  // +5 depois do prazo: o due passa do prazo (permitido), e o atraso fica.
  const late = vmOf(ticket({ clock: { due: 67, deadline: 60 } }));
  assert.equal(ticketTimerTone(late, START + 62 * MINUTE), "late");
});

test("deadlineMs e o prazo gravado na comanda; fora do relogio, o tempo do produto de sempre", () => {
  const onClock = vmOf(ticket({ prep: 12, clock: { due: 40, deadline: 60 } }));
  assert.equal(onClock.deadlineMs, START + 60 * MINUTE);
  assert.equal(onClock.readyDueMs, START + 40 * MINUTE);
  // O prazo da comanda vence o tempo do produto (12 min) no anel e no pavio.
  assert.notEqual(onClock.deadlineMs, START + 12 * MINUTE);

  const offClock = vmOf(ticket({ prep: 12 }));
  assert.equal(offClock.deadlineMs, START + 12 * MINUTE);
  assert.equal(offClock.readyDueMs, null);

  // Os dois andam juntos: faltando um, ou ilegivel, a comanda esta fora.
  const half = { ...ticket({ prep: 12 }), readyDueAt: iso(START + 40 * MINUTE) };
  assert.equal(ticketReadyClock(half), null);
  assert.equal(vmOf(half).deadlineMs, START + 12 * MINUTE);
  const garbage = {
    ...ticket({ prep: 12 }),
    readyDueAt: "nao-e-data",
    readyDeadlineAt: iso(START + 60 * MINUTE),
  };
  assert.equal(ticketReadyClock(garbage), null);
  assert.equal(vmOf(garbage).readyDueMs, null);
});

test("a mesa nao muda: anel pelo tempo do produto e nenhuma faixa, nem no modo sem tela", async () => {
  const session = { waiterName: null, table: { name: "Mesa 4", code: "4" } };
  const table = (minutesAgo) =>
    vmOf(ticket({ channel: "TABLE", prep: 12, session, start: Date.now() - minutesAgo * MINUTE }));

  // A regra antiga, intacta: 75% do tempo do produto vira atencao.
  const fresh = table(5);
  assert.equal(fresh.readyDueMs, null);
  assert.equal(ticketTimerTone(fresh, fresh.startedAtMs + 8 * MINUTE), "normal");
  assert.equal(ticketTimerTone(fresh, fresh.startedAtMs + 9 * MINUTE), "attention");
  assert.equal(ticketTimerTone(fresh, fresh.startedAtMs + 12 * MINUTE), "late");
  assert.equal(fresh.deadlineMs, fresh.startedAtMs + 12 * MINUTE);

  // Passou do tempo do produto, modo sem tela: a mesa nao ganha a faixa.
  const overdue = table(30);
  assert.equal(kdsReadyBandArmed(overdue, "clock"), false);
  assert.equal(kdsReadyBandShown(overdue, "clock", Date.now()), false);
  const markup = await card(overdue, "clock");
  assert.equal(bands(markup), 0);
  assert.ok(!markup.includes(BAND_TEXT), "a mesa nao recebe a faixa");
});

test("a faixa so aparece no modo sem tela, com a comanda viva e vencida; o Pronto continua", async () => {
  const now = Date.now();
  // Passou do "deve estar pronto" ha 10 min (o prazo ainda nao).
  const dueVm = vmOf(ticket({ start: now - 50 * MINUTE, clock: { due: 40, deadline: 60 } }));

  const clock = await card(dueVm, "clock");
  assert.equal(bands(clock), 1);
  assert.ok(clock.includes(BAND_TEXT), "a frase da faixa");
  // A faixa so pede: o botao Pronto (com os 5 s de hoje) continua no cartao.
  assert.match(clock, /class="kds-ticket-action action-ready"/);
  assert.match(clock, /Marcar pronto/);
  // Fica logo abaixo do cabecalho, e nao e regiao viva (uma por cartao seria ruido).
  assert.ok(clock.indexOf("kds-ticket-band is-due") > clock.indexOf("</header>"));
  assert.doesNotMatch(clock, /kds-ticket-band is-due"[^>]*role=/);

  // Modo com tela na cozinha (o padrao) e sem board: o cartao de hoje.
  assert.equal(bands(await card(dueVm, "kitchen")), 0);
  assert.equal(bands(await card(dueVm, undefined)), 0);

  // Antes do "deve estar pronto": sem faixa.
  const early = vmOf(ticket({ start: now - 20 * MINUTE, clock: { due: 40, deadline: 60 } }));
  assert.equal(bands(await card(early, "clock")), 0);

  // Depois do prazo, a faixa continua ate o toque.
  const late = vmOf(ticket({ start: now - 90 * MINUTE, clock: { due: 40, deadline: 60 } }));
  assert.equal(bands(await card(late, "clock")), 1);

  // Nova (ainda nao iniciada) tambem e viva.
  const open = vmOf(ticket({ status: "OPEN", start: now - 50 * MINUTE, clock: { due: 40, deadline: 60 } }));
  assert.equal(bands(await card(open, "clock")), 1);

  // Pronta: a faixa some (ela foi para o passe).
  const ready = vmOf(ticket({ status: "READY", start: now - 50 * MINUTE, clock: { due: 40, deadline: 60 } }));
  assert.equal(bands(await card(ready, "clock")), 0);
});

test("o predicado da faixa nos limites, e o modo da filial lido do relogio do servidor", () => {
  const vm = vmOf(ticket({ clock: { due: 40, deadline: 60 } }));
  const due = START + 40 * MINUTE;
  assert.equal(kdsReadyBandShown(vm, "clock", due - 1), false);
  assert.equal(kdsReadyBandShown(vm, "clock", due), true);
  assert.equal(kdsReadyBandShown(vm, "kitchen", due + 60 * MINUTE), false);
  // O VM montado a mao sem o campo (testes e previas) nunca arma a faixa.
  assert.equal(kdsReadyBandArmed({ status: "IN_PREPARATION" }, "clock"), false);

  assert.equal(kdsReadyModeOf({ authority: "TIME_CONFIRM" }), "clock");
  assert.equal(kdsReadyModeOf({ authority: "KITCHEN_SCREEN" }), "kitchen");
  // Carregando, erro, sem permissao ou valor estranho: o KDS de hoje.
  assert.equal(kdsReadyModeOf(undefined), "kitchen");
  assert.equal(kdsReadyModeOf(null), "kitchen");
  assert.equal(kdsReadyModeOf({ authority: "OUTRO" }), "kitchen");
  assert.deepEqual([...KDS_READY_CLOCK_KEY], ["ready-clock"]);
});

test("o passe com o Bar vivo em outra tela: o 409 da a frase da praca", () => {
  const phrase = "Falta Bar marcar pronto antes de avisar o iFood.";
  const notReady = new ApiError(phrase, 409, {
    code: "CHANNEL_READY_NOT_READY",
    message: phrase,
    details: { stations: ["Bar"] },
  });
  assert.equal(kdsChannelReadyRefusal(notReady), phrase);

  const ninety = "Falta Cozinha e Bar marcar pronto antes de avisar a 99Food.";
  assert.equal(
    kdsChannelReadyRefusal(
      new ApiError(ninety, 409, { code: "CHANNEL_READY_NOT_READY", message: ninety }),
    ),
    ninety,
  );
  for (const [code, message] of [
    ["CHANNEL_READY_OWN_FLEET", "Entrega própria: o aviso sai quando a corrida sai."],
    ["CHANNEL_READY_CANCEL_PENDING", "Há pedido de cancelamento: responda antes de avisar."],
  ]) {
    assert.equal(
      kdsChannelReadyRefusal(new ApiError(message, 409, { code, message })),
      message,
      code,
    );
  }

  // Outras recusas seguem a mensagem de producao de sempre.
  assert.equal(
    kdsChannelReadyRefusal(
      new ApiError("x", 409, { code: "KITCHEN_DELIVER_CHANNEL_ORDER", message: "Pedido de canal." }),
    ),
    null,
  );
  assert.equal(kdsChannelReadyRefusal(new Error(phrase)), null);
  assert.equal(
    kdsChannelReadyRefusal(new ApiError("x", 503, { code: "CHANNEL_READY_NOT_READY", message: phrase })),
    null,
  );

  // E o board usa a frase antes do generico, so no aviso do passe.
  const board = read("../kds/KdsBoard.tsx");
  const signal = board.slice(
    board.indexOf("const signalChannelReady = useCallback("),
    board.indexOf("const runItemReady = useCallback("),
  );
  assert.ok(signal.length > 0, "achou o aviso do passe no board");
  assert.match(
    signal,
    /kdsChannelReadyRefusal\(error\) \?\? getProductionErrorMessage\(t, error\)/,
  );
});

test("o board le o modo pela raiz propria e entrega a faixa por contexto de valor estavel", () => {
  const board = read("../kds/KdsBoard.tsx");
  assert.match(board, /queryKey: KDS_READY_CLOCK_KEY,/);
  assert.match(board, /queryFn: \(\{ signal \}\) => kdsReadyClock\(token as string, \{ signal \}\)/);
  assert.match(board, /const readyMode = kdsReadyModeOf\(readyClockQuery\.data\);/);
  assert.match(board, /<KdsReadyClockContext\.Provider value=\{readyMode\}>/);

  // O cartao le do modelo so as quatro funcoes que o duble de
  // `kds-details.behavior.test.mjs` fornece; a faixa vem do modulo proprio.
  const cardSource = read("../kds/KdsTicketCard.tsx");
  const modelImport = cardSource.match(/import \{([^}]*)\} from "\.\/kds-model";/);
  assert.ok(modelImport, "o cartao importa do modelo");
  const values = modelImport[1]
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name && !name.startsWith("type "));
  assert.deepEqual(values.sort(), [
    "formatDeadline",
    "formatElapsed",
    "kdsStateKey",
    "ticketTimerTone",
  ]);
  assert.match(cardSource, /from "\.\/kds-ready-clock-context";/);

  // A hora do servidor sai do adaptador do KDS, com caminho literal.
  const kdsApi = read("../kds/kds-api.ts");
  assert.match(kdsApi, /apiFetch<ReadyClock>\(`\/kitchen\/ready-clock`/);
});

test("os textos moram so nas partes do KDS, nos dois idiomas, e nunca no catalogo central", () => {
  assert.equal(ptBRKds.kds.card.readyDue, BAND_TEXT);
  assert.equal(typeof enUSKds.kds.card.readyDue, "string");
  assert.ok(enUSKds.kds.card.readyDue.length > 0);
  assert.doesNotMatch(enUSKds.kds.card.readyDue, /Já|confirme/);
  for (const text of [ptBRKds.kds.card.readyDue, enUSKds.kds.card.readyDue]) {
    assert.ok(text.length <= 80, `cabe em duas linhas: ${text}`);
  }
  assert.equal(ptBRCore.kds.card, undefined);
  assert.equal(enUSCore.kds.card, undefined);
});
