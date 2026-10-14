import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  initPtBrI18n,
  registerTsxHooks,
  staticMarkup,
} from "./testing/mount-tsx.mjs";

/**
 * FOCO (07/09/2026): a fila responde "o que eu faco agora?".
 *
 * Provas: a distribuicao pura da fila em tres alturas e no trilho do passe; o
 * anel e o pavio; a vista montada com a fila real do board (Agora grande, A
 * seguir, Fila em linhas, "No passe" embaixo); a gaveta unica do historico; o
 * padrao das preferencias; a identidade de tom por fila.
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
  buildFocusQueue,
  FOCUS_NEXT_COUNT,
  kdsStateKey,
  needsChannelReadySignal,
  sortTicketVMs,
  ticketFuseLeft,
  ticketRingPercent,
} = await import("../kds/kds-model.ts");
const { loadKdsPrefs, saveKdsPrefs } = await import("../kds/kds-prefs.ts");
const { KdsFocusView } = await import("../kds/KdsFocusView.tsx");
const { KdsPassView } = await import("../kds/KdsPassView.tsx");
const { KdsHistoryDrawer } = await import("../kds/KdsHistory.tsx");
await initPtBrI18n();

const here = dirname(fileURLToPath(import.meta.url));
// `here` e src/lib; os caminhos abaixo sao relativos a src/.
const read = (relative) =>
  readFileSync(resolve(here, "..", relative), "utf8").replace(/\r\n/g, "\n");

const NOW = Date.now();
const MINUTE = 60_000;

function item(id, status = "PENDING", extra = {}) {
  return {
    id: `ti-${id}`,
    orderItemId: `oi-${id}`,
    orderItem: {
      quantity: 1,
      status,
      cancelledAt: null,
      product: { name: `Prato ${id}` },
      modifiers: [],
      notes: null,
      ...extra,
    },
  };
}

function vm(id, status, startedMinutesAgo, prepMinutes, extra = {}) {
  const startedAtMs = NOW - startedMinutesAgo * MINUTE;
  return {
    ticket: {
      id,
      items: extra.items ?? [item(`${id}-a`), item(`${id}-b`)],
      readyAt: extra.readyAt ?? null,
      updatedAt: null,
      createdAt: new Date(startedAtMs).toISOString(),
    },
    id,
    orderId: extra.orderId ?? `order-${id}`,
    code: `#${id}`,
    tableLabel: extra.tableLabel ?? `Mesa ${id}`,
    origin: "hall",
    source: "internal",
    waiterName: null,
    stationId: "grill",
    stationName: "Grelha",
    status,
    priority: extra.priority ?? false,
    allergy: null,
    changedAfterSend: false,
    prepMinutes,
    startedAtMs,
    deadlineMs: startedAtMs + prepMinutes * MINUTE,
    orderStations: [
      { stationId: "grill", stationName: "Grelha", done: false, active: true },
    ],
    itemCount: (extra.items ?? [item(1), item(2)]).length,
  };
}

// A fila do teste: um atrasado em preparo, um novo com prioridade, um em
// preparo, dois novos e um pronto.
const late = vm("101", "IN_PREPARATION", 15, 10, {
  items: [item("101-a", "READY"), item("101-b")],
});
const priority = vm("102", "OPEN", 1, 20, { priority: true });
const preparing = vm("103", "IN_PREPARATION", 3, 12);
const openA = vm("104", "OPEN", 2, 15);
const openB = vm("105", "OPEN", 1, 15);
const ready = vm("106", "READY", 12, 10, {
  readyAt: new Date(NOW - 2 * MINUTE).toISOString(),
});
const sorted = sortTicketVMs(
  [openB, ready, preparing, openA, priority, late],
  NOW,
);

test("a fila se distribui em Agora, A seguir e Fila; so o pronto vai para o passe", () => {
  const queue = buildFocusQueue(sorted);
  assert.equal(queue.now?.id, "101", "o atrasado vem antes de tudo");
  assert.deepEqual(
    queue.next.map((entry) => entry.id),
    ["102", "103"],
    "prioridade antes do prazo; dois na segunda altura",
  );
  assert.equal(queue.next.length, FOCUS_NEXT_COUNT);
  assert.deepEqual(
    queue.queue.map((entry) => entry.id),
    ["104", "105"],
  );
  assert.deepEqual(
    queue.pass.map((entry) => entry.id),
    ["106"],
  );
  const empty = buildFocusQueue([]);
  assert.equal(empty.now, null);
  assert.deepEqual(empty.next, []);
});

test("o anel enche por estado e por item feito; o pavio queima ate o prazo", () => {
  assert.equal(ticketRingPercent(priority), 8, "novo e um fio");
  assert.equal(ticketRingPercent(preparing), 35, "em preparo sem item feito");
  assert.equal(ticketRingPercent(late), 68, "metade dos itens feitos");
  assert.equal(ticketRingPercent(ready), 100);
  const cancelled = vm("107", "IN_PREPARATION", 1, 10, {
    items: [
      item("107-a", "READY"),
      item("107-b", "PENDING", { cancelledAt: new Date().toISOString() }),
    ],
  });
  assert.equal(ticketRingPercent(cancelled), 100, "cancelado nao conta");

  assert.equal(ticketFuseLeft(late, NOW), 0, "passou do prazo: queimado");
  const fresh = vm("108", "OPEN", 0, 10);
  assert.ok(ticketFuseLeft(fresh, NOW) > 0.99);
  assert.ok(Math.abs(ticketFuseLeft(preparing, NOW) - 0.75) < 0.01);
  const zero = vm("109", "OPEN", 0, 0);
  assert.equal(ticketFuseLeft(zero, NOW), 0, "prazo sem duracao conta queimado");

  assert.equal(kdsStateKey("OPEN"), "kds.focus.stateOpen");
  assert.equal(kdsStateKey("IN_PREPARATION"), "kds.focus.statePreparing");
  assert.equal(kdsStateKey("READY"), "kds.focus.stateReady");
});

test("Foco e o padrao das preferencias; o modo gravado continua valendo", () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
  };
  try {
    assert.equal(loadKdsPrefs("kitchen").view, "focus");
    assert.equal(loadKdsPrefs("bar").kioskView, "focus");
    saveKdsPrefs("kitchen", { view: "flow" });
    assert.equal(loadKdsPrefs("kitchen").view, "flow", "quem escolheu o quadro fica nele");
    saveKdsPrefs("bar", { view: "focus" });
    assert.equal(loadKdsPrefs("bar").view, "focus", "focus e um valor aceito ao ler");
    store.set("kds-prefs-v1", JSON.stringify({ view: "nonsense" }));
    assert.equal(loadKdsPrefs("kitchen").view, "focus", "valor invalido cai no padrao");

    /*
     * MIGRACAO DO PADRAO (08/09/2026). Todo monitor que ja tinha rodado uma vez
     * carregava `view: "flow"` gravado do tempo em que Fluxo era o unico
     * caminho — e preferencia gravada vencia o padrao, entao o Foco nao chegou
     * a ninguem. Um registro SEM a marca da geracao atual nao conta como
     * escolha: a visualizacao volta ao padrao. O que foi escolhido de verdade
     * (a praca fixada, a densidade) sobrevive, porque um monitor amarrado a uma
     * praca nao pode perder a amarra por causa de uma troca de padrao.
     */
    store.set(
      "kds-prefs-v1",
      JSON.stringify({
        view: "flow",
        kioskView: "flow",
        stationId: "grelha",
        density: "compact",
      }),
    );
    const migrado = loadKdsPrefs("kitchen");
    assert.equal(migrado.view, "focus", "preferencia antiga nao segura o padrao velho");
    assert.equal(migrado.kioskView, "focus");
    assert.equal(migrado.stationId, "grelha", "a praca fixada sobrevive a migracao");
    assert.equal(migrado.density, "compact", "a densidade sobrevive a migracao");

    // Depois da migracao, uma escolha nova volta a valer para sempre.
    saveKdsPrefs("kitchen", { view: "grid" });
    assert.equal(loadKdsPrefs("kitchen").view, "grid");
  } finally {
    delete globalThis.localStorage;
  }
});

