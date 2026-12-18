// Use one crisp neon-rose aurora emblem across Windows (16..256px) and the in-app workspace.
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';

function emblemSvg(size) {
  const small = size <= 32;
  const strokeW = small ? 2.4 : 1.7;
  const outerPad = small ? 1.4 : 1.2;
  const box = 32 - outerPad * 2;
  const rx = small ? 7.2 : 7.8;
  // Simplified bold prism-A + play chevron for <=32px so tray & taskbar icons stay sharp;
  // richer layered aurora ribbon and inner glow for >=40px.
  const ribbon = small
    ? `<path d="M5.5 22.5 C10 18.5, 22 13.5, 26.5 9.5" fill="none" stroke="url(#rose)" stroke-width="2.2" stroke-linecap="round" opacity="0.45"/>`
    : `<path d="M4.8 23.2 C10.5 19.2, 21.5 13.0, 27.2 8.8" fill="none" stroke="url(#rose)" stroke-width="2.4" stroke-linecap="round" opacity="0.42"/>
       <path d="M5.5 25.0 C12.0 21.8, 20.5 16.5, 26.8 12.2" fill="none" stroke="#FF85BC" stroke-width="1.1" stroke-linecap="round" opacity="0.35"/>`;

  const mark = small
    ? `<path d="M16 6.4 L25.2 24.4 L20.6 24.4 L16 14.8 L11.4 24.4 L6.8 24.4 Z" fill="url(#rose)" stroke="#FFE3F1" stroke-width="0.6" stroke-linejoin="round"/>
       <path d="M13.2 19.2 L20.2 19.2 L16.2 22.6 Z" fill="#FF4C97" stroke="#FFF2F8" stroke-width="0.6" stroke-linejoin="round"/>`
    : `<path d="M16 6.2 L25.4 24.6 L20.9 24.6 L16 14.6 L11.1 24.6 L6.6 24.6 Z" fill="url(#rose)" filter="url(#glow)" stroke="#FFD6EB" stroke-width="0.5" stroke-linejoin="round"/>
       <path d="M13.4 19.0 L19.8 19.0 L16 22.4 Z" fill="#FF4C97" stroke="#FFF0F7" stroke-width="0.55" stroke-linejoin="round"/>
       <path d="M9.0 9.6 Q16 5.2 23.0 9.6" fill="none" stroke="#FFFFFF" stroke-width="0.8" stroke-linecap="round" opacity="0.24"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#190818"/>
      <stop offset="55%" stop-color="#290B24"/>
      <stop offset="100%" stop-color="#110410"/>
    </linearGradient>
    <linearGradient id="rose" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FFA6D2"/>
      <stop offset="50%" stop-color="#FF4C97"/>
      <stop offset="100%" stop-color="#E61E76"/>
    </linearGradient>
    <linearGradient id="rim" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FF9DCE"/>
      <stop offset="55%" stop-color="#FF4C97"/>
      <stop offset="100%" stop-color="#B81960"/>
    </linearGradient>
    <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="0.9" result="blur"/>
      <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>
  <rect x="${outerPad}" y="${outerPad}" width="${box}" height="${box}" rx="${rx}" fill="url(#bg)" stroke="url(#rim)" stroke-width="${strokeW}"/>
  ${ribbon}
  ${mark}
</svg>`;
}

export async function makeIcon() {
  const executablePath = [process.env.CHROME_PATH, chromium.executablePath(),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p => p && existsSync(p));
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    const page = await browser.newPage();
    const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
    const svgs = sizes.map(emblemSvg);
    const frames = await page.evaluate(async ({ svgs, sizes }) => {
      const out = [];
      for (let i = 0; i < sizes.length; i++) {
        const size = sizes[i];
        const img = new Image();
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgs[i]);
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, size, size);
        out.push(canvas.toDataURL('image/png').split(',')[1]);
      }
      return out;
    }, { svgs, sizes });

    const head = Buffer.alloc(6 + 16 * sizes.length);
    head.writeUInt16LE(1, 2);
    head.writeUInt16LE(sizes.length, 4);
    let offset = head.length;
    const pngs = frames.map((data, i) => {
      const png = Buffer.from(data, 'base64'), p = 6 + i * 16;
      head[p] = head[p + 1] = sizes[i] % 256;
      head.writeUInt16LE(1, p + 4);
      head.writeUInt16LE(32, p + 6);
      head.writeUInt32LE(png.length, p + 8);
      head.writeUInt32LE(offset, p + 12);
      offset += png.length;
      return png;
    });
    await writeFile('dist/Aurora.ico', Buffer.concat([head, ...pngs]));
    const portrait = Buffer.from(frames[frames.length - 1], 'base64');
    await writeFile('dist/Aurora.png', portrait);
    await writeFile('windows/Portrait.png', portrait);
    await writeFile('src/aurora.png', portrait);
  } finally {
    await browser.close();
  }
}
