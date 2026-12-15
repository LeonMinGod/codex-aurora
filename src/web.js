import { browse } from './guest.js';

// Non-media URLs need the launcher-owned browser or an explicit external link.
export function webTarget(text) {
  let url;
  try { url=new URL(text.trim()); } catch { return null; }
  if (url.protocol!=='https:' || url.username || url.password || url.port) return null;
  if (/\.(mp4|webm|mov|mkv)$/i.test(url.pathname)) return {kind:'video',src:url.href};
  if (/\.(png|webp|avif|jpe?g|gif)$/i.test(url.pathname)) return {kind:'image',src:url.href};
  return {kind:'external',src:url.href};
}

// Only explicit address-bar submissions may become searches. Never reinterpret
// stored URLs, local paths or rejected URLs as queries.
function addressTarget(input,search) {
  const text=input.trim();
  if(!text || /^(?:\.{0,2}|~)\/|[\\\u0000-\u001f]/.test(text))return null;
  if(/^https?:\/\//i.test(text))return webTarget(text.replace(/^http:/i,'https:'));
  const operator=/^(?:site|filetype|intitle|inurl):/i.test(text);
  if(!operator){
    const host=text.split(/[/?#]/,1)[0];
    if(!/\s/.test(host) && host.includes('@'))return null;
    if(/^[a-z][\w+.-]*:/i.test(text) && !/^[^:/\s]+\.[^:/\s]+:443(?:[/?#]|$)/.test(text))return null;
    if(!/\s/.test(text) && (/[.。．]/.test(host) || host.startsWith('['))){
      const target=webTarget('https://'+text);
      if(!target)return null;
      if(new URL(target.src).hostname.split('.').every(Boolean))return target;
    }
  }
  if(!search)return null;
  const url=new URL('https://www.google.com/search');
  url.searchParams.set('q',text);
  return {kind:'external',src:url.href,search:true};
}

export function networkMedia({el,button,icon},actions,signal) {
  const root=el('div','ca-browser');
  const form=el('form','ca-address');
  const address=el('input');
  address.type='text';
  address.inputMode='search';
  address.spellcheck=false;
  address.autocomplete='off';
  address.placeholder=actions.guest?'输入网址或用 Google 搜索':'HTTPS 视频或图片直链';
  address.setAttribute('aria-label','链接地址');
  const go=button('play','打开链接',()=>open(address.value),'打开');
  const fav=button('heart','添加书签',()=>{
    const target=addressTarget(address.value,actions.guest);
    if(!target){note.textContent='请输入有效的 HTTPS 地址。';return;}
    address.value=target.src;
    remember(target.src,true);
  });
  const ext=el('a','ca-link','外部打开 ↗');
  ext.target='_blank';ext.rel='noopener noreferrer';ext.hidden=true;
  form.append(address,go,fav,ext);
  form.onsubmit=e=>{e.preventDefault();open(address.value);};
  const dock=el('div','ca-web-dock');
  const hint=actions.guest?'普通网页由独立的 WebView2 打开。仅在设为背景后，网页画面才会传入 Codex。':'仅支持 HTTPS 视频和图片直链。普通网页请在外部浏览器打开。';
  const note=el('p','ca-hint',hint);
  const cancel=button('close','取消网页加载',()=>cancelPending(),'取消加载');
  cancel.hidden=true;
  const tools=el('div','ca-tools');
  const apply=button('eye','设为背景',()=>{if(guest)shared=true;actions.close();place(false);},'设为背景');
  const full=button('grid','媒体全屏交互',()=>interact(),'全屏交互');
  const exit=button('close','停止网络媒体',()=>stop(),'返回本地壁纸');
  const reload=button('refresh','重新加载媒体',()=>{if(guest)guest.command('reload');else if(active)open(target);},'刷新');
  const lastMedia=()=>store.history.find(url=>webTarget(url).kind!=='external');
  const resume=button('play','继续上次媒体',()=>open(lastMedia()),'继续上次媒体');
  const hud=button('pin','直链悬浮播放',actions.openHud,'悬浮播放');
  const previous=button('prev','网页后退',()=>guest.command('back'));
  const next=button('next','网页前进',()=>guest.command('forward'));
  const sound=button('sound','网页静音',()=>{
    store.muted=guest.command('mute');
    showSound();
    save();
  },'网页静音');
  function showSound(){
    const label=store.muted?'开启网页声音':'网页静音';
    sound.title=label;
    sound.setAttribute('aria-label',label);
    sound.setAttribute('aria-pressed',String(store.muted));
    sound.replaceChildren(icon(store.muted?'mute':'sound'),label);
  }
  const site=el('b','ca-guest-host');
  site.hidden=true;
  tools.append(site,previous,next,reload,sound,apply,full,hud,exit);
  const links=el('div','ca-web-links');
  const saved=el('div'),history=el('div');
  links.append(saved,history);
  root.append(form,note,cancel,resume,tools,dock,links);
  let guest,opening,remoteVideo,shared=false;
  function control(op,value){
    if(!guest || !shared)return;
    if(op==='mute'){
      if(!store.muted && remoteVideo?.muted)guest.command('unmute');
      else {
        store.muted=guest.command('mute');
        if(!store.muted)guest.command('unmute');
        showSound();
        save();
      }
    }else {
      if(op==='volume' && value>0 && store.muted){
        store.muted=guest.command('mute');showSound();save();
      }
      guest.command(op,value);
    }
    actions.repaint();
  }
  let player,target,live,pending,active=false,interactive=false;
  const back=button('close','退出全屏交互',()=>interact(false),'返回会话 · Esc');
  back.classList.add('codex-aurora-ui','codex-aurora-back');
  back.hidden=true;document.body.append(back);
  const key='codex-aurora.web.v1';
  const store={favorites:[],history:[],starred:[],titles:{},muted:false};
  let playRequest;
  try {
    const raw=JSON.parse(localStorage.getItem(key));
    store.muted=raw?.muted===true;
    for(const field of ['favorites','history']) if(Array.isArray(raw?.[field]))
      store[field]=raw[field].filter(s=>typeof s==='string'&&webTarget(s)).slice(0,field==='history'?30:200);
    for (const url of store.favorites) {
      if (Array.isArray(raw?.starred) && raw.starred.includes(url)) store.starred.push(url);
      if (typeof raw?.titles?.[url]==='string') store.titles[url]=raw.titles[url].slice(0,100);
    }
  }catch{note.textContent='无法读取本机记录。';}
  function showLinks(){
    resume.hidden=active || !lastMedia();
    for(const [slot,field,name] of [[saved,'favorites','书签'],[history,'history','最近访问']]){
      const star=field==='favorites';
      const items=star ? [...store.favorites].sort((a,b)=>Number(store.starred.includes(b))-Number(store.starred.includes(a))) : store.history;
      const heading=el('div','codex-aurora-row');
      heading.append(el('strong','codex-aurora-grow',name+' · '+items.length));
      if(field==='history'&&items.length)heading.append(button('trash','清空访问记录',()=>{store.history=[];save();},'清空'));
      slot.replaceChildren(heading);
      for (const u of items) {
        const row=el('div','codex-aurora-row');
        const url=new URL(u);
        const label=store.titles[u] || url.hostname+url.pathname;
        const external=webTarget(u).kind==='external';
        const link=button(external?'link':'play',(external&&!actions.guest?'外部链接 ':'打开 ')+url.hostname,()=>open(u),label);
        link.classList.add('codex-aurora-grow');
        row.append(link);
        if(star){
          const pinned=store.starred.includes(u);
          const pin=button('star',pinned?'取消置顶书签':'置顶书签',()=>{
            store.starred=pinned ? store.starred.filter(v=>v!==u) : [...store.starred,u];
            save();
          });
          pin.setAttribute('aria-pressed',String(pinned));
          const rename=button('save','重命名书签',()=>{
            const input=el('input','ca-rename');
            input.maxLength=100;
            input.setAttribute('aria-label','书签名称');
            input.value=label;
            input.onkeydown=e=>{
              if(e.key==='Enter' && !e.isComposing && input.value.trim()){
                store.titles[u]=input.value.trim();
                save();
              }
            };
            input.onblur=()=>input.replaceWith(link);
            link.replaceWith(input);
            input.focus();input.select();
          });
          row.append(pin,rename);
        }
        row.append(button('trash','移除记录',()=>{store[field]=store[field].filter(v=>v!==u);save();}));
        slot.append(row);
      }
    }
  }
  function save(){
    store.starred=store.starred.filter(u=>store.favorites.includes(u));
    for(const u of Object.keys(store.titles)) if(!store.favorites.includes(u)) delete store.titles[u];
    try {localStorage.setItem(key,JSON.stringify(store));}catch{note.textContent='无法保存本机记录。';}
    showLinks();
    fav.setAttribute('aria-pressed',String(store.favorites.includes(address.value)));
  }
  address.addEventListener('input',()=>{
    cancelPending();
    fav.setAttribute('aria-pressed',String(store.favorites.includes(addressTarget(address.value,actions.guest)?.src)));
    ext.hidden=true;
  });
  function remember(text,star=false){
    text=text.trim();
    if (!webTarget(text)) {note.textContent='请输入有效的 HTTPS 地址。';return;}
    const field=star?'favorites':'history',arr=store[field];
    const other=arr.filter(v=>v!==text);
    store[field]=(star && other.length!==arr.length ? other : [text,...other]).slice(0,star?200:30);
    save();
  }
  function place(inPanel) {
    if(!player || !active)return;
    if(guest)guest.move(interactive?'full':inPanel?'dock':'wall');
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
    interactive=value;
    if(value) {actions.close();place(false);}
    else if(guest) {
      if(shared)place(false);
      else actions.openBrowser();
    }
    if(value)back.lastChild.textContent=guest&&!shared?'返回网页面板 · Esc':'返回会话 · Esc';
    back.hidden=!value;
    document.documentElement.toggleAttribute('data-ca-web-full',value);
    if(value)back.focus({preventScroll:true});
    actions.repaint();
  }
  function release(node){
    node.onload=node.onloadeddata=node.onerror=node.ontimeupdate=node.onloadedmetadata=null;
    node.removeAttribute('src');
    if(node.tagName==='VIDEO'){node.pause();node.load();}
  }
  function cancelPending(){
    if(opening){opening.close();opening=null;cancel.hidden=true;note.textContent=hint;}
    if(!pending)return;
    release(pending);
    pending=null;
    note.textContent=hint;
  }
  function stop(replacing=false){
    cancelPending();
    if(guest){
      guest.close();guest=null;shared=false;remoteVideo=null;
      site.textContent='';site.hidden=true;delete site.dataset.blocked;
      note.textContent=hint;
    }
    if(interactive)interact(false);
    playRequest=null;
    if(live)release(live);
    if(active) {
      document.documentElement.removeAttribute('data-codex-aurora');
      document.documentElement.removeAttribute('data-codex-aurora-peek');
    }
    document.documentElement.removeAttribute('data-ca-web');
    player?.remove();player=live=null;
    const was=active;active=false;
    tools.hidden=dock.hidden=true;
    resume.hidden=!lastMedia();
    if(was && !replacing && !signal.aborted) actions.web(false);
  }
  function openPage(url){
    if(guest)stop();
    if(!root.closest('[open]') || root.hidden)actions.openBrowser();
    const canvas=el('canvas');
    cancel.hidden=false;
    note.textContent='正在打开网页…';
    const session=opening=browse(actions.guest,url,dock,canvas,result=>{
      if(opening===session && result.ready){
        opening=null;cancel.hidden=true;
        if(active)stop(true);
        guest=session;target=url;active=true;
        player=el('div','ca-web-player');
        player.append(canvas);
        resume.hidden=hud.hidden=true;
        previous.hidden=next.hidden=sound.hidden=tools.hidden=dock.hidden=false;
        showSound();
        note.textContent='设为背景时自动铺满主视频。未识别到视频时显示整页，请留意隐私。';
        actions.web(true);
        place(true);
      }
      if(guest!==session)return;
      if(shared){
        const video=result.media || null;
        const changed=Boolean(remoteVideo)!==Boolean(video) ||
          ['muted','paused','volume','speed','denied'].some(k=>remoteVideo?.[k]!==video?.[k]);
        const progress=remoteVideo?.currentTime!==video?.currentTime || remoteVideo?.duration!==video?.duration;
        remoteVideo=video;
        if(changed)actions.repaint();
        else if(progress)actions.webProgress(video);
      }
      if(result.host && result.host!==site.textContent){
        site.textContent=result.host;
        site.hidden=false;
      }
      if(result.blocked && !site.dataset.blocked){
        site.dataset.blocked='true';
        note.textContent='已拦截弹窗或跨站跳转。设为背景时自动铺满主视频，未识别时显示整页。';
      }
      previous.disabled=!result.back;
      next.disabled=!result.forward;
      if(result.escape && interactive)interact(false);
    },error=>{
      if(error==='stop'){if(!signal.aborted)note.textContent='网页视图关闭失败，请检查启动器。';return;}
      if(opening===session)cancelPending();
      else if(guest===session)stop();
      else return;
      if(error==='timeout')note.textContent='网页加载超时，请检查连接或更换地址。';
      else if(error==='redirect')note.textContent='已拦截跨站重定向。请直接输入目标网站的地址。';
      else if(error==='runtime')note.textContent='未找到 WebView2 运行时，请安装后重试。';
      else note.textContent=error==='navigation'?'网页加载失败，请检查地址和网络。':'网页视图启动或传输失败，请检查启动器与 WebView2 运行时。';
    },store.muted);
  }
  function open(text){
    cancelPending();
    text=text.trim();
    const t=addressTarget(text,actions.guest);
    if(!t){ext.hidden=true;note.textContent='请输入有效的 HTTPS 地址。'; return;}
    address.value=t.search?text:t.src;
    ext.href=t.src; ext.hidden=false;
    if(!t.search)remember(t.src);
    if(t.kind==='external'){
      if(actions.guest)openPage(t.src);
      else note.textContent='离线预览不提供网页视图。请点「外部打开」，或输入视频、图片直链。';
      return;
    }
    // An extension is only a hint. Keep the existing decoder and queue alive
    // until the browser has actually decoded the new image or first video frame.
    const video=t.kind==='video';
    const candidate=pending=el(video?'video':'img');
    candidate.referrerPolicy='no-referrer';
    if(video){
      candidate.controls=candidate.playsInline=candidate.loop=true;
      candidate.preload='auto';
    }
    note.textContent='正在加载网络媒体，当前壁纸继续播放。';
    candidate.onerror=()=>{
      if(pending!==candidate)return;
      cancelPending();
      note.textContent='无法加载该媒体。请检查直链、格式或站点限制，当前壁纸已保留。';
    };
    candidate[video?'onloadeddata':'onload']=()=>{
      if(pending!==candidate || signal.aborted)return;
      pending=null;
      candidate.onloadeddata=candidate.onload=null;
      if(active)stop(true);
      target=text;active=true;
      resume.hidden=true;
      previous.hidden=next.hidden=sound.hidden=true;
      hud.hidden=!video;
      player=el('div','ca-web-player');
      live=candidate;
      if(video)live.ontimeupdate=live.onloadedmetadata=()=>actions.webProgress(live);
      live.onerror=()=>{
        if(live!==candidate)return;
        stop();
        note.textContent='网络媒体播放中断，已退出网络播放。';
      };
      note.textContent='网络媒体已加载。点「返回本地壁纸」结束网络播放。';
      player.append(live);
      actions.web(true);
      tools.hidden=dock.hidden=false;
      place(root.isConnected&&!root.hidden&&root.closest('[open]'));
    };
    candidate.src=t.src;
  }
  stop();showLinks();
  signal.addEventListener('abort',()=>{stop();back.remove();},{once:true});
  return {root,stop,interact,control,
    get remote(){return !!(guest && shared);},
    get muted(){return store.muted || !!remoteVideo?.muted;},
    get loading(){return !!(opening||pending);},get video(){return guest?remoteVideo:live?.tagName==='VIDEO'?live:null;},get active(){return active;},get interactive(){return interactive;},
    show(value){
      root.hidden=!value;
      if(!value){
        cancelPending();
        if(guest && !shared && !interactive){stop();return;}
      }
      if(active)place(value);
    },
    toggle(){if(active || pending || opening)stop();else if(target)open(target);else actions.openBrowser();},
    update(s){if(!player)return;
      document.documentElement.toggleAttribute('data-codex-aurora-peek',s.peek);
      player.style.setProperty('--web-shade',s.peek?0:s.shade/100);
      player.style.setProperty('--web-blur',(s.peek || (s.smooth && live?.tagName==='VIDEO') ? 0 : s.blur)+'px');
      if(live?.tagName==='VIDEO'){
        live.muted=s.muted;live.volume=s.volume/100;live.playbackRate=s.speed;
        if (s.paused) { playRequest=null; live.pause(); }
        else if (live.src && live.paused && !playRequest) {
          const video=live;
          const request=playRequest=video.play();
          request.then(()=>{
            if (playRequest===request) playRequest=null;
          },error=>{
            if (playRequest!==request) return;
            playRequest=null;
            if(error.name==='NotAllowedError') actions.webBlocked(error.name,video.muted);
            else if(error.name!=='AbortError') note.textContent='无法播放该视频，请检查链接或使用外部打开。';
          });
        }
      }
    }
  };
}