const permissions = { canStart: true, canReady: true, canDeliver: true };

function passOrder(orderVms, { complete, channelReady = false }) {
  return {
    orderId: orderVms[0].orderId,
    code: orderVms[0].code,
    tableLabel: orderVms[0].tableLabel,
    origin: "hall",
    source: "internal",
    priority: false,
    allergy: null,
    createdAtMs: NOW - 10 * MINUTE,
    stations: orderVms.map((entry) => ({
      stationId: entry.stationId,
      stationName: entry.stationName,
      done: entry.status === "READY",
      active: entry.status === "IN_PREPARATION",
      vm: entry,
    })),
    doneCount: orderVms.filter((entry) => entry.status === "READY").length,
    totalCount: orderVms.length,
    complete,
    channelReady,
  };
}

function mount(props) {
  return staticMarkup(
    createElement(KdsFocusView, {
      filtered: sorted,
      passOrders: [passOrder([ready], { complete: true })],
      kind: "kitchen",
      mode: "integrated",
      demo: false,
      busyTicketId: null,
      recentIds: new Set(),
      selectedTicketId: null,
      pending: new Map(),
      permissions,
      canSignalReady: true,
      signalledOrderIds: new Set(),
      signallingOrderId: null,
      onAction: () => undefined,
      onUndo: () => undefined,
      onItemReady: () => undefined,
      onSelect: () => undefined,
      onRelease: () => undefined,
      onSignalReady: () => undefined,
      onFocusTicket: () => undefined,
      ...props,
    }),
  );
}

