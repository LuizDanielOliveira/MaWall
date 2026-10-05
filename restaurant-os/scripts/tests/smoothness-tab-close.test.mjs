import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Exercise the actual private teardown without starting Chrome or measuring UI.
const source = readFileSync(new URL("../check-web-mac-intel-smoothness.mjs", import.meta.url), "utf8");
const body = source.match(/async function closeTab\(cdp\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(body, "the benchmark teardown must be available");

function fixture({ status = 200, lists = [[]], fetchError, listError } = {}) {
  let now = 0;
  const calls = [];
  const cdp = { targetId: "measured-target", browser: { http: "http://127.0.0.1:9222" }, close: () => calls.push("disconnect") };
  const close = new Function("fetch", "requestJson", "sleep", "Date", "AbortSignal", `${body}\nreturn closeTab;`)(
    async () => { calls.push("close-http"); if (fetchError) throw fetchError; return { ok: status >= 200 && status < 300, status }; },
    async () => { calls.push("list"); if (listError) throw listError; return lists.length > 1 ? lists.shift() : lists[0]; },
    async ms => { calls.push(`sleep:${ms}`); now += ms; },
    { now: () => now }, AbortSignal,
  );
  return { close: () => close(cdp), calls };
}

test("teardown waits for exact target absence before disconnecting", async () => {
  const app = fixture({ lists: [[{ id: "measured-target" }], [{ id: "unrelated-target" }]] });
  await app.close();
  assert.deepEqual(app.calls, ["close-http", "list", "sleep:100", "list", "sleep:500", "disconnect"]);
});

for (const [name, options, reason] of [
  ["close HTTP failure", { status: 500 }, "TAB_CLOSE_HTTP_500"],
  ["close connection failure", { fetchError: new Error("socket failed") }, "socket failed"],
  ["list connection failure", { listError: new Error("list unavailable") }, "list unavailable"],
  ["non-array list", { lists: [{}] }, "TAB_CLOSE_INVALID_TARGET_LIST"],
  ["invalid target identity", { lists: [[{ id: 7 }]] }, "TAB_CLOSE_INVALID_TARGET_LIST"],
  ["target remains alive", { lists: [[{ id: "measured-target" }]] }, "TAB_CLOSE_TIMEOUT"],
]) {
  test(`${name} rejects instead of accepting an empty list`, async () => {
    const app = fixture(options);
    await assert.rejects(app.close(), error => error.message.startsWith("TAB_CLOSE_FAILED:measured-target:") && error.message.includes(reason));
    assert.equal(app.calls.filter(call => call === "disconnect").length, 1);
    assert.ok(!app.calls.includes("sleep:500"), "the next measurement must not be released");
    assert.equal(app.calls.at(-1), "disconnect");
  });
}
