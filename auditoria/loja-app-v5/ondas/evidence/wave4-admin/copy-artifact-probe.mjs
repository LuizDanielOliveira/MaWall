import assert from 'node:assert/strict';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const repo = 'C:/Users/Luiz/Documents/GitHub/MaWall';
const ros = resolve(repo, 'restaurant-os');
const { artifactHash, candidateInputs, assertArtifactReceipt } = await import(pathToFileURL(resolve(ros, 'scripts/lib/frontend-contract-artifact.mjs')));
const sourceDist = process.env.ADMIN_QA_DIST_SOURCE || resolve(ros, 'apps/web/dist');
const sourceReceipt = process.env.ADMIN_QA_RECEIPT_SOURCE || resolve(ros, '.tmp/frontend-contracts/web.json');
const receipt = JSON.parse(await readFile(sourceReceipt, 'utf8'));
const candidate = candidateInputs(repo, 'web');
const manifest = JSON.parse(await readFile(resolve(sourceDist, 'version.json'), 'utf8'));
if (process.argv[2]) assert.equal(candidate.commit, process.argv[2], 'caller expected a specific final candidate');
const digest = artifactHash(sourceDist);
assertArtifactReceipt({ receipt, candidate, manifest, digest, app: 'web' });
const target = resolve('work', `wave4-admin-dist-final-${candidate.commit.slice(0, 16)}-${Date.now()}`);
await mkdir(target); // Must be empty/new: do not leave orphan chunks from a previous build.
for (const entry of await readdir(sourceDist)) {
  await cp(resolve(sourceDist, entry), resolve(target, entry), { recursive: true, force: false, errorOnExist: true });
}
const copiedDigest = artifactHash(target);
assert.equal(copiedDigest, digest);
assertArtifactReceipt({ receipt, candidate: candidateInputs(repo, 'web'), manifest, digest: copiedDigest, app: 'web' });
const evidence = resolve(repo, 'auditoria/loja-app-v5/ondas/evidence/wave4-admin');
await mkdir(evidence, { recursive: true });
await writeFile(resolve(evidence, 'build-receipt.json'), JSON.stringify(receipt, null, 2));
await writeFile(resolve(evidence, 'build-version.json'), JSON.stringify(manifest, null, 2));
await writeFile(resolve(evidence, 'artifact-proof.json'), JSON.stringify({ generatedAt: new Date().toISOString(), status: 'passed', scope: 'Entire isolated artifact copied into a new directory; original and copy digests match the build receipt and current source/HEAD.', candidate, digest, copiedDigest, receipt, manifest, target }, null, 2));
console.log(JSON.stringify({ status: 'passed', commit: candidate.commit, sourceHash: candidate.sourceHash, artifactHash: copiedDigest, target }));