test("montada: Agora grande com anel, palavra de estado e pavio; A seguir; Fila em linhas; passe embaixo", async () => {
  const markup = await mount({});
  // Agora: o atrasado, em cartao grande, com anel de urgencia e pavio queimado.
  const nowZone = markup.match(
    /<section class="kds-focus-zone is-now"[\s\S]*?<\/section>/,
  )?.[0];
  assert.ok(nowZone, "zona Agora presente");
  assert.match(nowZone, /class="kds-ticket is-in-preparation zone-now"/);
  assert.match(nowZone, /#101/);
  assert.match(nowZone, /class="kds-ring size-lg tone-late"/);
  assert.match(nowZone, /--kds-ring-p:\s*68/);
  assert.match(nowZone, /class="kds-ticket-state">em preparo</);
  assert.match(nowZone, /class="kds-fuse is-late"/);
  assert.match(nowZone, /--kds-fuse-left:\s*0\.000/);
  assert.match(nowZone, /class="kds-ticket-action action-ready"/);
  assert.match(nowZone, /2 itens/);

  // A seguir: dois cartoes medios, anel medio, palavra "novo" no prioritario.
  const nextCards = markup.match(/class="kds-ticket [^"]*zone-next"/g) ?? [];
  assert.equal(nextCards.length, 2);
  assert.match(markup, /class="kds-ticket-state">novo</);
  assert.match(markup, /class="kds-ring size-md tone-normal"/);

  // Fila: uma linha por ticket, com anel pequeno, resumo dos itens e a acao.
  const rows = markup.match(/<li data-kds-ticket-id="[^"]+" class="kds-focus-row/g) ?? [];
  assert.equal(rows.length, 2);
  assert.match(markup, /class="kds-focus-row-items">1× Prato 104-a · 1× Prato 104-b</);
  assert.match(markup, /class="kds-focus-row-action action-start"/);
  assert.match(markup, /Iniciar preparo/);

  // Passe: o pronto sai da fila, nao da cozinha.
  assert.doesNotMatch(markup, /class="kds-ticket is-ready/);
  const rail = markup.match(/<section class="kds-focus-pass"[\s\S]*$/)?.[0];
  assert.ok(rail);
  assert.match(rail, /class="kds-focus-pass-order is-complete"/);
  assert.match(rail, /#106/);
  assert.match(rail, /pronto há/);
  assert.match(rail, /class="kds-ticket-action action-deliver"/);
  assert.match(rail, /Entregue ao salão/);
  // Nenhum historico dentro da vista: ele mora na gaveta.
  assert.doesNotMatch(markup, /kds-history|Concluídos recentemente/);
});

test("montada: pedido com praca faltando aponta a praca; sem preparo ativo o Agora diz que a fila esta em dia", async () => {
  const otherStation = {
    ...preparing,
    id: "110",
    code: "#110",
    orderId: ready.orderId,
    stationId: "fry",
    stationName: "Fritadeira",
  };
  const partial = await mount({
    filtered: sortTicketVMs([ready, otherStation], NOW),
    passOrders: [passOrder([ready, otherStation], { complete: false })],
  });
  assert.match(partial, /class="kds-focus-pass-order"/);
  assert.match(partial, /Aguardando Fritadeira/);
  assert.match(partial, /class="kds-focus-pass-link"/);
  assert.doesNotMatch(partial, /class="kds-ticket-action action-deliver"/);

  const onlyReady = await mount({ filtered: [ready] });
  assert.match(onlyReady, /class="kds-focus-clear" role="status"/);
  assert.match(onlyReady, /Cozinha em dia/);
  const bar = await mount({ filtered: [], passOrders: [], kind: "bar" });
  assert.match(bar, /Bar em dia/);
  assert.match(bar, /Nada aguardando saída\./);
});

test("board, gaveta, estado vazio e folha: um historico so, Foco como vista, tom por fila", () => {
  const board = read("kds/KdsBoard.tsx");
  assert.match(board, /\{ id: "focus", label: t\("kds\.views\.focus"\) \},\n\s*\{ id: "flow"/);
  assert.match(board, /view === "focus" \? \(\s*<KdsFocusView/);
  assert.match(board, /<KdsHistoryDrawer[\s\S]*open=\{historyOpen\}/);
  assert.doesNotMatch(board, /<KdsHistory\s/);
  assert.doesNotMatch(board, /historyOpen: open/);
  assert.match(board, /kds-board mode-\$\{mode\} kind-\$\{kind\}/);
  assert.match(board, /aria-label=\{t\("kds\.hist\.open"\)\}/);

  const empty = read("kds/KdsEmpty.tsx");
  assert.doesNotMatch(empty, /kds-empty-recent/);
  assert.match(empty, /kds\.calm\.viewHistory/);

  const history = read("kds/KdsHistory.tsx");
  assert.match(history, /export function KdsHistoryDrawer/);
  assert.match(history, /role="dialog"[\s\S]*aria-modal="true"/);
  assert.match(history, /useDialogLifecycle\(dialogRef, onClose, canRender, closing\)/);
  assert.match(history, /useSurfacePresence\(canRender, CLOSE_MS\)/);

  const css = read("kds/kds.css");
  assert.doesNotMatch(css, /kds-empty-recent|kds-history-toggle/);
  assert.match(css, /^\.kds-board\.kind-bar \{\n\s*--kds-tone:/m);
  assert.match(css, /--kds-tone-ink: color-mix\(in srgb, var\(--kds-tone\) 72%, var\(--ros-text\)\)/);
  assert.match(css, /^\.kds-ring-fill \{[\s\S]*?stroke-dasharray: var\(--kds-ring-p, 0\) 100;/m);
  assert.match(css, /^\.kds-fuse i \{[\s\S]*?transform: scaleX\(var\(--kds-fuse-left, 1\)\);/m);
  assert.match(css, /^\.kds-drawer-backdrop \{[\s\S]*?z-index: 1500;/m);
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  for (const selector of [".kds-ticket.zone-now,", ".kds-drawer,", ".kds-ring-fill,", ".kds-fuse i {"]) {
    assert.ok(reduced.includes(selector), `movimento reduzido cobre ${selector}`);
  }

  for (const catalog of ["pt-BR", "en-US"]) {
    const source = read(`i18n/locales/parts/${catalog}.kds.ts`);
    for (const key of ["focus:", "now:", "next:", "queue:", "pass:", "passEmpty:", "stateOpen:", "ringAria:", "fuseAria:", "readyFor:", "itemsCount_one:", "itemsCount_other:"]) {
      assert.ok(source.includes(key), `${catalog} tem ${key}`);
    }
    assert.match(source, /open: "(Histórico|History)"/);
    assert.match(source, /close: "(Fechar histórico|Close history)"/);
  }
});

/*
 * A GAVETA SO ABRE POR ACAO DE QUEM ESTA NA TELA (08/09/2026).
 *
 * Quando o historico era uma secao recolhivel no rodape, a flag "Mostrar
 * entregues no KDS" das Configuracoes a expandia ao entrar. Virou gaveta
 * modal e a mesma flag passou a cobrir a fila: quem abria a Cozinha via o
 * historico antes do primeiro pedido. Pior, ao regravar a baseline de
 * navegador do /app/kitchen eu gravei o dialogo aberto como se fosse o
 * esperado, e o portao parou de enxergar a regressao. Este teste e a guarda
 * que a baseline nao pode ser: prova de codigo e de render, sem foto.
 */
test("nada abre a gaveta do historico sozinho, e a janela nova saiu de vez", async () => {
  const board = read("kds/KdsBoard.tsx");

  // Estado inicial fechado, sem ler preferencia gravada.
  assert.match(board, /const \[historyOpen, setHistoryOpen\] = useState\(false\);/);
  assert.doesNotMatch(board, /useState\(prefs\.current\.historyOpen\)/);

  // Todo `setHistoryOpen(true)` mora num handler de interacao. Um efeito que
  // abrisse a gaveta (como o antigo showDeliveredTicketsInKds) volta a
  // reprovar aqui.
  for (const call of board.matchAll(/setHistoryOpen\(true\)/g)) {
    const antes = board.slice(Math.max(0, call.index - 80), call.index);
    assert.ok(
      /onClick=\{\(\) => $|onOpenHistory=\{\(\) => $/.test(antes),
      `setHistoryOpen(true) fora de um handler: ...${antes.slice(-60)}`,
    );
  }
  assert.doesNotMatch(board, /showDeliveredTicketsInKds/);

  // O botao "abrir em nova janela" saiu: ele nao funcionava no app instalado
  // e o "Abrir modo cozinha" ja cobre a necessidade na propria aba.
  assert.doesNotMatch(board, /ExternalLink|onOpenKioskWindow|kds\.mode\.newWindow/);
  const section = read("kds/KdsSection.tsx");
  assert.doesNotMatch(section, /openKioskWindow|window\.open/);
  for (const catalog of ["pt-BR", "en-US"]) {
    assert.doesNotMatch(read(`i18n/locales/${catalog}.ts`), /newWindow:/);
    assert.doesNotMatch(read(`i18n/locales/parts/${catalog}.kds.ts`), /newWindow:/);
  }

  // Prova de render: fechada, a gaveta nao coloca nada no documento.
  const fechada = await staticMarkup(
    createElement(KdsHistoryDrawer, {
      token: "fixture",
      kind: "kitchen",
      open: false,
      onClose: () => undefined,
    }),
  );
  assert.equal(fechada.trim(), "");
});

/*
 * O PASSE NAO CONCLUI PEDIDO DE CANAL (homologacao do iFood, 11/09/2026).
 *
 * No Foco — o modo padrao — o pedido 6374 (iFood, entrega propria) chegou ao
 * trilho "No passe" com "Avisar o iFood" E "Entregue ao salão". A cozinha tocou
 * o segundo e o despacho sumiu. Agora o trilho diz o que falta no lugar da
 * entrega — e, desde 11/09/2026, em ENTREGA PROPRIA nem oferece "Avisar o
 * iFood": aquele botao manda readyToPickup, que nao e despacho. O teste
 * "montada: Agora grande..." acima continua provando que o pedido de salao sai
 * como sempre.
 */
function channelReadyOrder(id, order, { source, origin }) {
  const base = vm(id, "READY", 12, 10, {
    readyAt: new Date(NOW - 2 * MINUTE).toISOString(),
  });
  const pronto = {
    ...base,
    source,
    origin,
    ticket: { ...base.ticket, order },
  };
  return {
    vm: pronto,
    pass: {
      // O aviso ao canal sai da REGRA, nao de um booleano escrito a mao: era
      // assim que este teste "provava" um botao que a regra nao oferece.
      ...passOrder([pronto], {
        complete: true,
        channelReady: needsChannelReadySignal(pronto.ticket),
      }),
      source,
      origin,
    },
  };
}

test("montada: pedido iFood de entrega no passe não oferece Entregue ao salão", async () => {
  const { vm: pronto, pass } = channelReadyOrder(
    "120",
    { origin: "IFOOD", channel: "DELIVERY" },
    { source: "ifood", origin: "delivery" },
  );
  const markup = await mount({ filtered: [pronto], passOrders: [pass] });
  const rail = markup.match(/<section class="kds-focus-pass"[\s\S]*$/)?.[0];
  assert.ok(rail, "trilho do passe presente");
  assert.match(rail, /#120/);
  assert.doesNotMatch(markup, /class="kds-ticket-action action-deliver"/);
  assert.doesNotMatch(markup, /Entregue ao salão/);
  // ENTREGA PROPRIA nao recebe "Avisar o iFood": o comando certo e o despacho,
  // no detalhe do pedido. Sobra a faixa dizendo o que falta. Quando quem
  // entrega e o iFood (`deliveredBy`), o botao continua — o teste da vista
  // Passe, logo abaixo, prova o outro lado.
  assert.doesNotMatch(rail, /class="kds-ticket-action action-notify"/);
  assert.doesNotMatch(rail, /Avisar o iFood/);
  assert.match(rail, /class="kds-pass-awaiting" role="status"/);
  assert.match(rail, /aguardando despacho/i);
});

test("vista Passe: canal fica em Pronto com o que falta; salão continua 'Liberar para o salão'", async () => {
  const passProps = {
    mode: "integrated",
    demo: false,
    pending: new Map(),
    canDeliver: true,
    canSignalReady: true,
    signalledOrderIds: new Set(),
    signallingOrderId: null,
    onSignalReady: () => undefined,
    onRelease: () => undefined,
    onUndo: () => undefined,
    onFocusTicket: () => undefined,
  };
  const ifood = channelReadyOrder(
    "121",
    { origin: "IFOOD", channel: "DELIVERY", channelLink: { deliveredBy: "IFOOD" } },
    { source: "ifood", origin: "delivery" },
  );
  const loja = channelReadyOrder(
    "122",
    { origin: "PUBLIC_LINK", channel: "DELIVERY", delivery: { status: "ASSIGNED" } },
    { source: "publicLink", origin: "delivery" },
  );
  const canal = await staticMarkup(
    createElement(KdsPassView, {
      ...passProps,
      orders: [ifood.pass, loja.pass],
    }),
  );
  assert.doesNotMatch(canal, /class="kds-ticket-action action-deliver"/);
  assert.doesNotMatch(canal, /Liberar para o salão/);
  assert.match(canal, /Avisar o iFood/);
  assert.match(canal, /Pronto · o entregador do iFood coleta/);
  assert.match(canal, /Pronto · aguardando despacho/);

  const salao = await staticMarkup(
    createElement(KdsPassView, {
      ...passProps,
      orders: [passOrder([ready], { complete: true })],
    }),
  );
  assert.match(salao, /class="kds-ticket-action action-deliver"/);
  assert.match(salao, /Liberar para o salão/);
  assert.doesNotMatch(salao, /kds-pass-awaiting/);
});
