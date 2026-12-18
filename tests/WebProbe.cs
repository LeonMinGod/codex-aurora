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

    // Exercise result clicks, www redirects and history without reaching a
    // network. All resources, including the search document, are in memory.
    sealed class SearchGuest : WebGuest {
        const string Search = "https://www.google.com/search?q=fixture";
        const string Site = "https://result.invalid/";
        const string Canonical = "https://www.result.invalid/";
        CoreWebView2 page;
        TaskCompletionSource<string> loaded;
        internal SearchGuest(Form form) : base(()=>form.Handle,Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"qa-web")) {}

        protected override void Navigate(CoreWebView2 view, string url) {
            page=view;
            page.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
            page.WebResourceRequested += (s,e)=>{
                var target=e.Request.Uri;
                bool redirect=target==Site;
                var html=target==Search ? "<a href='"+Site+"'>result</a>" : "<p>test</p>";
                e.Response=page.Environment.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes(html)),
                    redirect?301:200,redirect?"Moved Permanently":"OK",redirect?"Location: "+Canonical:"Content-Type: text/html");
            };
            page.NavigationCompleted += (s,e)=>loaded.TrySetResult(e.IsSuccess?page.Source:"");
            base.Navigate(view,url);
        }

        async Task Expect(string expected) {
            if(await Task.WhenAny(loaded.Task,Task.Delay(4000))!=loaded.Task || loaded.Task.Result!=expected)
                throw new InvalidDataException();
            loaded=new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        }

        internal async Task Check() {
            loaded=new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
            await Request(new GuestRequest {op="open",mode="dock",width=800,height=600,url=Search});
            await Expect(Search);
            await page.CallDevToolsProtocolMethodAsync("Runtime.evaluate",
                "{\"expression\":\"document.querySelector('a').click()\",\"userGesture\":true}");
            await Expect(Canonical);
            page.GoBack();
            await Expect(Search);
            Console.Error.WriteLine("search result, www and back OK");
        }
    }

    // A server can return an interactive document even for a non-2xx response.
    sealed class DocumentGuest : WebGuest {
        CoreWebView2 page;
        TaskCompletionSource<int> completed;
        int views;
        internal DocumentGuest(Form owner) : base(()=>owner.Handle,Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"qa-web")) {}

        sealed class Status {
            public bool prepared { get; set; }
            public bool ready { get; set; }
        }
        async Task<Status> State(string op) {
            var reply=await Request(new GuestRequest {op=op,mode="dock",width=800,height=600,right=800,bottom=600});
            var json=new System.Web.Script.Serialization.JavaScriptSerializer();
            return json.Deserialize<Status>(json.Serialize(reply));
        }

        protected override void Navigate(CoreWebView2 view, string url) {
            if (page!=view) {
                views++;
                page=view;
                view.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
                view.WebResourceRequested += (s,e)=>{
                    var path=new Uri(e.Request.Uri).AbsolutePath;
                    int code=path=="/check" ? 403 : path=="/busy" ? 503 : 200;
                    var html="<!doctype html><button onclick='location.href=&quot;/ok&quot;'>Continue</button>"+
                        "<a target='_blank' href='https://www.other.invalid/next'>Open link</a>";
                    e.Response=view.Environment.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes(html)),
                        code,code==403?"Forbidden":code==503?"Service Unavailable":"OK","Content-Type: text/html");
                };
                view.NavigationCompleted += (s,e)=>completed.TrySetResult(e.HttpStatusCode);
            }
            base.Navigate(view,url);
        }

        async Task Document(string url,int expected) {
            completed=new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
            var watch=System.Diagnostics.Stopwatch.StartNew();
            if(url!=null) await Request(new GuestRequest {op="open",mode="dock",width=800,height=600,url=url});
            else await page.ExecuteScriptAsync("document.querySelector('button').click()");
            if(await Task.WhenAny(completed.Task,Task.Delay(4000))!=completed.Task || completed.Task.Result!=expected)
                throw new InvalidDataException("Missing HTTP document");
            var state=await State("poll");
            Console.Error.WriteLine("HTTP {0} document={1}ms",expected,watch.ElapsedMilliseconds);
            if(!state.ready || await page.ExecuteScriptAsync("!!document.querySelector('button')")!="true")
                throw new InvalidDataException("Document closed");
        }

        async Task ExpectLocation(string url) {
            var timeout=Task.Delay(4000);
            while(!timeout.IsCompleted) {
                var state=await State("poll");
                if(page.Source==url && completed.Task.IsCompleted && completed.Task.Result==200 && state.ready)return;
                await Task.Delay(20);
            }
            throw new InvalidDataException("Location not displayed");
        }

        internal async Task Check() {
            var watch=System.Diagnostics.Stopwatch.StartNew();
            var result=await State("prepare");
            if(!result.prepared || views!=0)throw new InvalidDataException("Unexpected navigation");
            Console.Error.WriteLine("blank view={0}ms",watch.ElapsedMilliseconds);
            await Document("https://example.invalid/check",403);
            await Document(null,200);
            await Document("https://other.invalid/busy",503);
            await Document(null,200);
            const string anchor="https://other.invalid/ok#top";
            await Request(new GuestRequest {op="open",mode="dock",width=800,height=600,url=anchor});
            await ExpectLocation(anchor);
            completed=new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
            await page.CallDevToolsProtocolMethodAsync("Runtime.evaluate",
                "{\"expression\":\"document.querySelector('a').click()\",\"userGesture\":true}");
            // target=_blank becomes a background tab; the original page stays in front.
            var deadline=Task.Delay(4000);
            while(TabCount!=2 && !deadline.IsCompleted) { await State("poll"); await Task.Delay(20); }
            if(TabCount!=2 || page.Source!=anchor) throw new InvalidDataException("Tab not opened");
            await Request(new GuestRequest {op="close-tab",mode="dock",width=800,height=600,value=2});
            if(TabCount!=1) throw new InvalidDataException("Tab not closed");
            if(views!=1)throw new InvalidDataException("Controller recreated");
            Console.Error.WriteLine("HTTP documents, same-view navigation, fragment, background tab and close OK");
        }
    }

    // In-memory HTTPS fixture. No external navigation, Store process, desktop
    // input or visible native window is involved in this test.
    sealed class FixtureGuest : WebGuest {
        internal int navigations;
        internal bool advancing, restored;
        internal bool clicked, popup, redirected, soundOn, early;
        readonly System.Diagnostics.Stopwatch timing = new System.Diagnostics.Stopwatch();
        long firstDock=-1, parsed=-1;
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
                    if(!dock)firstDock=timing.ElapsedMilliseconds;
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
                <main><video autoplay loop muted playsinline controls></video></main><aside></aside><img src='/slow'><script defer src='/late'></script>
                <button onclick='window.beforeAd=ticks;this.remove();window.open(&quot;https://popup.invalid/&quot;)'>test</button>
                <script>const v=document.querySelector('video');let ticks=0,blurPaused=false;
                window.addEventListener('blur',()=>{if(!v.paused){v.pause();blurPaused=true}});
                v.requestVideoFrameCallback(function more(){ticks++;v.requestVideoFrameCallback(more)});
                fetch('/clip').then(r=>r.blob()).then(b=>{v.src=URL.createObjectURL(b);v.play()})</script>";
            var clip = File.ReadAllBytes(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"fixture.webm"));
            page.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
            fixture=page;
            soundOn = !page.IsMuted;
            page.NewWindowRequested += (s,e) => { popup=e.Handled && e.IsUserInitiated; };
            page.WebResourceRequested += async (s,e) => {
                if(e.Request.Uri==origin+"late") {
                    using(var deferral=e.GetDeferral()) {
                        await Task.Delay(1200);
                        e.Response=page.Environment.CreateWebResourceResponse(new MemoryStream(),200,"OK","Content-Type: application/javascript");
                    }
                    return;
                }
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
                parsed=timing.ElapsedMilliseconds;
                await Task.Delay(300);
                await page.CallDevToolsProtocolMethodAsync("Runtime.evaluate",
                    "{\"expression\":\"document.querySelector('button').click()\",\"userGesture\":true}");
                await Task.Delay(400);
                redirected = TabCount == 2; // the popup became a background tab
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
            timing.Start();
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
                        Console.Error.WriteLine("dock={0}ms parsed={1}ms",guest.firstDock,guest.parsed);
                        if(guest.firstDock<0 || guest.firstDock>=guest.parsed)throw new InvalidDataException();
                        if (!guest.restored || guest.navigations!=1 || !guest.clicked || !guest.advancing || !guest.early ||
                            !guest.soundOn || !guest.popup || !guest.redirected) throw new InvalidDataException();
                        using(var search=new SearchGuest(form)) await search.Check();
                        using(var documents=new DocumentGuest(form)) await documents.Check();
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
