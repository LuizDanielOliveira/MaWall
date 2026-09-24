# Fixed, packaged Windows RAW spooler bridge. Input is JSON on stdin, never command text.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
    $requestText = [Console]::In.ReadToEnd()
    if ($requestText.Length -gt 351000) { throw 'Input too large' }
    $request = ConvertFrom-Json -InputObject $requestText
    if ($request.printerName -isnot [string] -or $request.printerName.Length -lt 1 -or $request.printerName.Length -gt 256 -or $request.printerName -match '[\x00-\x1f\x7f]') { throw 'Invalid printer' }
    if ($request.attemptId -isnot [string] -or $request.attemptId -notmatch '^[a-f0-9-]{36}$') { throw 'Invalid attempt' }
    if ($request.base64 -isnot [string] -or $request.base64.Length -gt 349528 -or $request.base64 -notmatch '^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$') { throw 'Invalid data' }
    $bytes = [Convert]::FromBase64String($request.base64)
    if ($bytes.Length -lt 1 -or $bytes.Length -gt 262144 -or [Convert]::ToBase64String($bytes) -cne $request.base64) { throw 'Invalid data' }
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MaWallRawSpooler {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct DOC_INFO_1 {
        [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPWStr)] public string pDatatype;
    }
    [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    static extern bool OpenPrinter(string name, out IntPtr handle, IntPtr defaults);
    [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern uint StartDocPrinter(IntPtr handle, uint level, ref DOC_INFO_1 info);
    [DllImport("winspool.drv", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)]
    static extern bool StartPagePrinter(IntPtr handle);
    [DllImport("winspool.drv", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)]
    static extern bool WritePrinter(IntPtr handle, byte[] bytes, uint count, out uint written);
    [DllImport("winspool.drv", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)]
    static extern bool EndPagePrinter(IntPtr handle);
    [DllImport("winspool.drv", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)]
    static extern bool EndDocPrinter(IntPtr handle);
    [DllImport("winspool.drv", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)]
    static extern bool AbortPrinter(IntPtr handle);
    [DllImport("winspool.drv", SetLastError = true)] [return: MarshalAs(UnmanagedType.Bool)]
    static extern bool ClosePrinter(IntPtr handle);

    public static bool Submit(string name, string attemptId, byte[] bytes) {
        IntPtr printer;
        if (!OpenPrinter(name, out printer, IntPtr.Zero)) return false;
        bool started = false;
        bool submitted = false;
        try {
            DOC_INFO_1 document = new DOC_INFO_1 { pDocName = "MaWall " + attemptId, pOutputFile = null, pDatatype = "RAW" };
            if (StartDocPrinter(printer, 1, ref document) == 0) return false;
            started = true;
            if (!StartPagePrinter(printer)) return false;
            uint written;
            if (!WritePrinter(printer, bytes, (uint)bytes.Length, out written) || written != bytes.Length) return false;
            if (!EndPagePrinter(printer) || !EndDocPrinter(printer)) return false;
            submitted = true;
            return true;
        } finally {
            if (started && !submitted) AbortPrinter(printer);
            ClosePrinter(printer);
        }
    }
}
'@
    if (-not [MaWallRawSpooler]::Submit($request.printerName, $request.attemptId, $bytes)) { throw 'Submission uncertain' }
    [Console]::Out.WriteLine('{"status":"submitted"}')
    exit 0
} catch {
    # No exception text: the receipt and device metadata must not leak into logs.
    [Console]::Out.WriteLine('{"status":"uncertain"}')
    exit 1
}
