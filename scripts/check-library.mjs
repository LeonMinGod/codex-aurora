// Never print media names or paths, write covers to disk, or connect to the live Codex session.
import { spawn, execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

const exe = resolve('dist/CatalogProbe.exe');
const csc = join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
execFileSync(csc, ['/nologo','/codepage:65001','/out:'+exe,'/r:System.Windows.Forms.dll','/r:System.Web.Extensions.dll',
  ...['windows/MediaCatalog.cs','windows/MediaBridge.cs','tests/CatalogProbe.cs'].map(x=>resolve(x))],{windowsHide:true});
const preview = pathToFileURL(resolve('dist/preview.html')).href;
const guard = "location.protocol==='app:'&&location.hostname==='-'&&location.pathname==='/index.html'";
let browser, step='start', scans=0, batches=0, largest=0, violations=0;
let catalog, child, running, resumes=0,lastRequest;
async function serve(page,probe) {
  const session = await page.context().newCDPSession(page);
  for await (const line of createInterface({input:probe.stdout})) {
    const {id,method,params}=JSON.parse(line);
    assert.ok(['Runtime.evaluate','DOM.setFileInputFiles','Runtime.releaseObject'].includes(method));
    if(method==='Runtime.evaluate') {
      // Only the test fixture has a file: URL. Production code always requires the Store main page.
      assert.ok(params.expression.includes(guard));
      params.expression=params.expression.replace(guard,'location.href==='+JSON.stringify(preview));
      const match=params.expression.match(/\?\.finish\(\d+,(\{"current":.*\})\);/);
      if(match && lastRequest==='resume')resumes++;
      else if (match) {
        catalog=JSON.parse(match[1]);
        scans++;
      }
    } else if(method==='DOM.setFileInputFiles') {
      batches++;
      largest=Math.max(largest,params.files.length);
      assert.ok(largest<=12);
    }
    const result=await session.send(method,params);
    if(result.result?.value?.kind)lastRequest=result.result.value.kind;
    probe.stdin.write(JSON.stringify({id,result})+'\n');
  }
  await session.detach();
}
async function attach(p,resuming=false,index) {
  await p.evaluate(()=>{
    Aurora.uninstall();
    window.cspErrors=0;
    document.addEventListener('securitypolicyviolation',()=>window.cspErrors++);
  });
  child=spawn(exe,index ? ['--pipe',index] : ['--pipe'], {windowsHide:true,stdio:['pipe','pipe','inherit']});
  running=serve(p,child);
  running.catch(e=>console.error('channel failure',e.name));
  await p.waitForSelector('.codex-aurora-launch');
  await p.waitForTimeout(2200); // a complete idle check must not scan anything
  assert.equal(await p.locator('.ca-card,.codex-aurora-panel').count(),0);
  if(!resuming)assert.equal(await p.locator('video,.codex-aurora-wall').count(),0);
}
async function detach(p) {
  violations+=await p.evaluate(()=>{Aurora.uninstall();return window.cspErrors;});
  await running;
  child=null;
}
try {
  browser=await chromium.launch({channel:'chrome', headless:true});
  const p=await browser.newPage({viewport:{width:1432,height:1013}});
  p.setDefaultTimeout(12000);
  await p.goto(preview);
  step='install'; await attach(p);
  assert.equal(scans,0);
  assert.equal(batches,0);
  console.log('before click: 0 scans, 0 files, 0 players');
  step='catalog';
  await p.locator('.codex-aurora-launch').click();
  await p.waitForSelector('.ca-card');
  const count=catalog.rows.length;
  assert.ok(count && catalog.rows.some(r=>r.kind==='video' && r.source==='Steam'));
  assert.equal(scans,1);
  const cards=p.locator('.ca-card');
  const capacity=Number(await p.locator('.ca-grid').getAttribute('data-page-size'));
  assert.equal(await cards.count(),Math.min(count,capacity));
  let posters=0;
  for(let page=0;page<Math.ceil(count/capacity);page++) {
    step='poster page '+(page+1);
    const ids=await cards.evaluateAll(nodes=>nodes.map(n=>n.dataset.id));
    const expected=catalog.rows.filter(row=>ids.includes(row.id)&&row.poster).length;
    await p.waitForFunction(n=>document.querySelectorAll('.ca-tile img,.ca-tile[data-missing]').length===n,expected);
    posters+=await p.evaluate(async () => {
      const imgs=[...document.querySelectorAll('.ca-tile img')];
      await Promise.all(imgs.map(img=>img.decode()));
      return imgs.filter(i=>i.naturalWidth>0 && i.src.startsWith('blob:')).length;
    });
    if(page+1<Math.ceil(count/capacity)) await p.getByTitle('下一页',{exact:true}).click();
  }
  console.log('loaded',count,'resources,',posters,'decoded posters,',catalog.groups.length,'groups, largest batch',largest);
  for(const source of ['Aurora','Steam']) {
    const groups=catalog.groups.filter(g=>g.source===source);
    const options=p.locator('.ca-library optgroup[data-origin="'+source+'"] option');
    assert.equal(await options.count(),groups.length);
    console.log(source,groups.length,'groups');
  }
  assert.ok(catalog.groups.every(g=>['Aurora','Steam'].includes(g.source)));
  assert.equal(posters,catalog.rows.filter(i=>i.poster).length);
  assert.equal(await p.locator('video').count(),0);
  step='playlists';
  const filter=p.getByLabel('筛选壁纸或播放列表');
  for (const [i,group] of catalog.groups.entries()) {
    await filter.selectOption('list-'+i);
    await p.getByTitle('播放当前分组').click();
    assert.equal(await p.locator('.codex-aurora-track').count(),group.ids.length);
  }
  step='video';
  await filter.selectOption('steam');
  let picked = -1;
  const candidates = Math.min(12, await p.locator('.ca-apply').count());
  for (let i = 0; i < candidates; i++) {
    await p.locator('.ca-apply').nth(i).click();
    try {
      await p.waitForFunction(() => {
        const v = document.querySelector('video');
        return v && v.videoWidth > 0 && v.currentTime > .25 && v.getVideoPlaybackQuality().totalVideoFrames > 5;
      }, null, { timeout: 3500 });
      picked = i;
      break;
    } catch {}
  }
  assert.ok(picked >= 0);
  assert.equal(await p.locator('.codex-aurora-perf').count(),0);
  const player = await p.locator('body > .codex-aurora-wall video').elementHandle();
  assert.equal(await p.locator('.ca-preview canvas').count(),1);
  assert.ok(player);
  await p.getByLabel('视频音量',{exact:true}).evaluate(el=>{el.value=12;el.dispatchEvent(new Event('input'));});
  await p.getByLabel('视频倍速',{exact:true}).selectOption('1.25');
  await player.evaluate(el=>{el.currentTime=el.duration/2;});
  await p.waitForFunction(()=>{const v=document.querySelector('video');return !v.seeking && v.currentTime>=v.duration/2;});
  await p.locator('.ca-card .ca-favorite').nth(picked).click();
  const queued = await p.locator('.codex-aurora-track').count();
  await p.getByRole('button',{name:'返回会话'}).click();
  assert.equal(await p.locator('.ca-card').count(),0);
  assert.equal(await p.locator('video').count(),1);
  assert.ok(await player.evaluate(el=>el===document.querySelector('body > .codex-aurora-wall video') && !el.paused));
  step='reconnect';
  await detach(p);
  await p.reload();
  await attach(p,true);
  await p.waitForFunction(()=>document.querySelector('video')?.currentTime>.25);
  assert.equal(scans,1);
  assert.equal(resumes,1);
  assert.deepEqual(await p.locator('.codex-aurora-wall video').evaluate(v=>[v.volume,v.playbackRate]),[.12,1.25]);
  console.log('restored last file before opening the library, no extra full scan');
  await p.locator('.codex-aurora-launch').click();
  await p.waitForFunction(()=>document.querySelectorAll('.ca-card').length>1);
  await p.getByRole('button',{name:'我的收藏',exact:true}).click();
  assert.equal(await p.locator('.ca-card').count(),1);
  assert.equal(await p.locator('.codex-aurora-track').count(),queued);
  assert.equal(await p.locator('.ca-apply[aria-pressed=true]').count(),1);
  console.log('seek, same player in chat, lazy queue and favorites restore OK');
  await detach(p);
  assert.equal(violations,0);
  console.log('uninstalled, 0 image/media policy violations');

  // A separate browser profile and an isolated link index never change the user's library.
  step='local fixture';
  const dir=await mkdtemp(resolve('dist/qa-links-'));
  const file=join(dir,'sample.gif'),index=join(dir,'links.json');
  const bytes=Buffer.from('R0lGODlhAQABAIAAAOaSsgAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==','base64');
  await writeFile(file,bytes);
  await writeFile(index,JSON.stringify([file]));
  const local=await browser.newPage();
  local.setDefaultTimeout(12000);
  try {
    await local.goto(preview);
    await attach(local,false,index);
    await local.locator('.codex-aurora-launch').click();
    await local.waitForSelector('.ca-library[aria-busy=false]');
    await local.getByLabel('筛选壁纸或播放列表').selectOption('linked');
    await local.locator('.ca-apply').click();
    await local.waitForSelector('.codex-aurora-wall img');
    await local.getByLabel('水平翻转').check();
    for(const source of ['linked','saved']){
      step=source+' restore';
      const before=scans,previous=resumes;
      await detach(local);
      await local.reload();
      await attach(local,true,index);
      await local.waitForSelector('.codex-aurora-wall img');
      const transform=await local.locator('.codex-aurora-stage').evaluate(s=>[s.style.transform,s.style.filter]);
      assert.deepEqual(transform,source==='linked'?['scaleX(-1)','none']:['none','grayscale(1)']);
      assert.equal(scans,before);
      assert.equal(resumes,previous+(source==='linked'?1:0));
      const selected=await local.evaluate(()=>JSON.parse(localStorage.getItem('codex-aurora.preferences.v1')).selected);
      assert.equal(selected.startsWith('lib-'),source==='linked');
      assert.equal(await local.locator('.ca-card').count(),0);
      console.log(source,'recovered with no full scan');
      if (source==='linked'){
        await local.locator('.codex-aurora-launch').click();
        await local.waitForSelector('.ca-library[aria-busy=false]');
        await local.locator('input[type=file]').setInputFiles({name:'saved.gif',mimeType:'image/gif',buffer:bytes});
        assert.equal(await local.getByLabel('水平翻转').isChecked(),false);
        await local.getByLabel('图像滤镜').selectOption('mono');
        await local.waitForSelector('[title="取消本地保存"]');
      }
    }
    await detach(local);
    assert.equal(violations,0);
  } finally {
    await local.close();
    await unlink(index);
    await unlink(file);
    await rmdir(dir);
  }
} catch(error) {
  console.error('Library integration failed',step,error.name,error.stack?.split('\n').filter(s=>s.includes('scripts/check-library.mjs')).at(-1)?.match(/:\d+:\d+/)?.[0] || '');
  process.exitCode=1;
} finally {
  child?.stdin.end();
  await browser?.close();
}
