import { webviewSDK } from './webview-sdk.mjs';
import { build } from 'esbuild';
import { zipSync } from 'fflate';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writePreview } from './preview.mjs';
import { makeIcon } from './icon.mjs';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
await mkdir('dist', { recursive: true });
if (process.platform === 'win32') await makeIcon();
await build({
  alias: { 'aurora-logo': resolve(process.platform === 'win32' ? 'dist/Aurora.png' : 'src/aurora.png') },
  entryPoints: ['src/index.js'], target: 'chrome120', bundle: true, format: 'iife',
  globalName: 'Aurora', platform: 'browser', loader: { '.css': 'text', '.png':'dataurl' }, charset: 'utf8',
  outfile: 'dist/Aurora.js', minify: true
});
await writePreview();
if (process.platform !== 'win32') {
  console.log('界面已构建。生成 Windows EXE 需要在 Windows 上构建。');
} else {
  function run(file, args) {
    const child = spawnSync(file, args, { windowsHide: true, stdio: 'inherit' });
    if (child.error) throw child.error;
    if (child.status !== 0) throw new Error('构建或自检失败 ' + child.status);
  }
  const { version } = JSON.parse(await readFile('package.json', 'utf8'));
  const dir = resolve('dist', 'v' + version);
  const executable = join(dir, 'Codex Aurora.exe');
  await mkdir(dir, { recursive:true });
  const framework = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  run(join(framework, 'csc.exe'), [
    '/nologo', '/target:winexe', '/optimize+', '/platform:x64', '/codepage:65001',
    '/out:' + executable, '/win32icon:' + resolve('dist/Aurora.ico'), '/resource:' + resolve('dist/Aurora.js') + ',Aurora.js',
    '/resource:' + resolve('windows/Afterglow.png') + ',Afterglow.png',
    '/reference:System.Net.Http.dll', '/reference:System.Web.Extensions.dll',
    '/reference:System.Management.dll', '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll',
    '/resource:' + resolve('windows/GuestMedia.js') + ',GuestMedia.js',
    ...webviewSDK(), resolve('windows/WebGuest.cs'), resolve('windows/WebRuntime.cs'),
    resolve('windows/CodexWindow.cs'), resolve('windows/Launcher.cs'),
    resolve('windows/MediaCatalog.cs'), resolve('windows/MediaBridge.cs')
  ]);
  run(executable, ['--self-test']);
  const archive = { 'Codex Aurora.exe': await readFile(executable) };
  for (const name of ['README.md', 'LICENSE']) archive[name] = await readFile(name);
  // Keep the README's relative image links usable after extracting the portable ZIP.
  for (const [, path] of archive['README.md'].toString('utf8').matchAll(/!\[[^\]]*\]\((docs\/screenshots\/[\w.-]+)\)/g)) {
    archive[path] = await readFile(path);
  }
  const zip = zipSync(archive);
  await writeFile(join(dir, 'codex-aurora-win-x64.zip'), zip);
  await writeFile('dist/codex-aurora-win-x64.zip', zip);
  console.log('Windows x64 启动器自检成功，已生成便携包。');
}
