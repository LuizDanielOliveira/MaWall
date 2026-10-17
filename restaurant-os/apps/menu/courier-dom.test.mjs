import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import fixture from "./src/courier/fixtures/run.json" with { type: "json" };
import { parseRunView } from "./src/courier/api.ts";
import { initialState, reduce } from "./src/courier/state.ts";
import { renderAppFragment, renderGoneFragment } from "./src/courier/render.ts";

// Reuse the DOM harness already pinned by the admin workspace; no production dependency.
const { JSDOM } = createRequire(
  new URL("../web/package.json", import.meta.url),
)("jsdom");

test("courier DOM keeps hostile server fields and code drafts as text", () => {
  const { window } = new JSDOM("<!doctype html><main id='root'></main>");
  try {
    const hostile = '\"><img src=x onerror=alert(1)><script>alert(1)</script>&';
    const raw = structuredClone(fixture);
    raw.branch.name = hostile;
    raw.courier.name = hostile;
    raw.run.stops[1].customerName = hostile;
    raw.run.stops[1].address = hostile;
    raw.run.stops[1].requiresCode = true;
    const view = parseRunView(raw);
    const state = {
      ...reduce(initialState(), {
        type: "snapshot",
        view,
        receivedAt: 1000,
        generation: 0,
        startedEpoch: 0,
      }),
      codeDraft: { stopId: view.run.stops[1].deliveryId, value: hostile },
    };
    const root = window.document.getElementById("root");
    const links = () =>
      [...root.querySelectorAll("a[href]")].every((a) => {
        const href = a.getAttribute("href");
        if (/^(#|tel:)/.test(href)) return true;
        const url = new URL(href);
        return url.protocol === "https:" && ["www.google.com", "waze.com"].includes(url.hostname) && a.getAttribute("referrerpolicy") === "no-referrer" && a.rel.includes("noreferrer");
      });
    // A rota (Portal v2): cabecalho, cartao da vez e a folha "Abrir rota no…".
    root.replaceChildren(
      renderAppFragment(
        { ...state, sheet: { type: "nav", id: view.run.stops[1].deliveryId } },
        { nowPerf: 1000 },
        window.document,
      ),
    );
    assert.equal(
      root.querySelectorAll("script,img,[onerror],[onclick]").length,
      0,
    );
    assert.equal(root.querySelector(".crun-hd__name").textContent, hostile);
    assert.equal(root.querySelector(".crun-hd__store").textContent, hostile);
    assert.ok(root.querySelector(".crun-glyph--pin"));
    assert.ok(links());
    // A porta: o rascunho do codigo volta como VALOR do campo, nunca marcacao.
    root.replaceChildren(
      renderAppFragment(
        { ...state, screen: { type: "door", id: view.run.stops[1].deliveryId } },
        { nowPerf: 1000 },
        window.document,
      ),
    );
    assert.equal(
      root.querySelectorAll("script,img,[onerror],[onclick]").length,
      0,
    );
    assert.equal(root.querySelector(".crun-code__field").value, hostile);
    assert.ok(root.querySelector('[data-action="code-go"]'));
    assert.ok(links());
  } finally {
    window.close();
  }
});

test("expired link DOM rejects markup and javascript URLs from cached branch", () => {
  const { window } = new JSDOM("<!doctype html><main id='root'></main>");
  try {
    const root = window.document.getElementById("root");
    const state = initialState({
      goneBranch: {
        name: '<svg onload="alert(1)">',
        phone: "javascript:alert(1)",
      },
    });
    root.replaceChildren(renderGoneFragment(state, window.document));
    assert.ok(root.querySelector(".crun-gone"));
    assert.equal(
      root.querySelectorAll("script,[onload],a[href^='javascript:']").length,
      0,
    );
  } finally {
    window.close();
  }
});
