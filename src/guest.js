// All coordinates are CSS pixels relative to the client area. Clip the native
// window to the scrolling panel, including the sticky Aurora header.
function viewport(dock,mode) {
  const width=innerWidth,height=innerHeight;
  if(mode==='wall')return {width,height};
  if(document.querySelector('dialog[open],[role=dialog][aria-modal=true]'))return {width,height};
  if(mode==='full')return {width,height,left:0,top:72,right:width,bottom:height};
  // The bookmark popover sits in the DOM above the dock; the native view would hide it.
  if(dock.hasAttribute('data-covered'))return {width,height};
  const panel=dock.closest('[open]');
  if(!panel)return {width,height};
  const r=dock.getBoundingClientRect(),bounds=panel.getBoundingClientRect();
  const top=Math.max(r.top,panel.querySelector('.ca-header').getBoundingClientRect().bottom,0);
  const bottom=Math.min(r.bottom,bounds.bottom,height);
  const left=Math.max(r.left,bounds.left,0),right=Math.min(r.right,bounds.right,width);
  if(right-left<80 || bottom-top<60 || !dock.contains(document.elementFromPoint((left+right)/2,(top+bottom)/2)))
    return {width,height};
  return {width,height,left:Math.ceil(left),top:Math.ceil(top),right:Math.floor(right),bottom:Math.floor(bottom)};
}

// One outstanding request, one decoded frame. No URL or page script comes back
// from the guest, and no frame enters the document during interactive browsing.
export function browse(send,url,dock,canvas,onState,onError,muted) {
  let timer,layoutRaf=0,busy=false,closed=false,mode='dock',revision=0,ready=false;
  const ctx=canvas.getContext('2d',{alpha:false,desynchronized:true});
  const deadline=setTimeout(()=>onError('timeout'),20000);
  const fastUntil=performance.now()+1500;
  const queue=[{op:'open',url}];
  const playbackOps=new Set(['toggle','volume','speed','jump','seek','unmute','focus']);
  function schedule(delay=0) {
    if(closed || busy)return;
    clearTimeout(timer);
    timer=setTimeout(exchange,delay);
  }
  async function exchange(){
    busy=true;
    const version=revision;
    let dockShown=false,gotFrame=false;
    try{
      const bounds=ready?viewport(dock,mode):{width:innerWidth,height:innerHeight};
      const reply=await send({...queue.shift()||{op:'poll'},mode,muted,...bounds});
      if(closed)return;
      if(reply.error){onError(reply.error);return;}
      if(reply.ready && !ready){
        ready=dockShown=true;
        clearTimeout(deadline);
      }
      if(version===revision || !reply.ready)onState(reply);
      if(!closed && version===revision && mode==='wall' && reply.frame){
        gotFrame=true;
        const data=Uint8Array.fromBase64?Uint8Array.fromBase64(reply.frame):Uint8Array.from(atob(reply.frame),c=>c.charCodeAt(0));
        const bitmap=await createImageBitmap(new Blob([data],{type:'image/jpeg'}));
        try{
          if(closed || version!==revision)return;
          if(canvas.width!==bitmap.width)canvas.width=bitmap.width;
          if(canvas.height!==bitmap.height)canvas.height=bitmap.height;
          ctx?.drawImage(bitmap,0,0);
        }finally{bitmap.close();}
      }
    }catch{
      if(!closed)onError('bridge');
    }finally{
      busy=false;
      // The first ready reply reveals the dock. Send its bounds immediately.
      const delay=mode==='wall'?(gotFrame?16:45):!ready && performance.now()<fastUntil?25:250;
      schedule(dockShown || queue.length || version!==revision?0:delay);
    }
  }
  function layout(){
    if(!layoutRaf)layoutRaf=requestAnimationFrame(()=>{layoutRaf=0;schedule();});
  }
  window.addEventListener('scroll',layout,true);
  window.addEventListener('resize',layout);
  schedule();
  return {
    layout,
    move(next){
      if(mode===next)return;
      if(next!=='wall'){
        for(let i=queue.length-1;i>=0;i--)if(playbackOps.has(queue[i].op))queue.splice(i,1);
      }
      revision++;mode=next;schedule();
    },
    command(op,value){
      if(op==='mute')muted=!muted;
      else if(!playbackOps.has(op)||mode==='wall'){
        if(['volume','speed','seek'].includes(op) && queue.at(-1)?.op===op)queue.pop();
        queue.push({op,value});
      }
      schedule();
      return muted;
    },
    close(keepView=false){
      closed=true;
      clearTimeout(deadline);
      clearTimeout(timer);
      if(layoutRaf)cancelAnimationFrame(layoutRaf);
      window.removeEventListener('scroll',layout,true);
      window.removeEventListener('resize',layout);
      if(!keepView)send({op:'stop'}).catch(()=>onError('stop'));
    }
  };
}
