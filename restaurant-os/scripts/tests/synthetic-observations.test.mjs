import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateSyntheticLogs,
  selectSyntheticDeployment,
} from "../lib/synthetic-observations.mjs";
const now = Date.parse("2026-10-14T20:00:00.000Z");
const completion = (minutes, overrides = {}) =>
  JSON.stringify({
    timestamp: new Date(now - minutes * 60_000).toISOString(),
    message: JSON.stringify({
      event: "synthetic_monitor_completed",
      status: "HEALTHY",
      observedAt: new Date(now - minutes * 60_000).toISOString(),
      recovered: false,
      durationMs: 300,
      ...overrides,
    }),
  });
test("two distinct recent successes pass", () => {
  const result = evaluateSyntheticLogs(
    [completion(20), completion(5)].join("\n"),
    now,
  );
  assert.match(result.status, /^VERIFIED/u);
  assert.equal(result.observations.length, 2);
});
test("duplicate delivery is one attempt, not two", () => {
  const result = evaluateSyntheticLogs(
    [completion(5), completion(5)].join("\n"),
    now,
  );
  assert.equal(result.status, "INCOMPLETE");
  assert.equal(result.duplicateObservations, 1);
});
test("same attempt with another log timestamp still counts once", () => {
  const duplicate = JSON.parse(completion(5));
  duplicate.timestamp = new Date(now - 1_000).toISOString();
  assert.equal(
    evaluateSyntheticLogs(
      [completion(5), JSON.stringify(duplicate)].join("\n"),
      now,
    ).status,
    "INCOMPLETE",
  );
});
for (const minutes of [-1, 30, 120])
  test(`future or old completion ${minutes} cannot certify`, () =>
    assert.equal(
      evaluateSyntheticLogs(
        [completion(minutes), completion(5)].join("\n"),
        now,
      ).status,
      "INCOMPLETE",
    ));
test("later failure blocks earlier healthy pair", () => {
  const failure = JSON.stringify({
    timestamp: new Date(now - 1_000).toISOString(),
    message: JSON.stringify({
      event: "synthetic_monitor_failed",
      code: "MONITOR_FAILED",
    }),
  });
  assert.equal(
    evaluateSyntheticLogs(
      [completion(20), completion(5), failure].join("\n"),
      now,
    ).status,
    "INCOMPLETE",
  );
});
test("malformed/future observations cannot be ignored to certify older pair", () => {
  const result = evaluateSyntheticLogs(
    [completion(20), completion(5), completion(0, { observedAt: "bad" })].join(
      "\n",
    ),
    now,
  );
  assert.equal(result.status, "INCOMPLETE");
  assert.equal(result.validationIssues.length, 1);
});
test("failure and success at same time retain failure last", () => {
  const failure = completion(5, { event: "synthetic_monitor_failed" });
  assert.equal(
    evaluateSyntheticLogs(
      [completion(20), failure, completion(5)].join("\n"),
      now,
    ).status,
    "INCOMPLETE",
  );
});
test("healthy completion requires producer timestamp", () =>
  assert.equal(
    evaluateSyntheticLogs(
      [completion(20), completion(5, { observedAt: undefined })].join("\n"),
      now,
    ).status,
    "INCOMPLETE",
  ));
const deployment = () => ({
  serviceInstance: {
    serviceId: "f934e2fb-b7ef-4369-8bb6-efb49593aceb",
    serviceName: "synthetic-monitor",
    activeDeployments: [
      {
        id: "0be75be5-3e44-4023-9743-c96c695a2d57",
        projectId: "e479532f-934b-48c4-a03b-e4fb52b685e2",
        environmentId: "462e1f50-6a07-4673-8e63-d3251d91eb78",
        serviceId: "f934e2fb-b7ef-4369-8bb6-efb49593aceb",
        status: "SUCCESS",
        meta: {
          commitHash: "a".repeat(40),
          imageDigest: "sha256:" + "b".repeat(64),
          cronSchedule: "*/15 * * * *",
        },
      },
    ],
  },
});
test("explicit deployment and image pins accepted", () => {
  const fixture = deployment();
  const active = fixture.serviceInstance.activeDeployments[0];
  assert.equal(
    selectSyntheticDeployment(fixture, {
      id: active.id,
      imageDigest: active.meta.imageDigest,
    }).id,
    active.id,
  );
});
for (const [name, mutate] of [
  [
    "multiple active",
    (x) =>
      x.serviceInstance.activeDeployments.push(
        structuredClone(x.serviceInstance.activeDeployments[0]),
      ),
  ],
  [
    "failed active",
    (x) => (x.serviceInstance.activeDeployments[0].status = "FAILED"),
  ],
  [
    "other project",
    (x) => (x.serviceInstance.activeDeployments[0].projectId = "other"),
  ],
  [
    "missing image",
    (x) => delete x.serviceInstance.activeDeployments[0].meta.imageDigest,
  ],
])
  test(`selection rejects ${name}`, () => {
    const fixture = deployment();
    mutate(fixture);
    assert.throws(() => selectSyntheticDeployment(fixture));
  });
test("wrong explicit deployment or image refuses historical substitution", () => {
  assert.throws(() => selectSyntheticDeployment(deployment(), { id: "other" }));
  assert.throws(() =>
    selectSyntheticDeployment(deployment(), {
      imageDigest: "sha256:" + "c".repeat(64),
    }),
  );
});
