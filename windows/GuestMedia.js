// Runs only in Aurora's guest. No host objects, messages, page text or media URLs.
(() => {
  if (window !== top) return;
  let lostFocus, transfer, playDenied=false;
  function mainVideo() {
    let best=null, area=0;
    function scan(root) {
      for (const v of root.querySelectorAll('video')) {
        if (!v.videoWidth || v.ended || v.error) continue;
        const r=v.getBoundingClientRect();
        if (r.width*r.height>area) { area=r.width*r.height; best=v; }
      }
      for (const frame of root.querySelectorAll('iframe')) {
        if (frame.contentDocument && frame.clientWidth && frame.clientHeight) scan(frame.contentDocument);
      }
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) scan(el.shadowRoot);
      }
    }
    scan(document);
    return best;
  }
  // Raise the existing player into its document's top layer. Transform and
  // overflow on site wrappers cannot clip it there. Never reparent a video or
  // iframe (which can restart the stream), or fullscreen the user's desktop.
  let projected=null, layers=[], videoOnly=true;
  function project(video) {
    if(projected===video)return;
    for(const restore of layers.reverse())restore();
    layers=[];
    projected=video;
    for(let node=video;node;node=node.ownerDocument.defaultView.frameElement) {
      const doc=node.ownerDocument;
      const sheet=new doc.defaultView.CSSStyleSheet();
      sheet.replaceSync(`
        :root { scrollbar-width:none !important }
        [data-aurora-wall] {
          position:fixed !important; inset:0 !important;
          width:100vw !important; height:100vh !important;
          max-width:none !important; max-height:none !important;
          min-width:0 !important; min-height:0 !important;
          margin:0 !important; padding:0 !important; border:0 !important;
          border-radius:0 !important; transform:none !important;
          object-fit:cover !important; object-position:center !important;
          background:black !important; transition:none !important;
        }`);
      doc.adoptedStyleSheets.push(sheet);
      const popover=node.getAttribute('popover');
      const raise=!node.matches(':popover-open,:fullscreen');
      const controls=node===video && node.controls;
      node.setAttribute('data-aurora-wall','');
      if(controls)node.controls=false;
      if(raise) {
        node.popover='manual';
        node.showPopover();
      }
      layers.push(()=>{
        if(raise) {
          if(node.matches(':popover-open'))node.hidePopover();
          if(popover===null)node.removeAttribute('popover');
          else node.setAttribute('popover',popover);
        }
        if(controls)node.controls=true;
        node.removeAttribute('data-aurora-wall');
        doc.adoptedStyleSheets=doc.adoptedStyleSheets.filter(s=>s!==sheet);
      });
    }
  }
  function rememberPlaying() {
    const v=mainVideo();
    if (v && !v.paused) lostFocus={video:v,time:performance.now()};
  }
  function clearIntent() { lostFocus=transfer=null; }
  window.addEventListener('blur',rememberPlaying);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)rememberPlaying();},true);
  for(const name of ['pointerdown','keydown'])window.addEventListener(name,clearIntent,true);
  function play(v) {
    playDenied=false;
    v.play().catch(()=>{if(v===mainVideo() && v.paused)playDenied=true;});
  }
  function control(op,value) {
    if(op==='leave'){
      clearIntent();
      project(null);
      return null;
    }
    const v=mainVideo();
    if(op==='focus')videoOnly=value===1;
    project(videoOnly?v:null);
    if(op==='enter'){
      transfer=v && (!v.paused || (lostFocus?.video===v && performance.now()-lostFocus.time<1800)) ? v : null;
      lostFocus=null;
      playDenied=false;
    } else if(op==='settle') {
      // One check on handoff only. Never run a keep-playing loop.
      if(transfer && transfer===v && v.paused)play(v);
      clearIntent();
    }
    if(!v)return null;
    switch(op) {
      case 'toggle':
        clearIntent();
        if(v.paused)play(v);else v.pause();
        break;
      case 'unmute': v.muted=false; break;
      case 'volume': v.volume=Math.max(0,Math.min(100,value))/100; if(value>0)v.muted=false; break;
      case 'speed': v.playbackRate=Math.max(.25,Math.min(2,value)); break;
      case 'jump': case 'seek':
        if(Number.isFinite(v.duration))v.currentTime=Math.max(0,Math.min(v.duration,op==='jump'?v.currentTime+value:value));
        break;
    }
    return {paused:v.paused,muted:v.muted,focused:videoOnly,volume:Math.round(v.volume*100),speed:v.playbackRate,
      currentTime:Number.isFinite(v.currentTime)?v.currentTime:0,duration:Number.isFinite(v.duration)?v.duration:0,
      denied:playDenied&&v.paused};
  }
  Object.defineProperty(window,'__auroraGuestMedia',{value:control});
})();
