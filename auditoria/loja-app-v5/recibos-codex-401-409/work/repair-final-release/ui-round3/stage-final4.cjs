'use strict';
// This helper reads the repository only. It never stages, writes Git objects or commits.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const repo = 'C:/Users/Luiz/Documents/GitHub/MaWall';
const out = path.join(__dirname, 'security-final4');
const expectedHead = '658d0955c869b44dd3bd756aebc893a416188da2';
const expectedBranch = 'feat/loja-app-v5';
const expectedSet = '57f2c619322571d410c0153c8881eeef9a8d7a739be9cf555c7b899ba32cc39f';
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const blobOid = bytes => crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
const split = bytes => bytes.toString('utf8').split('\0').filter(Boolean);
const git = (args, input) => execFileSync('git', args, {
  cwd: repo, input, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  maxBuffer: 32 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'],
});
const json = filename => JSON.parse(fs.readFileSync(path.join(out, filename), 'utf8'));
const write = (filename, value) => fs.writeFileSync(path.join(out, filename), JSON.stringify(value, null, 2) + '\n');
const fail = message => { throw Error(message); };
const equals = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const snapshot = json('snapshot.json');
const names = snapshot.entries.map(entry => entry.path);
const allowed = new Set(names);

function sourceProof() {
  if (snapshot.count !== 106 || names.length !== 106 || allowed.size !== 106) fail('Manifest must contain exactly 106 unique files');
  if (!equals([...names].sort(), names)) fail('Manifest is not sorted');
  if (snapshot.contentSetSha256 !== expectedSet || sha(snapshot.entries.map(e => e.path + '\0' + e.sha256 + '\n').join('')) !== expectedSet) fail('Manifest differs from final scanner proof');
  if (git(['rev-parse', 'HEAD']).toString().trim() !== expectedHead || snapshot.head !== expectedHead) fail('HEAD moved');
  if (git(['branch', '--show-current']).toString().trim() !== expectedBranch || snapshot.branch !== expectedBranch) fail('Wrong branch');
  if (git(['rev-parse', '--show-object-format']).toString().trim() !== 'sha1') fail('Unsupported Git object format');
  const scanProof = json('freshness-and-coverage.json');
  if (!scanProof.passed || scanProof.snapshot !== expectedSet) fail('Final scanner proof is not passing');
  if (git(['ls-files', '--unmerged', '-z']).length) fail('Unmerged index entries');
  const untracked = split(git(['ls-files', '--others', '--exclude-standard', '-z']));
  const changedTracked = split(git(['diff', 'HEAD', '--name-only', '-z']));
  const currentSet = [...new Set([...changedTracked, ...untracked.filter(name => allowed.has(name))])].sort();
  if (!equals(currentSet, names)) fail('Changed path set differs from the 106 approved files');
  const excluded = untracked.filter(name => !allowed.has(name)).sort();
  if (excluded.length !== 349) fail('Unexpected untracked path count; inspect before staging');
  if (allowed.has('pnpm-lock.yaml') || names.some(name => name.includes('\0') || name.includes('\\') || name.startsWith('/') || name.split('/').includes('..'))) fail('Unsafe or excluded path in manifest');
  const sourceHashes = [];
  for (const entry of snapshot.entries) {
    const filename = path.resolve(repo, entry.path);
    if (!filename.startsWith(path.resolve(repo) + path.sep)) fail('Path escaped repository');
    if (!fs.lstatSync(filename).isFile()) fail('Non-regular manifest file: ' + entry.path);
    const bytes = fs.readFileSync(filename);
    if (bytes.length !== entry.bytes || sha(bytes) !== entry.sha256) fail('Working bytes drifted: ' + entry.path);
    if (sha(fs.readFileSync(path.join(out, 'source', entry.path))) !== entry.sha256) fail('Copied security snapshot drifted: ' + entry.path);
    sourceHashes.push({ path: entry.path, bytes: entry.bytes, sha256: entry.sha256 });
  }
  return { sourceHashes, excluded, untrackedCount: untracked.length };
}

function indexEntries() {
  return new Map(split(git(['ls-files', '--stage', '-z'])).map(line => {
    const match = /^(\d+) ([a-f0-9]+) (\d+)\t([\s\S]+)$/.exec(line);
    if (!match || match[3] !== '0') fail('Unexpected index entry');
    return [match[4], { mode: match[1], oid: match[2] }];
  }));
}

