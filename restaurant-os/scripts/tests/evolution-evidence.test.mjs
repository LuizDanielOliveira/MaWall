import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  writeFile,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  collectEvolutionEvidence,
  hashEvidenceFile,
  validateEvolutionPlan,
} from "../lib/evolution-evidence.mjs";

const original = JSON.parse(
  await readFile(
    new URL("../../docs/agency-evolution/execution.json", import.meta.url),
    "utf8",
  ),
);
test("inventory detects changed/deleted proof and source without certifying prior tests", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "mawall-evidence-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "source.ts"), "original");
  await writeFile(join(root, "proof.log"), "passed on older source");
  const plan = structuredClone(original);
  for (const item of [
    ...plan.fixes,
    ...plan.opportunities,
    ...plan.additionalScope,
  ]) {
    item.status = "pendente";
    item.evidence = [];
    item.limits = [];
  }
  plan.fixes[0].status = "validado_local";
  plan.fixes[0].evidence = ["proof.log"];
  const input = {
    root,
    plan,
    head: plan.baseline,
    branch: "test",
    dirty: true,
    sourcePaths: ["source.ts"],
  };
  const first = await collectEvolutionEvidence(input);
  await writeFile(join(root, "source.ts"), "changed");
  await writeFile(join(root, "proof.log"), "changed proof");
  const second = await collectEvolutionEvidence({ ...input, previous: first });
  assert.equal(second.assurance, "INVENTORY_ONLY_NOT_RELEASE_ATTESTATION");
  assert.equal(second.observation.dirty, true);
  assert.equal(second.sincePreviousInventory.sourceChanged, true);
  assert.deepEqual(second.sincePreviousInventory.evidence.changed, [
    "proof.log",
  ]);
  assert.deepEqual(second.sincePreviousInventory.sources.changed, [
    "source.ts",
  ]);
  await rm(join(root, "proof.log"));
  await assert.rejects(collectEvolutionEvidence(input), { code: "ENOENT" });
  plan.fixes[0].evidence = [];
  assert.throws(() => validateEvolutionPlan(plan), /requires an evidence file/);
  plan.fixes[0].status = "pendente";
  plan.opportunities[49].number = 1;
  assert.throws(() => validateEvolutionPlan(plan), /unique/);
});

test("proof paths cannot import a file outside the checkout through traversal or junction", async (t) => {
  const parent = await mkdtemp(join(tmpdir(), "mawall-evidence-path-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, "checkout");
  const external = join(parent, "external");
  await mkdir(root);
  await mkdir(external);
  await writeFile(join(external, "private.txt"), "never included");
  await symlink(
    external,
    join(root, "escape"),
    process.platform === "win32" ? "junction" : "dir",
  );
  for (const path of [
    "../external/private.txt",
    "/absolute.txt",
    "C:/private.txt",
    "escape/private.txt",
  ])
    await assert.rejects(hashEvidenceFile(root, path));
});
