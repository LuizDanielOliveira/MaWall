import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const sha = "65df4d0fb2013c1954ae42a07ed635429274f44a";
const distHash = "0fb2d6e4d88a719fd05a758f97605ca111355fd5cb7c6253c70ed611bfc3168a";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const bytes = (path) => readFile(join(root, path));
const json = async (path) => JSON.parse(await bytes(path));
const manifest = await json("manifest.json");
const actual = [];
async function walk(folder = root) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    assert(!entry.isSymbolicLink(), entry.name);
    const path = join(folder, entry.name);
    if (entry.isDirectory()) await walk(path);
    else { assert(entry.isFile()); actual.push(relative(root, path).replaceAll("\\", "/")); }
  }
}
await walk();
assert.deepEqual(actual.filter((p) => p !== "manifest.json").sort(), manifest.files.map((f) => f.path).sort());
let totalBytes = 0;
for (const file of manifest.files) {
  assert(resolve(root, file.path).startsWith(root.endsWith(sep) ? root : root + sep));
  const content = await bytes(file.path);
  assert.equal(content.length, file.bytes, file.path);
  assert.equal(digest(content), file.sha256, file.path);
  totalBytes += content.length;
}
assert.equal(totalBytes, manifest.totalBytes);
const proof = await json("proof.json"), review = await json("review.json");
assert.equal(proof.status, "SCOPED_LINUX_PROPOSAL_VERIFIED_PENDING_VISUAL_REVIEW");
assert.equal(proof.sourceSha, sha); assert.equal(proof.runId, "34770383932"); assert.equal(proof.runAttempt, 1);
assert.equal(proof.evidence.cases, 356); assert.equal(proof.evidence.shards, 8); assert.equal(proof.evidence.qualityFailures, 0);
assert.equal(proof.summary.changedEntries, 36); assert.equal(proof.summary.unchangedEntries, 320);
assert.equal(proof.summary.originalStructuralFailures, 36); assert.equal(proof.summary.proposedStructuralFailures, 0);
for (const key of ["sourceBaselinesUnchanged", "sourceArtifactsUnchanged", "policyAndTolerancesUnchanged"]) assert.equal(proof.summary[key], true);
assert.equal(proof.independentDistProof.actualDistSha256, distHash);
assert.equal(proof.independentDistProof.canonicalManifestRebuilt, true);
assert.equal(proof.independentDistProof.payloadFiles, 385);
assert.equal(proof.independentDistProof.allPayloadBytesSizesAndHashesMatch, true);
assert.equal(proof.fingerprints.chrome.browser, "Chrome/152.0.7977.82");
assert.match(proof.fingerprints.chrome.userAgent, /X11; Linux/);
assert.equal(proof.officialScreenshots.publishedMatches, 0);
assert.equal(review.originalProofSha256, digest(await bytes("proof.json")));
assert.equal(review.status, "ROOT_VISUALLY_APPROVED_SCOPED_REFERENCE_APPLICATION_ALLOWED");
assert.equal(review.officialRun.conclusion, "failure"); assert.equal(review.finalCiRequired, true);
assert.equal(review.finalCiStatusAtReview, "pending"); assert.equal(review.sourceSha, sha);
const routes = ["/app/orders", "/app/kitchen", "/app/bar"];
const viewports = ["compact", "desktop", "short", "tablet-landscape", "tablet-portrait", "wide"];
const keys = viewports.flatMap((viewport) => routes.map((route) => `${viewport}:${route}`)).sort();
for (const theme of ["light", "dark"]) {
  assert.deepEqual(proof.themes[theme].changedKeys, keys);
  assert.deepEqual(review.allowedReferenceKeys[theme], keys);
  assert.equal(proof.themes[theme].unchangedEntryCount, 160);
  assert.equal(proof.themes[theme].metadataUnchanged, true);
}
const applied = await json("applied-baselines.json"), replay = await json("real-baseline-replay.json");
assert.equal(applied.sourceSha, sha); assert.equal(applied.runId, proof.runId);
assert.equal(applied.reviewedClosedViewScreenshots, 12); assert.equal(applied.changedEntries, 36); assert.equal(applied.preservedEntries, 320);
assert.equal(applied.metadataAndTolerancesUnchanged, true); assert.equal(applied.changes.length, 2);
for (const change of applied.changes) {
  assert.deepEqual(change.changedKeys, keys); assert.equal(change.preservedEntries, 160);
  assert.equal(change.expectedHash, proof.themes[change.theme].proposedSha256);
}
assert.equal(replay.sourceSha, sha); assert.equal(replay.evidenceRunId, proof.evidenceRunId);
assert.equal(replay.cases, 356); assert.equal(replay.structuralFailures, 0); assert.equal(replay.results.length, 2);
for (const result of replay.results) { assert.deepEqual(result.failures, []); assert.equal(result.summary.entries, 178); }
const identity = await json("windows-review/identity.json"), matrix = await json("windows-review/matrix.json");
const summary = await json("windows-review/summary.json"), results = await json("windows-review/results.json");
assert.equal(identity.artifactSource, sha); assert.equal(identity.artifactRuntimeSha256, distHash);
assert.equal(identity.renderPlatform, "win32"); assert.equal(identity.browser, "Chrome/153.0.8010.36");
assert.match(identity.userAgent, /Windows/);
assert.equal(identity.harnessSha256, digest(await bytes("windows-review/harness-source.mjs")));
assert.deepEqual(summary.identity, identity); assert.deepEqual(results.identity, identity);
assert.equal(matrix.length, 12); assert.equal(results.results.length, 12); assert.equal(summary.cases, 12);
assert.deepEqual(new Set(matrix.map((c) => `${c.route}:${c.width}:${c.height}:${c.theme}`)), new Set(["orders", "kitchen", "bar"].flatMap((route) => [1024, 1366].flatMap((width) => ["light", "dark"].map((theme) => `${route}:${width}:768:${theme}`)))));
for (const key of ["closedViews", "emptyQueues", "stable", "runtimeUnchanged"]) assert.equal(summary[key], true);
assert.deepEqual(summary.runtimeErrors, []);
assert.deepEqual(review.reviewedCaptureIds, matrix.map((c) => c.id));
for (const c of matrix) {
  const result = await json(`windows-review/${c.id}.json`), png = await bytes(`windows-review/${c.id}.png`);
  assert.deepEqual(result.case, c); assert.deepEqual(result, results.results.find((r) => r.case.id === c.id));
  assert.equal(result.idleGeometryStable, true); assert.equal(result.orderRows, 0); assert.equal(result.kdsTickets, 0);
  assert.deepEqual(result.openOverlays, []); assert.deepEqual(result.runtimeErrors, []);
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(digest(png), result.screenshotSha256, c.id);
}
for (const file of await json("copied-files.json")) {
  const content = await bytes(file.destination);
  assert.equal(content.length, file.bytes); assert.equal(digest(content), file.sha256);
}
// Read-only Git normalization checks: hash-object has no -w and no index writes.
let gitCwd = root;
const git = (args, input) => execFileSync("git", args, { cwd: gitCwd, input, encoding: "utf8", windowsHide: true });
const repo = git(["rev-parse", "--show-toplevel"]).trim();
gitCwd = repo;
const paths = actual.sort().map((p) => relative(repo, join(root, p)).replaceAll("\\", "/"));
const attr = git(["check-attr", "-z", "--stdin", "text", "eol", "filter", "working-tree-encoding"], paths.join("\0") + "\0").split("\0");
for (let i = 0; i < attr.length - 1; i += 3) assert.equal(attr[i + 2], attr[i + 1] === "text" ? "unset" : "unspecified", `${attr[i]} ${attr[i + 1]}`);
const names = paths.join("\n") + "\n";
const raw = git(["hash-object", "--no-filters", "--stdin-paths"], names);
for (const [autocrlf, eol] of [["true", "crlf"], ["false", "lf"], ["input", "lf"]]) assert.equal(git(["-c", `core.autocrlf=${autocrlf}`, "-c", `core.eol=${eol}`, "hash-object", "--stdin-paths"], names), raw);
console.log(JSON.stringify({ status: "ARCHIVE_INTEGRITY_AND_REVIEW_SCOPE_VERIFIED", files: actual.length, bytes: totalBytes, sourceSha: sha, officialCases: 356, officialShards: 8, officialRunConclusion: "failure", expectedStructuralChanges: 36, preservedEntries: 320, windowsReviewCaptures: 12, gitNormalizationConfigurations: 3, finalCiRequired: true, filesOrGitWritten: false }, null, 2));
