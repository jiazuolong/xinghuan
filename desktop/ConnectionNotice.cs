using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal sealed class ConnectionNotice : Panel
{
    const int HintDelay = 3000;
    const int NoticeWidth = 520;
    readonly Bitmap mark = Workbench.Logo(256);
    readonly Label heading = new Label { Bounds = new Rectangle(0, 104, NoticeWidth, 32),
        TextAlign = ContentAlignment.MiddleCenter, UseMnemonic = false, AutoEllipsis = true,
        Font = new Font("Microsoft YaHei UI", 13, FontStyle.Bold) };
    readonly Label detail = new Label { Bounds = new Rectangle(0, 136, NoticeWidth, 30),
        TextAlign = ContentAlignment.MiddleCenter, UseMnemonic = false, AutoEllipsis = true,
        ForeColor = Workbench.Theme(0x66666c, 0xb0b0b8) };
    internal readonly Button Retry = new RetryButton { Text = "重新连接", Bounds = new Rectangle(206, 180, 108, 34),
        FlatStyle = FlatStyle.Flat, ForeColor = Color.White, Cursor = Cursors.Hand };

    readonly Stopwatch elapsed = new Stopwatch();
    readonly Timer animation = new Timer { Interval = 16 };
    bool animate;

    [DllImport("user32.dll")]
    static extern bool SystemParametersInfo(int action, int param, out bool value, int flags);

    internal ConnectionNotice()
    {
        Size = new Size(NoticeWidth, 232);
        DoubleBuffered = true;
        Visible = false;
        Controls.AddRange(new Control[] { heading, detail, Retry });
        animation.Tick += (s, e) => {
            if (!detail.Visible && elapsed.ElapsedMilliseconds >= HintDelay) detail.Show();
            Invalidate(Rectangle.Inflate(Rectangle.Ceiling(Track), 1, 1));
        };
        VisibleChanged += (s, e) => UpdateAnimation();
        Disposed += (s, e) => {
            animation.Dispose();
            mark.Dispose();
            heading.Font.Dispose();
        };
    }

    sealed class RetryButton : Button
    {
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.Clear(BackColor);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            bool hover = ClientRectangle.Contains(PointToClient(MousePosition));
            var fill = hover ? (Capture ? Color.FromArgb(0, 85, 180) : Color.FromArgb(0, 118, 235))
                             : Color.FromArgb(0, 110, 224);
            using (var shape = Workbench.RoundRect(1, 1, Width - 2, Height - 2, (Height - 2) / 2f))
            using (var brush = new SolidBrush(fill)) {
                g.FillPath(brush, shape);
                if (Focused && ShowFocusCues) {
                    using (var focus = new Pen(Workbench.Theme(0x003d89, 0xa4d2ff), 2))
                        g.DrawPath(focus, shape);
                }
            }
            TextRenderer.DrawText(g, Text, Font, ClientRectangle, ForeColor,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
        }
    }

    internal void UpdateAnimation()
    {
        animation.Enabled = Visible && animate;
    }

    internal void SetStage(string text)
    {
        detail.Text = AccessibleName = text;
    }

    internal void Display(string title, string error)
    {
        const int SPI_GETCLIENTAREAANIMATION = 0x1042;
        bool loading = error == null;
        bool motion;
        animate = loading && SystemParametersInfo(SPI_GETCLIENTAREAANIMATION, 0, out motion, 0) && motion;
        elapsed.Restart();
        AccessibleRole = loading ? AccessibleRole.ProgressBar : AccessibleRole.Alert;
        heading.Visible = Retry.Visible = !loading;
        heading.Text = loading ? "" : title;
        SetStage(error ?? title);
        detail.Top = (int)((loading && !animate ? 112 : 136) * ScaleFactor);
        detail.Visible = !animate;
        Show();
        BringToFront();
        UpdateAnimation();
        Invalidate();
    }

    float ScaleFactor { get { return Width / (float)NoticeWidth; } }

    RectangleF Track
    {
        get {
            float scale = ScaleFactor;
            return new RectangleF(176 * scale, 122 * scale, 168 * scale, 4 * scale);
        }
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics;
        float scale = ScaleFactor;
        var logo = new RectangleF(204 * scale, (Retry.Visible ? 0 : 6) * scale, 112 * scale, 112 * scale);
        if (e.ClipRectangle.IntersectsWith(Rectangle.Ceiling(logo))) {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.DrawImage(mark, logo);
        }
        if (!animate) return;
        var bar = Track;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.PixelOffsetMode = PixelOffsetMode.Half;
        // Stretch at mid-track, ease into both ends without implying a percentage.
        double phase = elapsed.Elapsed.TotalSeconds * Math.PI;
        float y = bar.Top + bar.Height / 2;
        float left = bar.Left + bar.Height / 2;
        float right = bar.Right - bar.Height / 2;
        float position = (1 - (float)Math.Cos(phase)) / 2;
        float length = (right - left) * (.24f + .64f * position * (1 - position));
        float start = left + (right - left - length) * position;
        using (var pen = new Pen(Workbench.Theme(0xe3e6ea, 0x404146), bar.Height)) {
            pen.StartCap = pen.EndCap = LineCap.Round;
            g.DrawLine(pen, left, y, right, y);
            pen.Color = Workbench.Theme(0x163d55, 0xffefd4);
            g.DrawLine(pen, start, y, start + length, y);
        }
    }
}
