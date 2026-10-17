import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { QueryClient } from '@tanstack/react-query';
import { loadCompiledFixture } from './testing/compiled-fixture.mjs';
import { React, act, mount, flush, click } from './test-support/component-harness.mjs';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const boardUrl = new URL('../kds/KdsBoard.tsx', import.meta.url);
const sectionUrl = new URL('../kds/KdsSection.tsx', import.meta.url);
const cardUrl = new URL('../kds/KdsTicketCard.tsx', import.meta.url);
const dashboardUrl = new URL('../pages/OperationalDashboard.tsx', import.meta.url);
const fields = ['canView', 'canStart', 'canReady', 'canDeliver', 'canSignalReady'];
const allPermissions = () => Object.fromEntries(fields.map(name => [name, true]));
// Ready may consume ingredients, so production refresh also covers stock.
const refreshKeys = ['kitchen', 'bar', 'orders', 'bills', 'bill', 'tables', 'table-sessions', 'table-session-detail', 'ingredients', 'ingredient-detail', 'stock-movements', 'delivery'];
const epoch = Date.parse('2026-10-05T12:00:00Z');
const translate = (key, options) => options ? `${key}:${JSON.stringify(options)}` : key;
const noop = () => {};
const failNetwork = () => { throw new Error('Unexpected real query or API call'); };
const productionUtils = {
  getTicketPrepMinutes: (_ticket, fallback) => fallback,
  getTicketStartedAt: ticket => ticket.startedAt ?? ticket.createdAt,
  getTableLabel: () => 'Mesa 4',
  shortProductionId: id => id.slice(-4),
  getProductionErrorMessage: (_t, error) => String(error),
};

function insertOnce(source, anchor, replacement) {
  assert.equal(source.split(anchor).length - 1, 1, `unique fixture anchor: ${anchor}`);
  return source.replace(anchor, replacement);
}

