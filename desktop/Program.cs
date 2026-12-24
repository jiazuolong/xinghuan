using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.VisualBasic.ApplicationServices;
using Microsoft.Win32;

[assembly: AssemblyTitle("星环")]
[assembly: AssemblyProduct("星环")]
[assembly: AssemblyVersion("1.13.0.0")]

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

internal sealed partial class Workbench : Form
{
    internal static readonly bool Dark = Equals(0, Registry.GetValue(
        @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 1));

    internal static Color Theme(int light, int dark)
    {
        return Color.FromArgb((255 << 24) | (Dark ? dark : light));
    }

    internal static Bitmap Logo(int size)
    {
        var resource = Dark ? "WorkbenchDark.ico" : "Workbench.ico";
        // ICO encodes 256 as 0. Framework compares the raw byte and reserves
        // a request of 0 for the system default, so 1 selects the 256px frame.
        int frame = size == 256 ? 1 : size;
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(resource))
        using (var icon = new Icon(stream, frame, frame))
        // .NET Framework treats PNG icon frames as raw pixels unless decoded by Windows.
        using (var decoded = Icon.FromHandle(icon.Handle)) return decoded.ToBitmap();
    }

    readonly Panel content = new Panel { Dock = DockStyle.Fill };
    const int BarHeight = 44;
    readonly Panel header = new TitleBar { Dock = DockStyle.Top, Height = BarHeight, BackColor = Theme(0xfbfbfc, 0x202023) };
    readonly Bitmap brandIcon = Logo(96);
    readonly Font brandFont = new Font("Microsoft YaHei UI", 10.5f, FontStyle.Bold);
    readonly ToolButton sidebar, home, local, remote, import;
    readonly ToolTip tips = new ToolTip();
    ToolButton selected;
    Workspace active;

    public Workbench()
    {
        SuspendLayout();
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(780, 530);
        ClientSize = new Size(1240, 800);
        Font = new Font("Microsoft YaHei UI", 10);
        ForeColor = Theme(0x1d1d1f, 0xf5f5f7);
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Controls.Add(content);
        header.Width = ClientSize.Width;
        Controls.Add(header);
        header.Paint += PaintHeader;
        sidebar = new ToolButton("切换侧栏", Symbol.Sidebar, 8, 30) { Enabled = false };
        sidebar.Click += (s, e) => active.ToggleSidebar();
        header.Controls.Add(sidebar);
        tips.SetToolTip(sidebar, sidebar.Text);
        local = AddWorkspace("本机", Path.Combine(Application.StartupPath, "Connect-Local.ps1"), true);
        var profiles = Path.Combine(Program.Data, "Profiles");
        if (Directory.Exists(profiles)) {
            var files = Directory.GetFiles(profiles, "*.ps1");
            if (files.Length == 1) remote = AddWorkspace(Path.GetFileNameWithoutExtension(files[0]), files[0], false);
        }
        int toolsRight = header.Width - 3 * CaptionWidth - 16;
        import = new ToolButton("导入", Symbol.Import, toolsRight - 148, 76);
        import.Enabled = false;
        import.Click += (s, e) => {
            using (var dialog = new HistoryImport(selected == local ? null : selected.Text)) {
                dialog.ShowDialog(this);
                if (dialog.Changed) active.Connect();
            }
        };
        header.Controls.Add(import);
        tips.SetToolTip(import, "导入 Anygent 历史记录");
        home = new ToolButton("首页", Symbol.Home, toolsRight - 66, 30);
        home.Enabled = false;
        home.Click += (s, e) => active.ShowSessions();
        var reconnect = new ToolButton("重新连接", Symbol.Refresh, toolsRight - 30, 30);
        reconnect.Click += (s, e) => active.Connect();
        header.Controls.AddRange(new Control[] { home, reconnect });
        tips.SetToolTip(home, home.Text);
        tips.SetToolTip(reconnect, reconnect.Text);
        AddWindowButtons();
        Disposed += (s, e) => {
            tips.Dispose();
            brandIcon.Dispose();
            brandFont.Dispose();
        };
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        ResumeLayout(true);
        var area = Screen.FromPoint(Cursor.Position).WorkingArea;
        Width = Math.Min(Width, (int)(area.Width * 0.94));
        Height = Math.Min(Height, (int)(area.Height * 0.92));
        Shown += (s, e) => local.PerformClick();
    }

    void PaintHeader(object sender, PaintEventArgs e)
    {
        var g = e.Graphics;
        float scale = header.Height / (float)BarHeight;
        // Paint the non-interactive brand directly so it is part of the drag area.
        if (e.ClipRectangle.Left < local.Left) {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.DrawImage(brandIcon, 49 * scale, 10 * scale, 24 * scale, 24 * scale);
            TextRenderer.DrawText(g, "星环", brandFont,
                new Rectangle((int)(78 * scale), 0, (int)(42 * scale), header.Height - 1), ForeColor,
                TextFormatFlags.SingleLine | TextFormatFlags.VerticalCenter | TextFormatFlags.PreserveGraphicsTranslateTransform);
        }
        using (var divider = new Pen(Theme(0xe4e4e8, 0x353539))) {
            g.DrawLine(divider, 0, header.Height - 1, header.Width, header.Height - 1);
            float x = header.Width - (3 * CaptionWidth + 8) * scale;
            g.DrawLine(divider, x, 13 * scale, x, 31 * scale);
        }
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using (var track = RoundRect(local.Left - 2 * scale, local.Top - 2 * scale,
            (remote ?? local).Right - local.Left + 4 * scale, local.Height + 4 * scale, 9 * scale))
        using (var fill = new SolidBrush(Theme(0xeeeef1, 0x141416))) g.FillPath(fill, track);
    }

    void UpdateTools()
    {
        home.Enabled = active.Ready;
        import.Enabled = active.Ready;
        sidebar.Enabled = active.CanToggleSidebar;
    }

    ToolButton AddWorkspace(string title, string script, bool isLocal)
    {
        var pane = new Workspace(title, script, isLocal) { Visible = false };
        content.Controls.Add(pane);
        var button = isLocal ? new ToolButton(title, Symbol.Desktop, 130, 76)
            : new ToolButton(title, Symbol.Server, local.Right + 2, Math.Max(80, Math.Min(154, title.Length * 13 + 48)));
        header.Controls.Add(button);
        if (!isLocal) tips.SetToolTip(button, title);
        pane.Changed += () => { if (active == pane) UpdateTools(); };
        bool opened = false;
        button.Click += (s, e) => {
            if (active == pane) return;
            if (selected != null) {
                selected.SetCurrent(false);
                active.Hide();
            }
            active = pane;
            selected = button;
            button.SetCurrent(true);
            Text = "星环  ·  " + (isLocal ? "本机（独立）" : title);
            pane.Show();
            pane.BringToFront();
            UpdateTools();
            if (!opened) { opened = true; pane.Connect(); }
        };
        return button;
    }

    internal static GraphicsPath RoundRect(float x, float y, float width, float height, float radius)
    {
        var path = new GraphicsPath();
        float d = 2 * radius;
        path.AddArc(x, y, d, d, 180, 90);
        path.AddArc(x + width - d, y, d, d, 270, 90);
        path.AddArc(x + width - d, y + height - d, d, d, 0, 90);
        path.AddArc(x, y + height - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    enum Symbol { Sidebar, Desktop, Server, Home, Refresh, Import }

    sealed class ToolButton : Button
    {
        readonly Symbol symbol;
        readonly bool iconOnly;
        bool current;

        public ToolButton(string text, Symbol icon, int left, int width)
        {
            Text = text;
            AccessibleName = text;
            symbol = icon;
            iconOnly = icon != Symbol.Desktop && icon != Symbol.Server && icon != Symbol.Import;
            UseMnemonic = false;
            FlatStyle = FlatStyle.Flat;
            // Flat buttons default to Opaque. Paint the parent background into
            // the reused buffer before drawing the icon and rounded corners.
            SetStyle(ControlStyles.Opaque, false);
            Cursor = Cursors.Hand;
            BackColor = Color.Transparent;
            Bounds = new Rectangle(left, 8, width, 28);
            if (icon == Symbol.Home || icon == Symbol.Refresh || icon == Symbol.Import)
                Anchor = AnchorStyles.Top | AnchorStyles.Right;
        }

        public void SetCurrent(bool value)
        {
            current = value;
            AccessibleDescription = value ? "当前工作台" : null;
            Invalidate();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            float scale = Height / 28f;
            bool hover = Enabled && ClientRectangle.Contains(PointToClient(MousePosition));
            bool focus = Focused && ShowFocusCues;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using (var rect = RoundRect(0.5f, 0.5f, Width - 1, Height - 1, 7 * scale)) {
                if (current || hover) {
                    Color fill = current ? Theme(0xffffff, 0x414145) : Theme(0x000000, 0xffffff);
                    using (var brush = new SolidBrush(current ? fill : Color.FromArgb(Capture ? 22 : 12, fill)))
                        g.FillPath(brush, rect);
                }
                if (current || focus) {
                    using (var pen = new Pen(focus ? Theme(0x0073ea, 0x449dff) : Theme(0xdcdce0, 0x4c4c51), focus ? 2 * scale : 1))
                        g.DrawPath(pen, rect);
                }
            }
            var color = !Enabled ? Theme(0xaaaab0, 0x73737b) : current ? ForeColor : Theme(0x494951, 0xd0d0d5);
            const TextFormatFlags flags = TextFormatFlags.NoPadding | TextFormatFlags.NoPrefix |
                TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis | TextFormatFlags.VerticalCenter;
            float left = (Width - 18 * scale) / 2;
            if (!iconOnly) {
                int textWidth = TextRenderer.MeasureText(g, Text, Font, new Size(int.MaxValue, Height), flags).Width;
                left = Math.Max(9 * scale, (Width - textWidth - 23 * scale) / 2);
                int start = (int)(left + 23 * scale);
                TextRenderer.DrawText(g, Text, Font, new Rectangle(start, 0, Width - start - (int)(8 * scale), Height), color, flags);
            }
            g.TranslateTransform(left, 5 * scale);
            g.ScaleTransform(scale, scale);
            using (var pen = new Pen(current ? Theme(0x0073ea, 0x54a6ff) : color, 1.45f)) {
                pen.StartCap = pen.EndCap = LineCap.Round;
                pen.LineJoin = LineJoin.Round;
                DrawSymbol(g, pen);
            }
        }

        void DrawSymbol(Graphics g, Pen pen)
        {
            switch (symbol) {
            case Symbol.Import:
                g.DrawLine(pen, 9, 2, 9, 11);
                g.DrawLines(pen, new Point[] { new Point(5, 7), new Point(9, 11), new Point(13, 7) });
                g.DrawLines(pen, new Point[] { new Point(2, 11), new Point(2, 15), new Point(16, 15), new Point(16, 11) });
                break;
            case Symbol.Sidebar:
                using (var frame = RoundRect(1.5f, 2.5f, 15, 13, 2.5f)) g.DrawPath(pen, frame);
                g.DrawLine(pen, 6.5f, 3, 6.5f, 15);
                break;
            case Symbol.Desktop:
                using (var screen = RoundRect(1.5f, 2.5f, 15, 10.5f, 2)) g.DrawPath(pen, screen);
                g.DrawLine(pen, 9, 13, 9, 16);
                g.DrawLine(pen, 6, 16, 12, 16);
                break;
            case Symbol.Server:
                for (int y = 2; y <= 10; y += 8) {
                    using (var server = RoundRect(2, y, 14, 5.5f, 1.5f)) g.DrawPath(pen, server);
                    g.DrawLine(pen, 5, y + 2.75f, 5.5f, y + 2.75f);
                }
                break;
            case Symbol.Home:
                g.DrawPolygon(pen, new Point[] { new Point(2, 8), new Point(9, 2), new Point(16, 8),
                    new Point(16, 16), new Point(11, 16), new Point(11, 10), new Point(7, 10),
                    new Point(7, 16), new Point(2, 16) });
                break;
            case Symbol.Refresh:
                g.DrawArc(pen, 2.5f, 2.5f, 13, 13, 5, 330);
                g.DrawLines(pen, new Point[] { new Point(11, 6), new Point(15, 6), new Point(15, 2) });
                break;
            }
        }
    }
}
