using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal sealed class Workspace : Panel
{
    readonly string script;
    readonly bool local;
    readonly Panel notice = new Panel { Size = new Size(540, 252) };
    readonly Label heading = new Label { Bounds = new Rectangle(0, 91, 540, 40) };
    readonly Label detail = new Label { Bounds = new Rectangle(0, 134, 540, 50) };
    readonly Button retry = new Button { Text = "重新连接", Bounds = new Rectangle(208, 198, 124, 38) };
    readonly ProgressBar progress = new ProgressBar { Style = ProgressBarStyle.Marquee,
        Bounds = new Rectangle(198, 200, 144, 4) };
    WebView2 view;
    string origin;
    bool busy;
    public bool Ready { get; private set; }
    public bool CanToggleSidebar
    {
        get {
            if (!Ready) return false;
            var path = view.Source.AbsolutePath;
            return path == "/sessions" || path.StartsWith("/sessions/", StringComparison.Ordinal);
        }
    }
    public event Action Changed;

    public Workspace(string name, string path, bool isLocal)
    {
        Name = name;
        script = path;
        local = isLocal;
        Dock = DockStyle.Fill;
        BackColor = Workbench.Theme(0xfafafc, 0x19191c);
        var mark = new PictureBox { Bounds = new Rectangle(234, 0, 72, 72),
            Image = Workbench.Logo(128), SizeMode = PictureBoxSizeMode.Zoom };
        heading.Font = new Font("Microsoft YaHei UI", 15, FontStyle.Bold);
        heading.ForeColor = Workbench.Theme(0x1d1d1f, 0xf5f5f7);
        detail.ForeColor = Workbench.Theme(0x66666c, 0xb0b0b8);
        heading.TextAlign = detail.TextAlign = ContentAlignment.MiddleCenter;
        retry.FlatStyle = FlatStyle.Flat;
        retry.FlatAppearance.BorderSize = 0;
        retry.BackColor = Color.FromArgb(0, 110, 224);
        retry.Resize += (s, e) => RoundRetry();
        RoundRetry();
        retry.ForeColor = Color.White;
        retry.Cursor = Cursors.Hand;
        retry.Click += (s, e) => Connect();
        notice.Controls.AddRange(new Control[] { mark, heading, detail, retry, progress });
        Controls.Add(notice);
        Resize += (s, e) => notice.Location = new Point((Width - notice.Width) / 2, (Height - notice.Height) / 2);
    }

    void RoundRetry()
    {
        using (var path = Workbench.RoundRect(0, 0, retry.Width, retry.Height, retry.Height / 4f))
            retry.Region = new Region(path);
    }

    static string Resource(string name)
    {
        using (var reader = new StreamReader(typeof(Workspace).Assembly.GetManifestResourceStream(name)))
            return reader.ReadToEnd();
    }

    static string DesktopScript(string verifiedOrigin)
    {
        var json = new JavaScriptSerializer();
        return "(() => { if (self !== top || location.origin !== " + json.Serialize(verifiedOrigin) + ") return;\n" +
            Resource("TaskClient.js") + "\n" + Resource("Chat.js") + "\n" + Resource("ChatImages.js") +
            "\n" + Resource("Workbench.js") +
            "\nstartWorkbench(" + json.Serialize(Resource("Workbench.css")) +
            ", " + json.Serialize(Resource("logo.svg")) + "); })();";
    }

    void Status(string title, string message, bool loading)
    {
        busy = loading;
        Ready = false;
        heading.Text = title;
        detail.Text = message;
        retry.Visible = !loading;
        progress.Visible = loading;
        notice.Show();
        notice.BringToFront();
        if (Changed != null) Changed();
    }

    void Failed(string message)
    {
        if (IsDisposed) return;
        if (view != null) view.Hide();
        Status("未能连接" + (local ? "本机" : " " + Name), message, false);
    }

    public void ToggleSidebar()
    {
        if (!CanToggleSidebar) return;
        view.CoreWebView2.ExecuteScriptAsync("document.dispatchEvent(new Event('xh-toggle-sidebar'))");
        view.Focus();
    }

    public void ShowSessions()
    {
        if (Ready && view.Source.AbsolutePath.TrimEnd('/') != "/sessions")
            view.CoreWebView2.ExecuteScriptAsync("history.pushState(null, '', '/sessions')");
    }

    public async void Connect()
    {
        if (busy || IsDisposed) return;
        if (view != null) { view.Dispose(); view = null; }
        Status("正在连接" + (local ? "本机" : " " + Name),
            local ? "正在检查 HAPI 服务和 Codex 工作区…" : "正在验证服务器和 SSH 连接，可随时切回本机。", true);
        try {
            view = new WebView2 {
                Dock = DockStyle.Fill, Visible = false, AllowExternalDrop = false,
                CreationProperties = new CoreWebView2CreationProperties {
                    UserDataFolder = Path.Combine(Program.Data, "WebView2"),
                    ProfileName = local ? "Local" : "Remote", IsInPrivateModeEnabled = true,
                    Language = "zh-CN"
                }
            };
            Controls.Add(view);
            var init = view.EnsureCoreWebView2Async(null);
            var connect = Connection.Open(script, local);
            await Task.WhenAll(init, connect);
            if (IsDisposed) return;
            var session = await connect;
            origin = session.Origin;
            var browser = view.CoreWebView2;
            browser.Settings.AreHostObjectsAllowed = false;
            browser.Settings.IsWebMessageEnabled = false;
            browser.Settings.IsPasswordAutosaveEnabled = false;
            browser.Settings.IsGeneralAutofillEnabled = false;
            browser.Settings.IsStatusBarEnabled = false;
            browser.Settings.IsSwipeNavigationEnabled = false;
            browser.Settings.AreDevToolsEnabled = false;
            browser.SourceChanged += (s, e) => {
                if (Ready && Changed != null) Changed();
            };
            browser.NavigationStarting += (s, e) => {
                if (!e.Uri.StartsWith(origin + "/", StringComparison.Ordinal)) {
                    e.Cancel = true;
                    if (e.IsUserInitiated && !e.IsRedirected) ExternalLink(e.Uri);
                }
            };
            browser.NewWindowRequested += (s, e) => {
                e.Handled = true;
                if (!e.IsUserInitiated) return;
                if (e.Uri.StartsWith(origin + "/", StringComparison.Ordinal)) browser.Navigate(e.Uri);
                else ExternalLink(e.Uri);
            };
            browser.WebResourceResponseReceived += (s, e) => {
                if (view == null || view.CoreWebView2 != browser || IsDisposed) return;
                string url = e.Request.Uri.Split('?')[0];
                int code = e.Response.StatusCode;
                if (url == origin + "/api/auth" && (code == 401 || code == 403)) {
                    Failed("工作台拒绝登录，请检查 HAPI 登录状态后重试。");
                }
                if (busy && code == 200 && (url == origin + "/api/sessions" || url == origin + "/api/machines")) {
                    busy = false;
                    Ready = true;
                    notice.Hide();
                    view.Show();
                    if (Changed != null) Changed();
                }
            };
            browser.NavigationCompleted += (s, e) => {
                if (!e.IsSuccess && e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                    Failed("无法打开工作台，请检查 HAPI 服务或网络连接。");
            };
            browser.ProcessFailed += (s, e) => {
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                    e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                    Failed("窗口已停止响应。重新连接可恢复工作台。");
            };
            await browser.AddScriptToExecuteOnDocumentCreatedAsync(DesktopScript(origin));
            if (IsDisposed) return;
            browser.Navigate(origin + "/sessions#token=" + session.token);
            await Task.Delay(20000);
            if (!IsDisposed && busy && view != null && view.CoreWebView2 == browser)
                Failed("工作台没有及时返回会话列表，请检查 HAPI 服务后重试。");
        } catch (WebView2RuntimeNotFoundException) {
            Failed("请安装 Microsoft Edge WebView2 运行时后重试。");
        } catch (InvalidDataException) {
            Failed("无法确认工作台身份，已停止连接。请检查端口占用和 HAPI 配置。");
        } catch (FileNotFoundException) {
            Failed("找不到本机 HAPI 或 Codex CLI，请检查安装位置。");
        } catch (UnauthorizedAccessException) {
            Failed("请检查独立目录的访问权限和原 Codex 账号的登录状态，再重新连接。");
        } catch (Exception) {
            Failed(local ? "请检查本机 HAPI 和 Codex 是否已安装，工作目录是否可用。"
                         : "请确认服务器已开机且 SSH 可连接，再点下方按钮。\n本机工作台可继续使用。");
        }
    }

    void ExternalLink(string address)
    {
        Uri link;
        if (!Uri.TryCreate(address, UriKind.Absolute, out link) || link.Scheme != "https" ||
            link.IsLoopback || link.UserInfo.Length != 0) return;
        if (MessageBox.Show(this, "在默认浏览器中打开 " + link.IdnHost + " 的链接？", "星环",
            MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
        try { Process.Start(new ProcessStartInfo(link.AbsoluteUri) { UseShellExecute = true }); }
        catch { MessageBox.Show(this, "无法打开链接，请检查默认浏览器。"); }
    }
}
