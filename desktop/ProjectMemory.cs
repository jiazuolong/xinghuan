using Microsoft.Web.WebView2.Core;
using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

// Only explicit pins leave the InPrivate page. The page never supplies a path.
// Bind both the file and its DPAPI protection to this workspace and project.
internal sealed class ProjectMemory
{
    readonly string directory;
    readonly string workspace;
    readonly JavaScriptSerializer json = new JavaScriptSerializer();

    public ProjectMemory(string root, bool local, string profile)
    {
        directory = Path.Combine(root, "Memory");
        workspace = local ? "Local" : "Remote-" + profile;
    }

    public string Exchange(string key, string value)
    {
        if (String.IsNullOrEmpty(key)) throw new InvalidDataException();
        byte[] scope;
        using (var hash = SHA256.Create())
            scope = hash.ComputeHash(Encoding.UTF8.GetBytes(workspace + "\0" + key));
        var path = Path.Combine(directory, BitConverter.ToString(scope).Replace("-", "") + ".bin");
        if (value == null) {
            if (!File.Exists(path)) return "[]";
            var data = ProtectedData.Unprotect(File.ReadAllBytes(path), scope, DataProtectionScope.CurrentUser);
            return Encoding.UTF8.GetString(data);
        }
        if (value == "[]") {
            if (File.Exists(path)) File.Delete(path);
            return value;
        }
        Directory.CreateDirectory(directory);
        var encrypted = ProtectedData.Protect(Encoding.UTF8.GetBytes(value), scope, DataProtectionScope.CurrentUser);
        var temp = path + ".tmp";
        File.WriteAllBytes(temp, encrypted);
        if (File.Exists(path)) File.Replace(temp, path, null);
        else File.Move(temp, path);
        return value;
    }

    public void Handle(CoreWebView2 browser, string message)
    {
        if (message.Length > 256 * 1024) return;
        string id = null;
        string value = null;
        try {
            var args = json.Deserialize<Dictionary<string, string>>(message);
            if (args["type"] != "project-memory") return;
            id = args["id"];
            value = Exchange(args["key"], args["value"]);
        } catch (Exception) {
            // A failed read must never look like an empty, writable project.
            if (id == null) return;
        }
        browser.PostWebMessageAsJson(json.Serialize(new { type = "project-memory", id, value }));
    }
}
