import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const preview = pathToFileURL(resolve('dist/preview.html')).href;
const executablePath = [
  process.env.CHROME_PATH, chromium.executablePath(),
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
].find(p => p && existsSync(p));
let browser, clip;
const gif = { name: 'test.gif', mimeType: 'image/gif',
  buffer: Buffer.from('R0lGODlhAQABAIAAAOaSsgAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==','base64') };

before(async () => {
  browser = await chromium.launch({ headless: true, executablePath });
  const p = await browser.newPage();
  const base64 = await p.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 270;
    canvas.height = 480;
    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream(25);
    const ac=new AudioContext(), dest=ac.createMediaStreamDestination();
    const wave=ac.createOscillator();
    wave.connect(dest);
    wave.start();
    stream.addTrack(dest.stream.getAudioTracks()[0]);
    const recorder = new MediaRecorder(stream, {mimeType:'video/webm;codecs=vp8,opus'});
    const chunks = [];
    recorder.ondataavailable = e => chunks.push(e.data);
    const stopped = new Promise(resolve => recorder.onstop = resolve);
    recorder.start();
    for (let i = 0; i < 25; i++) {
      const gradient = ctx.createLinearGradient(0, 35, 210, 465);
      gradient.addColorStop(0,'#2c1840');
      gradient.addColorStop(.55,'#ec769a');
      gradient.addColorStop(1,'#63274e');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 270, 480);
      ctx.fillStyle = '#ffd8eb';
      ctx.beginPath();
      ctx.arc(140,165 + Math.sin(i / 4) * 40,46,0,Math.PI * 2);
      ctx.fill();
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    recorder.stop();
    await stopped;
    wave.stop();await ac.close();
    stream.getTracks().forEach(track => track.stop());
    const reader = new FileReader();
    const done = new Promise(resolve => reader.onload = () => resolve(reader.result));
    reader.readAsDataURL(new Blob(chunks));
    return (await done).split(',')[1];
  });
  clip = { name:'桃色轨道.webm', mimeType:'video/webm', buffer:Buffer.from(base64,'base64') };
  await p.close();
});
after(async () => browser?.close());

test('bottom right shortcut replaces chat in place without a dialog, survives sidebar replacement and preserves drafts', async t=>{
  const p=await browser.newPage({viewport:{width:1320,height:840}});
  t.after(()=>p.close());
  p.setDefaultTimeout(5000);
  await p.goto(preview);
  assert.equal(await p.locator('dialog,.codex-aurora-panel[open]').count(),0);
  const draft=p.locator('textarea');
  await draft.fill('保留草稿');
  const entry=p.locator('body > .codex-aurora-launch');
  const rect=await entry.boundingBox();
  assert.equal(Math.round(1320 - rect.x - rect.width),32);
  assert.equal(Math.round(840 - rect.y - rect.height),52);
  assert.ok(await entry.locator('img').evaluate(el=>el.complete && el.naturalWidth > 0));
  await p.screenshot({path:'dist/shortcut.png'});
  await p.setViewportSize({width:720,height:760});
  await p.waitForFunction(()=>document.querySelector('.codex-aurora-launch').getBoundingClientRect().bottom <
    document.querySelector('textarea').getBoundingClientRect().top);
  await p.setViewportSize({width:1320,height:840});
  await entry.click();
  assert.equal(await p.locator('main > .codex-aurora-panel[open]').count(),1);
  assert.equal(await p.locator('dialog').count(),0);
  assert.equal(await draft.isVisible(),false);
  await p.locator('#scheme').click();
  assert.ok(await draft.isVisible());
  assert.equal(await draft.inputValue(),'保留草稿');
  await p.evaluate(()=>{
    const old=document.querySelector('aside');
    const next=document.createElement('aside');
    next.className=old.className;
    old.replaceWith(next);
  });
  await entry.click();
  assert.equal(await entry.count(),1);
  await p.keyboard.press('Escape');
  assert.equal(await draft.inputValue(),'保留草稿');
  await entry.click();
  await p.evaluate(()=>Aurora.uninstall());
  assert.equal(await p.locator('[data-codex-aurora-view],.codex-aurora-panel,.codex-aurora-launch').count(),0);
  assert.ok(await draft.isVisible());
});

test('reconnecting leaves Codex idle, repairs a lost button, and only a user action reads media',async t=>{
  const p=await browser.newPage();
  t.after(()=>p.close());
  p.setDefaultTimeout(4500);
  await p.goto(preview);
  await p.evaluate(()=>{
    Aurora.uninstall();
    document.querySelector('aside').remove();
    const bar=document.createElement('header');
    bar.setAttribute('data-app-shell-titlebar','');
    bar.style.cssText='position:fixed;inset:0 0 auto;height:78px';
    document.body.prepend(bar);
    Aurora.install('desktop');
    document.querySelector('.codex-aurora-launch').remove();
    Aurora.install('desktop');
    window.bridge=window[Symbol.for('codex-aurora.desktop')].bridge;
  });
  await p.waitForSelector('body > .codex-aurora-launch');
  assert.equal(await p.locator('.codex-aurora-launch').count(),1);
  assert.equal(await p.locator('.ca-card,video,.codex-aurora-panel').count(),0);
  assert.deepEqual(await p.evaluate(()=>bridge.next()),{kind:'idle'});
  await p.locator('.codex-aurora-launch').click();
  assert.ok((await p.locator('.ca-header').boundingBox()).y>=78);
  const scan=await p.evaluate(()=>bridge.next());
  assert.equal(scan.kind,'catalog');
  await p.keyboard.press('Escape');
  await p.evaluate(seq=>bridge.finish(seq,{rows:[],groups:[]}),scan.seq);
  assert.equal(await p.locator('.ca-card,video,.codex-aurora-panel[open]').count(),0);
  await p.keyboard.press('Alt+a');
  await p.waitForSelector('.codex-aurora-panel[open]');
  assert.equal(await p.locator('.codex-aurora-launch:visible').count(),0);
  await p.evaluate(()=>Aurora.uninstall());
});

test('discard late posters after paging, handle corrupt files and revoke thumbnails on return',async t=>{
  const p=await browser.newPage();
  t.after(()=>p.close());
  p.setDefaultTimeout(4000);
  await p.goto(preview);
  // Force a four-by-three viewport so a cancelled batch has exactly one successor.
  await p.addStyleTag({content:'.codex-aurora-panel .ca-library .ca-grid{flex:0 0 450px;width:540px;}'});
  await p.evaluate(()=>{
    Aurora.uninstall();
    Aurora.install('desktop');
    window.bridge=window[Symbol.for('codex-aurora.desktop')].bridge;
    window.live=new Set();
    const make=URL.createObjectURL, drop=URL.revokeObjectURL;
    URL.createObjectURL=file=>{const url=make(file);live.add(url);return url;};
    URL.revokeObjectURL=url=>{live.delete(url);drop(url);};
  });
  await p.locator('.codex-aurora-launch').click();
  await p.evaluate(async()=>{
    const scan=await bridge.next();
    const rows=Array.from({length:13},(_,i)=>({
      id:'lib-'+String(i).padStart(32,'0'),name:'test-'+i,kind:'image',poster:true
    }));
    bridge.finish(scan.seq,{rows,groups:[]});
  });
  const first=await p.evaluate(()=>bridge.next());
  assert.equal(first.ids.length,12);
  await p.getByTitle('下一页',{exact:true}).click();
  assert.equal(await p.evaluate(seq=>bridge.finish(seq,null),first.seq),false);
  const n=await p.evaluate(async()=>{
    const next=await bridge.next();
    const input=bridge.input(next.seq);
    const data=new DataTransfer();
    data.items.add(new File(['broken'],'test.png',{type:'image/png'}));
    input.files=data.files;
    bridge.finish(next.seq,next.ids);
    return next.ids.length;
  });
  assert.equal(n,1);
  await p.waitForSelector('.ca-tile[data-missing]');
  assert.equal(await p.locator('.ca-tile img,video').count(),0);
  assert.equal(await p.locator('.ca-name').textContent(),'test-12');
  await p.keyboard.press('Escape');
  assert.equal(await p.evaluate(()=>live.size),0);
});

test('media library page supports groups, thumbnail search, queue and pagination', async t=>{
  const p=await browser.newPage({viewport:{width:1432,height:940}});
  t.after(()=>p.close());
  p.setDefaultTimeout(5500);
  await p.goto(preview);
  const colors=['#f7ab96','#93c7c7','#9f8fe6','#f8b4c8','#e8b66b','#b6bde7','#d3a1cf','#81b3d2','#eea579','#98b3b0','#e087ac','#8190ac'];
  const posters=await p.evaluate(colors=>colors.map((color,i)=>{
    const canvas=document.createElement('canvas');
    canvas.width=440;canvas.height=270;
    const ctx=canvas.getContext('2d');
    const grad=ctx.createLinearGradient(0,0,0,270);
    grad.addColorStop(0,color);
    grad.addColorStop(.65,'#ffe6cb');
    grad.addColorStop(1,color);
    ctx.fillStyle=grad;
    ctx.fillRect(0,0,440,270);
    ctx.fillStyle='#fff7dd';
    ctx.beginPath();ctx.arc(68+(i*87)%300,75+(i*13)%55,22+i%3*12,0,Math.PI*2);ctx.fill();
    for(let level=0;level<4;level++){
      ctx.fillStyle=['#58345343','#373b6256','#29234891','#1c1839c9'][level];
      ctx.beginPath();ctx.moveTo(0,270);
      for(let x=0;x<=440;x+=4) ctx.lineTo(x,143+level*29+Math.sin(x/(45+i*4)+level+i)*36+Math.cos(x/25+i)*8);
      ctx.lineTo(440,270);ctx.fill();
    }
    return canvas.toDataURL().split(',')[1];
  }),colors);
  const labels=['日落山谷','海盐与风','紫色黎明','樱花晴空','晚霞','月光群岛','远山薄雾','云端之上','落日余晖','海岸线','粉色黄昏','夜航','星光'];
  for(let i=1;i<=24;i++)labels.push('远方 · '+i);
  const rows=labels.map((name,i)=>{
    const id=String(i+1).padStart(32,'0');
    const src='data:image/png;base64,'+posters[i%12];
    return {name,id:'lib-'+id,source:'Steam',kind:'image',size:6000,poster:src,stream:src};
  });

  const groups=[{name:'日落精选',ids:[rows[4].id,rows[0].id]}];
  await p.evaluate(({rows,groups})=>{Aurora.uninstall();Aurora.install({rows,groups});},{rows,groups});
  await p.locator('.codex-aurora-launch').click();
  const capacity=()=>p.locator('.ca-grid').evaluate(e=>Number(e.dataset.pageSize));
  const initial=await capacity();
  assert.equal(await p.locator('.ca-card').count(),initial);
  await p.getByTitle('下一页',{exact:true}).click();
  assert.equal(await p.locator('.ca-card').count(),Math.min(initial,rows.length-initial));
  const search=p.getByLabel('搜索壁纸');
  await search.fill('山谷');
  assert.equal(await p.locator('.ca-card').count(),1);
  await search.fill('');
  const filter=p.getByLabel('筛选壁纸或播放列表');
  await filter.selectOption('list-0');
  await p.getByTitle('播放当前分组').click();
  assert.equal(await p.locator('.codex-aurora-track').count(),2);
  await filter.selectOption('all');
  await p.getByRole('button',{name:'应用壁纸 樱花晴空'}).click();
  await p.waitForSelector('.codex-aurora-wall img');
  await p.getByRole('button',{name:'收藏壁纸 樱花晴空'}).click();
  await p.getByRole('button',{name:'收藏壁纸 远山薄雾'}).click();
  await p.getByRole('button',{name:'我的收藏'}).click();
  assert.equal(await p.locator('.ca-card').count(),2);
  await p.getByRole('button',{name:'最近播放'}).click();
  assert.deepEqual(await p.locator('.ca-name').allTextContents(),['樱花晴空','晚霞']);
  await p.getByRole('button',{name:'媒体库',exact:true}).click();
  await p.getByTitle('左移一位').last().click();
  const queueNames=()=>p.locator('.codex-aurora-track .codex-aurora-grow').allTextContents();
  assert.deepEqual(await queueNames(),['晚霞','樱花晴空','日落山谷']);
  await p.getByTitle('保存队列为播放列表').click();
  await p.getByLabel('播放列表名称').fill('下班之后');
  await p.getByLabel('播放列表名称').press('Enter');
  assert.equal(await p.locator('.ca-preview canvas').count(),1);
  assert.notEqual(await p.locator('aside').evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
  await p.mouse.move(0,0);
  await p.evaluate(()=>Promise.all([...document.querySelectorAll('.ca-tile img')].map(i=>i.decode())));
  await p.screenshot({path:'dist/workspace.png'});
  await p.getByTitle('查看实际背景').click();
  assert.equal(await p.locator('[data-codex-aurora-view]').count(),0);
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('[data-codex-aurora-view]').count(),1);
  assert.equal(await p.locator('.ca-card').count(),await capacity());
  await p.getByRole('button',{name:'返回会话'}).click();
  assert.equal(await p.locator('.ca-tile').count(),0);
  assert.equal(await p.locator('.codex-aurora-wall img').count(),1);
  const data=await p.evaluate(()=>localStorage.getItem('codex-aurora.collections.v1'));
  assert.ok(!data.includes('http:') && !data.includes('樱花晴空'));
  await p.evaluate(({rows,groups})=>{
    Aurora.uninstall();
    Aurora.install({rows,groups});
  },{rows:[...rows].reverse(),groups});
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.ca-preview canvas');
  await p.waitForSelector('.ca-library[aria-busy=false]');
  assert.deepEqual(await queueNames(),['晚霞','樱花晴空','日落山谷']);
  assert.equal(await p.locator('.ca-playing').textContent(),'樱花晴空');
  await p.getByRole('button',{name:'我的收藏'}).click();
  assert.equal(await p.locator('.ca-card').count(),2);
  await filter.selectOption('mine-下班之后');
  assert.deepEqual(await p.locator('.ca-name').allTextContents(),['晚霞','樱花晴空','日落山谷']);
  await p.getByTitle('置顶播放列表').click();
  assert.ok((await filter.locator('option:checked').textContent()).startsWith('★'));
  await p.getByTitle('重命名播放列表').click();
  await p.getByLabel('修改列表名称').fill('夜景');
  await p.getByLabel('修改列表名称').press('Enter');
  assert.equal(await filter.inputValue(),'mine-夜景');
  await p.getByTitle('右移一位').first().click();
  await p.getByTitle('用队列更新当前列表').click();
  assert.deepEqual(await p.locator('.ca-name').allTextContents(),await queueNames());
  await p.getByTitle('删除自建播放列表').click();
  await p.getByText('确认删除列表',{exact:true}).click();
  assert.equal(await filter.inputValue(),'all');
  assert.equal(await queueNames().then(rows=>rows.length),3);
});

async function launch(t, options = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 }, ...options });
  const errors = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', request => {
    if (/^https?:/.test(request.url())) errors.push('Unexpected network request');
  });
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.addInitScript(() => {
    window.activeURLs = new Set();
    const make = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = file => { const url = make(file); activeURLs.add(url); return url; };
    URL.revokeObjectURL = url => { activeURLs.delete(url); revoke(url); };
  });
  await page.goto(preview);
  await page.locator('.codex-aurora-launch').click();
  await page.waitForSelector('.codex-aurora-panel[open]');
  return page;
}

const add = (page, files) => page.locator('input[type=file]').setInputFiles(files);
const close = page => page.getByRole('button', {name:'返回会话'}).click();

