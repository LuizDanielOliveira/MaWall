import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { loadComponent, mount } from "../../web/src/lib/test-support/component-harness.mjs";

// Exercise the real receipt DOM before the first tracking response arrives.
// No production API or payment is contacted by these fixtures.
const { DoneScreen } = loadComponent(
  fileURLToPath(new URL("./screens/DoneScreen.tsx", import.meta.url)),
  { "../api": { api: { track: () => new Promise(() => {}) },
    ShopError: class ShopError extends Error {}, newClientRequestId: () => "test-receipt" } },
);
const noop = () => {};
window.matchMedia = (media: string) => ({
  media, matches: true, onchange: null, addEventListener: noop,
  removeEventListener: noop, addListener: noop, removeListener: noop,
  dispatchEvent: () => true,
});
window.scrollTo = noop;

const base = {
  slug: "receipt-test", token: "receipt-proof-token", initialStep: "PENDING_REVIEW",
  initialTotalCents: 3200, fulfillment: "PICKUP", paymentLabel: "Cartão na retirada",
  store: { name: "Loja de teste", currency: "BRL", locale: "pt-BR",
    timezone: "America/Sao_Paulo", prepMinutes: { min: 20, max: 40 }, contactPhone: null,
    addressLabel: null, directions: null, pickupOnly: false },
  charge: null, cardChallenge: null, scheduledFor: null, awaitingOnlinePayment: false,
  newOrderBlocked: false, onTrackingConfirmed: noop, onOrderSettled: noop,
  onNewOrder: noop, onViewMenu: noop,
};

for (const fulfillment of ["PICKUP", "DELIVERY", null]) {
  test(`receipt pending approval distinguishes receipt from acceptance (${fulfillment})`, async () => {
    const screen = await mount(DoneScreen, { ...base, fulfillment });
    try {
      const current = screen.element.querySelector('.shop-track [aria-current="step"]');
      assert.match(current?.textContent ?? "", /Aguardando confirmação/);
      assert.match(current?.textContent ?? "", /recebeu e ainda vai avaliar/);
      assert.doesNotMatch(screen.element.querySelector('.shop-track')?.textContent ?? "", /Confirmado pela loja|recebeu e confirmou/);
      assert.match(screen.element.querySelector('.shop-done2__title')?.textContent ?? "", /Aguardando a confirmação/);
    } finally { await screen.unmount(); }
  });
}

test("pending online payment keeps approval in the future", async () => {
  const screen = await mount(DoneScreen, { ...base, awaitingOnlinePayment: true, onlineMethod: "PIX" });
  try {
    const current = screen.element.querySelector('.shop-track [aria-current="step"]');
    assert.match(current?.textContent ?? "", /Pagamento/i);
    assert.doesNotMatch(current?.textContent ?? "", /Confirmado pela loja|Aguardando confirmação/);
    assert.doesNotMatch(screen.element.querySelector('.shop-track')?.textContent ?? "", /recebeu e confirmou/);
    assert.match(screen.element.querySelector('.shop-track')?.textContent ?? "", /Confirmação da loja/);
  } finally { await screen.unmount(); }
});

test("scheduling does not imply restaurant acceptance", async () => {
  const screen = await mount(DoneScreen, { ...base, scheduledFor: "2026-09-20T16:00:00-03:00" });
  try {
    assert.match(screen.element.textContent ?? "", /16:00/);
    assert.match(screen.element.querySelector('.shop-track [aria-current="step"]')?.textContent ?? "", /Aguardando confirmação/);
    assert.doesNotMatch(screen.element.querySelector('.shop-track')?.textContent ?? "", /Confirmado pela loja|recebeu e confirmou/);
  } finally { await screen.unmount(); }
});

test("server acceptance is the first state that claims confirmed approval", async () => {
  const screen = await mount(DoneScreen, { ...base, initialStep: "ACEITO" });
  try {
    const completed = [...screen.element.querySelectorAll('.shop-track .is-done')];
    assert.ok(completed.some(node => node.textContent?.includes("Confirmado pela loja")));
    assert.ok(completed.some(node => node.textContent?.includes("recebeu e confirmou")));
    assert.doesNotMatch(screen.element.querySelector('.shop-track')?.textContent ?? "", /Aguardando confirmação/);
  } finally { await screen.unmount(); }
});

for (const initialStep of ["RECUSADO", "EXPIRADO", "CANCELADO"]) {
  test(`a terminal refusal never shows progress toward approval (${initialStep})`, async () => {
    const screen = await mount(DoneScreen, { ...base, initialStep, awaitingOnlinePayment: true,
      scheduledFor: "2026-09-20T16:00:00-03:00" });
    try {
      assert.equal(screen.element.querySelector('.shop-track'), null);
      assert.doesNotMatch(screen.element.textContent ?? "", /Confirmado pela loja|recebeu e confirmou/);
    } finally { await screen.unmount(); }
  });
}
