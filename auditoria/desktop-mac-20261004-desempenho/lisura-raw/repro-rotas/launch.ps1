param([string]$Exe, [string]$AppDir, [int]$Affinity = 5)
# 2 nucleos (como um MacBook Intel de 2 nucleos); os processos filhos herdam a mascara.
$p = Start-Process -FilePath $Exe -ArgumentList ('"' + $AppDir + '"') -PassThru
try { $p.ProcessorAffinity = [IntPtr]$Affinity } catch { Write-Output "affinity-failed" }
if (-not $p.WaitForExit(240000)) { Get-Process electron -ErrorAction SilentlyContinue | Stop-Process -Force }
