import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createLiveClock } from "./live-clock.js";
import { React, act, click, mount } from "./test-support/component-harness.mjs";
import { loadCompiledFixture } from "./testing/compiled-fixture.mjs";

function fakeRuntime() {
  let nowMs = 1_000;
  let hidden = false;
  let sequence = 0;
  const timers = new Map();
  const visibilityListeners = new Set();
  return {
    timers,
    visibilityListeners,
    runtime: {
      now: () => nowMs,
      setInterval(callback, delay) {
        assert.equal(delay, 1_000);
        const id = ++sequence;
        timers.set(id, callback);
        return id;
      },
      clearInterval: (id) => timers.delete(id),
      isHidden: () => hidden,
      subscribeVisibility(callback) {
        visibilityListeners.add(callback);
        return () => visibilityListeners.delete(callback);
      },
    },
    advance(milliseconds) {
      nowMs += milliseconds;
      for (const callback of [...timers.values()]) callback();
    },
    visibility(value) {
      hidden = value;
      for (const callback of [...visibilityListeners]) callback();
    },
  };
}

const iso = (milliseconds) => new Date(milliseconds).toISOString();
const noop = () => {};
const translate = (key, options = {}) => {
  if (key === "delivery.routes.justNow") return "Agora";
  if (key === "delivery.routes.waitedFor") return `Ha ${options.count} min`;
  if (key === "delivery.routes.pendingFor") return `Espera ${options.count} min`;
  if (key === "delivery.queue.scheduled") return `Agendado ${options.time}`;
  return key;
};

async function fixture() {
  const sourceUrl = new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url);
  const source = (await readFile(sourceUrl, "utf8")).replaceAll("\r\n", "\n");
  const helperStart = source.indexOf("function paraSoNoBotao(");
  const rowStart = source.indexOf("const DeliveryRow = memo(function DeliveryRow({");
  const rowEnd = source.indexOf("\n/**\n * OS MOTIVOS DO CODIGO", rowStart);
  assert.ok(helperStart >= 0 && rowStart > helperStart && rowEnd > rowStart,
    "the actual row and its draft/queue helpers must exist in the product source");
  const body = source.slice(helperStart, rowEnd);
  const renderProbe = "  const { t, i18n } = useTranslation();";
  assert.equal(body.split(renderProbe).length, 2, "instrument exactly the actual row render");
  let renders = 0;
  let rowCommits = 0;
  // Execute the real row/queue/draft hooks with React. Only icons, formatting,
  // translation and the untested courier picker are explicit display fixtures.
  const compiledSource = `
    import { memo, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
    import { useTranslation } from "react-i18next";
    import { countRowRender, countRowCommit } from "clock-render-probe";
    import { projectLiveClock } from "../../lib/live-clock.js";
    import { createDockDraftStore, dockDraftKey, useDockDraft } from "./dock-drafts";
    import { queueReasons } from "./queue-readiness";
    import { PENDING_LONG_WAIT_MINUTES } from "./delivery-triage.js";
    import { formatTime } from "../../ui/formatters";
    const Element = window.Element;
    const emberPointerDown = () => {};
    const brl = value => String(value), km = value => String(value / 1000);
    const UserPlus = () => null, MoreHorizontal = () => null, Bike = () => null;
    const MessageCircle = () => null, XCircle = () => null;
    const CourierChooser = () => <span data-courier-picker="open" />;
    ${body.replace(renderProbe, `  countRowRender();\n  useLayoutEffect(countRowCommit);\n${renderProbe}`)}
    export { DeliveryRow, createDockDraftStore };
  `;
  const loaded = await loadCompiledFixture(sourceUrl, {
    source: compiledSource,
    overrides: {
      "clock-render-probe": {
        countRowRender: () => { renders++; },
        countRowCommit: () => { rowCommits++; },
      },
      "react-i18next": { useTranslation: () => ({ t: translate, i18n: { language: "pt-BR" } }) },
      "../../ui/formatters": { formatTime: (value) => value },
    },
  });
  const env = fakeRuntime();
  const clock = createLiveClock(env.runtime);
  const props = {
    drafts: loaded.createDockDraftStore(),
    d: {
      id: "pending-clock-fixture", version: 1, code: "001", status: "PENDING",
      customerName: "Cliente", addressLine: "Rua Um", neighborhood: null,
      totalCents: 100, placedAt: iso(1_000), scheduledFor: null, kitchenState: null,
    },
    clock, selected: false, couriers: [], busy: false,
    canAssign: false, canCancel: false, canCallIfoodDriver: false,
    ifoodStatus: null, noticeHref: null,
    onSelect: noop, onAssign: noop, onCancel: noop, onCallIfoodDriver: noop,
  };
  return { ...loaded, env, clock, props, renders: () => renders, rowCommits: () => rowCommits };
}

