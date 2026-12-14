using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using Microsoft.Win32;
using System.Collections;

namespace CodexAurora {
    internal sealed class MediaItem {
        internal string Id, Name, FilePath, Poster, Kind, Source;
        internal long Bytes;
    }

    internal sealed class MediaGroup {
        public string name { get; set; }
        public string[] ids { get; set; }
    }

    // Only read public wallpaper metadata. Do not migrate the settings or browsing history.
    internal sealed class MediaCatalog {
        sealed class Library {
            public string activeId { get; set; }
            public Item[] items { get; set; }
            public Playlist[] playlists { get; set; }
        }
        sealed class Item {
            public string id { get; set; }
            public string label { get; set; }
            public string sourcePath { get; set; }
            public string posterPath { get; set; }
            public string sha256 { get; set; }
            public string kind { get; set; }
            public string ext { get; set; }
        }
        sealed class Playlist {
            public string name { get; set; }
            public string[] itemIds { get; set; }
        }
        sealed class Project {
            public string title { get; set; }
            public string type { get; set; }
            public string file { get; set; }
            public string preview { get; set; }
        }

        internal readonly List<MediaItem> Items = new List<MediaItem>();
        internal readonly List<MediaGroup> Groups = new List<MediaGroup>();
        internal int Skipped, Missing;
        internal string Current;
        readonly Dictionary<string, MediaItem> byFile = new Dictionary<string, MediaItem>(StringComparer.OrdinalIgnoreCase);

        static string Text(string s, string fallback) {
            if (String.IsNullOrWhiteSpace(s)) return fallback;
            string value = Regex.Replace(s.Trim(), @"[\x00-\x1f]+", " ");
            return value.Substring(0, Math.Min(120, value.Length));
        }

        internal static bool Local(string path) {
            if (String.IsNullOrWhiteSpace(path) || !Regex.IsMatch(path, @"^[A-Za-z]:[\\/]") ||
                path.IndexOf(':', 2) >= 0 || path.IndexOf('\0') >= 0) return false;
            try {
                string full = Path.GetFullPath(path);
                if (new DriveInfo(full.Substring(0, 3)).DriveType == DriveType.Network) return false;
                for (string current = full; current != null; current = Path.GetDirectoryName(current)) {
                    if ((File.GetAttributes(current) & FileAttributes.ReparsePoint) != 0) return false;
                }
                return true;
            } catch { return false; }
        }

        static T Read<T>(string path) where T : class {
            try {
                if (!Local(path) || new FileInfo(path).Length > 8388608) return null;
                return new JavaScriptSerializer { MaxJsonLength = 8388608 }.Deserialize<T>(File.ReadAllText(path, Encoding.UTF8));
            } catch { return null; }
        }

        // A project file may reference a subdirectory, never a sibling project or external path.
        static string Inside(string root, string name) {
            if (String.IsNullOrWhiteSpace(name) || Path.IsPathRooted(name)) return null;
            var prefix = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
            string file = Path.GetFullPath(Path.Combine(prefix, name));
            return file.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ? file : null;
        }

        internal static string ContentType(string path) {
            if (!Local(path)) return null;
            try {
                var b = new byte[16];
                using (var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete)) {
                    if (f.Read(b, 0, b.Length) < 12) return null;
                }
                string head = Encoding.ASCII.GetString(b);
                switch (Path.GetExtension(path).ToLowerInvariant()) {
                    case ".jpg": case ".jpeg": return b[0] == 255 && b[1] == 216 && b[2] == 255 ? "image/jpeg" : null;
                    case ".png": return b[0] == 137 && head.Substring(1, 3) == "PNG" ? "image/png" : null;
                    case ".gif": return head.StartsWith("GIF8") ? "image/gif" : null;
                    case ".webp": return head.StartsWith("RIFF") && head.Substring(8, 4) == "WEBP" ? "image/webp" : null;
                    case ".avif": return head.Substring(4, 7) == "ftypavi" ? "image/avif" : null;
                    case ".mp4": return head.Substring(4, 4) == "ftyp" ? "video/mp4" : null;
                    case ".mov": return head.Substring(4,4) == "ftyp" ? "video/quicktime" : null;
                    case ".mkv": return b[0] == 26 && b[1] == 69 && b[2] == 223 && b[3] == 163 ? "video/x-matroska" : null;
                    case ".webm": return b[0] == 26 && b[1] == 69 && b[2] == 223 && b[3] == 163 ? "video/webm" : null;
                    default: return null;
                }
            } catch { return null; }
        }