// Extract the real dashboard callback without importing its financial modules.
function refreshInitializer() {
  const source = readFileSync(dashboardUrl, 'utf8');
  const ast = ts.createSourceFile('OperationalDashboard.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = [];
  function visit(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'refreshProductionData') found.push(node.initializer);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.equal(found.length, 1, 'exercise the actual callback initializer');
  assert.ok(found[0]);
  return found[0].getText(ast);
}

function ticket(id = 'ticket-1', status = 'IN_PREPARATION') {
  return {
    id, orderId: `order-${id}`, status, priority: 0,
    createdAt: new Date(epoch - 60_000).toISOString(),
    startedAt: new Date(epoch - 60_000).toISOString(),
    kitchenStationId: 'grill', kitchenStation: { id: 'grill', name: 'Grelha' },
    order: { id: `order-${id}`, code: '128', channel: 'TABLE', origin: 'INTERNAL' },
    items: [{ id: `line-${id}`, orderItemId: `item-${id}`, orderItem: {
      id: `item-${id}`, status: 'IN_PREPARATION', quantity: 1,
      product: { name: 'Prato' }, modifiers: [], notes: null,
    } }],
  };
}

async function fixture() {
  let now = epoch;
  let serial = 0;
  const timers = new Map();
  const saved = {
    now: Date.now, storage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
    setTimeout: window.setTimeout, clearTimeout: window.clearTimeout,
    setInterval: window.setInterval, clearInterval: window.clearInterval,
  };
  Date.now = () => now;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: window.localStorage });
  window.localStorage.clear();
  window.setTimeout = (callback, delay) => { const id = ++serial; timers.set(id, { kind: 'timeout', callback, delay }); return id; };
  window.setInterval = (callback, delay) => { const id = ++serial; timers.set(id, { kind: 'interval', callback, delay }); return id; };
  window.clearTimeout = window.clearInterval = id => timers.delete(id);
  const state = {
    boardRenders: 0, cardRenders: 0, view: null, details: null, user: null,
    requests: [], invalidations: [], queryOptions: [], refresh: null,
  };
  let screen;
  async function close() {
    try { if (screen) await screen.unmount(); }
    finally {
      Date.now = saved.now;
      window.setTimeout = saved.setTimeout; window.clearTimeout = saved.clearTimeout;
      window.setInterval = saved.setInterval; window.clearInterval = saved.clearInterval;
      if (saved.storage) Object.defineProperty(globalThis, 'localStorage', saved.storage);
      else delete globalThis.localStorage;
      window.localStorage.clear();
    }
  }
  try {
    const sound = await loadCompiledFixture(new URL('../kds/kds-sounds.ts', import.meta.url));
    const clock = await loadCompiledFixture(new URL('../kds/kds-clock.ts', import.meta.url));
    const hints = await loadCompiledFixture(new URL('../kds/kds-departure-hints-context.ts', import.meta.url));
    const branch = { settings: { enableSoundAlerts: true, lateOrderThresholdMinutes: 20 }, regionalization: { locale: 'pt-BR', timeZone: 'America/Sao_Paulo' } };
    const common = {
      'react-i18next': { useTranslation: () => ({ t: translate }) },
      '../app/use-branch-settings-context': { useBranchSettingsContext: () => branch },
      '../components/production/production.utils': productionUtils,
      '../ui/formatters': { formatTime: () => '12:00' },
      '../lib/api': { api: { kitchenRanking: failNetwork, notifyChannelOrderReady: async (...args) => { state.requests.push(['signal', ...args]); } } },
      './kds-clock': clock,
      './kds-departure-hints-context': hints,
    };
    const cardSource = "import { recordCard } from 'fixture-observation';\n" + insertOnce(
      readFileSync(cardUrl, 'utf8'), '}: KdsTicketCardProps) {', '}: KdsTicketCardProps) {\n  recordCard();',
    );
    const { KdsTicketCard } = await loadCompiledFixture(cardUrl, { source: cardSource, overrides: {
      ...common, 'fixture-observation': { recordCard: () => { state.cardRenders++; } },
      '../components/documents/PrintButton': { PrintButton: () => null },
    } });
    // Replace only geometry/layout views. The Board, view model, policy,
    // card body/comparator, timer subscriptions, sound and Section are real.
    function View(props) {
      state.view = props;
      return React.createElement(React.Fragment, null, props.filtered.map(vm => React.createElement(KdsTicketCard, {
        key: vm.id, vm, kind: props.kind, mode: props.mode, demo: props.demo,
        busy: props.busyTicketIds?.has(vm.id) || props.busyTicketId === vm.id, recent: props.recentIds.has(vm.id),
        selected: props.selectedTicketId === vm.id, pending: props.pending.get(vm.id) ?? null,
        permissions: props.permissions, onAction: props.onAction, onUndo: props.onUndo,
        onItemReady: props.onItemReady, onSelect: props.onSelect, onOpenDetails: props.onOpenDetails,
      })));
    }
    const empty = ({ silenced }) => React.createElement('output', { 'data-silenced': String(silenced) });
    const emptyQueue = { pending: [], droppedCount: 0 };
    const queue = Object.fromEntries(['start', 'ready', 'deliver', 'itemReady'].map(action => [action, async (...args) => { state.requests.push([action, ...args]); return state.respond ? state.respond(action, ...args) : ticket(args[1], action === 'deliver' ? 'DELIVERED' : action === 'start' ? 'IN_PREPARATION' : 'READY'); }]));
    const boardSource = "import { recordBoard } from 'fixture-observation';\n" + insertOnce(
      readFileSync(boardUrl, 'utf8'), '}: KdsBoardProps) {', '}: KdsBoardProps) {\n  recordBoard();',
    );
    const { KdsBoard } = await loadCompiledFixture(boardUrl, { source: boardSource, overrides: {
      ...common,
      'fixture-observation': { recordBoard: () => { state.boardRenders++; } },
      '@tanstack/react-query': { useQueryClient: () => state.client, useQuery: options => { state.queryOptions.push(options); return { data: undefined }; } },
      '../auth/use-auth': { useAuth: () => ({ user: state.user }) },
      '../realtime/use-realtime': { useRealtimeConnection: () => ({ connected: true, connecting: false }) },
      '../ui/exit-presence': { ExitPresence: ({ children }) => children },
      '../components/remote-data/RemoteDataBoundary': { RemoteDataBoundary: ({ children }) => children },
      './kds-sounds': sound,
      './kds-api': { KDS_DEPARTURE_HINTS_KEY: 'departure-hints', kdsQueueKey: kind => kind,
        kdsQueueApi: () => queue, kdsDepartureHints: failNetwork,
        kdsPassMutation: (kind, action, id, item) => ({ labelKey: action, spec: { kind, action, id, item } }) },
      './offline-queue': { useKdsOfflineQueue: () => emptyQueue, kdsOfflineScopeFor: user => user,
        registerKdsFlushToken: noop, clearKdsDroppedCount: noop, flushKdsQueue: failNetwork,
        executeKdsMutation: async (...args) => { state.requests.push(['queued', ...args]); return state.offlineRespond ? state.offlineRespond(...args) : { queued: true, value: null }; } },
      './KdsFocusView': { KdsFocusView: View }, './KdsFlowView': { KdsFlowView: View },
      './KdsColumns': { KdsColumns: View }, './KdsPassView': { KdsPassView: () => null },
      './KdsEmpty': { KdsEmptyIntegrated: empty, KdsEmptyKiosk: empty },
      './KdsHistory': { KdsHistoryDrawer: () => null },
      './KdsTicketDetails': { KdsTicketDetails: props => { state.details = props; return null; } },
      './KdsViewTabs': { KdsViewTabs: () => null }, './KdsStationSelect': { KdsStationSelect: () => null },
    } });
    const { KdsSection } = await loadCompiledFixture(sectionUrl, {
      source: readFileSync(sectionUrl, 'utf8').replace('import.meta.env.DEV', 'false'),
      overrides: { './KdsBoard': { KdsBoard }, 'react-i18next': common['react-i18next'] },
    });
    const { Parent } = await loadCompiledFixture(dashboardUrl, { source: `
      import { createElement, Activity, useCallback } from 'react';
      import { KdsSection } from 'fixture-section';
      import { invalidateOperationalQuery, invalidateDeliveryQueries } from 'fixture-refresh';
      export function Parent({ queryClient, observe, hidden = false, unrelated, ...props }) {
        const refreshProductionData = ${refreshInitializer()};
        observe(refreshProductionData, queryClient);
        return createElement(Activity, { mode: hidden ? 'hidden' : 'visible' },
          createElement(KdsSection, { ...props, onRefresh: refreshProductionData }));
      }`, overrides: { 'fixture-section': { KdsSection }, 'fixture-refresh': { invalidateOperationalQuery: (client, filters) => client.invalidateQueries(filters), invalidateDeliveryQueries: client => client.invalidateQueries({ queryKey: ['delivery'] }) } },
    });
    const client = (label = 'a') => {
      const instance = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
      for (const kind of ['kitchen', 'bar']) instance.setQueryData([kind, 'tickets'], [ticket()], { updatedAt: epoch });
      instance.invalidateQueries = async ({ queryKey }) => { state.invalidations.push([label, queryKey]); await state.refreshResult; };
      return instance;
    };
    const props = { kind: 'kitchen', token: 'token-a', tickets: [ticket()], dataUpdatedAt: epoch,
      remoteState: 'ready', permissions: allPermissions(), queryClient: client(),
      observe: (refresh, client) => { state.refresh = refresh; state.client = client; }, focusedTicketId: null };
    return {
      state, sound, timers, props, client, close,
      setNow: value => { now = value; },
      async mount(next = props) { screen = await mount(Parent, next); return screen; },
    };
  } catch (error) { await close(); throw error; }
}

