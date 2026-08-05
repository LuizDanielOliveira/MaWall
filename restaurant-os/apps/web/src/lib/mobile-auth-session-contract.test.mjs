import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { shouldEndSessionAfterRefreshFailure } from "./auth-refresh-policy.js";

const caddyfile = readFileSync(
  new URL("../../../../Caddyfile", import.meta.url),
  "utf8",
);
const apiSource = readFileSync(new URL("./api.ts", import.meta.url), "utf8");

test("production keeps API cookies first-party and proxies the Socket.IO handshake", () => {
  assert.match(
    caddyfile,
    /@session_backend\s+path\s+\/api\s+\/api\/\*\s+\/socket\.io\s+\/socket\.io\/\*/,
  );
  assert.match(
    caddyfile,
    /handle\s+@session_backend\s*\{\s*reverse_proxy\s+\{\$API_PROXY_UPSTREAM\}/s,
  );

  const proxyPosition = caddyfile.indexOf("reverse_proxy {$API_PROXY_UPSTREAM}");
  const spaFallbackPosition = caddyfile.indexOf("try_files {path}");
  assert.ok(proxyPosition >= 0 && proxyPosition < spaFallbackPosition);
});

test("login is not committed until the browser replays its httpOnly cookie", () => {
  assert.match(
    apiSource,
    /async function confirmCookieSession[\s\S]*apiFetch<AuthUser>\("\/auth\/me"\)/,
  );
  assert.match(
    apiSource,
    /login\(email[\s\S]*response\.mfaRequired[\s\S]*confirmCookieSession\(response\)/,
  );
  assert.match(
    apiSource,
    /completeMfaLogin[\s\S]*confirmCookieSession\(response\)/,
  );
});

test("only an authentication rejection ends an established session", () => {
  assert.equal(shouldEndSessionAfterRefreshFailure(401), true);
  for (const recoverableStatus of [0, 403, 408, 429, 500, 502, 503, 504]) {
    assert.equal(
      shouldEndSessionAfterRefreshFailure(recoverableStatus),
      false,
      `HTTP ${recoverableStatus} must remain recoverable`,
    );
  }
});
