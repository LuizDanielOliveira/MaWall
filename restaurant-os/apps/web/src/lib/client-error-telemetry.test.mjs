import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "vite";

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
    "occurredAt",
    "errorCode",
    "requestReference",
    "releaseSha",
    "routeClass",
    "surface",
    "version",
  ].sort());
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
  assert.equal(diagnostic.surface, "unknown");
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

test("Vite embeds the release SHA in the diagnostic that the browser actually executes", async () => {
  const sha = "b".repeat(40);
  const result = await build({
    configFile: false,
    envFile: false,
    logLevel: "silent",
    define: { "import.meta.env.VITE_APP_COMMIT": JSON.stringify(sha) },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: fileURLToPath(
          new URL("./client-error-telemetry.ts", import.meta.url),
        ),
        formats: ["es"],
      },
    },
  });
  const output = (Array.isArray(result) ? result[0] : result).output;
  const chunk = output.find((item) => item.type === "chunk" && item.isEntry);
  assert.ok(chunk);
  const compiled = await import(
    `data:text/javascript;base64,${Buffer.from(chunk.code).toString("base64")}`
  );
  const previous = console.error;
  try {
    console.error = () => {};
    assert.equal(
      compiled.reportClientError(new Error("synthetic"), "bootstrap")
        .releaseSha,
      sha,
    );
  } finally {
    console.error = previous;
  }
});