test('unrelated parent renders reach the real Board but preserve props and skip the actual card body', async () => {
  const f = await fixture();
  try {
    const screen = await f.mount();
    const initial = { board: f.state.boardRenders, card: f.state.cardRenders, view: f.state.view, refresh: f.state.refresh };
    assert.ok(initial.card > 0);
    assert.ok(screen.element.querySelector('.kds-ticket'));
    await screen.render({ ...f.props, unrelated: 1, permissions: allPermissions() });
    assert.ok(f.state.boardRenders > initial.board, 'Section and Board still evaluate on the parent render');
    assert.equal(f.state.cardRenders, initial.card, 'existing card memo skips its real body');
    for (const key of ['permissions', 'onAction', 'onItemReady', 'onUndo', 'onOpenDetails']) assert.equal(f.state.view[key], initial.view[key], key);
    assert.equal(f.state.refresh, initial.refresh);
    assert.equal(f.state.requests.length, 0);
    assert.equal(f.state.invalidations.length, 0);

    // Child clock updates must continue through the existing memo boundary.
    const beforeClock = screen.element.querySelector('.kds-timer-clock').textContent;
    const tick = [...f.timers.values()].find(entry => entry.kind === 'interval' && entry.delay === 1_000);
    assert.ok(tick, 'real shared KDS clock subscribed');
    f.setNow(epoch + 1_000);
    await act(async () => tick.callback());
    assert.notEqual(screen.element.querySelector('.kds-timer-clock').textContent, beforeClock);
    assert.equal(f.state.cardRenders, initial.card, 'clock leaf remains independent');
  } finally { await f.close(); }
});

