import assert from "node:assert/strict";
import test from "node:test";
import { ordersReactivationFixture } from "./test-support/orders-reactivation-fixture.mjs";
import { act, deferred, flush } from "./test-support/component-harness.mjs";

for (const deadline of [false, true]) {
  test(`new visit has the current clock in its first child commit without a nested clock commit (${deadline ? "1s" : "30s"})`, async t => {
    const f = await ordersReactivationFixture(t, {
      deadline, visitToken: {}, profileCommits: true,
    });
    const root = f.root();
    const originalDelay = deadline ? 1_000 : 30_000;
    for (const delta of [17 * 60_000 + 421, -120_000]) {
      await f.render({ hidden: true });
      assert.equal(f.intervals.size, 0);
      f.setTime(f.now() + delta);
      f.commits.length = 0;
      f.profiles.length = 0;
      await f.render({ hidden: false, visitToken: {} });
      assert.equal(f.root(), root);
      assert.ok(f.commits.length > 0, "actual child layout commits were observed");
      assert.equal(f.commits[0].now, f.now(), "the FIRST commit cannot expose the retained timestamp");
      assert.ok(f.commits.every(commit => commit.now === f.now()));
      const visible = f.profiles.filter(profile => !profile.hidden);
      assert.ok(visible.length > 0, "the actual React Profiler observed the reveal");
      assert.ok(visible.every(profile => profile.phase !== "nested-update"),
        "a layout catch-up must not cause a second nested commit for a new visit");
      assert.equal(f.metrics(), f.now());
      assert.deepEqual([...f.intervals.values()].map(timer => timer.delay), [originalDelay]);
      const shown = f.displayed(), intervalIds = [...f.intervals.keys()];
      f.setTime(f.now() + 321);
      await f.render({});
      assert.equal(f.displayed(), shown, "same-visit parent renders preserve cadence");
      assert.deepEqual([...f.intervals.keys()], intervalIds);
      await f.tick();
      assert.equal(f.displayed(), f.now());
    }
  });
}

test("a keyed same-visit Activity reconnection still catches up before a timer", async t => {
  const token = {};
  const f = await ordersReactivationFixture(t, { visitToken: token, strict: true });
  const root = f.root();
  await f.render({ hidden: true });
  f.setTime(f.now() + 5 * 60_000);
  await f.render({ hidden: false, visitToken: token });
  assert.equal(f.root(), root);
  assert.equal(f.displayed(), f.now(), "same-key reconnect cannot wait until the next tick");
  assert.equal(f.intervals.size, 1);
  const shown = f.displayed(), ids = [...f.intervals.keys()];
  f.setTime(f.now() + 333);
  await f.render({});
  assert.equal(f.displayed(), shown);
  assert.deepEqual([...f.intervals.keys()], ids);
});

test("returning to a reused token creates a new clock epoch and cannot reuse its old tick", async t => {
  const first = {}, second = {};
  const f = await ordersReactivationFixture(t, { visitToken: first, strict: true });
  f.setTime(f.now() + 30_000);
  await f.tick();
  const oldTick = f.displayed();
  for (const visitToken of [second, first]) {
    await f.render({ hidden: true });
    f.setTime(f.now() + 10_000);
    f.commits.length = 0;
    await f.render({ hidden: false, visitToken });
    assert.ok(f.commits.length > 0);
    assert.equal(f.commits[0].now, f.now());
    assert.notEqual(f.displayed(), oldTick);
    assert.equal(f.intervals.size, 1);
  }
});

test("a suspended and abandoned visit never publishes its clock to the still-visible visit", async t => {
  const first = {}, next = {}, gate = deferred();
  const f = await ordersReactivationFixture(t, { visitToken: first, profileCommits: true });
  const shown = f.displayed(), ids = [...f.intervals.keys()];
  f.setTime(f.now() + 1_000);
  await f.renderTransition({ visitToken: next, suspendAfterOrders: gate.promise });
  assert.equal(f.displayed(), shown, "the transition keeps the committed visit visible");
  assert.deepEqual([...f.intervals.keys()], ids, "an uncommitted visit cannot replace the active interval");
  f.setTime(f.now() + 30_000);
  await f.tick();
  assert.equal(f.displayed(), f.now(), "the old committed visit keeps its live clock while the next suspends");
  const lastTick = f.displayed();
  f.setTime(f.now() + 222);
  await f.render({ visitToken: first, suspendAfterOrders: null });
  assert.equal(f.displayed(), lastTick, "abandoning the new visit cannot reset the old visit's cadence");
  await act(async () => gate.resolve());
  await flush();
  assert.equal(f.displayed(), lastTick, "late resolution of abandoned work is inert");
  assert.deepEqual([...f.intervals.keys()], ids);
});

test("a committed retry of a suspended new visit has a fresh first child commit without layout catch-up", async t => {
  const gate = deferred();
  const f = await ordersReactivationFixture(t, { visitToken: {}, profileCommits: true });
  const next = {}, shown = f.displayed();
  f.setTime(f.now() + 1_000);
  await f.renderTransition({ visitToken: next, suspendAfterOrders: gate.promise });
  assert.equal(f.displayed(), shown);
  f.setTime(f.now() + 60_000);
  f.commits.length = 0;
  f.profiles.length = 0;
  // Resolve the real Suspense promise without replacing parent props or the
  // visit token. The retry itself must not publish the earlier WIP timestamp.
  await act(async () => gate.resolve());
  await flush();
  assert.ok(f.commits.length > 0);
  assert.equal(f.commits[0].now, f.now());
  assert.ok(f.commits.every(commit => commit.now === f.now()));
  const visible = f.profiles.filter(profile => !profile.hidden);
  assert.ok(visible.length > 0);
  assert.ok(visible.every(profile => profile.phase !== "nested-update"));
  assert.equal(f.displayed(), f.now());
});

test("A10: com um pedido PRONTO na fila o relogio bate por segundo (o 'pronto ha mm:ss' nao anda de 30 em 30 s)", async t => {
  const f = await ordersReactivationFixture(t, { payloads: true, payloadStatus: "READY", visitToken: {} });
  assert.deepEqual([...f.intervals.values()].map(timer => timer.delay), [1_000]);
});

test("R8: o pedido ABERTO pronto, que a pagina nao mostra pronto, tambem pede o relogio de 1 s", async t => {
  const f = await ordersReactivationFixture(t, { payloads: true, detailStatus: "READY", visitToken: {} });
  assert.deepEqual([...f.intervals.values()].map(timer => timer.delay), [30_000]);
  await f.selectFirst();
  for (let turn = 0; turn < 20 && [...f.intervals.values()][0]?.delay !== 1_000; turn += 1) await f.tick();
  assert.deepEqual([...f.intervals.values()].map(timer => timer.delay), [1_000]);
});
