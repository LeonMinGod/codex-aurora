using System;
using System.IO;
using System.Linq;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;

namespace CodexAurora {
    // The test runner forwards only the fixed production media operations to an isolated browser.
    sealed class TestChannel : MediaBridge {
        internal TestChannel(string index, IWebGuest guest = null) : base(null, new MediaSource(index), null, guest) {}
        protected override Task<string> Exchange(string request, CancellationToken token) {
            Console.WriteLine(request);
            var response = Console.ReadLine();
            if (response == null) throw new EndOfStreamException();
            return Task.FromResult(response);
        }
    }

    static class CatalogProbe {
        static int Main(string[] args) {
            if ((args.Length==1 || args.Length==2) && args[0]=="--pipe" && Console.IsOutputRedirected && Console.IsInputRedirected) {
                Console.OutputEncoding = Console.InputEncoding = new System.Text.UTF8Encoding(false);
                var index = args.Length==2 ? args[1] : null;
                using (var channel = new TestChannel(index)) {
                    try {
                        channel.Install(false, File.ReadAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"Aurora.js")), CancellationToken.None).GetAwaiter().GetResult();
                        channel.Pump(CancellationToken.None).GetAwaiter().GetResult();
                    } catch (Exception ex) { Console.Error.WriteLine(ex.GetType().Name); return 1; }
                }
                return 0;
            }
            var sw = Stopwatch.StartNew();
            var library = MediaCatalog.Discover();
            Console.WriteLine("wallpapers={0} steam={1} posters={2} current={3} missing={4} unsupported={5} ms={6}",
                library.Items.Count, library.Items.Count(i=>i.Source=="Steam"),
                library.Items.Count(i=>i.Poster!=null), library.Items.Any(i=>i.Id==library.Current),
                library.Missing, library.Skipped, sw.ElapsedMilliseconds);
            Console.WriteLine("playlist sizes " + String.Join(",",library.Groups.Select(g=>g.ids.Length)));
            return library.Items.GroupBy(i=>i.Id).Any(g=>g.Count()!=1) ? 1 : 0;
        }
    }
}
