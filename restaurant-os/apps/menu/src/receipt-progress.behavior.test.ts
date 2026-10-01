import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { act, loadComponent, mount } from "../../web/src/lib/test-support/component-harness.mjs";
import { pathFor } from "./state/steps.ts";
import type { OrderViewModel } from "./state/order-view.ts";

// Exercise the real receipt DOM before the first tracking response arrives.
// No production API or payment is contacted by these fixtures.
let trackReply: Record<string, unknown> | null = null;
const { DoneScreen } = loadComponent(
  fileURLToPath(new URL("./screens/DoneScreen.tsx", import.meta.url)),
  { "../api": { api: { track: () => trackReply ? Promise.resolve(trackReply) : new Promise(() => {}) },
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

test("the presentation receives only the placement payment label and loses it with placement memory", async () => {
  const projections: OrderViewModel[] = [];
  const renderView = (view: OrderViewModel) => { projections.push(view); return null; };
  const screen = await mount(DoneScreen, { ...base, fulfillment: "DELIVERY", paymentLabel: "Vale-refeição", renderView });
  try {
    assert.equal(projections.at(-1)?.paymentLabel, "Vale-refeição");
    assert.equal(projections.at(-1)?.totalCents, 3200);
    assert.equal(projections.at(-1)?.paymentStatus, null);
    await screen.render({ ...base, fulfillment: null, paymentLabel: null, renderView });
    assert.equal(projections.at(-1)?.paymentLabel, null, "a reopened link cannot infer the payment intent");
    assert.equal(projections.at(-1)?.totalCents, 3200);
  } finally { await screen.unmount(); }
});

test("the bank challenge opens its root document from the final tracking URL with a fresh one-use registry", async () => {
  const previousUrl = window.location.href;
  const previousOpen = window.open;
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const opened: Array<{ url: string; target: string | undefined }> = [];
  const issuer = "https://acs.issuer.example/challenge";
  const creq = "fixture+creq/value==";
  const trackingPath = pathFor(base.slug, { step: "done", token: base.token });
  window.history.replaceState(null, "", trackingPath);
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: window.localStorage });
  window.open = (url, target) => { opened.push({ url: String(url), target }); return null; };
  const before = Date.now();
  trackReply = { journeyStep: "PENDING_REVIEW", fulfillment: "PICKUP", totalCents: 3200, promisedWindow: null, placedAt: new Date().toISOString(), serverNow: new Date().toISOString(), rejectReason: null, paymentStatus: "PENDING", awaitingPayment: true };
  const screen = await mount(DoneScreen, { ...base, cardChallenge: { url: issuer, creq } });
  const keys: string[] = [];
  try {
    const button = screen.element.querySelector<HTMLButtonElement>(".shop-bank-confirmation .shop-action");
    assert.ok(button);
    assert.equal(opened.length, 0, "opening the receipt must not open the bank automatically");
    for (let gesture = 0; gesture < 2; gesture++) {
      await act(async () => button.click());
      assert.equal(opened.length, gesture + 1);
      const target = new URL(opened[gesture].url, window.location.href);
      assert.equal(window.location.pathname, trackingPath);
      assert.equal(target.pathname, "/3ds.html", "a relative link resolves under the tracking route and the production server returns 404");
      assert.equal(target.origin, window.location.origin);
      assert.equal(target.search, "");
      assert.match(target.hash, /^#k=[0-9a-f]{32}$/);
      assert.equal(opened[gesture].target, "_blank");
      assert.ok(!opened[gesture].url.includes(issuer));
      assert.ok(!opened[gesture].url.includes(creq));
      const key = `mawall.3ds.${target.hash.slice(3)}`;
      keys.push(key);
      const record = JSON.parse(localStorage.getItem(key)!);
      assert.equal(record.u, issuer);
      assert.equal(record.c, creq);
      assert.ok(record.exp >= before + 600_000);
      assert.ok(record.exp <= Date.now() + 600_000);
      // The challenge document consumes this key before posting. A second
      // explicit gesture must create a new key, not revive that old record.
      localStorage.removeItem(key);
      assert.equal(localStorage.getItem(key), null);
    }
    assert.notEqual(keys[0], keys[1]);
  } finally {
    await screen.unmount();
    trackReply = null;
    for (const key of keys) localStorage.removeItem(key);
    window.open = previousOpen;
    window.history.replaceState(null, "", previousUrl);
    if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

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
