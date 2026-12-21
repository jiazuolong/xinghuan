using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.VisualBasic.ApplicationServices;

[assembly: AssemblyTitle("HAPI Workbench")]
[assembly: AssemblyProduct("HAPI Workbench")]
[assembly: AssemblyVersion("1.1.0.0")]

internal sealed class Program : WindowsFormsApplicationBase
{
    internal static readonly string Data = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "HapiWorkbench");

    [STAThread]
    static void Main(string[] args)
    {
        Application.SetCompatibleTextRenderingDefault(false);
        var app = new Program { IsSingleInstance = true, EnableVisualStyles = true };
        app.StartupNextInstance += (s, e) => {
            if (app.MainForm.WindowState == FormWindowState.Minimized)
                app.MainForm.WindowState = FormWindowState.Normal;
            app.MainForm.Activate();
        };
        app.Run(args);
    }

    protected override void OnCreateMainForm() { MainForm = new Workbench(); }
}

internal sealed class Workbench : Form
{
    readonly Panel content = new Panel { Dock = DockStyle.Fill };
    readonly Panel header = new Panel { Dock = DockStyle.Top, Height = 58, BackColor = Color.White };
    readonly Button home, reconnect;
    readonly Color ink = Color.FromArgb(33, 53, 66);
    readonly Color accent = Color.FromArgb(0, 111, 99);
    Button selected;
    Workspace active;

    public Workbench()
    {
        SuspendLayout();
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(780, 530);
        ClientSize = new Size(1240, 800);
        Font = new Font("Microsoft YaHei UI", 10);
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Controls.Add(content);
        Controls.Add(header);
        header.Paint += (s, e) => e.Graphics.DrawLine(Pens.Gainsboro, 0, header.Height - 1,
            header.ClientSize.Width, header.Height - 1);
        header.Controls.Add(new PictureBox { Image = Icon.ToBitmap(), SizeMode = PictureBoxSizeMode.Zoom,
            Bounds = new Rectangle(18, 14, 30, 30) });
        header.Controls.Add(new Label { Text = "HAPI Workbench", ForeColor = ink,
            Font = new Font("Segoe UI", 12, FontStyle.Bold), Bounds = new Rectangle(56, 0, 150, 56),
            TextAlign = ContentAlignment.MiddleLeft });
        home = Tool("会话列表", 92, 206);
        reconnect = Tool("重新连接", 92, 106);
        home.Click += (s, e) => active.ShowSessions();
        reconnect.Click += (s, e) => active.Connect();
        var local = AddWorkspace("本机", Path.Combine(Application.StartupPath, "Connect-Local.ps1"), true);
        var profiles = Path.Combine(Program.Data, "Profiles");
        if (Directory.Exists(profiles)) {
            var files = Directory.GetFiles(profiles, "*.ps1");
            if (files.Length == 1) AddWorkspace(Path.GetFileNameWithoutExtension(files[0]), files[0], false);
        }
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        ResumeLayout(true);
        var area = Screen.FromPoint(Cursor.Position).WorkingArea;
        Width = Math.Min(Width, (int)(area.Width * 0.94));
        Height = Math.Min(Height, (int)(area.Height * 0.92));
        Shown += (s, e) => local.PerformClick();
    }

    Button Tool(string title, int width, int fromRight)
    {
        var button = new Button { Text = title, ForeColor = ink, FlatStyle = FlatStyle.Flat,
            Bounds = new Rectangle(header.ClientSize.Width - fromRight, 10, width, 37),
            Anchor = AnchorStyles.Top | AnchorStyles.Right, Cursor = Cursors.Hand };
        button.FlatAppearance.BorderSize = 0;
        button.FlatAppearance.MouseOverBackColor = Color.FromArgb(236, 243, 245);
        header.Controls.Add(button);
        return button;
    }

    Button AddWorkspace(string title, string script, bool local)
    {
        var pane = new Workspace(title, script, local) { Visible = false };
        content.Controls.Add(pane);
        var button = Tool(title, local ? 86 : 116, 0);
        button.Anchor = AnchorStyles.Top | AnchorStyles.Left;
        button.Left = local ? 226 : 316;
        pane.Changed += () => { if (active == pane) home.Enabled = pane.Ready; };
        bool opened = false;
        button.Click += (s, e) => {
            if (active == pane) return;
            if (selected != null) {
                selected.BackColor = Color.White;
                selected.ForeColor = ink;
                active.Hide();
            }
            active = pane;
            selected = button;
            button.BackColor = Color.FromArgb(216, 245, 237);
            button.ForeColor = accent;
            Text = "HAPI Workbench  ·  " + (local ? "本机（独立）" : title);
            pane.Show();
            pane.BringToFront();
            home.Enabled = pane.Ready;
            if (!opened) { opened = true; pane.Connect(); }
        };
        return button;
    }
}
