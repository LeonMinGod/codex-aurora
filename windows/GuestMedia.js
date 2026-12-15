// Runs only in Aurora's guest. No host objects, messages, page text or media URLs.
(() => {
  if (window !== top) return;
  let lostFocus, transfer, playDenied=false;
  function mainVideo() {
    let best=null, area=0;
    function scan(doc) {
      for (const v of doc.querySelectorAll('video')) {
        if (!v.videoWidth || v.ended || v.error) continue;
        const r=v.getBoundingClientRect();
        if (r.width*r.height>area) { area=r.width*r.height; best=v; }
      }
      for (const frame of doc.querySelectorAll('iframe')) {
        if (frame.contentDocument && frame.clientWidth && frame.clientHeight) scan(frame.contentDocument);
      }
    }
    scan(document);
    return best;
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
    const v=mainVideo();
    if(op==='enter'){
      transfer=v && (!v.paused || (lostFocus?.video===v && performance.now()-lostFocus.time<1800)) ? v : null;
      lostFocus=null;
      playDenied=false;
    } else if(op==='settle') {
      // One check on handoff only. Never run a keep-playing loop.
      if(transfer && transfer===v && v.paused)play(v);
      clearIntent();
    } else if(op==='leave')clearIntent();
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
    return {paused:v.paused,muted:v.muted,volume:Math.round(v.volume*100),speed:v.playbackRate,
      currentTime:Number.isFinite(v.currentTime)?v.currentTime:0,duration:Number.isFinite(v.duration)?v.duration:0,
      denied:playDenied&&v.paused};
  }
  Object.defineProperty(window,'__auroraGuestMedia',{value:control});
})();
