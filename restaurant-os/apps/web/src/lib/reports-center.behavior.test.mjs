import assert from "node:assert/strict";
import test from "node:test";
import { React, currentBranchDateKey, addCalendarDays, overview, deferred, mountReportsCenter as mount } from "./testing/reports-center-harness.mjs";

test("editing end after the 30-day preset preserves its displayed start and requests that range", async t => {
  const app = await mount(t);
  await app.settle(() => app.container.querySelector(".rep-ask"));
  await app.click(app.button("reports.presets.last30"));
  const from = app.container.querySelector('input[aria-label="reports.range.fromAria"]').value;
  const to = addCalendarDays(currentBranchDateKey(), -2);
  await app.input('input[aria-label="reports.range.toAria"]', to);
  assert.equal(app.container.querySelector('input[aria-label="reports.range.fromAria"]').value, from);
  await app.settle(() => app.calls.some(call => call.method === "reportOverview" && call.args[1].from === from && call.args[1].to === to));
  assert.equal(new URL(app.dom.window.location.href).searchParams.get("from"), from);
});

test("changing period hides old answers, blocks pending export and clears the previous Ask stack", async t => {
  const pending = deferred();
  const app = await mount(t);
  await app.settle(() => app.button("reports.ask.add"));
  await app.click(app.button("reports.ask.add"));
  assert.equal(app.button("reports.ask.generate").disabled, false);
  app.api.reportOverview = () => pending.promise;
  await app.click(app.button("reports.presets.yesterday"));
  assert.equal(app.container.querySelector(".rep-ask"), null, "old period answers are not exposed under the new period");
  assert.equal(app.button("reports.explorer.exportView").disabled, true);
  const range = { from: addCalendarDays(currentBranchDateKey(), -1), to: addCalendarDays(currentBranchDateKey(), -1) };
  await React.act(async () => pending.resolve(overview(range, 34000)));
  await app.settle(() => app.button("reports.ask.generate"));
  assert.equal(app.button("reports.ask.generate").disabled, true, "new period starts with no stored answers");
  assert.ok(app.container.querySelector(".rep-ask-stack").textContent.includes("reports.ask.stackEmpty"));
  assert.equal(app.downloads.length, 0);
});

test("a report reader cannot export the Ask stack without export permission", async t => {
  const app = await mount(t, { canExport: false });
  await app.settle(() => app.button("reports.ask.add"));
  await app.click(app.button("reports.ask.add"));
  const generate = app.button("reports.ask.generate");
  assert.equal(generate.disabled, true);
  assert.equal(app.button("reports.explorer.exportView"), undefined);
  await app.click(generate);
  assert.equal(app.downloads.length, 0);
});

test("pausing live updates removes polling and manual refresh remains available", async t => {
  const intervals = new Map();
  const originalSet = globalThis.setInterval;
  const originalClear = globalThis.clearInterval;
  t.mock.method(globalThis, "setInterval", (callback, delay, ...args) => {
    const handle = originalSet(callback, delay, ...args);
    intervals.set(handle, delay);
    return handle;
  });
  t.mock.method(globalThis, "clearInterval", handle => { intervals.delete(handle); return originalClear(handle); });
  const app = await mount(t);
  await app.settle(() => app.container.querySelector(".rep-ask"));
  assert.ok([...intervals.values()].includes(45000), "open period actually registers live polling");
  await app.click(app.container.querySelector(".rep-live"));
  assert.equal(app.container.querySelector(".rep-live").getAttribute("aria-pressed"), "false");
  assert.equal([...intervals.values()].includes(45000), false);
  assert.equal([...intervals.values()].includes(150000), false, "pause has no hidden slower polling");
  const count = app.calls.filter(call => call.method === "reportOverview").length;
  await app.click(app.container.querySelector(".rep-refresh"));
  await app.settle(() => app.calls.filter(call => call.method === "reportOverview").length > count);
});

