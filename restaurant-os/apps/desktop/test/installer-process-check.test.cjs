'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const helper = path.join(root, 'assets', 'installer-process-check.ps1');
const source = fs.readFileSync(helper, 'utf8');
const nsis = fs.readFileSync(path.join(root, 'assets', 'installer.nsh'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('process lookup source is fixed, read-only, bounded, and excluded only from app.asar', () => {
  assert.ok(pkg.build.files.includes('!assets/installer-process-check.ps1'));
  assert.match(nsis, /File "\/oname=\$PLUGINSDIR\\mawall-process-check\.ps1" "\$\{BUILD_RESOURCES_DIR\}\\installer-process-check\.ps1"/);
  const func = nsis.match(/Function mawallFindRunningProcess\r?\n([\s\S]*?)FunctionEnd/)[1];
  assert.match(func, /nsExec::ExecToStack \/TIMEOUT=10000 '[^\r\n]*-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "\$PLUGINSDIR\\mawall-process-check\.ps1" -InstallDirectory "\$INSTDIR\\\." -ExecutableName "\$\{PRODUCT_FILENAME\}\.exe"'/);
  assert.doesNotMatch(func, /\$\{APP_EXECUTABLE_FILENAME\}/, 'this include is compiled before common.nsh defines the alias');
  assert.match(func, /Pop \$R0\s+Pop \$R4/);
  assert.match(func, /StrCpy \$mawallProcessResult 2/);
  assert.match(func, /\$\{If\} \$R0 == 0\s+\$\{If\} \$R4 == "MAWALL_PROCESS_LOOKUP_V1:PRESENT"\s+StrCpy \$mawallProcessResult 0/);
  assert.match(func, /\$\{ElseIf\} \$R0 == 1\s+\$\{If\} \$R4 == "MAWALL_PROCESS_LOOKUP_V1:ABSENT"\s+StrCpy \$mawallProcessResult 1/);
  assert.match(source, /\$processes = @\(Get-CimInstance -ClassName Win32_Process -Property Name,ProcessId,CreationDate,ExecutablePath -OperationTimeoutSec 5 -ErrorAction Stop\)/);
  assert.match(source, /GetFinalPathNameByHandle/);
  assert.doesNotMatch(source, /Stop-Process|Start-Process|Invoke-Expression|Set-ExecutionPolicy|Set-ItemProperty|Remove-Item|taskkill/i);
  assert.doesNotMatch(func, /Set-ExecutionPolicy|-Command|-EncodedCommand|findstr|tasklist/);
  assert.equal((source.match(/Get-CimInstance -ClassName/g) || []).length, 1, 'one complete fresh enumeration; no PID cache or second identity lookup');
});

test('Windows PowerShell 5.1 executes the real helper against controlled CIM snapshots and real path handles', { skip: process.platform !== 'win32' }, t => {
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  assert.ok(fs.existsSync(powershell), 'Windows certification requires the native PS5.1 runtime');
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'mawall-process-lookup-test-'));
  const install = path.join(workspace, "MaWall ' $() ç");
  const outside = install + '-old';
  const alias = path.join(workspace, 'physical-alias');
  t.after(() => {
    const owned = fs.realpathSync(workspace);
    assert.equal(path.dirname(owned).toLowerCase(), fs.realpathSync(os.tmpdir()).toLowerCase());
    assert.ok(path.basename(owned).startsWith('mawall-process-lookup-test-'));
    if (fs.existsSync(alias)) {
      assert.ok(fs.lstatSync(alias).isSymbolicLink());
      assert.equal(fs.realpathSync(alias).toLowerCase(), fs.realpathSync(install).toLowerCase());
      fs.rmdirSync(alias);
    }
    fs.rmSync(owned, { recursive: true, force: false });
  });
  fs.mkdirSync(path.join(install, 'sub'), { recursive: true });
  fs.mkdirSync(outside);
  for (const folder of [install, path.join(install, 'sub'), outside]) fs.writeFileSync(path.join(folder, 'MaWall.exe'), 'fixture metadata only; never executed');
  fs.symlinkSync(install, alias, 'junction');
  const row = (executable, extra = {}) => ({ Name:'MaWall.exe', ProcessId:1234, CreationDate:'valid', ExecutablePath:executable, ...extra });
  const cases = [
    { name:'complete empty query', rows:[], code:1 },
    { name:'unrelated protected process', rows:[{ Name:'System', ProcessId:4, CreationDate:null, ExecutablePath:null }], code:1 },
    { name:'installed process', rows:[row(path.join(install, 'MaWall.exe'))], code:0 },
    { name:'case-insensitive name and path', rows:[row(path.join(install, 'MaWall.exe').toLowerCase(), { Name:'mawall.EXE' })], code:0 },
    { name:'real subdirectory is included', rows:[row(path.join(install, 'sub', 'MaWall.exe'))], code:0 },
    { name:'same prefix is not membership', rows:[row(path.join(outside, 'MaWall.exe'))], code:1 },
    { name:'junction alias of the installation', rows:[row(path.join(alias, 'MaWall.exe'))], code:0 },
    { name:'junction installation path', install:alias, rows:[row(path.join(install, 'MaWall.exe'))], code:0 },
    { name:'fresh install directory', install:path.join(workspace, 'new', 'nested'), rows:[], code:1 },
    { name:'target access denied or path absent', rows:[row(null)], code:2 },
    { name:'target creation absent', rows:[row(path.join(outside, 'MaWall.exe'), { CreationDate:null })], code:2 },
    { name:'fractional PID rejected', rows:[row(path.join(outside, 'MaWall.exe'), { ProcessId:2.5 })], code:2 },
    { name:'unknown metadata among many cannot certify absence', rows:[row(path.join(outside, 'MaWall.exe')), row(null, { ProcessId:1235 })], code:2 },
    { name:'unresolvable external image', rows:[row(path.join(workspace, 'missing', 'MaWall.exe'))], code:2 },
    { name:'relative process path', rows:[row('MaWall.exe')], code:2 },
    { name:'provider error after partial results', rows:[row(path.join(outside, 'MaWall.exe'))], providerError:true, code:2 },
    { name:'invalid enumeration', rows:[{ Name:null }], code:2 },
    { name:'same PID now points to this installation', rows:[row(path.join(install, 'MaWall.exe'))], code:0 },
    { name:'same PID now points elsewhere', rows:[row(path.join(outside, 'MaWall.exe'))], code:1 },
    { name:'invalid input path', install:'relative', rows:[], code:2 },
    { name:'wildcard executable is data and rejected', executable:'MaWall*.exe', rows:[], code:2 },
  ];
  for (const item of cases) {
    const payload = Buffer.from(JSON.stringify({ providerError:false, ...item, helper, install:item.install || install, executable:item.executable || 'MaWall.exe' }), 'utf8').toString('base64');
    const wrapper = `
$ErrorActionPreference = 'Stop'
$fixture = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${payload}')))
function Get-CimInstance {
  [CmdletBinding()]param([string]$ClassName, [string[]]$Property, [uint32]$OperationTimeoutSec)
  if ($ClassName -ne 'Win32_Process' -or $OperationTimeoutSec -ne 5 -or ($Property -join ',') -ne 'Name,ProcessId,CreationDate,ExecutablePath') { throw 'Query contract changed.' }
  foreach ($entry in $fixture.rows) {
    if ($entry.CreationDate -eq 'valid') { $entry.CreationDate = [DateTime]::UtcNow }
    Write-Output $entry
  }
  if ($fixture.providerError) { Write-Error 'Injected provider failure after enumeration started.' }
}
& $fixture.helper -InstallDirectory $fixture.install -ExecutableName $fixture.executable
exit $LASTEXITCODE
`;
    const result = spawnSync(powershell, ['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-EncodedCommand', Buffer.from(wrapper, 'utf16le').toString('base64')], { encoding:'utf8', windowsHide:true, timeout:20000 });
    assert.ifError(result.error);
    assert.equal(result.signal, null, item.name);
    assert.equal(result.status, item.code, `${item.name}: ${result.stderr}`);
    assert.equal(result.stdout, `MAWALL_PROCESS_LOOKUP_V1:${item.code === 0 ? 'PRESENT' : item.code === 1 ? 'ABSENT' : 'ERROR'}`, item.name);
  }
});