test('preview keeps one live wallpaper behind the sidebar and releases the monitor on return', async t => {
  const p = await launch(t);
  await add(p,[clip]);
  await p.waitForFunction(()=>document.querySelector('body > .codex-aurora-wall video')?.currentTime > .1);
  const video = await p.locator('body > .codex-aurora-wall video').elementHandle();
  assert.equal(await p.locator('.ca-thumbnail').count(),1);
  assert.ok(await p.evaluate(()=>document.documentElement.hasAttribute('data-codex-aurora')));
  assert.equal(await p.locator('video').count(),1);
  await p.getByTitle('暂停视频').click();
  await p.getByLabel('当前视频进度').evaluate(el=>{
    el.value=350;
    el.dispatchEvent(new Event('input'));
  });
  await p.waitForFunction(()=>!document.querySelector('video').seeking);
  const time=await video.evaluate(v=>v.currentTime);
  assert.ok(time>0);
  assert.ok(await p.locator('.ca-preview canvas').evaluate(c=>c.width<=540));
  await close(p);
  assert.ok(await video.evaluate(v=>document.querySelector('body > .codex-aurora-wall video')===v && v.paused));
  assert.equal(await video.evaluate(v=>v.currentTime),time);
  assert.ok(await p.locator('.codex-aurora-stage canvas').evaluate(c=>c.width>540));
  await p.locator('.codex-aurora-launch').click();
  assert.ok(await p.evaluate(()=>document.documentElement.hasAttribute('data-codex-aurora')));
  await p.getByTitle('继续视频').click();
  await p.waitForFunction(v=>!v.paused && v.currentTime!==0,video);
  assert.ok(await video.evaluate(v=>v===document.querySelector('body > .codex-aurora-wall video')));
  assert.equal(await p.evaluate(()=>activeURLs.size),1);
});

test('removing a track preserves saved media until explicit library removal',async t=>{
  const p=await launch(t);
  await add(p,[gif]);
  await p.waitForSelector('[title="取消本地保存"]');
  await p.getByTitle('从列表移除').click();
  assert.equal(await p.locator('.codex-aurora-track').count(),0);
  await p.reload();
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.ca-card');
  assert.equal(await p.locator('.codex-aurora-track').count(),0);
  await p.getByTitle('移除导入项及已保存的副本').click();
  await p.getByText('确认移除',{exact:true}).click();
  await p.waitForSelector('.ca-card',{state:'detached'});
  await p.reload();
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.ca-empty');
  assert.equal(await p.locator('.ca-card').count(),0);
});

test('real video playback, pink palette, split view, HUD, peek, keyboard focus and teardown', async t => {
  const p = await launch(t);
  await add(p, [clip, gif]);
  await p.waitForFunction(() => document.querySelector('video')?.currentTime > .1);
  assert.equal(await p.locator('video').count(), 1);
  assert.equal(await p.locator('.codex-aurora-stage').getAttribute('data-panels'), '3');
  assert.equal(await p.locator('video').evaluate(v => v.muted), false);
  await p.waitForFunction(()=>document.querySelector('video').webkitAudioDecodedByteCount>0);
  assert.equal(await p.locator('.codex-aurora-add').evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(255, 157, 199)');
  const pixels = await p.locator('.codex-aurora-stage canvas').evaluate(canvas => {
    const ctx = canvas.getContext('2d');
    return [1,3,5].map(i => [...ctx.getImageData(i * canvas.width / 6, 150, 1, 1).data]);
  });
  assert.ok(pixels[0][0] > 20);
  assert.deepEqual(pixels[0], pixels[2]);
  await p.screenshot({path:'dist/preview-dark.png'});
  await p.evaluate(() => document.documentElement.dataset.theme = 'light');
  assert.equal(await p.locator('.codex-aurora-add').evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(178, 30, 96)');
  await p.screenshot({path:'dist/preview-light.png'});
  await p.evaluate(() => document.documentElement.dataset.theme = 'dark');
  await close(p);
  await p.keyboard.down('Control');
  await p.keyboard.down('Alt');
  await p.waitForSelector('.codex-aurora-hud:visible');
  await p.keyboard.press('KeyP');
  await p.keyboard.up('Alt');
  await p.keyboard.up('Control');
  assert.ok(await p.locator('.codex-aurora-hud').isVisible());
  await p.keyboard.press('Alt+0');
  const frozen = await p.locator('video').evaluate(v => v.paused && v.currentTime);
  assert.ok(frozen > 0);
  const frame = await p.locator('.codex-aurora-stage canvas').evaluate(c => c.toDataURL());
  await p.waitForTimeout(130);
  assert.equal(await p.locator('video').evaluate(v => v.currentTime), frozen);
  assert.ok(await p.locator('.codex-aurora-stage canvas').evaluate((c, old) => c.toDataURL() === old, frame));
  await p.screenshot({path:'dist/player.png'});
  await p.keyboard.press('Alt+v');
  assert.equal(await p.locator('#root').evaluate(e => getComputedStyle(e).opacity), '0.12');
  assert.equal(await p.locator('.codex-aurora-wall').evaluate(e => getComputedStyle(e).opacity), '1');
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#root').evaluate(e => getComputedStyle(e).opacity), '1');
  await p.locator('textarea').focus();
  await p.keyboard.press('Alt+9');
  await p.keyboard.type('test input');
  assert.equal(await p.locator('textarea').inputValue(), 'test input');
  assert.equal(await p.locator('.codex-aurora-wall').count(), 1);
  await p.locator('textarea').blur();
  await p.setViewportSize({width:690, height:610});
  await p.waitForSelector('.codex-aurora-stage[data-panels="1"]');
  await p.keyboard.press('Alt+9');
  assert.equal(await p.locator('.codex-aurora-wall').count(), 0);
  assert.equal(await p.evaluate(() => activeURLs.size), 0);
  await p.keyboard.press('Alt+9');
  await p.waitForSelector('.codex-aurora-wall');
  assert.ok(await p.evaluate(() => Aurora.install()));
  assert.equal(await p.locator('.codex-aurora-launch').count(), 1);
  assert.ok(await p.evaluate(() => Aurora.uninstall() && Aurora.uninstall()));
  await p.keyboard.press('Alt+a');
  assert.equal(await p.locator('.codex-aurora-ui,.codex-aurora-wall,[data-codex-aurora]').count(), 0);
  assert.equal(await p.evaluate(() => activeURLs.size), 0);
});

test('durable opt-in, list removal and missing cache', async t => {
  const p = await launch(t);
  await add(p, [gif, clip]);
  await p.waitForSelector('.codex-aurora-stage img');
  await p.waitForFunction(() => document.querySelectorAll('[title="取消本地保存"]').length === 2);
  await p.getByTitle('取消本地保存').last().click();
  await p.waitForFunction(() => document.querySelectorAll('[title="取消本地保存"]').length === 1);
  await p.reload();
  await p.waitForSelector('.codex-aurora-stage img');
  assert.equal(await p.locator('.ca-card').count(),0);
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.codex-aurora-stage img');
  assert.equal(await p.locator('.codex-aurora-track').count(), 1);
  await p.getByTitle('从列表移除').click();
  await p.waitForSelector('.codex-aurora-track', {state:'detached'});
  assert.equal(await p.locator('.codex-aurora-wall').count(), 0);
  await p.evaluate(() => localStorage.setItem('codex-aurora.preferences.v1', JSON.stringify({selected:'gone'})));
  await p.reload();
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.codex-aurora-panel[open]');
  assert.equal(await p.locator('.codex-aurora-wall').count(), 0);
});

test('rapid switching, decode failure, reduced motion and restoration', async t => {
  const p = await launch(t, { reducedMotion: 'reduce' });
  await add(p, [clip, {...clip,name:'2.webm'}, {...clip,name:'3.webm'}]);
  await p.evaluate(() => {
    const buttons = document.querySelectorAll('.codex-aurora-track .codex-aurora-grow');
    for (let i = 0; i < 15; i++) buttons[i % 3].click();
  });
  await p.waitForSelector('.codex-aurora-wall');
  await p.waitForFunction(() => document.querySelectorAll('.ca-tile canvas').length === 3);
  assert.equal(await p.evaluate(() => activeURLs.size), 1);
  assert.equal(await p.locator('video').evaluate(v => v.paused), true);
  await add(p, [{name: 'corrupt.webm',mimeType:'video/webm',buffer:Buffer.from('bad')}]);
  await p.locator('.codex-aurora-panel').getByText(/视频无法播放/).waitFor();
  assert.equal(await p.locator('[data-codex-aurora]').count(), 0);
  await p.getByRole('button', {name:'应用壁纸 2.webm'}).click();
  await p.waitForSelector('.codex-aurora-wall');
  assert.equal(await p.locator('video').count(), 1);
  assert.equal(await p.evaluate(() => activeURLs.size), 1);
});

test('rotation, layout, local drag and drop, and the narrow pink panel', async t => {
  const p = await launch(t);
  await p.clock.install();
  await p.evaluate(encoded => {
    const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    const transfer = new DataTransfer();
    for (const name of ['一.gif', '二.gif']) transfer.items.add(new File([bytes], name, {type:'image/gif'}));
    document.querySelector('.codex-aurora-add').dispatchEvent(new DragEvent('drop', {bubbles:true, dataTransfer:transfer}));
  }, gif.buffer.toString('base64'));
  await p.waitForSelector('.codex-aurora-stage img');
  await p.getByLabel('画面布局').selectOption('double');
  assert.equal(await p.locator('.codex-aurora-stage img').count(), 2);
  await p.getByLabel('画面布局').selectOption('contain');
  assert.equal(await p.locator('.codex-aurora-stage img').evaluate(e => e.style.objectFit), 'contain');
  await p.getByLabel('轮播间隔').selectOption('30');
  await p.clock.fastForward(20000);
  const selected = () => p.locator('.codex-aurora-track .codex-aurora-grow[aria-pressed="true"]').textContent();
  assert.equal(await selected(), '一.gif');
  await close(p);
  await p.waitForFunction(() => !document.querySelector('.codex-aurora-launch').hidden);
  await p.clock.fastForward(11000);
  assert.equal(await selected(), '二.gif');
  await p.keyboard.press('Alt+3');
  assert.equal(await selected(), '一.gif');
  await p.keyboard.press('Alt+a');
  await p.setViewportSize({width:320, height:530});
  const panel = await p.locator('.codex-aurora-panel').boundingBox();
  assert.ok(panel.x >= 0 && panel.x + panel.width <= 320 && panel.height <= 530);
  await p.screenshot({ path:'dist/compact.png' });
});

test('hidden page pauses video and resumes without losing the user pause state', async t => {
  const p = await launch(t);
  await add(p, clip);
  await p.waitForFunction(() => document.querySelector('video')?.currentTime > .05);
  await close(p);
  const visibility = hidden => p.evaluate(value => {
    Object.defineProperty(document, 'hidden', {value, configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
    return document.querySelector('video').paused;
  }, hidden);
  assert.equal(await visibility(true), true);
  assert.equal(await visibility(false), false);
  await p.keyboard.press('Alt+0');
  assert.equal(await visibility(true), true);
  assert.equal(await visibility(false), true);
});

test('audio, saved volume, the mirrored sidebar, layouts and remapping survive workspace changes', async t=>{
  const p=await launch(t);
  await add(p,[clip]);
  await p.waitForFunction(()=>document.querySelector('video')?.webkitAudioDecodedByteCount>0);
  const player=p.locator('body > .codex-aurora-wall video');
  const original=await player.elementHandle();
  assert.ok(await original.evaluate(v=>!v.muted && !v.paused));
  await p.getByTitle('关闭视频声音',{exact:true}).click();
  assert.equal(await original.evaluate(v=>v.muted),true);
  await p.getByLabel('视频音量',{exact:true}).evaluate(el=>{el.value=62;el.dispatchEvent(new Event('input'));});
  assert.ok(await original.evaluate(v=>v.volume===.62 && !v.muted));
  await p.waitForSelector('[title="取消本地保存"]');
  assert.ok(await original.evaluate(v=>v.isConnected && !v.paused && document.documentElement.hasAttribute('data-codex-aurora')));
  const layout=p.getByLabel('画面布局',{exact:true});
  for(const mode of ['wings','tile','cover','contain','double','triple','auto']){
    await layout.selectOption(mode);
    if(mode==='wings')assert.equal(await p.locator('.ca-wings-back').count(),1);
    if(mode==='tile')assert.ok(Number(await p.locator('.codex-aurora-stage').getAttribute('data-panels'))>=3);
    assert.equal(await p.locator('video').count(),1);
  }
  await p.getByTitle('设置与热键',{exact:true}).click();
  assert.ok(await original.evaluate(v=>v.isConnected && !v.paused));
  const key=p.getByLabel('切换静音快捷键',{exact:true});
  await key.press('Alt+2');
  assert.equal(await key.getAttribute('aria-invalid'),'true');
  await key.press('Alt+m');
  assert.equal(await key.inputValue(),'Alt+M');
  await p.locator('.ca-config strong').first().click();
  await p.keyboard.press('Alt+m');
  assert.ok(await original.evaluate(v=>v.muted));
  await p.screenshot({path:'dist/settings.png'});
  await p.getByText('English',{exact:true}).click();
  assert.ok(await p.getByText('Playback & appearance',{exact:true}).isVisible());
  await p.getByText('简体中文',{exact:true}).click();
  assert.ok(await p.getByText('播放与外观',{exact:true}).isVisible());
  await p.reload();
  await p.waitForFunction(()=>document.querySelector('video')?.currentTime>.05);
  assert.equal(await p.locator('.ca-card').count(),0);
  assert.ok(await player.evaluate(v=>v.muted && v.volume===.62));
  await p.keyboard.press('Alt+m');
  assert.ok(await player.evaluate(v=>!v.muted && v.volume===.62));
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.ca-preview canvas');
  assert.equal(await p.locator('video').count(),1);
  assert.equal(await p.locator('.codex-aurora-track').count(),1);
});

test('network media rejects invalid URLs and keeps external bookmarks', async t=>{
  const p=await launch(t);
  await p.getByTitle('在线播放',{exact:true}).click();
  const address=p.getByLabel('链接地址');
  await address.fill('javascript:void(0)');
  await p.getByTitle('打开链接').click();
  assert.ok((await p.locator('.ca-browser .ca-hint').textContent()).includes('有效'));
  await address.fill('https://example.org/demo');
  await p.getByTitle('打开链接').click();
  await p.getByTitle('添加书签').click();
  assert.equal(await p.locator('.ca-web-links .codex-aurora-grow:is(button)').count(),1);
  await p.getByTitle('显示最近访问').click();
  assert.equal(await p.locator('.ca-web-links .codex-aurora-grow:is(button)').count(),1);
  assert.equal(await p.locator('iframe').count(),0);
  await p.getByTitle('清空访问记录').click();
  assert.equal(await p.locator('.ca-web-links .codex-aurora-grow:is(button)').count(),0);
  await p.getByTitle('显示书签').click();
  assert.equal(await p.locator('.ca-web-links .codex-aurora-grow:is(button)').count(),1);
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('.codex-aurora-panel[open]').count(),0);
});

test('HUD Aurora button opens the workspace like the launch button',async t=>{
  const p=await launch(t);
  await add(p,[clip]);
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('.codex-aurora-panel[open]').count(),0);
  await p.keyboard.press('Control+Alt+p');
  await p.locator('.codex-aurora-hud').getByTitle('极光炫影').click();
  await p.locator('.codex-aurora-panel[open][data-section=library]').waitFor();
});

test('web player and local wall switch without concurrent playback, Esc returns to the app',async t=>{
  const p=await browser.newPage();
  t.after(()=>p.close());
  p.setDefaultTimeout(4000);
  await p.route('https://media.example.test/**',r=>r.fulfill({contentType:'video/webm',body:clip.buffer}));
  await p.goto(preview);
  await p.locator('.codex-aurora-launch').click();
  await add(p,[clip]);
  await p.waitForFunction(()=>document.querySelector('video')?.currentTime>0);
  await p.getByTitle('在线播放',{exact:true}).click();
  await p.getByLabel('链接地址').fill('https://media.example.test/clip.webm');
  await p.getByTitle('打开链接').click();
  await p.waitForFunction(()=>document.querySelector('.ca-web-player video')?.currentTime>0);
  assert.equal(await p.locator('video').count(),1);
  await p.getByTitle('设为背景').click();
  assert.equal(await p.locator('body > .ca-web-wall video').count(),1);
  await p.keyboard.press('Alt+w');
  assert.equal(await p.locator('[data-ca-web-full]').count(),1);
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('[data-ca-web-full]').count(),0);
  await p.keyboard.press('Alt+b');
  await p.waitForFunction(()=>document.querySelector('.codex-aurora-wall video')?.currentTime>0);
  assert.equal(await p.locator('video').count(),1);
  assert.equal(await p.locator('.ca-web-wall').count(),0);
  await p.evaluate(()=>Aurora.uninstall());
  assert.equal(await p.locator('[data-ca-web],.codex-aurora-ui,video').count(),0);
});

test('card context menu reveals linked files through the launcher and disables it for imports',async t=>{
  const p=await launch(t);
  await p.evaluate(encoded=>{
    Aurora.uninstall();
    Aurora.install('desktop');
    const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
    window.linkedSource=new File([bytes],'test.webm',{type:'video/webm'});
    const bridge=window[Symbol.for('codex-aurora.desktop')].bridge;
    const id='lib-'+('b'.repeat(32));
    window.revealed=[];
    bridge.scan=async()=>({rows:[]});
    bridge.link=async()=>({rows:[{id,source:'Linked',name:'test.webm',kind:'video',poster:false}]});
    bridge.file=async key=>key===id?linkedSource:null;
    bridge.reveal=async key=>{revealed.push(key);return {revealed:false};};
  },clip.buffer.toString('base64'));
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.ca-library[aria-busy=false]');
  await p.getByTitle('关联本地文件').click();
  await p.waitForSelector('.ca-card');
  await p.locator('.ca-card').first().click({button:'right'});
  const reveal=p.locator('.ca-menu').getByTitle('打开所在文件夹');
  assert.ok(await reveal.isEnabled());
  await reveal.click();
  assert.ok(await p.locator('.ca-menu').isHidden());
  assert.deepEqual(await p.evaluate(()=>revealed),['lib-'+'b'.repeat(32)]);
  await p.waitForFunction(()=>document.body.textContent.includes('找不到原文件'));
  await add(p,clip);
  await p.locator('.ca-card',{hasText:'桃色轨道.webm'}).click({button:'right'});
  assert.ok(await p.locator('.ca-menu').getByTitle('打开所在文件夹').isDisabled());
  await p.locator('.ca-menu').getByTitle('收藏壁纸').click();
  assert.ok(await p.locator('.ca-menu').isHidden());
});

test('linked media can be added, previewed without a poster and unlinked without deleting the source',async t=>{
  const p=await launch(t);
  await p.evaluate(encoded=>{
    Aurora.uninstall();
    Aurora.install('desktop');
    const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
    window.linkedSource=new File([bytes],'test.webm',{type:'video/webm'});
    const bridge=window[Symbol.for('codex-aurora.desktop')].bridge;
    const id='lib-'+('a'.repeat(32));
    bridge.scan=async()=>({rows:[]});
    bridge.link=async()=>({rows:[{id,source:'Linked',name:'test.webm',kind:'video',poster:false}]});
    bridge.unlink=async key=>key===id?{rows:[]}:null;
    bridge.file=async key=>key===id?linkedSource:null;
  },clip.buffer.toString('base64'));
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.ca-library[aria-busy=false]');
  await p.getByTitle('关联本地文件').click();
  await p.waitForSelector('.ca-tile canvas');
  await p.locator('.ca-apply').first().click();
  await p.waitForFunction(()=>document.querySelector('video')?.currentTime>0);
  await p.locator('.ca-card').hover();
  await p.getByTitle('取消文件关联').click();
  await p.getByTitle('取消文件关联').click();
  assert.equal(await p.locator('.ca-card,video').count(),0);
  assert.equal(await p.evaluate(()=>linkedSource.size),clip.buffer.length);
  assert.equal(await p.evaluate(()=>activeURLs.size),0);
});

test('desktop cold start restores one saved wallpaper, survives a quick panel toggle, temporary imports and occlusion',async t=>{
  const p=await browser.newPage({viewport:{width:1280,height:760}});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  t.after(async()=>{await p.close();assert.deepEqual(errors,[]);});
  p.setDefaultTimeout(5000);
  const id='lib-'+'a1'.repeat(16);
  const row={id,name:'saved.webm',kind:'video',source:'Steam',poster:false};
  await p.goto(preview);
  await p.evaluate(id=>{
    Aurora.uninstall();
    localStorage.setItem('codex-aurora.preferences.v1',JSON.stringify({selected:id,enabled:true,resume:true,volume:30,muted:true}));
    Aurora.install('desktop');
    window.bridge=window[Symbol.for('codex-aurora.desktop')].bridge;
  },id);
  const resume=await p.evaluate(()=>bridge.next());
  assert.equal(resume.kind,'resume');
  assert.deepEqual(resume.ids,[id]);
  await p.locator('.codex-aurora-launch').click();
  await p.keyboard.press('Escape');
  await p.evaluate(({seq,row})=>bridge.finish(seq,{rows:[row],groups:[]}),{seq:resume.seq,row});
  const media=await p.evaluate(()=>bridge.next());
  assert.equal(media.kind,'media');
  assert.deepEqual(media.ids,[id]);
  await p.evaluate(({seq,id,encoded})=>{
    const input=bridge.input(seq);
    const data=new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],'saved.webm',{type:'video/webm'}));
    input.files=data.files;
    bridge.finish(seq,[id]);
  },{seq:media.seq,id,encoded:clip.buffer.toString('base64')});
  await p.waitForFunction(()=>document.querySelector('.codex-aurora-wall video')?.currentTime>.05);
  assert.equal(await p.locator('.ca-card,.codex-aurora-panel[open]').count(),0);
  const events=await p.evaluate(()=>bridge.takeEvents());
  for(const code of ['config-read','resume-on','enabled','selection-present','resume-start','match-Steam','video-ready'])
    assert.ok(events.includes(code),code);
  // Chromium reports a covered window as hidden. Only the launcher's window state may pause.
  const paused=minimized=>p.evaluate(value=>{
    Object.defineProperty(document,'hidden',{value:true,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
    bridge.setHidden(value);
    return document.querySelector('.codex-aurora-wall video').paused;
  },minimized);
  await p.evaluate(()=>bridge.takeEvents());
  assert.equal(await paused(false),false);
  assert.ok(!(await p.evaluate(()=>bridge.takeEvents())).some(code=>code.startsWith('hold-')));
  assert.equal(await paused(true),true);
  assert.deepEqual((await p.evaluate(()=>bridge.takeEvents())).filter(code=>code.startsWith('hold-')),['hold-minimized']);
  assert.equal(await paused(false),false);
  assert.deepEqual((await p.evaluate(()=>bridge.takeEvents())).filter(code=>code.startsWith('hold-')),['hold-none']);
  await p.evaluate(()=>{
    Object.defineProperty(document,'hidden',{value:false,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await p.locator('.codex-aurora-launch').click();
  const scan=await p.evaluate(()=>bridge.next());
  assert.equal(scan.kind,'catalog');
  await p.evaluate(({seq,row})=>bridge.finish(seq,{rows:[row],groups:[]}),{seq:scan.seq,row});
  await p.waitForSelector('.ca-library[aria-busy=false]');
  await add(p,gif);
  await p.waitForSelector('.codex-aurora-stage img');
  await p.waitForSelector('[title="取消本地保存"]');
  assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('codex-aurora.preferences.v1')).selected),
    await p.locator('.ca-card').first().getAttribute('data-id'));
  await p.evaluate(()=>Aurora.uninstall());
});

test('wallpaper removes the host transcript fades under the header and around the composer, and restores them when off',async t=>{
  const p=await launch(t);
  await p.evaluate(()=>{
    const host=document.createElement('style');
    host.textContent=`[data-app-shell-fade]{position:absolute;inset:0 0 auto;height:44px;background-image:linear-gradient(#181818,transparent)}
      .qa-footer{position:relative}.qa-footer:has([data-thread-composer-backdrop] [data-composer-body])::before{content:"";position:absolute;inset:50% 0 0;background:linear-gradient(transparent,#181818)}
      .qa-footer:has([data-thread-composer-backdrop] [data-composer-body])::after{content:"";position:absolute;inset:100% 0 0;background:#181818}`;
    document.head.append(host);
    // Outside <main>: the open library hides the native page content on its own.
    document.body.insertAdjacentHTML('beforeend','<div data-app-shell-fade></div><div class="thread-scroll-container"><div class="qa-footer"><div data-thread-composer-backdrop><div data-composer-body></div></div></div></div>');
  });
  const read=()=>p.evaluate(()=>{
    const footer=document.querySelector('.qa-footer');
    return [getComputedStyle(document.querySelector('[data-app-shell-fade]')).display,
      getComputedStyle(footer,'::before').backgroundImage==='none',getComputedStyle(footer,'::after').backgroundColor];
  });
  assert.deepEqual(await read(),['block',false,'rgb(24, 24, 24)']);
  await add(p,gif);
  await p.waitForSelector('.codex-aurora-stage img');
  assert.deepEqual(await read(),['none',true,'rgba(0, 0, 0, 0)']);
  await close(p);
  await p.keyboard.press('Alt+9');
  await p.waitForSelector('.codex-aurora-wall',{state:'detached'});
  assert.deepEqual(await read(),['block',false,'rgb(24, 24, 24)']);
});

test('v053 groups by origin, keeps mirrored Steam lists, searches original names and remembers library order', async t=>{
  const p=await launch(t);
  await p.evaluate(()=>{
    Aurora.uninstall();
    const stream=document.createElement('canvas').toDataURL();
    const rows=['Aurora','Steam','Steam'].map((source,i)=>({id:'lib-'+String(i).repeat(32),
      name:['晨','午','夜'][i],original:i===0?'dawn.png':'',kind:'image',source,stream,poster:stream}));
    const groups=['Aurora','Steam'].map((source,i)=>({name:'精选',source,ids:[rows[i].id]}));
    window.fixture={rows,groups};
    Aurora.install(fixture);
  });
  const enter=()=>p.locator('.codex-aurora-launch').click();
  await enter();
  const filter=p.getByLabel('筛选壁纸或播放列表');
  assert.deepEqual(await filter.locator('optgroup:not([hidden])').evaluateAll(nodes=>nodes.map(n=>n.label)),['AGY 播放列表','Steam 播放列表']);
  const names=()=>p.locator('.ca-name').allTextContents();
  await filter.selectOption('aurora');
  assert.deepEqual(await names(),['晨']);
  await p.getByLabel('搜索壁纸').fill('DAWN');
  assert.deepEqual(await names(),['晨']);
  await p.getByLabel('搜索壁纸').fill('');
  await filter.selectOption('all');
  await p.getByTitle('调整媒体顺序').click();
  await p.getByTitle('向后移动').first().click();
  assert.deepEqual(await names(),['午','晨','夜']);
  await p.evaluate(()=>{Aurora.uninstall();Aurora.install(fixture);});
  await enter();
  await p.waitForSelector('.ca-library[aria-busy=false] .ca-card');
  assert.deepEqual(await names(),['午','晨','夜']);
  await p.locator('.ca-enqueue').last().click();
  await filter.selectOption('queue');
  assert.deepEqual(await names(),['夜']);
  await p.locator('.ca-enqueue').click();
  assert.equal(await p.locator('.ca-card').count(),0);
});

test('v053 samples unplayed imports, both rate controls agree and peek works without a pinned HUD',async t=>{
  const p=await launch(t);
  await add(p,[clip,{...clip,name:'second.webm'}]);
  const rate=p.getByLabel('视频倍速');
  assert.deepEqual(await rate.locator('option').evaluateAll(nodes=>nodes.map(n=>Number(n.value))),[.25,.5,.75,1,1.25,1.5,1.75,2]);
  await rate.selectOption('0.25');
  await p.waitForFunction(()=>document.querySelectorAll('.ca-tile canvas').length===2);
  assert.deepEqual(await p.evaluate(()=>[...document.querySelectorAll('.ca-tile canvas')].map(c=>{
    const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
    for(let i=3;i<d.length;i+=4)if(d[i]>0)return true;
    return false;
  })),[true,true]);
  await p.waitForFunction(()=>document.querySelector('video')?.playbackRate===.25);
  await p.getByTitle('打开悬浮播放器').click();
  assert.equal(await p.getByLabel('播放速度').inputValue(),'0.25');
  await p.getByLabel('播放速度').selectOption('1.75');
  await p.locator('.codex-aurora-hud [title^=固定]').click();
  await p.keyboard.press('Alt+v');
  assert.ok(await p.locator('.codex-aurora-hud').isHidden());
  const paused=()=>p.locator('video').evaluate(v=>v.paused);
  await p.keyboard.press('Space');
  assert.ok(await paused());
  await p.keyboard.press('Space');
  assert.equal(await paused(),false);
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('video').evaluate(v=>v.playbackRate),1.75);
  assert.equal(await p.evaluate(()=>activeURLs.size),1);
});

