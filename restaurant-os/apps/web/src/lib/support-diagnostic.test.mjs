import test from "node:test";
import assert from "node:assert/strict";
import { buildClientErrorDiagnostic, routeClassOf } from "./client-error-telemetry.ts";
import { buildSupportReceipt, supportReceiptText, copySupportReceipt, supportPlatform } from "./support-diagnostic.ts";
import { ApiError } from "./api-error.ts";

const instant = Date.parse("2026-10-13T18:00:00.000Z");
function receipt(error = new TypeError("private message"), route = "/app/orders/secret-id") {
  return buildSupportReceipt({ diagnostic: buildClientErrorDiagnostic({ error, surface: "application", pathname: route, releaseSha: "a".repeat(40), now: instant }),
    exportedAt: instant + 1000, online: false, userAgent: "Windows Electron/44 private-device-name" });
}
test("support export is deterministic, contains only reviewed fields and does not serialize private input", () => {
  const error = new ApiError("Maria 123456789 CPF secret-password", 403, { code: "MFA_STEP_UP_REQUIRED", token: "secret-token", cart: "private-cart", conversation: "private-chat" }, "permission", "http_403", null, null, "12345678-1234-4234-9234-123456abcdef");
  error.stack = "private-stack";
  const result = receipt(error);
  assert.deepEqual(receipt(error), result);
  assert.deepEqual(Object.keys(result), ["schema", "release", "routeClass", "surface", "fingerprint", "errorCode", "requestReference", "occurredAt", "exportedAt", "freshness", "networkAtExport", "platformReported", "triage", "safeAction", "resolutionCheck"]);
  assert.equal(result.requestReference, "request:…56abcdef");
  assert.equal(result.triage, "access"); assert.equal(result.networkAtExport, "offline");
  const text = supportReceiptText(result);
  for (const secret of ["Maria", "123456789", "secret-password", "secret-token", "private-cart", "private-chat", "private-stack", "secret-id", "private-device-name", "12345678-1234"]) assert.ok(!text.includes(secret), secret);
});
test("unknown name, surface, route and structured code cannot smuggle PII through a slug", () => {
  const error = new Error("ignored"); error.name = "Maria123456789";
  error.code = "TOKEN_SUPER_SECRET"; error.requestId = "customer@example.com";
  const diagnostic = buildClientErrorDiagnostic({ error, surface: "customer-Maria-123", pathname: "/app/customer-Maria-123?token=private", now: instant });
  assert.equal(diagnostic.failureType, "UnknownFailure"); assert.equal(diagnostic.surface, "unknown");
  assert.equal(diagnostic.routeClass, "/app/other"); assert.equal(diagnostic.errorCode, null); assert.equal(diagnostic.requestReference, null);
  for (const path of ["/customer-Maria", "/shop/my-company/private", "/courier/token-secret", "/%61pp/Maria"]) assert.equal(routeClassOf(path), "/public");
  assert.equal(routeClassOf("/waiter/Maria"), "/waiter/other");
});
test("getter-shaped payload is never evaluated; throwing error name does not break collection", () => {
  const error = new Error("private"); let accessed = false;
  Object.defineProperty(error, "payload", { get() { accessed = true; throw new Error("private"); } });
  Object.defineProperty(error, "name", { get() { throw new Error("private"); } });
  const result = receipt(error); assert.equal(accessed, false); assert.equal(result.errorCode, null);
});
for (const [route, error, expected] of [
  ["/app/cash", new Error("UI failure after charging"), "payment-review"],
  ["/app/orders", new ApiError("x", 503, { code: "MERCADOPAGO_POINT_UNKNOWN_STATE" }), "payment-review"],
  ["/auth/set-password", new Error("x"), "access"],
  ["/app/settings", new ApiError("x", 401, null), "access"],
  ["/app/integrations", new Error("x"), "integration"],
  ["/app/orders", new ApiError("x", 503, { code: "INTEGRATION_HTTP_CIRCUIT_OPEN" }), "integration"],
  ["/app/orders", new Error("x"), "ui"],
]) test(`triage ${route}/${expected} uses approved structure and safe recovery`, () => {
  const result = receipt(error, route); assert.equal(result.triage, expected);
  if (expected === "payment-review") {
    assert.equal(result.safeAction, "inspect-existing-attempt-before-any-new-charge");
    assert.equal(result.resolutionCheck, "existing-attempt-has-server-confirmed-outcome-no-duplicate");
  }
});
test("old/future diagnostics and reported network/platform are labelled honestly", () => {
  const diagnostic = buildClientErrorDiagnostic({ surface: "application", error: null, now: instant });
  const build = (patch) => buildSupportReceipt({ diagnostic, exportedAt: instant + 1000, online: null, ...patch });
  assert.equal(build({ exportedAt: instant + 16 * 60_000 }).freshness, "older-than-15-minutes");
  assert.equal(build({ exportedAt: instant - 1 }).freshness, "unknown");
  assert.equal(build({}).networkAtExport, "unknown");
  assert.equal(build({}).platformReported, "web-other");
  assert.equal(supportPlatform("Android secret-UA"), "android-web");
  assert.equal(supportPlatform("iPhone secret-UA"), "ios-web");
  assert.equal(supportPlatform("Macintosh secret-UA Electron/44"), "macos-desktop");
});
test("receipt revalidates forged diagnostics and drops extra IDs/payloads", () => {
  const diagnostic = { ...buildClientErrorDiagnostic({ surface: "application", error: null, now: instant }), surface: "tenant-secret", routeClass: "/app/private-company", releaseSha: "secret-token", fingerprint: "private", errorCode: "PRIVATE_CODE", requestReference: "full-private-request", tenantId: "private", cart: "private" };
  const result = buildSupportReceipt({ diagnostic, exportedAt: instant + 1, online: true });
  assert.equal(result.release, "local"); assert.equal(result.surface, "unknown"); assert.equal(result.fingerprint, "unavailable");
  assert.equal(result.requestReference, null); assert.ok(!JSON.stringify(result).includes("private"));
});
test("clipboard receives exactly reviewed text only on explicit call; failure is local and never rejects", async () => {
  const text = supportReceiptText(receipt()); const writes = [];
  assert.deepEqual(writes, []);
  assert.equal(await copySupportReceipt(text, async value => { writes.push(value); }), true);
  assert.deepEqual(writes, [text]);
  assert.equal(await copySupportReceipt(text, async () => { throw new Error("permission denied"); }), false);
});
