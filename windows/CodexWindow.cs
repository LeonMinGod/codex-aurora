using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Management;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace CodexAurora {
    [ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")]
    internal class ActivationManager {}

    [ComImport, Guid("2E941141-7F97-4756-BA1D-9DECDE894A3D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IActivationManager {
        void ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string app,
            [MarshalAs(UnmanagedType.LPWStr)] string args, uint options, out uint processId);
    }

    // No configurable endpoint or input script. Only the Store app that this instance
    // started, on a new loopback port and with this package's embedded theme.
    internal sealed class CodexWindow : IDisposable {
        readonly MediaSource library = new MediaSource();
        public void Dispose() { owner.Dispose(); }
        const string Family = "OpenAI.Codex_2p2nqsd0c76g0";
        readonly int port;
        readonly Process owner;
        string pageId;

        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
        static extern int GetPackageFamilyName(IntPtr process, ref uint length, StringBuilder family);

        static bool IsCodex(Process process) {
            try {
                var buf = new StringBuilder(256);
                uint len = (uint)buf.Capacity;
                return GetPackageFamilyName(process.Handle, ref len, buf) == 0 && buf.ToString() == Family;
            } catch (System.ComponentModel.Win32Exception) { return false; }
              catch (InvalidOperationException) { return false; }
        }

        internal static bool AlreadyRunning() {
            bool found = false;
            foreach (var p in Process.GetProcessesByName("ChatGPT")) {
                using (p) { if (IsCodex(p)) found = true; }
            }
            return found;
        }

        static Dictionary<int, Process> FindCodexProcesses() {
            var found = new Dictionary<int, Process>();
            foreach (var p in Process.GetProcessesByName("ChatGPT")) {
                bool keep = false;
                try {
                    if (IsCodex(p) && !p.HasExited && !found.ContainsKey(p.Id)) {
                        found[p.Id] = p;
                        keep = true;
                    }
                } catch { }
                finally { if (!keep) p.Dispose(); }
            }
            return found;
        }

        internal static int ParseDebugPort(string commandLine) {
            if (string.IsNullOrWhiteSpace(commandLine)) return 0;
            if (Regex.IsMatch(commandLine, @"(?:^|\s)--type=", RegexOptions.IgnoreCase)) return 0;
            var addrMatch = Regex.Match(commandLine, @"(?:^|\s)--remote-debugging-address=""?([^\s""]+)""?", RegexOptions.IgnoreCase);
            if (addrMatch.Success) {
                string addr = addrMatch.Groups[1].Value;
                if (!string.Equals(addr, "127.0.0.1", StringComparison.OrdinalIgnoreCase) &&
                    !string.Equals(addr, "::1", StringComparison.OrdinalIgnoreCase) &&
                    !string.Equals(addr, "localhost", StringComparison.OrdinalIgnoreCase)) {
                    return 0;
                }
            }
            var portMatch = Regex.Match(commandLine, @"(?:^|\s)--remote-debugging-port=(\d+)");
            if (!portMatch.Success) return 0;
            int parsed;
            if (!int.TryParse(portMatch.Groups[1].Value, out parsed)) return 0;
            return parsed >= 1024 && parsed <= 65535 ? parsed : 0;
        }

        internal static CodexWindow TryAttachExisting() {
            var verified = FindCodexProcesses();
            if (verified.Count == 0) return null;
            try {
                using (var search = new ManagementObjectSearcher(@"root\cimv2",
                    "SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name = 'ChatGPT.exe'"))
                using (var results = search.Get()) {
                    foreach (var row in results) {
                        int pid = Convert.ToInt32(row["ProcessId"]);
                        Process proc;
                        if (!verified.TryGetValue(pid, out proc)) continue;
                        int debugPort = ParseDebugPort(row["CommandLine"] as string);
                        if (debugPort > 0 && !proc.HasExited && HasLocalListener(debugPort, pid)) {
                            verified.Remove(pid);
                            return new CodexWindow(proc, debugPort);
                        }
                    }
                }
            } catch { }
            finally {
                foreach (var item in verified.Values) item.Dispose();
            }
            return null;
        }

        internal static bool TerminateExternal(CancellationToken token) {
            var firstPass = FindCodexProcesses();
            try {
                foreach (var p in firstPass.Values) {
                    try { if (!p.HasExited && p.MainWindowHandle != IntPtr.Zero) p.CloseMainWindow(); } catch { }
                }
            } finally {
                foreach (var p in firstPass.Values) p.Dispose();
            }
            for (int i = 0; i < 20; i++) {
                if (token.IsCancellationRequested) return false;
                if (!AlreadyRunning()) return true;
                if (token.WaitHandle.WaitOne(150)) return false;
            }
            var secondPass = FindCodexProcesses();
            try {
                foreach (var p in secondPass.Values) {
                    try { if (!p.HasExited) p.Kill(); } catch { }
                }
            } finally {
                foreach (var p in secondPass.Values) p.Dispose();
            }
            for (int i = 0; i < 27; i++) {
                if (token.IsCancellationRequested) return false;
                if (!AlreadyRunning()) return true;
                if (token.WaitHandle.WaitOne(150)) return false;
            }
            return !AlreadyRunning();
        }

        CodexWindow(Process existing, int existingPort) {
            owner = existing;
            port = existingPort;
        }

        internal CodexWindow() {
            if (AlreadyRunning()) throw new InvalidOperationException("Codex 正在运行。等待它正常退出后自动连接。");
            var socket = new TcpListener(IPAddress.Loopback, 0);
            try {
                socket.Start();
                port = ((IPEndPoint)socket.LocalEndpoint).Port;
            } finally { socket.Stop(); }

            uint pid;
            var manager = (IActivationManager)new ActivationManager();
            try {
                manager.ActivateApplication(Family + "!App",
                    "--remote-debugging-address=" + IPAddress.Loopback +
                    " --remote-debugging-port=" + port, 0, out pid);
            } finally { Marshal.ReleaseComObject(manager); }

            owner = Process.GetProcessById((int)pid);
            if (!IsCodex(owner)) throw new InvalidOperationException("无法确认 Store 版 Codex 进程，未加载界面。");
        }

        internal bool Closed { get { return owner.HasExited; } }

        [DllImport("user32.dll")]
        static extern bool IsIconic(IntPtr handle);
        [DllImport("user32.dll")]
        static extern bool IsWindowVisible(IntPtr handle);

        // Chromium can also report "hidden" when another window covers Codex.
        // Do not interpret ordinary occlusion as a user minimizing the app.
        bool WindowHidden() {
            owner.Refresh();
            var handle = owner.MainWindowHandle;
            return handle == IntPtr.Zero || IsIconic(handle) || !IsWindowVisible(handle);
        }

        IntPtr MainHandle() {
            if (Closed) return IntPtr.Zero;
            owner.Refresh();
            return owner.MainWindowHandle;
        }

        bool OwnsListener() {
            return !Closed && HasLocalListener(port, owner.Id) && !Closed;
        }

        static bool HasLocalListener(int port, int pid) {
            // Ask the OS about this exact listener, never enumerate unrelated endpoints.
            string query = "SELECT LocalAddress FROM MSFT_NetTCPConnection WHERE LocalPort = " + port +
                " AND OwningProcess = " + pid + " AND State = 2";
            using (var search = new ManagementObjectSearcher(@"root\StandardCimv2", query))
            using (var results = search.Get()) {
                bool local = false;
                foreach (var row in results) {
                    var address = (string)row["LocalAddress"];
                    if (address != IPAddress.Loopback.ToString() && address != IPAddress.IPv6Loopback.ToString()) return false;
                    local |= address == IPAddress.Loopback.ToString();
                }
                return local;
            }
        }

        internal static bool MainPage(string type, string url) {
            if (type != "page" || url == null ||
                !Regex.IsMatch(url, @"^app://-/index\.html(?:[?#]|$)")) return false;
            var decoded = Uri.UnescapeDataString(url);
            if (Regex.IsMatch(decoded, @"avatar-overlay|composition-surface|popout|detached", RegexOptions.IgnoreCase)) return false;
            var route = Regex.Match(decoded, @"[?&]initialRoute=([^&#]*)", RegexOptions.IgnoreCase);
            return !route.Success || Regex.IsMatch(route.Groups[1].Value, @"^/(?:local/[^?#]+|thread/[^?#]+|new)?$");
        }

        sealed class Target {
            public string id { get; set; }
            public string type { get; set; }
            public string url { get; set; }
        }

        internal static string Source() {
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Aurora.js"))
            using (var reader = new StreamReader(stream, Encoding.UTF8)) return reader.ReadToEnd();
        }

        async Task<string> Page(CancellationToken cancel) {
            if (!await Task.Run((Func<bool>)OwnsListener, cancel)) return null;
            using (var handler = new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false, UseCookies = false })
            using (var client = new HttpClient(handler)) {
                client.MaxResponseContentBufferSize = 1024 * 1024;
                var uri = new UriBuilder("http", IPAddress.Loopback.ToString(), port, "json/list").Uri;
                using (var response = await client.GetAsync(uri, cancel)) {
                    if (!response.IsSuccessStatusCode) return null;
                    string json = await response.Content.ReadAsStringAsync();
                    var pages = new JavaScriptSerializer().Deserialize<Target[]>(json);
                    string best = null;
                    bool multiple = false;
                    foreach (var page in pages) {
                        if (!MainPage(page.type, page.url) || !Regex.IsMatch(page.id ?? "", "^[a-fA-F0-9]{32}$")) continue;
                        if (page.id == pageId) return pageId;
                        if (best != null) multiple = true;
                        best = page.id;
                    }
                    if (multiple) throw new InvalidOperationException("检测到多个主窗口，请只保留一个后重试。");
                    return best;
                }
            }
        }

        internal async Task<MediaBridge> Connect(bool remove, CancellationToken cancel, bool force = false) {
            string id = null;
            do {
                cancel.ThrowIfCancellationRequested();
                if (Closed) throw new InvalidOperationException("本次启动的 Codex 已退出，请重新启动。");
                try { id = await Page(cancel); }
                catch (HttpRequestException) { id = null; }
                if (id == null) await Task.Delay(650, cancel);
            } while (id == null);
            pageId = id;

            var ws = new ClientWebSocket();
            try {
                ws.Options.Proxy = null;
                var dest = new UriBuilder("ws", IPAddress.Loopback.ToString(), port, "devtools/page/" + id).Uri;
                await ws.ConnectAsync(dest, cancel);
                if (Closed) throw new InvalidOperationException("Codex 已关闭。");
                var channel = new MediaBridge(ws, library, WindowHidden, remove ? null : new WebGuest(MainHandle), MainHandle);
                await channel.Install(remove, Source(), cancel, force);
                return channel;
            } catch {
                ws.Dispose();
                throw;
            }
        }

        internal static bool SelfTest() {
            // Exercise the ownership check with our own temporary socket. Never start Codex during a build.
            var self = new TcpListener(IPAddress.Loopback, 0);
            try {
                self.Start();
                int current = Process.GetCurrentProcess().Id;
                int localPort = ((IPEndPoint)self.LocalEndpoint).Port;
                if (!HasLocalListener(localPort, current) || HasLocalListener(localPort, 0)) return false;
            } finally { self.Stop(); }
            if (ParseDebugPort("\"C:\\Program Files\\WindowsApps\\OpenAI.Codex\\ChatGPT.exe\" --remote-debugging-address=127.0.0.1 --remote-debugging-port=56919") != 56919) return false;
            if (ParseDebugPort("\"ChatGPT.exe\" --remote-debugging-port=56919") != 56919) return false;
            if (ParseDebugPort("\"ChatGPT.exe\" --type=renderer --remote-debugging-port=56919") != 0) return false;
            if (ParseDebugPort("\"ChatGPT.exe\" --remote-debugging-address=0.0.0.0 --remote-debugging-port=56919") != 0) return false;
            if (ParseDebugPort("\"ChatGPT.exe\" --remote-debugging-port=80") != 0) return false;
            if (ParseDebugPort("\"ChatGPT.exe\"") != 0) return false;
            var json = new JavaScriptSerializer();
            var target = json.Deserialize<Target>("{\"type\":\"page\",\"url\":\"app://-/index.html\"}");
            return MainPage(target.type, target.url) && !MainPage("page", "app://-/index.html?initialRoute=%2Favatar-overlay") &&
                MainPage("page", "app://-/index.html?initialRoute=%2Flocal%2Fexample") &&
                !MainPage("page", "app://-/index.html?initialRoute=%2Fdetached") &&
                !MainPage("page", "https://example.com/index.html") && !MainPage("worker", target.url) &&
                !MainPage("page", "app://-/index.html.evil") && Source().Contains("codex-aurora.desktop");
        }
    }
}