test('v053 image countdown, paused resize, single selection, clear recent and queue are independent',async t=>{
  const p=await launch(t);
  await p.clock.install();
  await add(p,[gif,{...gif,name:'second.gif'}]);
  await p.waitForSelector('.codex-aurora-wall img');
  await p.getByLabel('画面布局').selectOption('triple');
  await p.getByLabel('轮播间隔').selectOption('30');
  await close(p);
  await p.keyboard.press('Control+Alt+p');
  const bar=p.locator('.codex-aurora-hud progress');
  assert.equal(await bar.count(),1);
  await p.clock.fastForward(10000);
  assert.equal(await bar.evaluate(b=>[b.max,b.value].join('/')),'30/10');
  await p.keyboard.press('Space');
  await p.setViewportSize({width:590,height:680});
  await p.waitForFunction(()=>document.querySelectorAll('.ca-still').length===1);
  await p.clock.fastForward(10000);
  assert.equal(await bar.evaluate(b=>b.value),20);
  await p.clock.fastForward(11000);
  assert.equal(await p.locator('.codex-aurora-hud b').textContent(),'second.gif');
  await p.waitForFunction(()=>!document.querySelector('.ca-still'));
  await p.keyboard.press('Alt+a');
  await p.locator('.ca-apply').first().click();
  assert.equal(await p.getByLabel('轮播间隔').inputValue(),'0');
  await p.getByTitle('最近播放',{exact:true}).click();
  await p.getByTitle('清空最近播放').click();
  assert.equal(await p.locator('.ca-card').count(),0);
  assert.equal(await p.locator('.codex-aurora-track').count(),2);
  await p.getByTitle('清空播放队列').click();
  assert.equal(await p.locator('.codex-aurora-track').count(),0);
  assert.equal(await p.locator('.codex-aurora-wall').count(),1);
});

test('v053 web bookmark metadata survives reload, resume is explicit and direct video uses HUD',async t=>{
  const p=await browser.newPage();
  t.after(()=>p.close());
  p.setDefaultTimeout(4000);
  let loads=0;
  await p.route('https://media.example.test/**',r=>{loads++;return r.fulfill({contentType:'video/webm',body:clip.buffer});});
  await p.goto(preview);
  await p.evaluate(()=>localStorage.setItem('codex-aurora.web.v1',JSON.stringify({favorites:['https://example.org/first'],history:[]})));
  await p.reload();
  const enter=async()=>{
    await p.locator('.codex-aurora-launch').click();
    await p.getByTitle('在线播放',{exact:true}).click();
  };
  await enter();
  await p.getByLabel('链接地址').fill('https://media.example.test/clip.webm');
  await p.getByTitle('打开链接').click();
  await p.getByTitle('添加书签').click();
  await p.getByTitle('显示书签').click();
  assert.equal(await p.getByTitle('置顶书签').count(),2);
  await p.getByTitle('置顶书签').last().click();
  await p.getByTitle('重命名书签').first().click();
  await p.getByLabel('书签名称').fill('清晨');
  await p.getByLabel('书签名称').press('Enter');
  await p.waitForFunction(()=>document.querySelector('.ca-web-player video')?.readyState>=2);
  await p.reload();
  const saved=loads;
  await enter();
  assert.equal(loads,saved);
  assert.equal(await p.locator('.ca-web-links .ca-web-title').first().textContent(),'清晨');
  await p.getByTitle('继续上次媒体').click();
  await p.getByTitle('重新加载媒体').click();
  await p.waitForFunction(()=>document.querySelector('.ca-web-player video')?.currentTime>0);
  await p.getByTitle('设为背景').click();
  await p.keyboard.press('Control+Alt+p');
  assert.ok(await p.locator('.codex-aurora-hud').isVisible());
  assert.ok(await p.getByLabel('播放器布局').isHidden());
  await p.keyboard.press('Space');
  assert.ok(await p.locator('.ca-web-player video').evaluate(v=>v.paused));
  await p.getByLabel('播放速度').selectOption('1.75');
  assert.equal(await p.locator('.ca-web-player video').evaluate(v=>v.playbackRate),1.75);
  await p.keyboard.press('Alt+b');
  assert.equal(await p.locator('.ca-web-player,video').count(),0);
});

