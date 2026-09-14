import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

const repositoryRoot = new URL("../../../", import.meta.url);
const readText = async (url) =>
  (await readFile(url, "utf8")).replace(/\r\n?/gu, "\n");
const ci = await readText(new URL(".github/workflows/ci.yml", repositoryRoot));
const security = await readText(
  new URL(".github/workflows/security.yml", repositoryRoot),
);
const artifactManifestProducer = await readText(
  new URL(
    "restaurant-os/scripts/create-go-workflow-artifact-manifest.mjs",
    repositoryRoot,
  ),
);
const promotionGate = await readText(
  new URL("restaurant-os/scripts/lib/go-promotion-gate.mjs", repositoryRoot),
);
const promotionRunbook = await readText(
  new URL("restaurant-os/docs/runbooks/go-promotion.md", repositoryRoot),
);

test("supplemental Semgrep cannot substitute mandatory CodeQL or erase skipped security jobs", () => {
  assert.match(
    promotionGate,
    /const SECURITY_JOB_NAMES = Object\.freeze\(\[[\s\S]*?"CodeQL JavaScript and TypeScript"/u,
  );
  assert.match(
    promotionGate,
    /identity\.kind === "security" &&\s+jobs\.some\(\(job\) => job\.conclusion === "skipped"\)/u,
  );
  assert.match(promotionGate, /GITHUB_SECURITY_JOB_SKIPPED/u);
  assert.match(promotionRunbook, /informativo \*\*não substitui CodeQL\*\*/u);
  assert.match(
    security,
    /node restaurant-os\/scripts\/summarize-semgrep-registry\.mjs/u,
  );
  assert.doesNotMatch(
    security,
    /equivalentTo:\s*"codeql-javascript-typescript"/u,
  );
});

test("the verifier and runbook pin the exact modified security workflow", async () => {
  const verifier = await readText(
    new URL("restaurant-os/scripts/lib/go-promotion-git.mjs", repositoryRoot),
  );
  const digest = createHash("sha256").update(security).digest("hex");
  assert.ok(verifier.includes(`"sha256:${digest}"`));
  assert.ok(promotionRunbook.includes(`\`${digest}\``));
});

test("CI and security execute and attest the canonical event candidate SHA", () => {
  for (const workflow of [ci, security]) {
    assert.match(
      workflow,
      /^env:\n  CANDIDATE_SHA: \$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.event\.merge_group\.head_sha \|\| github\.sha \}\}$/mu,
    );
    assert.equal([...workflow.matchAll(/github\.sha/gu)].length, 1);
    const checkoutCount = [...workflow.matchAll(/uses: actions\/checkout@/gu)]
      .length;
    const candidateRefCount = [
      ...workflow.matchAll(/^ {10}ref: \$\{\{ env\.CANDIDATE_SHA \}\}$/gmu),
    ].length;
    assert.ok(checkoutCount > 0);
    assert.equal(candidateRefCount, checkoutCount);
    assert.doesNotMatch(workflow, /--candidate-sha=\$\{\{ github\.sha \}\}/u);
  }
  assert.doesNotMatch(ci, /APP_GIT_SHA: \$\{\{ github\.sha \}\}/u);
  assert.doesNotMatch(ci, /--expected-source-sha=\$\{\{ github\.sha \}\}/u);
  assert.match(
    ci,
    /name: Checkout enough history for deterministic path routing[\s\S]*?ref: \$\{\{ env\.CANDIDATE_SHA \}\}[\s\S]*?name: Materialize the exact comparison base without changing HEAD[\s\S]*?git fetch --no-tags --depth=1 origin "\$BASE_SHA"[\s\S]*?git cat-file -e "\$\{BASE_SHA\}\^\{commit\}"/u,
  );
  assert.equal(
    [...ci.matchAll(/--candidate-sha=\$\{\{ env\.CANDIDATE_SHA \}\}/gu)].length,
    3,
  );
  assert.equal(
    [...security.matchAll(/--candidate-sha=\$\{\{ env\.CANDIDATE_SHA \}\}/gu)]
      .length,
    2,
  );
  assert.equal(
    [
      ...ci.matchAll(
        /--run-id=\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}-\$\{\{ env\.CANDIDATE_SHA \}\}/gu,
      ),
    ].length,
    2,
  );
  assert.match(
    ci,
    /name: Run deterministic browser-quality shard\n {8}env:\n {10}BROWSER_QUALITY_SOURCE_SHA: \$\{\{ env\.CANDIDATE_SHA \}\}/u,
  );
});

