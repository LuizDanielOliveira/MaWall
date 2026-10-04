param([string]$Exe, [string]$AppDir)
# Abaixo do normal: outro agente mede o painel no mesmo computador; os filhos do Electron herdam a classe.
$p = Start-Process -FilePath $Exe -ArgumentList ('"' + $AppDir + '"') -PassThru
try { $p.PriorityClass = 'BelowNormal' } catch {}
$p.WaitForExit()
exit $p.ExitCode
