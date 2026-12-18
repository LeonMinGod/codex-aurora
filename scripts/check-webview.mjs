import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { webviewSDK } from './webview-sdk.mjs';

const exe=resolve('dist/WebProbe.exe');
const csc=join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
const compiled=spawnSync(csc,['/nologo','/codepage:65001','/platform:x64','/main:CodexAurora.WebProbe',
  '/resource:'+resolve('windows/GuestMedia.js')+',GuestMedia.js',
  '/out:'+exe,'/r:System.Windows.Forms.dll','/r:System.Web.Extensions.dll','/r:System.Drawing.dll',...webviewSDK(),
  ...['windows/MediaCatalog.cs','windows/MediaBridge.cs','windows/WebRuntime.cs','windows/WebGuest.cs',
  'tests/CatalogProbe.cs','tests/WebProbe.cs'].map(f=>resolve(f))],{windowsHide:true,encoding:'utf8'});
if(compiled.status!==0)throw new Error('WebProbe build failed '+compiled.stdout.match(/CS\d+/g));

const preview=pathToFileURL(resolve('dist/preview.html')).href;
const guard="location.protocol==='app:'&&location.hostname==='-'&&location.pathname==='/index.html'";
const browser=await chromium.launch({channel:'chrome',headless:true});
let probe,step='fixture',frames=0,stops=0,mode,failed;
async function serve(session){
  for await(const line of createInterface({input:probe.stdout})){
    const {id,method,params}=JSON.parse(line);
    assert.equal(method,'Runtime.evaluate');
    assert.ok(params.expression.includes(guard));
    params.expression=params.expression.replace(guard,'location.href==='+JSON.stringify(preview));
    if(params.expression.includes('"frame":"')){
      assert.equal(mode,'wall');
      frames++;
    }
    if(params.expression.includes('"error":'))failed=params.expression.match(/"error":"([a-z]+)"/)?.[1];
    const result=await session.send(method,params);
    const job=result.result?.value;
    if(job?.kind==='guest'){
      mode=job.guest.mode;
      if(job.guest.op==='stop')stops++;
    }else if(job?.kind)assert.equal(job.kind,'idle');
    probe.stdin.write(JSON.stringify({id,result})+'\n');
  }
}

