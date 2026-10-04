'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const repo = 'C:/Users/Luiz/Documents/GitHub/MaWall';
const out = path.join(__dirname, 'security-final4');
const snapshotSet = '57f2c619322571d410c0153c8881eeef9a8d7a739be9cf555c7b899ba32cc39f';
const candidate = '69fca707826ac40f86b470197cf7a9405b623059';
const merge = 'faa96e7b6be95e2564a6faa5773dfeb48b75cae5';
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const split = bytes => bytes.toString('utf8').split('\0').filter(Boolean);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const git = (args, input) => execFileSync('git', args, { cwd: repo, input,
  env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, maxBuffer: 32 * 1024 * 1024,
  stdio: ['pipe', 'pipe', 'pipe'] });
const readJson = filename => JSON.parse(fs.readFileSync(path.join(out, filename), 'utf8'));
const snapshot = readJson('snapshot.json');
const prepared = readJson('stage-working-proof.json');
const staged = readJson('staged-blobs-proof.json');
if (snapshot.count !== 106 || snapshot.contentSetSha256 !== snapshotSet ||
    prepared.snapshot !== snapshotSet || staged.snapshot !== snapshotSet || !staged.passed ||
    sha(snapshot.entries.map(e => e.path + '\0' + e.sha256 + '\n').join('')) !== snapshotSet) {
  throw Error('Final scan/staging proofs do not match');
}
const initialHead = git(['rev-parse', 'HEAD']).toString().trim();
const branch = git(['branch', '--show-current']).toString().trim();
function treeAt(commit) {
  return new Map(split(git(['ls-tree', '-r', '-z', commit])).map(record => {
    const match = /^(\d+) (\S+) ([a-f0-9]+)\t([\s\S]+)$/.exec(record);
    if (!match) throw Error('Invalid ls-tree record');
    return [match[4], { mode: match[1], type: match[2], oid: match[3] }];
  }));
}
const candidateFiles = treeAt(candidate);
const mergeFiles = treeAt(merge);
const candidateTree = git(['rev-parse', `${candidate}^{tree}`]).toString().trim();
const mergeTree = git(['rev-parse', `${merge}^{tree}`]).toString().trim();
const candidateToMergeChangedPaths = split(git(['diff', '--name-only', '-z', candidate, merge]));
const expected = new Map(prepared.entries.map(e => [e.path, e]));
const oids = [...new Set(snapshot.entries.flatMap(e => [candidateFiles.get(e.path)?.oid, mergeFiles.get(e.path)?.oid]))];
if (oids.some(oid => !oid)) throw Error('A reviewed file is missing from a commit');
const batch = git(['cat-file', '--batch'], Buffer.from(oids.join('\n') + '\n'));
const contents = new Map();
let offset = 0;
for (const expectedOid of oids) {
  const end = batch.indexOf(10, offset);
  const match = /^([a-f0-9]+) blob ([0-9]+)$/.exec(batch.subarray(offset, end).toString('utf8'));
  if (!match || match[1] !== expectedOid) throw Error('Unexpected Git blob batch record');
  const size = Number(match[2]);
  const bytes = batch.subarray(end + 1, end + 1 + size);
  if (bytes.length !== size || batch[end + 1 + size] !== 10) throw Error('Truncated blob');
  contents.set(expectedOid, { bytes: size, sha256: sha(bytes) });
  offset = end + 1 + size + 1;
}
if (offset !== batch.length) throw Error('Unparsed Git output');
const entries = snapshot.entries.map(source => {
  const normalization = expected.get(source.path);
  const before = candidateFiles.get(source.path);
  const after = mergeFiles.get(source.path);
  const candidateBlob = contents.get(before.oid);
  const mergeBlob = contents.get(after.oid);
  const working = fs.readFileSync(path.join(repo, source.path));
  const valid = before.type === 'blob' && after.type === 'blob' &&
    before.mode === normalization.mode && after.mode === normalization.mode &&
    before.oid === normalization.expectedBlobOid && after.oid === normalization.expectedBlobOid &&
    candidateBlob.sha256 === source.sha256 && mergeBlob.sha256 === source.sha256 &&
    working.length === source.bytes && sha(working) === source.sha256;
  return { path: source.path, snapshotBytes: source.bytes, snapshotSha256: source.sha256,
    candidate: { ...before, ...candidateBlob }, merge: { ...after, ...mergeBlob },
    workingSha256: sha(working), byteExact: valid };
});
const excluded = split(git(['ls-files', '--others', '--exclude-standard', '-z'])).sort();
const trackedStatus = git(['status', '--porcelain=v1', '--untracked-files=no']).toString();
const finalHead = git(['rev-parse', 'HEAD']).toString().trim();
const result = {
  at: new Date().toISOString(), repo, branch, head: initialHead, candidate, merge, snapshot: snapshotSet,
  count: entries.length, candidateTree, mergeTree, entireTreesIdentical: candidateTree === mergeTree,
  candidateToMergeChangedPaths, byteExactFiles: entries.filter(e => e.byteExact).length,
  trackedClean: trackedStatus.length === 0, trackedStatus,
  unrelatedUntrackedCount: excluded.length,
  unrelatedUntrackedPathSetPreserved: same(excluded, prepared.excludedUntracked),
  unrelatedUntrackedPathSetSha256: sha(excluded.join('\0')),
  rootLockRemainsUntracked: excluded.includes('pnpm-lock.yaml'),
  headStable: finalHead === initialHead,
  repositoryMutation: false,
  boundary: 'Exact snapshot/current working bytes and Git blobs only. Historical untracked path identities are preserved; their contents were not re-scanned. No deployment, provider or browser claim.',
  entries,
};
result.passed = initialHead === merge && finalHead === merge && branch === 'feat/loja-app-v5' &&
  entries.length === 106 && entries.every(e => e.byteExact) && result.entireTreesIdentical &&
  candidateToMergeChangedPaths.length === 0 && result.trackedClean && excluded.length === 349 &&
  result.unrelatedUntrackedPathSetPreserved && result.rootLockRemainsUntracked;
fs.writeFileSync(path.join(out, 'candidate-merge-final-proof.json'), JSON.stringify(result, null, 2) + '\n');
const { entries: omitted, ...summary } = result;
console.log(JSON.stringify(summary, null, 2));
if (!result.passed) process.exitCode = 1;
