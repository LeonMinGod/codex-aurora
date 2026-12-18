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
    const t=addressTarget(address.value,actions.guest);
    if(!t){note.textContent='请输入有效的 HTTPS 地址。';return;}
    address.value=t.src;
    remember(t.src,true,t.src===target?currentTitle:'');
  });
  form.onsubmit=e=>{e.preventDefault();open(address.value);};
  const dock=el('div','ca-web-dock');
  const note=el('p','ca-hint');
  const cancel=button('close','取消网页加载',()=>cancelPending(),'取消加载');
  cancel.hidden=true;
  const tools=el('span','ca-tools');
  const apply=button('eye','设为背景',()=>{if(guest)shared=true;actions.close();place(false);},'设为背景');
  apply.classList.add('ca-web-apply');
  const full=button('grid','媒体全屏交互',()=>interact(),'全屏交互');
  const exit=button('close','停止在线播放',()=>stop(),'返回本地壁纸');
  const reload=button('refresh','重新加载媒体',()=>{if(guest)guest.command('reload');else if(active)open(target);});
  const lastMedia=()=>store.history.find(url=>webTarget(url).kind!=='external');
  const resume=button('play','继续上次媒体',()=>open(lastMedia()),'继续上次媒体');
  const hud=button('pin','直链悬浮播放',actions.openHud,'悬浮播放');
  const previous=button('prev','网页后退',()=>guest.command('back'));
  const next=button('next','网页前进',()=>guest.command('forward'));
  const site=el('b','ca-guest-host');
  site.hidden=true;
  // One toolbar row: navigation, address, links and page actions.
  const navs=el('span','ca-web-nav');
  navs.append(previous,next,reload,site);
  tools.append(apply,full,hud,exit);
  const savedTab=button('star','显示书签',()=>showLinks('favorites',true),'书签');
  const historyTab=button('clock','显示最近访问',()=>showLinks('history',true),'最近');
  form.append(navs,address,go,fav,savedTab,historyTab,cancel,resume,tools);
  // Without a page the links fill the stage. Over a page they open as a
  // popover and the native view hides, because it would cover the DOM.
  const links=el('div','ca-web-links');
  const list=el('div','ca-web-list');
  links.append(list);
  const stage=el('div','ca-web-stage');
  stage.append(dock,links);
  stage.addEventListener('click',e=>{
    // composedPath survives the list re-rendering under the clicked button.
    if(linksOpen && !e.composedPath().includes(links)){linksOpen=false;showLinks();}
  },{signal});
  const saved=el('div'),history=el('div');
  let linkSection='favorites',linksOpen=false;
  // Popups arrive as tabs. The user switches and closes them here.
  const tabBar=el('div','ca-web-tabbar');
  tabBar.hidden=true;
  let tabSig='';
  function renderTabs(list){
    tabBar.hidden=list.length<2;
    tabBar.replaceChildren(...list.map(t=>{
      const tab=el('div','ca-web-tab');
      const pick=button('link',t.title,()=>guest?.command('tab',t.id),t.title);
      pick.setAttribute('aria-pressed',String(!!t.active));
      const shut=button('close','关闭标签页 '+t.title,()=>guest?.command('close-tab',t.id));
      tab.append(pick,shut);
      return tab;
    }));
  }
  root.append(form,tabBar,note,stage);
  let guest,opening,remoteVideo,shared=false,prepared=false;
  const syncLoading=()=>root.toggleAttribute('data-loading',!!(opening||pending));
  function control(op,value){
    if(!guest || !shared)return;
    if(op==='mute'){
      if(!store.muted && remoteVideo?.muted)guest.command('unmute');
      else {
        store.muted=guest.command('mute');
        if(!store.muted)guest.command('unmute');
        save();
      }
    }else {
      if(op==='volume' && value>0 && store.muted){
        store.muted=guest.command('mute');save();
      }
      guest.command(op,value);
    }
    actions.repaint();
  }
  let player,target,live,pending,active=false,interactive=false,currentTitle='';
  const back=button('close','退出全屏交互',()=>interact(false),'返回会话 · Esc');
  back.classList.add('codex-aurora-ui','codex-aurora-back');
  back.hidden=true;document.body.append(back);
  const key='codex-aurora.web.v1';
  const store={favorites:[],history:[],starred:[],titles:{},custom:[],muted:false};
  let playRequest;
  try {
    const raw=JSON.parse(localStorage.getItem(key));
    store.muted=raw?.muted===true;
    for(const field of ['favorites','history']) if(Array.isArray(raw?.[field]))
      store[field]=raw[field].filter(s=>typeof s==='string'&&webTarget(s)).slice(0,field==='history'?30:200);
    const known=new Set([...store.favorites,...store.history]);
    for (const url of known) {
      if (store.favorites.includes(url) && Array.isArray(raw?.starred) && raw.starred.includes(url)) store.starred.push(url);
      if (typeof raw?.titles?.[url]==='string') store.titles[url]=raw.titles[url].slice(0,100);
      if (store.favorites.includes(url) && Array.isArray(raw?.custom) && raw.custom.includes(url)) store.custom.push(url);
    }
  }catch{note.textContent='无法读取本机记录。';}
  function cleanTitle(raw,url){
    const t=typeof raw==='string'?raw.replace(/\s+/g,' ').trim().slice(0,100):'';
    if(!t)return '';
    try{
      const u=new URL(url);
      if(t===url || t===u.hostname || t===u.hostname+u.pathname)return '';
    }catch{}
    return t;
  }
  function showLinks(section=linkSection,toggle=false){
    resume.hidden=active || !lastMedia();
    section=section==='history'?'history':'favorites';
    if(toggle && active)linksOpen=!(linksOpen && section===linkSection);
    if(!active)linksOpen=false;
    linkSection=section;
    const selected=linkSection==='history';
    const slot=selected?history:saved;
    const field=selected?'history':'favorites';
    const name=selected?'最近访问':'书签';
    const star=!selected;
    const items=star ? [...store.favorites].sort((a,b)=>Number(store.starred.includes(b))-Number(store.starred.includes(a))) : store.history;
    savedTab.setAttribute('aria-pressed',String((!active || linksOpen) && !selected));
    historyTab.setAttribute('aria-pressed',String((!active || linksOpen) && selected));
    links.hidden=active ? !linksOpen : !store.favorites.length&&!store.history.length;
    links.classList.toggle('ca-web-pop',active);
    if(dock.hasAttribute('data-covered')!==linksOpen){
      dock.toggleAttribute('data-covered',linksOpen);
      guest?.layout();
    }
    const heading=el('div','codex-aurora-row');
    heading.append(el('strong','codex-aurora-grow',name+' · '+items.length));
    if(selected&&items.length)heading.append(button('trash','清空访问记录',()=>{store.history=[];save();},'清空'));
    slot.replaceChildren(heading);
    for (const u of items) {
        const row=el('div','codex-aurora-row');
        const url=new URL(u);
        const shortUrl=url.hostname+(url.pathname==='/'?'':url.pathname);
        const title=store.titles[u] || '';
        const label=title || shortUrl;
        const external=webTarget(u).kind==='external';
        const link=button(external?'link':'play',(external&&!actions.guest?'外部链接 ':'打开 ')+url.hostname+(title?' · '+title:''),()=>open(u));
        const meta=el('span','ca-web-meta');
        meta.append(el('span','ca-web-title',label));
        if(title)meta.append(el('small','ca-web-url',shortUrl));
        link.append(meta);
        link.classList.add('codex-aurora-grow');
        row.append(link);
        if(star){
          const pinned=store.starred.includes(u);
          const pin=button('star',pinned?'取消置顶书签':'置顶书签',()=>{
            store.starred=pinned ? store.starred.filter(v=>v!==u) : [...store.starred,u];
            save();
          });
          pin.setAttribute('aria-pressed',String(pinned));
          const rename=button('edit','重命名书签',()=>{
            const input=el('input','ca-rename');
            input.maxLength=100;
            input.setAttribute('aria-label','书签名称');
            input.value=label;
            input.onkeydown=e=>{
              if(e.key==='Enter' && !e.isComposing && input.value.trim()){
                store.titles[u]=input.value.trim();
                if(!store.custom.includes(u))store.custom.push(u);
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
    list.replaceChildren(slot);
  }
  function save(){
    store.starred=store.starred.filter(u=>store.favorites.includes(u));
    const known=new Set([...store.favorites,...store.history]);
    for(const u of Object.keys(store.titles)) if(!known.has(u)) delete store.titles[u];
    store.custom=store.custom.filter(u=>store.favorites.includes(u));
    try {localStorage.setItem(key,JSON.stringify(store));}catch{note.textContent='无法保存本机记录。';}
    showLinks();
    fav.setAttribute('aria-pressed',String(store.favorites.includes(address.value)));
  }
  address.addEventListener('input',()=>{
    cancelPending();
    fav.setAttribute('aria-pressed',String(store.favorites.includes(addressTarget(address.value,actions.guest)?.src)));
  });
  function setAutoTitle(url,rawTitle){
    const title=cleanTitle(rawTitle,url);
    if(!title || store.custom.includes(url))return;
    if(!store.favorites.includes(url) && !store.history.includes(url))return;
    if(store.titles[url]===title)return;
    store.titles[url]=title;
    save();
  }
  function remember(text,star=false,title=''){
    text=text.trim();
    if (!webTarget(text)) {note.textContent='请输入有效的 HTTPS 地址。';return;}
    const field=star?'favorites':'history',arr=store[field];
    const other=arr.filter(v=>v!==text);
    store[field]=(star && other.length!==arr.length ? other : [text,...other]).slice(0,star?200:30);
    const next=cleanTitle(title,text) || store.titles[text];
    if(next && !store.custom.includes(text))store.titles[text]=next;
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
    if(value)back.lastChild.textContent=guest&&!shared?'返回在线播放 · Esc':'返回会话 · Esc';
    back.hidden=!value;
    document.documentElement.toggleAttribute('data-ca-web-full',value);
    // Leave the composer so the global Esc handler sees the key.
    if(value)document.activeElement?.blur?.();
    actions.repaint();
  }
  function release(node){
    node.onload=node.onloadeddata=node.onerror=node.ontimeupdate=node.onloadedmetadata=null;
    node.removeAttribute('src');
    if(node.tagName==='VIDEO'){node.pause();node.load();}
  }
  function cancelPending(){
    if(opening){
      const {session,replacing}=opening;
      opening=null;session.close();cancel.hidden=true;note.textContent='';
      if(replacing && !signal.aborted)actions.web(false);
    }
    if(pending){
      release(pending);
      pending=null;
      note.textContent='';
    }
    syncLoading();
  }
  function stop(replacement){
    cancelPending();
    if(guest){
      guest.close(replacement==='page');guest=null;shared=false;remoteVideo=null;
      site.textContent='';site.hidden=true;delete site.dataset.blocked;
      tabSig='';tabBar.hidden=true;tabBar.replaceChildren();
      note.textContent='';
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
    const was=active;active=false;currentTitle='';
    navs.hidden=tools.hidden=dock.hidden=true;
    showLinks();
    syncLoading();
    if(was && !replacement && !signal.aborted) actions.web(false);
  }
  function pageError(error){
    if(signal.aborted)return;
    if(error==='timeout')note.textContent='网页加载超时，请检查连接或更换地址。';
    else if(error==='redirect')note.textContent='已拦截跨站重定向。请直接输入目标网站的地址。';
    else if(error==='runtime')note.textContent='未找到 WebView2 运行时，请安装后重试。';
    else if(error==='stop')note.textContent='网页视图关闭失败，请检查启动器。';
    else note.textContent=error==='navigation'?'网页加载失败，请检查地址和网络。':'网页视图启动或传输失败，请检查启动器与 WebView2 运行时。';
  }
  function openPage(url){
    const replacing=!!guest;
    if(replacing)stop('page');
    if(!root.closest('[open]') || root.hidden)actions.openBrowser();
    prepared=false;currentTitle='';
    const canvas=el('canvas');
    cancel.hidden=false;
    note.textContent='正在打开网页…';
    const session=browse(actions.guest,url,dock,canvas,result=>{
      if(opening?.session===session && result.ready){
        opening=null;cancel.hidden=true;syncLoading();
        if(active)stop('page');
        guest=session;target=url;active=true;
        player=el('div','ca-web-player');
        player.append(canvas);
        resume.hidden=hud.hidden=true;
        previous.hidden=next.hidden=navs.hidden=tools.hidden=dock.hidden=false;
        note.textContent='';
        showLinks();
        actions.web(true);
        place(true);
      }
      if(guest!==session)return;
      if(shared){
        const video=result.media || null;
        const changed=Boolean(remoteVideo)!==Boolean(video) ||
          ['muted','paused','volume','speed','denied','focused'].some(k=>remoteVideo?.[k]!==video?.[k]);
        const progress=remoteVideo?.currentTime!==video?.currentTime || remoteVideo?.duration!==video?.duration;
        remoteVideo=video;
        if(changed)actions.repaint();
        else if(progress)actions.webProgress(video);
      }
      // Follow in-page navigation, but never overwrite what the user is typing.
      if(result.url && result.url!==target && webTarget(result.url)){
        target=result.url;currentTitle='';
        if(document.activeElement!==address){
          address.value=result.url;
          fav.setAttribute('aria-pressed',String(store.favorites.includes(result.url)));
        }
        const uObj=new URL(result.url);
        if(!(uObj.hostname==='www.google.com' && uObj.pathname==='/search'))remember(result.url,false,result.title||'');
      }
      if(result.title){
        const next=cleanTitle(result.title,target);
        if(next && next!==currentTitle){
          currentTitle=next;
          setAutoTitle(target,next);
        }
      }
      const list=Array.isArray(result.tabs)?result.tabs:[];
      const sig=JSON.stringify(list);
      if(sig!==tabSig){tabSig=sig;renderTabs(list);}
      if(result.host && result.host!==site.textContent){
        site.textContent=result.host;
        site.hidden=false;
        if(shared)actions.repaint();
      }
      if(result.blocked && !site.dataset.blocked){
        site.dataset.blocked='true';
        note.textContent='网页跳转被拦截。';
      }
      previous.disabled=!result.back;
      next.disabled=!result.forward;
      if(result.escape && interactive)interact(false);
    },error=>{
      if(error==='stop'){pageError(error);return;}
      if(opening?.session===session)cancelPending();
      else if(guest===session)stop();
      else return;
      pageError(error);
    },store.muted);
    opening={session,replacing};
    syncLoading();
  }
  function open(text){
    cancelPending();
    if(linksOpen){linksOpen=false;showLinks();}
    text=text.trim();
    const t=addressTarget(text,actions.guest);
    if(!t){note.textContent='请输入有效的 HTTPS 地址。'; return;}
    address.value=t.search?text:t.src;
    if(!t.search)remember(t.src);
    if(t.kind==='external'){
      if(actions.guest)openPage(t.src);
      else note.textContent='离线预览不提供网页视图。';
      return;
    }
    // An extension is only a hint. Keep the existing decoder and queue alive
    // until the browser has actually decoded the new image or first video frame.
    const video=t.kind==='video';
    const candidate=pending=el(video?'video':'img');
    syncLoading();
    candidate.referrerPolicy='no-referrer';
    if(video){
      candidate.controls=candidate.playsInline=candidate.loop=true;
      candidate.preload='auto';
    }
    note.textContent='正在加载在线媒体，当前壁纸继续播放。';
    candidate.onerror=()=>{
      if(pending!==candidate)return;
      cancelPending();
      note.textContent='无法加载该媒体。请检查直链、格式或站点限制，当前壁纸已保留。';
    };
    candidate[video?'onloadeddata':'onload']=()=>{
      if(pending!==candidate || signal.aborted)return;
      if (video && (!candidate.videoWidth || !candidate.videoHeight)) {
        candidate.onerror?.();
        return;
      }
      pending=null;syncLoading();
      candidate.onloadeddata=candidate.onload=null;
      if(active)stop('media');
      target=text;active=true;
      resume.hidden=true;
      previous.hidden=next.hidden=true;
      hud.hidden=!video;
      player=el('div','ca-web-player');
      live=candidate;
      if(video)live.ontimeupdate=live.onloadedmetadata=()=>actions.webProgress(live);
      live.onerror=()=>{
        if(live!==candidate)return;
        stop();
        note.textContent='在线媒体播放中断，已退出在线播放。';
      };
      note.textContent='';
      player.append(live);
      actions.web(true);
      navs.hidden=tools.hidden=dock.hidden=false;
      showLinks();
      place(root.isConnected&&!root.hidden&&root.closest('[open]'));
    };
    candidate.src=t.src;
  }
  stop();showLinks();
  signal.addEventListener('abort',()=>{stop();back.remove();},{once:true});
  return {root,stop,interact,control,
    get host(){return site.textContent;},
    get remote(){return !!(guest && shared);},
    get muted(){return store.muted || !!remoteVideo?.muted;},
    get loading(){return !!(opening||pending);},get video(){return guest?remoteVideo:live?.tagName==='VIDEO'?live:null;},get active(){return active;},get interactive(){return interactive;},
    show(value){
      root.hidden=!value;
      // Prepare a blank controller while the user picks a bookmark or types.
      if(value && actions.guest && !guest && !opening && !prepared){
        prepared=true;
        actions.guest({op:'prepare'}).then(result=>{
          if(prepared && result.error)pageError(result.error);
        },()=>{if(prepared)pageError('bridge');});
      }
      if(!value){
        if(prepared){
          prepared=false;
          actions.guest({op:'stop'}).catch(()=>pageError('stop'));
        }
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
            else if(error.name!=='AbortError') note.textContent='无法播放该视频，请检查链接。';
          });
        }
      }
    }
  };
}