test('v053 sync keeps missing favorites and lists, explicit unlink forgets the association', async t=>{
  const p=await launch(t);
  await p.evaluate(()=>{
    Aurora.uninstall();
    const id='lib-'+'5'.repeat(32);
    localStorage.setItem('codex-aurora.collections.v1',JSON.stringify({favorites:[id],queue:[id],groups:[{title:'一',members:[id]}]}));
    Aurora.install('desktop');
    const b=window[Symbol.for('codex-aurora.desktop')].bridge;
    b.scan=async()=>({rows:[{id,source:'Linked',kind:'image',name:'测试'}]});
    b.unlink=async()=>({rows:[]});
    window.markMissing=()=>b.scan=async()=>({rows:[],missing:1,missingLinks:[{id,name:'测试'}]});
  });
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.ca-library[aria-busy=false]');
  await p.evaluate(()=>{markMissing();});
  await p.getByTitle('刷新 AGY 与 Steam 媒体库').click();
  const saved=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('codex-aurora.collections.v1')));
  assert.equal((await saved()).favorites.length,1);
  assert.equal((await saved()).groups.length,1);
  assert.equal((await saved()).queue.length,1);
  await p.getByTitle('设置与热键',{exact:true}).click();
  const remove=p.getByTitle('取消失效关联');
  await remove.click();
  await remove.click();
  await p.waitForFunction(()=>!document.querySelector('.ca-missing button'));
  assert.equal((await saved()).groups.length,0);
  assert.equal((await saved()).queue.length,0);
  assert.equal((await saved()).favorites.length,0);
});

test('v053 shuffle back and forward survive a lazy catalog scan without replacing the current player',async t=>{
  const p=await launch(t);
  await p.evaluate(()=>{
    Aurora.uninstall();
    const stream=document.createElement('canvas').toDataURL();
    const rows=['晨','午','夜'].map((name,i)=>({id:'lib-'+String(i).repeat(32),name,kind:'image',source:'Aurora',stream}));
    const queue=rows.map(r=>r.id);
    localStorage.setItem('codex-aurora.collections.v1',JSON.stringify({queue}));
    localStorage.setItem('codex-aurora.preferences.v1',JSON.stringify({selected:queue[0],shuffle:true}));
    Math.random=()=>.9;
    Aurora.install({rows});
  });
  await p.waitForSelector('.codex-aurora-wall img');
  await p.keyboard.press('Alt+2');
  await p.waitForFunction(()=>document.querySelector('.codex-aurora-hud b').textContent==='夜');
  const before=await p.locator('.codex-aurora-wall img').first().elementHandle();
  await p.keyboard.press('Alt+a');
  await p.waitForSelector('.ca-library[aria-busy=false]');
  assert.ok(await before.evaluate(node=>node.isConnected));
  assert.equal(await p.locator('.codex-aurora-track').count(),3);
  await close(p);
  await p.keyboard.press('Alt+3');
  assert.equal(await p.locator('.codex-aurora-hud b').textContent(),'晨');
  await p.evaluate(()=>Math.random=()=>0);
  await p.keyboard.press('Alt+2');
  assert.equal(await p.locator('.codex-aurora-hud b').textContent(),'夜');
});

test('v053 remapped chords win over seek and unbound arrows stay unbound',async t=>{
  const p=await launch(t);
  await add(p,clip);
  await p.waitForSelector('video',{state:'attached'});
  await p.getByTitle('设置与热键',{exact:true}).click();
  await p.getByLabel('透视预览快捷键').press('Control+Alt+Shift+ArrowRight');
  await p.getByLabel('快退 10 秒快捷键').press('Backspace');
  await close(p);
  await p.keyboard.press('Control+Alt+Shift+ArrowRight');
  assert.ok(await p.locator('html[data-codex-aurora-peek]').count());
  await p.keyboard.press('Escape');
  await p.keyboard.press('Alt+0');
  await p.locator('video').evaluate(v=>v.currentTime=.45);
  await p.keyboard.press('Control+Alt+ArrowLeft');
  assert.ok(await p.locator('video').evaluate(v=>v.currentTime>.4));
});

test('v054 blocked frames and old bookmarks cannot replace or pause the playing wallpaper',async t=>{
  const p=await browser.newPage();
  t.after(()=>p.close());
  p.setDefaultTimeout(4000);
  let requests=0;
  await p.route('https://**/*',route=>{requests++;return route.abort();});
  await p.goto(preview);
  await p.evaluate(()=>{
    const policy=document.createElement('meta');
    policy.httpEquiv='Content-Security-Policy';
    policy.content="frame-src 'none'";
    document.head.append(policy);
    const url='https://www.youtube.com/embed/abc12345678';
    localStorage.setItem('codex-aurora.web.v1',JSON.stringify({favorites:[url],history:[url]}));
    localStorage.setItem('codex-aurora.preferences.v1',JSON.stringify({smartEmbed:true}));
    Aurora.uninstall(); Aurora.install();
  });
  await p.locator('.codex-aurora-launch').click();
  await add(p,clip);
  await p.waitForFunction(()=>document.querySelector('.codex-aurora-wall video')?.currentTime>0);
  const original=await p.locator('.codex-aurora-wall video').elementHandle();
  await p.locator('[data-tab=web]').click();
  await p.locator('.ca-web-links button.codex-aurora-grow').first().click();
  assert.equal(await p.locator('iframe,webview,.ca-web-player').count(),0);
  assert.equal(await p.locator('[data-preference=smartEmbed]').count(),0);
  assert.equal(await p.locator('.ca-browser .ca-link').count(),0);
  assert.equal(await p.getByTitle('继续上次媒体').count(),1);
  assert.ok(await p.getByTitle('继续上次媒体').isHidden());
  assert.ok(await original.evaluate(v=>v.isConnected && !v.paused));
  await p.locator('.ca-address input').fill('https://vimeo.com/123');
  await p.locator('.ca-address input').press('Enter');
  assert.ok(await original.evaluate(v=>v.isConnected && !v.paused));
  assert.equal(await p.locator('iframe,webview,.ca-web-player').count(),0);
  assert.equal(requests,0);
});

test('v054 a web page disguised as a media URL never replaces the live local decoder',async t=>{
  const p=await browser.newPage();
  t.after(()=>p.close());
  p.setDefaultTimeout(4000);
  await p.route('https://media.example.test/**',r=>r.fulfill({contentType:'text/html',body:'<p>No media</p>'}));
  await p.goto(preview);
  await p.locator('.codex-aurora-launch').click();
  await add(p,clip);
  await p.waitForFunction(()=>document.querySelector('.codex-aurora-wall video')?.currentTime>0);
  const original=await p.locator('.codex-aurora-wall video').elementHandle();
  await p.locator('[data-tab=web]').click();
  await p.locator('.ca-address input').fill('https://media.example.test/none.mp4');
  await p.locator('.ca-address input').press('Enter');
  await p.waitForFunction(()=>document.querySelector('.ca-browser .ca-hint')?.textContent.includes('无法'));
  assert.ok(await original.evaluate(v=>v.isConnected && !v.paused));
  assert.equal(await p.locator('.ca-web-player').count(),0);
  assert.ok(await p.locator('.ca-web-dock').isHidden());
});

async function desktopWeb(t) {
  const p=await launch(t);
  await p.evaluate(()=>{
    Aurora.uninstall();
    Aurora.install('desktop');
    const bridge=window[Symbol.for('codex-aurora.desktop')].bridge;
    bridge.scan=async()=>({rows:[]});
    window.requests=[];
    const sample=document.createElement('canvas');
    sample.width=32; sample.height=18;
    const frame=sample.toDataURL('image/jpeg').split(',')[1];
    (async()=>{
      while(true){
        const job=await bridge.next();
        if(!job)break;
        if(job.kind==='idle')continue;
        if(job.kind!=='guest'){bridge.finish(job.seq,{});continue;}
        const cmd=job.guest;
        requests.push(cmd);
        if(cmd.op==='toggle' && window.guestMedia)guestMedia.paused=!guestMedia.paused;
        bridge.finish(job.seq,{ready:!window.holdNavigation,blocked:window.blocked, error:window.failGuest,escape:window.escapeGuest,url:window.guestURL,tabs:window.guestTabs,
          media:cmd.mode==='wall'?window.guestMedia:null,
          frame:cmd.mode==='wall'?frame:null});
        window.escapeGuest=false;
      }
    })();
  });
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.ca-library[aria-busy=false]');
  await p.locator('[data-tab=web]').click();
  await p.getByLabel('链接地址').fill('https://example.org/watch');
  return p;
}

test('popup tabs show in a strip, switch and close through the launcher',async t=>{
  const p=await desktopWeb(t);
  await p.getByTitle('打开链接').click();
  await p.waitForSelector('.ca-web-player');
  assert.ok(await p.locator('.ca-web-tabbar').isHidden());
  await p.evaluate(()=>window.guestTabs=[{id:1,title:'MissAV',active:true},{id:2,title:'Ad',active:false}]);
  await p.waitForFunction(()=>document.querySelectorAll('.ca-web-tab').length===2);
  await p.getByTitle('Ad',{exact:true}).click();
  await p.waitForFunction(()=>requests.some(r=>r.op==='tab'&&r.value===2));
  await p.getByTitle('关闭标签页 Ad').click();
  await p.waitForFunction(()=>requests.some(r=>r.op==='close-tab'&&r.value===2));
  await p.evaluate(()=>window.guestTabs=[{id:1,title:'MissAV',active:true}]);
  await p.waitForFunction(()=>document.querySelector('.ca-web-tabbar').hidden);
});

test('address bar follows in-page navigation but not while typing',async t=>{
  const p=await desktopWeb(t);
  const address=p.getByLabel('链接地址');
  await p.getByTitle('打开链接').click();
  await p.waitForSelector('.ca-web-player');
  await p.evaluate(()=>window.guestURL='https://example.org/next?id=2');
  await p.waitForFunction(()=>document.querySelector('.ca-address input').value==='https://example.org/next?id=2');
  await address.focus();
  await address.fill('typing');
  await p.evaluate(()=>window.guestURL='https://example.org/third');
  await p.waitForTimeout(300);
  assert.equal(await address.inputValue(),'typing');
  await p.evaluate(()=>window.guestURL='javascript:alert(1)');
  await p.getByTitle('网页后退').focus();
  await p.waitForTimeout(300);
  assert.equal(await address.inputValue(),'typing');
});

test('v055 desktop guest opens once, needs explicit sharing, returns from full view and releases',async t=>{
  const p=await desktopWeb(t);
  await p.getByTitle('打开链接').click();
  await p.waitForFunction(()=>requests.some(r=>r.op==='open'&&r.url==='https://example.org/watch'),null,{timeout:2000});
  await p.getByTitle('媒体全屏交互').click();
  await p.waitForFunction(()=>requests.at(-1)?.mode==='full');
  await p.evaluate(()=>window.escapeGuest=true);
  await p.waitForFunction(()=>requests.at(-1)?.mode==='dock');
  assert.equal(await p.evaluate(()=>requests.some(r=>r.mode==='wall')),false);
  await p.getByTitle('设为背景').click();
  await p.waitForFunction(()=>document.querySelector('.ca-web-wall canvas')?.width===32);
  assert.equal(await p.locator('iframe,webview').count(),0);
  await p.locator('.codex-aurora-launch').click();
  await p.locator('[data-tab=web]').click();
  await p.waitForFunction(()=>requests.at(-1)?.mode==='dock');
  await p.getByTitle('停止在线播放').click();
  await p.waitForFunction(()=>requests.at(-1)?.op==='stop');
  assert.equal(await p.evaluate(()=>requests.filter(r=>r.op==='open').length),1);
  assert.equal(await p.locator('.ca-web-player,[data-ca-web]').count(),0);
});

test('v055 failed native navigation leaves the local decoder running',async t=>{
  const p=await desktopWeb(t);
  await p.locator('[data-tab=library]').click();
  await add(p,clip);
  await p.waitForFunction(()=>document.querySelector('.codex-aurora-wall video')?.currentTime>0);
  const original=await p.locator('.codex-aurora-wall video').elementHandle();
  await p.locator('[data-tab=web]').click();
  await p.evaluate(()=>window.failGuest='navigation');
  await p.getByTitle('打开链接').click();
  await p.waitForFunction(()=>requests.at(-1)?.op==='stop',null,{timeout:2000});
  assert.ok(await original.evaluate(v=>v.isConnected && !v.paused));
  assert.match(await p.locator('.ca-browser .ca-hint').textContent(),/失败/);
});

test('v058 guest sound defaults on and the HUD owns mute control',async t=>{
  const p=await desktopWeb(t);
  await p.getByTitle('打开链接').click();
  await p.waitForFunction(()=>requests.some(r=>r.op==='open'),null,{timeout:2000});
  assert.equal(await p.evaluate(()=>requests.find(r=>r.op==='open').muted),false);
  assert.equal(await p.getByTitle('网页静音').count(),0);
  await p.getByTitle('设为背景').click();
  await p.waitForFunction(()=>requests.at(-1)?.mode==='wall');
  await p.keyboard.press('Control+Alt+p');
  await p.getByTitle('静音').click();
  await p.waitForFunction(()=>requests.at(-1)?.muted===true);
});

async function nativeSurfaces(t) {
  const p=await launch(t);
  await p.evaluate(()=>{
    const css=document.createElement('style');
    css.textContent=`
      .qa-host .solid,.qa-host .sticky::before {background-color:rgb(24 24 24)}
      .qa-host .sticky::before {content:""}
      .qa-host button {background:rgb(14 100 180)}
    `;
    document.head.append(css);
    document.body.insertAdjacentHTML('beforeend',`<div class="qa-host">
      <div data-settings-panel><div id="settings" class="solid electron:bg-surface"></div></div>
      <div data-app-shell-tabs><div id="tab" class="solid bg-[var(--app-shell-panel-background,var(--color-surface))]">
        <div data-app-shell-tab-panel-controller><div data-new-tab-scroll-root></div></div>
      </div></div>
      <div data-code-block id="code" class="solid"><div data-markdown-copy class="sticky solid" id="codeTitle"></div></div>
      <div data-summary-panel-variant id="summary" class="solid bg-surface-elevated-secondary">
        <div><header class="solid sticky bg-surface-elevated-secondary" id="summaryTitle"></header></div>
      </div>
      <div role="alertdialog" id="balance" class="codex-dialog solid"><button id="confirm"></button></div>
      <div role="dialog" aria-modal="true" class="solid bg-surface-elevated-secondary" id="modal"><div class="solid bg-surface" id="sheet"></div></div>
      <div data-thread-composer-backdrop><div role="alert" class="solid bg-callout-surface" id="notice"></div></div>
      <div class="solid bg-surface" id="other"></div>
    </div>`);
  });
  return p;
}

test('v056 wallpaper reveals the settings and tab backing layers and restores their original colors',async t=>{
  const p=await nativeSurfaces(t);
  const colors=()=>p.evaluate(()=>['settings','tab','code','codeTitle','summary','summaryTitle','other']
    .map(id=>getComputedStyle(document.getElementById(id)).backgroundColor));
  const before=await colors();
  await add(p,gif);
  await p.waitForSelector('.codex-aurora-stage img');
  const dark=await colors();
  assert.ok(dark.slice(0,6).every(c=>c.startsWith('rgba(')));
  assert.equal(dark[6],before[6]);
  assert.equal(await p.evaluate(()=>getComputedStyle(document.querySelector('#summaryTitle'),'::before').backgroundColor),'rgba(0, 0, 0, 0)');
  await p.evaluate(()=>document.documentElement.dataset.theme='light');
  const light=await colors();
  assert.ok(light.slice(0,6).every((c,i)=>c!==dark[i]&&c.startsWith('rgba(')));
  await close(p);
  await p.keyboard.press('Alt+9');
  assert.deepEqual(await colors(),before);
});

