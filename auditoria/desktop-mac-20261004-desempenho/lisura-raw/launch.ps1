param([string]$Exe, [string]$AppDir, [int]$Affinity = 0)
# Marca o instante do lancamento (a bancada mede tudo a partir dele) e, se pedido, prende o Electron
# a poucos nucleos logicos, como um MacBook Intel de 2 nucleos. Os processos filhos (GPU, paginas,
# rede) nascem depois e herdam a mascara.
$env:LISURA_LAUNCH_EPOCH = [string][DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$p = Start-Process -FilePath $Exe -ArgumentList ('"' + $AppDir + '"') -PassThru
if ($Affinity -gt 0) { try { $p.ProcessorAffinity = [IntPtr]$Affinity } catch { Write-Output "affinity-failed" } }
$p.WaitForExit()
exit $p.ExitCode