test("the real pending row skips 59 second renders, updates on the minute and expires an exact scheduled timestamp", async (t) => {
  const app = await fixture();
  const commits = [];
  const view = await mount(app.DeliveryRow, app.props, (child) =>
    React.createElement(React.Profiler, {
      id: "pending-row",
      onRender: (_id, phase, actualDuration) => commits.push({ phase, actualDuration, nowMs: app.clock.getSnapshot() }),
    }, child));
  let props = app.props;
  try {
    const initialRenders = app.renders();
    const initialRowCommits = app.rowCommits();
    assert.equal(view.element.querySelector(".rd-row-ago").textContent, "Agora");
    for (let second = 0; second < 59; second++) await act(async () => app.env.advance(1_000));
    assert.equal(app.renders(), initialRenders, "unchanged projected snapshots do not render the real row");
    assert.equal(app.rowCommits(), initialRowCommits, "unchanged projected snapshots never commit the row");
    assert.equal(app.clock.getSnapshot(), 60_000, "other clock consumers still receive full-resolution time");
    await act(async () => app.env.advance(1_000));
    t.diagnostic(JSON.stringify({ phase: "minute-crossing", initialRenders, renders: app.renders(), initialRowCommits, rowCommits: app.rowCommits(), profilerCommits: commits }));
    // React may call the body again to check an update that bails out. A real
    // row layout effect runs only when that row's render is actually committed.
    assert.equal(app.rowCommits(), initialRowCommits + 1, "the minute change commits the real row exactly once");
    assert.equal(view.element.querySelector(".rd-row-ago").textContent, "Ha 1 min");
    assert.equal(view.element.querySelector(".rd-row-ago").title, "Espera 1 min");

    props = { ...props, d: { ...props.d, scheduledFor: iso(61_500), version: 2 } };
    await view.render(props);
    assert.equal(view.element.querySelector('[data-kitchen="scheduled"]').textContent, `Agendado ${iso(61_500)}`);
    const scheduledRenders = app.renders();
    const scheduledRowCommits = app.rowCommits();
    await act(async () => app.env.advance(499));
    assert.equal(app.renders(), scheduledRenders);
    assert.equal(app.rowCommits(), scheduledRowCommits);
    assert.ok(view.element.querySelector('[data-kitchen="scheduled"]'));
    await act(async () => app.env.advance(1));
    assert.equal(app.rowCommits(), scheduledRowCommits + 1, "crossing an exact scheduled boundary commits once within the same waited minute");
    assert.equal(view.element.querySelector('[data-kitchen="scheduled"]'), null);
    assert.equal(view.element.querySelector(".rd-row-ago").textContent, "Ha 1 min");

    await act(async () => app.clock.setOffset(-1));
    assert.ok(view.element.querySelector('[data-kitchen="scheduled"]'), "backward server correction restores the future reason immediately");
    await act(async () => app.clock.setOffset(0));
    assert.equal(view.element.querySelector('[data-kitchen="scheduled"]'), null);

    props = { ...props, d: { ...props.d, placedAt: iso(61_500), version: 3 } };
    await view.render(props);
    assert.equal(view.element.querySelector(".rd-row-ago").textContent, "Agora", "new server timestamps rebuild the projection without waiting for a tick");
  } finally {
    await view.unmount();
  }
  assert.equal(app.env.timers.size, 0);
  assert.equal(app.env.visibilityListeners.size, 0);
});

