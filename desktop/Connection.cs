using System;
using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

// Only the installed connector sees the local credentials. Never log its output.
internal sealed class Connection
{
    public int port { get; set; }
    public string token { get; set; }
    public string machineId { get; set; }
    public string[] roots { get; set; }
    public string Origin { get { return "http://127.0.0.1:" + port; } }

    public static async Task<Connection> Open(string script, bool local, string project = null)
    {
        var shell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
        var start = new ProcessStartInfo(shell, "-NoLogo -NoProfile -NonInteractive -File \"" + script + "\"") {
            WorkingDirectory = Path.GetDirectoryName(script),
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true
        };
        if (local) {
            start.StandardOutputEncoding = System.Text.Encoding.UTF8;
            start.EnvironmentVariables["XINGHUAN_PROJECT"] = project ?? "";
        }
        using (var process = Process.Start(start)) {
            var output = process.StandardOutput.ReadLineAsync();
            process.BeginErrorReadLine();
            if (!await Task.Run(() => process.WaitForExit(65000))) {
                if (!process.HasExited) process.Kill();
                throw new TimeoutException();
            }
            if (local && process.ExitCode == 2) throw new FileNotFoundException();
            if (process.ExitCode == 3) throw new InvalidDataException();
            if (local && process.ExitCode == 4) throw new UnauthorizedAccessException();
            if (process.ExitCode != 0) throw new IOException();
            // A new SSH tunnel may outlive its launcher and keep the pipe open.
            if (await Task.WhenAny(output, Task.Delay(3000)) != output) throw new TimeoutException();
            var connection = new JavaScriptSerializer().Deserialize<Connection>(await output);
            if (connection == null || connection.port < 1 || connection.port > 65535 ||
                (local && (String.IsNullOrWhiteSpace(connection.machineId) || connection.roots == null)) ||
                !Regex.IsMatch(connection.token ?? "", @"\A[A-Za-z0-9_-]{43}\z"))
                throw new InvalidDataException();
            return connection;
        }
    }
}
