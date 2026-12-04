Add-Type -Language CSharp @"
using System;
using System.Runtime.InteropServices;
public class IdleCheck {
    [StructLayout(LayoutKind.Sequential)]
    struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
    [DllImport("user32.dll")]
    static extern bool GetLastInputInfo(ref LASTINPUTINFO p);
    public static double Minutes() {
        LASTINPUTINFO lii = new LASTINPUTINFO();
        lii.cbSize = (uint)Marshal.SizeOf(lii);
        if (!GetLastInputInfo(ref lii)) return -1;
        return Math.Round((Environment.TickCount - (uint)lii.dwTime) / 60000.0, 1);
    }
}
"@
[IdleCheck]::Minutes()