test("unreadable dates keep the real row stable without inventing a scheduled reason", async () => {
  const app = await fixture();
  const props = { ...app.props, d: { ...app.props.d, placedAt: "unreadable", scheduledFor: "unreadable" } };
  const view = await mount(app.DeliveryRow, props);
  try {
    const initialRenders = app.renders();
    for (let second = 0; second < 60; second++) await act(async () => app.env.advance(1_000));
    assert.equal(app.renders(), initialRenders, "the NaN key string is stable across ticks");
    assert.equal(view.element.querySelector('[data-kitchen="scheduled"]'), null);
    assert.equal(view.element.querySelector(".rd-row-ago").textContent, "Agora");
    assert.equal(view.element.querySelector('[data-waiting="long"]'), null);
  } finally {
    await view.unmount();
  }
  assert.equal(app.env.timers.size, 0);
});

test("replacing the page clock detaches the old owner and reads the new server time immediately", async () => {
  const app = await fixture();
  const nextEnv = fakeRuntime();
  const nextClock = createLiveClock(nextEnv.runtime);
  nextClock.setOffset(120_000);
  const view = await mount(app.DeliveryRow, app.props);
  try {
    await view.render({ ...app.props, clock: nextClock });
    assert.equal(view.element.querySelector(".rd-row-ago").textContent, "Ha 2 min");
    assert.equal(app.env.timers.size, 0);
    assert.equal(app.env.visibilityListeners.size, 0);
    assert.equal(nextEnv.timers.size, 1);
    const newClockRenders = app.renders();
    await act(async () => app.env.advance(300_000));
    assert.equal(app.renders(), newClockRenders, "an old clock cannot update the replacement owner");
    await act(async () => nextEnv.advance(60_000));
    assert.equal(view.element.querySelector(".rd-row-ago").textContent, "Ha 3 min");
  } finally {
    await view.unmount();
  }
  assert.equal(nextEnv.timers.size, 0);
  assert.equal(nextEnv.visibilityListeners.size, 0);
});

test("the retained real row releases its Activity subscription and catches up on reveal without losing its shared draft", async () => {
  const app = await fixture();
  const props = { ...app.props, canAssign: true, d: { ...app.props.d, scheduledFor: iso(30_500) } };
  function RetainedRow({ hidden }) {
    return React.createElement(React.Activity, { mode: hidden ? "hidden" : "visible" },
      React.createElement(app.DeliveryRow, props));
  }
  const view = await mount(RetainedRow, { hidden: false });
  try {
    await click(view.element.querySelector(".rd-btn-act"));
    assert.ok(view.element.querySelector('[data-courier-picker="open"]'));
    assert.equal(app.env.timers.size, 1);
    await view.render({ hidden: true });
    assert.equal(app.env.timers.size, 0);
    assert.equal(app.env.visibilityListeners.size, 0);
    const hiddenRenders = app.renders();
    await act(async () => app.env.advance(120_000));
    assert.equal(app.renders(), hiddenRenders, "the hidden Activity has no subscribed clock work");
    await view.render({ hidden: false });
    assert.equal(view.element.querySelector(".rd-row-ago").textContent, "Ha 2 min");
    assert.equal(view.element.querySelector('[data-kitchen="scheduled"]'), null);
    assert.ok(view.element.querySelector('[data-courier-picker="open"]'), "the shared delivery draft survives Activity effect cleanup");
    assert.equal(app.env.timers.size, 1);
    assert.equal(app.env.visibilityListeners.size, 1);

    await act(async () => app.env.visibility(true));
    assert.equal(app.env.timers.size, 0);
    const hiddenTabRenders = app.renders();
    await act(async () => app.env.advance(120_000));
    assert.equal(app.renders(), hiddenTabRenders);
    await act(async () => app.env.visibility(false));
    assert.equal(view.element.querySelector(".rd-row-ago").textContent, "Ha 4 min");
    assert.equal(app.env.timers.size, 1);
  } finally {
    await view.unmount();
  }
  assert.equal(app.env.timers.size, 0);
  assert.equal(app.env.visibilityListeners.size, 0);
});
