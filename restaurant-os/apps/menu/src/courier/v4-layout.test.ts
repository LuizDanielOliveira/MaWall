import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { parseRunView, type CourierRunView } from "./api.ts";
import fixture from "./fixtures/run.json" with { type: "json" };
import { renderApp } from "./render.ts";
import { initialState, reduce, type AppState } from "./state.ts";

/*
 * A COMPOSICAO DA TELA — nasceu na V4 (29/09/2026) e foi refeita pelo Portal
 * v2 (Claude Design, 30/09/2026). O nome do arquivo fica: os criterios da V4
 * (`docs/reviews/entregas-v4-2026-09-29/criterios.json`) o citam. As
 * garantias tambem ficam; muda o caminho ate elas:
 *   - o destino e o titulo da tarefa; cliente e codigo sao apoio;
 *   - navegar nunca leva credencial nem origem fixa;
 *   - a porta e UMA tarefa, agora em passos (codigo, pagamento, entrega), e o
 *     botao preso embaixo diz o proximo;
 *   - Ajustes e Corridas sao separados, e o link vencido nao mostra nada;
 *   - o saldo da porta e o do servidor, nunca o total combinado.
 */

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

test("hierarquia: o destino e o titulo, o cliente e apoio; as proximas sao linhas que abrem o detalhe", () => {
  const page = doc();
  const current = page.querySelector('article[data-stop="del-1042"]')!;
  assert.equal(current.getAttribute("data-state"), "active");
  // O desenho poe a rua com o numero no titulo e o complemento embaixo.
  assert.equal(
    text(current.querySelector(".crun-stop__addr")),
    "Rua Harmonia, 312",
  );
  assert.equal(
    text(current.querySelector(".crun-stop__hood")),
    "apto 42 · Vila Madalena",
  );
  assert.equal(
    text(current.querySelector(".crun-stop__who")),
    "Rafael Guimarães",
  );
  assert.match(
    text(current.querySelector(".crun-stop__seq")),
    /Parada 2 · #D-1042/,
  );
  assert.equal(text(page.querySelector("h1")), "Cantina da Vila · Pinheiros");
  // A seguinte e uma linha so, que abre o detalhe com o destino inteiro.
  const next = page.querySelector('[data-stop="del-1045"]')!;
  assert.equal(next.tagName, "BUTTON");
  assert.equal(next.getAttribute("data-action"), "open-stop");
  assert.equal(next.getAttribute("data-state"), "next");
  const detail = doc(
    ready(base(), { screen: { type: "stop", id: "del-1045" } }),
  );
  assert.equal(
    text(detail.querySelector(".crun-detail__addr")),
    "Rua dos Pinheiros, 1478",
  );
  assert.deepEqual([...page.querySelectorAll(".crun-tabs a")].map(text), [
    "Agora",
    "Corridas",
    "Ajustes",
  ]);
  assert.deepEqual(
    [...page.querySelectorAll(".crun-tabs a")].map((link) =>
      link.getAttribute("href"),
    ),
    ["#agora", "#corridas", "#ajustes"],
  );
});

