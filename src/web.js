// Keep embedded content inside the host's permitted HTTPS player origins.
// External pages never receive a desktop bridge, opener or host permissions.
export function webTarget(text, smart=true) {
  let url;
  try {url=new URL(text.trim());} catch{return null;}
  if (url.protocol!=='https:' || url.username || url.password || url.port) return null;
  const {hostname:host,pathname:path,searchParams:args}=url;
  if (/\.(mp4|webm|mov|mkv)$/i.test(path))return {kind:'video',src:url.href};
  if (/\.(png|webp|avif|jpe?g|gif)$/i.test(path))return {kind:'image',src:url.href};
  if (smart && ['youtube.com','www.youtube.com','m.youtube.com','youtu.be'].includes(host)){
    const id=host==='youtu.be'?path.split('/')[1]:args.get('v') || path.match(/^\/(?:embed|shorts|live)\/([\w-]+)/)?.[1];
    if (/^[\w-]{11}$/.test(id||'')) return {kind:'frame',src:'https://www.youtube.com/embed/'+id};
  }
  if (smart && ['www.vimeo.com','vimeo.com'].includes(host) && /^\/\d+$/.test(path))
    return {kind:'frame',src:'https://player.vimeo.com/video'+path};
  if ((host==='www.youtube.com' && /^\/embed\/[\w-]{11}/.test(path)) ||
      (host==='player.vimeo.com' && /^\/video\/\d+/.test(path)))return {kind:'frame',src:url.href};
  return {kind:'external',src:url.href};
}

