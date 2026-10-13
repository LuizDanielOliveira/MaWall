import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, input, loadComponent, mount } from "./test-support/component-harness.mjs";

const { createVoiceDraftSession } = loadComponent("components/brain/voice-draft.ts");
function engine() {
  return { starts: 0, stops: 0, aborts: 0,
    start() { this.starts++; }, stop() { this.stops++; }, abort() { this.aborts++; },
    result(text) { this.onresult?.({ results: [{ 0: { transcript: text }, isFinal: true }] }); } };
}
function controller() {
  const recognition = engine(), phases = [], texts = [], timers = new Map();
  let id = 0;
  const session = createVoiceDraftSession({ create: () => recognition, onPhase: value => phases.push(value), onText: value => texts.push(value),
    schedule: (fn, ms) => { timers.set(++id, { fn, ms }); return id; }, clear: id => timers.delete(id) });
  return { recognition, phases, texts, timers, session };
}
test("recognition starts only on request, stops for final result and never auto-restarts", () => {
  const h = controller();
  assert.equal(h.recognition.starts, 0);
  h.session.start("pt-BR"); h.session.start("en-US");
  assert.equal(h.recognition.starts, 1); assert.equal(h.recognition.lang, "pt-BR");
  assert.equal(h.recognition.continuous, false);
  h.recognition.onstart(); h.recognition.result("dois pratos");
  h.session.stop(); h.session.stop(); assert.equal(h.recognition.stops, 1);
  assert.equal(h.phases.at(-1), "stopping");
  h.recognition.result("dois pratos de arroz"); h.recognition.onend();
  assert.equal(h.phases.at(-1), "ready"); assert.equal(h.texts.at(-1), "dois pratos de arroz");
  assert.equal(h.recognition.starts, 1); assert.equal(h.timers.size, 0);
});
test("discard aborts, clears text and rejects late callbacks", () => {
  const h = controller(); h.session.start("pt-BR");
  const late = h.recognition.onresult, end = h.recognition.onend;
  h.recognition.result("cancelar conta"); h.session.cancel();
  late({ results: [{ 0: { transcript: "texto atrasado" }, isFinal: true }] }); end();
  assert.equal(h.recognition.aborts, 1); assert.equal(h.texts.at(-1), "");
  assert.equal(h.phases.at(-1), "cancelled"); assert.equal(h.timers.size, 0);
});
test("permission denial and timeout clear capture without retries", () => {
  const h = controller(); h.session.start("pt-BR");
  h.recognition.onerror({ error: "not-allowed" });
  assert.equal(h.phases.at(-1), "permission"); assert.equal(h.timers.size, 0);
  h.session.start("pt-BR");
  const timer = [...h.timers.values()][0]; assert.equal(timer.ms, 45000); timer.fn();
  assert.equal(h.phases.at(-1), "timeout"); assert.equal(h.recognition.aborts, 2);
  assert.equal(h.recognition.starts, 2); assert.equal(h.texts.at(-1), "");
});
test("teardown aborts and prevents later reuse of a disposed session", () => {
  const h = controller(); h.session.start("pt-BR"); h.session.dispose(); h.session.start("pt-BR");
  assert.equal(h.recognition.aborts, 1); assert.equal(h.recognition.starts, 1); assert.equal(h.timers.size, 0);
});
test("a recognition service that never ends after stop is aborted after a bounded deadline", () => {
  const h = controller(); h.session.start("pt-BR"); h.session.stop();
  const timer = [...h.timers.values()][0]; assert.equal(timer.ms, 2000); timer.fn();
  assert.equal(h.recognition.aborts, 1); assert.equal(h.phases.at(-1), "timeout");
  assert.equal(h.timers.size, 0);
});

