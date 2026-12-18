using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace CodexAurora {
    // The launcher owns the only WebView2 controller. Its top-level window is
    // owned by the Store main window, never topmost and never hosted in its DOM.
    internal class WebGuest : IWebGuest {
        sealed class Surface : Form {
            protected override bool ShowWithoutActivation { get { return true; } }
            internal Surface() {
                FormBorderStyle = FormBorderStyle.None;
                ShowInTaskbar = false;
                StartPosition = FormStartPosition.Manual;
                ClientSize = new Size(960,540);
                BackColor = Color.FromArgb(18, 16, 21);
            }
        }
        sealed class Owner : IWin32Window {
            public IntPtr Handle { get; set; }
        }
        [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out Rectangle rect);
        [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref Point point);
        [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);

        readonly SynchronizationContext ui = SynchronizationContext.Current;
        readonly Func<IntPtr> owner;
        readonly string customFolder;
        string ActiveFolder { get { return customFolder ?? Diagnostics.Folder; } }
        readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 4194304 };
        Surface surface;
        CoreWebView2Controller controller;
        CoreWebView2 view;
        CoreWebView2DevToolsProtocolEventReceiver receiver;
        bool disposed, ready, casting, escape;
        string error, frame, host, origin, shown;
        ulong navigating, committed;
        int generation, blocked;
        readonly System.Diagnostics.Stopwatch clock = System.Diagnostics.Stopwatch.StartNew();
        long settleAt, sampleAt;
        sealed class Playback {
            public bool paused { get; set; }
            public bool muted { get; set; }
            public bool denied { get; set; }
            public bool focused { get; set; }
            public int volume { get; set; }
            public double speed { get; set; }
            public double currentTime { get; set; }
            public double duration { get; set; }
        }
        Playback playback;
        async Task ReadPlayback(string command, double value = 0) {
            int id = generation;
            string script = "window.__auroraGuestMedia?.(" + json.Serialize(command) + "," + json.Serialize(value) + ")";
            string data = await view.ExecuteScriptAsync(script);
            if (id != generation) return;
            playback = data == "null" ? null : json.Deserialize<Playback>(data);
            sampleAt = clock.ElapsedMilliseconds + 450;
        }

        internal WebGuest(Func<IntPtr> owner, string folder = null) {
            this.owner = owner;
            this.customFolder = folder;
        }

        public Task<object> Request(GuestRequest command) {
            var result = new TaskCompletionSource<object>(TaskCreationOptions.RunContinuationsAsynchronously);
            ui.Post(async delegate {
                try { result.SetResult(await Execute(command)); }
                catch (Exception ex) {
                    // A failed runtime must not break the local media pump.
                    Close();
                    result.SetResult(new { error = ex is WebView2RuntimeNotFoundException ? "runtime" : "view" });
                }
            }, null);
            return result.Task;
        }

        static bool Allowed(string url) {
            Uri uri;
            return url != null && url.Length <= 8192 && Uri.TryCreate(url, UriKind.Absolute, out uri) &&
                uri.Scheme == Uri.UriSchemeHttps && uri.IsDefaultPort && uri.UserInfo.Length == 0 && uri.Host.Length > 0;
        }

        // Popups open as tabs in the same surface. Only the active tab is visible, reports state
        // and is captured as wallpaper. The user closes extra tabs; the cap stops runaway ad windows.
        sealed class Tab {
            internal int id;
            internal CoreWebView2Controller controller;
            internal CoreWebView2 view;
        }
        const int MaxTabs = 12;
        readonly List<Tab> tabs = new List<Tab>();
        Tab active;
        int nextTab;
        CoreWebView2Environment env;
        protected int TabCount { get { return tabs.Count; } }

        static bool Openable(string url) { return url == "about:blank" || Allowed(url); }

        async Task EnsureView() {
            if (view != null) return;
            int id = generation;
            string activeFolder = ActiveFolder;
            WebRuntime.Configure(activeFolder);
            // Thin auto-hiding scrollbars, matching the Codex shell instead of the classic gutter.
            var options = new CoreWebView2EnvironmentOptions { ScrollBarStyle = CoreWebView2ScrollbarStyle.FluentOverlay };
            var created = await CoreWebView2Environment.CreateAsync(null, Path.Combine(activeFolder, "WebProfile"), options);
            if (id != generation) return;
            env = created;
            surface = new Surface();
            var tab = await CreateTab(id);
            if (tab != null) Activate(tab);
        }

        async Task<Tab> CreateTab(int id) {
            var created = await env.CreateCoreWebView2ControllerAsync(surface.Handle);
            if (id != generation) { created.Close(); return null; }
            var tab = new Tab { id = ++nextTab, controller = created, view = created.CoreWebView2 };
            created.DefaultBackgroundColor = Color.FromArgb(255, 18, 16, 21);
            created.Bounds = surface.ClientRectangle;
            created.IsVisible = false;
            created.AcceleratorKeyPressed += (s,e) => {
                if (e.VirtualKey == 27 && e.KeyEventKind == CoreWebView2KeyEventKind.KeyDown) escape = true;
            };
            var page = tab.view;
            var settings = page.Settings;
            settings.AreHostObjectsAllowed = false;
            settings.IsWebMessageEnabled = false;
            settings.AreDevToolsEnabled = false;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreDefaultScriptDialogsEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsGeneralAutofillEnabled = false;
            // New windows open as background tabs: a click on a player keeps its page in front.
            page.NewWindowRequested += async (s,e) => {
                e.Handled = true;
                if (id != generation || casting || tabs.Count >= MaxTabs || !Openable(e.Uri)) {
                    if (id == generation) { blocked++; Diagnostics.Write("web-block-popup"); }
                    return;
                }
                var deferral = e.GetDeferral();
                try {
                    var popup = await CreateTab(id);
                    if (popup != null) {
                        e.NewWindow = popup.view;
                        Diagnostics.Write("web-tab-open");
                    }
                } finally { deferral.Complete(); }
            };
            page.PermissionRequested += (s,e) => e.State = CoreWebView2PermissionState.Deny;
            page.DownloadStarting += (s,e) => e.Cancel = true;
            page.LaunchingExternalUriScheme += (s,e) => e.Cancel = true;
            // Any HTTPS navigation is allowed; extra windows become tabs the user can close.
            page.NavigationStarting += (s,e) => {
                if (id != generation) { e.Cancel = true; return; }
                if (!Openable(e.Uri)) {
                    e.Cancel = true;
                    if (tab == active) blocked++;
                    Diagnostics.Write("web-block-unsafe");
                    return;
                }
                if (tab == active) navigating = e.NavigationId;
            };
            page.ContentLoading += (s,e) => {
                if (id != generation || tab != active || e.IsErrorPage || e.NavigationId != navigating) return;
                // Show the committed document as it renders. DOMContentLoaded
                // waits for deferred scripts even when the page is usable.
                host = origin = Allowed(page.Source) ? new Uri(page.Source).IdnHost : null;
                committed = e.NavigationId;
                ready = true;
                Diagnostics.Write("web-commit");
            };
            page.SourceChanged += (s,e) => {
                if (id != generation || tab != active) return;
                host = Allowed(page.Source) ? new Uri(page.Source).IdnHost : null;
                // Fragment navigation in a reused view has no ContentLoading.
                if (!e.IsNewDocument && host != null && host == origin) ready = true;
            };
            page.NavigationCompleted += (s,e) => {
                if (id != generation || tab != active || e.NavigationId != navigating || error != null) return;
                // WebView2 reports HTTP errors even when the server delivered a
                // usable document (e.g. an interactive verification page).
                if (e.IsSuccess || (committed == e.NavigationId && e.HttpStatusCode >= 400 &&
                    e.HttpStatusCode < 600 && e.WebErrorStatus == CoreWebView2WebErrorStatus.Unknown)) {
                    ready = true;
                    Diagnostics.Write(e.IsSuccess ? "web-loaded" : "web-loaded-http-error");
                } else if (e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled) {
                    error = "navigation";
                    Diagnostics.Write("web-navigation-failed");
                }
            };
            page.ProcessFailed += (s,e) => {
                if (id == generation && tab == active && (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                    e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)) {
                    error = "process";
                    Diagnostics.Write("web-process-exited");
                }
            };
            using (var file = typeof(WebGuest).Assembly.GetManifestResourceStream("GuestMedia.js"))
            using (var reader = new StreamReader(file))
                await page.AddScriptToExecuteOnDocumentCreatedAsync(reader.ReadToEnd());
            if (id != generation) return null;
            tabs.Add(tab);
            return tab;
        }

        // Switching keeps every tab alive; only page-level state is taken from the new tab.
        void Activate(Tab tab) {
            if (active == tab) return;
            if (receiver != null) receiver.DevToolsProtocolEventReceived -= Frame;
            foreach (var t in tabs) t.controller.IsVisible = t == tab;
            active = tab;
            controller = tab.controller;
            view = tab.view;
            controller.Bounds = surface.ClientRectangle;
            receiver = view.GetDevToolsProtocolEventReceiver("Page.screencastFrame");
            receiver.DevToolsProtocolEventReceived += Frame;
            navigating = committed = 0;
            playback = null;
            settleAt = sampleAt = 0;
            error = frame = shown = null;
            host = origin = Allowed(view.Source) ? new Uri(view.Source).IdnHost : null;
            ready = true;
        }

        void CloseTab(int id) {
            var tab = tabs.Find(t => t.id == id);
            if (tab == null || tabs.Count == 1) return;
            int index = tabs.IndexOf(tab);
            tabs.Remove(tab);
            if (tab == active) Activate(tabs[Math.Min(index, tabs.Count - 1)]);
            tab.controller.Close();
        }

        object TabList() {
            var list = new List<object>();
            foreach (var t in tabs) {
                string title = (t.view.DocumentTitle ?? "").Trim();
                if (String.IsNullOrWhiteSpace(title)) title = Allowed(t.view.Source) ? new Uri(t.view.Source).IdnHost : "新标签页";
                list.Add(new { id = t.id, title = title.Length > 80 ? title.Substring(0, 80) : title, active = t == active });
            }
            return list;
        }
        protected virtual void Navigate(CoreWebView2 page, string url) { page.Navigate(url); }

        static bool TryParseScreencastFrame(string raw, out string data, out int sessionId) {
            data = null;
            sessionId = 0;
            if (String.IsNullOrEmpty(raw)) return false;
            int dataKey = raw.IndexOf("\"data\":\"", StringComparison.Ordinal);
            if (dataKey < 0) return false;
            int dataStart = dataKey + 8;
            int dataEnd = raw.IndexOf('"', dataStart);
            if (dataEnd < 0) return false;
            int sidKey = raw.IndexOf("\"sessionId\":", StringComparison.Ordinal);
            if (sidKey < 0) return false;
            int sidStart = sidKey + 12;
            while (sidStart < raw.Length && (raw[sidStart] == ' ' || raw[sidStart] == ':')) sidStart++;
            int sidEnd = sidStart;
            while (sidEnd < raw.Length && raw[sidEnd] >= '0' && raw[sidEnd] <= '9') sidEnd++;
            if (sidEnd == sidStart || !Int32.TryParse(raw.Substring(sidStart, sidEnd - sidStart), out sessionId)) return false;
            data = raw.Substring(dataStart, dataEnd - dataStart);
            return data.IndexOf('\\') < 0;
        }

        // This event source belongs solely to our guest. Acknowledge even when
        // the previous frame was not consumed. Keep at most one pending JPEG.
        async void Frame(object sender, CoreWebView2DevToolsProtocolEventReceivedEventArgs e) {
            int id = generation;
            try {
                string raw = e.ParameterObjectAsJson;
                string frameData;
                int sessionId;
                if (!TryParseScreencastFrame(raw, out frameData, out sessionId)) {
                    var packet = json.Deserialize<Dictionary<string,object>>(raw);
                    frameData = (string)packet["data"];
                    sessionId = (int)packet["sessionId"];
                }
                if (casting) frame = frameData;
                await view.CallDevToolsProtocolMethodAsync("Page.screencastFrameAck",
                    "{\"sessionId\":" + sessionId + "}");
            } catch (Exception) {
                if (id == generation) error = "frame";
            }
        }

        void Position(GuestRequest c, bool wall) {
            var before = surface.Bounds;
            var handle = owner();
            Rectangle client;
            Point origin = Point.Empty;
            bool owned = handle != IntPtr.Zero && IsWindowVisible(handle) && !IsIconic(handle);
            bool placed = c.left >= 0 && c.right <= c.width && c.top >= 0 && c.bottom <= c.height &&
                c.right > c.left && c.bottom > c.top;
            bool visible = !wall && ready && owned && placed;
            if (!visible || !GetClientRect(handle,out client) || !ClientToScreen(handle,ref origin)) {
                // Record why the page is not on screen, to tell a hidden view from an unpainted one.
                Report(wall ? "web-wall" : !ready ? "web-hide-pending" : !owned ? "web-hide-owner" : !placed ? "web-hide-covered" : "web-hide-client");
                if (surface.Visible) surface.Hide();
                if (!wall) return;
                double scale = Math.Min(1280.0/c.width,720.0/c.height);
                surface.ClientSize = new Size(Math.Max(1,(int)(c.width*scale)), Math.Max(1,(int)(c.height*scale)));
            } else {
                double x = (double)client.Width/c.width, y = (double)client.Height/c.height;
                var area = Rectangle.FromLTRB(origin.X + (int)(c.left*x), origin.Y + (int)(c.top*y),
                    origin.X + (int)(c.right*x), origin.Y + (int)(c.bottom*y));
                if (surface.Bounds != area) surface.Bounds = area;
                if (!surface.Visible) surface.Show(new Owner { Handle = handle });
                Report("web-show");
            }
            if (controller.Bounds != surface.ClientRectangle) controller.Bounds = surface.ClientRectangle;
            if (surface.Bounds != before) controller.NotifyParentWindowPositionChanged();
        }

        void Report(string state) {
            if (state == shown) return;
            shown = state;
            Diagnostics.Write(state);
        }

        async Task<object> Execute(GuestRequest c) {
            if (disposed) return null;
            if (c.op == "stop") { Close(); return new { stopped = true }; }
            if (c.op == "prepare") {
                await EnsureView();
                return new { prepared = view != null };
            }
            if (c.width <= 0 || c.height <= 0 || (c.mode != "wall" && c.mode != "dock" && c.mode != "full")) return null;
            if (c.op == "open") {
                if (!Allowed(c.url) || c.mode != "dock") return new { error = "navigation" };
                await EnsureView();
                if (disposed) return null;
                if (casting) {
                    await view.CallDevToolsProtocolMethodAsync("Page.stopScreencast","{}");
                    if (disposed) return null;
                }
                if (surface.Visible) surface.Hide();
                ResetPage();
                origin = new Uri(c.url).IdnHost;
                Diagnostics.Write("web-open");
                view.IsMuted = c.muted;
                Navigate(view,c.url);
            }
            if (view == null || error != null || surface.IsDisposed) return new { error = error ?? "closed" };
            bool wall = c.mode == "wall" && ready;
            string control = null;
            switch (c.op) {
                case "open": break;
                case "poll": break;
                case "tab":
                    if (!casting) { var pick = tabs.Find(t => t.id == (int)c.value); if (pick != null) Activate(pick); }
                    break;
                case "close-tab": if (!casting) CloseTab((int)c.value); break;
                case "toggle": case "speed": case "volume": case "seek": case "jump": case "unmute": case "focus":
                    if (!wall || Double.IsNaN(c.value) || Double.IsInfinity(c.value)) return null;
                    control=c.op;
                    break;
                case "reload": view.Reload(); break;
                case "back": if (view.CanGoBack) view.GoBack(); break;
                case "forward": if (view.CanGoForward) view.GoForward(); break;
                default: return null;
            }
            if (view.IsMuted != c.muted) view.IsMuted = c.muted;
            if (wall != casting) {
                await ReadPlayback(wall ? "enter" : "leave");
                if (disposed) return null;
                settleAt = wall ? clock.ElapsedMilliseconds + 300 : 0;
            }
            Position(c,wall);
            if (wall != casting) {
                casting = wall;
                frame = null;
                if (wall) await view.CallDevToolsProtocolMethodAsync("Page.startScreencast",
                    "{\"format\":\"jpeg\",\"quality\":72,\"maxWidth\":1280,\"maxHeight\":720,\"everyNthFrame\":1}");
                else await view.CallDevToolsProtocolMethodAsync("Page.stopScreencast","{}");
                if (disposed) return null;
            }
            if (wall) {
                if (control != null) {
                    if (control == "toggle") settleAt=0;
                    await ReadPlayback(control,c.value);
                } else if (settleAt != 0 && clock.ElapsedMilliseconds >= settleAt) {
                    settleAt=0;
                    await ReadPlayback("settle");
                } else if (clock.ElapsedMilliseconds >= sampleAt && (frame == null || clock.ElapsedMilliseconds >= sampleAt + 250)) {
                    await ReadPlayback("poll");
                }
                if (disposed) return null;
            }
            // The address bar follows the page. Only HTTPS locations are reported.
            string location = ready && Allowed(view.Source) ? view.Source : null;
            string docTitle = ready && !String.IsNullOrWhiteSpace(view.DocumentTitle) ? view.DocumentTitle.Trim() : null;
            if (docTitle != null && docTitle.Length > 100) docTitle = docTitle.Substring(0, 100);
            var state = new { ready, escape, host, url = location, title = docTitle, tabs = TabList(), blocked, back = view.CanGoBack, forward = view.CanGoForward,
                media = wall ? playback : null, frame = wall ? frame : null };
            escape = false;
            frame = null;
            return state;
        }

        void Close() {
            generation++;
            if (receiver != null) receiver.DevToolsProtocolEventReceived -= Frame;
            foreach (var t in tabs) t.controller.Close();
            tabs.Clear();
            active = null;
            env = null;
            if (surface != null) surface.Dispose();
            receiver = null;
            controller = null;
            surface = null;
            view = null;
            ResetPage();
        }

        void ResetPage() {
            navigating = committed = 0;
            origin = null;
            blocked = 0;
            playback = null;
            settleAt = sampleAt = 0;
            casting = ready = escape = false;
            error = frame = host = shown = null;
        }

        public void Dispose() {
            disposed = true;
            Close();
        }
    }
}