test("navegar: sem app escolhido abre a folha; com app, um link so — sem credencial, referer ou origem fixa", () => {
  const first = doc().querySelector(
    'article[data-stop="del-1042"] .crun-acts',
  )!;
  const ask = first.querySelector('[data-action="nav-sheet"]')!;
  assert.equal(ask.tagName, "BUTTON");
  assert.equal(first.querySelector('a[data-action="navigate"]'), null);
  const sheet = doc(ready(base(), { sheet: { type: "nav", id: "del-1042" } }));
  assert.deepEqual(
    [...sheet.querySelectorAll('.crun-sheet a[data-action="navigate"]')].map(
      (link) => link.getAttribute("data-provider"),
    ),
    ["google", "waze"],
  );
  const preferred = doc(ready(base(), { navigationApp: "waze" })).querySelector(
    'article[data-stop="del-1042"] .crun-acts',
  )!;
  const links = preferred.querySelectorAll('a[data-action="navigate"]');
  assert.equal(links.length, 1);
  assert.equal(links[0]!.getAttribute("data-provider"), "waze");
  for (const anchor of [
    ...links,
    ...sheet.querySelectorAll('.crun-sheet a[data-action="navigate"]'),
  ]) {
    assert.equal(anchor.getAttribute("rel"), "noopener noreferrer");
    assert.equal(anchor.getAttribute("referrerpolicy"), "no-referrer");
    const href = new URL(anchor.getAttribute("href")!);
    assert.equal(href.searchParams.get("origin"), null);
    assert.doesNotMatch(href.href, /pedir\/e\//);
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
  ).querySelector('article[data-stop="del-1042"] a[data-action="navigate"]')!;
  assert.equal(
    new URL(updated.getAttribute("href")!).searchParams.get("q"),
    "Rua Corrigida, 999",
  );
});

test("a porta e uma tarefa em passos: codigo, depois pagamento, depois entrega — um botao preso por passo", () => {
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
              arrivedAt: view.serverNow,
              canArrive: false,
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
  // Na rota, o cartao nao tem campo nem "Entreguei": o botao preso abre a porta.
  const route = doc(ready(withCode));
  const card = route.querySelector('article[data-stop="del-1042"]')!;
  assert.equal(card.querySelector('input[data-action="code"]'), null);
  assert.equal(card.querySelector('[data-action="deliver"]'), null);
  assert.equal(
    route.querySelector(".crun-dock .crun-cta")?.getAttribute("data-action"),
    "door",
  );
  // Passo 1: o codigo, com o "Conferir" cinza ate os seis digitos.
  const door = ready(withCode, { screen: { type: "door", id: "del-1042" } });
  const step1 = doc(door);
  const form = step1.querySelector("form[data-code]")!;
  assert.equal(form.hasAttribute("data-complete"), false);
  assert.equal(form.querySelectorAll('input[data-action="code"]').length, 1);
  assert.equal(step1.querySelector('[data-action="deliver"]'), null);
  assert.equal(step1.querySelector('[data-action="pay"]'), null);
  const go = step1.querySelector('.crun-cta[data-action="code-go"]')!;
  assert.equal(go.getAttribute("aria-disabled"), "true");
  assert.deepEqual(
    [...step1.querySelectorAll(".crun-door__steps span")].map(text),
    ["Código", "Pagamento", "Entrega"],
  );
  // Passo 2: o servidor aceitou o codigo; o cartao pede credito ou debito.
  const accepted: CourierRunView = {
    ...withCode,
    run: {
      ...withCode.run,
      stops: withCode.run.stops.map((stop) =>
        stop.deliveryId === "del-1042"
          ? { ...stop, requiresCode: false }
          : stop,
      ),
    },
  };
  const paying = ready(accepted, {
    screen: { type: "door", id: "del-1042" },
    codeOk: { stopId: "del-1042" },
  });
  const step2 = doc(paying);
  assert.equal(step2.querySelector('input[data-action="code"]'), null);
  assert.equal(
    step2.querySelectorAll('[data-action="pay"][data-method^="method:"]')
      .length,
    2,
  );
  const pay = step2.querySelector('.crun-cta[data-action="pay-ok"]')!;
  assert.equal(pay.getAttribute("aria-disabled"), "true");
  assert.match(
    text(step2.querySelector(".crun-dock__hint")),
    /crédito ou débito/,
  );
  const chosen = doc({
    ...paying,
    declarationDraft: {
      stopId: "del-1042",
      method: "DEBIT_MACHINE",
      tendered: null,
    },
  });
  assert.match(
    text(chosen.querySelector(".crun-commit")),
    /Ao concluir, você informa: recebeu R\$ 70,00 em débito/,
  );
  assert.equal(
    chosen
      .querySelector('.crun-cta[data-action="pay-ok"]')
      ?.hasAttribute("aria-disabled"),
    false,
  );
  // Passo 3: com o pagamento confirmado, so o "Entreguei" — e ele e o unico
  // botao que envia a entrega.
  const step3 = doc({
    ...paying,
    declarationDraft: {
      stopId: "del-1042",
      method: "DEBIT_MACHINE",
      tendered: null,
    },
    doorPaid: { stopId: "del-1042" },
  });
  assert.equal(step3.querySelectorAll('[data-action="deliver"]').length, 1);
  assert.equal(
    text(step3.querySelector('[data-action="deliver"]')),
    "Entreguei",
  );
  assert.match(
    text(step3.querySelector(".crun-door__done")),
    /Cartão aprovado · R\$ 70,00 · débito/,
  );
  // Chegar continua um ato separado, fora da porta.
  const pending = doc(ready(base()));
  assert.equal(
    pending.querySelector('.crun-cta[data-action="arrive"]')?.closest("form"),
    null,
    "arrival is an independent act",
  );
});

test("Ajustes e Corridas separados; o link vencido nao mostra destino nem preferencia", () => {
  const settings = doc(
    ready(base(), { tab: "posicao", navigationApp: "google" }),
  );
  assert.equal(text(settings.querySelector("h2.crun-title")), "Ajustes");
  assert.equal(
    settings
      .querySelector('[data-provider="google"]')
      ?.getAttribute("aria-checked"),
    "true",
  );
  assert.ok(settings.querySelector('[data-action="toggle-position"]'));
  assert.equal(settings.querySelector(".crun-stop"), null);
  const history = doc(ready(base(), { tab: "hoje" }));
  assert.equal(text(history.querySelector("h2.crun-title")), "Corridas");
  assert.equal(history.querySelector('[data-action="toggle-position"]'), null);
  const gone = doc({ ...ready(), phase: "gone", view: null });
  assert.equal(gone.querySelector(".crun-stop"), null);
  assert.equal(gone.querySelector(".crun-tabs"), null);
  assert.equal(
    gone.querySelector('[data-action="navigation-preference"]'),
    null,
  );
});

test("o saldo da porta e o do servidor, nao o total combinado", () => {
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
  const line = doc(ready(changed)).querySelector(
    'article[data-stop="del-1042"] .crun-payline',
  )!;
  assert.equal(text(line), "Dinheiro · R$ 60,00");
  assert.doesNotMatch(text(line), /R\$ 70,00/);
  const block = doc(
    ready(changed, { screen: { type: "stop", id: "del-1042" } }),
  ).querySelector(".crun-payblock")!;
  assert.match(text(block), /Cobrar\s*R\$ 60,00/);
  assert.doesNotMatch(text(block), /R\$ 70,00/);
});
