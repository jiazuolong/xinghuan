using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;

// HAPI runs git.exe from detached sessions without windowsHide. This entry
// point must itself be a Windows GUI executable so no console opens before Main.
internal static class BackgroundGit
{
    [DllImport("kernel32.dll")]
    static extern bool AttachConsole(uint processId);

    static int Main()
    {
        var git = Environment.GetEnvironmentVariable("XINGHUAN_GIT");
        if (String.IsNullOrEmpty(git) || String.Equals(git, typeof(BackgroundGit).Assembly.Location,
            StringComparison.OrdinalIgnoreCase)) return 1;

        // Keep the exact argument string, including quoting. Never invoke a shell.
        var line = Environment.CommandLine;
        int end = line[0] == '"' ? line.IndexOf('"', 1) + 1 : line.IndexOfAny(new[] { ' ', '\t' });
        bool background = !AttachConsole(UInt32.MaxValue);
        var start = new ProcessStartInfo(git, end < 0 ? "" : line.Substring(end)) {
            UseShellExecute = false, CreateNoWindow = background,
            RedirectStandardOutput = background
        };
        try {
            using (var child = Process.Start(start)) {
                // Detached callers supply a pipe. Keep binary output byte-for-byte.
                if (background) child.StandardOutput.BaseStream.CopyTo(Console.OpenStandardOutput());
                child.WaitForExit();
                return child.ExitCode;
            }
        } catch (Win32Exception) { return 1; }
        catch (System.IO.IOException) { return 1; }
    }
}
