using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal sealed partial class Workbench
{
    const int CaptionWidth = 46;
    const int WM_WINDOWPOSCHANGED = 0x47, WM_NCCALCSIZE = 0x83, WM_NCHITTEST = 0x84;
    const int WM_NCMOUSEMOVE = 0xa0, WM_NCLBUTTONDOWN = 0xa1, WM_NCLBUTTONUP = 0xa2, WM_NCMOUSELEAVE = 0x2a2;
    const int HTTRANSPARENT = -1, HTCLIENT = 1, HTCAPTION = 2, HTMAXBUTTON = 9;
    const int HTTOP = 12, HTTOPLEFT = 13, HTTOPRIGHT = 14;
    const int TME_LEAVE = 2, TME_NONCLIENT = 16;

    [StructLayout(LayoutKind.Sequential)]
    struct MouseTracking
    {
        public int size, flags;
        public IntPtr window;
        public int hoverTime;
    }

    [DllImport("user32.dll")]
    static extern bool IsZoomed(IntPtr window);

    [DllImport("user32.dll")]
    static extern bool TrackMouseEvent(ref MouseTracking tracking);

    Button maximize;
    bool updatingPosition, overMaximize, pressedMaximize;

    void AddWindowButtons()
    {
        var minimize = CaptionButton(3, "最小化", "\uE921");
        maximize = CaptionButton(2, "最大化", "\uE922");
        var close = CaptionButton(1, "关闭", "\uE8BB");
        close.FlatAppearance.MouseOverBackColor = Color.FromArgb(232, 17, 35);
        close.FlatAppearance.MouseDownBackColor = Color.FromArgb(192, 15, 30);
        close.MouseEnter += (s, e) => close.ForeColor = Color.White;
        close.MouseLeave += (s, e) => close.ForeColor = ForeColor;
        minimize.Click += (s, e) => WindowState = FormWindowState.Minimized;
        maximize.Click += (s, e) => WindowState = WindowState == FormWindowState.Maximized
            ? FormWindowState.Normal : FormWindowState.Maximized;
        close.Click += (s, e) => Close();
        Resize += (s, e) => {
            bool zoomed = WindowState == FormWindowState.Maximized;
            maximize.Text = zoomed ? "\uE923" : "\uE922";
            maximize.AccessibleName = zoomed ? "还原" : "最大化";
        };
    }

    Button CaptionButton(int index, string name, string glyph)
    {
        var button = new WindowButton {
            IsMaximize = index == 2,
            Text = glyph, AccessibleName = name, TabStop = false, FlatStyle = FlatStyle.Flat,
            BackColor = header.BackColor, Font = new Font("Segoe MDL2 Assets", 7.5f),
            Bounds = new Rectangle(header.Width - CaptionWidth * index, 0, CaptionWidth, BarHeight - 1),
            Anchor = AnchorStyles.Top | AnchorStyles.Right
        };
        button.FlatAppearance.BorderSize = 0;
        button.FlatAppearance.MouseOverBackColor = Theme(0xeaeaed, 0x343438);
        button.FlatAppearance.MouseDownBackColor = Theme(0xdddddf, 0x414145);
        header.Controls.Add(button);
        return button;
    }

    sealed class WindowButton : Button
    {
        public bool IsMaximize;

        protected override void WndProc(ref Message m)
        {
            // The top edge and the snap layout target belong to the window.
            if (m.Msg == WM_NCHITTEST && (IsMaximize ||
                (!IsZoomed(FindForm().Handle) && PointToClient(ScreenPoint(m)).Y < Parent.Height / 8))) {
                m.Result = (IntPtr)HTTRANSPARENT;
                return;
            }
            base.WndProc(ref m);
        }
    }

    static Point ScreenPoint(Message message)
    {
        return new Point(unchecked((int)message.LParam.ToInt64()));
    }

    // Let Windows handle dragging, double-click, the system menu and edge resizing.
    sealed class TitleBar : Panel
    {
        public TitleBar() { DoubleBuffered = ResizeRedraw = true; }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_NCHITTEST) {
                m.Result = (IntPtr)HTTRANSPARENT;
                return;
            }
            base.WndProc(ref m);
        }
    }

    protected override void SetBoundsCore(int x, int y, int width, int height, BoundsSpecified specified)
    {
        // On restore, WinForms adds the standard caption back to the client
        // height. Windows has already restored the correct outer bounds.
        if (updatingPosition && WindowState == FormWindowState.Normal && specified == BoundsSpecified.All)
            height = RestoreBounds.Height;
        base.SetBoundsCore(x, y, width, height, specified);
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WM_WINDOWPOSCHANGED) {
            bool previous = updatingPosition;
            updatingPosition = true;
            try { base.WndProc(ref m); }
            finally { updatingPosition = previous; }
            return;
        }

        if (m.Msg == WM_NCCALCSIZE) {
            // Both forms of WM_NCCALCSIZE begin with the proposed window RECT.
            // Keep the native sides and bottom, and only the hidden frame at the
            // top when maximized, so the bar stays inside the monitor's work area.
            int left = Marshal.ReadInt32(m.LParam);
            int top = Marshal.ReadInt32(m.LParam, 4);
            base.WndProc(ref m);
            int inset = IsZoomed(m.HWnd) ? Marshal.ReadInt32(m.LParam) - left : 0;
            Marshal.WriteInt32(m.LParam, 4, top + inset);
            m.Result = IntPtr.Zero;
            return;
        }

        // Windows 11 expects HTMAXBUTTON on the top-level window for snap layouts.
        if (m.Msg == WM_NCMOUSEMOVE || m.Msg == WM_NCMOUSELEAVE) {
            bool hover = m.Msg == WM_NCMOUSEMOVE && m.WParam == (IntPtr)HTMAXBUTTON;
            if (hover != overMaximize) {
                overMaximize = hover;
                if (hover) {
                    var tracking = new MouseTracking { size = Marshal.SizeOf(typeof(MouseTracking)),
                        flags = TME_LEAVE | TME_NONCLIENT, window = m.HWnd };
                    TrackMouseEvent(ref tracking);
                } else pressedMaximize = false;
                maximize.BackColor = hover ? maximize.FlatAppearance.MouseOverBackColor : header.BackColor;
            }
        }
        if ((m.Msg == WM_NCLBUTTONDOWN || m.Msg == WM_NCLBUTTONUP) && m.WParam == (IntPtr)HTMAXBUTTON) {
            bool click = pressedMaximize && m.Msg == WM_NCLBUTTONUP;
            pressedMaximize = m.Msg == WM_NCLBUTTONDOWN;
            maximize.BackColor = pressedMaximize ? maximize.FlatAppearance.MouseDownBackColor : header.BackColor;
            if (click) maximize.PerformClick();
            return;
        }

        base.WndProc(ref m);
        if (m.Msg != WM_NCHITTEST || m.Result != (IntPtr)HTCLIENT) return;
        var point = PointToClient(ScreenPoint(m));
        if (!header.Bounds.Contains(point)) return;
        int grip = header.Height / 8;
        if (point.Y < grip && WindowState != FormWindowState.Maximized) {
            m.Result = (IntPtr)(point.X < grip ? HTTOPLEFT : point.X >= ClientSize.Width - grip ? HTTOPRIGHT : HTTOP);
        } else {
            var control = header.GetChildAtPoint(point);
            if (control == maximize) m.Result = (IntPtr)HTMAXBUTTON;
            else if (!(control is Button)) m.Result = (IntPtr)HTCAPTION;
        }
    }
}