test('v056 neutral dialogs and composer alerts retain legible surfaces and untouched controls in smooth mode',async t=>{
  const p=await nativeSurfaces(t);
  await add(p,clip);
  await p.waitForFunction(()=>document.querySelector('.codex-aurora-wall video')?.readyState>=2 && document.documentElement.hasAttribute('data-codex-aurora-smooth'));
  const read=()=>p.evaluate(()=>['balance','modal','notice','confirm','settings'].map(id=>{
    const s=getComputedStyle(document.getElementById(id));
    return [s.backgroundColor,s.opacity,s.backdropFilter];
  }));
  const values=await read();
  for(const [color,opacity] of values.slice(0,3)){
    assert.match(color,/^rgba\(/);
    assert.ok(parseFloat(color.split(',').at(-1))>=.65);
    assert.equal(opacity,'1');
  }
  assert.equal(await p.locator('#sheet').evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)');
  assert.equal(values[3][0],'rgb(14, 100, 180)');
  assert.equal(values[4][2],'none');
  await p.evaluate(()=>Aurora.uninstall());
  assert.ok((await read()).slice(0,3).every(([color])=>color==='rgb(24, 24, 24)'));
});

test('v057 individual audio and picture settings survive switching, saving, cold restore and reset',async t=>{
  const p=await launch(t);
  await add(p,[clip,{...clip,name:'second.webm'}]);
  await p.waitForFunction(()=>document.querySelectorAll('[title="取消本地保存"]').length===2);
  const tracks=p.locator('.codex-aurora-track .codex-aurora-grow');
  const volume=async n=>p.getByLabel('视频音量',{exact:true}).evaluate((el,n)=>{el.value=n;el.dispatchEvent(new Event('input'));},n);
  const values=async()=>{
    await p.waitForFunction(()=>document.querySelector('.codex-aurora-wall video')?.readyState>=2);
    return p.locator('.codex-aurora-wall video').evaluate(v=>[v.volume,v.playbackRate,v.muted]);
  };
  await values();
  await volume(13);
  await p.getByLabel('视频倍速').selectOption('1.75');
  await p.getByLabel('画面布局').selectOption('contain');
  await tracks.nth(1).click();
  assert.deepEqual(await values(),[.35,1,false]);
  assert.equal(await p.getByLabel('画面布局').inputValue(),'auto');
  await volume(76);
  await p.getByTitle('关闭视频声音').click();
  await tracks.first().click();
  assert.deepEqual(await values(),[.13,1.75,false]);
  await p.waitForFunction(()=>document.querySelectorAll('[title="取消本地保存"]').length===2);
  await p.reload();
  assert.deepEqual((await values()).slice(0,2),[.13,1.75]);
  assert.equal(await p.locator('.ca-card').count(),0);
  await p.locator('.codex-aurora-launch').click();
  await p.waitForFunction(()=>document.querySelectorAll('.codex-aurora-track').length===2);
  assert.equal(await p.getByLabel('画面布局').inputValue(),'contain');
  await p.getByTitle('重置当前壁纸').click();
  assert.deepEqual(await values(),[.35,1,false]);
  await tracks.last().click();
  assert.deepEqual(await values(),[.76,1,true]);
});

test('v057 library separates item controls from global settings and keeps a scrollable cover strip',async t=>{
  const p=await launch(t);
  await add(p,Array.from({length:19},(_,i)=>({...gif,name:i+'.gif'})));
  assert.equal(await p.locator('.ca-settings [data-preference]').count(),0);
  await p.waitForSelector('.codex-aurora-track img');
  const positions=await p.evaluate(()=>{
    const queue=document.querySelector('.codex-aurora-queue');
    const box=sel=>document.querySelector(sel).getBoundingClientRect();
    return [queue.scrollWidth>queue.clientWidth,box('.ca-queue-block').top>=box('.ca-library').bottom-1,
      box('.ca-queue-block').right<=box('.ca-settings').left+1,box('.ca-queue-block').bottom<=innerHeight+1];
  });
  assert.deepEqual(positions,[true,true,true,true]);
  const tracks=p.locator('.codex-aurora-track .codex-aurora-grow');
  await tracks.first().dragTo(tracks.nth(2));
  assert.equal(await tracks.nth(2).textContent(),'0.gif');
  await tracks.nth(2).click();
  await p.getByLabel('水平翻转').check();
  await p.getByLabel('图像滤镜').selectOption('mono');
  const stage=p.locator('.codex-aurora-stage');
  assert.ok(await stage.evaluate(e=>e.style.transform==='scaleX(-1)'&&e.style.filter.includes('grayscale')));
  await p.locator('.codex-aurora-track .codex-aurora-grow').nth(1).click();
  await p.waitForFunction(()=>document.querySelector('.codex-aurora-stage').style.transform==='none');
  await p.getByTitle('设置与热键',{exact:true}).click();
  assert.equal(await p.locator('.ca-config [data-preference=smooth]').count(),1);
  assert.equal(await p.locator('.ca-config .ca-audio,.ca-config .codex-aurora-section').count(),0);
  await close(p);
  await p.waitForFunction(()=>activeURLs.size===1);
});

test('v058 slow pages can be cancelled and time out without unloading the wallpaper',async t=>{
  const p=await desktopWeb(t);
  await p.locator('[data-tab=library]').click();
  await add(p,clip);
  await p.waitForFunction(()=>document.querySelector('.codex-aurora-wall video')?.currentTime>0);
  const original=await p.locator('.codex-aurora-wall video').elementHandle();
  await p.locator('[data-tab=web]').click();
  await p.evaluate(()=>window.holdNavigation=true);
  await p.getByTitle('打开链接').click();
  await p.waitForFunction(()=>requests.some(r=>r.op==='poll'));
  assert.ok(await p.getByTitle('取消网页加载').isVisible());
  await p.getByTitle('取消网页加载').click();
  await p.waitForFunction(()=>requests.at(-1)?.op==='stop');
  await p.clock.install();
  await p.getByTitle('打开链接').click();
  await p.clock.fastForward(22000);
  assert.match(await p.locator('.ca-browser .ca-hint').textContent(),/超时/);
  assert.ok(await original.evaluate(v=>v.isConnected && !v.paused));
  assert.equal(await p.locator('.ca-web-player').count(),0);
});

test('web tab prepares a blank view, reuses it across addresses and releases on cancellation',async t=>{
  const p=await desktopWeb(t);
  const ops=()=>p.evaluate(()=>requests.filter(r=>r.op!=='poll').map(r=>r.op));
  assert.deepEqual(await ops(),['prepare']);
  await p.locator('[data-tab=library]').click();
  await p.waitForFunction(()=>requests.at(-1)?.op==='stop');
  await p.locator('[data-tab=web]').click();
  await p.getByTitle('打开链接').click();
  await p.waitForSelector('.ca-web-player');
  await p.getByLabel('链接地址').fill('https://second.invalid/');
  await p.getByTitle('打开链接').click();
  await p.waitForFunction(()=>requests.filter(r=>r.op==='open').length===2);
  await p.waitForSelector('.ca-web-player');
  assert.deepEqual(await ops(),['prepare','stop','prepare','open','open']);
  await p.evaluate(()=>window.holdNavigation=true);
  await p.getByLabel('链接地址').fill('https://slow.invalid/');
  await p.getByTitle('打开链接').click();
  await p.waitForFunction(()=>requests.filter(r=>r.op==='open').length===3);
  await p.getByTitle('取消网页加载').click();
  await p.waitForFunction(()=>requests.at(-1)?.op==='stop');
  assert.deepEqual(await ops(),['prepare','stop','prepare','open','open','open','stop']);
  assert.equal(await p.locator('.ca-web-player').count(),0);
});

test('v058 blocked popups leave the original guest usable',async t=>{
  const p=await desktopWeb(t);
  await p.evaluate(()=>window.blocked=2);
  await p.getByTitle('打开链接').click();
  await p.waitForSelector('.ca-web-player');
  assert.match(await p.locator('.ca-browser .ca-hint').textContent(),/拦截/);
  assert.equal(await p.evaluate(()=>requests.filter(r=>r.op==='open').length),1);
});

test('v058 gallery fills whole rows, pins numbered pages above the queue and resizes',async t=>{
  const p=await browser.newPage({viewport:{width:1880,height:970}});
  t.after(()=>p.close());
  p.setDefaultTimeout(4000);
  await p.goto(preview);
  await p.evaluate(()=>{
    const src=document.createElement('canvas').toDataURL();
    Aurora.uninstall();
    Aurora.install({rows:Array.from({length:174},(_,i)=>({
      id:'lib-'+String(i).padStart(32,'0'),name:'Art '+i,source:'Steam',kind:'image',poster:src,stream:src
    })),groups:[]});
  });
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.ca-card');
  async function check(){
    const [n,cols,gap,footer]=await p.evaluate(()=>{
      const rect=s=>document.querySelector(s).getBoundingClientRect();
      const pager=rect('.ca-pager');
      return [document.querySelectorAll('.ca-card').length,
        getComputedStyle(document.querySelector('.ca-grid')).gridTemplateColumns.split(' ').length,
        pager.top-rect('.ca-card:last-child').bottom,rect('.ca-queue-block').top-pager.bottom];
    });
    assert.equal(n%cols,0);
    assert.ok(gap>=0&&gap<=20,'pager gap '+gap);
    assert.ok(footer>=0&&footer<=22,'queue gap '+footer);
    return n;
  }
  const size=await check();
  assert.ok(size>12);
  await p.locator('.ca-pager').getByText('3',{exact:true}).click();
  assert.equal(await p.locator('.ca-name').first().textContent(),'Art '+size*2);
  await p.setViewportSize({width:1230,height:770});
  await p.waitForFunction(n=>document.querySelectorAll('.ca-card').length<n,size);
  assert.ok(await check()<size);
  assert.ok((await p.locator('.ca-name').allTextContents()).includes('Art '+size*2));
  await p.setViewportSize({width:1880,height:970});
  await p.waitForFunction(n=>document.querySelectorAll('.ca-card').length===n,size);
  assert.equal(await p.locator('.ca-name').first().textContent(),'Art '+size*2);
  // A full playlist and the same library area as a 110% zoom desktop.
  for(let i=0;i<10;i++)await p.locator('.ca-enqueue').nth(i).click();
  await p.setViewportSize({width:1665,height:847});
  await p.waitForFunction(()=>document.querySelectorAll('.ca-card').length===24);
  assert.equal(await check(),24);
  assert.equal(await p.locator('.ca-card').evaluateAll(cards=>new Set(cards.map(c=>c.offsetTop)).size),3);
});

test('v059 legacy global double never follows the HUD to an unconfigured wallpaper',async t=>{
  const p=await launch(t);
  await p.evaluate(()=>{
    Aurora.uninstall();
    const stream=document.createElement('canvas').toDataURL();
    const rows=['晨','午','夜'].map((name,i)=>({id:'lib-'+String(i).repeat(32),name,kind:'image',source:'Aurora',stream}));
    window.fixture={rows};
    const queue=rows.map(r=>r.id);
    localStorage.setItem('codex-aurora.collections.v1',JSON.stringify({queue}));
    localStorage.setItem('codex-aurora.preferences.v1',JSON.stringify({
      selected:queue[0],layout:'double',volume:26,profiles:{
        [queue[0]]:{layout:'auto',volume:14},[queue[2]]:{layout:'triple',flip:true}
      }
    }));
    Aurora.install(fixture);
  });
  await p.waitForSelector('.codex-aurora-wall img');
  const hud=p.getByLabel('播放器布局');
  const layout=p.getByLabel('画面布局');
  const openLibrary=async()=>{
    await p.locator('.codex-aurora-launch').click();
    await p.waitForSelector('.ca-library[aria-busy=false]');
  };
  await openLibrary();
  await p.getByTitle('打开悬浮播放器').click();
  assert.ok(await hud.isVisible());
  const next=p.locator('.codex-aurora-hud [title^="下一项"]');
  assert.equal(await hud.inputValue(),'auto');
  await next.click();
  assert.equal(await hud.inputValue(),'auto');
  await p.waitForSelector('.codex-aurora-stage[data-panels="1"]');
  await hud.selectOption('double');
  await next.click();
  assert.equal(await hud.inputValue(),'triple');
  await next.click();
  assert.equal(await hud.inputValue(),'auto');
  await next.click();
  assert.equal(await hud.inputValue(),'double');
  await p.evaluate(()=>{Aurora.uninstall();Aurora.install(fixture);});
  await p.waitForSelector('.codex-aurora-stage[data-panels="2"]');
  assert.equal(await hud.inputValue(),'double');
  await openLibrary();
  assert.equal(await layout.inputValue(),'double');
  await p.getByTitle('重置当前壁纸').click();
  assert.equal(await layout.inputValue(),'auto');
  assert.equal(await hud.inputValue(),'auto');
  const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('codex-aurora.preferences.v1')));
  assert.equal(saved.layout,'auto');
  assert.equal(saved.volume,26);
  assert.deepEqual(saved.profiles['lib-'+'0'.repeat(32)],{volume:14});
  assert.deepEqual(saved.profiles['lib-'+'2'.repeat(32)],{layout:'triple',flip:true});
  assert.equal(saved.profiles[saved.selected],undefined);
});

async function soundState(p){
  await p.waitForFunction(()=>document.querySelector('.codex-aurora-wall video')?.readyState>=2);
  return p.locator('.codex-aurora-wall video').evaluate(v=>[v.muted,v.volume,v.paused]);
}

test('v0510 legacy global mute cannot silence the next item or a timed switch',async t=>{
  const p=await launch(t);
  await add(p,[clip,{...clip,name:'second.webm'},{...clip,name:'third.webm'}]);
  await p.waitForFunction(()=>document.querySelectorAll('[title="取消本地保存"]').length===3);
  await p.evaluate(()=>{
    const {queue}=JSON.parse(localStorage.getItem('codex-aurora.collections.v1'));
    localStorage.setItem('codex-aurora.preferences.v1',JSON.stringify({
      selected:queue[0],muted:true,volume:14,interval:30,profiles:{
        [queue[0]]:{muted:false,volume:22},[queue[2]]:{muted:true,volume:9}
      }
    }));
  });
  await p.clock.install();
  await p.reload();
  await p.waitForFunction(()=>document.querySelector('.codex-aurora-wall video')?.currentTime>0);
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.ca-library[aria-busy=false]');
  await p.getByTitle('打开悬浮播放器').click();
  const next=p.locator('.codex-aurora-hud [title^="下一项"]');
  assert.deepEqual(await soundState(p),[false,.22,false]);
  await next.click();
  assert.deepEqual(await soundState(p),[false,.14,false]);
  await next.click();
  assert.deepEqual(await soundState(p),[true,.09,false]);
  await next.click();
  await p.clock.fastForward(31000);
  await p.waitForFunction(()=>document.querySelector('.codex-aurora-hud b').textContent==='second.webm');
  assert.deepEqual(await soundState(p),[false,.14,false]);
  const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('codex-aurora.preferences.v1')));
  assert.equal(saved.muted,false);
  assert.equal(saved.volume,14);
  assert.ok(Object.values(saved.profiles).some(s=>s.muted&&s.volume===9));
});

test('v0510 unmuting a zero slider respects the configured volume instead of jumping to 35',async t=>{
  const p=await launch(t);
  await p.evaluate(()=>{
    Aurora.uninstall();
    localStorage.setItem('codex-aurora.preferences.v1',JSON.stringify({volume:14}));
    Aurora.install();
  });
  await p.locator('.codex-aurora-launch').click();
  await add(p,clip);
  await soundState(p);
  await p.getByLabel('视频音量',{exact:true}).evaluate(e=>{e.value=0;e.dispatchEvent(new Event('input'));});
  assert.deepEqual(await soundState(p),[true,0,false]);
  await p.getByTitle('开启视频声音').click();
  assert.deepEqual(await soundState(p),[false,.14,false]);
});

