import { panelCount, canvasSize, coverCrop } from './model.js';

const html = document.documentElement;
const ACTIVE = 'data-codex-aurora';
export const PEEK = 'data-codex-aurora-peek';

// Only the current item owns an object URL. One decoder feeds all the panels.
export function createScene({ changed, failed, blocked, ended, samplePoster, report }) {
  const layer = document.createElement('div');
  layer.className = 'codex-aurora-wall';
  layer.setAttribute('aria-hidden', 'true');
  layer.inert = true;
  const stage = document.createElement('div');
  stage.className = 'codex-aurora-stage';
  layer.append(stage);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
  let item, media, url, config, sourceEvents, frame, ready = false, panels = 0;
  let requestedPlay;
  let sourceWidth, sourceHeight;
  // The wall always stays behind the host, including while the library is open.
  // The monitor is a small paint-only copy and cannot start another audio stream.
  let dock, mirrorJob, mirrorFrame, spare, still;
  const monitor=document.createElement('canvas');
  monitor.width=416;
  monitor.height=234;
  const mirror=monitor.getContext('2d');
  function paintPreview() {
    if (!dock || !ready) return;
    if (item.kind==='video' && media.readyState<2) return;
    const tiled = !canvas.isConnected && panels > 1;
    const src=still || (canvas.isConnected ? canvas : media);
    const w=src.videoWidth || src.naturalWidth || src.width;
    const h=src.videoHeight || src.naturalHeight || src.height;
    if (!w || !h) return;
    mirror.clearRect(0,0,monitor.width,monitor.height);
    if (tiled) {
      const slotW = monitor.width / panels;
      const crop = coverCrop(w, h, slotW, monitor.height);
      crop[1] = (h - crop[3]) * config.align / 100;
      for (let i = 0; i < panels; i++) {
        const x = Math.round(slotW * i);
        mirror.drawImage(src, ...crop, x, 0, Math.round(slotW * (i + 1)) - x, monitor.height);
      }
      return;
    }
    if (config.layout === 'wings') {
      mirror.save();
      mirror.filter = 'blur(10px)';
      mirror.globalAlpha = 0.8;
      const bgScale = Math.max(monitor.width / w, monitor.height / h) * 1.12;
      mirror.drawImage(src, (monitor.width - w * bgScale) / 2, (monitor.height - h * bgScale) / 2, w * bgScale, h * bgScale);
      mirror.restore();
    }
    const fit=config.layout==='contain' || config.layout==='wings';
    const k=(fit ? Math.min : Math.max)(monitor.width/w,monitor.height/h);
    mirror.drawImage(src,(monitor.width-w*k)/2,(monitor.height-h*k)*(fit ? .5 :config.align/100),w*k,h*k);
  }
  function stopPreview(){
    clearInterval(mirrorJob);
    if(mirrorFrame!=null)media?.cancelVideoFrameCallback?.(mirrorFrame);
    mirrorFrame=null;
  }
  function place() {
    if (!layer.isConnected) document.body.prepend(layer);
    stopPreview();
    if (dock) { dock.hidden = true; dock.style.removeProperty('--codex-aurora-shade'); }
    dock=config.dock?.isConnected ? config.dock : null;
    if (!dock) { monitor.remove(); return; }
    dock.hidden=false;
    dock.style.setProperty('--codex-aurora-shade', config.shade + '%');
    dock.replaceChildren(monitor);
    paintPreview();
    if(item.kind==='video'){
      const source=media;
      let last=0;
      const tick=now=>{
        if(!dock || source!==media)return;
        if(now-last>=30){paintPreview();last=now;}
        mirrorFrame=source.requestVideoFrameCallback(tick);
      };
      mirrorFrame=source.requestVideoFrameCallback(tick);
    } else if (!config.paused && /\.gif$/i.test(item.file.name)) mirrorJob=setInterval(paintPreview,50);
  }
  const updateMode = () => {
    const fast = item.kind === 'video' && config.smooth;
    html.toggleAttribute('data-codex-aurora-smooth', fast);
    html.setAttribute(ACTIVE, config.glass ? 'glass' : 'plain');
    const effects={mono:'grayscale(1)',warm:'sepia(.32) saturate(1.12)',cool:'hue-rotate(18deg) saturate(.88)',vivid:'saturate(1.4)'};
    const blur=config.blur && !fast ? 'blur('+config.blur+'px)' : '';
    stage.style.filter=monitor.style.filter=[effects[config.filter],blur].filter(Boolean).join(' ') || 'none';
    stage.style.transform=monitor.style.transform=config.flip?'scaleX(-1)':'none';
  };

  function clearFrame() {
    if (frame != null) media.cancelVideoFrameCallback(frame);
    frame = null;
  }

  function draw() {
    if (!ready || panels < 2 || item.kind !== 'video' || media.readyState < 2) return;
    const w = canvas.width / panels, h = canvas.height;
    const crop = coverCrop(sourceWidth, sourceHeight, w, h);
    crop[1]=(sourceHeight-crop[3])*config.align/100;
    const side = config.economy && !spare;
    for (let i = 0; i < panels; i++) {
      if (config.economy && !side && i!==Math.floor((panels-1)/2)) continue;
      const x = Math.round(w * i);
      ctx.drawImage(media, ...crop, x, 0, Math.round(w * (i + 1)) - x, h);
    }
    spare=true;
    if (!media.paused && frame == null) {
      const source = media;
      const handle = media.requestVideoFrameCallback(() => {
        if (source !== media || frame !== handle) return;
        frame = null;
        draw();
      });
      frame = handle;
    }
  }

  function resize() {
    if (!ready) return;
    const video = item.kind === 'video';
    const count = panelCount(config.layout, innerWidth, innerHeight,
      video ? media.videoWidth : media.naturalWidth,
      video ? media.videoHeight : media.naturalHeight);
    const splitVideo = video && count > 1;
    const wings=config.layout==='wings';
    media.style.objectFit = wings || config.layout==='contain' ? 'contain' : 'cover';
    media.style.objectPosition='50% '+config.align+'%';
    for(const copy of stage.querySelectorAll('img'))copy.style.objectPosition=media.style.objectPosition;
    if (wings && !stage.classList.contains('ca-wings')) {
      const back=document.createElement('canvas');
      back.className='ca-wings-back';
      back.width=240;back.height=140;
      back.getContext('2d').drawImage(media,0,0,240,140);
      stage.classList.add('ca-wings');
      stage.prepend(back);
    } else if (!wings) {
      stage.classList.remove('ca-wings');
      stage.querySelector('.ca-wings-back')?.remove();
    }
    if (count !== panels) {
      clearFrame();
      panels = count;
      if (still) {
        still=null;
        media.hidden=false;
      }
      stage.dataset.panels = String(count);
      media.hidden = splitVideo;
      // Keep the decoder mounted when switching layouts to avoid a playback interruption.
      for (const child of [...stage.children]) if (child !== media && child!==still && !child.classList.contains('ca-wings-back')) child.remove();
      if (splitVideo) stage.append(canvas);
      if (!video) {
        for (let i = 1; i < count; i++) stage.append(media.cloneNode());
        freezeImage();
      }
    }
    if (splitVideo) {
      spare=false;
      const dpr =
        config.smooth ? Math.min(1, 1280/innerWidth, 800/innerHeight) : devicePixelRatio;
      const [w, h] = canvasSize(innerWidth, innerHeight, dpr);
      if (w !== canvas.width || h !== canvas.height) {
        canvas.width = w;
        canvas.height = h;
      }
      draw();
    }
    paintPreview();
  }

  function freezeImage() {
    if (!ready || item.kind!=='image') return;
    if (config.paused && !still) {
      still=document.createElement('canvas');
      [still.width,still.height]=canvasSize(media.naturalWidth,media.naturalHeight,1);
      still.getContext('2d').drawImage(media,0,0,still.width,still.height);
      for (const image of stage.querySelectorAll('img')) {
        const hold=still.cloneNode();
        hold.className='ca-still';
        hold.style.cssText=image.style.cssText;
        hold.getContext('2d').drawImage(still,0,0);
        image.hidden=true;
        stage.append(hold);
      }
    } else if (!config.paused && still) {
      still=null;
      for(const hold of stage.querySelectorAll('.ca-still')) hold.remove();
      for(const image of stage.querySelectorAll('img')) image.hidden=false;
    }
  }
  // Retain a small still during an asynchronous file handoff, never two players.
  let handoff;
  function reset(replacing=false) {
    if (replacing && ready && layer.isConnected) {
      const source=still || (canvas.isConnected ? canvas : media);
      const width=source.videoWidth || source.naturalWidth || source.width;
      const height=source.videoHeight || source.naturalHeight || source.height;
      if(width && height){
        const frame=document.createElement('canvas');
        frame.width=Math.min(960,innerWidth);
        frame.height=Math.max(1,Math.round(frame.width*innerHeight/innerWidth));
        frame.className='ca-handoff';
        const ctx=frame.getContext('2d');
        const copies=canvas.isConnected?1:Math.max(1,panels);
        if(ctx)try{
          const w=frame.width/copies;
          const crop=coverCrop(width,height,w,frame.height);
          for(let i=0;i<copies;i++)ctx.drawImage(source,...crop,i*w,0,w,frame.height);
          handoff=frame;
        }catch{handoff=null;}
      }
    }
    if(!replacing)handoff=null;
    stopPreview();
    monitor.remove();
    still=null;
    stage.classList.remove('ca-wings');
    clearFrame();
    sourceEvents?.abort();
    requestedPlay = null;
    ready = false;
    panels = 0;
    if (item?.kind === 'video') {
      media.pause();
      media.removeAttribute('src');
      media.load();
    }
    if (item?.kind === 'image') media.removeAttribute('src');
    stage.replaceChildren();
    if(handoff)stage.append(handoff);
    else layer.remove();
    if (dock) { dock.hidden = true; dock.style.removeProperty('--codex-aurora-shade'); }
    dock = null;
    if(!handoff){
      html.removeAttribute(ACTIVE);
      html.removeAttribute('data-codex-aurora-smooth');
    }
    html.removeAttribute(PEEK);
    if (url) URL.revokeObjectURL(url);
    canvas.width = canvas.height = 1;
    item = media = url = null;
  }

  function playback() {
    if (!ready) return;
    if (item.kind!=='video') {
      freezeImage();
      paintPreview();
      return;
    }
    const shouldLoop = !(config.browse && config.canStep);
    if (media.loop !== shouldLoop) media.loop = shouldLoop;
    if (media.muted !== config.muted) media.muted = config.muted;
    if (media.volume !== config.volume / 100) media.volume = config.volume / 100;
    if (media.playbackRate !== config.speed) media.playbackRate = config.speed;
    if (config.paused) {
      requestedPlay = null;
      media.pause();
      clearFrame();
      draw();
    } else if (!requestedPlay) {
      const source = media;
      const attempt = requestedPlay = source.play();
      attempt.catch(error => {
        if (source !== media || requestedPlay !== attempt) return;
        requestedPlay = null;
        report(error.name === 'NotAllowedError' ? 'play-policy' : 'play-error');
        blocked(error.name,source.muted);
      });
    }
  }

  function start(next) {
    item = next;
    const video = item.kind === 'video';
    media = document.createElement(video ? 'video' : 'img');
    sourceEvents = new AbortController();
    const on = (type, listener) => media.addEventListener(type, listener, { signal: sourceEvents.signal });
    on('error', () => {
      report(media.error ? 'decode-' + media.error.code : 'file-error');
      const problem = item.stream ? '当前窗口无法读取该素材。请确认原文件仍在，或用「导入本地文件」直接播放。' :
        video ? '视频无法播放，请换用兼容的 MP4 或 WebM 编码。' : '图片加载失败，请重新选择文件。';
      reset();
      failed(problem);
    });
    if (video) {
      const source = media;
      media.muted = true;
      media.loop = !(config?.browse && config?.canStep);
      media.playsInline = true;
      media.preload = 'auto';
      on('ended', () => { if (source === media && !media.loop) ended?.(); });
      on('timeupdate', () => {
        changed();
        const back=stage.querySelector('.ca-wings-back');
        if (back && !media.paused && media.readyState>=2) back.getContext('2d').drawImage(media,0,0,240,140);
      });
      on('pause', () => report('paused'));
      on('playing', () => { report(media.muted ? 'playing-muted' : 'playing'); draw(); });
      on('seeked', ()=>{draw();paintPreview();});
    } else {
      media.alt = '';
    }
    on(video ? 'loadeddata' : 'load', () => {
      if (video && (!media.videoWidth || !media.videoHeight)) {
        report('decode-4');
        reset();
        failed('视频无法播放：画面编码不受支持（如 mp4v 或部分 HEVC），请换用 H.264 MP4 或 WebM。');
        return;
      }
      handoff?.remove();
      handoff=null;
      ready = true;
      place();
      if (video) {
        sourceWidth = media.videoWidth;
        sourceHeight = media.videoHeight;
      }
      updateMode();
      resize();
      playback();
      report(video ? (config.paused ? 'paused' : 'video-ready') : 'image-ready');
      changed();
      if (video && !item.poster && !samplePoster(item, media)) {
        const target = item, source = media;
        source.requestVideoFrameCallback?.(() => {
          if (source === media && item === target) samplePoster(target, source);
        });
      }
    });
    stage.append(media);
    if (item.open) {
      const controller=sourceEvents;
      const source=media;
      item.open(controller.signal).then(file=>{
        if (controller.signal.aborted || source!==media) return;
        source.src = url = URL.createObjectURL(file);
      }).catch(()=>{
        if (!controller.signal.aborted && source===media) source.dispatchEvent(new Event('error'));
      });
    } else {
      if (!item.stream) url = URL.createObjectURL(item.file);
      media.src = item.stream || url;
    }
  }

  function update(next, options) {
    const prev = config;
    config = options;
    if (item !== next) {
      reset(Boolean(next));
      if (next) start(next);
    }
    if (!item) return;
    layer.style.setProperty('--codex-aurora-shade', options.shade + '%');
    if (options.dock?.isConnected) options.dock.style.setProperty('--codex-aurora-shade', options.shade + '%');
    if (!ready) return;
    if (prev.dock !== options.dock || !layer.isConnected || (item.kind==='image' && prev.paused!==options.paused)) place();
    updateMode();
    html.toggleAttribute(PEEK, options.peek);
    if (prev.dock !== options.dock || prev.layout !== options.layout || prev.smooth !== options.smooth || prev.economy!==options.economy || prev.align!==options.align) {
      if (still) {
        still=null;
        for(const hold of stage.querySelectorAll('.ca-still')) hold.remove();
        for(const img of stage.querySelectorAll('img')) img.hidden=false;
      }
      resize();
      paintPreview();
    }
    playback();
  }

  return {
    update, reset, resize,
    repair() {
      if (!ready || layer.isConnected) return;
      place();
      updateMode();
      report('wall-reattached');
      if (item.kind === 'video' && media.paused && !config.paused) {
        requestedPlay = null;
        playback();
      }
    },
    get video() { return item?.kind === 'video' ? media : null; },
    get visible() { return ready; }
  };
}
