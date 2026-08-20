import { env } from "cloudflare:workers";
import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

import {
  HEARTBEAT_AUTHORITY_VERSION,
  HEARTBEAT_ORDERING_STATUS,
  heartbeatStreamId,
} from "../src/heartbeat-authority-contract.mjs";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const START = Date.parse("2026-08-20T12:00:00.000Z");

describe.sequential(
  "SyntheticHeartbeatAuthority in the Workers runtime",
  () => {
    beforeEach(async () => {
      // The v4 pool keeps the same named Durable Objects for this file. Reset only
      // the application row through the test harness; production exposes no reset
      // RPC and the schema/migration remain intact for every case.
      for (const environment of ["production", "staging"]) {
        const stub = env.SYNTHETIC_HEARTBEAT_AUTHORITY.getByName(
          heartbeatStreamId(environment),
        );
        await runInDurableObject(stub, (_instance, state) => {
          state.storage.sql.exec("DELETE FROM heartbeat_state");
        });
        await evictDurableObject(stub);
      }
    });

    it("serializes concurrent duplicate, conflict, regression and newer arrivals", async () => {
      const streamId = heartbeatStreamId("production");
      const first = command("production", START);

      const duplicateRace = await Promise.all(
        Array.from({ length: 32 }, () =>
          env.SYNTHETIC_HEARTBEAT_AUTHORITY.getByName(streamId).acceptHeartbeat(
            first,
          ),
        ),
      );
      expect(count(duplicateRace, "accepted")).toBe(1);
      expect(count(duplicateRace, "duplicate")).toBe(31);
      expect(
        new Set(duplicateRace.map((value) => value.heartbeat.sequence)),
      ).toEqual(new Set([1]));

      const conflictAt = START + 1_000;
      const conflictRace = await Promise.all([
        env.SYNTHETIC_HEARTBEAT_AUTHORITY.getByName(streamId).acceptHeartbeat(
          command("production", conflictAt),
        ),
        env.SYNTHETIC_HEARTBEAT_AUTHORITY.getByName(streamId).acceptHeartbeat(
          command("production", conflictAt, {
            status: "failed",
            code: "TRACKING_FAILED",
            stage: "tracking",
          }),
        ),
      ]);
      expect(count(conflictRace, "accepted")).toBe(1);
      expect(count(conflictRace, "conflict")).toBe(1);

      const regressed = await env.SYNTHETIC_HEARTBEAT_AUTHORITY.getByName(
        streamId,
      ).acceptHeartbeat(command("production", START - 1));
      expect(regressed.disposition).toBe("regressed");
      expect(regressed.heartbeat.sequence).toBe(2);

      const newerRace = await Promise.all([
        env.SYNTHETIC_HEARTBEAT_AUTHORITY.getByName(streamId).acceptHeartbeat(
          command("production", START + 3_000),
        ),
        env.SYNTHETIC_HEARTBEAT_AUTHORITY.getByName(streamId).acceptHeartbeat(
          command("production", START + 2_000),
        ),
      ]);
      expect(count(newerRace, "accepted")).toBeGreaterThanOrEqual(1);
      const current =
        await env.SYNTHETIC_HEARTBEAT_AUTHORITY.getByName(streamId).getCurrent(
          streamId,
        );
      expect(current.observedAt).toBe(new Date(START + 3_000).toISOString());
      expect(current.orderingStatus).toBe(HEARTBEAT_ORDERING_STATUS);
    });

    it("persists the accepted heartbeat before RPC resolves and survives eviction", async () => {
      const streamId = heartbeatStreamId("production");
      const stub = env.SYNTHETIC_HEARTBEAT_AUTHORITY.getByName(streamId);
      const accepted = await stub.acceptHeartbeat(command("production", START));
      expect(accepted.disposition).toBe("accepted");

      await evictDurableObject(stub);

      const recreated = env.SYNTHETIC_HEARTBEAT_AUTHORITY.getByName(streamId);
      const persisted = await recreated.getCurrent(streamId);
      expect(persisted).toEqual(accepted.heartbeat);
      expect(
        (await recreated.acceptHeartbeat(command("production", START)))
          .disposition,
      ).toBe("duplicate");
      expect(
        (await recreated.acceptHeartbeat(command("production", START - 1)))
          .disposition,
      ).toBe("regressed");
    });

    it("uses one SQLite authority per environment stream and applies schema v1", async () => {
      const production = heartbeatStreamId("production");
      const staging = heartbeatStreamId("staging");
      const productionStub =
        env.SYNTHETIC_HEARTBEAT_AUTHORITY.getByName(production);
      const stagingStub = env.SYNTHETIC_HEARTBEAT_AUTHORITY.getByName(staging);

      await Promise.all([
        productionStub.acceptHeartbeat(command("production", START)),
        stagingStub.acceptHeartbeat(command("staging", START)),
      ]);
      expect((await productionStub.getCurrent(production)).sequence).toBe(1);
      expect((await stagingStub.getCurrent(staging)).sequence).toBe(1);

      await runInDurableObject(productionStub, async (_instance, state) => {
        expect(
          state.storage.sql
            .exec("SELECT version FROM _sql_schema_migrations")
            .one().version,
        ).toBe(HEARTBEAT_AUTHORITY_VERSION);
        expect(
          state.storage.sql
            .exec("SELECT COUNT(*) AS count FROM heartbeat_state")
            .one().count,
        ).toBe(1);
      });

      await runInDurableObject(productionStub, (instance) => {
        expect(() =>
          instance.acceptHeartbeat(command("staging", START + 1_000)),
        ).toThrow(/HEARTBEAT_AUTHORITY_COMMAND_INVALID/u);
      });
    });
  },
);

function command(environment, observedAtMs, overrides = {}) {
  const streamId = heartbeatStreamId(environment);
  const observedAt = new Date(observedAtMs).toISOString();
  const status = overrides.status ?? "healthy";
  return {
    version: HEARTBEAT_AUTHORITY_VERSION,
    streamId,
    receivedAt: new Date(observedAtMs + 100).toISOString(),
    heartbeat: {
      source: "synthetic-monitor",
      environment,
      observedAt,
      status,
      releaseSha: SHA,
      code: status === "failed" ? overrides.code : null,
      stage: overrides.stage ?? null,
    },
  };
}

function count(results, disposition) {
  return results.filter((result) => result.disposition === disposition).length;
}
