using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("Codex Aurora")]
[assembly: AssemblyProduct("Codex Aurora")]
[assembly: AssemblyVersion("0.5.47.0")]

namespace CodexAurora {
    sealed class Launcher : Form {
        readonly ToolTip tips=new ToolTip { InitialDelay=450, AutoPopDelay=12000 };
        readonly ActionButton start, reinject, restore;
        readonly ToolStripMenuItem trayReinject;
        readonly NotifyIcon tray;
        readonly Label monitor;
        const int DesignWidth=672, DesignHeight=378;
        readonly Image artwork;
        Bitmap poster;
        readonly System.Windows.Forms.Timer lifecycle = new System.Windows.Forms.Timer { Interval = 2000 };
        readonly LaunchPlan plan = new LaunchPlan();
        MediaBridge channel;
        CancellationTokenSource pumpCancel, connecting;
        Task pump;
        CodexWindow window;
        bool busy, closing, cleaned = true, forceNextConnect, handoffExit;
        static EventWaitHandle activation, handoff;
        RegisteredWaitHandle handoffWait;

        static bool TryWaitMutex(Mutex mutex, int timeoutMs) {
            try { return mutex.WaitOne(timeoutMs); }
            catch (AbandonedMutexException) { return true; }
        }

        static bool AcquireFromPrevious(Mutex single, string handoffName) {
            EventWaitHandle prevHandoff;
            if (EventWaitHandle.TryOpenExisting(handoffName, out prevHandoff)) {
                using (prevHandoff) prevHandoff.Set();
                if (TryWaitMutex(single, 2500)) return true;
            }
            using (var me = Process.GetCurrentProcess()) {
                int session = me.SessionId;
                foreach (var p in Process.GetProcessesByName("Codex Aurora")) {
                    using (p) {
                        if (p.Id == me.Id) continue;
                        try {
                            if (p.SessionId == session && p.MainWindowHandle != IntPtr.Zero) p.CloseMainWindow();
                        } catch { }
                    }
                }
                if (TryWaitMutex(single, 1500)) return true;
                foreach (var p in Process.GetProcessesByName("Codex Aurora")) {
                    using (p) {
                        if (p.Id == me.Id) continue;
                        try {
                            if (p.SessionId == session && !p.HasExited) p.Kill();
                        } catch { }
                    }
                }
            }
            return TryWaitMutex(single, 2500);
        }

        [STAThread]
        static int Main(string[] args) {
            WebRuntime.Register();
            if (args.Length == 1 && args[0] == "--self-test") {
                if (!CodexWindow.SelfTest() || !LaunchPlan.SelfTest()) return 1;
                Application.EnableVisualStyles();
                using (var form = new Launcher(true))
                using (var screenshot = new Bitmap(form.ClientSize.Width, form.ClientSize.Height)) {
                    form.Waiting();
                    if (!form.TextFits() || form.start.Enabled || !form.reinject.Enabled ||
                        form.reinject.Text != "重启注入" || !form.restore.Enabled) return 2;
                    form.Display("已停用 · Codex 未运行","已停止自动连接。再次启用后恢复右下角入口。","启用增强",null);
                    if (!form.TextFits() || !form.start.Enabled || form.reinject.Enabled ||
                        form.reinject.Text != "重新注入" || form.restore.Enabled) return 3;
                    form.Display("等待主窗口","正在自动重试。请确认 Codex 只打开了一个主窗口。","立即重试","停用增强");
                    if (!form.TextFits()) return 4;
                    form.Display("已连接 Codex","视频已静音启动，点击 Codex 可恢复声音。\n点右下角「极光炫影」打开媒体库。","收起到托盘","停用增强",true,true);
                    if (!form.TextFits() || !form.start.Enabled || !form.reinject.Enabled ||
                        form.reinject.Text != "重新注入" || !form.restore.Enabled) return 5;
                    form.DrawToBitmap(screenshot, form.ClientRectangle);
                    foreach (Control control in form.Controls) control.DrawToBitmap(screenshot, control.Bounds);
                    screenshot.Save(System.IO.Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "launcher.png"), System.Drawing.Imaging.ImageFormat.Png);
                    form.SaveButtonStates();
                }
                return 0;
            }
            bool first;
            var version = Assembly.GetExecutingAssembly().GetName().Version;
            // The lock is shared by every version, the activation event is not. Another
            // version holding the lock yields cleanly via HandoffEventName (or falls back for <= v0.5.44).
            string activate = @"Local\CodexAurora.Activate." + version;
            const string HandoffEventName = @"Local\CodexAurora.Handoff";
            var single = new Mutex(true, @"Local\CodexAurora.Launcher", out first);
            bool ownsMutex = first;
            try {
                if (!ownsMutex) {
                    EventWaitHandle existing;
                    if (EventWaitHandle.TryOpenExisting(activate, out existing)) {
                        using (existing) existing.Set();
                        return 0;
                    }
                    ownsMutex = AcquireFromPrevious(single, HandoffEventName);
                    if (!ownsMutex) {
                        Diagnostics.Write("launcher-version-conflict " + version);
                        MessageBox.Show("另一个版本的极光炫影正在运行，本次 " + version.ToString(3) +
                            " 未启动。\n请先从托盘退出正在运行的极光炫影，再打开本版本。", "Codex Aurora");
                        return 0;
                    }
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Diagnostics.Write("launcher " + version);
                using (activation = new EventWaitHandle(false, EventResetMode.AutoReset, activate))
                using (handoff = new EventWaitHandle(false, EventResetMode.AutoReset, HandoffEventName))
                using (var form = new Launcher()) Application.Run(form);
                Diagnostics.Write("launcher-exit");
            } finally {
                if (ownsMutex) { try { single.ReleaseMutex(); } catch { } }
                single.Dispose();
            }
            return 0;
        }