test('all permission values and remote policies remain current; forbidden and offline commands cannot gain authority', async () => {
  const f = await fixture();
  try {
    const screen = await f.mount();
    for (const field of fields.filter(name => name !== 'canView')) {
      const previous = f.state.view.permissions;
      await screen.render({ ...f.props, permissions: { ...allPermissions(), [field]: false } });
      assert.notEqual(f.state.view.permissions, previous, field);
      assert.equal(f.state.view.permissions[field], false, field);
      if (field === 'canReady') {
        assert.equal(screen.element.querySelector('.kds-item-bump'), null);
        assert.ok(screen.element.querySelector('.kds-ticket-blocked'));
      }
      await screen.render(f.props);
      assert.equal(f.state.view.permissions[field], true, `${field} restored`);
    }
    await screen.render({ ...f.props, permissions: { ...allPermissions(), canView: false } });
    assert.ok(screen.element.querySelector('[data-kds-empty="forbidden"]'));
    assert.equal(screen.element.querySelector('.kds-ticket'), null);
    await screen.render({ ...f.props, remoteState: 'failed' });
    assert.deepEqual(f.state.view.permissions, { canView: true, canStart: false, canReady: false, canDeliver: false, canSignalReady: false });
    await act(async () => { f.state.view.onItemReady(f.state.view.filtered[0], 'item-ticket-1'); });
    await flush();
    assert.equal(f.state.requests.length, 0, 'current blocked policy reaches the callback too');

    f.state.user = { tenantId: 'tenant-a', branchId: 'branch-a', id: 'cook-a' };
    await screen.render({ ...f.props, remoteState: 'offline-stale' });
    assert.deepEqual(f.state.view.permissions, { canView: true, canStart: true, canReady: true, canDeliver: true, canSignalReady: false });
    await click(screen.element.querySelector('.kds-item-bump'));
    assert.equal(f.state.requests.length, 1);
    assert.equal(f.state.requests[0][0], 'queued');
    assert.equal(f.state.requests[0][1], 'token-a');
    assert.equal(f.state.requests[0][2], f.state.user);
    assert.equal(f.state.invalidations.length, 0, 'queued command never fabricates a successful refetch');
    await act(async () => f.state.view.onSignalReady({ orderId: 'order-ticket-1' }));
    assert.equal(f.state.requests.length, 1, 'partner notification stays blocked offline');
  } finally { await f.close(); }
});

test('current query client and token replace callbacks; the real item button invalidates only production and stock keys exactly once', async () => {
  const f = await fixture();
  try {
    const screen = await f.mount();
    const first = { refresh: f.state.refresh, item: f.state.view.onItemReady, action: f.state.view.onAction };
    await click(screen.element.querySelector('.kds-item-bump'));
    assert.deepEqual(f.state.requests, [['itemReady', 'token-a', 'ticket-1', 'item-ticket-1']]);
    assert.deepEqual(f.state.invalidations, refreshKeys.map(key => ['a', [key]]));
    const clientB = f.client('b');
    await screen.render({ ...f.props, token: 'token-b', queryClient: clientB });
    assert.notEqual(f.state.refresh, first.refresh);
    assert.notEqual(f.state.view.onItemReady, first.item);
    assert.notEqual(f.state.view.onAction, first.action);
    await click(screen.element.querySelector('.kds-item-bump'));
    assert.deepEqual(f.state.requests[1], ['itemReady', 'token-b', 'ticket-1', 'item-ticket-1']);
    assert.deepEqual(f.state.invalidations.slice(refreshKeys.length), refreshKeys.map(key => ['b', [key]]));
    assert.equal(f.state.invalidations.length, refreshKeys.length * 2);
    assert.equal(f.state.invalidations.filter(([client]) => client === 'a').length, refreshKeys.length, 'old client is no longer called');
    await screen.render({ ...f.props, token: null, queryClient: clientB });
    await act(async () => f.state.view.onItemReady(f.state.view.filtered[0], 'item-ticket-1'));
    await flush();
    assert.equal(f.state.requests.length, 2, 'current missing token blocks the callback');
  } finally { await f.close(); }
});

