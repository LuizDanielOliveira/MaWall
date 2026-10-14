'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const helper = path.join(__dirname, '../assets/installer-device-check.ps1');
const attempt = (status) => ({ status, attemptId: 'a'.repeat(36), fingerprint: 'b'.repeat(64), role: 'cashier',
  printerName: 'Test only', createdAt: 1000, updatedAt: 1000 });

test('installer device gate uses exact exit/stdout certificate after process absence', () => {
  const nsis = fs.readFileSync(path.join(__dirname, '../assets/installer.nsh'), 'utf8');
  const check = nsis.match(/Function mawallCheckDeviceState\r?\n([\s\S]*?)FunctionEnd/)[1];
  assert.match(check, /\/TIMEOUT=10000/);
  assert.match(check, /\$\{If\} \$R0 == 0\s+\$\{If\} \$R4 == "MAWALL_DEVICE_LOOKUP_V1:CLEAR"/);
  assert.match(check, /\$\{If\} \$\{Silent\}\s+SetErrorLevel 2\s+Quit/);
  assert.match(nsis, /mawall_lookup_done:\s+Call mawallCheckDeviceState/);
  assert.doesNotMatch(fs.readFileSync(helper, 'utf8'), /Set-Content|Remove-Item|Stop-Process|Start-Process|Invoke-Expression/i);
});
test('real Windows PowerShell blocks persistent uncertainty/corruption with app closed and never changes bytes', { skip: process.platform !== 'win32' }, t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mawall-device-gate-test-'));
  t.after(() => {
    const resolved = fs.realpathSync(dir);
    assert.equal(path.dirname(resolved).toLowerCase(), fs.realpathSync(os.tmpdir()).toLowerCase());
    assert.ok(path.basename(resolved).startsWith('mawall-device-gate-test-'));
    fs.rmSync(resolved, { recursive: true, force: false });
  });
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const cases = [
    { name: 'absent', value: null, code: 0 },
    { name: 'clean', value: { version: 1, routes: {}, journal: [] }, code: 0 },
    { name: 'submitted', value: { version: 1, routes: {}, journal: [attempt('submitted')] }, code: 0 },
    { name: 'acknowledged', value: { version: 1, routes: {}, journal: [attempt('acknowledged')] }, code: 0 },
    { name: 'inflight', value: { version: 1, routes: {}, journal: [attempt('submitting')] }, code: 1 },
    { name: 'uncertain', value: { version: 1, routes: {}, journal: [attempt('uncertain')] }, code: 1 },
    { name: 'unknown schema', value: { version: 2, routes: {}, journal: [] }, code: 2 },
    { name: 'invalid status', value: { version: 1, routes: {}, journal: [{ status: 'invented' }] }, code: 2 },
    { name: 'missing journal', value: { version: 1, routes: {} }, code: 2 },
    { name: 'string schema', value: { version: '1', routes: {}, journal: [] }, code: 2 },
    { name: 'array routes', value: { version: 1, routes: [], journal: [] }, code: 2 },
    { name: 'malformed submitted', value: { version: 1, routes: {}, journal: [{ status: 'submitted' }] }, code: 2 },
    { name: 'unknown route', value: { version: 1, routes: { drawer: 'test' }, journal: [] }, code: 2 },
    { name: 'case changed state', value: { version: 1, routes: {}, journal: [attempt('Submitted')] }, code: 2 },
    { name: 'oversized', raw: 'x'.repeat(262145), code: 2 },
    { name: 'corrupt', raw: '{bad', code: 2 },
  ];
  for (const [index, item] of cases.entries()) {
    const file = path.join(dir, `device ${index} ' $() ç.json`);
    const bytes = item.raw ?? (item.value === null ? null : JSON.stringify(item.value));
    if (bytes !== null) fs.writeFileSync(file, bytes);
    const result = spawnSync(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helper, '-DeviceFile', file],
      { encoding: 'utf8', windowsHide: true, timeout: 10000 });
    assert.ifError(result.error); assert.equal(result.status, item.code, `${item.name}: ${result.stderr} ${result.stdout}`);
    assert.equal(result.stdout, `MAWALL_DEVICE_LOOKUP_V1:${item.code === 0 ? 'CLEAR' : item.code === 1 ? 'PENDING' : 'UNKNOWN'}`);
    if (bytes !== null) assert.equal(fs.readFileSync(file, 'utf8'), bytes);
    else assert.equal(fs.existsSync(file), false);
  }
});
