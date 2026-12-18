export const layouts = {
  auto: '自动', cover: '铺满', contain: '完整显示', double: '同步双屏', triple: '同步三屏', wings: '柔光侧翼', tile: '横向平铺'
};
export const intervals = { 0: '手动切换', 30: '30 秒', 60: '1 分钟', 120:'2 分钟', 300: '5 分钟', 600:'10 分钟', 900: '15 分钟', 1800:'30 分钟', 3600: '1 小时' };
export const BROWSE_IMAGE_SECONDS = 10;
export const defaults = {
  enabled: true, layout: 'auto', shade: 58, blur: 0, glass: true,
  interval: 0, groupInterval: 30, shuffle: false, browse: false, volume: 35, muted:false, speed: 1, pauseOnBlur: false, pauseHidden:true, reduceMotion:true, smooth: true,
  economy:false, align:50, resume:true, flip:false, filter:'original'
};
export const filters = { original:'原图', mono:'黑白', warm:'暖调', cool:'冷调', vivid:'鲜艳' };
export const itemKeys = ['layout','shade','blur','align','volume','muted','speed','flip','filter'];
export const speeds = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
export const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

export function preferences(value) {
  const output = { ...defaults };
  if (!value || typeof value !== 'object') return output;
  for (const key of ['enabled', 'glass', 'flip', 'shuffle', 'browse', 'pauseOnBlur', 'smooth','muted','pauseHidden','reduceMotion','economy','resume']) {
    if (typeof value[key] === 'boolean') output[key] = value[key];
  }
  for (const [key, max] of [['shade', 95], ['blur', 32], ['volume', 100], ['align',100]]) {
    if (Number.isFinite(value[key])) output[key] = clamp(Math.round(value[key]), 0, max);
  }
  if (typeof value.layout === 'string' && Object.hasOwn(layouts, value.layout)) output.layout = value.layout;
  if (Number.isInteger(value.interval) && Object.hasOwn(intervals, value.interval)) output.interval = value.interval;
  if (output.interval) output.groupInterval = output.interval;
  else if (Number.isInteger(value.groupInterval) && value.groupInterval>0 && Object.hasOwn(intervals,value.groupInterval))
    output.groupInterval = value.groupInterval;
  if (typeof value.filter==='string' && Object.hasOwn(filters,value.filter)) output.filter=value.filter;
  if (speeds.includes(value.speed)) output.speed = value.speed;
  return output;
}

export const isStill = item => item?.kind==='image' && !/\.gif$/i.test(item.file.name);

export function mediaKind(file) {
  if (!file?.size) return null;
  const mime = file.type.toLowerCase();
  if (/^video\/(mp4|webm|x-matroska|quicktime|mkv)$/.test(mime)) return 'video';
  if (/^image\/(jpeg|png|gif|webp|avif)$/.test(mime)) return 'image';
  if (mime && mime !== 'application/octet-stream') return null;
  if (/\.(mp4|webm|mkv|mov)$/i.test(file.name)) return 'video';
  if (/\.(jpe?g|png|gif|webp|avif)$/i.test(file.name)) return 'image';
  return null;
}

// AGY Aurora's portrait thresholds. A narrow window always uses a single panel.
export function panelCount(layout, width, height, mediaWidth, mediaHeight) {
  if (width < 760) return 1;
  if (layout === 'tile' && mediaWidth && mediaHeight) return clamp(Math.ceil(width * mediaHeight / (height * mediaWidth)),1,12);
  if (layout === 'double') return 2;
  if (layout === 'triple') return 3;
  if (layout !== 'auto' || !mediaWidth || !mediaHeight) return 1;
  const ratio = width / Math.max(1, height);
  const image = mediaWidth / mediaHeight;
  if (ratio < 1.25 || image >= 0.95) return 1;
  if (width >= 1100 && ratio / image >= 2.65) return 3;
  return ratio / image >= 1.65 ? 2 : 1;
}

export function canvasSize(w, h, dpr) {
  const scale = Math.min(dpr, 1920 / Math.max(w, h), Math.sqrt(2073600 / (w * h)));
  return [w, h].map(n => Math.max(1, Math.round(n * scale)));
}

export function coverCrop(w, h, targetW, targetH) {
  const scale = Math.min(w / targetW, h / targetH);
  const cw = targetW * scale, ch = targetH * scale;
  return [(w - cw) / 2, (h - ch) / 2, cw, ch];
}

export function nextIndex(index, length, step, shuffle, random = Math.random) {
  if (length < 2) return length - 1;
  if (shuffle && step > 0) return (index + 1 + Math.floor(random() * (length - 1))) % length;
  return (index + step + length) % length;
}

export function timecode(value) {
  const t = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  const two = n => String(n).padStart(2, '0');
  return (t >= 3600 ? Math.floor(t / 3600) + ':' : '') + two(Math.floor(t / 60) % 60) + ':' + two(t % 60);
}

export function isAuxiliary(href) {
  const url = new URL(href);
  return url.searchParams.get('initialRoute') === '/avatar-overlay' ||
    url.pathname.endsWith('/avatar-overlay-composition-surface.html');
}