for(const error of ['NotAllowedError','NotSupportedError']){
  test('HUD next clears manual pause and failed playback after '+error,async t=>{
    const p=await launch(t);
    await add(p,[clip,{...clip,name:'second.webm'}]);
    await soundState(p);
    await p.getByTitle('打开悬浮播放器').click();
    const next=p.locator('.codex-aurora-hud [title^="下一项"]');
    await p.evaluate(error=>{
      const play=HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play=function(){
        if(!this.closest('.codex-aurora-wall'))return play.call(this);
        HTMLMediaElement.prototype.play=play;
        window.rejected=true;
        return Promise.reject(new DOMException('test',error));
      };
    },error);
    await next.click();
    await p.waitForFunction(()=>window.rejected);
    assert.deepEqual(await soundState(p),[error==='NotAllowedError',.35,error!=='NotAllowedError']);
    await next.click();
    assert.deepEqual(await soundState(p),[false,.35,false]);
    await p.locator('.codex-aurora-hud [title="暂停"]').click();
    assert.deepEqual(await soundState(p),[false,.35,true]);
    await next.click();
    assert.deepEqual(await soundState(p),[false,.35,false]);
  });
}

test('group starts rotation immediately in the open library with the chosen interval',async t=>{
  const p=await browser.newPage();
  t.after(()=>p.close());
  p.setDefaultTimeout(4500);
  await p.clock.install();
  await p.goto(preview);
  await p.evaluate(()=>{
    Aurora.uninstall();
    const stream=document.createElement('canvas').toDataURL();
    const rows=['晨','午'].map((name,i)=>({id:'lib-'+String(i).repeat(32),name,kind:'image',source:'Steam',stream}));
    Aurora.install({rows,groups:[{name:'精选',ids:rows.map(r=>r.id)}]});
  });
  const panel=p.locator('.codex-aurora-panel[open]');
  const interval=p.getByLabel('轮播间隔');
  const current=()=>p.locator('.codex-aurora-hud b').textContent();
  for(const seconds of [0,1800]){
    await p.locator('.codex-aurora-launch').click();
    await p.waitForSelector('.ca-library[aria-busy=false]');
    await p.getByLabel('筛选壁纸或播放列表').selectOption('list-0');
    assert.equal(await p.getByTitle('定时轮播此列表').count(),0);
    await interval.selectOption(String(seconds));
    await p.getByTitle('播放当前分组').click();
    assert.ok(await panel.isVisible());
    const period=seconds||30;
    assert.equal(await interval.inputValue(),String(period));
    assert.equal(await p.locator('.codex-aurora-track').count(),2);
    await p.clock.fastForward(period*1000-1000);
    assert.equal(await current(),'晨');
    await p.clock.fastForward(2000);
    assert.equal(await current(),'午');
    await close(p);
    await p.clock.fastForward(period*1000);
    assert.equal(await current(),'晨');
  }
});

test('video pause belongs to the current clip and changing interval restarts only the countdown',async t=>{
  const p=await launch(t);
  await p.clock.install();
  await add(p,[clip,{...clip,name:'second.webm'}]);
  await p.getByLabel('筛选壁纸或播放列表').selectOption('queue');
  const interval=p.getByLabel('轮播间隔');
  const title=()=>p.locator('.codex-aurora-hud b').textContent();
  await p.getByTitle('播放当前分组').click();
  assert.equal(await interval.inputValue(),'30');
  await p.getByTitle('打开悬浮播放器').click();
  const first=await p.locator('.codex-aurora-wall video').elementHandle();
  await p.waitForFunction(v=>v.currentTime>0.05,first);
  await p.locator('.codex-aurora-hud [title="暂停"]').click();
  const position=await first.evaluate(v=>v.currentTime);
  assert.ok(position>0);
  await p.clock.fastForward(20000);
  await p.locator('.codex-aurora-launch').click();
  await interval.selectOption('60');
  await p.clock.fastForward(11000);
  assert.equal(await title(),clip.name);
  await p.clock.fastForward(47000);
  assert.ok(await first.evaluate((v,at)=>v.isConnected && v.paused && v.currentTime===at,position));
  await p.clock.fastForward(3000);
  assert.equal(await title(),'second.webm');
  assert.deepEqual(await soundState(p),[false,.35,false]);
  await interval.selectOption('0');
  await p.clock.fastForward(61000);
  assert.equal(await title(),'second.webm');
  await p.getByTitle('播放当前分组').click();
  assert.equal(await interval.inputValue(),'60');
  assert.equal(await title(),clip.name);
});

test('v0511 workspace entry and library share the portrait PNG illustration', async t=>{
  const p=await launch(t);
  const logo=p.locator('.codex-aurora-launch .ca-logo');
  const artwork=await logo.evaluate(async img=>{
    await img.decode();
    const c=document.createElement('canvas');
    c.width=c.height=32;
    const g=c.getContext('2d');
    g.drawImage(img,0,0,32,32);
    const data=g.getImageData(0,0,32,32).data;
    let pink=0;
    for(let i=0;i<data.length;i+=4){
      const [r,g,b,a]=data.subarray(i,i+4);
      if(a>200 && r>g+15 && r>b+10 && b>g)pink++;
    }
    return {png:img.src.startsWith('data:image/png;base64,'),variant:img.dataset.logo,pink,
      shared:img.src===document.querySelector('.codex-aurora-mark .ca-logo').src};
  });
  assert.equal(artwork.png,true);
  assert.equal(artwork.shared,true);
  assert.equal(artwork.variant,'portrait');
  assert.ok(artwork.pink>300);
});

test('photo HUD previews stills and leaves rotation to the interval control',async t=>{
  const p=await launch(t);
  const jpeg=await p.evaluate(()=>document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]);
  const photo={name:'222.jpg',mimeType:'image/jpeg',buffer:Buffer.from(jpeg,'base64')};
  const hud=p.locator('.codex-aurora-hud');
  const hero=hud.locator('.ca-hud-primary');
  const period=hud.getByLabel('图片切换间隔');
  const checkLayout=async()=>{
    const box=await hud.boundingBox(),button=await hero.boundingBox();
    assert.ok(Math.abs(box.x+box.width/2-button.x-button.width/2)<1);
    assert.ok(await hud.evaluate(h=>h.scrollWidth===h.clientWidth));
    assert.equal(await hud.locator('.ca-hud-time').isVisible(),true);
    assert.equal(box.width,620);
    assert.equal(await hud.getByTitle('更多控制').count(),0);
  };
  await add(p,photo);
  await p.getByTitle('打开悬浮播放器').click();
  await checkLayout();
  assert.deepEqual(await hud.locator('.ca-rotation').evaluate(r=>[r.value,r.max]),[1,1]);
  assert.equal(await hud.locator('.ca-hud-time span').first().textContent(),'--:--');
  assert.ok(await hud.getByTitle('快退 10 秒').isDisabled());
  assert.ok(await period.isHidden());
  assert.ok(await hud.getByLabel('图片遮光').isVisible());
  await hero.click();
  assert.ok(await p.locator('html[data-codex-aurora-peek]').count());
  await p.keyboard.press('Escape');
  await p.locator('.codex-aurora-launch').click();
  await add(p,{...photo,name:'223.jpg'});
  await close(p);
  await checkLayout();
  assert.ok(await period.isVisible());
  assert.equal(await period.inputValue(),'0');
  await hero.click();
  assert.equal(await period.inputValue(),'0');
  await p.keyboard.press('Escape');
  await period.selectOption('30');
  assert.ok(await hud.locator('progress').isVisible());
  await hero.click();
  assert.equal(await hud.getAttribute('data-paused'),'false');
  assert.equal(await period.inputValue(),'30');
  await p.keyboard.press('Escape');
  await period.selectOption('0');
  await checkLayout();
  await hud.locator('[title^="下一项"]').click();
  assert.equal(await hud.locator('b').textContent(),'222.jpg');
});

test('cinema HUD keeps transport visible while dragging and follows the release timer',async t=>{
  const p=await launch(t);
  await add(p,[clip,{...clip,name:'second.webm'}]);
  await close(p);
  await p.clock.install();
  const hud=p.locator('.codex-aurora-hud');
  await p.locator('textarea').focus();
  await p.keyboard.down('Control');
  await p.keyboard.down('Alt');
  await p.keyboard.up('Alt');
  await p.keyboard.up('Control');
  await hud.waitFor();
  assert.equal(await hud.getByTitle('更多控制').count(),0);
  for(const title of ['快退 10 秒','快进 10 秒','切换随机轮播','隐藏控制条'])
    assert.ok(await hud.getByTitle(title).isVisible());
  const box=await hud.boundingBox();
  const hero=await hud.locator('.ca-hud-primary').boundingBox();
  assert.ok(Math.abs(box.x+box.width/2-hero.x-hero.width/2)<1);
  assert.equal(hero.height,38);
  assert.equal(await hud.locator('.ca-hud-percent').textContent(),'35%');
  await hud.hover();
  await p.clock.fastForward(5200);
  assert.ok(await hud.isVisible());
  await hud.getByTitle('切换播放倍速').click();
  assert.equal(await hud.getByLabel('播放速度').inputValue(),'1.25');
  await hud.getByTitle('切换随机轮播').click();
  assert.equal(await hud.getByTitle('切换随机轮播').getAttribute('aria-pressed'),'true');
  const rail=await hud.getByLabel('播放进度').boundingBox();
  await p.mouse.move(rail.x+rail.width*.3,rail.y+rail.height/2);
  await p.mouse.down();
  await p.mouse.move(rail.x+rail.width*.7,rail.y-100);
  await p.clock.fastForward(4600);
  assert.deepEqual(await hud.boundingBox(),box);
  assert.ok(Math.abs(Number(await hud.getByLabel('播放进度').inputValue())-700)<20);
  await p.mouse.up();
  await p.mouse.move(0,0);
  await p.clock.fastForward(4100);
  assert.ok(await hud.isHidden());
  await p.keyboard.press('Control+Alt+p');
  await hud.waitFor();
  await p.mouse.move(box.x+150,box.y+22);
  await p.mouse.down();
  await p.mouse.move(box.x+250,box.y-80,{steps:5});
  await p.mouse.up();
  const moved=await hud.boundingBox();
  assert.ok(moved.x>box.x+90 && moved.y<box.y-90);
  await p.setViewportSize({width:375,height:640});
  await p.waitForFunction(()=>document.querySelector('.codex-aurora-hud').getBoundingClientRect().right<=innerWidth);
  assert.ok(await hud.evaluate(h=>h.scrollWidth===h.clientWidth));
  await hud.getByTitle('隐藏控制条').click();
  assert.ok(await hud.isHidden());
  await p.keyboard.press('Control+Alt+p');
  assert.ok(await hud.isVisible());
  await p.keyboard.press('Escape');
  assert.ok(await hud.isHidden());
  assert.ok(await p.locator('.codex-aurora-wall video').evaluate(v=>!v.paused));
});

test('cinema HUD web tools keep live streams non-seekable and restore page controls',async t=>{
  const p=await desktopWeb(t);
  await p.evaluate(()=>window.guestMedia={paused:false,muted:false,volume:64,speed:1,currentTime:80,duration:0,focused:true});
  await p.getByTitle('打开链接').click();
  await p.getByTitle('设为背景').click();
  await p.keyboard.press('Control+Alt+p');
  const hud=p.locator('.codex-aurora-hud');
  await hud.locator('.ca-hud-primary').waitFor();
  assert.equal(await hud.locator('.ca-hud-time span').last().textContent(),'--:--');
  assert.ok(await hud.getByLabel('播放进度').isDisabled());
  assert.ok(await hud.getByTitle('快退 10 秒').isDisabled());
  await hud.getByTitle('只看视频').click();
  await p.waitForFunction(()=>requests.some(r=>r.op==='focus' && r.value===0));
  await hud.getByTitle('刷新当前网页').click();
  await p.waitForFunction(()=>requests.some(r=>r.op==='reload'));
  await hud.getByTitle('切回本地壁纸').click();
  await p.waitForFunction(()=>requests.at(-1).op==='stop');
  assert.ok(await hud.isHidden());
});

test('v0512 shared WebView responds to held and pinned HUD and targets the guest video',async t=>{
  const p=await desktopWeb(t);
  await p.evaluate(()=>window.guestMedia={paused:false,muted:false,volume:42,speed:1,currentTime:21,duration:120});
  await p.getByTitle('打开链接').click();
  await p.getByTitle('设为背景').click();
  await p.waitForFunction(()=>requests.at(-1).mode==='wall');
  const hud=p.locator('.codex-aurora-hud');
  await p.keyboard.down('Control');
  await p.keyboard.down('Alt');
  assert.ok(await hud.isVisible());
  await p.keyboard.up('Alt');
  await p.keyboard.up('Control');
  assert.ok(await hud.isVisible());
  assert.equal(await hud.getByTitle('打开壁纸库').count(),0);
  await p.waitForTimeout(4200);
  assert.ok(await hud.isHidden());
  await p.keyboard.press('Control+Alt+p');
  assert.ok(await hud.isVisible());
  assert.equal(await hud.getByLabel('音量',{exact:true}).inputValue(),'42');
  assert.ok(await p.getByLabel('播放器布局').isHidden());
  await p.keyboard.press('Space');
  await p.waitForFunction(()=>guestMedia.paused);
  await p.keyboard.press('Alt+0');
  await p.waitForFunction(()=>!guestMedia.paused);
  await p.keyboard.press('Alt+1');
  await p.waitForFunction(()=>requests.at(-1).muted);
  await p.keyboard.press('ArrowRight');
  await p.keyboard.press('ArrowUp');
  await hud.getByLabel('播放速度').selectOption('1.5');
  await hud.getByLabel('播放进度').evaluate(e=>{e.value=500;e.dispatchEvent(new Event('input'));});
  await p.waitForFunction(()=>requests.some(r=>r.op==='seek'));
  const commands=await p.evaluate(()=>requests.filter(r=>['jump','volume','speed','seek'].includes(r.op)).map(r=>[r.op,r.value]));
  assert.deepEqual(commands,[['jump',5],['volume',52],['speed',1.5],['seek',60]]);
  assert.equal(await p.evaluate(()=>localStorage.getItem('codex-aurora.preferences.v1')),null);
  await p.keyboard.press('Alt+b');
  assert.ok(await hud.isHidden());
});

test('v0512 modifier HUD works over a composer with no detected video and leaves typing alone',async t=>{
  const p=await desktopWeb(t);
  await p.getByTitle('打开链接').click();
  await p.getByTitle('设为背景').click();
  await p.waitForFunction(()=>requests.at(-1).mode==='wall');
  const composer=p.locator('textarea');
  await composer.focus();
  await p.keyboard.down('Control');
  await p.keyboard.down('Alt');
  const hud=p.locator('.codex-aurora-hud');
  assert.ok(await hud.isVisible());
  assert.equal(await hud.getByTitle('更多控制').count(),0);
  assert.ok(await hud.getByTitle('网页全屏交互').isVisible());
  assert.ok(await hud.getByLabel('播放进度').isHidden());
  await p.keyboard.up('Alt');
  await p.keyboard.up('Control');
  await p.keyboard.type('a b');
  assert.equal(await composer.inputValue(),'a b');
  assert.ok(await hud.isVisible());
  await p.waitForTimeout(4200);
  assert.ok(await hud.isHidden());
  assert.ok(!await p.evaluate(()=>requests.some(r=>r.op==='toggle')));
});

test('guest wallpaper fills same-origin frames on late video, follows replacement and restores layout', async t=>{
  const page=await browser.newPage({viewport:{width:960,height:540}});
  t.after(()=>page.close());
  await page.setContent('<iframe style="width:400px;height:280px"></iframe>');
  await page.addScriptTag({path:resolve('windows/GuestMedia.js')});
  const results=await page.evaluate(async src=>{
    const frame=document.querySelector('iframe'),doc=frame.contentDocument;
    const read=window.__auroraGuestMedia;
    const original=frame.outerHTML;
    const empty=read('enter')===null && frame.outerHTML===original;
    async function video(){
      const v=doc.createElement('video');
      v.controls=true;
      v.style.cssText='width:180px;height:200px;max-width:200px';
      doc.body.append(v);
      await new Promise((resolve,reject)=>{v.onloadeddata=resolve;v.onerror=reject;v.src=src;});
      return v;
    }
    const fills=el=>{
      const r=el.getBoundingClientRect(),w=el.ownerDocument.defaultView;
      return !r.x && !r.y && r.width===w.innerWidth && r.height===w.innerHeight;
    };
    const first=await video(),style=first.style.cssText;
    const restored=v=>v.controls && v.style.cssText===style && !v.hasAttribute('popover');
    read('poll');
    const expanded=fills(frame)&&fills(first)&&!first.controls&&first.paused;
    first.remove();
    const second=await video();
    read('poll');
    const replaced=fills(frame)&&fills(second)&&restored(first);
    read('leave');
    return {empty,expanded,replaced,restored:frame.outerHTML===original && restored(second)};
  },'data:video/webm;base64,'+clip.buffer.toString('base64'));
  assert.deepEqual(results,{empty:true,expanded:true,replaced:true,restored:true});
});

