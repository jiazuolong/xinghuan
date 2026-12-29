using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Json = System.Collections.Generic.Dictionary<string, object>;

// HAPI serializes session setup and model switches on one ACP connection.
// A failed discovery can leave agy with only a mode and no model catalog.
// Hold only the switch request. A prompt must never be replayed.
internal sealed class ModelSelection
{
    object opening, switching;
    string session, model, request;

    static object Field(Json obj, string key)
    {
        object value;
        return obj != null && obj.TryGetValue(key, out value) ? value : null;
    }

    static Json Parse(string line)
    {
        try { return new JavaScriptSerializer().Deserialize<Json>(line); }
        catch (ArgumentException) { return null; }
        catch (InvalidOperationException) { return null; }
    }

    internal void Observe(string line)
    {
        if (!line.Contains("\"session/new\"") && !line.Contains("\"session/load\"") &&
            !line.Contains("\"session/resume\"") && !line.Contains("\"session/set_model\"")) return;
        var message = Parse(line);
        var id = Field(message, "id");
        if (id == null) return;
        var args = Field(message, "params") as Json;
        var target = Field(args, "sessionId") as string;
        switch (Field(message, "method") as string) {
            case "session/new":
            case "session/load":
            case "session/resume":
                opening = id;
                session = target;
                switching = null;
                request = null;
                break;
            case "session/set_model":
                if (opening != null || session == null || target != session) return;
                switching = id;
                model = Field(args, "modelId") as string;
                request = line;
                break;
        }
    }

    internal string TakeRetry(string line)
    {
        if (opening == null && switching == null) return null;
        var message = Parse(line);
        var id = Field(message, "id");
        if (id == null || Field(message, "method") != null) return null;
        if (id.Equals(opening)) {
            opening = null;
            var result = Field(message, "result") as Json;
            if (result == null || Field(result, "models") != null) session = null;
            else session = Field(result, "sessionId") as string ?? session;
        } else if (id.Equals(switching)) {
            switching = null;
            var retry = request;
            request = null;
            var error = Field(message, "error") as Json;
            session = null;
            if (!String.IsNullOrEmpty(model) && Field(error, "message") as string == "Unknown model ID: " + model)
                return retry;
        }
        return null;
    }
}

internal static class Antigravity
{
    static readonly Encoding Utf8 = new UTF8Encoding(false);

    static void Relay(Stream stdin, StreamReader stdout)
    {
        var selection = new ModelSelection();
        var input = new StreamReader(Console.OpenStandardInput(), Utf8);
        var output = new StreamWriter(Console.OpenStandardOutput(), Utf8) { AutoFlush = true, NewLine = "\n" };
        var agent = new StreamWriter(stdin, Utf8) { AutoFlush = true, NewLine = "\n" };
        var closed = new ManualResetEvent(false);
        ThreadPool.QueueUserWorkItem(delegate {
            try {
                string line;
                while ((line = input.ReadLine()) != null) {
                    lock (selection) selection.Observe(line);
                    lock (agent) agent.WriteLine(line);
                }
            } catch (IOException) { }
            finally {
                closed.Set();
                lock (agent) stdin.Close();
            }
        });
        string response;
        while ((response = stdout.ReadLine()) != null) {
            string retry;
            lock (selection) retry = selection.TakeRetry(response);
            if (retry == null) output.WriteLine(response);
            else {
                // agy caches a discovery failure for about ten seconds.
                if (closed.WaitOne(12000)) return;
                lock (agent) {
                    if (closed.WaitOne(0)) return;
                    agent.WriteLine(retry);
                }
            }
        }
    }

    static int Main(string[] args)
    {
        var agy = Environment.GetEnvironmentVariable("XINGHUAN_AGY");
        if (String.IsNullOrEmpty(agy) || String.Equals(agy, typeof(Antigravity).Assembly.Location,
            StringComparison.OrdinalIgnoreCase)) return 1;
        var line = Environment.CommandLine;
        int end = line[0] == '"' ? line.IndexOf('"', 1) + 1 : line.IndexOfAny(new[] { ' ', '\t' });
        bool acp = args.Length == 1 && args[0] == "acp";
        var start = new ProcessStartInfo(agy, end < 0 ? "" : line.Substring(end)) {
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
        };
        if (acp) start.StandardOutputEncoding = Utf8;
        try {
            using (var child = Process.Start(start)) {
                var errors = child.StandardError.BaseStream.CopyToAsync(Console.OpenStandardError());
                var stdin = child.StandardInput.BaseStream;
                if (acp) Relay(stdin, child.StandardOutput);
                else {
                    // Preserve the native CLI's byte streams, including model discovery.
                    ThreadPool.QueueUserWorkItem(delegate {
                        try { Console.OpenStandardInput().CopyTo(stdin); }
                        catch (IOException) { }
                        finally { stdin.Close(); }
                    });
                    child.StandardOutput.BaseStream.CopyTo(Console.OpenStandardOutput());
                }
                child.WaitForExit();
                errors.GetAwaiter().GetResult();
                return child.ExitCode;
            }
        } catch (Win32Exception) { return 1; }
        catch (IOException) { return 1; }
    }
}
