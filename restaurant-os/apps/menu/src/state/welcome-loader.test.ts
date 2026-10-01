import assert from 'node:assert/strict';
import test from 'node:test';
import { createWelcomeLoader } from './welcome-loader.ts';

const origin = 'https://store.example.test';
const module = { WelcomeCouponPopup: () => null };
test('concurrent prefetch and render loading share one import and expose the ready module', async () => {
  let calls = 0; let finish!: (value: typeof module) => void;
  const loader = createWelcomeLoader(() => { calls++; return new Promise<typeof module>(resolve => { finish = resolve; }); }, async () => { throw Error('No retry'); }, () => origin);
  const first = loader.prefetch(); assert.equal(first, loader.prefetch()); const renderLoad = loader.load();
  await Promise.resolve(); assert.equal(calls, 1); assert.equal(loader.current(), undefined);
  finish(module); assert.equal(await first, true); assert.equal(await renderLoad, module); assert.equal(loader.current(), module);
  assert.equal(await loader.prefetch(), true); assert.equal(calls, 1);
});
test('failed prefetch leaves no ready module and a later request retries only the same-origin welcome chunk', async () => {
  const path = origin + '/assets/WelcomeCouponPopup-hash123.js'; const retries: string[] = [];
  const loader = createWelcomeLoader(async () => { throw new TypeError('Failed to fetch dynamically imported module: ' + path); }, async url => { retries.push(url); return module; }, () => origin);
  assert.equal(await loader.prefetch(), false); assert.equal(loader.current(), undefined);
  assert.equal(await loader.prefetch(), true); assert.deepEqual(retries, [path + '?mawall_retry=1']); assert.equal(loader.current(), module);
});
test('untrusted failure URLs never become script imports, and the original importer can recover', async () => {
  for (const url of ['https://elsewhere.test/assets/WelcomeCouponPopup-x.js', origin + '/assets/CheckoutScreen-x.js', origin + '/assets/WelcomeCouponPopup-x.js?token=private']) {
    let calls = 0; let retryCalls = 0;
    const loader = createWelcomeLoader(async () => { if (++calls === 1) throw new TypeError('Failed to fetch dynamically imported module: ' + url); return module; }, async () => { retryCalls++; return module; }, () => origin);
    assert.equal(await loader.prefetch(), false); assert.equal(await loader.prefetch(), true); assert.equal(retryCalls, 0); assert.equal(calls, 2);
  }
});
