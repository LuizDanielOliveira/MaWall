import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { localKafkaTopics, prepareLocalKafka } from "../dev-kafka.mjs";

function dockerFixture({ ready = true, omitTopic = false } = {}) {
  const calls = [];
  const persisted = new Set(["orders.v1"]);
  return {
    calls,
    persisted,
    async run(args) {
      calls.push(args);
      if (args.includes("up") && !ready) throw new Error("broker unhealthy");
      if (args.includes("create")) {
        assert.ok(args.includes("--if-not-exists"));
        for (const topic of localKafkaTopics) {
          if (!omitTopic || topic !== "cash.v1") persisted.add(topic);
        }
      }
      return {
        stdout: args.includes("list")
          ? JSON.stringify([...persisted].map((name) => ({ name })))
          : "OK",
      };
    },
  };
}

test("starts only the optional broker, awaits readiness, provisions and verifies all topics", async () => {
  const fixture = dockerFixture();
  const messages = [];
  await prepareLocalKafka({
    run: fixture.run,
    log: (line) => messages.push(line),
  });
  assert.deepEqual(fixture.calls[0], [
    "info",
    "--format",
    "{{.ServerVersion}}",
  ]);
  assert.deepEqual(fixture.calls[1], [
    "compose",
    "--file",
    "docker-compose.yml",
    "--profile",
    "kafka",
    "up",
    "-d",
    "--wait",
    "--wait-timeout",
    "120",
    "kafka",
  ]);
  assert.ok(fixture.calls[2].includes("create"));
  assert.ok(fixture.calls[3].includes("list"));
  for (const command of fixture.calls.slice(2)) {
    assert.ok(command.includes("brokers=127.0.0.1:19092"));
    assert.ok(command.includes("-T"));
  }
  assert.equal(fixture.persisted.size, 9);
  assert.ok(
    messages.some((message) => message.includes("9 topicos confirmados")),
  );
});

test("reruns preserve existing topics and idempotently provision the same catalog", async () => {
  const fixture = dockerFixture();
  const run = { run: fixture.run, log() {} };
  await prepareLocalKafka(run);
  const first = [...fixture.persisted];
  await prepareLocalKafka(run);
  assert.deepEqual([...fixture.persisted], first);
  assert.equal(
    fixture.calls.filter((args) => args.includes("delete")).length,
    0,
  );
});

test("Docker failure provides the Desktop recovery instruction before any compose mutation", async () => {
  let calls = 0;
  await assert.rejects(
    prepareLocalKafka({
      run: async () => {
        calls += 1;
        throw new Error("ENOENT");
      },
      log() {},
    }),
    /Abra o Docker Desktop/,
  );
  assert.equal(calls, 1);
});

test("an unhealthy broker never attempts topic provisioning or reports ready", async () => {
  const fixture = dockerFixture({ ready: false });
  const messages = [];
  await assert.rejects(
    prepareLocalKafka({ run: fixture.run, log: (line) => messages.push(line) }),
    /unhealthy/,
  );
  assert.equal(fixture.calls.length, 2);
  assert.equal(
    messages.some((line) => line.includes("Pronto:")),
    false,
  );
});

test("missing topics fail readiness even when rpk create returned success", async () => {
  const fixture = dockerFixture({ omitTopic: true });
  await assert.rejects(
    prepareLocalKafka({ run: fixture.run, log() {} }),
    /cash\.v1/,
  );
});

test("local catalog remains in sync with the repository broker deployment proof", async () => {
  const proof = await readFile(
    new URL("../prove-redpanda-deploy.mjs", import.meta.url),
    "utf8",
  );
  const expected = proof.match(/const expectedTopics = (\[[\s\S]*?\]);/)[1];
  assert.deepEqual(
    localKafkaTopics,
    JSON.parse(expected.replace(/,\s*]/, "]")),
  );
});
