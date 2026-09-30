import assert from "node:assert/strict";
import test from "node:test";
import { distanceKm, sortBranches } from "./branches.ts";
import type { StoreBranchSummary } from "../public-response-schemas";
const branch = (slug: string, latitude?: number): StoreBranchSummary => ({ slug, label: slug, name: slug, addressLabel: null, open: true, reason: null, nextOpenAt: null, closesAt: null, prepMinutes: { min: 20, max: 40 }, latitude, longitude: latitude === undefined ? undefined : 0 });
test("known great-circle distance and absent coordinates never become a made-up proximity", () => {
  assert.ok(Math.abs(distanceKm({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 }) - 111.195) < .01);
  const branches = [branch("z-sem-coordenada"), branch("a-longe", 2), branch("b-perto", 1), branch("atual", 3)];
  assert.deepEqual(sortBranches(branches, "atual", { latitude: 0, longitude: 0 }).map((item) => item.slug), ["atual", "b-perto", "a-longe", "z-sem-coordenada"]);
  assert.deepEqual(sortBranches(branches, "atual", null).map((item) => item.slug), ["atual", "a-longe", "b-perto", "z-sem-coordenada"]);
  assert.equal(branches[0].slug, "z-sem-coordenada");
});
