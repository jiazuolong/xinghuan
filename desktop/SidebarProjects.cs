using Microsoft.Web.WebView2.Core;
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Web.Script.Serialization;

// WebView profiles are InPrivate. Persist only the sidebar preference, in a
// host-selected file. A project key is opaque data, never a filesystem target.
internal sealed class SidebarProjects
{
    readonly string hiddenFile;
    readonly string orderFile;
    readonly JavaScriptSerializer json = new JavaScriptSerializer();

    public SidebarProjects(bool local, string profile)
    {
        var name = local ? "Local.json" : "Remote-" + profile + ".json";
        hiddenFile = Path.Combine(Program.Data, "Sidebar", name);
        orderFile = Path.Combine(Program.Data, "Sidebar", "Order", name);
    }

    string[] Read(string path)
    {
        return File.Exists(path) ? json.Deserialize<string[]>(File.ReadAllText(path)) : new string[0];
    }

    void Save(string path, IEnumerable<string> keys)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        var temp = path + ".tmp";
        File.WriteAllText(temp, json.Serialize(keys));
        if (File.Exists(path)) File.Replace(temp, path, null);
        else File.Move(temp, path);
    }

    public void Handle(CoreWebView2 browser, string message)
    {
        if (message.Length > json.MaxJsonLength || !message.StartsWith("[", StringComparison.Ordinal)) return;
        try {
            var args = json.Deserialize<string[]>(message);
            if (args.Length == 0 || args[0] != "sidebar-projects") return;
            var hidden = new HashSet<string>(Read(hiddenFile));
            var order = Read(orderFile);
            string[] removed = null;
            if (args.Length >= 4 && args[1] == "order") {
                order = args.Skip(2).Distinct().ToArray();
                Save(orderFile, order);
            } else if (args.Length >= 3) {
                var keys = args.Skip(2).Where(key => !String.IsNullOrEmpty(key));
                if (args[1] == "hide") {
                    removed = keys.Where(hidden.Add).ToArray();
                    if (removed.Length == 0) return;
                } else if (args[1] == "show") {
                    hidden.ExceptWith(keys);
                } else return;
                Save(hiddenFile, hidden);
            }
            browser.PostWebMessageAsJson(json.Serialize(new { type = "sidebar-projects", hidden, order, removed }));
        } catch (Exception) {
            browser.PostWebMessageAsString("sidebar-failed");
        }
    }
}
