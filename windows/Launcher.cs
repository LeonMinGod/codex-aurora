using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("Codex Aurora")]
[assembly: AssemblyProduct("Codex Aurora")]
[assembly: AssemblyVersion("0.5.12.0")]

namespace CodexAurora {
    sealed class Launcher : Form {
        readonly Label status;
        readonly Button start, restore;
        readonly NotifyIcon tray;
        readonly Label monitor;
        readonly Image logo;
        readonly System.Windows.Forms.Timer lifecycle = new System.Windows.Forms.Timer { Interval = 2000 };
        readonly LaunchPlan plan = new LaunchPlan();
        MediaBridge channel;
        CancellationTokenSource pumpCancel, connecting;
        Task pump;
        CodexWindow window;
        bool busy, closing, cleaned = true;
        static EventWaitHandle activation;

        [STAThread]
        static int Main(string[] args) {
            WebRuntime.Register();
            if (args.Length == 1 && args[0] == "--self-test") {
                if (!CodexWindow.SelfTest() || !LaunchPlan.SelfTest()) return 1;
                Application.EnableVisualStyles();
                using (var form = new Launcher(true))
                using (var screenshot = new Bitmap(form.ClientSize.Width, form.ClientSize.Height)) {
                    form.Display("已连接 Codex","视频已静音启动，点击 Codex 可恢复声音。\n点右下角「极光炫影」打开媒体库。","收起到托盘","停用增强");
                    form.PerformLayout();
                    form.DrawToBitmap(screenshot, form.ClientRectangle);
                    foreach (Control control in form.Controls) control.DrawToBitmap(screenshot, control.Bounds);
                    screenshot.Save(System.IO.Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "launcher.png"), System.Drawing.Imaging.ImageFormat.Png);
                }
                return 0;
            }
            bool first;
            var version = Assembly.GetExecutingAssembly().GetName().Version;
            // The lock is shared by every version, the activation event is not. Another
            // version holding the lock must be reported instead of silently revealed.
            string activate = @"Local\CodexAurora.Activate." + version;
            using (var single = new Mutex(true, @"Local\CodexAurora.Launcher", out first)) {
                if (!first) {
                    EventWaitHandle existing;
                    if (EventWaitHandle.TryOpenExisting(activate, out existing)) {
                        using (existing) existing.Set();
                    } else {
                        Diagnostics.Write("launcher-version-conflict " + version);
                        MessageBox.Show("另一个版本的极光炫影正在运行，本次 " + version.ToString(3) +
                            " 未启动。\n请先从托盘退出正在运行的极光炫影，再打开本版本。", "Codex Aurora");
                    }
                    return 0;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Diagnostics.Write("launcher " + version);
                using (activation = new EventWaitHandle(false, EventResetMode.AutoReset, activate))
                using (var form = new Launcher()) Application.Run(form);
                Diagnostics.Write("launcher-exit");
            }
            return 0;
        }

        static Color Rgb(int r, int g, int b) { return Color.FromArgb(r, g, b); }
        static readonly Color Paper = Rgb(19,14,20);
        static readonly Color Ink = Rgb(255,238,247);
        static readonly Color Muted = Rgb(196,166,184);
        static readonly Color Rose = Rgb(255,52,142);
        Color indicator = Rose;

        static GraphicsPath Rounded(RectangleF bounds, float radius) {
            float d = 2*radius;
            var path = new GraphicsPath();
            path.AddArc(bounds.Left,bounds.Top,d,d,180,90);
            path.AddArc(bounds.Right-d,bounds.Top,d,d,270,90);
            path.AddArc(bounds.Right-d,bounds.Bottom-d,d,d,0,90);
            path.AddArc(bounds.Left,bounds.Bottom-d,d,d,90,90);
            path.CloseFigure();
            return path;
        }

