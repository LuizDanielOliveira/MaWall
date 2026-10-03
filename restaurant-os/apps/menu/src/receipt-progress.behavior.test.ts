import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { React, act, loadComponent, mount } from "../../web/src/lib/test-support/component-harness.mjs";
import { pathFor } from "./state/steps.ts";
import type { OrderViewModel } from "./state/order-view.ts";

// Exercise the real receipt DOM before the first tracking response arrives.
// No production API or payment is contacted by these fixtures.
let trackReply: Record<string, unknown> | null = null;
const { DoneScreen } = loadComponent(
  fileURLToPath(new URL("./screens/DoneScreen.tsx", import.meta.url)),
  // A tela le o acompanhamento por `trackOrder` (onda R4: `paymentView=v2`).
  { "../api": { api: { trackOrder: () => trackReply ? Promise.resolve(trackReply) : new Promise(() => {}) },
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
  // O desafio do banco e conteudo PRONTO que o acompanhamento so posiciona.
  const screen = await mount(DoneScreen, { ...base, cardChallenge: { url: issuer, creq }, renderView: (view: OrderViewModel) => view.challengeContent });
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

/*
 * O RECIBO NO ACOMPANHAMENTO QUE O CLIENTE VE (correcao da R1+R2, C1).
 *
 * Estes casos provavam a escada do render ANTIGO do DoneScreen, que nenhum
 * caminho de producao montava (o App sempre passa `renderView`). Agora provam
 * a MESMA regra no render de verdade — o `TrackingScreen` alimentado pelo
 * motor do DoneScreen: receber o pedido nunca e afirmar que a loja o aprovou,
 * o pagamento retido fica no futuro, agendar nao e aprovar, e a recusa nao
 * mostra progresso nenhum.
 */
let shell: Record<string, unknown> = {};
const { TrackingScreen } = loadComponent(
  fileURLToPath(new URL("./screens/TrackingScreen.tsx", import.meta.url)),
  {
    "../state/shop-shell": { useShopShell: () => shell },
    "../api-review": { reviewApi: { receivedEligibility: async () => ({ canReview: false, review: null }) } },
  },
);
const real = (view: OrderViewModel) => React.createElement(TrackingScreen, { view });
const receiptStore = { ...base.store, slug: base.slug, capabilities: {}, tracking: { showsItems: false, showsMap: false, showsCourier: false } };
async function receipt(props: Record<string, unknown>) {
  shell = { account: null, notify: noop, notificationsEnabled: true, setNotificationsEnabled: noop, goTo: noop };
  return mount(DoneScreen, { ...base, store: receiptStore, ...props, renderView: real });
}
const timelineText = (root: HTMLElement) => root.querySelector(".shop-order__timeline")?.textContent ?? "";
const currentRung = (root: HTMLElement) => root.querySelector('.shop-order__timeline [aria-current="step"]')?.textContent ?? "";

for (const fulfillment of ["PICKUP", "DELIVERY", null]) {
  test(`receipt pending approval distinguishes receipt from acceptance (${fulfillment})`, async () => {
    const screen = await receipt({ fulfillment });
    try {
      assert.match(currentRung(screen.element), /Pedido enviado/);
      assert.match(currentRung(screen.element), /aguardando a loja confirmar/);
      assert.doesNotMatch(timelineText(screen.element), /confirmado pela loja/i);
      assert.match(screen.element.textContent ?? "", /Aguardando a confirmação da loja/);
    } finally { await screen.unmount(); }
  });
}

test("pending online payment keeps approval in the future", async () => {
  const screen = await receipt({ awaitingOnlinePayment: true, onlineMethod: "PIX" });
  try {
    assert.match(currentRung(screen.element), /aguardando o pagamento/);
    assert.doesNotMatch(timelineText(screen.element), /confirmado pela loja|aguardando a loja confirmar/i);
  } finally { await screen.unmount(); }
});

test("scheduling does not imply restaurant acceptance", async () => {
  const screen = await receipt({ scheduledFor: "2026-09-20T16:00:00-03:00" });
  try {
    assert.match(screen.element.textContent ?? "", /16:00/);
    assert.match(currentRung(screen.element), /aguardando a loja confirmar/);
    assert.doesNotMatch(timelineText(screen.element), /confirmado pela loja/i);
  } finally { await screen.unmount(); }
});

test("server acceptance is the first state that claims confirmed approval", async () => {
  trackReply = { journeyStep: "ACEITO", fulfillment: "PICKUP", totalCents: 3200, promisedWindow: null,
    placedAt: "2026-10-02T15:00:00.000Z", acceptedAt: "2026-10-02T15:02:00.000Z", serverNow: "2026-10-02T15:03:00.000Z",
    rejectReason: null, paymentStatus: null, awaitingPayment: false };
  const screen = await receipt({ initialStep: "ACEITO" });
  try {
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const sent = screen.element.querySelector(".shop-order__timeline li.is-done");
    assert.match(sent?.textContent ?? "", /Pedido enviado/);
    assert.match(timelineText(screen.element), /confirmado pela loja/);
    assert.doesNotMatch(timelineText(screen.element), /aguardando a loja confirmar/);
  } finally { await screen.unmount(); trackReply = null; }
});

for (const initialStep of ["RECUSADO", "EXPIRADO", "CANCELADO"]) {
  test(`a terminal refusal never shows progress toward approval (${initialStep})`, async () => {
    const screen = await receipt({ initialStep, awaitingOnlinePayment: true, scheduledFor: "2026-09-20T16:00:00-03:00" });
    try {
      assert.equal(screen.element.querySelector(".shop-order__timeline"), null);
      assert.doesNotMatch(screen.element.textContent ?? "", /confirmado pela loja|recebeu e confirmou/i);
    } finally { await screen.unmount(); }
  });
}

test("a refused card (CARD_REFUSED, R4) titles the ending by the card and drops the payment card that said the deadline ended", async () => {
  const refusedReply = (journeyStep: string) => ({ journeyStep, fulfillment: "PICKUP", totalCents: 3200, promisedWindow: null,
    placedAt: new Date().toISOString(), serverNow: new Date().toISOString(),
    rejectReason: journeyStep === "RECUSADO" ? "Pagamento com cartão recusado. Nada foi cobrado." : null, paymentStatus: "CARD_REFUSED" });
  const projectionFor = async (props: Record<string, unknown>, journeyStep = "RECUSADO") => {
    trackReply = refusedReply(journeyStep);
    const projections: OrderViewModel[] = [];
    const screen = await mount(DoneScreen, { ...base, onlineMethod: "CARD", ...props,
      renderView: (view: OrderViewModel) => { projections.push(view); return null; } });
    try {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
      return projections.at(-1)!;
    } finally { await screen.unmount(); trackReply = null; }
  };
  let retries = 0;
  const withPix = await projectionFor({ pixOnline: true, onReorder: () => { retries++; } });
  assert.equal(withPix.paymentStatus, "CARD_REFUSED");
  assert.equal(withPix.refused, true);
  assert.equal(withPix.title, "Cartão recusado");
  assert.equal(withPix.body, "Nada foi cobrado. Peça de novo com Pix ou outro cartão.");
  assert.equal(withPix.paymentContent, null, "no third 'nothing was charged' and no 'the deadline ended'");
  // Pedido morto (revisao de UX da R4, m4): nada de compartilhar, copiar,
  // guardar o link nem cancelar.
  assert.equal(withPix.shareActions, null);
  assert.equal(withPix.canCancel, false);
  withPix.onReorder?.();
  assert.equal(retries, 1);
  // Filial sem Pix online (M2): a frase nao promete Pix.
  const withoutPix = await projectionFor({ onReorder: null });
  assert.equal(withoutPix.body, "Nada foi cobrado. Peça de novo com outro cartão.");
  assert.equal(withoutPix.onReorder, null);
  // A CORRIDA (m4): o ticket ainda em revisao quando a cobranca ja recusou.
  // O desfecho e o mesmo, e "Cancelar pedido" nao aparece ao lado do
  // "Pedir de novo".
  const racing = await projectionFor({ pixOnline: true, onReorder: noop }, "PENDING_REVIEW");
  assert.equal(racing.refused, true);
  assert.equal(racing.title, "Cartão recusado");
  assert.equal(racing.canCancel, false);
  assert.equal(racing.shareActions, null);
});
