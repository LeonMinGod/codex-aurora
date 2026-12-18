import { coverCrop } from './model.js';

// Desktop rows carry stable media IDs. Only offline test fixtures use inline artwork.
export function resources(raw, bridge) {
  const index = new Map();
  const valid = url => typeof url === 'string' && url.startsWith('data:image/png;base64,');
  for (const row of raw?.rows || []) {
    if ((!bridge && !valid(row.stream)) || !['video','image'].includes(row.kind) || !/^lib-[a-f0-9]{32}$/i.test(row.id)) continue;
    index.set(row.id, {
      id:row.id, kind:row.kind, stream:bridge ? true : row.stream, poster:bridge ? !!row.poster : valid(row.poster) ? row.poster : '',
      open:bridge ? signal=>bridge.file(row.id,signal) : null,
      file:{name:String(row.name), size:row.size}, modified:Number(row.modified)||0, source:row.source, original:row.original, linked:row.linked || row.source==='Linked'
    });
  }
  const items = [...index.values()].sort((a,b) => Number(b.id===raw.current)-Number(a.id===raw.current));
  const groups = (raw?.groups || []).map(group => ({
    source:group.source==='Steam'?'Steam':'Aurora', title:String(group.name), items:group.ids.map(id=>index.get(id)).filter(Boolean)
  }));
  return { items, index, groups, bridge };
}

