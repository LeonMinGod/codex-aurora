// The desktop host only accepts catalog IDs. A file-backed Blob URL lets the
// browser seek a large movie without copying the video into JS memory.
export function desktopBridge(signal, visibility) {
  const pending = [];
  const events = [];
  let current, waiter, lastEvent, seq = 0;
  function send(kind,ids=[],cancel,guest) {
    if (signal.aborted || cancel?.aborted) return Promise.reject(new Error('cancelled'));
    return new Promise((resolve,reject) => {
      const job = {kind, ids, guest, seq:++seq, resolve, reject};
      const stop=()=>{
        const index=pending.indexOf(job);
        if (index>=0) pending.splice(index,1);
        if (current === job) current=null;
        job.clean();
        job.reject(new Error('cancelled'));
      };
      job.timeout=setTimeout(stop,kind==='link'||kind==='storage' ? 300000 : 25000);
      cancel?.addEventListener('abort',stop,{once:true});
      job.clean=()=>{
        clearTimeout(job.timeout);
        cancel?.removeEventListener('abort',stop);
      };
      if (kind==='media') pending.unshift(job);
      else pending.push(job);
      waiter?.();
    });
  }
  function next() {
    if (signal.aborted) return null;
    return new Promise(resolve=>{
      waiter?.();
      const ready=()=>{
        clearTimeout(timer);
        waiter=null;
        if (!current) current=pending.shift();
        if (!current) return resolve({kind:'idle'});
        const {seq,kind,ids,guest}=current;
        resolve({seq,kind,ids,guest});
      };
      const timer=setTimeout(ready,2000);
      waiter=ready;
      if (current || pending.length) ready();
    });
  }
  function input(seq) {
    if (!current || seq!==current.seq || !['posters','media'].includes(current.kind)) return null;
    const el=document.createElement('input');
    el.type='file';
    el.multiple=true;
    current.input=el;
    return el;
  }
  function finish(seq, data) {
    if (seq!==current?.seq) return false;
    const job=current;
    current=null;
    job.clean();
    if (!data) job.reject(new Error('media unavailable'));
    else if (!['posters','media'].includes(job.kind)) job.resolve(data);
    else {
      const files=Array.from(job.input?.files || []);
      if (files.length!==data.length) job.reject(new Error('missing files'));
      else job.resolve(new Map(data.map((id,i)=>[id,files[i]])));
    }
    return true;
  }
  signal.addEventListener('abort',()=>{
    for (const job of pending.splice(0)) {
      job.clean();
      job.reject(new Error('closed'));
    }
    if (current) finish(current.seq,null);
    waiter?.();
  },{once:true});
  return {
    next, input, finish,
    setHidden: visibility,
    syncWindow: () => waiter?.(),
    report(code) {
      // A looping video fires "playing" on every lap. Repeats carry no new state.
      if (code === lastEvent) return;
      lastEvent = code;
      if (events.length === 24) events.shift();
      events.push(code);
    },
    takeEvents: () => events.splice(0),
    guest:request=>send('guest',[],null,request),
    scan:()=>send('catalog'),
    resume:id=>send('resume',[id]),
    link:()=>send('link'),
    unlink:id=>send('unlink',[id]),
    reveal:id=>send('reveal',[id]),
    storage:(op='get')=>send('storage',[op]),
    posters:(ids,cancel)=>send('posters',ids,cancel),
    async file(id,cancel) {
      const files=await send('media',[id],cancel);
      const file=files.get(id);
      if (!file?.size) throw new Error('media unavailable');
      return file;
    }
  };
}
