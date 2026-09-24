import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { runLocalFleetSmoke } from "../lib/recovery-fleet-local.mjs";

function withEphemeralPassword(address) {
  const url = new URL(address);
  url.password = randomBytes(32).toString("hex");
  return url.href;
}

const safe = {
  redisTools: "/var/tmp/mawall-recovery-redis-00000000000000000000000000000000",
  databaseUrl: withEphemeralPassword(
    "postgresql://drill@127.0.0.1:54321/mawall_test_drill_00000000000000000000000000000000",
  ),
};

for (const value of [
  "/var/tmp",
  "/var/tmp/mawall-recovery-redis-../x",
  "/var/tmp/mawall-recovery-redis-00000000000000000000000000000000;id",
  "/tmp/mawall-recovery-redis-00000000000000000000000000000000",
]) {
  test(`refuses Redis tooling outside the owned path: ${value}`, async () => {
    await assert.rejects(
      runLocalFleetSmoke({ ...safe, redisTools: value }),
      /PRIVATE_REDIS_TOOLS_REQUIRED/,
    );
  });
}

for (const value of [
  "postgresql://drill@db.railway.internal:5432/mawall_test_drill_00000000000000000000000000000000",
  "postgresql://drill@127.0.0.1:54321/railway",
  "postgresql://drill@localhost:54321/mawall_test_drill_00000000000000000000000000000000",
  "postgresql://drill@127.0.0.1:54321/mawall_test_drill_",
  "postgresql://drill@127.0.0.1:54321/mawall_test_drill_00000000000000000000000000000000?host=remote.example",
  "https://drill@127.0.0.1:54321/mawall_test_drill_00000000000000000000000000000000",
  "postgresql://postgres@127.0.0.1:54321/mawall_test_drill_00000000000000000000000000000000",
  "postgresql://drill@127.0.0.1:5432/mawall_test_drill_00000000000000000000000000000000#extra",
].map(withEphemeralPassword)) {
  test(`refuses database target before loading dependencies: ${new URL(value).hostname}${new URL(value).pathname}`, async () => {
    await assert.rejects(
      runLocalFleetSmoke({ ...safe, databaseUrl: value }),
      /LOCAL_DATABASE_REQUIRED/,
    );
  });
}

test("refuses a loopback database without an ephemeral password", async () => {
  const url = new URL(safe.databaseUrl);
  url.password = "";
  await assert.rejects(
    runLocalFleetSmoke({ ...safe, databaseUrl: url.href }),
    /LOCAL_DATABASE_REQUIRED/,
  );
});
