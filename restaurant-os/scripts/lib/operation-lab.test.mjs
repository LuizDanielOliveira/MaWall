import test from "node:test";
import assert from "node:assert/strict";
import {
  anonymousAttempt,
  compareAttempts,
  labSeed,
  SyntheticReceiptLedger,
} from "./operation-lab.mjs";

const environment = {
  browser: "Chromium 148.0.0.0",
  platform: "win32",
  architecture: "x64",
  node: "v22.23.4",
  viewport: { width: 1440, height: 1000 },
  sourceSha: "a".repeat(40),
  trackedPatchSha256: "b".repeat(64),
  build: { files: 20, sha256: "c".repeat(64) },
};

test("lost response and identical retry apply exactly one synthetic effect", () => {
  const ledger = new SyntheticReceiptLedger();
  const request = {
    key: "synthetic-key",
    body: '{"amount":10}',
    target: "one-order",
    makeReceipt: () => ({ status: "PENDING_REVIEW" }),
  };
  assert.equal(ledger.apply(request).replay, false);
  assert.equal(ledger.apply(request).replay, true);
  assert.deepEqual(ledger.evidence(), {
    requests: 2,
    effects: 1,
    distinctKeys: 1,
    distinctBodies: 1,
  });
  assert.throws(
    () => ledger.apply({ ...request, body: '{"amount":20}' }),
    /conflict/,
  );
  assert.throws(
    () => ledger.apply({ ...request, key: "different-key" }),
    /different command/,
  );
});

test("notebook is opt-in, completed and allowlisted; no typed data or names", () => {
  const meta = {
    scenario: "checkout",
    phase: "baseline",
    seed: "same-seed",
    environment,
  };
  const input = {
    consent: true,
    completed: true,
    outcome: "completed",
    help: "none",
    assistiveTechnology: "not-reported",
    durationMs: 1250,
    clicks: 4,
    keys: 6,
    wrongActivations: 0,
    recovery: "completed",
    name: "MUST NOT LEAVE",
    value: "MUST NOT LEAVE",
    payload: { phone: "MUST NOT LEAVE" },
  };
  assert.throws(() => anonymousAttempt({ ...input, consent: false }, meta));
  assert.throws(() => anonymousAttempt({ ...input, completed: false }, meta));
  const output = anonymousAttempt(input, meta);
  assert.equal(JSON.stringify(output).includes("MUST NOT LEAVE"), false);
  assert.equal(output.durationMs, 1250);
  assert.throws(() =>
    anonymousAttempt({ ...input, wrongActivations: -1 }, meta),
  );
  assert.throws(() => anonymousAttempt({ ...input, outcome: "paid" }, meta));
  const injected = anonymousAttempt(input, {
    ...meta,
    environment: {
      ...environment,
      identity: "MUST NOT LEAVE",
      url: "https://secret.invalid",
      viewport: { ...environment.viewport, name: "MUST NOT LEAVE" },
      build: { ...environment.build, owner: "MUST NOT LEAVE" },
    },
  });
  assert.equal(JSON.stringify(injected).includes("MUST NOT LEAVE"), false);
  assert.equal(JSON.stringify(injected).includes("secret.invalid"), false);
  assert.throws(
    () => anonymousAttempt(input, { ...meta, environment: undefined }),
    /environment is required/,
  );
  assert.throws(
    () =>
      anonymousAttempt(input, {
        ...meta,
        environment: { ...environment, build: {} },
      }),
    /environment.build.files/,
  );
  assert.throws(
    () =>
      anonymousAttempt(input, {
        ...meta,
        environment: {
          ...environment,
          browser: "Person name https://secret.invalid",
        },
      }),
    /environment.browser/,
  );
});

test("seed and metadata cannot accept a path or participant free text", () => {
  assert.equal(labSeed("fixture-17_39"), "fixture-17_39");
  assert.throws(() => labSeed("../participant name"));
});

test("explicit anonymous pair reports differences without inventing efficacy", () => {
  const input = {
    consent: true,
    completed: true,
    outcome: "completed",
    help: "none",
    assistiveTechnology: "none",
    durationMs: 10000,
    clicks: 4,
    keys: 10,
    wrongActivations: 2,
    recovery: "completed",
  };
  const meta = {
    scenario: "checkout",
    phase: "baseline",
    seed: "same-seed",
    environment,
  };
  const baseline = anonymousAttempt(input, meta);
  const change = anonymousAttempt(
    { ...input, durationMs: 9000, wrongActivations: 1 },
    {
      ...meta,
      phase: "change",
      environment: {
        ...environment,
        build: { files: 21, sha256: "d".repeat(64) },
      },
    },
  );
  assert.equal(
    compareAttempts(baseline, change).deltaChangeMinusBaseline.durationMs,
    -1000,
  );
  assert.equal(compareAttempts(baseline, change).comparableEnvironment, true);
  assert.equal(compareAttempts(baseline, change).sameBuild, false);
  assert.equal(
    compareAttempts(baseline, {
      ...change,
      environment: { ...change.environment, platform: "darwin" },
    }).comparableEnvironment,
    false,
  );
  assert.throws(() =>
    compareAttempts(baseline, { ...change, seed: "different" }),
  );
  assert.throws(() => compareAttempts(baseline, { ...change, consent: false }));
  assert.throws(() => compareAttempts(change, baseline));
  assert.equal(
    JSON.stringify(
      compareAttempts(
        {
          ...baseline,
          environment: {
            ...baseline.environment,
            build: { ...baseline.environment.build, name: "MUST NOT LEAVE" },
          },
        },
        change,
      ),
    ).includes("MUST NOT LEAVE"),
    false,
  );
});