async function ui(t, { supported = true, activity = false } = {}) {
  const previousRecognition = window.SpeechRecognition;
  const previousSecure = Object.getOwnPropertyDescriptor(window, "isSecureContext");
  const engines = [];
  Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
  window.SpeechRecognition = supported ? class { constructor() { const instance = engine(); engines.push(instance); return instance; } } : undefined;
  const { VoiceDraftInput } = loadComponent("components/brain/VoiceDraftInput.tsx", {
    "react-i18next": { useTranslation: () => ({ t: key => key, i18n: { resolvedLanguage: "pt-BR" } }) },
  });
  const inserted = [];
  function ActivityWrapper({ hidden, onInsert }) {
    return React.createElement(React.Activity, { mode: hidden ? "hidden" : "visible" }, React.createElement(VoiceDraftInput, { onInsert }));
  }
  const props = { onInsert: text => inserted.push(text) };
  const app = await mount(activity ? ActivityWrapper : VoiceDraftInput, props);
  t.after(async () => { await app.unmount(); window.SpeechRecognition = previousRecognition;
    if (previousSecure) Object.defineProperty(window, "isSecureContext", previousSecure); else delete window.isSecureContext; });
  const button = key => [...app.element.querySelectorAll("button")].find(node => node.textContent.trim() === `brain.voice.${key}`);
  return { ...app, engines, inserted, button, props, component: VoiceDraftInput };
}
test("voice UI requires explicit consent and review before inserting text; it never submits", async t => {
  const h = await ui(t);
  await click(h.button("title")); assert.equal(h.engines.length, 0);
  assert.equal(h.button("start").disabled, true);
  await click(h.element.querySelector('input[type="checkbox"]'));
  await click(h.button("start")); assert.equal(h.engines.length, 1);
  const engine = h.engines[0];
  await act(async () => { engine.onstart(); engine.result("dois pratos"); });
  assert.deepEqual(h.inserted, []); assert.equal(h.button("insert").disabled, true);
  await click(h.button("stop")); assert.equal(engine.stops, 1);
  await act(async () => engine.onend());
  await input(h.element.querySelector("textarea"), "três pratos");
  await click(h.button("insert"));
  assert.deepEqual(h.inserted, ["três pratos"]);
  assert.equal(h.element.querySelector("section"), null);
  assert.ok([...h.element.querySelectorAll("button")].every(button => button.type === "button"));
});
test("unsupported browser retains a clear text fallback without capture", async t => {
  const h = await ui(t, { supported: false }); await click(h.button("title"));
  assert.equal(h.element.querySelector('[role="status"]').textContent, "brain.voice.unsupported");
  assert.equal(h.button("start"), undefined); assert.equal(h.engines.length, 0);
});
test("Escape discards microphone session and restores launcher focus", async t => {
  const h = await ui(t); await click(h.button("title"));
  await click(h.element.querySelector('input[type="checkbox"]')); await click(h.button("start"));
  const engine = h.engines[0];
  const event = new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  await act(async () => h.element.querySelector("section").dispatchEvent(event));
  assert.equal(engine.aborts, 1); assert.deepEqual(h.inserted, []);
  assert.equal(document.activeElement, h.button("title")); assert.equal(event.defaultPrevented, true);
});
test("hidden document aborts capture and clears consent and preview", async t => {
  const h = await ui(t); await click(h.button("title"));
  await click(h.element.querySelector('input[type="checkbox"]')); await click(h.button("start"));
  const previous = Object.getOwnPropertyDescriptor(document, "hidden");
  t.after(() => { if (previous) Object.defineProperty(document, "hidden", previous); else delete document.hidden; });
  Object.defineProperty(document, "hidden", { configurable: true, value: true });
  await act(async () => document.dispatchEvent(new window.Event("visibilitychange")));
  assert.equal(h.engines[0].aborts, 1); assert.deepEqual(h.inserted, []);
  assert.equal(h.element.querySelector('input[type="checkbox"]').checked, false);
  assert.equal(h.element.querySelector("textarea").value, "");
});
test("retained route hide disposes capture and reveal requires a fresh consent and start", async t => {
  const h = await ui(t, { activity: true }); await click(h.button("title"));
  await click(h.element.querySelector('input[type="checkbox"]')); await click(h.button("start"));
  await h.render({ ...h.props, hidden: true }); assert.equal(h.engines[0].aborts, 1);
  await h.render({ ...h.props, hidden: false });
  assert.equal(h.engines.length, 1); assert.equal(h.button("start").disabled, true);
  await click(h.element.querySelector('input[type="checkbox"]')); await click(h.button("start"));
  assert.equal(h.engines.length, 2); assert.equal(h.engines[1].starts, 1);
});
