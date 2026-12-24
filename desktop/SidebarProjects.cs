using Microsoft.Web.WebView2.Core;
using System;
using System.Collections.Generic;
using System.IO;
using System.Web.Script.Serialization;

// WebView profiles are InPrivate. Persist only the sidebar preference, in a
// host-selected file. A project key is opaque data, never a filesystem target.
internal sealed class SidebarProjects
{
    readonly string file;
    readonly JavaScriptSerializer json = new JavaScriptSerializer();

    public SidebarProjects(bool local, string profile)
    {
        file = Path.Combine(Program.Data, "Sidebar", local ? "Local.json" : "Remote-" + profile + ".json");
    }

    public void Handle(CoreWebView2 browser, string message)
    {
        if (message.Length > 65536 || !message.StartsWith("[", StringComparison.Ordinal)) return;
        try {
            var args = json.Deserialize<string[]>(message);
            if (args.Length == 0 || args[0] != "sidebar-projects") return;
            var hidden = new HashSet<string>(File.Exists(file)
                ? json.Deserialize<string[]>(File.ReadAllText(file)) : new string[0]);
            string removed = null;
            if (args.Length == 3 && !String.IsNullOrEmpty(args[2])) {
                if (args[1] == "hide") {
                    if (!hidden.Add(args[2])) return;
                    removed = args[2];
                } else if (args[1] == "show") {
                    if (!hidden.Remove(args[2])) return;
                } else return;
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                var temp = file + ".tmp";
                File.WriteAllText(temp, json.Serialize(hidden));
                if (File.Exists(file)) File.Replace(temp, file, null);
                else File.Move(temp, file);
            }
            browser.PostWebMessageAsJson(json.Serialize(new { type = "sidebar-projects", hidden, removed }));
        } catch (Exception) {
            browser.PostWebMessageAsString("sidebar-failed");
        }
    }
}
