import assert from "node:assert/strict";
import test from "node:test";
import {
  deriveFloorMapAuthorityState,
  parseActiveFloorMap,
  resolveWritableFloorMap,
} from "./floor-map-authority.ts";

const map = {
  id: "map-1",
  tenantId: "tenant-1",
  branchId: "branch-1",
  name: "Salao",
  version: 7,
  isActive: true,
  data: {},
  createdAt: "2026-08-13T00:00:00.000Z",
  updatedAt: "2026-08-13T00:00:00.000Z",
};

test("active floor-map rejects syntactically valid but malformed payloads", () => {
  assert.equal(parseActiveFloorMap(map), map);
  for (const payload of [
    null,
    {},
    { ...map, id: "" },
    { ...map, version: "7" },
    { ...map, data: [] },
    { ...map, objects: {} },
  ]) {
    assert.throws(() => parseActiveFloorMap(payload), (error) => {
      assert.equal(error.kind, "malformed");
      assert.equal(error.status, 200);
      return true;
    });
  }

  let malformedError;
  try {
    parseActiveFloorMap({ ok: true });
  } catch (error) {
    malformedError = error;
  }
  assert.equal(
    deriveFloorMapAuthorityState({
      signal: { isError: true, error: malformedError },
      hasData: false,
      online: true,
    }),
    "unavailable",
  );
});

test("active floor-map HTTP matrix distinguishes absence from outages", () => {
  const classify = (error, hasData = false) =>
    deriveFloorMapAuthorityState({
      signal: { isError: true, error, dataUpdatedAt: hasData ? 1_000 : 0 },
      hasData,
      online: true,
      now: 2_000,
    });

  assert.equal(classify({ status: 404, kind: "validation" }), "known-missing");
  assert.equal(
    classify({ status: 404, kind: "validation" }, true),
    "known-missing",
  );
  assert.equal(classify({ status: 400, kind: "validation" }), "failed");
  // 403 e veredito de permissao, com estado proprio (sem "tentar de novo").
  assert.equal(classify({ status: 403, kind: "permission" }), "forbidden");
  assert.equal(classify({ status: 409, kind: "conflict" }, true), "failed");
  for (const error of [
    { status: 500, kind: "unavailable" },
    { status: 0, kind: "timeout" },
    { status: 502, kind: "malformed" },
  ]) {
    assert.equal(classify(error), "unavailable");
    assert.equal(classify(error, true), "stale-refetch");
  }
});

test("only known-missing may create a floor map", async () => {
  let creates = 0;
  const create = async () => {
    creates += 1;
    return map;
  };

  assert.equal(
    await resolveWritableFloorMap({ state: "ready", activeMap: map, create }),
    map,
  );
  assert.equal(creates, 0);
  assert.equal(
    await resolveWritableFloorMap({
      state: "known-missing",
      activeMap: null,
      create,
    }),
    map,
  );
  assert.equal(creates, 1);

  for (const state of [
    "initial-loading",
    "stale-refetch",
    "offline-stale",
    "failed",
    "unavailable",
  ]) {
    await assert.rejects(
      resolveWritableFloorMap({ state, activeMap: null, create }),
      new RegExp(`floor_map_authority_${state}`),
    );
  }
  assert.equal(creates, 1);
});

test("fault injection blocks map, table and layout writes after read failures", async () => {
  for (const state of ["stale-refetch", "failed", "unavailable"]) {
    const calls = { map: 0, table: 0, layout: 0 };
    await assert.rejects(async () => {
      await resolveWritableFloorMap({
        state,
        activeMap: null,
        create: async () => {
          calls.map += 1;
          return map;
        },
      });
      calls.table += 1;
      calls.layout += 1;
    });
    assert.deepEqual(calls, { map: 0, table: 0, layout: 0 }, state);
  }
});
