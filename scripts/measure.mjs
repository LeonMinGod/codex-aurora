// Local diagnostic. Print timings only, never paths, file names or frames.
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';

const base = join(process.env.APPDATA, 'AGY Lab', 'gemini', 'agy-lab', 'plugin_data', 'agy-aurora', 'wallpapers');
const file = process.env.AURORA_BENCH_SOURCE || await (async () => {
  const data = JSON.parse(await readFile(join(base, 'library.json'), 'utf8'));
  const row = data.items.find(i => i.ext === 'mp4' && i.kind === 'managed' && i.height >= 2160);
  if (!row || !/^[a-f0-9]{64}$/i.test(row.sha256)) throw Error('Set AURORA_BENCH_SOURCE to a local MP4 file');
  return join(base, 'blobs', row.sha256 + '.mp4');
})();
const js = await readFile(process.argv[2] || 'dist/Aurora.js', 'utf8');
const browser = await chromium.launch({channel:'chrome', headless: true});
try {
  const session=await browser.newBrowserCDPSession();
  const {gpu}=await session.send('SystemInfo.getInfo');
  const features=gpu.featureStatus;
  console.log('Chrome GPU',JSON.stringify({
    compositing:features.gpu_compositing,videoDecode:features.video_decode,canvas:features.canvas_oop_rasterization
  }));
  await session.detach();
  for (const layout of ['cover','triple']) {
    const p = await browser.newPage({viewport:{width:1432,height:1013}});
    const media=await p.context().newCDPSession(p);
    let platformDecoder=null;
    media.on('Media.playerPropertiesChanged',({properties})=>{
      for(const {name,value} of properties) {
        if(name==='kIsPlatformVideoDecoder' && ['true','false'].includes(value)) platformDecoder=value==='true';
      }
    });
    await media.send('Media.enable');
    await p.goto(pathToFileURL(resolve('dist/preview.html')).href);
    await p.evaluate(() => Aurora.uninstall());
    await p.addScriptTag({content:js});
    await p.evaluate(() => {
      localStorage.setItem('codex-aurora.preferences.v1', JSON.stringify({glass:true,shade:23}));
      Aurora.install();
    });
    if (!await p.locator('.codex-aurora-panel[open]').count()) await p.locator('.codex-aurora-launch').click();
    await p.locator('input[type=file]').setInputFiles(file);
    await p.waitForFunction(() => document.querySelector('video')?.currentTime > .6);
    await p.getByLabel('画面布局',{exact:true}).selectOption(layout);
    await p.keyboard.press('Escape');
    await p.waitForFunction(n=>document.querySelector('.codex-aurora-stage')?.dataset.panels===n,layout==='triple'?'3':'1');
    const stats = await p.evaluate(async () => {
      const v = document.querySelector('video');
      const start = v.getVideoPlaybackQuality(), t = performance.now();
      let ticks = 0, long = 0, last = t;
      await new Promise(done => {
        function tick(now) {
          ticks++;
          if(now-last > 50) long++;
          last = now;
          if (now - t < 4200) requestAnimationFrame(tick); else done();
        }
        requestAnimationFrame(tick);
      });
      const end = v.getVideoPlaybackQuality(), seconds = (performance.now() - t) / 1000;
      const total = end.totalVideoFrames - start.totalVideoFrames;
      const dropped = end.droppedVideoFrames - start.droppedVideoFrames;
      return {size:[v.videoWidth,v.videoHeight], panels: v.parentNode.dataset.panels, total, dropped,
        presentedPerSec: +((total-dropped)/seconds).toFixed(1), uiFps: +(ticks/seconds).toFixed(1), gapsOver50ms:long};
    });
    console.log(layout, JSON.stringify({...stats,platformDecoder}));
    await media.detach();
    await p.close();
  }
} finally { await browser.close(); }
