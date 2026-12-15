using System;
using System.IO;
using System.Linq;
using System.Reflection;
using Microsoft.Web.WebView2.Core;

namespace CodexAurora {
    // Resolve the managed SDK before the CLR first loads WebGuest. The native
    // loader needs a physical directory, but only when a page is opened.
    internal static class WebRuntime {
        static readonly Assembly App = Assembly.GetExecutingAssembly();
        static readonly Lazy<Assembly> Core = new Lazy<Assembly>(() => Assembly.Load(Bytes("WebView2.Core")));
        static bool configured;

        internal static void Register() {
            AppDomain.CurrentDomain.AssemblyResolve += (s,e) =>
                new AssemblyName(e.Name).Name == "Microsoft.Web.WebView2.Core" ? Core.Value : null;
        }
        static byte[] Bytes(string name) {
            using (var input = App.GetManifestResourceStream(name))
            using (var output = new MemoryStream()) {
                input.CopyTo(output);
                return output.ToArray();
            }
        }
        internal static void Configure(string root) {
            if (configured) return;
            var folder = Path.Combine(root, "runtime", App.GetName().Version.ToString());
            Directory.CreateDirectory(folder);
            var file = Path.Combine(folder, "WebView2Loader.dll");
            var bytes = Bytes("WebView2.Loader");
            if (!File.Exists(file)) File.WriteAllBytes(file, bytes);
            if (!File.ReadAllBytes(file).SequenceEqual(bytes)) throw new InvalidDataException();
            CoreWebView2Environment.SetLoaderDllFolderPath(folder);
            configured = true;
        }
    }
}
