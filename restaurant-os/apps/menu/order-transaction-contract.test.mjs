import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const appSource = readFileSync(
  fileURLToPath(new URL('./src/App.tsx', import.meta.url)),
  'utf8',
);

test('o marco duravel de tentativa bloqueia qualquer byte de rede', () => {
  const start = appSource.indexOf('const sendFrozen = useCallback');
  const end = appSource.indexOf('const recoverOrder = useCallback', start);
  assert.ok(start >= 0 && end > start, 'sendFrozen precisa continuar localizavel');

  const sendFrozen = appSource.slice(start, end);
  const durableAttempt = sendFrozen.indexOf(
    'if (!writeOrderTransaction(slug, attempted))',
  );
  const network = sendFrozen.indexOf('api.placeOrderSnapshot(');

  assert.ok(durableAttempt >= 0, 'tentativa deve ser persistida com fail-closed');
  assert.ok(network > durableAttempt, 'POST nao pode anteceder a persistencia');
  assert.match(
    sendFrozen.slice(durableAttempt, network),
    /throw new ShopError\(SHOP_REFUSED, t\.errors\.storageRequired\)/,
  );
});
