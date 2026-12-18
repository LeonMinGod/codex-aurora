using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.WebSockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace CodexAurora {
    internal static class Diagnostics {
        internal static string Folder { get { return DataStore.Folder; } }
        static readonly object Gate = new object();
        internal static bool Unavailable { get; private set; }

        // Only constants and numeric counts from this process are written. Never log
        // renderer strings, exceptions, raw requests, filenames or personal settings.
        internal static void Write(string code) {
            lock (Gate) {
                try {
                    Directory.CreateDirectory(Folder);
                    string path = Path.Combine(Folder,"launcher.log");
                    if (File.Exists(path) && new FileInfo(path).Length >= 262144) {
                        if (File.Exists(path + ".previous")) File.Replace(path, path + ".previous", null);
                        else File.Move(path, path + ".previous");
                    }
                    File.AppendAllText(path, DateTime.UtcNow.ToString("o") + " " + code + Environment.NewLine);
                    Unavailable = false;
                } catch (IOException) { Unavailable = true; }
                  catch (UnauthorizedAccessException) { Unavailable = true; }
            }
        }
    }

    // The index belongs to the launched window, so a reconnect can resume outstanding jobs.
    internal sealed class MediaSource {
        MediaCatalog catalog;
        readonly string customLinkPath;
        internal MediaSource(string linkPath = null) { customLinkPath = linkPath; }
        string ActiveLinks { get { return customLinkPath ?? MediaCatalog.DefaultLinks; } }
        string ActiveFolder {
            get { return customLinkPath == null ? DataStore.Folder : (Path.GetDirectoryName(customLinkPath) ?? DataStore.Folder); }
        }
        internal object Scan(string id = null) {
            if (id != null && !System.Text.RegularExpressions.Regex.IsMatch(id, "^lib-[a-fA-F0-9]{32}$")) return null;
            var result = MediaCatalog.Discover(id, ActiveLinks);
            if (id == null || catalog == null) catalog = result;
            else if (result.Items.Count == 1 && !catalog.Items.Any(i=>i.Id==id)) catalog.Items.Add(result.Items[0]);
            return new {
                current = result.Current, groups = result.Groups, skipped = result.Skipped, missing = result.Missing,
                missingLinks = result.MissingLinks.Select(p => new { id = p.Key, name = p.Value }).ToArray(),
                rows = result.Items.Select(m => new {
                    id = m.Id, name = m.Name, kind = m.Kind, source = m.Source,
                    size = m.Bytes, modified = m.Modified, poster = m.Poster != null, linked = m.Linked,
                    original = m.Managed ? null : Path.GetFileName(m.FilePath)
                }).ToArray()
            };
        }

        delegate bool EnumThreadProc(IntPtr hwnd, IntPtr lParam);
        [StructLayout(LayoutKind.Sequential)] struct WinRect { public int Left, Top, Right, Bottom; }
        [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
        [DllImport("user32.dll")] static extern bool EnumThreadWindows(uint threadId, EnumThreadProc callback, IntPtr lParam);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder text, int max);
        [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
        [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
        [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out WinRect rect);

        static IntPtr FindDialog(uint threadId, IntPtr ignoreHwnd) {
            IntPtr found = IntPtr.Zero;
            if (threadId == 0) return found;
            var cls = new StringBuilder(32);
            EnumThreadWindows(threadId, (h, _) => {
                if (h == ignoreHwnd || !IsWindowVisible(h)) return true;
                cls.Length = 0;
                if (GetClassName(h, cls, cls.Capacity) > 0 && cls.ToString() == "#32770") {
                    found = h;
                    return false;
                }
                return true;
            }, IntPtr.Zero);
            return found;
        }

        static bool RunTopMostPicker(Func<System.Windows.Forms.Form, bool> runDialog, Func<IntPtr> ownerWindow,
                int dialogWidth, int dialogHeight, CancellationToken token) {
            bool hasPos = false;
            int anchorX = 0, anchorY = 0;
            if (ownerWindow != null) {
                IntPtr hwnd = ownerWindow();
                WinRect rect;
                if (hwnd != IntPtr.Zero && GetWindowRect(hwnd, out rect) && rect.Right > rect.Left && rect.Bottom > rect.Top) {
                    hasPos = true;
                    anchorX = rect.Left + Math.Max(40, (rect.Right - rect.Left - dialogWidth) / 2);
                    anchorY = rect.Top + Math.Max(40, (rect.Bottom - rect.Top - dialogHeight) / 2);
                }
            }
            bool accepted = false;
            int pickerThreadId = 0;
            IntPtr hostHwnd = IntPtr.Zero;
            var picker = new Thread(() => {
                Volatile.Write(ref pickerThreadId, unchecked((int)GetCurrentThreadId()));
                try {
                    using (var host = new System.Windows.Forms.Form()) {
                        host.TopMost = true;
                        host.ShowInTaskbar = false;
                        host.FormBorderStyle = System.Windows.Forms.FormBorderStyle.None;
                        host.Opacity = 0;
                        host.Width = 1;
                        host.Height = 1;
                        if (hasPos) {
                            host.StartPosition = System.Windows.Forms.FormStartPosition.Manual;
                            host.Left = anchorX;
                            host.Top = anchorY;
                        } else {
                            host.StartPosition = System.Windows.Forms.FormStartPosition.CenterScreen;
                        }
                        host.Show();
                        Interlocked.Exchange(ref hostHwnd, host.Handle);
                        accepted = runDialog(host);
                    }
                } catch { }
            });
            picker.IsBackground = true;
            picker.SetApartmentState(ApartmentState.STA);
            picker.Start();
            IntPtr dlg = IntPtr.Zero;
            while (!picker.Join(40)) {
                if (dlg == IntPtr.Zero) {
                    uint tid = unchecked((uint)Volatile.Read(ref pickerThreadId));
                    IntPtr ignore = Interlocked.CompareExchange(ref hostHwnd, IntPtr.Zero, IntPtr.Zero);
                    dlg = FindDialog(tid, ignore);
                    if (dlg != IntPtr.Zero) {
                        SetWindowPos(dlg, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040);
                        BringWindowToTop(dlg);
                        SetForegroundWindow(dlg);
                    }
                }
                if (token.IsCancellationRequested) {
                    if (dlg != IntPtr.Zero) PostMessage(dlg, 0x0010, IntPtr.Zero, IntPtr.Zero);
                    picker.Join(500);
                    token.ThrowIfCancellationRequested();
                }
            }
            return accepted && !token.IsCancellationRequested;
        }

        internal object Link(string remove, CancellationToken token, Func<IntPtr> ownerWindow = null) {
            if (catalog == null) return null;
            try {
                if (remove == null) {
                    Diagnostics.Write("link-open");
                    string[] selected = null;
                    bool ok = RunTopMostPicker(host => {
                        using (var dialog = new System.Windows.Forms.OpenFileDialog()) {
                            dialog.Title = "导入或关联壁纸原文件";
                            dialog.Multiselect = true;
                            dialog.RestoreDirectory = true;
                            dialog.Filter = "媒体文件|*.mp4;*.webm;*.mov;*.mkv;*.jpg;*.jpeg;*.gif;*.png;*.avif;*.webp";
                            if (dialog.ShowDialog(host) == System.Windows.Forms.DialogResult.OK) {
                                selected = dialog.FileNames;
                                return true;
                            }
                            return false;
                        }
                    }, ownerWindow, 820, 540, token);
                    if (!ok || selected == null) {
                        Diagnostics.Write("link-cancel");
                        return new { cancelled = true };
                    }
                    MediaCatalog.UpdateLinks(ActiveLinks, selected, null);
                    Diagnostics.Write("link-done");
                } else {
                    if (!catalog.MissingLinks.ContainsKey(remove) && !catalog.Items.Any(m=>m.Id==remove && m.Linked)) return null;
                    MediaCatalog.UpdateLinks(ActiveLinks, new string[0], remove);
                }
                return Scan();
            } catch (IOException) { return null; }
              catch (UnauthorizedAccessException) { return null; }
        }

        internal async Task<object> Storage(string op, CancellationToken token, Func<IntPtr> ownerWindow = null, Func<Task> stopGuest = null) {
            string mode = string.IsNullOrWhiteSpace(op) ? "get" : op;
            if (mode == "get") {
                return new {
                    ok = true,
                    folder = ActiveFolder,
                    isDefault = customLinkPath == null ? DataStore.IsDefault : DataStore.SamePath(ActiveFolder, DataStore.DefaultFolder),
                    defaultFolder = DataStore.DefaultFolder,
                    locked = customLinkPath != null
                };
            }
            if (mode == "open") {
                try {
                    string folder = ActiveFolder;
                    Directory.CreateDirectory(folder);
                    System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("explorer.exe", "\"" + folder + "\"") { UseShellExecute = false });
                    Diagnostics.Write("storage-open");
                    return new {
                        ok = true,
                        opened = true,
                        folder = folder,
                        isDefault = customLinkPath == null ? DataStore.IsDefault : DataStore.SamePath(folder, DataStore.DefaultFolder),
                        defaultFolder = DataStore.DefaultFolder
                    };
                } catch (Exception ex) {
                    return new { ok = false, folder = ActiveFolder, isDefault = DataStore.IsDefault, defaultFolder = DataStore.DefaultFolder, error = ex.Message };
                }
            }
            if (customLinkPath != null) {
                return new { ok = false, folder = ActiveFolder, isDefault = false, defaultFolder = DataStore.DefaultFolder, error = "locked" };
            }
            if (mode != "pick" && mode != "reset") {
                return new { ok = false, folder = DataStore.Folder, isDefault = DataStore.IsDefault, defaultFolder = DataStore.DefaultFolder, error = "unknown-op" };
            }
            string candidate = DataStore.DefaultFolder;
            bool isReset = mode == "reset";
            if (!isReset) {
                Diagnostics.Write("storage-pick-open");
                string currentFolder = DataStore.Folder;
                string chosen = null;
                bool picked = RunTopMostPicker(host => {
                    using (var dialog = new System.Windows.Forms.FolderBrowserDialog()) {
                        dialog.Description = "选择 Codex Aurora 数据与缓存目录（建议放在 D 盘或非系统盘）";
                        dialog.ShowNewFolderButton = true;
                        if (Directory.Exists(currentFolder)) dialog.SelectedPath = currentFolder;
                        if (dialog.ShowDialog(host) == System.Windows.Forms.DialogResult.OK &&
                            !string.IsNullOrWhiteSpace(dialog.SelectedPath)) {
                            chosen = dialog.SelectedPath;
                            return true;
                        }
                        return false;
                    }
                }, ownerWindow, 520, 480, token);
                if (!picked || chosen == null) {
                    Diagnostics.Write("storage-cancel");
                    return new { ok = true, cancelled = true, folder = DataStore.Folder, isDefault = DataStore.IsDefault, defaultFolder = DataStore.DefaultFolder };
                }
                candidate = DataStore.NormalizeCandidate(chosen);
                if (candidate == null) {
                    Diagnostics.Write("storage-error");
                    return new { ok = false, folder = DataStore.Folder, isDefault = DataStore.IsDefault, defaultFolder = DataStore.DefaultFolder, error = "invalid-path" };
                }
            }
            if (!DataStore.SamePath(DataStore.Folder, candidate) && stopGuest != null) {
                await stopGuest();
            }
            var switched = DataStore.SwitchTo(candidate, isReset);
            Diagnostics.Write(switched.ok ? (switched.changed ? "storage-switch" : "storage-same") : "storage-error");
            return new {
                ok = switched.ok,
                changed = switched.changed,
                folder = switched.folder,
                isDefault = switched.isDefault,
                defaultFolder = DataStore.DefaultFolder,
                links = switched.links,
                webProfile = switched.webProfile,
                error = switched.error
            };
        }

        internal string Resolve(string id, bool poster) {
            if (catalog == null || id == null) return null;
            var item = catalog.Items.FirstOrDefault(x => x.Id == id);
            if (item == null) return null;
            string path = poster ? item.Poster : item.FilePath;
            string type = path == null ? null : MediaCatalog.ContentType(path);
            return type != null && type.StartsWith((poster ? "image" : item.Kind) + "/", StringComparison.Ordinal) ? path : null;
        }

        // Only catalog IDs come from the page. The path stays in the launcher.
        internal object Reveal(string id) {
            string path = Resolve(id, false);
            if (path == null || !File.Exists(path)) {
                Diagnostics.Write("reveal-missing");
                return new { revealed = false };
            }
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("explorer.exe", "/select,\"" + path + "\"") { UseShellExecute = false });
            Diagnostics.Write("reveal");
            return new { revealed = true };
        }
    }

    internal sealed class GuestRequest {
        public string op { get; set; }
        public string mode { get; set; }
        public string url { get; set; }
        public bool muted { get; set; }
        public double value { get; set; }
        public int width { get; set; }
        public int height { get; set; }
        public int left { get; set; }
        public int top { get; set; }
        public int right { get; set; }
        public int bottom { get; set; }
    }
    internal interface IWebGuest : IDisposable {
        Task<object> Request(GuestRequest command);
    }

    internal class MediaBridge : IDisposable {
        const string Guard = "location.protocol==='app:'&&location.hostname==='-'&&location.pathname==='/index.html'&&document.body";
        const string Instance = "window[Symbol.for('codex-aurora.desktop')]";
        const string Service = Instance + "?.bridge";
        readonly ClientWebSocket socket;
        readonly MediaSource library;
        readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 8388608 };
        readonly byte[] buffer = new byte[8192];
        int serial;

        volatile string playback, libraryError, storageError;
        internal string Status {
            get { return libraryError ?? storageError ?? playback; }
            private set { playback = value; }
        }
        static readonly HashSet<string> Events = new HashSet<string> {
            "config-new","config-read","config-error","config-write-error","resume-on","resume-off",
            "enabled","disabled","selection-present","selection-empty","resume-start","resume-missing",
            "resume-error","match-Aurora","match-Linked","match-Steam","match-saved","file-error",
            "video-ready","image-ready","playing","playing-muted","autoplay-muted","paused",
            "play-blocked","play-policy","play-error","decode-1","decode-2","decode-3","decode-4",
            "wall-reattached","audio-adjusted","library-error","storage-error","library-ready","storage-ready","hold-user","hold-minimized","hold-blur","hold-none"
        };
        bool soundBlocked;
        string hold;
        void Record(string code) {
            if (!Events.Contains(code)) return;
            if (socket != null) Diagnostics.Write(code);
            if (code.StartsWith("hold-", StringComparison.Ordinal)) {
                hold = code == "hold-none" ? null : code;
            }
            switch (code) {
                case "library-error": libraryError = "媒体库操作失败，请检查目录或关联索引。"; break;
                case "storage-error": storageError = "本机存储失败，请检查空间和权限。"; break;
                case "library-ready": libraryError = null; break;
                case "storage-ready": storageError = null; break;
                case "resume-start": Status = "正在匹配上次壁纸…"; break;
                case "resume-off": Status = "已关闭启动恢复。"; break;
                case "disabled": Status = "背景已关闭。"; break;
                case "selection-empty": Status = "还没有保存过壁纸。"; break;
                case "resume-missing": Status = "上次壁纸缺失，请检查原文件或本机副本。"; break;
                case "resume-error": case "file-error": Status = "读取壁纸失败，请检查文件和媒体库。"; break;
                case "config-error": case "config-write-error": Status = "读写偏好失败，请检查本机存储。"; break;
                case "play-blocked": case "play-error": Status = "播放未启动，请打开播放器查看。"; break;
                case "decode-1": case "decode-2": case "decode-3": case "decode-4":
                    Status = "解码失败，请检查媒体格式和文件状态。"; break;
                case "autoplay-muted": soundBlocked = true; break;
                case "playing-muted": Status = soundBlocked ? "视频已静音启动，点击 Codex 可恢复声音。" : "视频正在静音播放。"; break;
                case "audio-adjusted": case "playing": soundBlocked = false; Status = "视频正在播放。"; break;
                case "hold-user": case "hold-blur": case "hold-minimized": case "paused":
                    Status = hold == "hold-minimized" ? "Codex 已最小化，播放暂停中。" :
                        hold == "hold-blur" ? "窗口失焦，播放暂停中。" :
                        hold == "hold-user" ? "已手动暂停或遵循减少动态。" : "视频已暂停。";
                    break;
                case "image-ready": Status = "图片壁纸已显示。"; break;
            }
        }

        internal static bool StatusTest() {
            using (var bridge = new MediaBridge(null, null)) {
                bridge.Record("hold-blur");
                bridge.Record("paused");
                if (bridge.Status == null || !bridge.Status.Contains("失焦")) return false;
                bridge.Record("library-error");
                bridge.Record("hold-none");
                bridge.Record("playing");
                if (!bridge.Status.Contains("媒体库")) return false;
                bridge.Record("library-ready");
                bridge.Record("ignored");
                return bridge.Status == "视频正在播放。";
            }
        }

        readonly Func<bool> windowHidden;
        readonly IWebGuest guest;
        readonly Func<IntPtr> ownerWindow;
        internal MediaBridge(ClientWebSocket socket, MediaSource library, Func<bool> windowHidden = null, IWebGuest guest = null, Func<IntPtr> ownerWindow = null) {
            this.guest = guest;
            this.socket = socket;
            this.library = library;
            this.windowHidden = windowHidden;
            this.ownerWindow = ownerWindow;
        }
        public void Dispose() {
            if (guest != null) guest.Dispose();
            if (socket != null) socket.Dispose();
        }

        protected virtual async Task<string> Exchange(string request, CancellationToken cancel) {
            await socket.SendAsync(new ArraySegment<byte>(Encoding.UTF8.GetBytes(request)), WebSocketMessageType.Text, true, cancel);
            using (var response = new MemoryStream()) {
                while (true) {
                    var part = await socket.ReceiveAsync(new ArraySegment<byte>(buffer), cancel);
                    if (part.MessageType != WebSocketMessageType.Text || response.Length + part.Count > 262144)
                        throw new IOException("主窗口连接已中断。");
                    response.Write(buffer, 0, part.Count);
                    if (!part.EndOfMessage) continue;
                    var message = Encoding.UTF8.GetString(response.ToArray());
                    if (json.Deserialize<Dictionary<string,object>>(message).ContainsKey("id")) return message;
                    response.SetLength(0);
                }
            }
        }

        async Task<Dictionary<string,object>> Call(string method, object parameters, CancellationToken cancel) {
            var request = json.Serialize(new { id = ++serial, method = method, @params = parameters });
            using (var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancel)) {
                timeout.CancelAfter(12000);
                var response = await Exchange(request, timeout.Token);
                var reply = json.Deserialize<Dictionary<string,object>>(response);
                if (!Equals(reply["id"], serial) || !reply.ContainsKey("result")) throw new IOException("主窗口请求失败。");
                return (Dictionary<string,object>)reply["result"];
            }
        }

        async Task<Dictionary<string,object>> Evaluate(string body, bool byValue, CancellationToken token) {
            var result = await Call("Runtime.evaluate", new {
                expression = "(()=>{if(!(" + Guard + "))return null;\n" + body + "\n})()",
                returnByValue = byValue, awaitPromise = true, silent = true
            }, token);
            if (result.ContainsKey("exceptionDetails")) throw new IOException("主窗口正在更新。");
            return (Dictionary<string,object>)result["result"];
        }

        internal async Task Install(bool remove, string source, CancellationToken token, bool force = false) {
            string body = remove ? Instance + "?.destroy();return !" + Instance + ";" :
                (force ? Instance + "?.destroy();\n" : "") + source + "\nreturn Aurora.install('desktop');";
            object ok;
            if (!(await Evaluate(body, true, token)).TryGetValue("value", out ok) || !Equals(ok, true))
                throw new IOException("等待主窗口就绪。");
        }

        sealed class Job {
            public string kind { get; set; }
            public int seq { get; set; }
            public string[] ids { get; set; }
            public GuestRequest guest { get; set; }
            public string[] events { get; set; }
        }

        async Task<object> Files(Job job, CancellationToken token) {
            bool poster = job.kind == "posters";
            if ((!poster && job.kind != "media") || job.ids == null || job.ids.Length < 1 ||
                job.ids.Length > (poster ? 12 : 1)) return null;
            var ids = new List<string>();
            var paths = new List<string>();
            foreach (string id in job.ids.Distinct()) {
                var path = library.Resolve(id, poster);
                if (path == null) continue;
                ids.Add(id);
                paths.Add(path);
            }
            if (paths.Count == 0) return ids;
            // One transient, detached file input per page. Neither paths nor file contents
            // are serialized into the UI, and Chromium can seek the original video.
            var input = await Evaluate("return " + Service + "?.input(" + job.seq + ");", false, token);
            object handle;
            if (!input.TryGetValue("objectId", out handle)) return null; // already cancelled
            if (!Equals(input["className"], "HTMLInputElement") || !Equals(input["subtype"], "node"))
                throw new IOException("无效的媒体接收控件。");
            await Call("DOM.setFileInputFiles", new { objectId = handle, files = paths }, token);
            await Call("Runtime.releaseObject", new { objectId = handle }, token);
            return ids;
        }

        async Task StopGuestAsync(CancellationToken token) {
            if (guest == null) return;
            await guest.Request(new GuestRequest { op = "stop" });
            await Task.Delay(250, token);
        }

        internal async Task Pump(CancellationToken token) {
            while (true) {
                token.ThrowIfCancellationRequested();
                string visibility = windowHidden == null ? "" : "b?.setHidden(" + (windowHidden() ? "true" : "false") + ");";
                var result = await Evaluate("const b=" + Service + ";" + visibility +
                    "return b?.next()?.then(job=>job && ({...job,events:b.takeEvents()}));", true, token);
                object value;
                if (!result.TryGetValue("value", out value) || value == null) return;
                var job = json.ConvertToType<Job>(value);
                if (job.events != null) foreach (var code in job.events.Take(24)) Record(code);
                if (job.kind == "idle") continue;
                if (job.seq <= 0) throw new IOException("无效的媒体请求。");
                object data;
                if (job.kind == "catalog") {
                    if (socket != null) Diagnostics.Write("catalog-open");
                    data = library.Scan();
                }
                else if (job.kind=="resume" && job.ids!=null && job.ids.Length==1 && job.ids[0]!=null) data=library.Scan(job.ids[0]);
                else if (job.kind=="link") data=library.Link(null, token, ownerWindow);
                else if (job.kind=="unlink" && job.ids!=null && job.ids.Length==1 && job.ids[0]!=null) data=library.Link(job.ids[0], token);
                else if (job.kind=="reveal" && job.ids!=null && job.ids.Length==1 && job.ids[0]!=null) data=library.Reveal(job.ids[0]);
                else if (job.kind=="storage") {
                    string op = job.ids != null && job.ids.Length >= 1 && job.ids[0] != null ? job.ids[0] : "get";
                    data = await library.Storage(op, token, ownerWindow, () => StopGuestAsync(token));
                }
                else if (job.kind=="guest" && guest!=null && job.guest!=null) data=await guest.Request(job.guest);
                else data = await Files(job, token);
                await Evaluate("return " + Service + "?.finish(" + job.seq + "," + json.Serialize(data) + ");", true, token);
            }
        }
    }
}
