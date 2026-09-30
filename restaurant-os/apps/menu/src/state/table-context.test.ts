import assert from "node:assert/strict";
import test from "node:test";
import { captureTableToken, readTableToken, tableStorageKey } from "./table-context.ts";
const token = "a".repeat(43), now = 1000000;
function memory() { const data = new Map<string, string>(); return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } }; }
test("QR is removed from URL before the four-hour tab capsule is written", () => {
  const storage = memory(); let cleaned = false;
  const history = { state: { step: "menu" }, replaceState: (_: unknown, __: string, url?: string | URL | null) => { assert.equal(url, "/pedir/loja-a?utm_source=test"); cleaned = true; } };
  const write = storage.setItem; storage.setItem = (key, value) => { assert.ok(cleaned); write(key, value); };
  assert.equal(captureTableToken("loja-a", { hash: `#mesa=${token}`, pathname: "/pedir/loja-a", search: "?utm_source=test" }, history, storage, now), token);
  assert.deepEqual(JSON.parse(storage.getItem(tableStorageKey("loja-a"))!), { storeSlug: "loja-a", token, expiresAt: now + 4 * 60 * 60 * 1000 });
  assert.equal(readTableToken("loja-a", storage, now + 1), token);
  assert.equal(readTableToken("loja-a", storage, now + 4 * 60 * 60 * 1000), null);
});
test("malformed, cross-branch and far-future capsules cannot resurrect a secret", () => {
  for (const body of [null, "junk", { storeSlug: "loja-b", token, expiresAt: now + 100 }, { storeSlug: "loja-a", token: "short", expiresAt: now + 100 }, { storeSlug: "loja-a", token, expiresAt: now + 5 * 60 * 60 * 1000 }]) {
    const storage = memory(); storage.setItem(tableStorageKey("loja-a"), JSON.stringify(body));
    assert.equal(readTableToken("loja-a", storage, now), null); assert.equal(storage.data.size, 0);
  }
});
test("private mode still removes the fragment and retains the valid token only in memory", () => {
  let cleaned = false;
  const storage = { getItem: () => null, setItem: () => { throw new Error("blocked"); }, removeItem: () => {} };
  assert.equal(captureTableToken("loja-a", { hash: `#mesa=${token}`, pathname: "/pedir/loja-a", search: "" }, { state: null, replaceState: () => { cleaned = true; } }, storage, now), token);
  assert.ok(cleaned);
});