        static Color Rgb(int r, int g, int b) { return Color.FromArgb(r, g, b); }
        static readonly Color Paper = Rgb(16,5,15);
        static readonly Color Ink = Rgb(255,243,249);
        static readonly Color Muted = Rgb(222,194,209);
        static readonly Color Rose = Rgb(255,76,151);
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
            bool hover, down;
            public ActionButton(string text, int x, int width, bool main) {
                primary=main;
                Text=text;
                Bounds=new Rectangle(x,238,width,48);
                FlatStyle=FlatStyle.Flat;
                FlatAppearance.BorderSize=0;
                SetStyle(ControlStyles.UserPaint | ControlStyles.Opaque | ControlStyles.ResizeRedraw,true);
                Cursor=Cursors.Hand;
                DoubleBuffered=true;
                Font=new Font("Microsoft YaHei UI",16,FontStyle.Bold,GraphicsUnit.Pixel);
            }
            public void SetVisual(bool over,bool pressed) {
                hover=over;
                down=pressed;
                Invalidate();
            }
            protected override void OnMouseEnter(EventArgs e) { base.OnMouseEnter(e); SetVisual(true,down); }
            protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); SetVisual(false,false); }
            protected override void OnMouseDown(MouseEventArgs e) { base.OnMouseDown(e); SetVisual(true,e.Button==MouseButtons.Left); }
            protected override void OnMouseUp(MouseEventArgs e) { base.OnMouseUp(e); SetVisual(ClientRectangle.Contains(e.Location),false); }
            protected override void OnMouseCaptureChanged(EventArgs e) {
                base.OnMouseCaptureChanged(e);
                if(!Capture && down)SetVisual(hover,false);
            }

            protected override void OnPaint(PaintEventArgs e) {
                // Always start from the exact pixels beneath the button. The flat
                // button's rectangular hover fill must never show through corners.
                var g=e.Graphics;
                var owner=(Launcher)Parent;
                g.DrawImageUnscaled(owner.Poster,-Left,-Top);
                bool lit=Enabled && hover;
                bool pressed=Enabled && down;
                Color top, bottom;
                if(!Enabled) {
                    top=Rgb(61,39,55); bottom=Rgb(42,24,38);
                } else if(primary) {
                    top=pressed?Rgb(232,66,132):lit?Rgb(255,184,218):Rgb(255,144,193);
                    bottom=pressed?Rgb(255,106,165):lit?Rgb(255,109,174):Rgb(255,74,146);
                } else {
                    top=pressed?Rgb(52,14,37):lit?Rgb(106,40,73):Rgb(58,25,45);
                    bottom=pressed?Rgb(80,24,53):lit?Rgb(69,22,49):Rgb(34,14,28);
                }
                const int factor=4;
                using(var layer=new Bitmap(Width*factor,Height*factor,System.Drawing.Imaging.PixelFormat.Format32bppPArgb)) {
                    using(var draw=Graphics.FromImage(layer))
                    using(var shape=Rounded(new RectangleF(1.5f,1.5f,Width-3,Height-3),(Height-3)/2f))
                    using(var fill=new LinearGradientBrush(ClientRectangle,top,bottom,75f))
                    using(var rim=new Pen(Focused && ShowFocusCues ? Ink : primary ? Color.FromArgb(90,Ink) :
                        Color.FromArgb(lit?188:104,Rgb(255,163,202)),Focused && ShowFocusCues?2:1)) {
                        draw.ScaleTransform(factor,factor);
                        draw.SmoothingMode=SmoothingMode.AntiAlias;
                        draw.FillPath(fill,shape);
                        draw.DrawPath(rim,shape);
                    }
                    g.InterpolationMode=InterpolationMode.HighQualityBicubic;
                    g.PixelOffsetMode=PixelOffsetMode.HighQuality;
                    g.DrawImage(layer,ClientRectangle);
                }
                g.TextRenderingHint=System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                using(var ink=new SolidBrush(!Enabled?Muted:primary?Rgb(39,6,22):Ink))
                using(var format=new StringFormat { Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center }) {
                    g.DrawString(Text,Font,ink,new RectangleF(0,pressed?1:0,Width,Height),format);
                }
            }
        }

        Button CaptionButton(string glyph, string label, int x) {
            var b=new Button { Bounds=new Rectangle(x,13,32,30), Text=glyph, AccessibleName=label,
                FlatStyle=FlatStyle.Flat, BackColor=Color.Transparent, ForeColor=Ink,
                Font=new Font("Segoe MDL2 Assets",11,GraphicsUnit.Pixel) };
            b.FlatAppearance.BorderSize=0;
            b.FlatAppearance.MouseOverBackColor=glyph=="\uE8BB" ? Rgb(185,25,90) : Rgb(88,34,60);
            b.FlatAppearance.MouseDownBackColor=Rgb(125,30,80);
            tips.SetToolTip(b,label);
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

        void SaveButtonStates() {
            int total=start.Width+reinject.Width+restore.Width, height=start.Height, offset=0;
            using(var strip=new Bitmap(total,height*4)) {
                foreach(var button in new[]{start,reinject,restore}) {
                    int width=button.Width;
                    using(var graphics=Graphics.FromImage(strip))
                        graphics.DrawImage(Poster,new Rectangle(offset,0,width,height),button.Bounds,GraphicsUnit.Pixel);
                    for(int state=0;state<3;state++) {
                        button.SetVisual(state>0,state==2);
                        button.DrawToBitmap(strip,new Rectangle(offset,(state+1)*height,width,height));
                    }
                    offset+=width;
                }
                strip.Save(System.IO.Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"button-states.png"),System.Drawing.Imaging.ImageFormat.Png);
            }
        }

        bool TextFits() {
            PerformLayout();
            foreach (Control c in Controls) {
                if (!ClientRectangle.Contains(c.Bounds)) return false;
                if (c is Label && c.GetPreferredSize(new Size(c.Width,0)).Height>c.Height) return false;
                if (c is ActionButton && (c.Text.Length<2 || c.Text.Length>4 || TextRenderer.MeasureText(c.Text,c.Font).Width>c.Width-12)) return false;
            }
            return true;
        }

        Launcher(bool preview = false) {
            Text = "Codex Aurora · 极光炫影";
            AutoScaleDimensions = new SizeF(96, 96);
            AutoScaleMode = AutoScaleMode.Dpi;
            FormBorderStyle = FormBorderStyle.None;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(DesignWidth, DesignHeight);
            BackColor = Paper;
            DoubleBuffered = true;
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            using (var file = Assembly.GetExecutingAssembly().GetManifestResourceStream("Afterglow.png"))
            using (var image = Image.FromStream(file)) artwork = new Bitmap(image);
            monitor = TextAt("正在检测 Codex",64,171,264,34,17,Ink,true);
            start = new ActionButton("启动",32,92,true);
            reinject = new ActionButton("重新注入",132,102,false) { Enabled = false, AccessibleName = "重新注入" };
            restore = new ActionButton("停用",242,92,false);
            tips.SetToolTip(reinject,"仅在由极光炫影启动的 Codex 运行时可直接重新注入");
            Controls.AddRange(new Control[]{start,reinject,restore});
            CaptionButton("\uE921","最小化到托盘",590).Click += (s,e) => Hide();
            CaptionButton("\uE8BB","退出极光炫影",622).Click += (s,e) => Close();
            start.Click += async (s,e) => {
                if (channel != null && pump != null && !pump.IsCompleted) { Hide(); return; }
                plan.Enable();
                await Check();
            };
            reinject.Click += async (s,e) => await Reinject();
            restore.Click += async (s,e) => await Pause();
            var menu = new ContextMenuStrip();
            menu.Items.Add("显示启动器", null, (s, e) => Reveal());
            trayReinject = new ToolStripMenuItem("重新注入", null, async (s,e) => await Reinject()) { Enabled = false };
            menu.Items.Add(trayReinject);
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
            if (!preview) Shown += async (s, e) => {
                if (handoff != null) {
                    handoffWait = ThreadPool.RegisterWaitForSingleObject(handoff, (state, timedOut) => {
                        if (!closing && IsHandleCreated) {
                            try { BeginInvoke(new Action(ExitForHandoff)); } catch { }
                        }
                    }, null, -1, true);
                    if (handoff.WaitOne(0)) { ExitForHandoff(); return; }
                }
                lifecycle.Start();
                await Check();
            };
            Resize += (s,e) => { if (WindowState == FormWindowState.Minimized) Hide(); };
            FormClosing += ClosingLauncher;
            FormClosed += (s,e) => {
                if (handoffWait != null) { handoffWait.Unregister(null); handoffWait = null; }
                lifecycle.Dispose();
                Release();
                if (window != null) window.Dispose();
                tray.Visible = false;
                tray.Dispose();
                menu.Dispose();
            };
        }

        protected override void Dispose(bool disposing) {
            if(disposing) {
                tips.Dispose();
                if(poster!=null)poster.Dispose();
                if(artwork!=null)artwork.Dispose();
            }
            base.Dispose(disposing);
        }

        protected override void WndProc(ref Message m) {
            base.WndProc(ref m);
            if(m.Msg==0x84 && m.Result==(IntPtr)1) { // Drag by the header or the portrait.
                var point=PointToClient(new Point(unchecked((int)m.LParam.ToInt64())));
                if(point.Y<122*ClientSize.Width/DesignWidth || point.X>ClientSize.Width/2) m.Result=(IntPtr)2;
            }
        }

        protected override void OnSizeChanged(EventArgs e) {
            base.OnSizeChanged(e);
            if(ClientSize.Width>0 && ClientSize.Height>0 && WindowState!=FormWindowState.Minimized)
                using(var outline=Rounded(ClientRectangle,ClientSize.Width*17f/DesignWidth)) Region=new Region(outline);
        }

        // Cache the cover at the window's actual DPI. Transparent WinForms
        // children repaint their parent background on every state change.
        Bitmap RenderPoster() {
            var result=new Bitmap(ClientSize.Width,ClientSize.Height);
            using(var g=Graphics.FromImage(result)) {
                g.InterpolationMode=InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode=PixelOffsetMode.HighQuality;
                g.DrawImage(artwork,ClientRectangle);
                g.ScaleTransform(ClientSize.Width/(float)DesignWidth,ClientSize.Height/(float)DesignHeight);
                g.SmoothingMode=SmoothingMode.AntiAlias;
                g.TextRenderingHint=System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
                using(var shade=new LinearGradientBrush(new Rectangle(0,0,386,DesignHeight),
                    Color.FromArgb(218,Paper),Color.FromArgb(0,Paper),0f)) {
                    shade.Blend=new Blend{Positions=new[]{0f,.68f,1f},Factors=new[]{0f,.11f,1f}};
                    g.FillRectangle(shade,0,0,385,DesignHeight);
                }
                using(var title=new Font("Microsoft YaHei UI",48,FontStyle.Bold,GraphicsUnit.Pixel))
                using(var sub=new Font("Segoe UI",12,FontStyle.Bold,GraphicsUnit.Pixel))
                using(var ink=new SolidBrush(Ink))
                using(var rose=new SolidBrush(Rose))
                using(var muted=new SolidBrush(Muted))
                using(var pill=new SolidBrush(Color.FromArgb(145,26,10,22)))
                using(var pillEdge=new Pen(Color.FromArgb(72,Rose))) {
                    g.DrawString("C O D E X   A U R O R A",sub,rose,37,69);
                    using(var verPill=Rounded(new RectangleF(186,65,58,21),10)) {
                        g.FillPath(pill,verPill);
                        g.DrawPath(pillEdge,verPill);
                    }
                    g.DrawString("v"+Assembly.GetExecutingAssembly().GetName().Version.ToString(3),sub,muted,195,68);
                    var saved=g.Save();
                    g.TranslateTransform(30,88);
                    using(var slant=new Matrix(1,0,-.15f,1,7,0)) g.MultiplyTransform(slant);
                    g.DrawString("极光",title,ink,0,0);
                    g.DrawString("炫影",title,rose,98,0);
                    g.Restore(saved);
                    using(var statusPill=Rounded(new RectangleF(32,162,302,38),12)) {
                        g.FillPath(pill,statusPill);
                        g.DrawPath(pillEdge,statusPill);
                    }
                }
                using(var shade=new SolidBrush(Color.FromArgb(160,Paper)))
                using(var shape=Rounded(new RectangleF(586,12,72,32),9)) g.FillPath(shade,shape);
                using(var outline=Rounded(new RectangleF(.6f,.6f,DesignWidth-1.2f,DesignHeight-1.2f),17))
                using(var edge=new Pen(Color.FromArgb(108,Rose))) g.DrawPath(edge,outline);
            }
            return result;
        }

        Bitmap Poster {
            get {
                if(poster==null || poster.Size!=ClientSize) {
                    if(poster!=null)poster.Dispose();
                    poster=RenderPoster();
                }
                return poster;
            }
        }

        protected override void OnPaint(PaintEventArgs e) {
            base.OnPaint(e);
            if (artwork==null || ClientSize.Width==0 || ClientSize.Height==0) return;
            var g=e.Graphics;
            g.DrawImageUnscaled(Poster,0,0);
            g.ScaleTransform(ClientSize.Width/(float)DesignWidth,ClientSize.Height/(float)DesignHeight);
            g.SmoothingMode=SmoothingMode.AntiAlias;
            using(var dot=new SolidBrush(indicator))
            using(var halo=new SolidBrush(Color.FromArgb(48,indicator))) {
                g.FillEllipse(halo,41,173,18,18);
                g.FillEllipse(dot,46,178,8,8);
            }
        }

        void ExitForHandoff() {
            if (closing) return;
            handoffExit = true;
            Diagnostics.Write("launcher-handoff");
            Close();
        }

        void Reveal() { Show(); WindowState = FormWindowState.Normal; Activate(); }

        void Waiting() {
            Display("检测到已有 Codex",
                "当前 Codex 未开启调试接口。点「重启注入」可关闭并重启 Codex 自动注入，或手动退出 Codex 后自动连接。",
                "等待退出", "取消等待", false, true, "重启注入");
        }

        void SetAction(Button button,string action) {
            string caption;
            switch(action) {
                case "收起到托盘": caption="收起";break;
                case "停用增强": caption="停用";break;
                case "启用增强": caption="启用";break;
                case "启动并连接": caption="启动";break;
                case "等待退出": caption="等待";break;
                case "取消等待": caption="取消";break;
                case "退出后自动连接": case "连接中": caption="连接";break;
                case "重新启动": case "立即重试": case "重试恢复": caption="重试";break;
                default: throw new ArgumentException("Unknown action");
            }
            if(button.AccessibleName==action)return;
            button.Text=caption;
            button.AccessibleName=action;
            tips.SetToolTip(button,action);
        }

        void Display(string title, string detail, string action, string stop, bool enabled = true, bool canReinject = false, string reinjectLabel = "重新注入") {
            if (closing) return;
            Color state=title.StartsWith("已停用") ? Muted : Rose;
            if(indicator!=state) { indicator=state; Invalidate(); }
            monitor.Text = title;
            if(monitor.AccessibleDescription!=detail) {
                monitor.AccessibleDescription=detail;
                tips.SetToolTip(monitor,detail+"\n其他本机程序可通过调试接口控制 Codex。\n从托盘完全退出 Codex 后，接口随之关闭。");
            }
            SetAction(start,action);
            start.Enabled = enabled;
            if (reinject.Text != reinjectLabel) {
                reinject.Text = reinjectLabel;
                reinject.AccessibleName = reinjectLabel;
            }
            reinject.Enabled = canReinject;
            if (trayReinject != null) {
                trayReinject.Text = reinjectLabel;
                trayReinject.Enabled = canReinject;
            }
            tips.SetToolTip(reinject, canReinject && reinjectLabel == "重启注入"
                ? "当前 Codex 未开启调试接口；点击可关闭并重启 Codex 以完成注入"
                : canReinject
                    ? "不关闭 Codex，立即清理并重新注入极光炫影"
                    : "Codex 未运行，启动后可直接重新注入");
            SetAction(restore,stop ?? "停用增强");
            restore.Enabled = stop != null;
            tray.Text = "Codex Aurora · " + title;
        }

        void Release() {
            if (pumpCancel != null) { pumpCancel.Cancel(); pumpCancel.Dispose(); pumpCancel = null; }
            if (channel != null) { channel.Dispose(); channel = null; }
            pump = null;
        }

        async Task Reinject() {
            if (busy || closing) return;
            if (window == null || window.Closed) {
                if (window != null) {
                    window.Dispose();
                    window = null;
                    forceNextConnect = false;
                }
                var attached = await Task.Run((Func<CodexWindow>)CodexWindow.TryAttachExisting);
                if (attached != null) {
                    Diagnostics.Write("store-attach");
                    window = attached;
                } else if (CodexWindow.AlreadyRunning()) {
                    if (MessageBox.Show("当前运行的 Codex 未开启调试接口，无法直接热注入。\n\n是否关闭当前 Codex 并由极光炫影重新启动以完成注入？\n（请先确认 Codex 中没有正在进行的操作）",
                            Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) {
                        return;
                    }
                    busy = true;
                    plan.Enable();
                    Release();
                    Diagnostics.Write("reinject-restart");
                    Display("正在重启 Codex", "正在退出当前 Codex 并重新启动注入…", "连接中", null, false, false);
                    bool terminated = false;
                    try {
                        using (connecting = new CancellationTokenSource(TimeSpan.FromSeconds(10))) {
                            var token = connecting.Token;
                            terminated = await Task.Run(() => CodexWindow.TerminateExternal(token), token);
                        }
                    } catch { terminated = false; }
                    finally {
                        connecting = null;
                        busy = false;
                    }
                    if (!terminated && !closing) {
                        Diagnostics.Write("reinject-restart-failed");
                        Display("重启未完成", "未能完全退出原 Codex，请手动从托盘退出后重试。", "重试恢复", "停用增强", true, true, "重启注入");
                        Reveal();
                        return;
                    }
                    if (!closing) await Check();
                    return;
                } else {
                    plan.Enable();
                    await Check();
                    return;
                }
            }
            busy = true;
            plan.Enable();
            Release();
            Diagnostics.Write("reinject");
            Display("正在重新注入", "正在清理旧界面并重新注入极光炫影…", "连接中", null, false, false);
            cleaned = false;
            try {
                using (connecting = new CancellationTokenSource(TimeSpan.FromSeconds(10)))
                    channel = await window.Connect(false, connecting.Token, true);
                forceNextConnect = false;
                var current = channel;
                pumpCancel = new CancellationTokenSource();
                var pumpToken = pumpCancel.Token;
                pump = Task.Run(() => MonitorWindow(current, pumpToken));
                Diagnostics.Write("reinjected");
                Connected();
            } catch (Exception ex) {
                Diagnostics.Write("reinject-failed " + ex.GetType().Name);
                Release();
                Display("重新注入失败", "请确认 Codex 主窗口已打开且仅有一个主窗口，可再次点击重试。", "立即重试", "停用增强", true, window != null && !window.Closed);
                Reveal();
            } finally {
                connecting = null;
                busy = false;
            }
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
                    forceNextConnect = false;
                    cleaned = true;
                    plan.Exited();
                }
                bool external = window == null && CodexWindow.AlreadyRunning();
                var state = plan.Decide(window != null, external, pump != null && !pump.IsCompleted);
                switch (state) {
                    case LaunchPlan.State.Paused:
                        if (!cleaned) return;
                        Display("已停用 · Codex " + (external || window != null ? "运行中" : "未运行"),
                            "已停止自动连接。再次启用后恢复右下角入口。","启用增强",null,true,
                            window != null ? !window.Closed : external,
                            window != null && !window.Closed ? "重新注入" : "重启注入");
                        return;
                    case LaunchPlan.State.Wait:
                        var attached = await Task.Run((Func<CodexWindow>)CodexWindow.TryAttachExisting);
                        if (attached != null) {
                            Diagnostics.Write("store-attach");
                            window = attached;
                            forceNextConnect = true;
                            break;
                        }
                        Waiting();
                        return;
                    case LaunchPlan.State.Idle:
                        Display(external ? "检测到已有 Codex" : "Codex 已退出",
                            external ? "点击后会等待当前 Codex 正常退出，再自动启动；或直接点「重启注入」。" : "已停止连接。需要时可再次启动 Codex。",
                            external ? "退出后自动连接" : "启动并连接",null,true,external,external ? "重启注入" : "重新注入");
                        return;
                    case LaunchPlan.State.Connected:
                        Connected();
                        return;
                    case LaunchPlan.State.Start:
                        Diagnostics.Write("store-start");
                        Display("正在启动 Codex","等待主窗口就绪…","连接中",null,false);
                        window = new CodexWindow();
                        forceNextConnect = false;
                        break;
                }
                Release();
                Diagnostics.Write("connect");
                Display("正在连接 Codex","窗口就绪后会自动显示右下角入口。","连接中",null,false);
                cleaned = false;
                using (connecting = new CancellationTokenSource(TimeSpan.FromSeconds(10)))
                    channel = await window.Connect(false, connecting.Token, forceNextConnect);
                forceNextConnect = false;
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
                    Display("等待主窗口","正在自动重试。请确认 Codex 只打开了一个主窗口。","立即重试","停用增强",true,window != null && !window.Closed);
                }
            } finally {
                connecting = null;
                busy = false;
            }
        }

        void Connected() {
            Display("已连接 Codex", (channel.Status ?? "正在读取启动配置…") +
                (Diagnostics.Unavailable ? "\n日志目录不可写。" : "\n点右下角「极光炫影」打开媒体库。"),"收起到托盘","停用增强",true,true);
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
                Display("恢复未确认","请完全退出 Codex，或点击重试。","启用增强","重试恢复",true,window != null && !window.Closed);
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
            start.Enabled = reinject.Enabled = restore.Enabled = false;
            if (connecting != null) connecting.Cancel();
            while (busy) await Task.Delay(50);
            if (handoffExit) {
                Release();
                FormClosing -= ClosingLauncher;
                BeginInvoke(new Action(Close));
                return;
            }
            if (!await Pause() && MessageBox.Show("无法确认外观已恢复。完全退出 Codex 可清除本次改动。仍要退出吗？",
                    Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning) != DialogResult.Yes) {
                closing = false;
                Display("恢复未确认","请完全退出 Codex，或点击重试。","启用增强","重试恢复",true,window != null && !window.Closed);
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
            if (!DataStore.SelfTest()) return false;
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
