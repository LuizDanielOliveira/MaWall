param([Parameter(Mandatory = $true)][string]$DeviceFile)

# Read only. This gate also runs when MaWall is already closed: process absence does not
# prove that the previous spooler operation completed. Never repair or acknowledge here.
$ErrorActionPreference = 'Stop'
function Test-SafeInteger($value) {
  return ($null -ne $value -and $value -isnot [string] -and $value -isnot [bool] -and
    $value -ge 0 -and $value -le 9007199254740991 -and [Math]::Floor($value) -eq $value)
}
function Test-PrinterName($value) {
  return ($value -is [string] -and $value.Trim().Length -gt 0 -and $value.Length -le 256 -and
    $value -notmatch '[\x00-\x1f\x7f]')
}
try {
  if (-not (Test-Path -LiteralPath $DeviceFile)) {
    [Console]::Out.Write('MAWALL_DEVICE_LOOKUP_V1:CLEAR')
    exit 0
  }
  $item = Get-Item -LiteralPath $DeviceFile
  if ($item.PSIsContainer -or $item.Length -gt 262144) { throw 'invalid state' }
  $state = Get-Content -LiteralPath $DeviceFile -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($state -isnot [PSCustomObject] -or $state.version -is [string] -or $state.version -is [bool] -or
      $state.version -ne 1 -or $state.routes -isnot [PSCustomObject] -or $null -eq $state.journal -or
      $state.journal -isnot [System.Array] -or $state.journal.Count -gt 100) { throw 'invalid state' }
  foreach ($route in $state.routes.PSObject.Properties) {
    if ($route.Name -cnotin @('kitchen', 'bar', 'cashier') -or -not (Test-PrinterName $route.Value)) { throw 'invalid route' }
  }
  foreach ($entry in $state.journal) {
    if ($entry -isnot [PSCustomObject] -or $entry.status -cnotin @('submitting', 'submitted', 'uncertain', 'acknowledged') -or
        $entry.attemptId -cnotmatch '^[a-f0-9-]{36}$' -or $entry.fingerprint -cnotmatch '^[a-f0-9]{64}$' -or
        $entry.role -cnotin @('kitchen', 'bar', 'cashier') -or -not (Test-PrinterName $entry.printerName) -or
        -not (Test-SafeInteger $entry.createdAt) -or -not (Test-SafeInteger $entry.updatedAt) -or $entry.updatedAt -lt $entry.createdAt -or
        ($null -ne $entry.kind -and $entry.kind -cnotin @('receipt', 'printer-test', 'drawer'))) { throw 'invalid state' }
    if ($entry.status -cin @('submitting', 'uncertain')) {
      [Console]::Out.Write('MAWALL_DEVICE_LOOKUP_V1:PENDING')
      exit 1
    }
  }
  [Console]::Out.Write('MAWALL_DEVICE_LOOKUP_V1:CLEAR')
  exit 0
} catch {
  [Console]::Out.Write('MAWALL_DEVICE_LOOKUP_V1:UNKNOWN')
  exit 2
}
