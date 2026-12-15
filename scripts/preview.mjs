import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export async function writePreview() {
  const js = await readFile('dist/Aurora.js', 'utf8');
  const html = `<!doctype html>
<html lang="zh-CN" data-theme="dark">
<meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="frame-src 'none'; img-src 'self' app: blob: data: https:; media-src 'self' app: blob: data: https:">
<title>Codex Aurora · 离线预览</title>
<style>
*{box-sizing:border-box}body{margin:0;font:15px/1.6 "Segoe UI","Microsoft YaHei UI",sans-serif;color:#fff2f8;background:#1b1720}
#root{display:flex;height:100vh}aside{padding:28px 20px;width:210px;background:#211a26;border-right:1px solid #ffffff14}
main{flex:1;background:#231d29;display:flex;flex-direction:column;padding:10vh 6vw;max-width:100%;min-width:0}
section{margin:auto 0}main>textarea,main>section{margin-inline:auto;max-width:760px;width:100%}h1{font-size:32px;letter-spacing:-1px;margin:0 0 10px}p{color:#cfbdcb}
aside p{font-size:13px;margin:28px 0}textarea{resize:none;border:1px solid #ffffff26;border-radius:20px;background:var(--composer-layout-surface-background,#34293a);backdrop-filter:var(--composer-layout-surface-backdrop-filter,none);padding:18px;color:inherit;font:inherit;width:100%}
textarea::placeholder{color:#beaabe}
html[data-theme="light"] body{background:#fff6fb;color:#321128}
html[data-theme="light"] aside{background:#faedf5;border-color:#70325a20}
html[data-theme="light"] main{background:#fffafe}
html[data-theme="light"] p,html[data-theme="light"] textarea::placeholder{color:#553149}
html[data-theme="light"] textarea{background:var(--composer-layout-surface-background,#faedf5);border-color:#80325830}
aside #scheme{color:inherit;background:transparent;border:1px solid currentColor;border-radius:10px;padding:6px 12px;cursor:pointer}
@media(max-width:700px){aside{display:none}}
</style>
<body><div id="root" data-app-shell-frame>
<aside class="app-shell-left-panel"><b>Codex Aurora</b><p>离线预览</p><p>本地播放</p><button id="scheme">切换明暗</button></aside>
<main data-app-shell-main-surface="default"><section><h1>试试你的壁纸</h1>
<p>点右下角「极光炫影」进入壁纸库。<br>按 Alt+A 切换页面，按住 Ctrl+Alt 呼出播放器。</p></section>
<textarea rows="3" data-composer-surface-variant="default" placeholder="在这里测试输入与快捷键，不会发送任何内容"></textarea>
</main></div><script>${js.replaceAll('</script', '<\\/script')}
document.getElementById('scheme').onclick = () => {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
};
Aurora.install();</script></body></html>`;
  await writeFile('dist/preview.html', html);
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await writePreview();
  console.log('打开 dist/preview.html 预览。');
}