test("failed product answer leaves loading, disables collection and can recover through retry", async t => {
  const app = await mount(t, { methods: { reportProducts: async () => { throw new Error("fixture unavailable"); } } });
  await app.settle(() => app.button("reports.ask.q.best"));
  await app.click(app.button("reports.ask.q.best"));
  await app.settle(() => app.container.querySelector(".rep-ask-answer [role=alert]"));
  assert.equal(app.container.querySelector(".rep-ask-loading"), null);
  assert.equal(app.button("reports.ask.add").disabled, true);
  app.api.reportProducts = async () => ({ products: [{ name: "Água", quantitySold: 3, revenueCents: 900 }] });
  await app.click(app.button("reports.retry"));
  await app.settle(() => !app.container.querySelector(".rep-ask-answer [role=alert]") && app.button("reports.ask.add")?.disabled === false);
});

test("a full print resolved after a period change cannot print the old period", async t => {
  const pending = deferred();
  const app = await mount(t, { methods: { reportFull: () => pending.promise } });
  await app.settle(() => app.button("reports.printFull")?.disabled === false);
  await app.click(app.button("reports.printFull"));
  await app.settle(() => app.calls.some(call => call.method === "reportFull"));
  await app.click(app.button("reports.presets.yesterday"));
  // Navigate away before resolving, so the incomplete synthetic FullReport is
  // never rendered. Both navigation and range changes must invalidate printing.
  await app.click(app.container.querySelector('a[href^="/app/reports/ask?"]'));
  await React.act(async () => pending.resolve({}));
  await app.settle(() => app.button("reports.printFull"));
  assert.equal(app.dom.window.print.mock.calls.length, 0);
  assert.equal(app.dom.window.document.body.classList.contains("printing-report"), false);
});

test("a failed abandoned print does not attach its error to a different report", async t => {
  const pending = deferred();
  const app = await mount(t, { methods: { reportFull: () => pending.promise } });
  await app.settle(() => app.button("reports.printFull")?.disabled === false);
  await app.click(app.button("reports.printFull"));
  await app.settle(() => app.calls.some(call => call.method === "reportFull"));
  await app.click(app.container.querySelector('a[href^="/app/reports/ask?"]'));
  await React.act(async () => pending.reject(new Error("abandoned full report unavailable")));
  await app.settle(() => app.button("reports.printFull"));
  assert.equal(app.dom.window.location.pathname, "/app/reports/ask");
  assert.equal(Boolean(app.container.querySelector(".rep-range-error")), false, "the abandoned attempt cannot mark another report as failed");
});

test("switching reports returns to the report heading without resetting scroll on refresh or period changes", async t => {
  const app = await mount(t, {
    path: "/app/reports/products",
    methods: { reportProducts: async () => ({ products: Array.from({ length: 25 }, (_, index) => ({ name: `Produto ${index + 1}`, category: "Bebidas", quantitySold: 1, revenueCents: 1000, costCents: 500, marginCents: 500, marginPercent: 50 })) }) },
  });
  await app.settle(() => app.container.querySelector(".rep-data-table"));
  const explorer = app.container.querySelector(".rep-explorer");
  explorer.scrollIntoView = t.mock.fn();
  await app.click(app.container.querySelector('a[href^="/app/reports/ask?"]'));
  await app.settle(() => app.container.querySelector(".rep-ask"));
  assert.equal(explorer.scrollIntoView.mock.calls.length, 1);
  assert.equal(explorer.scrollIntoView.mock.calls[0].this === explorer, true, "scroll targets the report heading container");
  assert.deepEqual(explorer.scrollIntoView.mock.calls[0].arguments, [{ block: "start", behavior: "instant" }]);

  const refreshedBefore = app.calls.filter(call => call.method === "reportOverview").length;
  await app.click(app.container.querySelector(".rep-refresh"));
  await app.settle(() => app.calls.filter(call => call.method === "reportOverview").length > refreshedBefore);
  assert.equal(explorer.scrollIntoView.mock.calls.length, 1, "updating the visible report preserves reading position");
  await app.click(app.button("reports.presets.yesterday"));
  await app.settle(() => app.container.querySelector(".rep-ask"));
  assert.equal(explorer.scrollIntoView.mock.calls.length, 1, "changing the period does not restart report navigation");
});
