import assert from 'node:assert/strict';
import test from 'node:test';
import { React, act, click, loadComponent, mount, waitFor } from './test-support/component-harness.mjs';

function fixture() {
  let loads = 0, fail = false;
  const shared = {
    'react-i18next': { useTranslation: () => ({ t: (key, options) => options?.defaultValue ?? key }) },
    '@tanstack/react-query': { useQuery: ({ queryKey }) => queryKey[0] === 'shift-current' ? { isSuccess: true, data: { shift: { status: 'OPEN', openedAt: '2026-10-17T10:00:00Z', openedByUser: { name: 'Operador' } }, cashRegisters: [] } } : { isSuccess: true, data: null } },
    '../../lib/api': { api: {} },
    // O texto do resumo do turno chega com o detalhe; aqui o t() devolve a chave.
    './live-shift-locale': {},
    '../../auth/permissions': { usePermissions: () => ({ can: () => false }) },
    '../../auth/use-auth': { useAuth: () => ({ token: 'token' }) },
    '../../ui/formatters': { branchDateKey: () => '2026-10-17', currentBranchDateKey: () => '2026-10-17', formatTime: () => '10:00', formatMonthDay: () => '17/10', formatTimeWithSeconds: () => '10:00:01', minutesSince: () => 12, formatElapsed: () => '12min' },
  };
  const { LiveShiftChip } = loadComponent('components/layout/LiveShiftChip.tsx', {
    ...shared,
    get './LiveShiftDetails'() { loads++; if (fail) throw Error('chunk unavailable'); return loadComponent('components/layout/LiveShiftDetails.tsx', shared); },
  });
  const props = { token: 'token', canViewShift: true, canCloseShift: true, connection: 'connected', lastEventAt: null, transport: 'websocket', disconnectReason: null, onSyncNow: async () => {}, onReconnect() {}, onViewActivity() {}, onGoToCash() {} };
  return { Component: LiveShiftChip, props, loads: () => loads, fail: value => { fail = value; } };
}

test('detalhes nao carregam antes do clique; foco, sincronizar e fechar preservam a operacao', async () => {
  const f = fixture(); let syncs = 0, cash = 0;
  const app = await mount(f.Component, { ...f.props, onSyncNow: async () => { syncs++; }, onGoToCash: () => { cash++; } });
  try {
    const chip = app.element.querySelector('.lsc-chip');
    assert.equal(f.loads(), 0);
    await click(chip);
    await waitFor(() => app.element.querySelector('.lsc-actions'));
    assert.equal(f.loads(), 1);
    assert.equal(document.activeElement, app.element.querySelector('[role="dialog"]'));
    await click(app.element.querySelector('.lsc-action'));
    assert.equal(syncs, 1);
    await click(app.element.querySelector('.lsc-shift-action'));
    assert.equal(cash, 1);
    await waitFor(() => !app.element.querySelector('[role="dialog"]'));
    await click(chip);
    await click(app.element.querySelector('.lsc-pop-close'));
    assert.equal(document.activeElement, chip);
  } finally { await app.unmount(); }
});

test('falha chunk fica no popover com retry e permissao revogada fecha detalhes', async () => {
  const f = fixture(); f.fail(true);
  const app = await mount(f.Component, f.props);
  try {
    await click(app.element.querySelector('.lsc-chip'));
    await waitFor(() => app.element.querySelector('[role="alert"]'));
    assert.ok(app.element.querySelector('.lsc-chip'));
    f.fail(false);
    await click(app.element.querySelector('[role="alert"] button'));
    await waitFor(() => app.element.querySelector('.lsc-actions'));
    await app.render({ ...f.props, canViewShift: false, canCloseShift: false });
    await waitFor(() => !app.element.querySelector('[role="dialog"]'));
    assert.doesNotMatch(app.element.textContent, /Operador/);
  } finally { await app.unmount(); }
});
