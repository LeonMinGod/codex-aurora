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
        internal bool advancing;
        internal bool clicked;
        bool dock, full, hidden;
        Form overlay;
        internal FixtureGuest(Form owner) : base(() => owner.Handle, Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"qa-web")) {
            Application.Idle += (s,e) => {
                if(overlay == null) overlay = Application.OpenForms.Cast<Form>().FirstOrDefault(f => f != owner);
                if(overlay == null || overlay.IsDisposed) return;
                if(!overlay.Visible) { if(full) hidden=true; return; }
                if(overlay.Bounds == new Rectangle(owner.Left,owner.Top+72,1280,648)) full=true;
                else if(owner.Bounds.Contains(overlay.Bounds) && overlay.Width>200 && overlay.Height>100) dock=true;
            };
        }

        protected override void Navigate(CoreWebView2 page, string url) {
            const string origin = "https://aurora-fixture.invalid/";
            if (url != origin) throw new InvalidDataException();
            const string html = @"<!doctype html><style>*{margin:0}video{width:100vw;height:100vh;object-fit:cover}</style>
                <video autoplay loop muted playsinline></video><button onclick='this.remove()'>test</button>
                <script>const v=document.querySelector('video');let ticks=0;
                v.requestVideoFrameCallback(function more(){ticks++;v.requestVideoFrameCallback(more)});
                fetch('/clip').then(r=>r.blob()).then(b=>{v.src=URL.createObjectURL(b);v.play()})</script>";
            var clip = File.ReadAllBytes(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"fixture.webm"));
            page.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
            page.WebResourceRequested += (s,e) => {
                bool document = e.Request.Uri == origin;
                var data = document ? Encoding.UTF8.GetBytes(html) : e.Request.Uri == origin+"clip" ? clip : new byte[0];
                e.Response = page.Environment.CreateWebResourceResponse(new MemoryStream(data),200,"OK",
                    "Content-Type: "+(document?"text/html":"video/webm")+"\r\nX-Frame-Options: DENY\r\nContent-Security-Policy: frame-ancestors 'none'");
            };
            page.NavigationCompleted += async (s,e) => {
                navigations++;
                clicked = await page.ExecuteScriptAsync("document.querySelector('button').click();top===self&&!document.querySelector('button')") == "true";
                await Task.Delay(2800);
                if (overlay != null && !overlay.IsDisposed) advancing = await page.ExecuteScriptAsync("ticks>15&&!v.paused") == "true";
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
                        if (guest.navigations!=1 || !guest.clicked || !guest.advancing) throw new InvalidDataException();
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