test("Chromium shard artifacts are bound to the exact run attempt", () => {
  assert.match(
    ci,
    /name: web-browser-quality-evidence-\$\{\{ matrix\.theme \}\}-\$\{\{ matrix\.shard \}\}-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/u,
  );
  assert.doesNotMatch(
    ci,
    /name: web-browser-quality-evidence-\$\{\{ matrix\.theme \}\}-\$\{\{ matrix\.shard \}\}\s*$/mu,
  );
  assert.match(
    ci,
    /--artifact-type=browser-quality-shard[\s\S]*--candidate-sha=\$\{\{ env\.CANDIDATE_SHA \}\}[\s\S]*--run-attempt=\$\{\{ github\.run_attempt \}\}/u,
  );
  assert.match(ci, /--artifact-type=browser-quality-aggregate/u);
  assert.match(ci, /if-no-files-found: error/u);
});

test("web dist is staged with exact release identity and its sidecar is never served", () => {
  assert.match(ci, /^ {10}APP_GIT_SHA: \$\{\{ env\.CANDIDATE_SHA \}\}$/mu);
  assert.match(ci, /^ {10}RELEASE_CANDIDATE: "true"$/mu);
  assert.match(ci, /--artifact-type=web-dist/u);
  assert.match(ci, /^ {10}path: restaurant-os\/go-artifacts\/web-dist$/mu);
  assert.equal(
    [...ci.matchAll(/rm -- apps\/web\/dist\/go-artifact-manifest\.json/gu)]
      .length,
    2,
  );
});

test("security artifacts are bound to the exact run attempt", () => {
  assert.match(
    security,
    /artifact-name: restaurant-os-sbom-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}\.spdx\.json/u,
  );
  assert.match(
    security,
    /name: restaurant-os-zap-baseline-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/u,
  );
  assert.doesNotMatch(
    security,
    /artifact-name: restaurant-os-sbom\.spdx\.json/u,
  );
  assert.doesNotMatch(security, /name: restaurant-os-zap-baseline\s*$/mu);
  assert.match(
    security,
    /artifact_name: restaurant-os-zap-raw-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/u,
  );
  assert.match(security, /--artifact-type=spdx-sbom/u);
  assert.match(security, /--artifact-type=zap-baseline/u);
  assert.match(security, /^ {10}upload-artifact: false$/mu);
  assert.match(
    security,
    /actions\/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02/u,
  );
});

test("security producer retains every ZAP finding and blocks Critical/High semantically", () => {
  assert.doesNotMatch(security, /dast_target/u);
  assert.match(
    security,
    /^ {10}target: https:\/\/restaurant-os\.up\.railway\.app$/mu,
  );
  assert.match(security, /^ {10}fail_action: false$/mu);
  assert.match(
    security,
    /^ {10}docker_name: ghcr\.io\/zaproxy\/zaproxy:stable@sha256:c558ee87358911ab17278c70991e856f57793e115d9cd0f88ca475cf82907a1a$/mu,
  );
  assert.doesNotMatch(security, /cmd_options:\s*-I/u);
  assert.match(
    security,
    /name: Stage, bind and enforce the ZAP severity policy/u,
  );
  assert.match(
    artifactManifestProducer,
    /if \(risks\.high !== 0 \|\| risks\.critical !== 0\) \{/u,
  );
  assert.match(artifactManifestProducer, /GO_ARTIFACT_ZAP_BLOCKING_ALERT/u);
});
