// Use the same transparent raster illustration for Explorer, the tray and the launcher.
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';

export async function makeIcon() {
  const executablePath = [process.env.CHROME_PATH, chromium.executablePath(),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p => p && existsSync(p));
  const browser = await chromium.launch({headless:true,executablePath});
  try {
    const page = await browser.newPage();
    const sizes = [16,20,24,32,40,48,64,96,128,256];
    const source = 'data:image/png;base64,' + (await readFile('src/aurora.png')).toString('base64');
    const frames = await page.evaluate(async ({source,sizes})=>{
      const logo=new Image();
      logo.src=source;
      await logo.decode();
      return sizes.map(size=>{
        const canvas=document.createElement('canvas');
        canvas.width=canvas.height=size;
        const ctx=canvas.getContext('2d');
        ctx.imageSmoothingQuality='high';
        ctx.drawImage(logo,0,0,size,size);
        return canvas.toDataURL().split(',')[1];
      });
    },{source,sizes});
    const head=Buffer.alloc(6+16*sizes.length);
    head.writeUInt16LE(1,2);
    head.writeUInt16LE(sizes.length,4);
    let offset=head.length;
    const pngs=frames.map((data,i)=>{
      const png=Buffer.from(data,'base64'), p=6+i*16;
      head[p]=head[p+1]=sizes[i]%256;
      head.writeUInt16LE(1,p+4);
      head.writeUInt16LE(32,p+6);
      head.writeUInt32LE(png.length,p+8);
      head.writeUInt32LE(offset,p+12);
      offset+=png.length;
      return png;
    });
    await writeFile('dist/Aurora.ico',Buffer.concat([head,...pngs]));
    await writeFile('dist/Aurora.png',pngs.at(-1));
  } finally { await browser.close(); }
}