function normalizedEntries() {
  const attrs = split(git(['check-attr', '-z', '--stdin', 'filter', 'working-tree-encoding', 'ident', 'text', 'eol'], Buffer.from(names.join('\0') + '\0')));
  const attributes = new Map(names.map(name => [name, {}]));
  for (let i = 0; i < attrs.length; i += 3) attributes.get(attrs[i])[attrs[i + 1]] = attrs[i + 2];
  const modes = indexEntries();
  return snapshot.entries.map(entry => {
    const attr = attributes.get(entry.path);
    for (const field of ['filter', 'working-tree-encoding', 'ident']) {
      if (!['unspecified', 'unset'].includes(attr[field])) fail('Non-EOL content transformation requires review: ' + entry.path);
    }
    const raw = fs.readFileSync(path.join(repo, entry.path));
    const binary = entry.path.endsWith('.webp');
    const lf = binary ? raw : Buffer.from(raw.toString('utf8').replaceAll('\r\n', '\n'));
    const expectedOid = git(['hash-object', '--path=' + entry.path, '--stdin'], raw).toString().trim();
    const normalization = expectedOid === blobOid(raw) ? 'exact' : expectedOid === blobOid(lf) && !binary ? 'CRLF-to-LF' : null;
    if (!normalization) fail('Unexpected Git normalization: ' + entry.path);
    return { path: entry.path, sourceSha256: entry.sha256, expectedBlobOid: expectedOid,
      expectedBlobSha256: sha(normalization === 'exact' ? raw : lf),
      mode: modes.get(entry.path)?.mode ?? '100644', binary, normalization, attributes: attr };
  });
}

function prepare() {
  const before = sourceProof();
  if (git(['diff', '--cached', 'HEAD', '--name-only', '-z']).length) fail('Index is not empty relative to HEAD');
  if (sha(git(['ls-files', '--stage', '-z'])) !== snapshot.indexSha256) fail('Index changed since scanner proof');
  const entries = normalizedEntries();
  const pathspec = Buffer.from(names.map(name => ':(literal)' + name + '\0').join(''));
  const after = sourceProof();
  if (!equals(before, after)) fail('Working tree changed while preparing stage proof');
  fs.writeFileSync(path.join(out, 'stage-pathspec.nul'), pathspec);
  const proof = { at: new Date().toISOString(), head: expectedHead, branch: expectedBranch, snapshot: expectedSet,
    count: names.length, indexEmpty: true, repositoryMutation: false, pathspecSha256: sha(pathspec),
    untrackedCount: after.untrackedCount, excludedUntracked: after.excluded,
    excludedPathSetSha256: sha(after.excluded.join('\0')), helperSha256: sha(fs.readFileSync(__filename)), entries };
  write('stage-working-proof.json', proof);
  console.log(JSON.stringify({ passed: true, mode: 'prepare', count: names.length, indexEmpty: true,
    normalizedLF: entries.filter(entry => entry.normalization === 'CRLF-to-LF').length,
    binaryExact: entries.filter(entry => entry.binary).length, excludedUntracked: after.excluded.length,
    snapshot: expectedSet, pathspec: path.join(out, 'stage-pathspec.nul') }, null, 2));
}

function verifyIndex() {
  const before = sourceProof();
  const prepared = json('stage-working-proof.json');
  if (prepared.snapshot !== expectedSet || prepared.helperSha256 !== sha(fs.readFileSync(__filename))) fail('Stage helper/receipt changed');
  if (sha(fs.readFileSync(path.join(out, 'stage-pathspec.nul'))) !== prepared.pathspecSha256) fail('Pathspec changed');
  if (!equals(before.excluded, prepared.excludedUntracked)) fail('Historical untracked path set changed');
  const staged = split(git(['diff', '--cached', 'HEAD', '--name-only', '-z'])).sort();
  if (!equals(staged, names)) fail('Index does not contain exactly the 106 approved changed files');
  const normalizedNow = normalizedEntries();
  if (!equals(normalizedNow, prepared.entries)) fail('Git attributes, normalization or modes changed');
  const actual = indexEntries();
  const mismatches = [];
  for (const expected of prepared.entries) {
    const entry = actual.get(expected.path);
    if (!entry || entry.mode !== expected.mode || entry.oid !== expected.expectedBlobOid) { mismatches.push(expected.path); continue; }
    const stagedBytes = git(['cat-file', 'blob', entry.oid]);
    if (sha(stagedBytes) !== expected.expectedBlobSha256) mismatches.push(expected.path);
    if (expected.binary && sha(stagedBytes) !== expected.sourceSha256) mismatches.push(expected.path);
  }
  const after = sourceProof();
  if (!equals(before, after)) fail('Working source changed during staged-blob verification');
  const proof = { at: new Date().toISOString(), snapshot: expectedSet, head: expectedHead, branch: expectedBranch,
    stagedCount: staged.length, workingFilesVerified: after.sourceHashes.length, mismatches,
    normalizedLF: prepared.entries.filter(entry => entry.normalization === 'CRLF-to-LF').length,
    binaryExact: prepared.entries.filter(entry => entry.binary).length,
    excludedUntracked: after.excluded.length, excludedPathSetStable: true,
    indexSha256: sha(git(['ls-files', '--stage', '-z'])), repositoryMutation: false, passed: !mismatches.length };
  write('staged-blobs-proof.json', proof);
  console.log(JSON.stringify(proof, null, 2));
  if (!proof.passed) process.exitCode = 1;
}

const mode = process.argv[2];
if (mode === 'prepare') prepare();
else if (mode === 'verify-index') verifyIndex();
else fail('Expected prepare or verify-index; neither mode stages or commits');
