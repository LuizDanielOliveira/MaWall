import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildIntegrationConnectionPayload,
  canRunIntegrationOperations,
  isIntegrationDataStale,
} from "./integration-ui.js";

const base = {
  provider: "fixture-br-pos",
  displayName: " Fixture de homologação ",
  externalAccountRef: "",
  secret: "",
  sourceRef: "",
  clientId: "",
  documentIds: "",
};

test("keeps Nuvem Fiscal sandbox-only and sends only the scoped opaque handle to connection creation", () => {
  const plaintext = "client-secret-never-persisted-by-the-browser";
  const payload = buildIntegrationConnectionPayload({
    ...base,
    provider: "nuvem-fiscal",
    displayName: " Fiscal ",
    secret: plaintext,
    clientId: " sandbox-client ",
    documentIds: "nfce-1\nnfce-2, nfce-3",
  }, "scoped:v2:tenant-branch-provider:opaque-ciphertext");
  assert.deepEqual(payload, {
    provider: "nuvem-fiscal",
    displayName: "Fiscal",
    mode: "SHADOW_READ_ONLY",
    secretRef: "scoped:v2:tenant-branch-provider:opaque-ciphertext",
    config: {
      environment: "sandbox",
      clientId: "sandbox-client",
      documentIds: ["nfce-1", "nfce-2", "nfce-3"],
    },
  });
  assert.equal(JSON.stringify(payload).includes(plaintext), false);
  assert.equal(JSON.stringify(payload.config).includes("secret"), false);
});

test("passes a CSV source reference without pretending to upload a local file", () => {
  assert.deepEqual(buildIntegrationConnectionPayload({ ...base, provider: "csv-br-pos", sourceRef: " storage://catalog.csv " }), {
    provider: "csv-br-pos",
    displayName: "Fixture de homologação",
    mode: "SHADOW_READ_ONLY",
    config: { sourceRef: "storage://catalog.csv" },
  });
});

test("treats absent, invalid and older integration readings as stale", () => {
  const now = Date.parse("2026-07-14T12:00:00.000Z");
  assert.equal(isIntegrationDataStale(null, now), true);
  assert.equal(isIntegrationDataStale("invalid", now), true);
  assert.equal(isIntegrationDataStale("2026-07-13T11:59:59.000Z", now), true);
  assert.equal(isIntegrationDataStale("2026-07-14T11:00:00.000Z", now), false);
});

test("blocks provider operations after pause or disconnect", () => {
  assert.equal(canRunIntegrationOperations("ACTIVE"), true);
  assert.equal(canRunIntegrationOperations("DEGRADED"), true);
  assert.equal(canRunIntegrationOperations("DRAFT"), false);
  assert.equal(canRunIntegrationOperations("PAUSED"), false);
  assert.equal(canRunIntegrationOperations("DISCONNECTED"), false);
});

test("the credential wizard clears plaintext even when registration or creation fails", () => {
  const component = readFileSync(new URL("../components/integrations/IntegrationCenter.tsx", import.meta.url), "utf8");
  assert.match(component, /finally\s*{\s*setDraft\(\(current\) => \(\{ \.\.\.current, secret: "" \}\)\);\s*}/);
  assert.match(component, /type="password"/);
  assert.doesNotMatch(component, /console\.(?:log|info|warn|error)/);
});
