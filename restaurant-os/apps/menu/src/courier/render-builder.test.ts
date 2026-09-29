import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { parseRunView } from "./api.ts";
import fixture from "./fixtures/run.json" with { type: "json" };
import { buildApp, renderApp, renderAppFragment } from "./render.ts";
import { initialState, reduce, type AppState } from "./state.ts";

const { JSDOM } = createRequire(
  new URL("../../../web/package.json", import.meta.url),
)("jsdom");
const env = { nowPerf: 1000, timeZone: "America/Sao_Paulo" };
const ready = () =>
  reduce(initialState(), {
    type: "snapshot",
    view: parseRunView(structuredClone(fixture)),
    receivedAt: 1000,
    generation: 0,
    startedEpoch: 0,
  });

test("V4 renderer: lazy fragments preserve the string and compatibility exports in every shell", () => {
  const dom = new JSDOM("<!doctype html>");
  try {
    const states: AppState[] = [
      initialState(),
      { ...initialState(), phase: "failed" },
      { ...initialState(), phase: "gone" },
      ...(["agora", "hoje", "posicao"] as const).map((tab) => ({
        ...ready(),
        tab,
      })),
    ];
    for (const state of states) {
      const output = buildApp(state, env);
      assert.equal(output.html, renderApp(state, env));
      const expected = dom.window.document.createElement("template");
      expected.innerHTML = output.html;
      assert.ok(
        output.fragment(dom.window.document).isEqualNode(expected.content),
      );
      assert.ok(
        renderAppFragment(state, env, dom.window.document).isEqualNode(
          expected.content,
        ),
      );
    }
  } finally {
    dom.window.close();
  }
});

test("V4 renderer: a build reads state once and fragments reuse that exact snapshot", () => {
  const dom = new JSDOM("<!doctype html>");
  try {
    const state = ready();
    let reads = 0;
    const observed = new Proxy(state, {
      get(target, key, receiver) {
        reads++;
        return Reflect.get(target, key, receiver);
      },
    });
    const expected = renderApp(observed, env);
    const oneRenderReads = reads;
    reads = 0;
    const output = buildApp(observed, env);
    assert.equal(output.html, expected);
    assert.equal(
      reads,
      oneRenderReads,
      "only one traversal constructs the markup",
    );
    state.phase = "gone";
    const first = output.fragment(dom.window.document);
    const second = output.fragment(dom.window.document);
    assert.equal(reads, oneRenderReads, "DOM creation must not render again");
    assert.equal(first.firstElementChild?.getAttribute("data-phase"), "ready");
    assert.ok(first.isEqualNode(second));
    assert.notEqual(first.firstElementChild, second.firstElementChild);
    assert.ok(Object.isFrozen(output));
  } finally {
    dom.window.close();
  }
});

test("V4 renderer: fragment content keeps hostile server text escaped", () => {
  const dom = new JSDOM("<!doctype html>");
  try {
    const state = ready();
    const text = '<img src=x onerror="alert(1)"><script>alert(2)</script>&';
    state.view = {
      ...state.view!,
      run: {
        ...state.view!.run,
        stops: state.view!.run.stops.map((stop) => ({
          ...stop,
          customerName: text,
          address: text,
        })),
      },
    };
    const output = buildApp(state, env);
    const fragment = output.fragment(dom.window.document);
    assert.ok(output.html.includes("&lt;script&gt;"));
    assert.equal(fragment.querySelector("script, [onerror]"), null);
    assert.ok(fragment.textContent?.includes(text));
  } finally {
    dom.window.close();
  }
});
