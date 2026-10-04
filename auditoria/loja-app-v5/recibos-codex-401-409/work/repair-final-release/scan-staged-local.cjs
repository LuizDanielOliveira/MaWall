'use strict';
// Local-only evidence. Never stages, commits, fetches or writes inside the repository.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync, execFileSync } = require('node:child_process');
const repo = 'C:/Users/Luiz/Documents/GitHub/MaWall';
const runName = process.env.STAGED_SCAN_RUN ?? 'security-staged';
if (!/^security-staged(?:-[a-z0-9]+)*$/.test(runName)) throw Error('Invalid scan directory name');
const manifestName = process.env.STAGED_SCAN_MANIFEST ?? 'staging-proposal.json';
if (!/^staging-[a-z0-9-]+\.json$/.test(manifestName)) throw Error('Invalid manifest name');
const out = path.join(__dirname, runName);
const source = path.join(out, 'source');
const fixtures = path.join(out, 'fixtures');
const digest = b => crypto.createHash('sha256').update(b).digest('hex');
const git = (...args) => execFileSync('git', args, { cwd: repo, maxBuffer: 24 * 1024 * 1024 });
const list = b => b.toString('utf8').split('\0').filter(Boolean);
const linux = p => '/mnt/' + p[0].toLowerCase() + p.slice(2).replaceAll('\\', '/');
const receiptPath = path.join(out, 'snapshot.json');
function stagedBlobs(names) {
  const blobBytes = execFileSync('git', ['cat-file', '--batch'], { cwd: repo, input: names.map(p => ':' + p).join('\n') + '\n', maxBuffer: 24 * 1024 * 1024 });
  let cursor = 0;
  return names.map(name => {
    const end = blobBytes.indexOf(10, cursor);
    const header = blobBytes.subarray(cursor, end).toString('utf8').split(' ');
    if (header[1] !== 'blob' || !/^\d+$/.test(header[2] ?? '')) throw Error('Cannot read staged blob: ' + name);
    const length = Number(header[2]);
    const bytes = blobBytes.subarray(end + 1, end + 1 + length);
    cursor = end + 1 + length + 1;
    return { name, bytes, objectId: header[0] };
  });
}
function snapshot() {
  if (fs.existsSync(receiptPath)) throw Error('Snapshot already exists; preserve receipt and use verify mode.');
  const names = list(git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z')).sort();
  const proposal = JSON.parse(fs.readFileSync(path.join(__dirname, manifestName), 'utf8'));
  const allowed = new Set(proposal.selected.map(x => x.path));
  if (!names.length || names.some(n => !allowed.has(n) || n === 'pnpm-lock.yaml')) throw Error('Index exceeds reviewed manifest or is empty');
  fs.mkdirSync(source, { recursive: true }); fs.mkdirSync(fixtures, { recursive: true });
  const blobs = stagedBlobs(names);
  const entries = blobs.map(({ name, bytes, objectId }) => {
    const target = path.resolve(source, name);
    if (!target.startsWith(path.resolve(source) + path.sep)) throw Error('Path escaped snapshot');
    fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, bytes);
    return { path: name, objectId, bytes: bytes.length, sha256: digest(bytes) };
  });
  const rules = fs.readFileSync(path.join(repo, '.github/security/semgrep.yml'));
  fs.writeFileSync(path.join(out, 'semgrep.yml'), rules);
  const workflow = fs.readFileSync(path.join(repo, '.github/workflows/security.yml'), 'utf8').replaceAll('\r\n', '\n');
  for (const kind of ['positive', 'negative']) {
    const prefix = `cat >"$FIXTURE_ROOT/${kind}.tsx" <<'EOF'\n`;
    const start = workflow.indexOf(prefix) + prefix.length;
    const end = workflow.indexOf('\n          EOF', start);
    if (start < prefix.length || end < 0) throw Error('Canonical fixture missing');
    fs.writeFileSync(path.join(fixtures, kind + '.tsx'), workflow.slice(start, end).replace(/^          /gm, ''));
  }
  const receipt = { generatedAt: new Date().toISOString(), head: git('rev-parse', 'HEAD').toString().trim(), branch: git('branch', '--show-current').toString().trim(), scope: 'Exact index blobs for reviewed staging manifest; no history or excluded evidence', count: entries.length, rulesSha256: digest(rules), entries, contentSetSha256: digest(entries.map(e => `${e.path}\0${e.sha256}\n`).join('')) };
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify({ count: receipt.count, contentSetSha256: receipt.contentSetSha256, head: receipt.head }));
}
function verify() {
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  const names = list(git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z')).sort();
  const previous = new Map(receipt.entries.map(x => [x.path, x]));
  const current = stagedBlobs(names);
  const changedIndex = current.filter(b => digest(b.bytes) !== previous.get(b.name)?.sha256).map(b => b.name);
  const removedIndex = receipt.entries.filter(e => !names.includes(e.path)).map(e => e.path);
  const changedWorkingTree = receipt.entries.filter(e => {
    const file = path.join(repo, e.path);
    return !fs.existsSync(file) || digest(fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')) !== e.sha256;
  }).map(e => e.path);
  const result = { checkedAt: new Date().toISOString(), count: names.length, changedIndex, removedIndex, changedWorkingTree, snapshotFilesStable: receipt.entries.every(e => digest(fs.readFileSync(path.join(source, e.path))) === e.sha256) };
  fs.writeFileSync(path.join(out, 'freshness.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
  if (changedIndex.length || removedIndex.length || changedWorkingTree.length || !result.snapshotFilesStable) process.exitCode = 1;
}
function isolated(executable, args, timeout = 180000) {
  // Linux user + network namespaces: scanners cannot contact a verifier, registry or telemetry endpoint.
  return spawnSync('wsl.exe', ['-d', 'Ubuntu', '--exec', 'unshare', '--user', '--map-root-user', '--net', 'env', 'SEMGREP_SEND_METRICS=off', 'SEMGREP_ENABLE_VERSION_CHECK=0', 'SEMGREP_APP_TOKEN=', executable, ...args], { windowsHide: true, encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024 });
}
function semgrep(supplemental = false) {
  const cases = [];
  for (const kind of supplemental ? ['supplemental'] : ['positive', 'negative', 'source']) {
    const target = kind === 'source' ? source : kind === 'supplemental' ? path.join(source, 'restaurant-os/scripts/tests/release-capability-inventory.test.mjs') : path.join(fixtures, kind + '.tsx');
    const run = isolated('/home/luiz/.cache/mawall-audit-semgrep-20260921/bin/semgrep', ['scan', '--config', linux(path.join(out, 'semgrep.yml')), '--strict', '--metrics=off', '--disable-version-check', '--error', '--json', '--jobs', '1', linux(target)]);
    let report; try { report = JSON.parse(run.stdout || '{}'); } catch { throw Error('Semgrep output not JSON; raw output intentionally not emitted'); }
    const found = (report.results ?? []).map(f => ({ rule: f.check_id, file: f.path, line: f.start?.line, severity: f.extra?.severity }));
    const rules = [...new Set(found.map(f => f.rule))];
    const errors = (report.errors ?? []).map(e => ({ type: e.type, level: e.level, file: e.path, code: e.code }));
    cases.push({ kind, exit: run.status, error: run.error?.code ?? null, files: report.paths?.scanned?.length ?? 0, scannedPaths: report.paths?.scanned ?? [], findings: found, errors, matchedRuleCount: rules.length, passed: !run.error && errors.length === 0 && (kind === 'positive' ? run.status === 1 && rules.length === 6 : run.status === 0 && found.length === 0), stderrBytes: Buffer.byteLength(run.stderr ?? ''), stderrSha256: digest(run.stderr ?? '') });
  }
  const result = { generatedAt: new Date().toISOString(), version: '1.162.0', network: 'unshare user+net namespace; no network interface enabled', rules: 'unchanged repository local rules', cases };
  fs.writeFileSync(path.join(out, supplemental ? 'semgrep-supplemental.json' : 'semgrep-sanitized.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
  if (cases.some(x => !x.passed)) process.exitCode = 1;
}
function secrets() {
  const run = isolated(linux(path.join(__dirname, 'security-tools/trufflehog')), ['filesystem', '--json', '--no-verification', '--no-update', '--fail', '--fail-on-scan-errors', '--concurrency', '1', linux(source)], 240000);
  const lines = (run.stdout ?? '').split(/\r?\n/).filter(Boolean);
  const findings = lines.map(line => { let f; try { f = JSON.parse(line); } catch { throw Error('Secret scanner output not JSON; raw output intentionally not emitted'); } const m = f.SourceMetadata?.Data?.Filesystem ?? {}; return { detector: f.DetectorName, detectorType: f.DetectorType, verified: f.Verified, file: m.file, line: m.line, secretSha256: digest(String(f.Raw ?? '') + '\0' + String(f.RawV2 ?? '')) }; });
  const result = { generatedAt: new Date().toISOString(), version: '3.95.2', source: 'Official GitHub release archive verified against published SHA-256', network: 'unshare user+net namespace; external verification disabled', exit: run.status, error: run.error?.code ?? null, findings, stderrBytes: Buffer.byteLength(run.stderr ?? ''), stderrSha256: digest(run.stderr ?? ''), passed: !run.error && run.status === 0 && findings.length === 0 };
  fs.writeFileSync(path.join(out, 'secrets-sanitized.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
  if (!result.passed) process.exitCode = 1;
}
const mode = process.argv[2];
if (mode === 'snapshot') snapshot(); else if (mode === 'verify') verify(); else if (mode === 'semgrep') semgrep(); else if (mode === 'semgrep-supplemental') semgrep(true); else if (mode === 'secrets') secrets(); else throw Error('Expected snapshot, verify, semgrep, semgrep-supplemental or secrets');