try {
 const p=await browser.newPage({viewport:{width:1280,height:720}});
 p.setDefaultTimeout(8000);
 const clip=await p.evaluate(async()=>{
   const canvas=document.createElement('canvas');
   canvas.width=1280;canvas.height=720;
   const ctx=canvas.getContext('2d');
   const stream=canvas.captureStream(30);
   const chunks=[];
   const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8',videoBitsPerSecond:2200000});
   recorder.ondataavailable=e=>chunks.push(e.data);
   const stopped=new Promise(r=>recorder.onstop=r);
   recorder.start();
   for(let i=0;i<112;i++){
     const g=ctx.createLinearGradient(0,0,1280,720);
     g.addColorStop(0,'hsl('+i*3+' 60% 28%)');
     g.addColorStop(1,'#4f7bb3');
     ctx.fillStyle=g;ctx.fillRect(0,0,1280,720);
     for(let j=0;j<260;j++){
       ctx.fillStyle='hsl('+(j*19%360)+' 60% 75% / 75%)';
       ctx.beginPath();ctx.arc((j*53+i*4)%1280,((j*j*23)%720)+15*Math.sin(i/12+j),5+j%16,0,Math.PI*2);ctx.fill();
     }
     await new Promise(r=>setTimeout(r,33));
   }
   recorder.stop();await stopped;
   const reader=new FileReader();
   return new Promise(r=>{reader.onload=()=>r(reader.result.split(',')[1]);reader.readAsDataURL(new Blob(chunks));});
 });
 await writeFile('dist/fixture.webm',Buffer.from(clip,'base64'));
 await p.goto(preview);
 await p.evaluate(()=>{
   Aurora.uninstall();
   Aurora.install('desktop');
   window[Symbol.for('codex-aurora.desktop')].bridge.scan=async()=>({rows:[]});
   const original=CanvasRenderingContext2D.prototype.drawImage;
   window.draws=0;
   CanvasRenderingContext2D.prototype.drawImage=function(...args){
     const result=original.apply(this,args);
     if(this.canvas.closest('.ca-web-wall'))window.draws++;
     return result;
   };
 });
 step='open';
 probe=spawn(exe,[],{windowsHide:true,stdio:['pipe','pipe','inherit']});
 const exit=once(probe,'exit');
 const running=serve(await p.context().newCDPSession(p));
 running.catch(e=>{failed=e.name;});
 await p.locator('.codex-aurora-launch').click();
 await p.locator('[data-tab=web]').click();
 await p.getByLabel('链接地址').fill('https://aurora-fixture.invalid/');
 await p.getByTitle('打开链接').click();
 await p.waitForSelector('.ca-web-player');
 await p.waitForTimeout(2300);
 await p.getByTitle('媒体全屏交互').click();
 await p.waitForTimeout(350);
 assert.equal(mode,'full');
 await p.keyboard.press('Escape');
 await p.waitForTimeout(300);
 assert.equal(mode,'dock');
 assert.equal(frames,0);
 step='transfer';
 await p.getByTitle('设为背景').click();
 await p.waitForFunction(()=>window.draws>0);
 const sample=()=>p.locator('.ca-web-wall canvas').evaluate(c=>Array.from(c.getContext('2d').getImageData(10,10,1,1).data));
 // A green surround and a high-z sidebar must never reach the wallpaper.
 const checkVideo=async()=>{
   const pageVisible=await p.locator('.ca-web-wall canvas').evaluate(c=>{
     const ctx=c.getContext('2d');
     return [10,c.width-11].some(x=>[10,c.height-11].some(y=>{
       const [r,g,b]=ctx.getImageData(x,y,1,1).data;
       return g>210 && r<40 && b<40;
     }));
   });
   assert.equal(pageVisible,false);
 };
 step='video-only first frame';
 await checkVideo();
 const initial=await sample();
 await p.waitForTimeout(3200);
 const count=await p.evaluate(()=>window.draws);
 assert.ok(count>15);
 await checkVideo();
 assert.notDeepEqual(initial,await sample());
 step='guest playback';
 await p.keyboard.down('Control');
 await p.keyboard.down('Alt');
 const hud=p.locator('.codex-aurora-hud');
 assert.ok(await hud.isVisible());
 await p.keyboard.up('Alt');
 await p.keyboard.up('Control');
 await p.keyboard.press('Control+Alt+p');
 assert.ok(await hud.isVisible());
 step='HUD video only';
 const focus=hud.getByTitle('只看视频');
 await focus.click();
 await p.waitForFunction(()=>{
   const canvas=document.querySelector('.ca-web-wall canvas');
   const [r,g,b]=canvas.getContext('2d').getImageData(10,10,1,1).data;
   return g>210 && r<40 && b<40;
 });
 assert.equal(await focus.getAttribute('aria-pressed'),'false');
 await focus.click();
 await p.waitForFunction(()=>{
   const canvas=document.querySelector('.ca-web-wall canvas');
   const [r,g,b]=canvas.getContext('2d').getImageData(10,10,1,1).data;
   return !(g>210 && r<40 && b<40);
 });
 await checkVideo();
 const pause=hud.locator('button[title="暂停"]');
 const play=hud.locator('button[title="播放"]');
 step='HUD first playback';
 await pause.waitFor();
 step='HUD pause';
 await p.keyboard.press('Space');
 await play.waitFor();
 await p.waitForTimeout(650);
 assert.ok(await play.isVisible());
 step='HUD volume';
 await hud.getByLabel('音量',{exact:true}).evaluate(e=>{e.value=53;e.dispatchEvent(new Event('input'));});
 await p.waitForFunction(()=>document.querySelector('.codex-aurora-hud [aria-label="音量"]').value==='53');
 step='HUD speed';
 await hud.getByLabel('播放速度').selectOption('1.5');
 await p.waitForTimeout(500);
 assert.equal(await hud.getByLabel('播放速度').inputValue(),'1.5');
 step='paused transfer';
 await p.locator('.codex-aurora-launch').click();
 await p.locator('[data-tab=web]').click();
 await p.waitForTimeout(350);
 await p.getByTitle('设为背景').click();
 await p.waitForTimeout(700);
 assert.ok(await play.isVisible());
 await checkVideo();
 step='HUD resume';
 await p.keyboard.press('Alt+0');
 await pause.waitFor();
 const old=await sample();
 await p.waitForTimeout(700);
 assert.notDeepEqual(old,await sample());
 step='restore';
 await p.locator('.codex-aurora-launch').click();
 await p.locator('[data-tab=web]').click();
 await p.waitForTimeout(300);
 assert.equal(mode,'dock');
 await p.getByTitle('停止在线播放').click();
 await p.waitForTimeout(350);
 assert.equal(stops,1);
 assert.equal(await p.locator('.ca-web-player').count(),0);
 await p.evaluate(()=>Aurora.uninstall());
 await running;
 assert.equal((await exit)[0],0);
 console.log('WebView2 OK, navigation=1, dock/full/dock/wall/dock/wall/dock, video-only corners + restored page, focus pause recovered, manual pause retained, HUD controls OK, interactive frames=0, rendered='+count+', release=1');
} catch(e) {
 console.error('WebView2 failed',step,failed||e.name);
 process.exitCode=1;
} finally {
 if(probe?.exitCode===null)probe.kill();
 await browser.close();
}