test('address bar opens bare domains on Enter and sends plain text to Google once',async t=>{
  const p=await desktopWeb(t);
  const address=p.getByLabel('链接地址');
  await address.fill(' bilibili.com ');
  await address.press('Enter');
  await p.waitForFunction(()=>requests.some(r=>r.op==='open'),null,{timeout:1500});
  assert.equal(await address.inputValue(),'https://bilibili.com/');
  await p.getByTitle('添加书签').click();
  await address.fill('夏夜 音乐 C++ & 100% #1');
  await p.getByTitle('打开链接').click();
  await p.waitForFunction(()=>requests.filter(r=>r.op==='open').length===2,null,{timeout:1500});
  const urls=await p.evaluate(()=>requests.filter(r=>r.op==='open').map(r=>r.url));
  assert.equal(urls[0],'https://bilibili.com/');
  const result=new URL(urls[1]);
  assert.equal(result.origin+result.pathname,'https://www.google.com/search');
  assert.deepEqual([...result.searchParams],[['q','夏夜 音乐 C++ & 100% #1']]);
  const store=await p.evaluate(()=>JSON.parse(localStorage.getItem('codex-aurora.web.v1')));
  assert.deepEqual(store.favorites,[urls[0]]);
  assert.deepEqual(store.history,[urls[0]]);
});

test('address bar keeps unsafe URLs and local paths out of search and supports domain bookmarks', async t=>{
  const p=await desktopWeb(t);
  const address=p.getByLabel('链接地址');
  for(const text of ['','javascript:void(0)','file:///example','https://a:b@example.org','https://example.org:8080','C:\\demo\\video','/tmp/demo']){
    await address.fill(text);
    await p.getByTitle('打开链接').click();
  }
  await address.fill('例子.测试/电影');
  await p.getByTitle('添加书签').click();
  assert.deepEqual(await p.evaluate(()=>requests),[{op:'prepare'}]);
  const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('codex-aurora.web.v1'))?.favorites);
  assert.deepEqual(saved,[new URL('https://例子.测试/电影').href]);
  await address.fill('example.org:443/play?q=1#top');
  await address.press('Enter');
  await p.waitForFunction(()=>requests.some(r=>r.op==='open'),null,{timeout:1500});
  assert.equal(await p.evaluate(()=>requests.find(r=>r.op==='open').url),'https://example.org/play?q=1#top');
});

test('Windows launcher shows the full portrait beside a readable control area',{skip:process.platform!=='win32'},async t=>{
  const {readFile}=await import('node:fs/promises');
  const {version}=JSON.parse(await readFile('package.json','utf8'));
  const p=await browser.newPage();
  t.after(()=>p.close());
  const images=await Promise.all(['windows/Afterglow.png',`dist/v${version}/launcher.png`].map(async file=>
    'data:image/png;base64,'+(await readFile(file)).toString('base64')));
  const metrics=await p.evaluate(async sources=>{
    const [art,preview]=await Promise.all(sources.map(async src=>{
      const img=new Image();
      img.src=src;
      await img.decode();
      return img;
    }));
    const canvas=document.createElement('canvas');
    canvas.width=preview.width;
    canvas.height=preview.height;
    const ctx=canvas.getContext('2d');
    const draw=image=>{
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      return ctx.getImageData(0,0,canvas.width,canvas.height).data;
    };
    const a=draw(art),b=draw(preview);
    let error=0,dark=0,count=0;
    for(let y=Math.floor(canvas.height*.16);y<canvas.height*.8;y+=3){
      for(let x=Math.floor(canvas.width*.57);x<canvas.width*.94;x+=3){
        const i=(y*canvas.width+x)*4;
        for(let j=0;j<3;j++)error+=Math.abs(a[i+j]-b[i+j]);
        if(b[(y*canvas.width+canvas.width-x)*4+1]<70)dark++;
        count++;
      }
    }
    // The lower left is reserved for the artwork, with no permanent help text.
    let footerInk=0;
    for(let y=Math.floor(canvas.height*.83);y<canvas.height*.96;y++)
      for(let x=32;x<canvas.width*.4;x++)
        if(b[(y*canvas.width+x)*4+1]>140)footerInk++;
    return {error:error/(3*count),dark:dark/count,footerInk};
  },images);
  assert.equal(metrics.footerInk,0,'the help text should only appear on hover');
  assert.ok(metrics.error<18,'portrait must remain visible and unobstructed');
  assert.ok(metrics.dark>.72,'status and button area must have a dark background');
});

test('imports auto-persist across reload, save playlist uses save icon with inline feedback, and desktop import links directly', async t => {
  const p = await launch(t);
  await add(p, [gif, clip]);
  await p.waitForFunction(() => document.querySelectorAll('[title="取消本地保存"]').length === 2);
  await p.getByTitle('保存队列为播放列表').click();
  const confirm = p.locator('.ca-confirm-save');
  assert.equal(await confirm.textContent(), '保存');
  assert.notEqual(await confirm.locator('path').getAttribute('d'), 'M6 4h12v17l-6-4-6 4z');
  await confirm.click();
  await p.waitForFunction(() => document.querySelector('.ca-list-hint')?.dataset.state === 'error');
  await p.getByLabel('播放列表名称').fill('卧槽');
  await confirm.click();
  await p.waitForFunction(() => document.querySelector('.ca-list-hint')?.dataset.state === 'ok');
  assert.ok(await p.locator('.ca-list-editor').isHidden());
  await p.reload();
  await p.locator('.codex-aurora-launch').click();
  await p.waitForFunction(() => document.querySelectorAll('.ca-card').length === 2);
  assert.ok(await p.getByLabel('筛选壁纸或播放列表').locator('option', { hasText: '卧槽' }).count() > 0);

  await p.evaluate(encoded => {
    Aurora.uninstall();
    Aurora.install('desktop');
    const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    window.linkedClip = new File([bytes], 'g-drive.webm', { type: 'video/webm' });
    const bridge = window[Symbol.for('codex-aurora.desktop')].bridge;
    const id = 'lib-' + ('c'.repeat(32));
    let linked = false;
    window.linkCalls = 0;
    bridge.scan = async () => ({ rows: [] });
    bridge.link = async () => {
      linkCalls++;
      linked = true;
      return { rows: [{ id, source: 'Linked', name: 'g-drive.webm', kind: 'video', poster: false, linked: true }] };
    };
    bridge.file = async key => (linked && key === id ? linkedClip : null);
  }, clip.buffer.toString('base64'));
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.ca-library[aria-busy=false]');
  await p.locator('.codex-aurora-add').click();
  await p.waitForFunction(() => document.querySelectorAll('.ca-card').length === 3);
  assert.equal(await p.locator('.ca-card .ca-name').first().textContent(), 'g-drive.webm');
  assert.equal(await p.evaluate(() => linkCalls), 1);
  assert.equal(await p.locator('.codex-aurora-track').count(), 3);
  await p.getByTitle('保存队列为播放列表').click();
  await p.getByLabel('播放列表名称').fill('G盘合集');
  await p.locator('.ca-confirm-save').click();
  await p.waitForFunction(() => document.querySelector('.ca-list-hint')?.dataset.state === 'ok');
  assert.ok(await p.getByLabel('筛选壁纸或播放列表').locator('option', { hasText: 'G盘合集' }).count() > 0);
});

test('online playback tab auto-captures webpage titles into bookmarks/history, preserves manual renames, and crisp icon builds all 10 sizes', async t => {
  const p = await launch(t);
  await p.evaluate(() => {
    Aurora.uninstall();
    Aurora.install('desktop');
    const bridge = window[Symbol.for('codex-aurora.desktop')].bridge;
    bridge.scan = async () => ({ rows: [] });
    window.guestUrl = 'https://video.example.test/home';
    window.guestTitle = '首页视频合集';
    (async () => {
      while (true) {
        const job = await bridge.next();
        if (!job) break;
        if (job.kind === 'idle') continue;
        if (job.kind !== 'guest') { bridge.finish(job.seq, {}); continue; }
        if (job.guest.op === 'open') window.guestUrl = job.guest.url;
        bridge.finish(job.seq, {
          prepared: true, ready: true, escape: false, host: new URL(window.guestUrl).hostname,
          url: window.guestUrl, title: window.guestTitle,
          tabs: [{ id: 1, title: window.guestTitle, active: true }], blocked: 0, back: false, forward: false
        });
      }
    })();
  });
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.ca-library[aria-busy=false]');
  const onlineTab = p.getByTitle('在线播放', { exact: true });
  assert.equal(await onlineTab.textContent(), '在线播放');
  await onlineTab.click();
  await p.getByLabel('链接地址').fill('https://video.example.test/home');
  await p.getByTitle('打开链接').click();
  await p.waitForSelector('.ca-web-player');
  await p.getByTitle('添加书签').click();
  await p.getByTitle('显示书签').click();
  await p.waitForFunction(() => document.querySelector('.ca-web-title')?.textContent === '首页视频合集');
  assert.equal(await p.locator('.ca-web-url').first().textContent(), 'video.example.test/home');

  await p.evaluate(() => { window.guestUrl = 'https://video.example.test/watch/450'; window.guestTitle = '高清精选第 450 集'; });
  await p.getByTitle('显示最近访问').click();
  await p.waitForFunction(() => [...document.querySelectorAll('.ca-web-title')].some(el => el.textContent === '高清精选第 450 集'));

  await p.getByTitle('显示书签').click();
  await p.getByTitle('重命名书签').first().click();
  await p.getByLabel('书签名称').fill('我的专属名称');
  await p.getByLabel('书签名称').press('Enter');
  await p.evaluate(() => { window.guestUrl = 'https://video.example.test/home'; window.guestTitle = '被更新的新标题'; });
  await p.waitForTimeout(350);
  assert.equal(await p.locator('.ca-web-title').first().textContent(), '我的专属名称');

  if (process.platform === 'win32') {
    const ico = await import('node:fs/promises').then(m => m.readFile('dist/Aurora.ico'));
    assert.equal(ico.readUInt16LE(4), 10);
    const off16 = 6;
    assert.equal(ico[off16], 16);
    const png16 = ico.subarray(ico.readUInt32LE(off16 + 12), ico.readUInt32LE(off16 + 12) + ico.readUInt32LE(off16 + 8)).toString('base64');
    const metrics16 = await p.evaluate(async b64 => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + b64;
      await img.decode();
      const c = document.createElement('canvas'); c.width = c.height = 16;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, 16, 16).data;
      let bright = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 180 && d[i + 3] > 200) bright++;
      return { w: img.naturalWidth, cornerAlpha: d[3], bright };
    }, png16);
    assert.equal(metrics16.w, 16);
    assert.equal(metrics16.cornerAlpha, 0);
    assert.ok(metrics16.bright >= 20);
  }
});

test('desktop import keeps library grid visible while file picker is open and handles cancellation cleanly', async t => {
  const p = await launch(t);
  await p.evaluate(encoded => {
    Aurora.uninstall();
    Aurora.install('desktop');
    const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    window.pickedClip = new File([bytes], 'picked-topmost.webm', { type: 'video/webm' });
    const bridge = window[Symbol.for('codex-aurora.desktop')].bridge;
    const id = 'lib-' + ('d'.repeat(32));
    bridge.scan = async () => ({ rows: [] });
    bridge.link = () => new Promise(resolve => { window.resolvePicker = resolve; });
    bridge.file = async key => (key === id ? pickedClip : null);
    window.pickedId = id;
  }, clip.buffer.toString('base64'));
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.ca-library[aria-busy=false]');

  await p.locator('.codex-aurora-add').click();
  await p.waitForFunction(() => document.querySelector('.codex-aurora-message')?.textContent.includes('请在弹出的文件窗口中选择媒体文件'));
  assert.equal(await p.locator('.ca-library').getAttribute('aria-busy'), 'false');
  assert.equal(await p.locator('.ca-grid').isHidden(), false);

  await p.evaluate(() => window.resolvePicker({ cancelled: true }));
  await p.waitForFunction(() => document.querySelector('.codex-aurora-message')?.textContent === '');
  assert.equal(await p.locator('.ca-grid').isHidden(), false);

  await p.locator('.codex-aurora-add').click();
  await p.waitForFunction(() => document.querySelector('.codex-aurora-message')?.textContent.includes('请在弹出的文件窗口中选择媒体文件'));
  await p.evaluate(() => window.resolvePicker({
    rows: [{ id: window.pickedId, source: 'Linked', name: 'picked-topmost.webm', kind: 'video', poster: false, linked: true }]
  }));
  await p.waitForSelector('.ca-card');
  assert.equal(await p.locator('.ca-card .ca-name').first().textContent(), 'picked-topmost.webm');
  assert.equal(await p.locator('.ca-grid').isHidden(), false);
});

test('Alt+V peek works reliably while focused in composer, restores focus on exit, and never hijacks hotkey binding', async t => {
  const p = await launch(t);
  await add(p, clip);
  await close(p);

  const composer = p.locator('textarea');
  await composer.focus();
  await composer.fill('hello');
  await p.keyboard.press('Alt+v');
  assert.equal(await p.locator('html[data-codex-aurora-peek]').count(), 1);
  assert.equal(await p.locator('#root').evaluate(e => getComputedStyle(e).opacity), '0.12');
  assert.equal(await p.evaluate(() => document.activeElement !== document.querySelector('textarea')), true);

  const wasPaused = await p.locator('video').evaluate(v => v.paused);
  await p.keyboard.press('Space');
  assert.equal(await p.locator('video').evaluate(v => v.paused), !wasPaused);
  assert.equal(await composer.inputValue(), 'hello');

  await p.keyboard.press('Alt+v');
  assert.equal(await p.locator('html[data-codex-aurora-peek]').count(), 0);
  assert.equal(await p.evaluate(() => document.activeElement === document.querySelector('textarea')), true);

  await p.evaluate(() => {
    const target = document.querySelector('textarea');
    const ev = new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', altKey: true, cancelable: true, bubbles: true });
    ev.preventDefault();
    target.dispatchEvent(ev);
  });
  assert.equal(await p.locator('html[data-codex-aurora-peek]').count(), 1);
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('html[data-codex-aurora-peek]').count(), 0);
  assert.equal(await p.evaluate(() => document.activeElement === document.querySelector('textarea')), true);

  await p.locator('.codex-aurora-launch').click();
  await p.getByRole('button', { name: '设置与热键' }).click();
  await p.locator('.ca-keys input[data-action="peek"]').focus();
  await p.keyboard.press('Alt+v');
  assert.equal(await p.locator('html[data-codex-aurora-peek]').count(), 0);
});

test('force re-injection cleanly destroys a broken instance and restores launch entry and wallpaper', async t => {
  const p = await launch(t);
  await add(p, gif);
  await close(p);
  assert.equal(await p.locator('.codex-aurora-wall img').count(), 1);

  const result = await p.evaluate(() => {
    const sym = Symbol.for('codex-aurora.desktop');
    const first = window[sym];
    document.querySelector('.codex-aurora-launch')?.remove();
    document.querySelector('.codex-aurora-wall')?.remove();
    const removedCount = document.querySelectorAll('.codex-aurora-launch').length;
    first?.destroy();
    const installed = Aurora.install('desktop');
    const second = window[sym];
    return { removedCount, installed, replaced: !!first && !!second && first !== second };
  });
  assert.equal(result.removedCount, 0);
  assert.equal(result.installed, true);
  assert.equal(result.replaced, true);
  await p.waitForSelector('.codex-aurora-launch');
  assert.equal(await p.locator('.codex-aurora-launch').count(), 1);
  await p.waitForSelector('.codex-aurora-wall img');
});

