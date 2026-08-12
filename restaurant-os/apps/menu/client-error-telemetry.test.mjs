import assert from "node:assert/strict";
import test from "node:test";

import {
  buildClientErrorDiagnostic,
  routeClassOf,
} from "./src/client-error-telemetry.ts";

test("store slug and tracking bearer are never emitted", () => {
  assert.equal(
    routeClassOf("/pedir/restaurante-secreto/p/token-secreto?phone=1199"),
    "/pedir/:slug/p/:token",
  );
  assert.equal(
    routeClassOf("/pedir/restaurante-secreto/finalizar"),
    "/pedir/:slug",
  );
});

test("public diagnostic has no message, stack, slug, token or query", () => {
  const error = new Error("telefone 11999999999");
  error.stack = "cliente@example.invalid";
  const diagnostic = buildClientErrorDiagnostic({
    surface: "public-done/<token>",
    error,
    pathname: "/pedir/slug-secreto/p/bearer-secreto?cpf=123",
    releaseSha: "b".repeat(40),
  });
  const serialized = JSON.stringify(diagnostic);
  for (const secret of [
    "11999999999",
    "cliente@",
    "slug-secreto",
    "bearer-secreto",
    "cpf=123",
  ]) {
    assert.equal(serialized.includes(secret), false);
  }
  assert.equal(diagnostic.surface, "public-donetoken");
  assert.match(diagnostic.fingerprint, /^[0-9a-f]{8}$/);
});
