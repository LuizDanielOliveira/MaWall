import assert from "node:assert/strict";
import test from "node:test";

import {
  BRANCH_CACHE_TTL_MS,
  BRANCH_KEY,
  CONSENT_KEY,
  NAVIGATION_KEY,
  readNavigationApp,
  writeNavigationApp,
  readBranchCache,
  readConsent,
  writeBranchCache,
  writeConsent,
  type MemoryStore,
} from "./storage.ts";

function memory(
  initial: Record<string, string> = {},
): MemoryStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

test("o consentimento so vale quando gravado como 'on'; desligar apaga a chave", () => {
  const store = memory();
  assert.equal(readConsent(store), false);
  writeConsent(store, true);
  assert.equal(store.data.get(CONSENT_KEY), "on");
  assert.equal(readConsent(store), true);
  writeConsent(store, false);
  assert.equal(store.data.has(CONSENT_KEY), false);
  assert.equal(readConsent(store), false);
  assert.equal(readConsent(null), false);
});

test("o cache da filial guarda so nome e telefone, e vence em 30 dias", () => {
  const store = memory();
  const now = 1_000_000;
  writeBranchCache(
    store,
    { name: "Cantina da Vila", phone: "(11) 3815-2040" },
    now,
  );
  assert.deepEqual(
    Object.keys(JSON.parse(store.data.get(BRANCH_KEY)!)).sort(),
    ["name", "phone", "savedAt"],
  );
  assert.deepEqual(readBranchCache(store, now + 1), {
    name: "Cantina da Vila",
    phone: "(11) 3815-2040",
  });
  assert.equal(readBranchCache(store, now + BRANCH_CACHE_TTL_MS + 1), null);
});

test("lixo no armazenamento nao derruba a pagina", () => {
  assert.equal(readBranchCache(memory({ [BRANCH_KEY]: "{nao e json" })), null);
  assert.equal(
    readBranchCache(
      memory({ [BRANCH_KEY]: JSON.stringify({ name: 12, savedAt: 1 }) }),
    ),
    null,
  );
  assert.equal(
    readBranchCache(memory({ [BRANCH_KEY]: JSON.stringify({ name: "X" }) })),
    null,
  );
  const semTelefone = memory({
    [BRANCH_KEY]: JSON.stringify({ name: "X", phone: "", savedAt: Date.now() }),
  });
  assert.deepEqual(readBranchCache(semTelefone), { name: "X", phone: null });
});

test("armazenamento que lanca (aba anonima) e tratado como ausente", () => {
  const broken: MemoryStore = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };
  assert.equal(readConsent(broken), false);
  assert.doesNotThrow(() => writeConsent(broken, true));
  assert.equal(readBranchCache(broken), null);
  assert.doesNotThrow(() =>
    writeBranchCache(broken, { name: "X", phone: null }),
  );
  assert.equal(readNavigationApp(broken), null);
  assert.doesNotThrow(() => writeNavigationApp(broken, "waze"));
});

test("navigation preference stores only a known provider and tolerates absence or corruption", () => {
  const store = memory();
  assert.equal(readNavigationApp(store), null);
  writeNavigationApp(store, "waze");
  assert.deepEqual([...store.data], [[NAVIGATION_KEY, "waze"]]);
  assert.equal(readNavigationApp(store), "waze");
  writeNavigationApp(store, "google");
  assert.equal(readNavigationApp(store), "google");
  writeNavigationApp(store, null);
  assert.equal(store.data.size, 0);
  assert.equal(
    readNavigationApp(
      memory({ [NAVIGATION_KEY]: "https://untrusted.invalid" }),
    ),
    null,
  );
  assert.equal(readNavigationApp(null), null);
  assert.doesNotThrow(() => writeNavigationApp(null, "google"));
});
