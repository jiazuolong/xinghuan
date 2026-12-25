using System;
using System.ComponentModel;
using System.Net;
using System.Runtime.InteropServices;

// Called by Connect-Local.ps1. Both local endpoints use IPv4 loopback.
public static class LocalListener
{
    const int IPv4 = 2, OwnerPidListener = 3, InsufficientBuffer = 122;

    [DllImport("iphlpapi.dll")]
    static extern int GetExtendedTcpTable(IntPtr table, ref int size, bool sort,
        int family, int tableClass, int reserved);

    [StructLayout(LayoutKind.Sequential)]
    struct TcpRow
    {
        public int State, Address, Port, RemoteAddress, RemotePort, Pid;
    }

    // 0 means unused. A wildcard, non-loopback or ambiguous binding fails closed.
    public static int Owner(ushort port)
    {
        int size = 0;
        IntPtr table = IntPtr.Zero;
        try {
            int result;
            while ((result = GetExtendedTcpTable(table, ref size, false, IPv4, OwnerPidListener, 0))
                == InsufficientBuffer) {
                table = table == IntPtr.Zero ? Marshal.AllocHGlobal(size) : Marshal.ReAllocHGlobal(table, (IntPtr)size);
            }
            if (result != 0) throw new Win32Exception(result);
            int count = Marshal.ReadInt32(table), stride = Marshal.SizeOf(typeof(TcpRow)), owner = 0;
            for (int i = 0; i < count; i++) {
                var row = (TcpRow)Marshal.PtrToStructure(table + 4 + i * stride, typeof(TcpRow));
                if ((ushort)IPAddress.NetworkToHostOrder((short)row.Port) != port) continue;
                if (owner != 0 || row.Address != 0x0100007f || row.Pid <= 0) return -1;
                owner = row.Pid;
            }
            return owner;
        } finally {
            Marshal.FreeHGlobal(table);
        }
    }
}
