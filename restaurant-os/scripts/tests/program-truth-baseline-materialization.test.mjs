import assert from "node:assert/strict";
import test from "node:test";

import {
  baselineFetchArgs,
  materializeProgramTruthBaseline,
} from "../materialize-program-truth-baseline.mjs";

const BASELINE = "c716d86b08271df52bab24dd3081836ee3317dc5";
const document = (baseline = BASELINE) =>
  `# Estado atual\n\n\`\`\`yaml\nbaseline_sha: ${baseline}\n\`\`\`\n`;

test("checkout raso materializa somente o SHA exato e depois deixa a ancestralidade para o gate", () => {
  let present = false;
  let fetched = null;

  const result = materializeProgramTruthBaseline({
    currentState: document(),
    hasCommit: (sha) => sha === BASELINE && present,
    fetchCommit: (sha) => {
      fetched = sha;
      present = true;
      return { ok: true };
    },
  });

  assert.equal(fetched, BASELINE);
  assert.deepEqual(result, { status: "FETCHED", baseline: BASELINE });
  assert.deepEqual(baselineFetchArgs(BASELINE), [
    "fetch",
    "--no-write-fetch-head",
    "--no-tags",
    "--no-recurse-submodules",
    "--depth=1",
    "origin",
    BASELINE,
  ]);
});

test("baseline malformado nunca vira argumento de git fetch", () => {
  let fetched = false;
  const result = materializeProgramTruthBaseline({
    currentState: document("--upload-pack=malicioso"),
    hasCommit: () => false,
    fetchCommit: () => {
      fetched = true;
      return { ok: true };
    },
  });

  assert.equal(fetched, false);
  assert.equal(result.status, "INVALID");
  assert.throws(
    () => baselineFetchArgs("--upload-pack=malicioso"),
    /40 caracteres hexadecimais/u,
  );
});

test("falha ao buscar o objeto nao fabrica PASS e permanece indisponivel", () => {
  const warnings = [];
  const result = materializeProgramTruthBaseline({
    currentState: document(),
    hasCommit: () => false,
    fetchCommit: () => ({ ok: false }),
    warn: (message) => warnings.push(message),
  });

  assert.deepEqual(result, { status: "UNAVAILABLE", baseline: BASELINE });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /fail-closed/u);
});