export function gallery(catalog, actions, shelf, {el,button,select,icon}) {
  const root = el('div','ca-library');
  const tabs = el('div','ca-tabs');
  const filters = [
    ['all','grid','媒体库'], ['liked','heart','我的收藏'], ['recent','clock','最近播放']
  ];
  let section = 'all';
  let pinned = new Set(shelf.favorites);
  const tabButtons = filters.map(([key,glyph,text]) => {
    const tab = button(glyph,text,() => {
      section = key;
      pinned=new Set(shelf.favorites);
      group.value = 'all';
      find.value = '';
      refresh();
    },text);
    tab.append(el('span'));
    tabs.append(tab);
    return tab;
  });
  const custom = el('optgroup');
  custom.label = '我的播放列表';
  const bar = el('div','ca-tools');
  const find = el('input','ca-search');
  find.type = 'search';
  find.placeholder = '搜索壁纸';
  find.setAttribute('aria-label','搜索壁纸');
  const options = {all:'全部类型',aurora:'AGY Aurora',steam:'Steam',queue:'当前队列',video:'视频',image:'图片',local:'我的导入',linked:'本地关联'};
  const group = select('筛选壁纸或播放列表',options,() => {
    if (group.value.startsWith('list-') || group.value.startsWith('mine-')) {
      section = 'all';
      find.value = '';
    }
    refresh();
  });
  group.append(custom);
  function groups() {
    clear();
    const selected=group.selectedOptions[0]?.dataset.group;
    for (const old of group.querySelectorAll('[data-origin]')) old.remove();
    for (const [source,label] of [['Aurora','AGY 播放列表'],['Steam','Steam 播放列表']]) {
      const section=el('optgroup');
      section.label=label;
      section.dataset.origin=source;
      catalog.groups.forEach((g,i)=>{
        if (g.source!==source) return;
        const option=new Option(g.title.replace(/^Steam: /i,'')+' · '+g.items.length,'list-'+i);
        option.dataset.group=JSON.stringify([source,g.title,g.items.map(x=>x.id)]);
        section.append(option);
        if (selected===option.dataset.group) option.selected=true;
      });
      if (section.childElementCount) group.append(section);
    }
  }
  const play = button('play','播放当前分组',()=>actions.playGroup(rows),'播放这组');
  bar.append(group,find,play);
  const meta = el('div','ca-meta');
  const counter = el('span');
  const stat = el('span','ca-library-summary');
  const remove = button('trash','删除自建播放列表',() => {
    if (remove.dataset.armed === 'yes') actions.deleteGroup(group.value.slice(5));
    else {
      remove.dataset.armed = 'yes';
      remove.textContent = '确认删除列表';
    }
  },'删除列表');
  remove.addEventListener('blur', disarm);
  function disarm() {
    remove.dataset.armed = 'no';
    remove.replaceChildren(icon('trash'),'删除列表');
  }
  const star=button('heart','置顶播放列表',()=>actions.manageGroup(group.value.slice(5),'','star'));
  const rename=button('edit','重命名播放列表',()=>{
    renameBox.hidden=false;renameBox.value=group.value.slice(5);renameBox.focus();renameBox.select();
  },'重命名');
  const replace=button('save','用队列更新当前列表',()=>actions.manageGroup(group.value.slice(5),'','replace'),'保存当前列表');
  const renameBox=el('input','ca-rename');
  renameBox.maxLength=40;renameBox.hidden=true;renameBox.setAttribute('aria-label','修改列表名称');
  renameBox.onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing&&actions.manageGroup(group.value.slice(5),renameBox.value,'rename')){
      group.value='mine-'+renameBox.value.trim();renameBox.hidden=true;refresh();
    }
  };
  renameBox.onblur=()=>renameBox.hidden=true;
  const clearRecent=button('trash','清空最近播放',actions.clearRecent,'清空最近');
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const sortModes = {
    default: '默认排序',
    newest: '时间：最新优先',
    oldest: '时间：最早优先',
    'name-asc': '名称：A → Z',
    'name-desc': '名称：Z → A',
    'size-desc': '体积：从大到小',
    'size-asc': '体积：从小到大',
    'video-first': '类型：视频优先',
    'image-first': '类型：图片优先',
    random: '随机排序'
  };
  let shuffleRank = new Map();
  function rollShuffle(pool) {
    shuffleRank = new Map();
    for (const item of pool) shuffleRank.set(item.id, Math.random());
  }
  const sortControl = select('排序方式', sortModes, value => {
    if (value !== 'default') sorting = false;
    if (value === 'random') rollShuffle(local.concat(catalog.items));
    actions.setSort?.(value);
    refresh(true);
  });
  sortControl.classList.add('ca-sort');
  sortControl.title = '选择媒体库排序方式';
  if (Object.hasOwn(sortModes, shelf.sort)) sortControl.value = shelf.sort;
  let sorting=false;
  const sort=button('grip','调整媒体顺序',()=>{
    sorting=!sorting;
    refresh(false);
  },'手动微调');
  const reshuffle=button('refresh','重新随机排序',()=>{
    rollShuffle(local.concat(catalog.items));
    refresh(true);
  },'换一批');
  meta.append(counter,stat,sort,reshuffle,clearRecent,star,replace,rename,renameBox,remove);
  const grid = el('div','ca-grid');
  const pagination = el('div','ca-pager');
  const prev = button('prev','上一页',()=>goTo(page-1));
  const pageText = el('span','ca-pages');
  const next = button('next','下一页',()=>goTo(page+1));
  pagination.append(prev,pageText,next);
  root.append(tabs,bar,meta,grid,pagination);
  const busy=el('div','ca-empty ca-library-loading');
  busy.append(el('span','ca-spinner'),el('span','','正在加载媒体库…'));
  busy.setAttribute('role','status');
  busy.hidden=true;
  root.append(busy);
  // Our own context menu replaces Chromium's "Copy image / Save image as".
  const menu=el('div','ca-menu');
  menu.setAttribute('role','menu');
  menu.hidden=true;
  root.append(menu);
  const closeMenu=()=>{menu.hidden=true;menu.replaceChildren();};
  function openMenu(e,item){
    e.preventDefault();
    const entry=(glyph,text,fn,disabled=false)=>{
      const b=button(glyph,text,()=>{closeMenu();fn();},text);
      b.setAttribute('role','menuitem');
      b.disabled=disabled;
      return b;
    };
    const inQueue=queued.includes(item);
    menu.replaceChildren(
      // Imports have no file on disk the launcher can point to.
      entry('folder','打开所在文件夹',()=>actions.reveal(item),!item.open || !actions.reveal),
      entry(inQueue?'check':'add',inQueue?'移出播放队列':'加入播放队列',()=>inQueue?actions.remove(item):actions.enqueue(item)),
      entry('heart',pinned.has(item.id)?'取消收藏':'收藏壁纸',()=>actions.favorite(item)));
    menu.hidden=false;
    const box=root.getBoundingClientRect();
    const x=Math.min(e.clientX-box.left+root.scrollLeft,root.scrollLeft+root.clientWidth-menu.offsetWidth-4);
    const y=Math.min(e.clientY-box.top+root.scrollTop,root.scrollTop+root.clientHeight-menu.offsetHeight-4);
    menu.style.left=Math.max(0,x)+'px';
    menu.style.top=Math.max(0,y)+'px';
    menu.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
  }
  root.addEventListener('pointerdown',e=>{if(!menu.hidden && !menu.contains(e.target))closeMenu();});
  root.addEventListener('scroll',closeMenu,true);
  menu.addEventListener('keydown',e=>{if(e.key==='Escape'){e.stopPropagation();closeMenu();}});
  menu.addEventListener('focusout',e=>{if(!menu.contains(e.relatedTarget))closeMenu();});
  const batch = 12; // Transport limit, independent of the number of tiles on screen.
  // Keep the requested item as the anchor across successive resize events.
  let pageSize=1, anchor=0;
  function goTo(index){
    anchor=index*pageSize;
    paint();
  }
  const resize=new ResizeObserver(()=>{if(open && !grid.hidden) paint();});
  function paginate(){
    const w=grid.clientWidth,h=grid.clientHeight;
    if(w && h){
      const style=getComputedStyle(grid);
      const columns=style.gridTemplateColumns.split(' ');
      const gap=parseFloat(style.rowGap);
      const targetHeight=parseFloat(columns[0])*.86+24;
      const lines=Math.max(1,Math.round((h+gap)/(targetHeight+gap)));
      pageSize=columns.length*lines;
      grid.style.gridAutoRows=(h+gap)/lines-gap+'px';
      grid.dataset.pageSize=String(pageSize);
    }
    const pages=Math.max(1,Math.ceil(rows.length/pageSize));
    anchor=Math.max(0,Math.min(rows.length-1,anchor));
    page=Math.floor(anchor/pageSize);
    // Keep a stable footer height so the last row cannot toggle the pager on/off.
    pagination.style.visibility=pages===1?'hidden':'';
    prev.disabled=!page;
    next.disabled=page===pages-1;
    const compact=w<360;
    const key=[page,pages,compact].join('/');
    if(pageText.dataset.range===key)return;
    pageText.dataset.range=key;
    pageText.replaceChildren();
    const start=Math.max(0,Math.min(page-1,pages-3));
    const numbers=new Set([start,start+1,start+2]);
    if(!compact){numbers.add(0);numbers.add(pages-1);}
    let last=-1;
    for(const i of [...numbers].sort((a,b)=>a-b)){
      if(i>=pages)break;
      if(i>last+1 && last>=0)pageText.append(el('span','','…'));
      const b=el('button','codex-aurora-btn',String(i+1));
      b.type='button';
      b.setAttribute('aria-label','第 '+(i+1)+' 页');
      if(page===i)b.setAttribute('aria-current','page');
      b.onclick=()=>goTo(i);
      pageText.append(b);
      last=i;
    }
  }
  const samples = new Map();
  let local=[], selected, rows=[], page=0, open=false, urls=new Map(), queued=[], displayed=[], posterLoad;
  function clear() {
    posterLoad?.abort();
    posterLoad=null;
    grid.replaceChildren();
    displayed=[];
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
  }
  function thumbnail(tile,src,owned=urls) {
    const img=el('img');
    img.alt='';
    img.draggable=false;
    img.decoding='async';
    img.referrerPolicy='no-referrer';
    img.addEventListener('error',()=>{
      img.remove();
      tile.dataset.missing='封面不可用';
    },{once:true});
    if (src instanceof File) {
      src=URL.createObjectURL(src);
      owned.set(tile,src);
    }
    img.src=src;
    const tag=tile.querySelector('.ca-kind');
    if(tag)tag.before(img);else tile.prepend(img);
  }
  async function loadPosters(tiles,controller,owned) {
    const entries=[...tiles];
    for(let i=0;i<entries.length&&!controller.signal.aborted;i+=batch){
      await loadBatch(new Map(entries.slice(i,i+batch)),controller,owned);
    }
  }
  async function loadBatch(tiles,controller,owned){
    try {
      const files=await catalog.bridge.posters([...tiles.keys()],controller.signal);
      if (controller.signal.aborted || !open) return;
      for(const [id,tile] of tiles) {
        if (files.has(id)) thumbnail(tile,files.get(id),owned);
        else tile.dataset.missing='封面不可用';
      }
    } catch {
      if (!controller.signal.aborted) {
        for (const tile of tiles.values()) tile.dataset.missing='封面加载失败';
      }
    }
  }
  // A linked video may have no poster at all. Decode one frame at a time, only
  // while its page is visible. Regular AGY and Steam covers remain file-backed.
  function waitProbe(probe,event,signal,ms){
    return new Promise((resolve,reject)=>{
      const end=err=>{
        signal.removeEventListener('abort',cancel);
        clearTimeout(timer);
        probe['on'+event]=probe.onerror=null;
        err?reject(err):resolve();
      };
      const cancel=()=>end(new Error('cancelled'));
      const timer=setTimeout(cancel,ms);
      signal.addEventListener('abort',cancel,{once:true});
      probe['on'+event]=()=>end();
      probe.onerror=cancel;
    });
  }
  async function missingPreviews(visible,controller){
    const signal=controller.signal;
    for(const item of visible){
      if(signal.aborted)return;
      if(!needsFrame(item))continue;
      const probe=document.createElement('video');
      probe.muted=probe.playsInline=true;
      probe.preload='auto';
      let url;
      try{
        const file=item.open ? await item.open(signal) : item.file;
        if(signal.aborted)return;
        const loaded=waitProbe(probe,'loadeddata',signal,15000);
        probe.src=url=URL.createObjectURL(file);
        await loaded;
        if (!probe.videoWidth || !probe.videoHeight) throw new Error('no video track');
        if(!signal.aborted && !sample(item,probe)){
          const target=Number.isFinite(probe.duration) && probe.duration>0.05 ? Math.min(0.1,probe.duration/4) : 0.05;
          const seeked=waitProbe(probe,'seeked',signal,4000);
          probe.currentTime=target;
          await seeked;
          if(!signal.aborted && !sample(item,probe)) throw new Error('empty frame');
        }
      }catch{
        const tile=grid.children[displayed.indexOf(item)]?.querySelector('.ca-tile');
        if(!signal.aborted && tile)tile.dataset.missing='封面不可用';
      }finally{
        probe.removeAttribute('src');probe.load();
        if(url)URL.revokeObjectURL(url);
      }
    }
  }
  // Both lists share a serial decoder and the bounded frame cache. A canvas
  // can only have one parent, so the strip paints a small independent copy.
  let decoding=Promise.resolve();
  function requestFrames(items,controller){
    if(items.some(needsFrame))decoding=decoding.then(()=>missingPreviews(items,controller));
  }
  const stripSlots=new Map(),stripUrls=new Map();
  let stripLoad;
  function clearStrip(keep=new Map()){
    stripLoad?.abort();
    stripLoad=null;
    for(const [item,slot] of stripSlots){
      if(keep.get(item)===slot)continue;
      slot.querySelector('img,canvas')?.remove();
      if(stripUrls.has(slot))URL.revokeObjectURL(stripUrls.get(slot));
      stripUrls.delete(slot);
      stripSlots.delete(item);
    }
  }
  function copyFrame(item){
    const slot=stripSlots.get(item);
    if(!slot || slot.querySelector('canvas'))return;
    const copy=el('canvas');
    copy.width=120;copy.height=74;
    copy.getContext('2d').drawImage(samples.get(item),0,0,120,74);
    slot.prepend(copy);
  }
  async function covers(visible){
    if(!open || !visible.length){clearStrip();return;}
    if(visible.length===stripSlots.size && visible.every(({item,choose})=>stripSlots.get(item)===choose))return;
    clearStrip(new Map(visible.map(({item,choose})=>[item,choose])));
    const controller=stripLoad=new AbortController();
    const pending=[];
    for(const {item,choose} of visible){
      stripSlots.set(item,choose);
      if(choose.querySelector('img,canvas') || choose.dataset.missing)continue;
      if(item.open && item.poster)pending.push([item.id,choose]);
      else if(typeof item.poster==='string' && item.poster)thumbnail(choose,item.poster,stripUrls);
      else if(!item.stream && item.kind==='image')thumbnail(choose,item.file,stripUrls);
      else if(samples.has(item))copyFrame(item);
    }
    requestFrames([...stripSlots.keys()].filter(item=>!displayed.includes(item)&&!stripSlots.get(item).querySelector('canvas')),controller);
    await loadPosters(new Map(pending),controller,stripUrls);
  }
  function needsFrame(item) {
    return item.kind==='video' && !item.poster && (item.open || !item.stream) && !samples.has(item)
      && !(item===selected && document.querySelector('.codex-aurora-wall video'));
  }
  function paint() {
    if (!open) return;
    counter.textContent = rows.length + ' 项';
    stat.textContent = (catalog.groups.length + shelf.groups.size) + ' 个播放列表';
    star.hidden=replace.hidden=rename.hidden=remove.hidden=!group.value.startsWith('mine-');
    star.setAttribute('aria-pressed',String(shelf.starred.has(group.value.slice(5))));
    clearRecent.hidden = section!=='recent' || !shelf.recent.length;
    const sortMode = sortControl.value;
    sort.hidden = sortMode!=='default' || section!=='all' || group.value!=='all' || !!find.value.trim() || rows.length<2;
    reshuffle.hidden = sortMode!=='random' || rows.length<2;
    if (sort.hidden) sorting=false;
    sort.setAttribute('aria-pressed',String(sorting));
    grid.toggleAttribute('data-sort',sorting);
    play.disabled = !rows.length;
    if(grid.hidden)return;
    paginate();
    if (!rows.length) {
      clear();
      const tip = find.value || group.value !== 'all' ? '没有匹配的壁纸，请更换筛选条件。' :
        section === 'liked' ? '点击封面上的爱心，把喜欢的壁纸放在这里。' :
        section === 'recent' ? '使用过的壁纸会显示在这里。' :
        '选择本地视频或图片，也可以把文件拖进这里。';
      grid.append(el('div','ca-empty',tip));
      return;
    }
    const visible = rows.slice(page*pageSize, (page+1)*pageSize);
    if (visible.length === displayed.length && visible.every((item,i) => item === displayed[i])) {
      syncCards();
      return;
    }
    clear();
    displayed = visible;
    const tiles = new Map();
    for (const item of visible) {
      const card = el('div','ca-card');
      card.dataset.id = item.id;
      const apply = el('button','ca-apply');
      apply.type = 'button';
      apply.title = item.file.name;
      apply.setAttribute('aria-label','应用壁纸 ' + item.file.name);
      apply.setAttribute('aria-pressed',String(item===selected));
      apply.addEventListener('click',()=>actions.apply(item));
      const tile = el('span','ca-tile');
      tile.append(icon(item.kind==='video'?'play':'photo'));
      tile.append(el('span','ca-kind',item.kind==='video' ? '视频' : '图片'));
      if (item.open && item.poster) tiles.set(item.id,tile);
      else if (typeof item.poster==='string' && item.poster) thumbnail(tile,item.poster);
      else if (!item.stream && item.kind==='image') thumbnail(tile,item.file);
      else if (samples.has(item)) tile.querySelector('.ca-kind').before(samples.get(item));
      apply.append(tile,el('span','ca-name',item.file.name));
      const plus=button('add','加入播放队列',()=>queued.includes(item)?actions.remove(item):actions.enqueue(item));
      plus.classList.add('ca-enqueue');
      const heart=button('heart','收藏壁纸',()=>actions.favorite(item));
      heart.classList.add('ca-favorite');
      card.append(apply,plus,heart);
      card.addEventListener('contextmenu',e=>openMenu(e,item));
      const moves=el('div','ca-moves');
      for(const [delta,label,glyph] of [[-1,'向前移动','prev'],[1,'向后移动','next']]){
        const move=button(glyph,label,()=>{
          const i=rows.indexOf(item), j=i+delta;
          if (!rows[j]) return;
          [rows[i],rows[j]]=[rows[j],rows[i]];
          anchor=j;
          actions.reorder(rows);
        });
        moves.append(move);
      }
      card.append(moves);
      if (!item.stream || item.linked) {
        const forget=button('trash',item.stream?'取消文件关联':'移除导入项及已保存的副本',()=>{
          if (forget.dataset.armed === 'yes') item.stream ? actions.unlink(item) : actions.forget(item);
          else {
            forget.dataset.armed = 'yes';
            forget.textContent = '确认移除';
          }
        });
        forget.classList.add('ca-forget');
        forget.addEventListener('blur',()=>{
          forget.dataset.armed='no';
          forget.replaceChildren(icon('trash'));
        });
        card.append(forget);
      }
      grid.append(card);
    }
    posterLoad=new AbortController();
    void loadPosters(tiles,posterLoad,urls);
    requestFrames(visible,posterLoad);
    syncCards();
  }
  function syncCards() {
    const ids = new Set(queued.map(i=>i.id));
    let pos=page*pageSize;
    for (const card of grid.children) {
      const id=card.dataset.id;
      card.querySelector('.ca-apply').setAttribute('aria-pressed',String(id===selected?.id));
      const inQueue=ids.has(id);
      const toggle=card.querySelector('.ca-enqueue');
      toggle.title=inQueue?'移出当前队列':'加入播放队列';
      toggle.setAttribute('aria-label',toggle.title);
      if (toggle.getAttribute('aria-pressed')!==String(inQueue)) {
        toggle.setAttribute('aria-pressed',String(inQueue));
        toggle.replaceChildren(icon(inQueue?'check':'add'));
      }
      const [left,right]=card.querySelectorAll('.ca-moves button');
      const favorite=pinned.has(id);
      left.disabled=!pos || pinned.has(rows[pos-1].id)!==favorite;
      right.disabled=pos===rows.length-1 || pinned.has(rows[pos+1].id)!==favorite;
      pos++;
      const heart=card.querySelector('.ca-favorite');
      const liked=shelf.favorites.has(id);
      heart.title=liked?'取消收藏':'收藏壁纸';
      heart.setAttribute('aria-pressed',String(liked));
      heart.setAttribute('aria-label',heart.title+' '+card.querySelector('.ca-name').textContent);
    }
  }
  function refresh(reset = true) {
    disarm();
    const filter = group.value;
    let pool = local.concat(catalog.items);
    const index = new Map(pool.map(i=>[i.id,i]));
    const resolve = ids => Array.from(ids, id => index.get(id)).filter(Boolean);
    const liked = resolve(shelf.favorites).reverse(), recent = resolve(shelf.recent);
    const sets = [pool, liked, recent];
    tabButtons.forEach((tab,i) => {
      tab.setAttribute('aria-pressed',String(section === filters[i][0]));
      tab.querySelector('span').textContent=sets[i].length;
    });
    if(section==='all') {
      const positions=new Map(shelf.order.map((id,i)=>[id,i]));
      pool.sort((a,b)=>(Number(pinned.has(b.id))-Number(pinned.has(a.id))) ||
        ((positions.get(a.id)??Infinity)-(positions.get(b.id)??Infinity)));
    }
    if(section==='liked') pool=liked;
    if(section==='recent') pool=recent;
    if(filter==='local') pool=pool.filter(x=>!x.stream);
    if(filter.startsWith('list-')) pool=catalog.groups[Number(filter.slice(5))]?.items || [];
    if(filter.startsWith('mine-')) pool=resolve(shelf.groups.get(filter.slice(5)) || []);
    if(filter==='queue') pool=section==='all'?[...queued]:pool.filter(x=>queued.includes(x));
    if(filter==='aurora') pool=pool.filter(x=>x.source==='Aurora');
    if(filter==='linked') pool=pool.filter(x=>x.linked);
    if(filter==='steam') pool=pool.filter(x=>x.source==='Steam');
    if(['video','image'].includes(filter)) pool=pool.filter(x=>x.kind===filter);
    const term=find.value.trim().toLocaleLowerCase();
    rows=pool.filter(x=>x.file.name.toLocaleLowerCase().includes(term) || x.original?.toLocaleLowerCase().includes(term));
    const sortMode = sortControl.value;
    if (sortMode !== 'default' && rows.length > 1) {
      const itemTime = x => x.modified || x.file?.lastModified || x.order || 0;
      const itemSize = x => Number(x.file?.size) || 0;
      const byName = (a, b) => collator.compare(a.file.name, b.file.name);
      if (sortMode === 'random') {
        for (const item of rows) if (!shuffleRank.has(item.id)) shuffleRank.set(item.id, Math.random());
      }
      const comparators = {
        newest: (a, b) => (itemTime(b) - itemTime(a)) || byName(a, b),
        oldest: (a, b) => (itemTime(a) - itemTime(b)) || byName(a, b),
        'name-asc': byName,
        'name-desc': (a, b) => byName(b, a),
        'size-desc': (a, b) => (itemSize(b) - itemSize(a)) || byName(a, b),
        'size-asc': (a, b) => (itemSize(a) - itemSize(b)) || byName(a, b),
        'video-first': (a, b) => (Number(b.kind === 'video') - Number(a.kind === 'video')) || (itemTime(b) - itemTime(a)) || byName(a, b),
        'image-first': (a, b) => (Number(b.kind === 'image') - Number(a.kind === 'image')) || (itemTime(b) - itemTime(a)) || byName(a, b),
        random: (a, b) => (shuffleRank.get(a.id) ?? 0) - (shuffleRank.get(b.id) ?? 0)
      };
      if (comparators[sortMode]) rows.sort(comparators[sortMode]);
    }
    if (reset) anchor=0;
    paint();
  }
  find.addEventListener('input',refresh);
  function hasPixels(ctx,w,h){
    try{
      const data=ctx.getImageData(0,0,w,h).data;
      for(let i=3;i<data.length;i+=4)if(data[i]>0)return true;
      return false;
    }catch{return true;}
  }
  function sample(item, video) {
      if (samples.has(item)) return true;
      if (!video.videoWidth || (item!==selected && !local.includes(item) && !catalog.index.has(item.id))) return false;
      const thumb=el('canvas','ca-thumbnail');
      thumb.width=320;
      thumb.height=195;
      const ctx=thumb.getContext('2d');
      if (!ctx) return false;
      const crop=coverCrop(video.videoWidth,video.videoHeight,thumb.width,thumb.height);
      ctx.drawImage(video,...crop,0,0,thumb.width,thumb.height);
      if (!hasPixels(ctx,thumb.width,thumb.height)) return false;
      if (samples.size >= 32) samples.delete(samples.keys().next().value);
      samples.set(item,thumb);
      copyFrame(item);
      const i=displayed.indexOf(item);
      if (i !== -1) grid.children[i].querySelector('.ca-kind').before(thumb);
      return true;
  }
  return {
    root, groups, tabs, sortControl,
    loading(on) {
      busy.hidden=!on;
      grid.hidden=pagination.hidden=on;
      if(!on)paint();
      root.setAttribute('aria-busy',String(on));
    },
    sample,covers,
    visible(value) { open=value; if (open) { resize.observe(grid); paint(); } else { resize.disconnect(); disarm(); clear();clearStrip();closeMenu(); } },
    update(imported, queue, current) {
      local=[...imported]; queued=queue; selected=current;
      for (const item of samples.keys()) if (!local.includes(item) && !catalog.index.has(item.id)) samples.delete(item);
      const chosen=group.value;
      custom.hidden = !shelf.groups.size;
      custom.replaceChildren(...[...shelf.groups].sort(([a],[b])=>Number(shelf.starred.has(b))-Number(shelf.starred.has(a)))
        .map(([name,ids])=>new Option((shelf.starred.has(name)?'★ ':'')+name+' · '+ids.length,'mine-'+name)));
      if(chosen.startsWith('mine-')) {
        group.value = shelf.groups.has(chosen.slice(5)) ? chosen : 'all';
      }
      refresh(false);
    }
  };
}
