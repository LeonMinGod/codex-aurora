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
        internal long Bytes, Modified;
        internal bool Managed, Linked;
    }

    internal sealed class MediaGroup {
        public string name { get; set; }
        public string[] ids { get; set; }
        public string source { get; set; }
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
        internal readonly Dictionary<string,string> MissingLinks = new Dictionary<string,string>();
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
            var info = new FileInfo(path);
            item = new MediaItem {
                Id = Hash(path), Name = Text(label, Path.GetFileName(path)), FilePath = path, Poster = poster,
                Kind = video ? "video" : "image", Bytes = info.Length,
                Modified = (long)(info.LastWriteTimeUtc - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds,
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
                    if (item != null) {
                        item.Managed = row.kind == "managed";
                        ids[row.id] = item.Id;
                    }
                } catch { Missing++; }
            }
            ids.TryGetValue(data.activeId ?? "", out Current);
            foreach (var list in data.playlists ?? new Playlist[0]) {
                if (list == null || list.itemIds == null) continue;
                var members = list.itemIds.Where(i => i != null && ids.ContainsKey(i)).Select(i => ids[i]).Distinct().ToArray();
                if (members.Length == 0) continue;
                string title = Text(list.name, "播放列表");
                // AGY stores synchronized Wallpaper Engine lists with this prefix.
                var steam = title.StartsWith("Steam: ", StringComparison.OrdinalIgnoreCase);
                Groups.Add(new MediaGroup { name = title, ids = members, source = steam ? "Steam" : "Aurora" });
            }
        }

        internal static string DefaultLinks { get { return DataStore.LinksPath; } }

        internal static void UpdateLinks(string linkPath, string[] add, string remove) {
            var existing = Read<string[]>(linkPath);
            if (existing == null && File.Exists(linkPath)) throw new IOException("关联索引无法读取，已停止写入。");
            var paths = new HashSet<string>(existing ?? new string[0], StringComparer.OrdinalIgnoreCase);
            if (remove != null) paths.RemoveWhere(p => p != null && Hash(p) == remove);
            foreach (var path in add) if (ContentType(path) != null) paths.Add(Path.GetFullPath(path));
            Directory.CreateDirectory(Path.GetDirectoryName(linkPath));
            var tmp = linkPath + ".new";
            File.WriteAllText(tmp, new JavaScriptSerializer().Serialize(paths.ToArray()), Encoding.UTF8);
            if (File.Exists(linkPath)) File.Replace(tmp, linkPath, null);
            else File.Move(tmp, linkPath);
        }

        void Linked(string linkPath, string only) {
            var paths = Read<string[]>(linkPath);
            if (paths == null) {
                if (File.Exists(linkPath)) Missing++;
                return;
            }
            foreach (var file in paths) {
                if (String.IsNullOrWhiteSpace(file)) continue;
                string id = Hash(file);
                if (only != null && id != only) continue;
                MediaItem item;
                if (!byFile.TryGetValue(file, out item)) {
                    item = Add(file, null, null);
                    if (item == null) {
                        MissingLinks[id] = Text(file.Split('\\','/').Last(), "失效关联");
                        continue;
                    }
                    item.Source = "Linked";
                }
                item.Linked = true;
            }
        }

        static object Field(object record, string key) {
            var obj = record as Dictionary<string,object>;
            return obj != null && obj.ContainsKey(key) ? obj[key] : null;
        }
        void AddSteamGroup(string title, List<string> ids) {
            if (ids.Count == 0 || Groups.Any(g=>g.source == "Steam" && g.ids.SequenceEqual(ids))) return;
            Groups.Add(new MediaGroup { name = title, ids = ids.ToArray(), source = "Steam" });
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
            AddSteamGroup(title, ids);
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
            var projects = new List<string>();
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
                        var item = Add(source, poster, project.title);
                        if (item != null && only == null && rel.EndsWith("myprojects") && !projects.Contains(item.Id))
                            projects.Add(item.Id);
                        if (only!=null && Items.Count>0) return;
                    } catch { Missing++; }
                }
            }
            AddSteamGroup("Steam: 自建项目", projects);
        }

        static IEnumerable<string> SteamRoots() {
            var roots = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            try {
                var steam = Registry.GetValue(@"HKEY_CURRENT_USER\Software\Valve\Steam", "SteamPath", "") as string;
                if (!String.IsNullOrEmpty(steam)) roots.Add(Path.GetFullPath(steam));
            } catch {}
            roots.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Steam"));
            foreach (string path in new[] { Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Steam"),
                @"D:\Steam", @"D:\SteamLibrary", @"E:\Steam", @"E:\SteamLibrary" }) {
                if (Local(path)) roots.Add(path);
            }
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

        internal static MediaCatalog Discover(string only = null, string linkPath = null) {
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
            catalog.Linked(linkPath ?? DefaultLinks, only);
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

    internal sealed class DataSwitchResult {
        public bool ok;
        public bool changed;
        public string folder;
        public bool isDefault;
        public int links;
        public bool webProfile;
        public string error;
    }

    internal static class DataStore {
        internal static readonly string DefaultFolder = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Codex Aurora");
        internal static readonly string PointerFile = Path.Combine(DefaultFolder, "data-dir.txt");
        static readonly object Gate = new object();
        static readonly Encoding Utf8 = new UTF8Encoding(false);
        static string activeFolder;

        internal static string Folder {
            get {
                lock (Gate) {
                    if (activeFolder == null) activeFolder = ResolveInitial();
                    return activeFolder;
                }
            }
        }

        internal static string LinksPath {
            get { return Path.Combine(Folder, "links.json"); }
        }

        internal static bool IsDefault {
            get {
                lock (Gate) {
                    return SamePath(Folder, DefaultFolder);
                }
            }
        }

        internal static string NormalizeCandidate(string candidate) {
            if (string.IsNullOrWhiteSpace(candidate)) return null;
            try {
                string trimmed = candidate.Trim().Trim('"');
                if (trimmed.Length == 0 || !Path.IsPathRooted(trimmed)) return null;
                string full = Path.GetFullPath(trimmed).TrimEnd('\\', '/');
                if (full.Length == 0) return null;
                string root = (Path.GetPathRoot(full) ?? "").TrimEnd('\\', '/');
                if (string.Equals(full, root, StringComparison.OrdinalIgnoreCase)) {
                    full = Path.Combine(full + "\\", "Codex Aurora");
                }
                return full;
            }
            catch { return null; }
        }

        internal static bool SamePath(string a, string b) {
            string na = NormalizeForCompare(a);
            string nb = NormalizeForCompare(b);
            return na != null && nb != null && string.Equals(na, nb, StringComparison.OrdinalIgnoreCase);
        }

        static string NormalizeForCompare(string path) {
            if (string.IsNullOrWhiteSpace(path)) return null;
            try {
                string full = Path.GetFullPath(path.Trim().Trim('"')).TrimEnd('\\', '/');
                if (full.Length == 2 && full[1] == ':') full += "\\";
                return full;
            }
            catch { return null; }
        }

        internal static bool IsInside(string child, string parent) {
            string nc = NormalizeForCompare(child);
            string np = NormalizeForCompare(parent);
            if (nc == null || np == null) return false;
            if (string.Equals(nc, np, StringComparison.OrdinalIgnoreCase)) return true;
            string prefix = np.EndsWith("\\") ? np : (np + "\\");
            return nc.StartsWith(prefix, StringComparison.OrdinalIgnoreCase);
        }

        static string ResolveInitial() {
            try {
                if (File.Exists(PointerFile)) {
                    string raw = File.ReadAllText(PointerFile, Utf8);
                    string candidate = NormalizeCandidate(raw);
                    if (candidate != null && Directory.Exists(candidate)) return candidate;
                }
            }
            catch { }
            try { Directory.CreateDirectory(DefaultFolder); } catch { }
            return DefaultFolder;
        }

        static bool EnsureWritable(string folder, out string error) {
            error = null;
            try {
                Directory.CreateDirectory(folder);
                string probe = Path.Combine(folder, ".ca-write-" + Guid.NewGuid().ToString("N"));
                File.WriteAllText(probe, "ok", Utf8);
                File.Delete(probe);
                return true;
            }
            catch (Exception ex) {
                error = ex.Message;
                return false;
            }
        }

        static string[] ReadLinksArray(string path) {
            try {
                if (!File.Exists(path)) return new string[0];
                string raw = File.ReadAllText(path, Encoding.UTF8);
                var serializer = new System.Web.Script.Serialization.JavaScriptSerializer { MaxJsonLength = 8388608 };
                return serializer.Deserialize<string[]>(raw) ?? new string[0];
            }
            catch { return new string[0]; }
        }

        internal static int MergeLinks(string sourceFile, string targetFile) {
            if (SamePath(sourceFile, targetFile)) return ReadLinksArray(targetFile).Length;
            var merged = new List<string>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (string item in ReadLinksArray(sourceFile)) {
                if (!string.IsNullOrWhiteSpace(item) && seen.Add(item)) merged.Add(item);
            }
            foreach (string item in ReadLinksArray(targetFile)) {
                if (!string.IsNullOrWhiteSpace(item) && seen.Add(item)) merged.Add(item);
            }
            if (merged.Count == 0 && !File.Exists(sourceFile) && !File.Exists(targetFile)) return 0;
            try {
                string parent = Path.GetDirectoryName(targetFile);
                if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                var serializer = new System.Web.Script.Serialization.JavaScriptSerializer { MaxJsonLength = 8388608 };
                File.WriteAllText(targetFile, serializer.Serialize(merged.ToArray()), Utf8);
                if (File.Exists(sourceFile)) {
                    try { File.Delete(sourceFile); } catch { }
                }
            }
            catch { }
            return merged.Count;
        }

        internal static bool TryMoveDirectory(string source, string target, bool overwriteFiles) {
            if (string.IsNullOrWhiteSpace(source) || string.IsNullOrWhiteSpace(target)) return false;
            if (!Directory.Exists(source)) return true;
            if (SamePath(source, target) || IsInside(target, source)) return false;
            try {
                string parent = Path.GetDirectoryName(target);
                if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                string srcRoot = Path.GetPathRoot(Path.GetFullPath(source));
                string dstRoot = Path.GetPathRoot(Path.GetFullPath(target));
                if (!Directory.Exists(target) && string.Equals(srcRoot, dstRoot, StringComparison.OrdinalIgnoreCase)) {
                    try {
                        Directory.Move(source, target);
                        return true;
                    }
                    catch { }
                }
                CopyDirectory(source, target, overwriteFiles);
                try { Directory.Delete(source, true); } catch { }
                return true;
            }
            catch { return false; }
        }

        static void CopyDirectory(string source, string target, bool overwriteFiles) {
            Directory.CreateDirectory(target);
            foreach (string file in Directory.GetFiles(source)) {
                string destFile = Path.Combine(target, Path.GetFileName(file));
                if (overwriteFiles || !File.Exists(destFile)) {
                    File.Copy(file, destFile, overwriteFiles);
                }
            }
            foreach (string dir in Directory.GetDirectories(source)) {
                string destDir = Path.Combine(target, Path.GetFileName(dir));
                CopyDirectory(dir, destDir, overwriteFiles);
            }
        }

        static void PersistPointer(string target) {
            try {
                if (SamePath(target, DefaultFolder)) {
                    if (File.Exists(PointerFile)) File.Delete(PointerFile);
                }
                else {
                    Directory.CreateDirectory(DefaultFolder);
                    File.WriteAllText(PointerFile, target, Utf8);
                }
            }
            catch { }
        }

        internal static DataSwitchResult SwitchTo(string candidate, bool isReset) {
            string target = isReset ? DefaultFolder : NormalizeCandidate(candidate);
            if (target == null) {
                return new DataSwitchResult { ok = false, folder = Folder, isDefault = IsDefault, error = "invalid-path" };
            }
            string previous = Folder;
            if (IsInside(target, Path.Combine(previous, "WebProfile")) || IsInside(target, Path.Combine(previous, "runtime"))) {
                return new DataSwitchResult { ok = false, folder = previous, isDefault = IsDefault, error = "nested-path" };
            }
            string writeError;
            if (!EnsureWritable(target, out writeError)) {
                return new DataSwitchResult { ok = false, folder = previous, isDefault = IsDefault, error = writeError ?? "not-writable" };
            }
            lock (Gate) {
                previous = activeFolder ?? ResolveInitial();
                if (SamePath(previous, target)) {
                    PersistPointer(target);
                    activeFolder = target;
                    return new DataSwitchResult {
                        ok = true,
                        changed = false,
                        folder = target,
                        isDefault = SamePath(target, DefaultFolder)
                    };
                }
                int movedLinks = MergeLinks(Path.Combine(previous, "links.json"), Path.Combine(target, "links.json"));
                string oldProfile = Path.Combine(previous, "WebProfile");
                string newProfile = Path.Combine(target, "WebProfile");
                bool movedProfile = false;
                if (Directory.Exists(oldProfile) && !Directory.Exists(newProfile)) {
                    movedProfile = TryMoveDirectory(oldProfile, newProfile, true);
                }
                string oldLog = Path.Combine(previous, "launcher.log");
                string newLog = Path.Combine(target, "launcher.log");
                if (File.Exists(oldLog) && !File.Exists(newLog)) {
                    try { File.Copy(oldLog, newLog, false); } catch { }
                }
                PersistPointer(target);
                activeFolder = target;
                return new DataSwitchResult {
                    ok = true,
                    changed = true,
                    folder = target,
                    isDefault = SamePath(target, DefaultFolder),
                    links = movedLinks,
                    webProfile = movedProfile
                };
            }
        }

        internal static bool SelfTest() {
            string root = Path.Combine(Path.GetTempPath(), "codex-aurora-store-" + Guid.NewGuid().ToString("N"));
            try {
                if (!SamePath(NormalizeCandidate("D:\\"), "D:\\Codex Aurora")) return false;
                string srcDir = Path.Combine(root, "src");
                string dstDir = Path.Combine(root, "dst");
                Directory.CreateDirectory(srcDir);
                Directory.CreateDirectory(dstDir);
                string srcLinks = Path.Combine(srcDir, "links.json");
                string dstLinks = Path.Combine(dstDir, "links.json");
                var serializer = new System.Web.Script.Serialization.JavaScriptSerializer();
                File.WriteAllText(srcLinks, serializer.Serialize(new[] { "E:\\A.mp4", "E:\\B.jpg" }), Utf8);
                File.WriteAllText(dstLinks, serializer.Serialize(new[] { "e:\\a.mp4", "E:\\C.png" }), Utf8);
                int total = MergeLinks(srcLinks, dstLinks);
                if (total != 3 || File.Exists(srcLinks) || !File.Exists(dstLinks)) return false;
                string oldProf = Path.Combine(srcDir, "WebProfile");
                Directory.CreateDirectory(Path.Combine(oldProf, "Default"));
                File.WriteAllText(Path.Combine(oldProf, "Default", "Prefs"), "ok", Utf8);
                string newProf = Path.Combine(dstDir, "WebProfile");
                if (!TryMoveDirectory(oldProf, newProf, true)) return false;
                if (!File.Exists(Path.Combine(newProf, "Default", "Prefs")) || Directory.Exists(oldProf)) return false;
                return true;
            }
            catch { return false; }
            finally {
                try { if (Directory.Exists(root)) Directory.Delete(root, true); } catch { }
            }
        }
    }
}
