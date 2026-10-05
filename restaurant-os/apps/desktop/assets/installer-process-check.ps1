param(
  [Parameter(Mandatory = $true)][string]$InstallDirectory,
  [Parameter(Mandatory = $true)][string]$ExecutableName
)

# Fixed installer source, invoked with -File and data arguments. Read-only:
# no process is signalled, terminated or retained between invocations.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-MawallFullPath([string]$Value) {
  if ([string]::IsNullOrWhiteSpace($Value) -or
      $Value -match '[\x00-\x1f]' -or
      $Value.StartsWith('\\.\', [StringComparison]::Ordinal) -or
      $Value.StartsWith('\\?\', [StringComparison]::Ordinal) -or
      $Value -notmatch '^(?:[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+(?:[\\/]|$))') {
    throw 'Invalid absolute Windows path.'
  }
  $full = [IO.Path]::GetFullPath($Value)
  $root = [IO.Path]::GetPathRoot($full)
  if ($full.Length -gt $root.Length) { $full = $full.TrimEnd([char[]]'\/') }
  return $full
}

function Get-MawallPhysicalPath([string]$Value) {
  $resolved = [MawallInstaller.NativePath]::Resolve($Value)
  if ($resolved.StartsWith('\\?\UNC\', [StringComparison]::OrdinalIgnoreCase)) {
    $resolved = '\\' + $resolved.Substring(8)
  } elseif ($resolved.StartsWith('\\?\', [StringComparison]::Ordinal)) {
    $resolved = $resolved.Substring(4)
  }
  return Get-MawallFullPath $resolved
}

function Get-MawallInstallPath([string]$Value) {
  # A fresh installation may not have its directory yet. Resolve its nearest
  # existing ancestor physically, then append only the absent path segments.
  $current = Get-MawallFullPath $Value
  $missing = [Collections.Generic.List[string]]::new()
  while ($true) {
    try {
      $item = Get-Item -LiteralPath $current -Force -ErrorAction Stop
      if (-not $item.PSIsContainer) { throw 'Installation path is not a directory.' }
      $physical = Get-MawallPhysicalPath $item.FullName
      for ($index = $missing.Count - 1; $index -ge 0; $index--) {
        $physical = [IO.Path]::Combine($physical, $missing[$index])
      }
      return Get-MawallFullPath $physical
    } catch [System.Management.Automation.ItemNotFoundException] {
      $parent = [IO.Path]::GetDirectoryName($current)
      if ([string]::IsNullOrEmpty($parent) -or $parent -eq $current) { throw }
      $missing.Add([IO.Path]::GetFileName($current))
      $current = $parent
    }
  }
}

function Test-MawallInstallMember([string]$File, [string]$Directory) {
  $prefix = $Directory.TrimEnd([char[]]'\/') + '\'
  return $File.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)
}

try {
  if ([string]::IsNullOrWhiteSpace($ExecutableName) -or
      $ExecutableName -match '[\\/:*?"<>|\x00-\x1f]' -or
      -not $ExecutableName.EndsWith('.exe', [StringComparison]::OrdinalIgnoreCase) -or
      [IO.Path]::GetFileName($ExecutableName) -ne $ExecutableName) {
    throw 'Invalid executable name.'
  }
  $validatedDirectory = Get-MawallFullPath $InstallDirectory
  if (-not ('MawallInstaller.NativePath' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;
namespace MawallInstaller {
  public static class NativePath {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern SafeFileHandle CreateFile(string path, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern uint GetFinalPathNameByHandle(SafeFileHandle file, StringBuilder path, uint size, uint flags);
    public static string Resolve(string path) {
      // Metadata handle, all sharing enabled: neither file data nor ownership
      // is modified. BACKUP_SEMANTICS also permits opening a directory.
      using (SafeFileHandle handle = CreateFile(path, 0, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero)) {
        if (handle.IsInvalid) throw new Win32Exception(Marshal.GetLastWin32Error());
        StringBuilder result = new StringBuilder(32768);
        uint length = GetFinalPathNameByHandle(handle, result, (uint)result.Capacity, 0);
        if (length == 0) throw new Win32Exception(Marshal.GetLastWin32Error());
        if (length >= result.Capacity) throw new InvalidOperationException("Physical path exceeds the supported bound.");
        return result.ToString();
      }
    }
  }
}
'@ -ErrorAction Stop
  }
  $physicalDirectory = Get-MawallInstallPath $validatedDirectory
  # Materialize the entire successful CIM result before deciding absence.
  # No WQL contains caller-controlled names or paths. Unknown target metadata
  # is an error, not evidence that the application has gone away.
  $processes = @(Get-CimInstance -ClassName Win32_Process -Property Name,ProcessId,CreationDate,ExecutablePath -OperationTimeoutSec 5 -ErrorAction Stop)
  $found = $false
  foreach ($process in $processes) {
    if ($null -eq $process -or $process.Name -isnot [string] -or [string]::IsNullOrWhiteSpace($process.Name)) {
      throw 'Invalid process enumeration.'
    }
    if (-not [string]::Equals($process.Name, $ExecutableName, [StringComparison]::OrdinalIgnoreCase)) { continue }
    if (($process.ProcessId -isnot [uint32] -and $process.ProcessId -isnot [int32] -and $process.ProcessId -isnot [int64]) -or
        [long]$process.ProcessId -le 0 -or [long]$process.ProcessId -gt [uint32]::MaxValue -or
        $process.CreationDate -isnot [DateTime] -or
        $process.ExecutablePath -isnot [string] -or [string]::IsNullOrWhiteSpace($process.ExecutablePath)) {
      throw 'Target process identity is not readable.'
    }
    $processPath = Get-MawallFullPath $process.ExecutablePath
    # Lexical membership already proves that an installed image is in use,
    # even if its backing file has disappeared while the process stays alive.
    if (Test-MawallInstallMember $processPath $validatedDirectory) { $found = $true; continue }
    $physicalProcessPath = Get-MawallPhysicalPath $processPath
    if (Test-MawallInstallMember $physicalProcessPath $physicalDirectory) { $found = $true }
  }
  if ($found) { [Console]::Write('MAWALL_PROCESS_LOOKUP_V1:PRESENT'); exit 0 }
  [Console]::Write('MAWALL_PROCESS_LOOKUP_V1:ABSENT'); exit 1
} catch {
  # A marker is required in addition to the exit code: PowerShell itself can
  # return 1 for syntax/policy/parameter errors before this source executes.
  [Console]::Write('MAWALL_PROCESS_LOOKUP_V1:ERROR'); exit 2
}
