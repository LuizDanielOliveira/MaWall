import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { clearSessionQueryCache } from "./session-query-isolation.js";

test("removes every tenant query before the next session can populate cache", async () => {
  const cache = new Map([
    ["partner-applications", { tenantId: "tenant-a", name: "Partner A" }],
    ["webhooks", { tenantId: "tenant-a", url: "https://a.example/hooks" }],
  ]);
  let pendingRequestCancelled = false;
  const client = {
    cancelQueries() {
      pendingRequestCancelled = true;
      return Promise.resolve();
    },
    clear() {
      assert.equal(pendingRequestCancelled, true);
      cache.clear();
    },
  };

  await clearSessionQueryCache(client);
  assert.equal(cache.size, 0);

  cache.set("partner-applications", { tenantId: "tenant-b", name: "Partner B" });
  assert.equal(cache.get("partner-applications")?.tenantId, "tenant-b");
  assert.equal([...cache.values()].some((value) => value.tenantId === "tenant-a"), false);
});

test("auth lifecycle invokes isolation for login, MFA, logout and reauthentication", () => {
  const source = readFileSync(
    new URL("../auth/auth-context.tsx", import.meta.url),
    "utf8",
  );
  const calls = source.match(/isolateSessionQueries\(\)/g) ?? [];
  assert.ok(calls.length >= 6, `expected isolation across auth transitions, found ${calls.length}`);
  assert.match(source, /const logout = useCallback\([\s\S]*?clearLocalSession\(\)/);
  assert.match(source, /const clearLocalSession = useCallback\(\(\) => \{\s*isolateSessionQueries\(\)/);
  assert.match(source, /const requireReauthentication = useCallback\([\s\S]*?isolateSessionQueries\(\)/);
  assert.match(source, /const completeMfaLogin = useCallback\([\s\S]*?isolateSessionQueries\(\)/);

  const platformSource = readFileSync(
    new URL("../pages/PlatformAccountsPage.tsx", import.meta.url),
    "utf8",
  );
  assert.match(platformSource, /impersonate = useMutation\([\s\S]*?clearSessionQueryCache\(queryClient\)[\s\S]*?window\.location\.href/);
});
