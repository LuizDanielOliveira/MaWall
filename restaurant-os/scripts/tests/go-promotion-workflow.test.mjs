import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const workflow = await readFile(
  new URL("../../../.github/workflows/go-promotion.yml", import.meta.url),
  "utf8",
);

function step(name) {
  const marker = `      - name: ${name}`;
  const start = workflow.indexOf(marker);
  assert.notEqual(start, -1, `step ausente: ${name}`);
  const next = workflow.indexOf("\n      - name:", start + marker.length);
  return workflow.slice(start, next === -1 ? workflow.length : next);
}

test("promotion runner is manual, protected and serialized", () => {
  assert.match(workflow, /^on:\r?\n {2}workflow_dispatch:/mu);
  assert.doesNotMatch(
    workflow,
    /^ {2}(?:push|pull_request|merge_group|schedule|deployment_status):/mu,
  );
  for (const name of [
    "candidate_sha",
    "release_id",
    "request_key",
    "request_sha256",
  ]) {
    assert.match(
      workflow,
      new RegExp(
        `^ {6}${name}:\\r?\\n(?: {8}.+\\r?\\n)+? {8}required: true$`,
        "mu",
      ),
    );
  }
  assert.match(workflow, /^ {4}environment: go-promotion$/mu);
  assert.match(workflow, /^ {2}group: mawall-go-promotion$/mu);
  assert.match(workflow, /^ {2}cancel-in-progress: false$/mu);
  assert.match(workflow, /^ {2}id-token: write$/mu);
  assert.deepEqual(
    [...workflow.matchAll(/^ {2}([a-z-]+): write$/gmu)].map(
      (match) => match[1],
    ),
    ["id-token"],
  );
});

test("candidate and verifier use distinct exact-SHA credentialless checkouts", () => {
  const candidate = step("Checkout candidate without persisted credentials");
  const verifier = step(
    "Checkout pinned verifier without persisted credentials",
  );
  const pin = "actions/checkout@9c091bb21b7c1c1d1991bb908d89e4e9dddfe3e0";
  for (const block of [candidate, verifier]) {
    assert.equal(block.includes(pin), true);
    assert.match(block, /^ {10}persist-credentials: false$/mu);
    assert.match(block, /^ {10}submodules: false$/mu);
  }
  assert.match(candidate, /^ {10}fetch-depth: 1$/mu);
  assert.match(verifier, /^ {10}fetch-depth: 0$/mu);
  assert.match(candidate, /^ {10}path: candidate$/mu);
  assert.match(candidate, /^ {10}ref: \$\{\{ inputs\.candidate_sha \}\}$/mu);
  assert.doesNotMatch(
    candidate,
    /env:|secrets\.|ACTIONS_ID_TOKEN|AUTHORIZATION|RAILWAY|R2_/u,
  );
  assert.match(verifier, /^ {10}path: verifier$/mu);
  assert.match(
    verifier,
    /^ {10}ref: \$\{\{ vars\.GO_PROMOTION_VERIFIER_SHA \}\}$/mu,
  );
  const validation = step(
    "Validate immutable dispatch and verifier coordinates",
  );
  assert.equal(
    validation.includes('[[ "$VERIFIER_SHA" =~ ^[0-9a-f]{40}$ ]]'),
    true,
  );
  assert.equal(
    validation.includes(
      '[[ "$VERIFIER_REF" =~ ^refs/tags/go-promotion-verifier-[A-Za-z0-9][A-Za-z0-9._-]{0,79}$ ]]',
    ),
    true,
  );
  assert.equal(
    validation.includes('test "$CANDIDATE_SHA" != "$VERIFIER_SHA"'),
    true,
  );
  assert.equal(
    validation.includes('test "$DISPATCH_REF" = "$VERIFIER_REF"'),
    true,
  );
  assert.equal(
    validation.includes('test "$DISPATCH_SHA" = "$VERIFIER_SHA"'),
    true,
  );
  assert.equal(
    validation.includes('test "$WORKFLOW_SHA" = "$VERIFIER_SHA"'),
    true,
  );
  assert.equal(
    validation.includes(
      'test "$WORKFLOW_REF" = "$REPOSITORY/.github/workflows/go-promotion.yml@$VERIFIER_REF"',
    ),
    true,
  );
  assert.doesNotMatch(validation, /refs\/heads\/main/u);
  const checkoutValidation = step("Verify isolated checkout identities");
  assert.equal(
    checkoutValidation.includes(
      'GIT_NO_REPLACE_OBJECTS=1 git -C "$GITHUB_WORKSPACE/verifier" cat-file -e "$CANDIDATE_SHA^{commit}"',
    ),
    true,
  );
});