        static string Hash(string key) {
            using (var sha = SHA256.Create()) {
                return "lib-" + BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(key.ToUpperInvariant())), 0, 16).Replace("-", "");
            }
        }

        MediaItem Add(string path, string poster, string label) {
            if (!Local(path)) { Missing++; return null; }
            path = Path.GetFullPath(path);
            MediaItem item;
            if (byFile.TryGetValue(path, out item)) return item;
            var mime = ContentType(path);
            if (mime == null) { Missing++; return null; }
            bool video = mime.StartsWith("video/");
            string thumbType = ContentType(poster);
            if (thumbType == null || !thumbType.StartsWith("image/")) poster = video ? null : path;
            item = new MediaItem {
                Id = Hash(path), Name = Text(label, Path.GetFileName(path)), FilePath = path, Poster = poster,
                Kind = video ? "video" : "image", Bytes = new FileInfo(path).Length,
                Source = path.IndexOf(@"\steamapps\", StringComparison.OrdinalIgnoreCase) >= 0 ? "Steam" : "Aurora"
            };
            Items.Add(item);
            byFile[path] = item;
            return item;
        }

        internal void LoadLibrary(string dir, string only = null) {
            var data = Read<Library>(Path.Combine(dir, "library.json"));
            if (data == null || data.items == null) return;
            var ids = new Dictionary<string, string>();
            foreach (var row in data.items) {
                try {
                    if (row == null || !Regex.IsMatch(row.id ?? "", "^[a-zA-Z0-9_-]{1,128}$")) { Missing++; continue; }
                    string file;
                    if (row.kind == "link") file = row.sourcePath;
                    else if (row.kind == "managed" && Regex.IsMatch(row.sha256 ?? "", @"^[A-Fa-f0-9]{64}$") &&
                             Regex.IsMatch(row.ext ?? "", "^[a-zA-Z0-9]{2,5}$"))
                        file = Path.Combine(dir, "blobs", row.sha256 + "." + row.ext);
                    else { Missing++; continue; }
                    if (only != null && (file == null || Hash(Path.GetFullPath(file)) != only)) continue;
                    string poster = Local(row.posterPath) ? row.posterPath : Path.Combine(dir, "posters", row.id + ".jpg");
                    var item = Add(file, poster, row.label);
                    if (item != null) ids[row.id] = item.Id;
                } catch { Missing++; }
            }
            ids.TryGetValue(data.activeId ?? "", out Current);
            foreach (var list in data.playlists ?? new Playlist[0]) {
                if (list == null || list.itemIds == null) continue;
                var members = list.itemIds.Where(i => i != null && ids.ContainsKey(i)).Select(i => ids[i]).Distinct().ToArray();
                if (members.Length > 0) Groups.Add(new MediaGroup { name = Text(list.name, "播放列表"), ids = members });
            }
        }

        static readonly string LinkPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Codex Aurora", "links.json");

        internal static void UpdateLinks(string[] add, string remove) {
            var paths = new HashSet<string>(Read<string[]>(LinkPath) ?? new string[0], StringComparer.OrdinalIgnoreCase);
            if (remove != null) paths.RemoveWhere(p => p != null && Hash(p) == remove);
            foreach (var path in add) if (ContentType(path) != null) paths.Add(Path.GetFullPath(path));
            Directory.CreateDirectory(Path.GetDirectoryName(LinkPath));
            var tmp = LinkPath + ".new";
            File.WriteAllText(tmp, new JavaScriptSerializer().Serialize(paths.ToArray()), Encoding.UTF8);
            if (File.Exists(LinkPath)) File.Replace(tmp, LinkPath, null);
            else File.Move(tmp, LinkPath);
        }

        void Linked(string only) {
            foreach (var file in Read<string[]>(LinkPath) ?? new string[0]) {
                if (String.IsNullOrEmpty(file) || (only != null && Hash(file) != only) || byFile.ContainsKey(file)) continue;
                var item = Add(file, null, null);
                if (item != null) item.Source = "Linked";
            }
        }

        static object Field(object record, string key) {
            var obj = record as Dictionary<string,object>;
            return obj != null && obj.ContainsKey(key) ? obj[key] : null;
        }
        void SteamGroup(object list, string fallback) {
            var entries = Field(list,"items") as IEnumerable;
            if (entries == null) return;
            var ids = new List<string>();
            foreach (var path in entries.OfType<string>()) {
                MediaItem m;
                if (byFile.TryGetValue(path.Replace('/','\\'), out m) && !ids.Contains(m.Id)) ids.Add(m.Id);
            }
            var title = "Steam: " + Text(Field(list,"name") as string, fallback);
            if (ids.Count > 0 && !Groups.Any(g=>g.ids.SequenceEqual(ids) || g.name == title))
                Groups.Add(new MediaGroup { name = title, ids = ids.ToArray() });
        }
        void SteamLists(string root) {
            var data = Read<Dictionary<string,object>>(Path.Combine(root, @"steamapps\common\wallpaper_engine\config.json"));
            if (data == null) return;
            var profile=data.Where(p=>!p.Key.StartsWith("?") && Field(p.Value,"general") != null)
                .OrderByDescending(p=>String.Equals(p.Key,Environment.UserName,StringComparison.OrdinalIgnoreCase))
                .ThenByDescending(p=>Field(Field(p.Value,"general"),"playlists")!=null).FirstOrDefault();
            var general=Field(profile.Value,"general");
            var selected=Field(Field(general,"wallpaperconfig"),"selectedwallpapers") as Dictionary<string,object>;
            if (selected!=null) foreach (var monitor in selected) SteamGroup(Field(monitor.Value,"playlist"),"当前播放");
            var saved=Field(general,"playlists") as IEnumerable;
            if (saved!=null) foreach (var list in saved) SteamGroup(list,"收藏列表");
        }
        internal void ScanSteam(string root, string only = null) {
            foreach (string rel in new[] { @"steamapps\workshop\content\431960", @"steamapps\common\wallpaper_engine\projects\myprojects" }) {
                string dir = Path.Combine(root, rel);
                if (!Local(dir)) continue;
                string[] folders;
                try { folders = Directory.GetDirectories(dir); } catch { continue; }
                foreach (string folder in folders) {
                    try {
                        var project = Read<Project>(Path.Combine(folder, "project.json"));
                        if (project == null || !Regex.IsMatch(project.type ?? "", "^(video|image)$", RegexOptions.IgnoreCase)) {
                            Skipped++;
                            continue;
                        }
                        var source=Inside(folder, project.file);
                        if (only!=null && (source==null || Hash(source)!=only)) continue;
                        string poster = Inside(folder, project.preview);
                        if (!Local(poster)) poster = new[] {"preview.jpg","preview.gif","preview.png","preview.webp"}
                            .Select(name => Path.Combine(folder, name)).FirstOrDefault(Local);
                        Add(source, poster, project.title);
                        if (only!=null && Items.Count>0) return;
                    } catch { Missing++; }
                }
            }
        }

        static IEnumerable<string> SteamRoots() {
            var roots = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            try {
                var steam = Registry.GetValue(@"HKEY_CURRENT_USER\Software\Valve\Steam", "SteamPath", "") as string;
                if (!String.IsNullOrEmpty(steam)) roots.Add(Path.GetFullPath(steam));
            } catch {}
            roots.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Steam"));
            foreach (string dir in roots.ToArray()) {
                try {
                    var vdf = Path.Combine(dir, "steamapps", "libraryfolders.vdf");
                    if (!Local(vdf) || new FileInfo(vdf).Length > 1048576) continue;
                    foreach (var line in File.ReadLines(vdf)) {
                        var m = Regex.Match(line, "^\\s*\"path\"\\s*\"([^\"]+)\"", RegexOptions.IgnoreCase);
                        if (m.Success) {
                            string value = m.Groups[1].Value.Replace(@"\\", @"\");
                            if (Local(value)) roots.Add(Path.GetFullPath(value));
                        }
                    }
                } catch {}
            }
            return roots;
        }

        internal static MediaCatalog Discover(string only = null) {
            var catalog = new MediaCatalog();
            var app = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            string gemini = Environment.GetEnvironmentVariable("AGY_LAB_GEMINI_DIR") ?? Path.Combine(app, @"AGY Lab\gemini");
            string custom = Environment.GetEnvironmentVariable("AGY_AURORA_DATA_DIR");
            var dirs = new List<string>();
            if (!String.IsNullOrWhiteSpace(custom)) dirs.Add(custom);
            dirs.Add(Path.Combine(gemini, @"agy-lab\plugin_data\agy-aurora"));
            dirs.Add(Path.Combine(app, @"Antigravity\agy-lab\plugin_data\agy-aurora"));
            dirs.Add(Path.Combine(gemini, @"agy-lab\plugin_data\agy-powertools"));
            foreach (var dir in dirs) {
                catalog.LoadLibrary(Path.Combine(dir, "wallpapers"),only);
                if (catalog.Items.Count > 0) break;
            }
            catalog.Linked(only);
            if (only==null || catalog.Items.Count==0) {
                var roots=SteamRoots();
                foreach(var root in roots) {
                    catalog.ScanSteam(root,only);
                    if (only!=null && catalog.Items.Count>0) break;
                }
                if (only==null) foreach(var root in roots) catalog.SteamLists(root);
            }
            return catalog;
        }
    }
}
