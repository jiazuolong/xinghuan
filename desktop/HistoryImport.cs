using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal sealed class HistoryImport : Form
{
    readonly ComboBox project = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList };
    readonly ComboBox agent = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList };
    readonly Label summary = new Label();
    readonly Button apply = new Button { Text = "导入新记录", Enabled = false };
    readonly Button close = new Button { Text = "关闭" };
    readonly List<string> projects = new List<string> { "" };
    readonly string[] providers = { "", "codex", "claude", "antigravity", "deepseek", "unknown" };
    readonly string profile;
    bool busy;
    internal bool Changed;

    internal HistoryImport(string remote)
    {
        profile = remote;
        Text = "导入 Anygent 历史记录 · " + (remote ?? "本机");
        StartPosition = FormStartPosition.CenterParent;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        AutoScaleMode = AutoScaleMode.Dpi;
        MaximizeBox = MinimizeBox = false;
        Font = new Font("Microsoft YaHei UI", 10);
        ClientSize = new Size(520, 306);
        Controls.Add(new Label { Text = "项目目录", Left = 20, Top = 18, Width = 300 });
        project.SetBounds(20, 44, 480, 32);
        project.Items.Add("全部项目");
        Controls.Add(new Label { Text = "原代理", Left = 20, Top = 85 });
        agent.SetBounds(20, 112, 480, 32);
        agent.Items.AddRange(new object[] { "全部代理", "Codex", "Claude Code", "Antigravity", "DeepSeek", "未识别" });
        project.SelectedIndex = agent.SelectedIndex = 0;
        summary.SetBounds(20, 152, 480, 45);
        Controls.Add(new Label { Text = "只复制历史，不修改 Anygent 或原项目。已有会话会跳过。\n仅有文字记录的会话可在首页带历史新开。", Left = 20, Top = 200, Width = 480, Height = 50 });
        apply.SetBounds(260, 254, 128, 34);
        close.SetBounds(398, 254, 102, 34);
        Controls.AddRange(new Control[] { project, agent, summary, apply, close });
        close.Click += (s, e) => Close();
        FormClosing += (s, e) => e.Cancel = busy;
        Shown += async (s, e) => await Run(false, true);
        project.SelectedIndexChanged += async (s, e) => await Run(false, false);
        agent.SelectedIndexChanged += async (s, e) => await Run(false, false);
        apply.Click += async (s, e) => await Run(true, false);
    }

    async Task Run(bool write, bool list)
    {
        if (busy) return;
        busy = true;
        project.Enabled = agent.Enabled = close.Enabled = apply.Enabled = false;
        summary.Text = write ? "正在备份和导入，请稍候…" : "正在核对来源和星环已有记录…";
        try {
            string args = list ? " --list" : write ? " --apply" : "";
            if (project.SelectedIndex > 0) args += " --project " + projects[project.SelectedIndex];
            if (agent.SelectedIndex > 0) args += " --provider " + providers[agent.SelectedIndex];
            var result = await Task.Run(() => Execute(args));
            if (list) {
                foreach (var item in (Dictionary<string, object>)result["projects"]) {
                    if (!Regex.IsMatch(item.Key, @"\A[a-f0-9-]{36}\z")) throw new InvalidDataException();
                    projects.Add(item.Key);
                    project.Items.Add(item.Value.ToString() == "" ? "未归类" : item.Value.ToString());
                }
            }
            int count = (int)result["new"], native = (int)result["native"];
            if (write && count > 0) Changed = true;
            summary.Text = String.Format("共 {0} 条，{1} {2} 条，跳过 {3} 条。\n含原生上下文 {4} 条，按历史记录保存 {5} 条。",
                result["found"], write ? "已导入" : "可导入", count, result["skipped"], native, count - native);
            if (write && result.ContainsKey("visible") && !(bool)result["visible"])
                summary.Text = "已写入。请重启星环工作台服务以刷新会话列表。";
            apply.Enabled = !write && count > 0;
        } catch (Exception ex) {
            summary.Text = ex is FileNotFoundException && profile != null
                ? "未配置远程导入。请按使用说明配置此工作台的 SSH 别名和运行账号。"
                : "操作未完成。请检查 Python、Anygent 数据、工作台连接及目录权限。";
        } finally {
            busy = false;
            project.Enabled = agent.Enabled = close.Enabled = true;
        }
    }

    Dictionary<string, object> Execute(string args)
    {
        var json = new JavaScriptSerializer();
        var file = Path.Combine(Application.StartupPath, "anygent.py");
        var start = new ProcessStartInfo {
            FileName = "python.exe", Arguments = "-I -B -X utf8 \"" + file + "\"" + args,
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true,
            StandardOutputEncoding = Encoding.UTF8, RedirectStandardInput = profile != null
        };
        if (profile != null) {
            var config = Path.Combine(Program.Data, "Profiles", profile + ".anygent.json");
            var settings = json.Deserialize<Dictionary<string, string>>(File.ReadAllText(config));
            foreach (var key in new[] { "host", "account" })
                if (!Regex.IsMatch(settings[key], @"\A[a-zA-Z0-9_][a-zA-Z0-9_.-]*\z")) throw new InvalidDataException();
            start.FileName = Path.Combine(Environment.SystemDirectory, "OpenSSH", "ssh.exe");
            start.Arguments = "-T -o StrictHostKeyChecking=yes -o BatchMode=yes -o ClearAllForwardings=yes " +
                "-o ForwardAgent=no -o ConnectTimeout=15 " + settings["host"] +
                " /usr/bin/python3 -I -B - --account " + settings["account"] + args;
        }
        using (var child = Process.Start(start)) {
            if (profile != null) {
                var bytes = Encoding.UTF8.GetBytes(File.ReadAllText(file));
                using (var input = child.StandardInput.BaseStream) input.Write(bytes, 0, bytes.Length);
            }
            string text = child.StandardOutput.ReadToEnd();
            child.WaitForExit();
            if (child.ExitCode != 0) throw new InvalidDataException();
            return json.Deserialize<Dictionary<string, object>>(text);
        }
    }
}