export function browserPane({el,button},actions,signal) {
  const root=el('div','ca-browser');
  const form=el('form','ca-address');
  const address=el('input');
  address.type='url';
  address.placeholder='HTTPS 视频、图片直链或 YouTube / Vimeo 链接';
  address.setAttribute('aria-label','网页地址');
  const go=button('play','打开网址',()=>open(address.value),'打开');
  const fav=button('heart','添加书签',()=>remember(address.value,true));
  const ext=el('a','ca-link','外部打开 ↗');
  ext.target='_blank';ext.rel='noopener noreferrer';ext.hidden=true;
  form.append(address,go,fav,ext);
  form.onsubmit=e=>{e.preventDefault();open(address.value);};
  const dock=el('div','ca-web-dock');
  const note=el('p','ca-hint','网页仅在你打开链接后加载。支持媒体直链和允许嵌入的播放器。');
  const tools=el('div','ca-tools');
  const apply=button('eye','设为网页背景',()=>{actions.close();place(false);},'设为网页背景');
  const full=button('grid','网页全屏交互',()=>interact(),'全屏交互');
  const exit=button('close','停止网页',stop,'返回本地壁纸');
  tools.append(apply,full,exit);
  const links=el('div','ca-web-links');
  const saved=el('div'),history=el('div');
  links.append(saved,history);
  root.append(form,note,dock,tools,links);
  let smart=true,player,target,live,active=false,interactive=false;
  const back=button('close','退出网页交互',()=>interact(false),'返回会话 · Esc');
  back.classList.add('codex-aurora-ui','codex-aurora-back');
  back.hidden=true;document.body.append(back);
  const key='codex-aurora.web.v1';
  let store={favorites:[],history:[]};
  try {
    const raw=JSON.parse(localStorage.getItem(key));
    for(const field of Object.keys(store)) if(Array.isArray(raw?.[field]))
      store[field]=raw[field].filter(s=>typeof s==='string'&&webTarget(s)).slice(0,field==='history'?30:200);
  }catch{}
  function showLinks(){
    for(const [slot,field,name] of [[saved,'favorites','书签'],[history,'history','最近访问']]){
      const items=store[field];
      const heading=el('div','codex-aurora-row');
      heading.append(el('strong','codex-aurora-grow',name+' · '+items.length));
      if(field==='history'&&items.length)heading.append(button('trash','清空访问记录',()=>{store.history=[];save();},'清空'));
      slot.replaceChildren(heading);
      for (const u of items) {
        const row=el('div','codex-aurora-row');
        const link=button('play','打开 '+new URL(u).hostname,()=>open(u),new URL(u).hostname+new URL(u).pathname);
        link.classList.add('codex-aurora-grow');
        row.append(link,button('trash','移除记录',()=>{store[field]=items.filter(v=>v!==u);save();}));
        slot.append(row);
      }
    }
  }
  function save(){
    try {localStorage.setItem(key,JSON.stringify(store));}catch{note.textContent='无法保存本机记录。';}
    showLinks();
    fav.setAttribute('aria-pressed',String(store.favorites.includes(address.value)));
  }
  function remember(text,star=false){
    if (!webTarget(text)) {note.textContent='请输入有效的 HTTPS 地址。';return;}
    const field=star?'favorites':'history',arr=store[field];
    const other=arr.filter(v=>v!==text);
    store[field]=(star && other.length!==arr.length ? other : [text,...other]).slice(0,star?200:30);
    save();
  }
  function place(inPanel) {
    if(!player || !active)return;
    const parent=inPanel?dock:document.body;
    player.classList.toggle('ca-web-wall',!inPanel);
    if(player.parentElement!==parent) {
      if(player.isConnected && parent.moveBefore) parent.moveBefore(player,null);
      else parent.append(player);
    }
    document.documentElement.toggleAttribute('data-ca-web',!inPanel);
    if (!inPanel) document.documentElement.setAttribute('data-codex-aurora','glass');
    else document.documentElement.removeAttribute('data-codex-aurora');
  }
  function interact(value=!interactive){
    if(!active)return;
    if(value) {actions.close();place(false);}
    interactive=value;
    back.hidden=!value;
    document.documentElement.toggleAttribute('data-ca-web-full',value);
    if(value)back.focus({preventScroll:true});
  }
  function stop(){
    if(active)interact(false);
    if(live?.tagName==='VIDEO'){live.pause();live.removeAttribute('src');live.load();}
    if(active)document.documentElement.removeAttribute('data-codex-aurora');
    document.documentElement.removeAttribute('data-ca-web');
    player?.remove();player=live=null;
    const was=active;active=false;
    tools.hidden=dock.hidden=true;
    if(was&&!signal.aborted)actions.web(false);
  }
  function open(text){
    const t=webTarget(text,smart);
    if(!t){note.textContent='请输入有效的 HTTPS 地址。'; return;}
    address.value=text;
    ext.href=text; ext.hidden=false;
    remember(text);
    if(t.kind==='external'){
      note.textContent='当前 Codex 不允许此地址内嵌。请点「外部打开」，或使用视频直链。';
      return;
    }
    if(active)stop();
    target=text;active=true;
    player=el('div','ca-web-player');
    live=el(t.kind==='frame'?'iframe':t.kind==='image'?'img':'video');
    if (t.kind==='frame') {
      live.title='网页播放器';
      live.setAttribute('sandbox','allow-scripts allow-same-origin allow-presentation');
      live.allow='fullscreen; autoplay; encrypted-media';
      live.referrerPolicy='strict-origin';
    } else {
      live.referrerPolicy='no-referrer';
      if(t.kind==='video'){live.controls=true;live.autoplay=true;live.playsInline=true;live.loop=true;}
    }
    note.textContent='网页背景会暂停本地壁纸。若站点拒绝播放，可点「外部打开」。';
    live.onerror=()=>{note.textContent='无法加载该资源，请检查地址或使用外部打开。';};
    player.append(live);
    actions.web(true);
    live.src=t.src;
    tools.hidden=dock.hidden=false;
    place(root.isConnected&&!root.hidden&&root.closest('[open]'));
  }
  stop();showLinks();
  signal.addEventListener('abort',()=>{stop();back.remove();},{once:true});
  return {root,stop,interact,get active(){return active;},get interactive(){return interactive;},
    show(value){root.hidden=!value;if(active)place(value);},
    toggle(){if(active)stop();else if(target)open(target);else actions.openBrowser();},
    update(s){smart=s.smartEmbed;if(!player)return;
      player.style.setProperty('--web-shade',s.shade/100);
      player.style.setProperty('--web-blur',s.blur+'px');
      if(live?.tagName==='VIDEO'){
        live.muted=s.muted;live.volume=s.volume/100;live.playbackRate=s.speed;
        if(s.paused)live.pause();else if(live.src&&live.paused)live.play().catch(()=>{});
      }
    }
  };
}
