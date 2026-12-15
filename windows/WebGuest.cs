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
                BackColor = Color.Black;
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
        readonly string folder;
        readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 4194304 };
        Surface surface;
        CoreWebView2Controller controller;
        CoreWebView2 view;
        CoreWebView2DevToolsProtocolEventReceiver receiver;
        bool disposed, ready, casting, escape;
        string error, frame, host;
        int generation, blocked;
        readonly System.Diagnostics.Stopwatch clock = System.Diagnostics.Stopwatch.StartNew();
        long settleAt, sampleAt;
        sealed class Playback {
            public bool paused { get; set; }
            public bool muted { get; set; }
            public bool denied { get; set; }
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
            sampleAt = clock.ElapsedMilliseconds + 250;
        }

        internal WebGuest(Func<IntPtr> owner, string folder = null) {
            this.owner = owner;
            this.folder = folder ?? Diagnostics.Folder;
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

        async Task Open(string url, bool muted) {
            Close();
            int id = generation;
            WebRuntime.Configure(folder);
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(folder, "WebProfile"));
            if (id != generation) return;
            surface = new Surface();
            var created = await env.CreateCoreWebView2ControllerAsync(surface.Handle);
            if (id != generation) { created.Close(); return; }
            controller = created;
            controller.Bounds = surface.ClientRectangle;
            controller.IsVisible = true;
            controller.AcceleratorKeyPressed += (s,e) => {
                if (e.VirtualKey == 27 && e.KeyEventKind == CoreWebView2KeyEventKind.KeyDown) escape = true;
            };
            view = controller.CoreWebView2;
            view.IsMuted = muted;
            var settings = view.Settings;
            settings.AreHostObjectsAllowed = false;
            settings.IsWebMessageEnabled = false;
            settings.AreDevToolsEnabled = false;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreDefaultScriptDialogsEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsGeneralAutofillEnabled = false;
            // A click can open a pop-under and also navigate the opener. Never
            // promote a new window to a navigation of the playing document.
            view.NewWindowRequested += (s,e) => {
                e.Handled = true;
                if (id == generation) blocked++;
            };
            view.PermissionRequested += (s,e) => e.State = CoreWebView2PermissionState.Deny;
            view.DownloadStarting += (s,e) => e.Cancel = true;
            view.LaunchingExternalUriScheme += (s,e) => e.Cancel = true;
            // The current host stays pinned. Allow its canonical www redirect,
            // deliberate Google result clicks and returning through this view's history.
            var origin = new Uri(url).IdnHost;
            var destination = origin;
            ulong navigating = 0;
            view.NavigationStarting += (s,e) => {
                if (id != generation) { e.Cancel = true; return; }
                var target = Allowed(e.Uri) ? new Uri(e.Uri).IdnHost : null;
                var current = e.IsRedirected && e.NavigationId == navigating ? destination : origin;
                bool alias = e.IsRedirected && (target == "www." + current || current == "www." + target);
                bool result = origin == "www.google.com" && e.IsUserInitiated && !e.IsRedirected &&
                    new Uri(view.Source).AbsolutePath == "/search";
                bool history = !e.IsRedirected && e.NavigationKind == CoreWebView2NavigationKind.BackOrForward;
                if (target == null || (target != current && !alias && !result && !history)) {
                    e.Cancel = true;
                    blocked++;
                    if (!ready && e.IsRedirected) error = "redirect";
                    return;
                }
                navigating = e.NavigationId;
                destination = target;
            };
            view.ContentLoading += (s,e) => {
                if (id != generation || e.IsErrorPage || e.NavigationId != navigating) return;
                // Show the committed document as it renders. DOMContentLoaded
                // waits for deferred scripts even when the page is usable.
                origin = destination;
                ready = true;
            };
            view.SourceChanged += (s,e) => {
                if (id != generation) return;
                var source = ((CoreWebView2)s).Source;
                host = Allowed(source) ? new Uri(source).IdnHost : null;
            };
            view.NavigationCompleted += (s,e) => {
                if (id != generation || e.NavigationId != navigating || error != null) return;
                if (e.IsSuccess) ready = true;
                else if (e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled) error = "navigation";
            };
            view.ProcessFailed += (s,e) => {
                if (id == generation && (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                    e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)) error = "process";
            };
            receiver = view.GetDevToolsProtocolEventReceiver("Page.screencastFrame");
            receiver.DevToolsProtocolEventReceived += Frame;
            using (var file = typeof(WebGuest).Assembly.GetManifestResourceStream("GuestMedia.js"))
            using (var reader = new StreamReader(file))
                await view.AddScriptToExecuteOnDocumentCreatedAsync(reader.ReadToEnd());
            if (id == generation) Navigate(view,url);
        }

        protected virtual void Navigate(CoreWebView2 page, string url) { page.Navigate(url); }

        // This event source belongs solely to our guest. Acknowledge even when
        // the previous frame was not consumed. Keep at most one pending JPEG.
        async void Frame(object sender, CoreWebView2DevToolsProtocolEventReceivedEventArgs e) {
            int id = generation;
            try {
                var packet = json.Deserialize<Dictionary<string,object>>(e.ParameterObjectAsJson);
                if (casting) frame = (string)packet["data"];
                await view.CallDevToolsProtocolMethodAsync("Page.screencastFrameAck",
                    json.Serialize(new { sessionId = (int)packet["sessionId"] }));
            } catch (Exception) {
                if (id == generation) error = "frame";
            }
        }

        void Position(GuestRequest c, bool wall) {
            var before = surface.Bounds;
            var handle = owner();
            Rectangle client;
            Point origin = Point.Empty;
            bool visible = !wall && ready && handle != IntPtr.Zero && IsWindowVisible(handle) && !IsIconic(handle) &&
                c.left >= 0 && c.right <= c.width && c.top >= 0 && c.bottom <= c.height &&
                c.right > c.left && c.bottom > c.top;
            if (!visible || !GetClientRect(handle,out client) || !ClientToScreen(handle,ref origin)) {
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
            }
            if (controller.Bounds != surface.ClientRectangle) controller.Bounds = surface.ClientRectangle;
            if (surface.Bounds != before) controller.NotifyParentWindowPositionChanged();
        }

        async Task<object> Execute(GuestRequest c) {
            if (disposed) return null;
            if (c.op == "stop") { Close(); return new { stopped = true }; }
            if (c.width <= 0 || c.height <= 0 || (c.mode != "wall" && c.mode != "dock" && c.mode != "full")) return null;
            if (c.op == "open") {
                if (!Allowed(c.url) || c.mode != "dock") return new { error = "navigation" };
                await Open(c.url,c.muted);
            }
            if (view == null || error != null || surface.IsDisposed) return new { error = error ?? "closed" };
            bool wall = c.mode == "wall" && ready;
            string control = null;
            switch (c.op) {
                case "open": case "poll": break;
                case "toggle": case "speed": case "volume": case "seek": case "jump": case "unmute":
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
                    "{\"format\":\"jpeg\",\"quality\":76,\"maxWidth\":1280,\"maxHeight\":720}");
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
                } else if (clock.ElapsedMilliseconds >= sampleAt) await ReadPlayback("poll");
                if (disposed) return null;
            }
            var state = new { ready, escape, host, blocked, back = view.CanGoBack, forward = view.CanGoForward,
                media = wall ? playback : null, frame = wall ? frame : null };
            escape = false;
            frame = null;
            return state;
        }

        void Close() {
            generation++;
            if (receiver != null) receiver.DevToolsProtocolEventReceived -= Frame;
            if (controller != null) controller.Close();
            if (surface != null) surface.Dispose();
            receiver = null;
            controller = null;
            surface = null;
            view = null;
            blocked = 0;
            playback = null;
            settleAt = sampleAt = 0;
            casting = ready = escape = false;
            error = frame = host = null;
        }

        public void Dispose() {
            disposed = true;
            Close();
        }
    }
}
