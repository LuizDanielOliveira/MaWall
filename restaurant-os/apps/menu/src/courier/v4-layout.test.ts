import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { parseRunView, type CourierRunView } from "./api.ts";
import fixture from "./fixtures/run.json" with { type: "json" };
import { renderApp } from "./render.ts";
import { initialState, reduce, type AppState } from "./state.ts";

const { JSDOM } = createRequire(
  new URL("../../../web/package.json", import.meta.url),
)("jsdom");
const base = (): CourierRunView => parseRunView(structuredClone(fixture));
const ready = (view = base(), patch: Partial<AppState> = {}): AppState => ({
  ...reduce(initialState(), {
    type: "snapshot",
    view,
    generation: 0,
    startedEpoch: 0,
    receivedAt: 1000,
  }),
  ...patch,
});
const doc = (state = ready()): Document =>
  new JSDOM(renderApp(state, { nowPerf: 1000 })).window.document;
const text = (node: Element | null) =>
  (node?.textContent ?? "").replace(/\s+/g, " ").trim();

test("V4 task hierarchy: destination is the heading, customer secondary; future stops are disclosures", () => {
  const page = doc();
  const current = page.querySelector('[data-stop="del-1042"]')!;
  assert.equal(
    text(current.querySelector("h2")),
    "Rua Harmonia, 312 · apto 42",
  );
  assert.equal(
    text(current.querySelector(".crun-stop__name")),
    "Rafael Guimarães",
  );
  assert.equal(text(page.querySelector("h1")), "Cantina da Vila · Pinheiros");
  assert.equal(page.querySelector(".crun-hd__name")?.tagName, "P");
  const next = page.querySelector(
    '[data-stop="del-1045"] .crun-next-details',
  ) as HTMLDetailsElement;
  assert.equal(next.open, false);
  assert.ok(
    next.querySelector(".crun-stop__addr"),
    "the full destination remains available on demand",
  );
  assert.deepEqual([...page.querySelectorAll(".crun-nav a")].map(text), [
    "Agora",
    "Corridas",
    "Ajustes",
  ]);
  assert.deepEqual(
    [...page.querySelectorAll(".crun-nav a")].map((link) =>
      link.getAttribute("href"),
    ),
    ["#agora", "#hoje", "#posicao"],
  );
});

test("V4 navigation: first choice, one preferred CTA, accessible swap, fresh destination and no portal credential", () => {
  const first = doc().querySelector('[data-stop="del-1042"] .crun-navigate')!;
  const picker = first.querySelector(
    ".crun-navigation-choice",
  ) as HTMLDetailsElement;
  assert.equal(picker.open, false);
  assert.equal(text(picker.querySelector("summary")), "Navegar");
  assert.equal(first.querySelector("a.crun-navigation-main"), null);
  const preferred = doc(ready(base(), { navigationApp: "waze" })).querySelector(
    '[data-stop="del-1042"] .crun-navigate',
  )!;
  assert.equal(preferred.querySelectorAll("a.crun-navigation-main").length, 1);
  assert.equal(
    text(preferred.querySelector("a.crun-navigation-main")),
    "Navegar · Waze",
  );
  assert.equal(
    text(preferred.querySelector(".crun-navigation-swap summary")),
    "Trocar aplicativo",
  );
  for (const anchor of preferred.querySelectorAll("a[data-action=navigate]")) {
    assert.equal(anchor.getAttribute("rel"), "noopener noreferrer");
    assert.equal(anchor.getAttribute("referrerpolicy"), "no-referrer");
    assert.equal(
      new URL(anchor.getAttribute("href")!).searchParams.get("origin"),
      null,
    );
  }
  const changed = base();
  const corrected = {
    ...changed,
    run: {
      ...changed.run,
      stops: changed.run.stops.map((stop) =>
        stop.deliveryId === "del-1042"
          ? { ...stop, lat: null, lng: null, address: "Rua Corrigida, 999" }
          : stop,
      ),
    },
  };
  const updated = doc(
    ready(corrected, { navigationApp: "waze" }),
  ).querySelector('[data-stop="del-1042"] a.crun-navigation-main')!;
  assert.equal(
    new URL(updated.getAttribute("href")!).searchParams.get("q"),
    "Rua Corrigida, 999",
  );
});

