using System;
using System.IO;
using System.Drawing;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace CodexAurora {
    sealed class TestOwner : Form {
        protected override bool ShowWithoutActivation { get { return true; } }
        internal TestOwner() {
            StartPosition = FormStartPosition.Manual;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            Bounds = new Rectangle(SystemInformation.VirtualScreen.Left - 5000,0,1280,720);
        }
    }

    // In-memory HTTPS fixture. No external navigation, Store process, desktop
    // input or visible native window is involved in this test.
    sealed class FixtureGuest : WebGuest {
        internal int navigations;
        internal bool advancing, restored;
        internal bool clicked, popup, redirected, soundOn, early;
        bool dock, full, hidden, simulatedBlur;
        CoreWebView2 fixture;
        Form overlay;
        internal FixtureGuest(Form owner) : base(() => owner.Handle, Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"qa-web")) {
            Application.Idle += (s,e) => {
                if(overlay == null) overlay = Application.OpenForms.Cast<Form>().FirstOrDefault(f => f != owner);
                if(overlay == null || overlay.IsDisposed) return;
                if(!overlay.Visible) { if(full) hidden=true; return; }
                if(overlay.Bounds == new Rectangle(owner.Left,owner.Top+72,1280,648)) full=true;
                else if(owner.Bounds.Contains(overlay.Bounds) && overlay.Width>200 && overlay.Height>100) {
                    dock=true;
                    if(navigations==0)early=true;
                    if(hidden && !checkingReturn && fixture!=null) CheckReturn();
                    if(full && !hidden && !simulatedBlur && fixture!=null) {
                        simulatedBlur=true;
                        // This test page pauses itself when focus moves to the host's Apply button.
                        fixture.ExecuteScriptAsync("window.dispatchEvent(new Event('blur'))");
                    }
                }
            };
        }

        bool checkingReturn;
        async void CheckReturn() {
            checkingReturn=true;
            restored=await fixture.ExecuteScriptAsync("v.parentElement===document.querySelector('main') && v.controls && v.getBoundingClientRect().width<innerWidth*.6 && !v.matches(':popover-open')")=="true";
        }

        protected override void Navigate(CoreWebView2 page, string url) {
            const string origin = "https://aurora-fixture.invalid/";
            if (url != origin) throw new InvalidDataException();
            const string html = @"<!doctype html><style>*{margin:0}body{background:#00ff00;height:170vh}
                main{margin:65px 0 0 12%;width:55vw;height:46vh;overflow:hidden;transform:translateZ(0)}
                video{width:100%;height:100%;object-fit:contain;max-width:640px}
                aside{position:fixed;inset:0 0 0 75%;background:#00ff00;z-index:2147483647}</style>
                <main><video autoplay loop muted playsinline controls></video></main><aside></aside><img src='/slow'>
                <button onclick='window.beforeAd=ticks;this.remove();window.open(&quot;https://popup.invalid/&quot;);location.assign(&quot;https://redirect.invalid/&quot;)'>test</button>
                <script>const v=document.querySelector('video');let ticks=0,blurPaused=false;
                window.addEventListener('blur',()=>{if(!v.paused){v.pause();blurPaused=true}});
                v.requestVideoFrameCallback(function more(){ticks++;v.requestVideoFrameCallback(more)});
                fetch('/clip').then(r=>r.blob()).then(b=>{v.src=URL.createObjectURL(b);v.play()})</script>";
            var clip = File.ReadAllBytes(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"fixture.webm"));
            page.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
            fixture=page;
            soundOn = !page.IsMuted;
            page.NewWindowRequested += (s,e) => { popup=e.Handled && e.IsUserInitiated; };
            page.NavigationStarting += (s,e) => {
                if(e.Uri=="https://redirect.invalid/") redirected=e.Cancel;
            };
            page.WebResourceRequested += async (s,e) => {
                if(e.Request.Uri==origin+"slow") {
                    using(var deferral=e.GetDeferral()) {
                        await Task.Delay(1800);
                        e.Response=page.Environment.CreateWebResourceResponse(new MemoryStream(),404,"Absent","Content-Type: image/png");
                    }
                    return;
                }
                bool document = e.Request.Uri == origin;
                var data = document ? Encoding.UTF8.GetBytes(html) : e.Request.Uri == origin+"clip" ? clip : new byte[0];
                e.Response = page.Environment.CreateWebResourceResponse(new MemoryStream(data),200,"OK",
                    "Content-Type: "+(document?"text/html":"video/webm")+"\r\nX-Frame-Options: DENY\r\nContent-Security-Policy: frame-ancestors 'none'");
            };
            page.NavigationCompleted += (s,e) => { if(e.IsSuccess)navigations++; };
            page.DOMContentLoaded += async (s,e) => {
                if(page.Source!=origin)return;
                await Task.Delay(300);
                await page.CallDevToolsProtocolMethodAsync("Runtime.evaluate",
                    "{\"expression\":\"document.querySelector('button').click()\",\"userGesture\":true}");
                await Task.Delay(400);
                clicked = page.Source==origin && await page.ExecuteScriptAsync("top===self&&ticks>window.beforeAd&&!v.paused&&!document.querySelector('button')")=="true";
                if(!clicked)return;
                await page.ExecuteScriptAsync("v.pause()");
                await Task.Delay(300);
                var paused=await page.ExecuteScriptAsync("window.beforePlay=ticks;v.paused");
                await page.ExecuteScriptAsync("v.play()");
                await Task.Delay(2200);
                if (overlay != null && !overlay.IsDisposed) advancing = paused=="true" &&
                    await page.ExecuteScriptAsync("ticks>window.beforePlay+15&&!v.paused") == "true";
                advancing = advancing && simulatedBlur &&
                    await page.ExecuteScriptAsync("blurPaused && !v.paused && document.visibilityState==='visible'")=="true";
            };
            base.Navigate(page,url);
        }

        internal static int Run() {
            using (var form = new TestOwner()) {
                form.Show();
                form.BeginInvoke(new Action(async delegate {
                    var guest = new FixtureGuest(form);
                    try {
                        var invalid = new GuestRequest { op="open", mode="dock", width=800, height=600, url="file:///invalid" };
                        var denied = await guest.Request(invalid);
                        if (denied == null || !denied.ToString().Contains("navigation")) throw new InvalidDataException();
                        using (var test = new TestChannel(null,guest)) {
                            await Task.Run(() => test.Pump(CancellationToken.None));
                        }
                        if (!guest.dock || !guest.full || !guest.hidden || !guest.overlay.IsDisposed) {
                            Console.Error.WriteLine("dock={0}, full={1}, hidden={2}, disposed={3}",guest.dock,guest.full,guest.hidden,
                                guest.overlay!=null && guest.overlay.IsDisposed);
                            throw new InvalidOperationException();
                        }
                        Console.Error.WriteLine("early={0} soundOn={1} popup={2} redirect={3} same={4} resumed={5}",
                            guest.early,guest.soundOn,guest.popup,guest.redirected,guest.clicked,guest.advancing);
                        if (!guest.restored || guest.navigations!=1 || !guest.clicked || !guest.advancing || !guest.early ||
                            !guest.soundOn || !guest.popup || !guest.redirected) throw new InvalidDataException();
                    } catch (Exception ex) {
                        Console.Error.WriteLine(ex.GetType().Name);
                        Environment.ExitCode = 1;
                    } finally { Application.ExitThread(); }
                }));
                Application.Run();
            }
            return Environment.ExitCode;
        }
    }

    static class WebProbe {
        [STAThread] static int Main() {
            if (!Console.IsOutputRedirected || !Console.IsInputRedirected) return 2;
            Console.OutputEncoding = Console.InputEncoding = new UTF8Encoding(false);
            WebRuntime.Register();
            Application.EnableVisualStyles();
            return FixtureGuest.Run();
        }
    }
}