        sealed class ActionButton : Button {
            readonly bool primary;
            bool hover;
            public ActionButton(string text, int x, int width, bool main) {
                primary=main;
                Text=text;
                Bounds=new Rectangle(x,226,width,44);
                FlatStyle=FlatStyle.Flat;
                FlatAppearance.BorderSize=0;
                BackColor=Paper;
                Cursor=Cursors.Hand;
                DoubleBuffered=true;
                Font=new Font("Microsoft YaHei UI",14,FontStyle.Bold,GraphicsUnit.Pixel);
            }
            protected override void OnMouseEnter(EventArgs e) { base.OnMouseEnter(e); hover=true; Invalidate(); }
            protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); hover=false; Invalidate(); }
            protected override void OnPaint(PaintEventArgs e) {
                var g=e.Graphics;
                g.SmoothingMode=SmoothingMode.AntiAlias;
                g.Clear(Paper);
                Color face=!Enabled ? Rgb(49,35,45) : primary ?
                    (hover ? Rgb(255,108,176) : Rose) : (hover ? Rgb(78,42,64) : Rgb(51,34,47));
                using(var shape=Rounded(new RectangleF(1,1,Width-2,Height-2),Height*.18f))
                using(var brush=new SolidBrush(face)) {
                    g.FillPath(brush,shape);
                    if(Focused && ShowFocusCues) using(var pen=new Pen(Ink,1.5f)) g.DrawPath(pen,shape);
                }
                TextRenderer.DrawText(g,Text,Font,ClientRectangle,!Enabled ? Muted : primary ? Color.Black : Ink,
                    TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter|TextFormatFlags.NoPadding);
            }
        }

        Button CaptionButton(string glyph, string label, int x) {
            var b=new Button { Bounds=new Rectangle(x,12,35,30), Text=glyph, AccessibleName=label,
                FlatStyle=FlatStyle.Flat, BackColor=Color.Transparent, ForeColor=Ink,
                Font=new Font("Segoe MDL2 Assets",11,GraphicsUnit.Pixel) };
            b.FlatAppearance.BorderSize=0;
            b.FlatAppearance.MouseOverBackColor=glyph=="\uE8BB" ? Rgb(185,25,90) : Rgb(88,34,60);
            b.FlatAppearance.MouseDownBackColor=Rgb(125,30,80);
            Controls.Add(b);
            return b;
        }

        Label TextAt(string text, int x, int y, int w, int h, float size, Color color, bool bold) {
            var label = new Label { Text = text, Location = new Point(x, y), Size = new Size(w, h),
                BackColor = Color.Transparent, ForeColor = color, UseMnemonic = false,
                Font = new Font("Microsoft YaHei UI", size, bold ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Pixel) };
            Controls.Add(label);
            return label;
        }

        Launcher(bool preview = false) {
            Text = "Codex Aurora · 极光炫影";
            AutoScaleDimensions = new SizeF(96, 96);
            AutoScaleMode = AutoScaleMode.Dpi;
            FormBorderStyle = FormBorderStyle.None;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(456, 346);
            BackColor = Paper;
            DoubleBuffered = true;
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            using (var file = Assembly.GetExecutingAssembly().GetManifestResourceStream("Aurora.png"))
            using (var image = Image.FromStream(file)) logo = new Bitmap(image);
            monitor = TextAt("正在检测 Codex",48,137,282,27,17,Ink,true);
            status = TextAt("正在检查本机应用状态…",24,171,408,48,14,Ink,false);
            TextAt("每 2 秒检测",351,141,84,22,12,Muted,false);
            start = new ActionButton("启动并连接",23,232,true);
            restore = new ActionButton("停用增强",265,168,false);
            Controls.AddRange(new Control[]{start,restore});
            CaptionButton("\uE921","最小化到托盘",371).Click += (s,e) => Hide();
            CaptionButton("\uE8BB","退出极光炫影",408).Click += (s,e) => Close();
            start.Click += async (s,e) => {
                if (channel != null && pump != null && !pump.IsCompleted) { Hide(); return; }
                plan.Enable();
                await Check();
            };
            restore.Click += async (s,e) => await Pause();
            TextAt("连接时开启本机调试接口，其他本机程序可通过它控制此窗口。\n从托盘完全退出 Codex 后，接口随之关闭。",48,287,388,50,12,Muted,false);
            var menu = new ContextMenuStrip();
            menu.Items.Add("显示启动器", null, (s, e) => Reveal());
            menu.Items.Add("打开日志目录", null, (s,e) => {
                if (System.IO.Directory.Exists(Diagnostics.Folder)) System.Diagnostics.Process.Start(Diagnostics.Folder);
                else MessageBox.Show("无法访问本机日志目录。",Text);
            });
            menu.Items.Add("停用增强", null, async (s,e) => { Reveal(); await Pause(); });
            menu.Items.Add("退出极光炫影", null, (s,e) => Close());
            tray = new NotifyIcon { Icon = Icon, Text = "Codex Aurora", ContextMenuStrip = menu, Visible = !preview };
            tray.DoubleClick += (s,e) => Reveal();
            lifecycle.Tick += async (s,e) => {
                if (!busy && !closing && activation.WaitOne(0)) {
                    if (window != null && window.Closed) await Check();
                    plan.Enable();
                    Reveal();
                }
                await Check();
            };
            if (!preview) Shown += async (s,e) => { lifecycle.Start(); await Check(); };
            Resize += (s,e) => { if (WindowState == FormWindowState.Minimized) Hide(); };
            FormClosing += ClosingLauncher;
            FormClosed += (s,e) => {
                lifecycle.Dispose();
                Release();
                if (window != null) window.Dispose();
                tray.Visible = false;
                tray.Dispose();
                menu.Dispose();
                logo.Dispose();
            };
        }

        protected override void WndProc(ref Message m) {
            base.WndProc(ref m);
            if(m.Msg==0x84 && m.Result==(IntPtr)1) { // Let Windows drag the empty header.
                var point=PointToClient(new Point(unchecked((int)m.LParam.ToInt64())));
                if(point.Y<122*ClientSize.Width/456) m.Result=(IntPtr)2;
            }
        }

        protected override void OnSizeChanged(EventArgs e) {
            base.OnSizeChanged(e);
            if(ClientSize.Width>0 && ClientSize.Height>0 && WindowState!=FormWindowState.Minimized)
                using(var outline=Rounded(ClientRectangle,ClientSize.Width/28f)) Region=new Region(outline);
        }

        protected override void OnPaint(PaintEventArgs e) {
            base.OnPaint(e);
            if (logo==null) return;
            var g=e.Graphics;
            float scale=ClientSize.Width/456f;
            g.ScaleTransform(scale,scale);
            g.SmoothingMode=SmoothingMode.AntiAlias;
            g.InterpolationMode=InterpolationMode.HighQualityBicubic;
            using(var glow=new LinearGradientBrush(new Rectangle(0,0,456,122),Rgb(25,11,23),Rgb(122,12,67),12f))
                g.FillRectangle(glow,0,0,456,122);
            var clip=g.Save();
            g.SetClip(new Rectangle(0,0,456,122));
            using(var beam=new SolidBrush(Rose))
            using(var rim=new Pen(Rose,2)) {
                g.FillPolygon(beam,new[]{new Point(260,0),new Point(297,0),new Point(209,122),new Point(172,122)});
                g.DrawLine(rim,253,0,165,122);
                g.DrawLine(rim,441,60,395,123);
                g.DrawLine(rim,447,60,401,123);
            }
            g.DrawImage(logo,198,-43,188,188);
            g.Restore(clip);
            g.TextRenderingHint=System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            using(var title=new Font("Microsoft YaHei UI",29,FontStyle.Bold,GraphicsUnit.Pixel))
            using(var sub=new Font("Segoe UI",12,FontStyle.Bold,GraphicsUnit.Pixel))
            using(var ink=new SolidBrush(Ink))
            using(var rose=new SolidBrush(Rose)) {
                g.DrawString("C O D E X   A U R O R A",sub,rose,24,18);
                g.DrawString("极光炫影",title,ink,20,37);
                g.DrawString("v"+Assembly.GetExecutingAssembly().GetName().Version.ToString(3),sub,ink,24,85);
            }
            using(var dot=new SolidBrush(indicator))
            using(var halo=new SolidBrush(Color.FromArgb(32,indicator))) {
                g.FillEllipse(halo,24,141,18,18);
                g.FillEllipse(dot,29,146,8,8);
            }
            using(var pen=new Pen(Muted,1.4f)) {
                g.DrawArc(pen,29,293,8,10,180,180);
                g.DrawRectangle(pen,27,298,12,9);
                g.DrawLine(pen,33,301,33,304);
            }
            using(var outline=Rounded(new RectangleF(.6f,.6f,454.8f,344.8f),16))
            using(var edge=new Pen(Rgb(99,47,77))) g.DrawPath(edge,outline);
        }

        void Reveal() { Show(); WindowState = FormWindowState.Normal; Activate(); }

        void Waiting() {
            Display("检测到已有 Codex","请保存工作，从托盘完全退出 Codex。启动器会在它退出后自动启动并连接。","等待退出","取消等待",false);
        }

        void Display(string title, string detail, string action, string stop, bool enabled = true) {
            if (closing) return;
            Color state=title.StartsWith("已停用") ? Muted : Rose;
            if(indicator!=state) { indicator=state; Invalidate(); }
            monitor.Text = title;
            status.Text = detail;
            start.Text = action;
            start.Enabled = enabled;
            restore.Text = stop ?? "停用增强";
            restore.Enabled = stop != null;
            tray.Text = "Codex Aurora · " + title;
        }

        void Release() {
            if (pumpCancel != null) { pumpCancel.Cancel(); pumpCancel.Dispose(); pumpCancel = null; }
            if (channel != null) { channel.Dispose(); channel = null; }
            pump = null;
        }

        async Task Check() {
            if (busy || closing) return;
            busy = true;
            try {
                if (window != null && window.Closed) {
                    Diagnostics.Write("store-exit");
                    Release();
                    window.Dispose();
                    window = null;
                    cleaned = true;
                    plan.Exited();
                }
                bool external = window == null && CodexWindow.AlreadyRunning();
                var state = plan.Decide(window != null, external, pump != null && !pump.IsCompleted);
                switch (state) {
                    case LaunchPlan.State.Paused:
                        if (!cleaned) return;
                        Display("已停用 · Codex " + (external || window != null ? "运行中" : "未运行"),
                            "已停止自动连接。再次启用后恢复右下角入口。","启用增强",null);
                        return;
                    case LaunchPlan.State.Wait:
                        Waiting();
                        return;
                    case LaunchPlan.State.Idle:
                        Display(external ? "检测到已有 Codex" : "Codex 已退出",
                            external ? "点击后会等待当前 Codex 正常退出，再自动启动。" : "已停止连接。需要时可再次启动 Codex。",
                            external ? "退出后自动连接" : "启动并连接",null);
                        return;
                    case LaunchPlan.State.Connected:
                        Connected();
                        return;
                    case LaunchPlan.State.Start:
                        Diagnostics.Write("store-start");
                        Display("正在启动 Codex","等待主窗口就绪…","连接中",null,false);
                        window = new CodexWindow();
                        break;
                }
                Release();
                Diagnostics.Write("connect");
                Display("正在连接 Codex","窗口就绪后会自动显示右下角入口。","连接中",null,false);
                cleaned = false;
                using (connecting = new CancellationTokenSource(TimeSpan.FromSeconds(10)))
                    channel = await window.Connect(false, connecting.Token);
                var current = channel;
                pumpCancel = new CancellationTokenSource();
                var token = pumpCancel.Token;
                pump = Task.Run(() => MonitorWindow(current,token));
                Diagnostics.Write("installed");
                Connected();
            } catch (Exception ex) {
                Diagnostics.Write("connection-failed " + ex.GetType().Name);
                Release();
                if (window == null && !CodexWindow.AlreadyRunning()) {
                    plan.Exited();
                    Display("启动失败","请确认已安装 Microsoft Store 版 Codex。","重新启动",null);
                } else {
                    Display("等待主窗口","正在自动重试。请确认 Codex 只打开了一个主窗口。","立即重试","停用增强");
                }
            } finally {
                connecting = null;
                busy = false;
            }
        }

        void Connected() {
            Display("已连接 Codex", (channel.Status ?? "正在读取启动配置…") +
                (Diagnostics.Unavailable ? "\n日志目录不可写。" : "\n点右下角「极光炫影」打开媒体库。"),"收起到托盘","停用增强");
        }

        static async Task MonitorWindow(MediaBridge current, CancellationToken token) {
            // Check() handles loss of the renderer on the next timer tick.
            try { await current.Pump(token); Diagnostics.Write("renderer-detached"); }
            catch (OperationCanceledException) { if (!token.IsCancellationRequested) Diagnostics.Write("bridge-timeout"); }
            catch (Exception ex) { if (!token.IsCancellationRequested) Diagnostics.Write("bridge-disconnected " + ex.GetType().Name); }
        }

        async Task<bool> Pause() {
            if (busy) return false;
            busy = true;
            plan.Pause();
            Release();
            try {
                if (window != null && !window.Closed && !cleaned) {
                    Display("正在停用增强","正在恢复 Codex 外观…","连接中",null,false);
                    using (var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5)))
                    using (var cleanup = await window.Connect(true,timeout.Token)) { }
                }
                cleaned = true;
                Display("已停用","已取消自动连接，Codex 可继续正常使用。","启用增强",null);
                return true;
            } catch (Exception) {
                Display("恢复未确认","请完全退出 Codex，或点击重试。","启用增强","重试恢复");
                return false;
            } finally {
                busy = false;
            }
        }

        async void ClosingLauncher(object sender, FormClosingEventArgs e) {
            if (e.CloseReason == CloseReason.WindowsShutDown) return;
            e.Cancel = true;
            if (closing) return;
            closing = true;
            lifecycle.Stop();
            start.Enabled = restore.Enabled = false;
            if (connecting != null) connecting.Cancel();
            while (busy) await Task.Delay(50);
            if (!await Pause() && MessageBox.Show("无法确认外观已恢复。完全退出 Codex 可清除本次改动。仍要退出吗？",
                    Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes) {
                closing = false;
                Display("恢复未确认","请完全退出 Codex，或点击重试。","启用增强","重试恢复");
                lifecycle.Start();
                return;
            }
            FormClosing -= ClosingLauncher;
            BeginInvoke(new Action(Close));
        }
    }

    internal sealed class LaunchPlan {
        internal enum State { Start, Wait, Idle, Paused, Connect, Connected }
        bool enabled = true, requested = true;
        internal void Enable() { enabled = requested = true; }
        internal void Pause() { enabled = requested = false; }
        internal void Exited() { requested = false; }
        internal State Decide(bool owned, bool external, bool healthy) {
            if (!enabled) return State.Paused;
            if (owned) return healthy ? State.Connected : State.Connect;
            if (!requested) return State.Idle;
            return external ? State.Wait : State.Start;
        }

        internal static bool SelfTest() {
            if (!MediaBridge.StatusTest()) return false;
            var plan = new LaunchPlan();
            if (plan.Decide(false,true,false) != State.Wait || plan.Decide(false,false,false) != State.Start ||
                plan.Decide(true,false,true) != State.Connected || plan.Decide(true,false,false) != State.Connect) return false;
            plan.Exited();
            if (plan.Decide(false,false,false) != State.Idle) return false;
            plan.Pause();
            if (plan.Decide(false,true,false) != State.Paused || plan.Decide(true,false,false) != State.Paused) return false;
            plan.Enable();
            return plan.Decide(false,false,false) == State.Start;
        }
    }
}