test("V4 code and payment share one explicit conclusion form, with no separate verify or card finish buttons", () => {
  const view = base();
  const withCode: CourierRunView = {
    ...view,
    doorV2: true,
    run: {
      ...view.run,
      stops: view.run.stops.map((stop) =>
        stop.deliveryId === "del-1042"
          ? {
              ...stop,
              requiresCode: true,
              payment: {
                ...stop.payment!,
                state: "DUE",
                method: "CARD_ON_DELIVERY",
                totalCents: 7000,
                allowedMethods: ["CREDIT_MACHINE", "DEBIT_MACHINE"],
              },
            }
          : stop,
      ),
    },
  };
  const page = doc(ready(withCode));
  const card = page.querySelector('[data-stop="del-1042"]')!;
  const form = card.querySelector("form[data-complete]")!;
  assert.equal(form.querySelectorAll('input[data-action="code"]').length, 1);
  assert.equal(form.querySelectorAll('[type="submit"]').length, 1);
  assert.equal(text(form.querySelector('[type="submit"]')), "Concluir entrega");
  assert.equal(card.querySelector('[data-action="deliver"]'), null);
  assert.equal(
    form.querySelectorAll('[data-action="pay"][data-method^="method:"]').length,
    2,
  );
  assert.match(
    text(form.querySelector(".crun-payment-commit")),
    /Escolha como o cliente pagou/,
  );
  assert.equal(
    (form.querySelector('[type="submit"]') as HTMLButtonElement).disabled,
    true,
  );
  const chosen = doc(
    ready(withCode, {
      declarationDraft: {
        stopId: "del-1042",
        method: "DEBIT_MACHINE",
        tendered: null,
      },
    }),
  ).querySelector("form[data-complete]")!;
  assert.match(
    text(chosen.querySelector(".crun-payment-commit")),
    /Ao concluir, você informa: recebeu R\$ 70,00 em débito/,
  );
  assert.equal(
    (chosen.querySelector('[type="submit"]') as HTMLButtonElement).disabled,
    false,
  );
  assert.equal(
    card.querySelector('[data-action="arrive"]')?.closest("form"),
    null,
    "arrival is an independent optional act",
  );
});

test("V4 settings and history are separate, revoked access contains no destination or preference controls", () => {
  const settings = doc(
    ready(base(), { tab: "posicao", navigationApp: "google" }),
  );
  assert.equal(
    text(settings.querySelector(".crun-section-head h2")),
    "Ajustes",
  );
  assert.equal(
    settings
      .querySelector('[data-provider="google"]')
      ?.getAttribute("aria-pressed"),
    "true",
  );
  assert.ok(settings.querySelector('[data-action="toggle-position"]'));
  assert.equal(settings.querySelector(".crun-stop"), null);
  const history = doc(ready(base(), { tab: "hoje" }));
  assert.equal(
    text(history.querySelector(".crun-section-head h2")),
    "Corridas",
  );
  assert.equal(history.querySelector('[data-action="toggle-position"]'), null);
  const gone = doc({ ...ready(), phase: "gone", view: null });
  assert.equal(gone.querySelector(".crun-stop"), null);
  assert.equal(gone.querySelector(".crun-nav"), null);
  assert.equal(
    gone.querySelector('[data-action="navigation-preference"]'),
    null,
  );
});

test("V4 payment separates the current server balance from the expected method", () => {
  const view = base();
  const changed: CourierRunView = {
    ...view,
    doorV2: true,
    run: {
      ...view.run,
      stops: view.run.stops.map((stop) =>
        stop.deliveryId === "del-1042"
          ? {
              ...stop,
              payment: {
                ...stop.payment!,
                state: "DUE",
                totalCents: 7000,
                basis: {
                  state: "DUE",
                  dueCents: 6000,
                  declarationRevision: null,
                },
              },
            }
          : stop,
      ),
    },
  };
  const payment = doc(ready(changed)).querySelector(
    '[data-stop="del-1042"] .crun-stop__pay',
  )!;
  assert.match(text(payment), /Saldo atual a receber/);
  assert.match(text(payment), /Combinado: Dinheiro/);
  assert.equal(text(payment.querySelector(".crun-payment-value")), "R$ 60,00");
  assert.doesNotMatch(text(payment), /R\$ 70,00/);
});
