import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import {
  fixture,
  ApiError,
  act,
  deferred,
  click,
  findButton,
} from "./test-support/platform-page-fixture.mjs";
const require = createRequire(import.meta.url);
const { QueryObserver } = require("@tanstack/react-query");
const data = {
  tenants: [],
  overview: {
    tenants: 0,
    users: 0,
    branches: 0,
    openSessions: 0,
    openRegisters: 0,
  },
  queue: { total: 0, awaitingHumanGroups: 0, scanExhausted: true },
};
async function setup(t) {
  const f = fixture(),
    reads = {};
  const { PlatformOperationPage } = f.load("pages/PlatformOperationPage.tsx");
  const { PlatformClientsPage } = f.load("pages/PlatformClientsPage.tsx");
  for (const key of Object.keys(data)) {
    const calls = [],
      observer = new QueryObserver(f.client, {
        queryKey: [key],
        queryFn: () => {
          const call = deferred();
          calls.push(call);
          return call.promise;
        },
        retry: false,
      });
    reads[key] = { calls, observer, unsubscribe: observer.subscribe(() => {}) };
  }
  const props = () => ({
    ...Object.fromEntries(
      Object.entries(reads).map(([key, read]) => [
        key,
        read.observer.getCurrentResult(),
      ]),
    ),
    queryKeys: {
      tenants: ["tenants"],
      overview: ["overview"],
      queue: ["queue"],
    },
    navigate: () => {},
  });
  const op = await f.open(PlatformOperationPage, props());
  const clients = await f.open(PlatformClientsPage, {
    query: props().tenants,
    queryKey: ["tenants"],
    filters: { q: "", condition: "all", sort: "az" },
    navigate: () => {},
  });
  const render = async () => {
    await op.render(props());
    await clients.render({
      query: props().tenants,
      queryKey: ["tenants"],
      filters: { q: "", condition: "all", sort: "az" },
      navigate: () => {},
    });
  };
  t.after(async () => {
    await op.unmount();
    await clients.unmount();
    for (const read of Object.values(reads)) {
      read.unsubscribe();
      read.observer.destroy();
    }
    await f.client.cancelQueries();
    f.dispose();
  });
  return { f, reads, op, clients, render };
}
for (const key of Object.keys(data))
  test(`real operation and clients retain ${key} failure through retry/cancel until a successful read`, async (t) => {
    const { f, reads, op, clients, render } = await setup(t);
    assert.equal(op.element.querySelectorAll(".ds-skeleton").length, 3);
    assert.deepEqual(
      [...op.element.querySelectorAll(".pa-observed strong")].map(
        (el) => el.textContent,
      ),
      ["—", "—", "—"],
    );
    assert.match(
      clients.element.querySelector(".pa-result-count").textContent,
      /unknown/,
    );
    await act(async () => {
      for (const [name, read] of Object.entries(reads)) {
        if (name === key) read.calls[0].reject(Error("Service unavailable"));
        else read.calls[0].resolve(data[name]);
      }
      await Promise.all(
        Object.values(reads).map((read) => read.observer.refetch()),
      );
    });
    await render();
    const assertFailure = () => {
      assert.equal(
        op.element.querySelectorAll(".pa-read-state.is-error").length,
        1,
      );
      assert.equal(op.element.querySelectorAll(".ds-skeleton").length, 0);
      assert.doesNotMatch(op.element.textContent, /verdict.calm|factNothing/);
      if (key === "tenants") {
        assert.match(
          clients.element.querySelector(".pa-result-count").textContent,
          /unknown/,
        );
        assert.equal(clients.element.querySelector(".fixture-empty"), null);
      }
      if (key === "overview")
        assert.deepEqual(
          [...op.element.querySelectorAll(".pa-observed strong")].map(
            (el) => el.textContent,
          ),
          ["—", "—", "—"],
        );
    };
    assertFailure();
    const retry = reads[key].observer.refetch();
    await render();
    assert.equal(reads[key].observer.getCurrentResult().isError, false);
    assertFailure();
    await f.client.cancelQueries({ queryKey: [key], exact: true });
    await retry;
    await render();
    assertFailure();
    const recovery = reads[key].observer.refetch();
    await render();
    assertFailure();
    reads[key].calls[2].resolve(data[key]);
    await recovery;
    await render();
    assert.equal(op.element.querySelector(".is-error"), null);
    assert.deepEqual(
      [...op.element.querySelectorAll(".pa-observed strong")].map(
        (el) => el.textContent,
      ),
      ["0", "0", "0"],
    );
    assert.ok(clients.element.querySelector(".fixture-empty"));
  });
const tenant = (name) => ({
  id: name,
  name,
  slug: name,
  lifecycleStatus: "ACTIVE",
  subscription: null,
  account: { canOperate: false, state: "NO_SUBSCRIPTION" },
  _count: { users: 1, branches: 1 },
});
test("client snapshots stay stable; 403 then 503 and remount never restore denied data", async (t) => {
  const f = fixture();
  const { PlatformClientsPage } = f.load("pages/PlatformClientsPage.tsx");
  const key = ["tenants"];
  f.client.setQueryData(key, [tenant("Alpha")]);
  let next = async () => [tenant("Beta")];
  const observer = new QueryObserver(f.client, {
    queryKey: key,
    queryFn: () => next(),
    enabled: false,
    retry: false,
  });
  const unsubscribe = observer.subscribe(() => {});
  const props = () => ({
    query: observer.getCurrentResult(),
    queryKey: key,
    filters: { q: "", condition: "all", sort: "az" },
    navigate() {},
  });
  let view = await f.open(PlatformClientsPage, props());
  t.after(async () => {
    await view.unmount();
    unsubscribe();
    observer.destroy();
    f.dispose();
  });
  await act(async () => observer.refetch());
  await view.render(props());
  assert.match(view.element.querySelector("tbody").textContent, /Alpha/);
  await click(findButton(view, "applyResults"));
  assert.match(view.element.querySelector("tbody").textContent, /Beta/);
  next = async () => {
    throw new ApiError("Access denied", 403);
  };
  await act(async () => observer.refetch());
  await view.render(props());
  assert.equal(view.element.querySelector("tbody"), null);
  const pending = deferred();
  next = () => pending.promise;
  const retry = observer.refetch();
  await view.render(props());
  assert.equal(view.element.querySelector("tbody"), null);
  await act(async () => {
    pending.reject(new ApiError("Service unavailable", 503));
    await retry;
  });
  await view.unmount();
  view = await f.open(PlatformClientsPage, props());
  assert.equal(view.element.querySelector("tbody"), null);
  next = async () => [tenant("Gamma")];
  await act(async () => observer.refetch());
  await view.render(props());
  assert.match(view.element.querySelector("tbody").textContent, /Gamma/);
});