test("only trusted verifier code receives protected credentials", () => {
  const privileged = step(
    "Execute only the pinned verifier with protected credentials",
  );
  assert.match(
    privileged,
    /node "\$GITHUB_WORKSPACE\/verifier\/restaurant-os\/scripts\/run-go-promotion\.mjs"/u,
  );
  assert.doesNotMatch(privileged, /node .*candidate/u);
  for (const secret of [
    "GO_PROMOTION_GITHUB_READ_TOKEN",
    "GO_PROMOTION_R2_ACCESS_KEY_ID",
    "GO_PROMOTION_R2_SECRET_ACCESS_KEY",
    "GO_PROMOTION_RAILWAY_PRODUCTION_TOKEN",
    "GO_PROMOTION_RAILWAY_STAGING_TOKEN",
  ]) {
    assert.equal(privileged.includes(`secrets.${secret}`), true, secret);
  }
  assert.doesNotMatch(workflow, /PRIVATE_KEY|SIGNING_KEY_PEM/u);
  assert.doesNotMatch(candidateAndPreflight(), /\$\{\{\s*secrets\./u);
  assert.doesNotMatch(candidateAndPreflight(), /restaurant-os\/scripts/u);
});

test("toolchain, dependencies and Railway binary are supply-chain pinned", () => {
  assert.match(
    workflow,
    /pnpm\/action-setup@0977fd99725f1db4007ccb2928dbb4e90d06cc86/u,
  );
  assert.match(
    workflow,
    /actions\/setup-node@820762786026740c76f36085b0efc47a31fe5020/u,
  );
  assert.match(workflow, /^ {10}version: 11\.26\.0$/mu);
  assert.match(workflow, /^ {10}node-version: 22\.23\.2$/mu);
  const install = step(
    "Install verifier dependencies without lifecycle scripts",
  );
  assert.match(install, /^ {8}working-directory: verifier\/restaurant-os$/mu);
  assert.match(install, /--frozen-lockfile --ignore-scripts/u);
  const railway = step("Install checksum-pinned Railway reader");
  assert.match(railway, /GO_PROMOTION_RAILWAY_CLI_VERSION/u);
  assert.match(railway, /GO_PROMOTION_RAILWAY_CLI_SHA256/u);
  assert.match(railway, /sha256sum --check --strict/u);
  assert.match(railway, /test "\$\{entries\[0\]\}" = railway/u);
});

test("a fail-closed decision is always attempt-scoped and uploaded", () => {
  const seed = step("Seed fail-closed attempt decision");
  assert.equal(seed.includes('"decision":"NO_GO"'), true);
  assert.equal(seed.includes('"promotionEligible":false'), true);
  const upload = step("Upload attempt-scoped decision and receipt");
  assert.match(upload, /^ {8}if: \$\{\{ always\(\) \}\}$/mu);
  assert.match(
    upload,
    /actions\/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02/u,
  );
  assert.match(
    upload,
    /name: go-promotion-decision-receipt-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/u,
  );
  assert.match(upload, /^ {10}if-no-files-found: error$/mu);
  assert.doesNotMatch(workflow, /continue-on-error\s*:/u);
  assert.doesNotMatch(workflow, /\|\|\s*true/u);
});

function candidateAndPreflight() {
  const end = workflow.indexOf("      - name: Checkout pinned verifier");
  return workflow.slice(0, end);
}
