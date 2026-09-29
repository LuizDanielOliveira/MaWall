param([Parameter(Mandatory=$true)][string]$Dist,[Parameter(Mandatory=$true)][string]$Out,[Parameter(Mandatory=$true)][string]$TraceRaw)
$ErrorActionPreference='Stop'
$taskRoot=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$nodePath='C:\Users\Luiz\.mawall-toolchain\node-v22.23.2-win-x64\node.exe'
$env:PATH=(Split-Path $nodePath)+';'+$env:PATH
$distPath=(Resolve-Path (Join-Path $taskRoot $Dist)).Path
$outPath=[IO.Path]::GetFullPath((Join-Path $taskRoot $Out))
$tracePath=[IO.Path]::GetFullPath((Join-Path $taskRoot $TraceRaw))
foreach($ownedPath in @($distPath,$outPath,$tracePath)){if($ownedPath.Contains('"')){throw 'Quotes are not allowed in evidence paths'}}
if(-not $distPath.StartsWith((Join-Path $taskRoot '.tmp')+[IO.Path]::DirectorySeparatorChar)){throw 'Artifact must be an owned .tmp pin'}
if(-not $tracePath.StartsWith((Join-Path $taskRoot '.tmp')+[IO.Path]::DirectorySeparatorChar)){throw 'Raw trace path must be owned .tmp'}
if(-not $outPath.StartsWith((Join-Path $taskRoot 'docs\reviews\entregas-v4-2026-09-29\evidencias')+[IO.Path]::DirectorySeparatorChar)){throw 'Evidence path must stay within this review'}
if((Test-Path (Join-Path $outPath 'runner.log')) -or (Test-Path $tracePath)){throw 'Use new output directories and preserve previous evidence'}
New-Item -ItemType Directory -Path $outPath -Force | Out-Null
$arguments=@('.tmp/supervise-portal-return-visible.mjs',('"'+$distPath+'"'),('"'+$outPath+'"'),('"'+$tracePath+'"'))
$process=Start-Process -FilePath $nodePath -ArgumentList $arguments -WorkingDirectory $taskRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $outPath 'supervisor.stdout.log') -RedirectStandardError (Join-Path $outPath 'supervisor.stderr.log')
[pscustomobject]@{supervisorPid=$process.Id;startedAt=[DateTime]::UtcNow.ToString('o');output=$outPath;rawTraces=$tracePath} | ConvertTo-Json

