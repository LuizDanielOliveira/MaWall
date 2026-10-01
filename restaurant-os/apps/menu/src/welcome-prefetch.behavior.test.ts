import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { React, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

test('a prepared welcome popup mounts its real content without showing a loading overlay', async () => {
  const module = loadComponent(fileURLToPath(new URL('./state/lazy-screens.ts', import.meta.url)), {
    '../components/WelcomeCouponPopup': { WelcomeCouponPopup: () => React.createElement('section', { 'data-ready-coupon': true }, 'Cupom pronto') },
  });
  assert.equal(await module.prefetchWelcomeCoupon(), true);
  const fallback = () => { throw Error('A ready welcome popup must not suspend'); };
  const screen = await mount(module.WelcomeCouponPopup, { dismiss() {} }, (child: any) => React.createElement(React.Suspense, { fallback: React.createElement(fallback) }, child));
  try { assert.equal(screen.element.querySelector('[data-ready-coupon]')!.textContent, 'Cupom pronto'); }
  finally { await screen.unmount(); }
});
