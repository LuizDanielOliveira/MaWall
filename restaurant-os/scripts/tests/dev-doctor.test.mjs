import assert from "node:assert/strict";
import test from "node:test";
import {
  inspectKeyConfiguration,
  inspectLocalEndpoint,
} from "../lib/doctor-config.mjs";

test("doctor never connects to a remote or deceptive database URL", () => {
  for (const value of [
    "postgres://localhost.attacker.invalid/db",
    "postgres://127.0.0.1@remote.invalid/db",
    "postgres://10.0.0.2/db",
  ]) {
    assert.equal(inspectLocalEndpoint(value, "postgres").status, "not_probed");
  }
  assert.deepEqual(
    inspectLocalEndpoint(
      "postgres://user:secret@127.0.0.1:15432/db",
      "postgres",
    ),
    { status: "local", host: "127.0.0.1", port: 15432 },
  );
  assert.equal(
    inspectLocalEndpoint("https://localhost", "postgres").status,
    "invalid",
  );
});

test("key diagnostics check format/version and independence without exposing material", () => {
  const secret = "a".repeat(64);
  const result = inspectKeyConfiguration({
    MFA_ENCRYPTION_KEY: secret,
    SECRETS_MASTER_KEY: secret,
    MFA_ENCRYPTION_KEY_VERSION: "1",
    SECRETS_MASTER_KEY_VERSION: "not-an-integer",
  });
  assert.equal(
    result.find((c) => c.id === "independent-key-material").status,
    "invalid",
  );
  assert.equal(
    result.find((c) => c.id === "SECRETS_MASTER_KEY_VERSION").status,
    "missing_or_invalid",
  );
  assert.ok(!JSON.stringify(result).includes(secret));
  assert.ok(!JSON.stringify(result).includes("not-an-integer"));
});