test('real silence expiry is observed on the same parent render before any timer fires', async () => {
  const f = await fixture();
  try {
    f.sound.muteKdsFor(0.001); // 60 ms, well before the real 10 s coarse timer.
    const props = { ...f.props, tickets: [] };
    const screen = await f.mount(props);
    assert.equal(screen.element.querySelector('[data-silenced]').dataset.silenced, 'true');
    assert.equal(f.sound.getKdsSoundSettings().mutedUntil, epoch + 60);
    const before = f.state.boardRenders;
    f.setNow(epoch + 61);
    await screen.render({ ...props, unrelated: 2 });
    assert.ok(f.state.boardRenders > before);
    assert.equal(f.sound.getKdsSoundSettings().mutedUntil, null);
    assert.equal(JSON.parse(window.localStorage.getItem('kds-sound-v1')).mutedUntil, null);
    assert.equal(screen.element.querySelector('[data-silenced]').dataset.silenced, 'false');
    assert.equal(f.state.requests.length, 0);
    assert.equal(f.state.invalidations.length, 0);
    assert.ok([...f.timers.values()].some(entry => entry.kind === 'timeout' && entry.delay === 10_000), 'original coarse cadence remains scheduled; no callback was fired');
  } finally { await f.close(); }
});

test('Activity reveal keeps fresh authority and sound expiry, and reconnects the real child clock', async () => {
  const f = await fixture();
  try {
    f.sound.muteKdsFor(0.001);
    const screen = await f.mount();
    const beforeClock = screen.element.querySelector('.kds-timer-clock').textContent;
    await screen.render({ ...f.props, hidden: true });
    assert.equal([...f.timers.values()].filter(entry => entry.kind === 'interval' && entry.delay === 1_000).length, 0);
    f.setNow(epoch + 5_000);
    const next = { ...f.props, token: 'token-after-reveal', queryClient: f.client('reveal'), permissions: { ...allPermissions(), canReady: false } };
    await screen.render(next);
    assert.equal(f.sound.getKdsSoundSettings().mutedUntil, null);
    assert.equal(f.state.view.permissions.canReady, false);
    assert.equal(screen.element.querySelector('.kds-item-bump'), null);
    assert.notEqual(screen.element.querySelector('.kds-timer-clock').textContent, beforeClock, 'real clock subscription catches up without firing an interval');
    assert.equal([...f.timers.values()].filter(entry => entry.kind === 'interval' && entry.delay === 1_000).length, 1);
    await screen.render({ ...next, permissions: allPermissions() });
    await click(screen.element.querySelector('.kds-item-bump'));
    assert.deepEqual(f.state.requests, [['itemReady', 'token-after-reveal', 'ticket-1', 'item-ticket-1']]);
    assert.deepEqual(f.state.invalidations, refreshKeys.map(key => ['reveal', [key]]));
  } finally { await f.close(); }
});

/*
 * O DESFAZER DO KDS, MONTADO (auditoria de testes, item 12, fase 2). Substitui
 * `kds-undo-contract.test.mjs`, que conferia nomes no fonte (`pendingCount`,
 * `savePendingActions(`, `addEventListener("beforeunload"`) e deixava passar
 * o handler de saida sem `preventDefault` — a conclusao aceita na tela se
 * perdia num F5 sem aviso. Aqui a Section, o Board e o card sao os reais.
 */
