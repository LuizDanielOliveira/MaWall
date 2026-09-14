import assert from "node:assert/strict";
import test from "node:test";
import {
  createWaiterDraftCommands,
  rememberWaiterProduct,
  waiterSearchText,
} from "./waiter-draft-commands.js";

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

test("send cannot overtake a delayed add or quantity update, even before React rerenders", async () => {
  const calls = [],
    first = deferred();
  const commands = createWaiterDraftCommands();
  const add = commands.run(async () => {
    calls.push("add");
    await first.promise;
  });
  const quantity = commands.run(async () => {
    calls.push("quantity");
  });
  assert.deepEqual(commands.snapshot(), { pending: 2, exclusive: false });
  await assert.rejects(
    commands.finish(async () => calls.push("send")),
    { code: "WAITER_DRAFT_BUSY" },
  );
  assert.deepEqual(calls, ["add"]);
  first.resolve();
  await Promise.all([add, quantity]);
  await commands.finish(async () => {
    calls.push("send");
  });
  assert.deepEqual(calls, ["add", "quantity", "send"]);
  assert.deepEqual(commands.snapshot(), { pending: 0, exclusive: false });
});

test("a delayed send rejects another send, cancellation and an added item", async () => {
  const first = deferred(),
    commands = createWaiterDraftCommands();
  const send = commands.finish(() => first.promise);
  for (const action of [
    () => commands.finish(async () => {}),
    () => commands.run(async () => {}),
  ]) {
    await assert.rejects(action(), { code: "WAITER_DRAFT_BUSY" });
  }
  first.resolve();
  await send;
  await commands.run(async () => "next round");
});

test("failure releases pending state and does not deadlock subsequent operations", async () => {
  const states = [],
    commands = createWaiterDraftCommands((value) => states.push(value));
  const first = commands.run(async () => {
    throw new Error("sold out");
  });
  const second = commands.run(async () => "different item");
  await assert.rejects(first, /sold out/);
  assert.equal(await second, "different item");
  await assert.rejects(
    commands.finish(async () => {
      throw new Error("network");
    }),
    /network/,
  );
  assert.deepEqual(states.at(-1), { pending: 0, exclusive: false });
  assert.equal(await commands.finish(async () => "retry"), "retry");
});

test("blocked local storage cannot turn an accepted item into a failed order", () => {
  const storage = {
    setItem() {
      throw new Error("QuotaExceededError");
    },
  };
  assert.deepEqual(rememberWaiterProduct(["a", "b"], "b", storage), ["b", "a"]);
  assert.equal(
    rememberWaiterProduct(
      Array.from({ length: 20 }, (_, i) => String(i)),
      "new",
      storage,
    ).length,
    8,
  );
});

test("menu search matches accents and casing", () => {
  assert.equal(waiterSearchText("  PORÇÃO de Açaí  "), "porcao de acai");
  assert.ok(
    waiterSearchText("Cerveja LATA").includes(waiterSearchText("lata")),
  );
});
