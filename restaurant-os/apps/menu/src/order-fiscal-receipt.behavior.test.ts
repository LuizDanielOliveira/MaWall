import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { act, click, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';
import { startSerialPolling } from './state/serial-poll.ts';

test('acompanhamento atualiza a nota sem concorrencia, mascara CPF e abre apenas os links recebidos', async () => {
  const requests: Array<{ slug: string; token: string; signal: AbortSignal }> = [];
  let tick: (() => void) | null = null;
  let next: Record<string, unknown> = { available: true, recipient: { kind: 'CPF', display: '***.456.789-**' }, document: null };
  const { OrderFiscalReceipt } = loadComponent(fileURLToPath(new URL('./components/OrderFiscalReceipt.tsx', import.meta.url)), {
    '../api-fiscal': { readFiscalReceipt: async (slug: string, token: string, signal: AbortSignal) => { requests.push({ slug, token, signal }); return next; } },
    '../state/serial-poll': { startSerialPolling: (task: () => Promise<void>, interval: number) => startSerialPolling(task, interval, {
      set: (callback, delay) => { assert.equal(delay, 15_000); tick = callback; return callback; },
      clear: () => { tick = null; },
    }) },
  });
  const props = { slug: 'loja-teste', token: 'credencial-do-acompanhamento', online: true };
  const screen = await mount(OrderFiscalReceipt, props);
  try {
    assert.equal(requests.length, 1);
    assert.equal(requests[0].slug, props.slug);
    assert.equal(requests[0].token, props.token);
    assert.match(screen.element.textContent ?? '', /\*\*\*\.456\.789-\*\*/);
    assert.equal(screen.element.querySelector('a'), null);
    assert.ok(tick);
    next = { ...next, document: { status: 'AUTHORIZED', environment: 'HOMOLOGACAO', series: 1, number: 12,
      danfeUrl: 'https://api.focusnfe.com.br/danfe/fixture', consultationUrl: 'https://sefaz.example/consulta' } };
    await act(async () => { tick?.(); });
    assert.equal(requests.length, 2);
    assert.equal(tick, null, 'autorizacao encerra a consulta automatica');
    assert.match(screen.element.textContent ?? '', /12/);
    assert.match(screen.element.textContent ?? '', /Homologação · sem valor fiscal/);
    const links = Array.from(screen.element.querySelectorAll('a'));
    assert.deepEqual(links.map(link => link.getAttribute('href')), ['https://api.focusnfe.com.br/danfe/fixture', 'https://sefaz.example/consulta']);
    assert.ok(links.every(link => link.getAttribute('rel') === 'noopener noreferrer'));
    await screen.render({ ...props, online: false });
    assert.equal(requests[0].signal.aborted, true);
    await click(screen.element.querySelector('button'));
    assert.equal(requests.length, 2, 'offline nao consulta nem permite atualizar');
  } finally { await screen.unmount(); }
});

test('falha de leitura pode ser repetida e resposta tardia e abortada ao sair', async () => {
  let count = 0;
  let pending: ((value: unknown) => void) | null = null;
  let signal: AbortSignal | null = null;
  const { OrderFiscalReceipt } = loadComponent(fileURLToPath(new URL('./components/OrderFiscalReceipt.tsx', import.meta.url)), {
    '../api-fiscal': { readFiscalReceipt: async (_slug: string, _token: string, currentSignal: AbortSignal) => {
      count += 1; signal = currentSignal;
      if (count === 1) throw new Error('fixture-network');
      return new Promise(resolve => { pending = resolve; });
    } },
  });
  const screen = await mount(OrderFiscalReceipt, { slug: 'loja', token: 'token', online: true });
  try {
    assert.match(screen.element.querySelector('[role="status"]')?.textContent ?? '', /consultar|carregar|atualizar/i);
    await click(screen.element.querySelector('button'));
    assert.equal(count, 2);
    await screen.unmount();
    assert.equal(signal?.aborted, true);
    await act(async () => pending?.({ available: false, recipient: null, document: null }));
  } finally { if (screen.element.isConnected) await screen.unmount(); }
});
