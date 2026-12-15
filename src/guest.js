// All coordinates are CSS pixels relative to the client area. Clip the native
// window to the scrolling panel, including the sticky Aurora header.
function viewport(dock,mode) {
  const width=innerWidth,height=innerHeight;
  if(mode==='wall')return {width,height};
  if(document.querySelector('dialog[open],[role=dialog][aria-modal=true]'))return {width,height};
  if(mode==='full')return {width,height,left:0,top:72,right:width,bottom:height};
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
  let timer,busy=false,closed=false,mode='dock',revision=0,ready=false;
  const deadline=setTimeout(()=>onError('timeout'),20000);
  const queue=[{op:'open',url}];
  const playbackOps=new Set(['toggle','volume','speed','jump','seek','unmute']);
  function schedule(delay=0) {
    if(closed || busy)return;
    clearTimeout(timer);
    timer=setTimeout(exchange,delay);
  }
  async function exchange(){
    busy=true;
    const version=revision;
    let dockShown=false;
    try{
      const reply=await send({...queue.shift()||{op:'poll'},mode,muted,...viewport(dock,mode)});
      if(closed)return;
      if(reply.error){onError(reply.error);return;}
      if(reply.ready && !ready){
        ready=dockShown=true;
        clearTimeout(deadline);
      }
      if(version===revision || !reply.ready)onState(reply);
      if(!closed && version===revision && mode==='wall' && reply.frame){
        const data=Uint8Array.fromBase64(reply.frame);
        const bitmap=await createImageBitmap(new Blob([data],{type:'image/jpeg'}));
        try{
          if(closed || version!==revision)return;
          if(canvas.width!==bitmap.width)canvas.width=bitmap.width;
          if(canvas.height!==bitmap.height)canvas.height=bitmap.height;
          canvas.getContext('2d',{alpha:false}).drawImage(bitmap,0,0);
        }finally{bitmap.close();}
      }
    }catch{
      if(!closed)onError('bridge');
    }finally{
      busy=false;
      // The first ready reply reveals the dock. Send its bounds immediately.
      schedule(dockShown || queue.length || version!==revision?0:mode==='wall'?16:90);
    }
  }
  function layout(){schedule();}
  window.addEventListener('scroll',layout,true);
  window.addEventListener('resize',layout);
  schedule();
  return {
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
    close(){
      closed=true;
      clearTimeout(deadline);
      clearTimeout(timer);
      window.removeEventListener('scroll',layout,true);
      window.removeEventListener('resize',layout);
      send({op:'stop'}).catch(()=>onError('stop'));
    }
  };
}
