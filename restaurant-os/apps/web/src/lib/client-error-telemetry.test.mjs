import assert from "node:assert/strict";
import test from "node:test";

import {
  buildClientErrorDiagnostic,
  routeClassOf,
} from "./client-error-telemetry.ts";

test("telemetria reduz URL a classe e não inclui query, id ou token", () => {
  assert.equal(
    routeClassOf("/app/orders/ord-secret?customer=Maria#phone"),
    "/app/orders",
  );
  assert.equal(routeClassOf("/waiter/tables/table-secret"), "/waiter/tables");
});

test("diagnóstico é allowlist fixa sem message, stack ou payload", () => {
  const error = new Error("CPF 123 e token super-secret");
  error.stack = "customer@example.invalid";
  const diagnostic = buildClientErrorDiagnostic({
    surface: "route:orders/<pii>",
    error,
    pathname: "/app/orders/ord-secret?token=secret",
    releaseSha: "a".repeat(40),
  });
  assert.deepEqual(Object.keys(diagnostic).sort(), [
    "failureType",
    "fingerprint",
    "releaseSha",
    "routeClass",
    "surface",
    "version",
  ]);
  const serialized = JSON.stringify(diagnostic);
  for (const secret of [
    "123",
    "super-secret",
    "customer@",
    "ord-secret",
    "token=secret",
  ]) {
    assert.equal(serialized.includes(secret), false);
  }
  assert.equal(diagnostic.surface, "route:orderspii");
});

test("SHA inválido nunca é anunciado como release certificado", () => {
  const diagnostic = buildClientErrorDiagnostic({
    surface: "bootstrap",
    error: "unknown",
    pathname: "/",
    releaseSha: "short",
  });
  assert.equal(diagnostic.releaseSha, "local");
  assert.equal(diagnostic.failureType, "UnknownFailure");
});