test('library sort dropdown supports time, name, size, type, random modes and persists selection', async t => {
  const p = await launch(t);
  await p.evaluate(() => {
    Aurora.uninstall();
    const stream = document.createElement('canvas').toDataURL();
    const rows = [
      { id: 'lib-' + '1'.repeat(32), name: 'b2.png', kind: 'image', source: 'Aurora', size: 500, modified: 2000, stream, poster: stream },
      { id: 'lib-' + '2'.repeat(32), name: 'b10.mp4', kind: 'video', source: 'Steam', size: 100, modified: 4000, stream, poster: stream },
      { id: 'lib-' + '3'.repeat(32), name: 'a1.png', kind: 'image', source: 'Aurora', size: 900, modified: 1000, stream, poster: stream },
      { id: 'lib-' + '4'.repeat(32), name: 'c1.mp4', kind: 'video', source: 'Steam', size: 300, modified: 3000, stream, poster: stream }
    ];
    window.sortFixture = { rows, groups: [] };
    Aurora.install(window.sortFixture);
  });
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.ca-card');

  const sortSelect = p.getByLabel('排序方式');
  assert.equal(await sortSelect.inputValue(), 'default');
  assert.equal(await p.getByTitle('调整媒体顺序').isVisible(), true);
  const names = () => p.locator('.ca-card .ca-name').allTextContents();

  await sortSelect.selectOption('newest');
  assert.deepEqual(await names(), ['b10.mp4', 'c1.mp4', 'b2.png', 'a1.png']);
  assert.equal(await p.getByTitle('调整媒体顺序').isHidden(), true);

  await sortSelect.selectOption('oldest');
  assert.deepEqual(await names(), ['a1.png', 'b2.png', 'c1.mp4', 'b10.mp4']);

  await sortSelect.selectOption('name-asc');
  assert.deepEqual(await names(), ['a1.png', 'b2.png', 'b10.mp4', 'c1.mp4']);

  await sortSelect.selectOption('name-desc');
  assert.deepEqual(await names(), ['c1.mp4', 'b10.mp4', 'b2.png', 'a1.png']);

  await sortSelect.selectOption('video-first');
  assert.deepEqual((await names()).slice(0, 2), ['b10.mp4', 'c1.mp4']);

  await sortSelect.selectOption('image-first');
  assert.deepEqual((await names()).slice(0, 2), ['b2.png', 'a1.png']);

  await sortSelect.selectOption('random');
  assert.equal(await p.getByTitle('重新随机排序').isVisible(), true);
  await p.getByTitle('重新随机排序').click();
  assert.equal((await names()).length, 4);

  await sortSelect.selectOption('size-asc');
  assert.deepEqual(await names(), ['b10.mp4', 'c1.mp4', 'b2.png', 'a1.png']);

  await sortSelect.selectOption('size-desc');
  assert.deepEqual(await names(), ['a1.png', 'b2.png', 'c1.mp4', 'b10.mp4']);

  await p.evaluate(() => {
    Aurora.uninstall();
    Aurora.install(window.sortFixture);
  });
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.ca-card');
  assert.equal(await sortSelect.inputValue(), 'size-desc');
  assert.deepEqual(await names(), ['a1.png', 'b2.png', 'c1.mp4', 'b10.mp4']);
});

test('preview canvas mirrors multi-panel image layout matching the wallpaper background', async t => {
  const p = await launch(t);
  const splitPortrait = await p.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 480;
    c.height = 600;
    const g = c.getContext('2d');
    g.fillStyle = '#e02020';
    g.fillRect(0, 0, 240, 600);
    g.fillStyle = '#2040e0';
    g.fillRect(240, 0, 240, 600);
    return c.toDataURL('image/png');
  });
  const buf = Buffer.from(splitPortrait.split(',')[1], 'base64');
  await add(p, { name: 'diptych-test.png', mimeType: 'image/png', buffer: buf });
  await p.waitForSelector('.codex-aurora-stage[data-panels="2"]');
  await p.waitForSelector('.ca-preview canvas');

  const samplePreview = xs => p.locator('.ca-preview canvas').evaluate((canvas, points) => {
    const ctx = canvas.getContext('2d');
    const y = Math.floor(canvas.height / 2);
    return points.map(fx => {
      const [r, , b] = ctx.getImageData(Math.floor(canvas.width * fx), y, 1, 1).data;
      return r > b + 40 ? 'R' : b > r + 40 ? 'B' : 'M';
    });
  }, xs);
  assert.deepEqual(await samplePreview([0.1, 0.4, 0.6, 0.9]), ['R', 'B', 'R', 'B']);

  await p.getByLabel('画面布局').selectOption('triple');
  await p.waitForSelector('.codex-aurora-stage[data-panels="3"]');
  assert.deepEqual(await samplePreview([0.08, 0.25, 0.42, 0.58, 0.75, 0.92]), ['R', 'B', 'R', 'B', 'R', 'B']);

  await p.getByLabel('画面布局').selectOption('cover');
  await p.waitForSelector('.codex-aurora-stage[data-panels="1"]');
  assert.deepEqual(await samplePreview([0.1, 0.4, 0.6, 0.9]), ['R', 'R', 'B', 'B']);
});

test('video with unsupported video track fails cleanly instead of black screen with audio', async t => {
  const p = await launch(t);
  const audioBytes = await p.evaluate(async () => {
    const ctx = new AudioContext();
    const dest = ctx.createMediaStreamDestination();
    const osc = ctx.createOscillator();
    osc.connect(dest);
    const chunks = [];
    const rec = new MediaRecorder(dest.stream, { mimeType: 'audio/webm' });
    rec.ondataavailable = e => chunks.push(e.data);
    const stopped = new Promise(resolve => { rec.onstop = resolve; });
    osc.start();
    rec.start();
    await new Promise(r => setTimeout(r, 200));
    rec.stop();
    osc.stop();
    await stopped;
    await ctx.close();
    return [...new Uint8Array(await new Blob(chunks).arrayBuffer())];
  });
  await add(p, clip);
  await add(p, { name: 'legacy-mp4v.webm', mimeType: 'video/webm', buffer: Buffer.from(audioBytes) });
  await p.waitForFunction(() => /画面编码不受支持/.test(document.querySelector('.codex-aurora-message')?.textContent || ''));
  assert.equal(await p.locator('.codex-aurora-wall video').count(), 0);
  assert.equal(await p.locator('.codex-aurora-launch').getAttribute('data-warning'), '');

  await p.getByTitle('打开悬浮播放器').click();
  const hud = p.locator('.codex-aurora-hud');
  assert.equal(await hud.getAttribute('data-mode'), 'video');
  assert.equal(await hud.locator('.ca-hud-warning').isVisible(), true);
  assert.match(await hud.locator('.ca-hud-warning').textContent(), /画面编码不受支持/);
  assert.equal(await hud.locator('.ca-hud-primary').isDisabled(), true);

  await hud.locator('[title^="下一项"]').click();
  await p.waitForFunction(() => document.querySelectorAll('.codex-aurora-wall video').length === 1);
  assert.equal(await hud.locator('.ca-hud-warning').isHidden(), true);
  assert.equal(await hud.locator('.ca-hud-primary').isDisabled(), false);
});

test('desktop settings allow choosing, opening and resetting custom data directory', async t => {
  const p = await launch(t);
  await p.evaluate(() => {
    Aurora.uninstall();
    Aurora.install('desktop');
    const bridge = window[Symbol.for('codex-aurora.desktop')].bridge;
    const def = 'C:\\Users\\Test\\AppData\\Local\\Codex Aurora';
    let folder = def;
    window.storageOps = [];
    window.storageScans = 0;
    bridge.scan = async () => { window.storageScans++; return { rows: [] }; };
    (async () => {
      while (window[Symbol.for('codex-aurora.desktop')]?.bridge === bridge) {
        const job = await bridge.next();
        if (!job || job.kind === 'idle') continue;
        if (job.kind === 'storage') {
          const op = job.ids?.[0] || 'get';
          window.storageOps.push(op);
          if (op === 'pick') {
            folder = 'D:\\AuroraData';
            bridge.finish(job.seq, { ok: true, changed: true, folder, isDefault: false, defaultFolder: def });
          } else if (op === 'open') {
            bridge.finish(job.seq, { ok: true, opened: true, folder, isDefault: folder === def, defaultFolder: def });
          } else if (op === 'reset') {
            folder = def;
            bridge.finish(job.seq, { ok: true, changed: true, folder, isDefault: true, defaultFolder: def });
          } else {
            bridge.finish(job.seq, { ok: true, folder, isDefault: folder === def, defaultFolder: def });
          }
        } else {
          bridge.finish(job.seq, null);
        }
      }
    })();
  });
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.ca-library[aria-busy=false]');
  const scansBefore = await p.evaluate(() => window.storageScans);

  await p.locator('.ca-sections [data-tab=options]').click();
  const pathBox = p.locator('.ca-data-path');
  const pickBtn = p.locator('.ca-storage-actions').getByTitle('选择文件夹');
  const openBtn = p.locator('.ca-storage-actions').getByTitle('打开目录');
  const resetBtn = p.locator('.ca-storage-actions').getByTitle('恢复默认');

  await p.waitForFunction(() => document.querySelector('.ca-data-path')?.textContent?.includes('Codex Aurora'));
  assert.equal(await pickBtn.isEnabled(), true);
  assert.equal(await openBtn.isEnabled(), true);
  assert.equal(await resetBtn.isDisabled(), true);

  await pickBtn.click();
  await p.waitForFunction(() => document.querySelector('.ca-data-path')?.textContent === 'D:\\AuroraData');
  assert.equal(await resetBtn.isEnabled(), true);
  assert.equal(await p.evaluate(() => window.storageScans), scansBefore + 1);

  await openBtn.click();
  await p.waitForFunction(() => /资源管理器/.test(document.querySelector('.ca-data-hint')?.textContent || ''));

  await resetBtn.click();
  await p.waitForFunction(() => document.querySelector('.ca-data-path')?.textContent === 'C:\\Users\\Test\\AppData\\Local\\Codex Aurora');
  assert.equal(await resetBtn.isDisabled(), true);
  assert.equal(await p.evaluate(() => window.storageScans), scansBefore + 2);
  assert.deepEqual(await p.evaluate(() => window.storageOps), ['get', 'pick', 'open', 'reset']);

  await p.locator('.ca-language').click();
  assert.equal(await pathBox.textContent(), 'C:\\Users\\Test\\AppData\\Local\\Codex Aurora');
  assert.match(await p.locator('.ca-storage > strong').textContent(), /Data & linked storage/);
});

test('browse mode advances videos on ended and images after 10 seconds, orthogonal to shuffle', async t => {
  const p = await launch(t);
  const jpeg = await p.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]);
  const photo = { name: 'slide-a.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpeg, 'base64') };
  await add(p, [clip, photo, { ...photo, name: 'slide-b.jpg' }]);
  await p.waitForFunction(() => (document.querySelector('.codex-aurora-wall video')?.readyState || 0) >= 2);
  await p.getByLabel('轮播间隔').selectOption('30');
  await p.getByTitle('打开悬浮播放器').click();

  const hud = p.locator('.codex-aurora-hud');
  const shuffleBtn = hud.getByTitle('切换随机轮播');
  const browseBtn = hud.getByTitle(/^切换浏览模式/);
  const box = await hud.boundingBox();
  const hero = await hud.locator('.ca-hud-primary').boundingBox();
  assert.equal(box.width, 620);
  assert.ok(Math.abs(box.x + box.width / 2 - hero.x - hero.width / 2) < 1);
  assert.ok(await hud.evaluate(h => h.scrollWidth === h.clientWidth));
  assert.equal(await shuffleBtn.evaluate(b => b.nextElementSibling?.title?.startsWith('切换浏览模式')), true);
  const rateBox = await hud.locator('.ca-hud-rate').boundingBox();
  assert.ok(rateBox.width <= 60);
  const gapsOk = await hud.evaluate(h => {
    const rects = sel => [...h.querySelector(sel).children]
      .filter(el => el.getBoundingClientRect().width > 0)
      .map(el => el.getBoundingClientRect());
    const [left, center, right] = [rects('.ca-hud-left'), rects('.ca-hud-center'), rects('.ca-hud-right')];
    for (const group of [left, center, right]) {
      for (let i = 1; i < group.length; i++) if (group[i - 1].right > group[i].left + 0.5) return false;
    }
    return left.at(-1).right < center[0].left && center.at(-1).right < right[0].left;
  });
  assert.equal(gapsOk, true);
  assert.match(await hud.getByTitle('快退 10 秒').locator('svg path').getAttribute('d'), /A8 8 0 1 0/);
  assert.match(await hud.getByTitle('快进 10 秒').locator('svg path').getAttribute('d'), /A8 8 0 1 1/);
  assert.equal(await hud.getByTitle('快退 10 秒').locator('svg text.ca-svg-num').textContent(), '10');
  assert.equal(await hud.getByTitle('快进 10 秒').locator('svg text.ca-svg-num').textContent(), '10');

  await shuffleBtn.click();
  await browseBtn.click();
  assert.equal(await shuffleBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(await browseBtn.getAttribute('aria-pressed'), 'true');

  await p.locator('.codex-aurora-launch').click();
  assert.equal(await p.locator('[data-preference=shuffle]').isChecked(), true);
  assert.equal(await p.locator('[data-preference=browse]').isChecked(), true);
  await p.getByTitle('打开悬浮播放器').click();

  // Video does not loop when 2+ items are queued, is not cut off by the fixed 30s timer, and advances on ended.
  await shuffleBtn.click();
  assert.equal(await p.evaluate(() => document.querySelector('.codex-aurora-wall video').loop), false);
  await p.clock.install();
  await p.clock.fastForward(31000);
  assert.equal(await hud.locator('b').textContent(), '桃色轨道.webm');

  await p.evaluate(() => document.querySelector('.codex-aurora-wall video').dispatchEvent(new Event('ended')));
  await p.waitForFunction(() => document.querySelector('.codex-aurora-hud b')?.textContent === 'slide-a.jpg');
  assert.deepEqual(await hud.locator('.ca-rotation').evaluate(r => [r.value, r.max]), [0, 10]);

  await p.clock.fastForward(10100);
  await p.waitForFunction(() => document.querySelector('.codex-aurora-hud b')?.textContent === 'slide-b.jpg');

  // Selecting an explicit interval exits browse mode cleanly.
  await hud.getByLabel('图片切换间隔').selectOption('60');
  assert.equal(await browseBtn.getAttribute('aria-pressed'), 'false');

  // Single-item queue keeps video looping even when browse mode is enabled.
  await p.locator('.codex-aurora-launch').click();
  for (const name of ['slide-a.jpg', 'slide-b.jpg']) {
    await p.locator('.codex-aurora-track', { hasText: name }).getByTitle('从列表移除').click();
  }
  await p.locator('[data-preference=browse]').check();
  assert.equal(await p.evaluate(() => document.querySelector('.codex-aurora-wall video').loop), true);
});

test('preview monitor mirrors wallpaper shade dimming in real time', async t => {
  const p = await launch(t);
  const jpeg = await p.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]);
  await add(p, { name: 'dim-test.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpeg, 'base64') });
  const preview = p.locator('.ca-preview');
  await preview.waitFor({ state: 'visible' });

  const shadeSlider = p.locator('.ca-settings').getByLabel('遮光');
  for (const value of [0, 69, 95]) {
    await shadeSlider.evaluate((el, v) => {
      el.value = String(v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
    const state = await p.evaluate(() => {
      const prev = document.querySelector('.ca-preview');
      const wall = document.querySelector('.codex-aurora-wall');
      return {
        prop: prev.style.getPropertyValue('--codex-aurora-shade'),
        prevAfter: getComputedStyle(prev, '::after').backgroundColor,
        wallAfter: getComputedStyle(wall, '::after').backgroundColor
      };
    });
    assert.equal(state.prop, value + '%');
    assert.equal(state.prevAfter, state.wallAfter);
  }
});
