$ErrorActionPreference = 'Stop'
$node = 'C:/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64/node.exe'
$web = 'C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/web'
$tests = @(Get-ChildItem -LiteralPath (Join-Path $web 'src/lib') -File | Where-Object {
  $_.Name -like '*.test.mjs' -and $_.Name -match '^(kds-|orders-|section-|live-clock|query-presentation|retained-scope|operational-dialogs|legacy-dialogs|delivery-(focus|cold-focus|modal|settlement|map)|document-)'
} | Sort-Object Name | ForEach-Object FullName)
if ($tests.Count -lt 45) { throw 'Related suite selection unexpectedly small.' }
foreach ($required in @('orders-activation-clock.behavior.test.mjs','section-portal-retention.behavior.test.mjs','section-portal-owner.behavior.test.mjs')) {
  if (-not ($tests | Where-Object { [IO.Path]::GetFileName($_) -eq $required })) { throw ('Missing new regression suite: ' + $required) }
}
Write-Output ('Related suite files: ' + $tests.Count)
& $node --test --test-concurrency=1 @tests
exit $LASTEXITCODE