function beforeUnloadBlocked() {
  const event = new window.Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

test('concluir abre a janela de desfazer: o card mostra o pendente e a saida da pagina fica protegida ate desfazer', async () => {
  const f = await fixture();
  try {
    const screen = await f.mount();
    assert.equal(beforeUnloadBlocked(), false, 'sem pendente, sair e livre');
    await act(async () => f.state.view.onAction(f.state.view.filtered[0], 'ready'));
    await flush();
    assert.ok(screen.element.querySelector('.kds-ticket-undo[role="status"]'));
    // O pendente ja existiu sem regra CSS (o toque "nao fazia nada" na tela):
    // cada classe que o card montado emite para ele tem de estar na folha.
    const kdsCss = readFileSync(new URL('../kds/kds.css', import.meta.url), 'utf8');
    for (const selector of ['.kds-ticket.is-pending', '.kds-ticket-undo', '.kds-ticket-undo-bar']) {
      assert.ok(screen.element.querySelector(selector), `card montado sem ${selector}`);
      assert.ok(kdsCss.split('\n').some(line => line.startsWith(`${selector} {`)), `kds.css sem regra para ${selector}`);
    }
    assert.equal(beforeUnloadBlocked(), true, 'F5 com conclusao pendente pede confirmacao');
    await click(screen.element.querySelector('.kds-ticket-undo-button'));
    assert.equal(Boolean(screen.element.querySelector('.kds-ticket-undo')), false);
    assert.equal(beforeUnloadBlocked(), false, 'desfeito, sair volta a ser livre');
    assert.equal(f.state.requests.length, 0, 'nada foi ao servidor');
  } finally { await f.close(); }
});

test('o pendente sobrevive ao F5: a mesma janela volta a contar, e a vencida dentro da carencia e enviada', async () => {
  const f = await fixture();
  try {
    f.state.user = { tenantId: 'tenant-a', branchId: 'branch-a', id: 'cook-a' };
    let screen = await f.mount();
    await act(async () => f.state.view.onAction(f.state.view.filtered[0], 'ready'));
    await flush();
    // O F5 nao desmonta o React: o que sobrevive e so o storage. Fotografa o
    // que o board gravou e, a cada "recarga", devolve exatamente isso.
    const stored = Object.keys(window.localStorage)
      .filter(key => key !== 'kds-sound-v1')
      .map(key => [key, window.localStorage.getItem(key)]);
    assert.ok(stored.length > 0, 'o pendente foi gravado');
    const reload = async () => {
      await screen.unmount(); // desmontar dentro do app envia o confirmado (flush)
      for (const [key, value] of stored) window.localStorage.setItem(key, value);
      const sent = f.state.requests.length;
      screen = await f.mount();
      for (const [id, timer] of [...f.timers]) if (timer.kind === 'timeout' && timer.delay === 0) { f.timers.delete(id); await act(async () => timer.callback()); }
      await flush();
      return f.state.requests.length - sent;
    };

    assert.equal(await reload(), 0, 'janela ainda aberta nao envia ao recarregar');
    assert.ok(screen.element.querySelector('.kds-ticket-undo'), 'a janela volta a contar');

    f.setNow(epoch + 30_000);
    assert.equal(await reload(), 1, 'vencida durante o recarregamento: enviada agora, nao perdida');
    assert.equal(Boolean(screen.element.querySelector('.kds-ticket-undo')), false);
  } finally { await f.close(); }
});

test('chegada de ticket so conta contra fila autoritativa: a primeira fila real nao "chega" inteira', async () => {
  const f = await fixture();
  try {
    const screen = await f.mount({ ...f.props, remoteState: 'initial-loading', tickets: [] });
    await screen.render({ ...f.props, tickets: [ticket('ticket-1')] });
    assert.equal(f.state.view.recentIds.size, 0, 'baseline nasce da primeira fila confirmada');
    await screen.render({ ...f.props, tickets: [ticket('ticket-1'), ticket('ticket-2')] });
    assert.deepEqual([...f.state.view.recentIds], ['ticket-2']);
  } finally { await f.close(); }
});


async function expireUndo(f) {
  f.setNow(epoch + 5_000);
  for (const [id, timer] of [...f.timers]) {
    if (timer.kind === 'timeout' && timer.delay === 5_000) {
      f.timers.delete(id);
      await act(async () => timer.callback());
    }
  }
  await flush();
}

test('accepted ready and delivery survive a stale read during undo and render server receipts before slow refresh', async () => {
  for (const kind of ['kitchen', 'bar']) for (const action of ['ready', 'deliver']) {
    const f = await fixture();
    try {
      const initial = ticket('ticket-1', action === 'ready' ? 'IN_PREPARATION' : 'READY');
      const props = { ...f.props, kind, tickets: [initial] };
      props.queryClient.setQueryData([kind, 'tickets'], [initial], { updatedAt: epoch });
      f.state.refreshResult = new Promise(() => {});
      const screen = await f.mount(props);
      await act(async () => f.state.view.onAction(f.state.view.filtered[0], action));
      await screen.render({ ...props, remoteState: 'stale-refetch' });
      await expireUndo(f);
      assert.deepEqual(f.state.requests, [[action, 'token-a', 'ticket-1']]);
      assert.equal(props.queryClient.getQueryData([kind, 'tickets'])[0].status, action === 'ready' ? 'READY' : 'DELIVERED');
      assert.equal(f.state.view.busyTicketIds.size, 0, 'refresh latency does not lock a confirmed command');
      assert.equal(f.state.view.pending.size, 0);
      assert.equal(beforeUnloadBlocked(), false);
    } finally { await f.close(); }
  }
});

test('intent remains persisted during the network request and cannot be undone after sending', async () => {
  const f = await fixture();
  try {
    f.state.user = { tenantId: 'tenant-a', branchId: 'branch-a', id: 'cook-a' };
    let finish;
    f.state.offlineRespond = () => new Promise(resolve => { finish = resolve; });
    const screen = await f.mount();
    await act(async () => f.state.view.onAction(f.state.view.filtered[0], 'ready'));
    await expireUndo(f);
    assert.equal(f.state.requests.length, 1);
    assert.equal(f.state.view.busyTicketIds.has('ticket-1'), true);
    assert.equal(beforeUnloadBlocked(), true);
    assert.equal(JSON.parse(window.localStorage.getItem('kds-pending-kitchen-v1:tenant-a:branch-a')).entries.length, 1);
    assert.equal(screen.element.querySelector('.kds-ticket-undo-button'), null);
    await act(async () => f.state.view.onUndo(f.state.view.filtered[0]));
    assert.equal(f.state.view.pending.size, 1, 'a sent request cannot be cancelled by a stale undo callback');
    await act(async () => finish({ queued: false, value: ticket('ticket-1', 'READY') }));
    await flush();
    assert.equal(f.state.view.pending.size, 0);
    assert.equal(beforeUnloadBlocked(), false);
    assert.equal(window.localStorage.getItem('kds-pending-kitchen-v1:tenant-a:branch-a'), null);
  } finally { await f.close(); }
});

test('simultaneous tickets keep independent locks and duplicate taps send only one mutation per ticket', async () => {
  const f = await fixture();
  try {
    const tickets = [ticket('ticket-1'), ticket('ticket-2')];
    const finish = new Map();
    f.state.respond = (_action, _token, id) => new Promise(resolve => finish.set(id, resolve));
    const screen = await f.mount({ ...f.props, tickets });
    await act(async () => {
      const [first, second] = f.state.view.filtered;
      f.state.view.onItemReady(first, 'item-ticket-1');
      f.state.view.onItemReady(second, 'item-ticket-2');
      f.state.view.onItemReady(first, 'item-ticket-1');
    });
    assert.equal(f.state.requests.length, 2);
    assert.equal(f.state.view.busyTicketIds.size, 2);
    assert.equal(screen.element.querySelectorAll('.kds-ticket.is-busy').length, 2);
    await act(async () => finish.get('ticket-1')(ticket('ticket-1', 'READY')));
    await flush();
    assert.deepEqual([...f.state.view.busyTicketIds], ['ticket-2']);
    await act(async () => f.state.view.onItemReady(f.state.view.filtered.find(vm => vm.id === 'ticket-2'), 'item-ticket-2'));
    assert.equal(f.state.requests.length, 2, 'finishing another ticket must not unlock this request');
    await act(async () => finish.get('ticket-2')(ticket('ticket-2', 'READY')));
    await flush();
    assert.equal(f.state.view.busyTicketIds.size, 0);
  } finally { await f.close(); }
});
