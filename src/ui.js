import { intervals, layouts, filters, speeds, timecode, clamp, isStill } from './model.js';
import { navigation } from './navigation.js';
import { gallery } from './gallery.js';
import { networkMedia } from './web.js';
import { languages } from './locale.js';
import logo from 'aurora-logo';

const paths = {
  check:'M4 12l5 5L20 6',
  shade:'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18zM12 3v18M9 6v12M6.5 9v6',
  shuffle: 'M3 6h3c5 0 7 12 12 12h3m-3-3 3 3-3 3M3 18h3c2 0 3-2 4-3m4-6c1-2 2-3 4-3h3m-3-3 3 3-3 3',
  browse: 'M3 6h14M3 11h14M3 16h8M15 14l6 3.5-6 3.5z',
  rewind: 'M4 13A8 8 0 1 0 12 5H9M11.5 2.5L8.8 5L11.5 7.5',
  forward: 'M20 13A8 8 0 1 1 12 5H15M12.5 2.5L15.2 5L12.5 7.5',
  expand: 'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5',
  focus: 'M3 6h18v12H3zM10 9l5 3-5 3z',
  star:'M12 3l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
  sliders:'M3 7h5m4 0h9M3 17h10m4 0h4M8 5h4v4H8zM13 15h4v4h-4z',
  refresh:'M4 11a8 8 0 0 1 14-4l2 3m0-6v6h-6M20 13a8 8 0 0 1-14 4l-2-3m0 6v-6h6',
  link:'M10 14l4-4m-2-3 3-3a4 4 0 0 1 6 6l-3 3m-6 4-3 3a4 4 0 0 1-6-6l3-3',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  heart: 'M12 21 4 13C-2 6 6 0 12 6 18 0 26 6 20 13Z',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  left:'M15 6l-6 6 6 6', right:'M9 6l6 6-6 6',
  close: 'M6 6l12 12M18 6L6 18',
  add: 'M5 12h14M12 5v14',
  folder: 'M3 6h6l2 2h10v11H3z',
  play: 'M6 4l13 8-13 8z', pause: 'M8 5v14M16 5v14',
  prev: 'M5 5v14M19 5L8 12l11 7z', next: 'M19 5v14M5 5l11 7-11 7z',
  sound: 'M3 9h4l5-4v14l-5-4H3zM16 9q3 3 0 6M19 6q6 6 0 12',
  mute: 'M3 9h4l5-4v14l-5-4H3zM16 9l6 6M22 9l-6 6',
  eye: 'M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  pin: 'M8 3h8l-1 7 4 4H5l4-4zM12 14v7',
  save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  bookmark: 'M6 4h12v17l-6-4-6 4z',
  edit: 'M4 20h4l10-10-4-4L4 16v4zM13 7l4 4',
  trash: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  photo: 'M3 4h18v16H3zM3 17l5-5 4 4 4-6 5 7M9 8h.1',
  online: 'M3 5h18v12H3zM8 21h8M10 9l5 2.5-5 2.5z',
  grip: 'M9 6h.1M15 6h.1M9 12h.1M15 12h.1M9 18h.1M15 18h.1'
};

function el(tag, cls, text) {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text != null) element.textContent = text;
  return element;
}

function icon(name) {
  if (name === 'aurora') {
    const image = el('img','ca-logo');
    image.alt = '';
    image.draggable = false;
    image.dataset.logo = 'portrait';
    image.src = logo;
    return image;
  }
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  if (name === 'rewind' || name === 'forward') {
    svg.classList.add('ca-svg-skip');
    const label = document.createElementNS(ns, 'text');
    label.setAttribute('x', '12');
    label.setAttribute('y', '16.3');
    label.setAttribute('text-anchor', 'middle');
    label.setAttribute('class', 'ca-svg-num');
    label.textContent = '10';
    svg.append(label);
  }
  return svg;
}

function button(name, title, fn, text) {
  const b = el('button', 'codex-aurora-btn');
  b.type = 'button';
  b.title = title;
  b.setAttribute('aria-label', title);
  b.append(icon(name));
  if (text) b.append(text);
  b.addEventListener('click', fn);
  return b;
}

function pressed(b, value) {
  b.setAttribute('aria-pressed', String(value));
}

function updateIcon(b, name, title) {
  if (b.title === title) return;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.replaceChildren(icon(name));
}

function drag(handle, box, signal) {
  let start, moved = false;
  function place(x, y) {
    box.style.left = clamp(x, 6, Math.max(6, innerWidth - box.offsetWidth - 6)) + 'px';
    box.style.top = clamp(y, 6, Math.max(6, innerHeight - box.offsetHeight - 6)) + 'px';
    box.style.transform = 'none';
    box.style.bottom = box.style.right = 'auto';
  }
  const positionKey='codex-aurora.hud.v1';
  try {
    const p=JSON.parse(localStorage.getItem(positionKey));
    if(Number.isFinite(p?.x)&&Number.isFinite(p?.y))place(p.x,p.y);
  }catch{}
  handle.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button,input,select,textarea,a')) return;
    moved = false;
    start = { x: e.clientX, y: e.clientY, left: box.offsetLeft, top: box.offsetTop };
    const rect = box.getBoundingClientRect();
    start.left = rect.left;
    start.top = rect.top;
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener('pointermove', e => {
    if (!start || !handle.hasPointerCapture(e.pointerId)) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (!moved && Math.hypot(dx, dy) < 5) return;
    moved = true;
    place(start.left + dx, start.top + dy);
  });
  handle.addEventListener('lostpointercapture', () => {
    if(moved)try{localStorage.setItem(positionKey,JSON.stringify({x:box.offsetLeft,y:box.offsetTop}));}catch{}
    start=null;
  });
  handle.addEventListener('click', e => {
    if (moved && e.detail) e.stopImmediatePropagation();
    moved = false;
  }, true);
  const constrain = () => {
    if (box.style.left && !box.hidden) place(box.offsetLeft, box.offsetTop);
  };
  window.addEventListener('resize', constrain, { signal });
  const observer = new ResizeObserver(constrain);
  observer.observe(box);
  signal.addEventListener('abort', () => observer.disconnect());
}

function range(name, limit, change) {
  const control = el('input', 'codex-aurora-range');
  control.type = 'range';
  control.min = '0';
  control.max = String(limit);
  control.setAttribute('aria-label', name);
  control.addEventListener('input', () => change(Number(control.value)));
  return control;
}

function select(name, options, change) {
  const control = el('select', 'codex-aurora-select');
  control.setAttribute('aria-label', name);
  for (const [value,text] of options instanceof Map ? options : Object.entries(options)) control.add(new Option(text,value));
  control.addEventListener('change', () => change(control.value));
  return control;
}

export function createUI(actions, signal, catalog, shelf) {
  const launch = button('aurora', '极光炫影 · Alt+A', actions.panel, '极光炫影');
  launch.classList.add('codex-aurora-launch', 'codex-aurora-ui');
  const panel = el('div', 'codex-aurora-panel codex-aurora-ui');
  const nav = navigation(launch, panel, signal);
  const library = gallery(catalog, actions, shelf, {el,button,select,icon});
  panel.setAttribute('aria-label', '极光炫影');
  const header = el('div', 'codex-aurora-row ca-header');
  const mark = el('span', 'codex-aurora-mark');
  mark.append(icon('aurora'));
  const title = el('div', 'codex-aurora-grow');
  title.append(el('strong', '', '极光炫影'), el('small', '', 'CODEX  AURORA'));
  const toggle = button('eye', '显示背景 · Alt+9', () => actions.toggle('enabled'), '背景');
  header.append(mark, title, toggle, button('prev', '返回会话', actions.panel, '返回会话'));
  const input = el('input');
  input.type = 'file';
  input.multiple = input.hidden = true;
  input.accept = '.mp4,.webm,.mkv,.mov,.gif,.webp,.avif,.png,.jpg,.jpeg';
  input.addEventListener('change', () => {
    actions.add([...input.files]);
    input.value = '';
  });
  const add = button('add', '添加本地媒体', () => actions.link ? actions.link() : input.click(), '导入本地文件');
  add.classList.add('codex-aurora-add');
  const sections=el('div','ca-sections');
  const tabs=[['library','grid','壁纸库'],['web','online','在线播放'],['options','sliders','设置与热键']];
  for(const [key,glyph,label] of tabs){
    const tabButton=button(glyph,label,()=>tab(key),label);
    tabButton.dataset.tab=key;
    sections.append(tabButton);
  }
  const importTools=el('div','ca-tools ca-import');
  const sync=button('refresh','刷新 AGY 与 Steam 媒体库',actions.refresh,'同步');
  if(actions.link)importTools.append(sync,button('link','关联本地文件',actions.link,'关联文件'));
  importTools.append(add);
  header.insertBefore(sections,toggle);
  const bar=el('div','ca-library-bar');
  bar.append(library.tabs,library.sortControl,importTools);
  library.root.prepend(bar);
  let dragged;
  for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) {
    panel.addEventListener(type, e => {
      e.preventDefault();
      if(dragged)return;
      e.stopPropagation();
      add.classList.toggle('codex-aurora-drag', type === 'dragover' || type === 'dragenter');
      if (type === 'drop') actions.add([...e.dataTransfer.files]);
    });
  }
  const listTitle = el('div', 'codex-aurora-row codex-aurora-list-title');
  const count = el('span', 'codex-aurora-grow');
  const interval = select('轮播间隔', intervals, value => actions.set('interval', Number(value)));
  const clearQueue=button('trash','清空播放队列',actions.clearQueue);
  listTitle.append(count);
  const queue = el('div', 'codex-aurora-queue');
  const saveQueue = button('add','保存队列为播放列表',() => {
    listHint.textContent = '';
    delete listHint.dataset.state;
    editor.hidden = false;
    saveQueue.hidden = true;
    groupName.focus();
  },'保存为播放列表');
  saveQueue.classList.add('ca-save-list');
  const editor = el('div','ca-list-editor');
  editor.hidden = true;
  const listHint = el('small', 'ca-list-hint');
  listHint.setAttribute('role', 'status');
  const groupName = el('input');
  groupName.maxLength = 40;
  groupName.placeholder = '播放列表名称';
  groupName.setAttribute('aria-label',groupName.placeholder);
  let savingGroup = false;
  function cancelEdit(keepHint = false) {
    groupName.value = '';
    editor.hidden = true;
    saveQueue.hidden = false;
    if (!keepHint) {
      listHint.textContent = '';
      delete listHint.dataset.state;
    }
  }
  async function submit() {
    if (savingGroup) return;
    savingGroup = true;
    confirmSave.disabled = true;
    try {
      const res = await actions.saveGroup(groupName.value);
      const ok = typeof res === 'object' ? !!res?.ok : !!res;
      const hintText = typeof res === 'object' ? res?.message : '';
      if (hintText) {
        listHint.textContent = hintText;
        listHint.dataset.state = ok ? 'ok' : 'error';
      }
      if (ok) cancelEdit(true);
      else groupName.focus();
    } finally {
      savingGroup = false;
      confirmSave.disabled = false;
    }
  }
  groupName.addEventListener('keydown',e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    void submit();
  });
  const confirmSave = button('save','保存播放列表',submit,'保存');
  confirmSave.classList.add('ca-confirm-save');
  const cancelSave = button('close','取消创建',()=>cancelEdit(false),'取消');
  editor.append(groupName,confirmSave,cancelSave);
  const message = el('p', 'codex-aurora-message');
  message.setAttribute('role', 'status');
  const controls = el('div', 'codex-aurora-section');
  const itemHeader=el('div','codex-aurora-row ca-item-header');
  const reset=button('refresh','重置当前壁纸',actions.resetItem,'重置');
  itemHeader.append(el('strong','codex-aurora-grow','壁纸设置'),reset);
  const hint=el('small','ca-tuning-hint');
  const layout = select('画面布局', layouts, value => actions.set('layout', value));
  const layoutRow = el('label', 'codex-aurora-row');
  layoutRow.append('画面布局', layout);
  controls.append(layoutRow);
  const sliders = [];
  let blur;
  for (const [key, name, max, unit] of [['shade', '遮光', 95, '%'], ['blur', '模糊', 32, 'px'], ['align','对齐',100,'%']]) {
    const row = el('label', 'codex-aurora-row');
    const control = range(name, max, value => actions.set(key, value));
    if (key === 'blur') blur = control;
    const number = el('output');
    sliders.push(s => { control.value = s[key]; number.textContent = s[key] + unit; });
    row.append(name, control, number);
    controls.append(row);
  }
  const flip=el('input');
  flip.type='checkbox';
  flip.onchange=()=>actions.set('flip',flip.checked);
  const flipRow=el('label','codex-aurora-row');
  flipRow.append('水平翻转',flip);
  const filter=select('图像滤镜',filters,value=>actions.set('filter',value));
  const filterRow=el('label','codex-aurora-row');
  filterRow.append('图像滤镜',filter);
  controls.append(filterRow,flipRow);
  const checks = new Map();
  const advanced = el('div','codex-aurora-options ca-advanced');
  for (const [key, text] of [['smooth','视频流畅模式'], ['glass', '毛玻璃'], ['shuffle', '随机轮播'], ['browse', '浏览模式'], ['pauseOnBlur', '失焦暂停'],['pauseHidden','最小化时暂停'],['reduceMotion','遵循减少动态'],['economy','多屏只播放一屏'],['resume','启动恢复上次壁纸']]) {
    const label = el('label');
    const check = el('input');
    check.type = 'checkbox';
    check.dataset.preference = key;
    if (key === 'browse') label.title = '视频播完自动切换，图片展示 10 秒后切换（可与随机轮播同时开启）';
    if (key === 'pauseOnBlur') label.title = '切换到其他窗口时暂停，返回 Codex 时继续';
    if (key === 'pauseHidden') label.title = '仅在最小化或收起到托盘时暂停，被其他窗口挡住时继续播放';
    check.addEventListener('change', () => actions.set(key, check.checked));
    label.append(check, text);
    if(key==='shuffle'||key==='browse')listTitle.append(label);
    else advanced.append(label);
    checks.set(key, check);
  }
  listTitle.append(interval,saveQueue,clearQueue);
  const body = el('div','ca-body');
  const right = el('div','ca-settings');
  const now = el('div','ca-playing','未选择壁纸');
  const preview = el('div','ca-preview');
  preview.hidden = true;
  const scrub = el('div','ca-scrub');
  const progress = range('当前视频进度',1000,actions.seek);
  const elapsed = el('span');
  scrub.append(progress,elapsed);
  const workspace = el('div','ca-playbar');
  const pauseButton = button('pause','暂停视频',actions.pause);
  const muteButton = button('mute','取消静音',actions.mute);
  workspace.append(button('prev','播放上一项',()=>actions.step(-1)),pauseButton,
    button('next','播放下一项',()=>actions.step(1)),muteButton,button('eye','查看实际背景',actions.peek,'预览'));
  const audio=el('div','ca-audio');
  const gain=range('视频音量',100,n=>actions.set('volume',n));
  const meter=el('output');
  const rate=select('视频倍速',new Map(speeds.map(n=>[n,n+'×'])),v=>actions.set('speed',Number(v)));
  const gainRow=el('label','codex-aurora-row'),rateRow=el('label','codex-aurora-row');
  gainRow.append('音量',gain,meter);
  rateRow.append('倍速',rate);
  audio.append(gainRow,rateRow);
  const audioHint=el('small','ca-audio-hint');
  const extras=el('div','ca-config');
  const hotkeys=actions.keys.editor(el);
  const report=el('p','ca-hint');
  const missingList=el('div','ca-missing');
  const rules=el('div','ca-paper');
  const shortcuts=el('div','ca-paper');
  const previewHint=el('span','ca-live-label','实时背景');
  const locale=el('button','codex-aurora-btn ca-language','English');
  let refreshStorage=null;
  let storageCard=null;
  if(actions.storage){
    const storagePath=el('div','ca-data-path','正在读取当前目录...');
    const storageHint=el('p','ca-data-hint');
    let storageBusy=false;
    const pickBtn=button('folder','选择文件夹',()=>runStorage('pick'),'选择文件夹');
    const openBtn=button('expand','打开目录',()=>runStorage('open'),'打开目录');
    const resetBtn=button('refresh','恢复默认',()=>runStorage('reset'),'恢复默认');
    resetBtn.disabled=true;
    const actionRow=el('div','ca-storage-actions');
    actionRow.append(pickBtn,openBtn,resetBtn);
    storageCard=el('div','ca-storage');
    storageCard.append(el('strong','','数据与关联目录'),storagePath,actionRow,storageHint);
    async function runStorage(op){
      if(storageBusy)return;
      storageBusy=true;
      pickBtn.disabled=openBtn.disabled=resetBtn.disabled=true;
      if(op==='pick'||op==='reset'){
        storageHint.textContent=op==='pick'?'请在系统窗口选择目标文件夹，切换时会自动迁移关联列表和网页缓存...':'正在恢复默认目录并迁移数据...';
      }
      try{
        const res=await actions.storage(op);
        if(res?.folder)storagePath.textContent=res.folder;
        const locked=Boolean(res?.locked);
        pickBtn.disabled=locked;
        openBtn.disabled=false;
        resetBtn.disabled=locked||Boolean(res?.isDefault);
        if(!res?.ok){
          storageHint.textContent=res?.error==='nested-path'?'不能选择当前缓存子目录，请换一个独立文件夹。'
            :res?.error?'切换目录失败：'+res.error:'读取数据目录失败，请确认启动器已连接。';
        }else if(res.cancelled){
          storageHint.textContent='已取消选择，继续使用当前目录。';
        }else if(op==='open'){
          storageHint.textContent='已在资源管理器打开当前数据目录。';
        }else if(op==='pick'||op==='reset'){
          storageHint.textContent=res.changed
            ?'已切换数据目录，后续日志、关联列表和在线缓存都会存入新位置。'
            :'当前已经使用该目录，无需迁移。';
        }else{
          storageHint.textContent=res.isDefault
            ?'默认存放在系统盘 AppData；建议改为 D 盘或非系统盘文件夹，减少 C 盘占用。'
            :'当前使用自定义目录（关联列表、网页缓存与启动日志均存放在此）。';
        }
        return res;
      }catch{
        pickBtn.disabled=openBtn.disabled=false;
        storageHint.textContent='操作超时或启动器未连接，请稍后重试。';
      }finally{
        storageBusy=false;
      }
    }
    refreshStorage=()=>runStorage('get');
  }
  rules.append(locale,el('strong','','播放与外观'),advanced,report,...(storageCard?[storageCard]:[]),missingList);
  shortcuts.append(el('strong','','快捷键'),hotkeys);
  extras.append(rules,shortcuts,previewHint);
  const web=networkMedia({el,button,icon},actions,signal);
  const sectionName=el('strong','','正在使用');
  const launchHud=button('pin','打开悬浮播放器',actions.openHud,'悬浮播放');
  const playerTitle=el('div','codex-aurora-row ca-player-title');
  sectionName.classList.add('codex-aurora-grow');
  playerTitle.append(sectionName,launchHud);
  const queueBlock=el('div','ca-queue-block');
  queueBlock.append(listTitle,editor,listHint,queue);
  const emptyQueue=el('small','ca-queue-empty','点击封面上的加号加入播放列表');
  queueBlock.append(emptyQueue);
  right.append(playerTitle,now,preview,scrub,workspace,message,itemHeader,hint,audio,audioHint,controls);
  let rendered=[],frame;
  function refreshCovers(){
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(()=>{
      if(!nav.open || body.hidden || library.root.getAttribute('aria-busy')==='true' || !queue.clientWidth)return;
      const first=queue.firstElementChild;
      if(!first)return;
      const pitch=(first.nextElementSibling?.offsetLeft??first.offsetLeft+first.offsetWidth)-first.offsetLeft;
      const start=Math.max(0,Math.floor(queue.scrollLeft/pitch));
      const end=Math.ceil((queue.scrollLeft+queue.clientWidth)/pitch);
      void library.covers(rendered.slice(start,end));
    });
  }
  const size=new ResizeObserver(refreshCovers);
  size.observe(queue);
  queue.addEventListener('scroll',refreshCovers,{signal});
  queue.addEventListener('wheel',e=>{
    if(e.ctrlKey || e.deltaX || queue.scrollWidth<=queue.clientWidth)return;
    queue.scrollLeft+=e.deltaY;
    e.preventDefault();
  },{passive:false,signal});
  signal.addEventListener('abort',()=>{size.disconnect();cancelAnimationFrame(frame);},{once:true});
  let section='library';
  function tab(name) {
    section=name;
    panel.dataset.section=name;
    for(const b of sections.children)pressed(b,b.dataset.tab===name);
    importTools.hidden=name!=='library';
    body.hidden=name!=='library';
    extras.hidden=name!=='options';
    library.visible(nav.open&&name==='library');
    if(name==='library'){revealSelection();refreshCovers();}
    if(name==='options')refreshStorage?.();
    web.show(nav.open&&name==='web');
    panel.scrollTop=0;
    if(nav.open)actions.repaint();
  }
  let warning = '';
  const shortcutsByButton=new Map([[toggle,['enabled','显示背景']]]);
  function keyLabels(){
    const k=actions.keys.label;
    for(const [b,[name,title]] of shortcutsByButton){
      b.title=title+(k(name)?' · '+k(name):'');
      b.setAttribute('aria-label',b.title);
    }
    launch.title='极光炫影'+(k('panel')?' · '+k('panel'):'');
    if (warning) launch.title += ' · ' + warning;
    launch.setAttribute('aria-label',launch.title);
  }
  hotkeys.addEventListener('change',keyLabels);
  keyLabels();


  body.append(library.root,queueBlock,right);
  panel.append(header,input,body,web.root,extras);
  tab('library');
  panel.addEventListener('close', () => {
    if (panel.contains(document.activeElement)) document.activeElement.blur();
    library.visible(false);
    web.show(false);
  });
  const hud = el('div', 'codex-aurora-hud codex-aurora-ui');
  hud.hidden = true;
  const top = el('div', 'codex-aurora-row ca-hud-top');
  drag(top, hud, signal);
  const track = el('b', 'codex-aurora-grow');
  const pin = button('pin', '固定播放器 · Ctrl+Alt+P', actions.pin);
  const peek = button('eye', '透视观影 · Alt+V', actions.peek);
  const settings = button('aurora', '极光炫影', actions.panel);
  top.append(el('i','ca-hud-dot'),track,settings,peek,pin,button('close','隐藏控制条',actions.closeHud));
  const hudWarning=el('p','ca-hud-warning');
  hudWarning.setAttribute('role','status');
  hudWarning.hidden=true;

  const timeRow=el('div','codex-aurora-row ca-hud-time');
  const position=el('span'), durationLabel=el('span');
  let durationSeconds=0, dragging;
  function hudTime(seconds){
    const stamp=timecode(seconds);
    return durationSeconds>=3600 && seconds<3600?'0:'+stamp:stamp;
  }
  function paintRange(input,value) {
    input.value=value;
    input.style.setProperty('--fill-pct',100*input.value/input.max+'%');
  }
  const seek=range('播放进度',1000,value=>{
    paintRange(seek,value);
    position.textContent=hudTime(durationSeconds*value/1000);
    actions.seek(value);
  });
  const rotation=el('progress','ca-rotation');
  rotation.setAttribute('aria-label','轮播进度');
  timeRow.append(position,seek,rotation,durationLabel);

  const buttons=el('div','ca-hud-controls');
  const left=el('div','ca-hud-left'), center=el('div','ca-hud-center'), sound=el('div','ca-hud-right');
  const mute=button('mute','取消静音',actions.mute);
  const play=button('play','播放',()=>{
    if(hud.dataset.action==='preview')actions.peek();
    else actions.pause();
  });
  play.classList.add('ca-hud-primary');
  const percentage=el('span','ca-hud-percent');
  const volume=range('音量',100,value=>{
    paintRange(volume,value);
    percentage.textContent=value+'%';
    actions.set('volume',value);
  });
  const rateGroup=el('div','ca-hud-rate');
  const speed=select('播放速度',new Map(speeds.map(n=>[n,n+'×'])),v=>actions.set('speed',Number(v)));
  const cycle=el('button','codex-aurora-btn');
  cycle.title='切换播放倍速';
  cycle.onclick=()=>actions.set('speed',speeds.find(n=>n>Number(speed.value))??speeds[0]);
  rateGroup.append(cycle,speed);
  const prev=button('prev','上一项',()=>actions.step(-1));
  const next=button('next','下一项',()=>actions.step(1));
  for(const [b,name,title] of [[settings,'panel','极光炫影'],[pin,'pin','固定播放器'],[peek,'peek','透视观影'],[prev,'prev','上一项'],[next,'next','下一项']])
    shortcutsByButton.set(b,[name,title]);
  keyLabels();
  const hudLayout=select('播放器布局',layouts,value=>actions.set('layout',value));
  const slidePeriod=select('图片切换间隔',intervals,value=>actions.set('interval',Number(value)));
  const clock=icon('clock');
  const shadeIcon=icon('shade');
  const shade=range('图片遮光',95,value=>actions.set('shade',value));
  const shuffle=button('shuffle','切换随机轮播',()=>actions.toggle('shuffle'));
  const browse=button('browse','切换浏览模式（视频播完切下一项，图片展示 10 秒）',()=>actions.toggle('browse'));
  const backward=button('rewind','快退 10 秒',()=>actions.skip(-10));
  const ahead=button('forward','快进 10 秒',()=>actions.skip(10));
  const interact=button('expand','网页全屏交互',()=>web.interact(),'全屏交互');
  const focusVideo=button('focus','只看视频',()=>web.control('focus',web.video.focused===false?1:0));
  const reloadPage=button('refresh','刷新当前网页',()=>web.control('reload'),'刷新');
  const returnLocal=button('photo','切回本地壁纸',()=>web.stop(),'切回壁纸');
  left.append(rateGroup,shuffle,browse,hudLayout,interact,focusVideo,reloadPage,returnLocal);
  center.append(prev,backward,play,ahead,next);
  sound.append(mute,volume,clock,slidePeriod,shadeIcon,shade,percentage);
  buttons.append(left,center,sound);
  hud.append(top,hudWarning,timeRow,buttons);
  hud.addEventListener('pointerdown',e=>{
    if(e.target.matches('input[type=range]'))dragging=e.target;
  });
  const releaseSlider=()=>{ if(dragging){dragging.blur();dragging=null;} };
  window.addEventListener('pointerup',releaseSlider,{signal});
  window.addEventListener('pointercancel',releaseSlider,{signal});
  window.addEventListener('blur',releaseSlider,{signal});
  hud.addEventListener('click',e=>{if(e.detail)e.target.closest('button')?.blur();});
  let ticker;
  function rotationTime(){
    if(!rotation.hidden){
      // Without a rotation interval the bar is full and shows no time.
      const idle=rotation.max<=1;
      position.textContent=idle?'--:--':timecode(rotation.value);
      durationLabel.textContent=idle?'--:--':timecode(rotation.max);
    }
  }
  function countdown(interval,left,deadline) {
    clearInterval(ticker);
    const tick=()=>{
      const ms=deadline ? Math.max(0,deadline-Date.now()) : left;
      rotation.max=interval/1000 || 1;
      rotation.value=interval ? Math.max(0,Math.floor((interval-ms)/1000)) : rotation.max;
      rotationTime();
    };
    tick();
    if(deadline)ticker=setInterval(tick,1000);
  }
  signal.addEventListener('abort',()=>clearInterval(ticker),{once:true});
  const back = button('close', '退出透视', actions.peek, '退出预览 · Esc');
  back.classList.add('codex-aurora-back', 'codex-aurora-ui');
  back.hidden = true;
  document.body.append(hud, back);
  languages([launch,panel,hud,back],locale,signal);

  let selectedItem;
  function revealSelection(){
    const row=queue.querySelector('[aria-pressed="true"].codex-aurora-grow')?.parentElement;
    if(!row || !queue.clientWidth)return;
    if(row.offsetLeft<queue.scrollLeft)queue.scrollLeft=row.offsetLeft-2;
    else if(row.offsetLeft+row.offsetWidth>queue.scrollLeft+queue.clientWidth)
      queue.scrollLeft=row.offsetLeft+row.offsetWidth-queue.clientWidth+2;
  }
  function list(items, active, imported) {
    const changed=selectedItem!==active;
    selectedItem=active;
    library.update(imported,items,active);
    now.textContent = active?.file.name || '点击左侧封面应用壁纸';
    count.textContent = '播放列表 · ' + items.length;
    emptyQueue.hidden=!!items.length;
    clearQueue.disabled=!items.length && !shelf.missing.size;
    launchHud.disabled=!active;
    // Selection, playback and favorite changes should not rebuild a long queue.
    if (queue.childElementCount && items.length === rendered.length && items.every((item,i) =>
        item === rendered[i].item && item.saved === rendered[i].saved && item.busy === rendered[i].busy)) {
      for (const {choose,item} of rendered) pressed(choose, item === active);
      if(changed)revealSelection();
      return;
    }
    rendered = [];
    const scrollLeft = queue.scrollLeft;
    void library.covers([]);
    const fragment = document.createDocumentFragment();
    queue.hidden = !items.length;
    if (!items.length) cancelEdit(true);
    saveQueue.hidden = !items.length || !editor.hidden;
    for (const [index,item] of items.entries()) {
      const row = el('div', 'codex-aurora-row codex-aurora-track');
      const choose = button(item.kind === 'video' ? 'play' : 'photo', item.file.name, () => actions.choose(item));
      choose.append(el('span', '', item.file.name));
      choose.classList.add('codex-aurora-grow');
      pressed(choose, item === active);
      const save = button('bookmark', item.saved ? '取消本地保存' : '保存到本机，下次自动加载', () => actions.save(item));
      pressed(save, item.saved);
      save.disabled = item.busy;
      const remove = button('trash', '从列表移除', () => actions.remove(item));
      remove.disabled = item.busy;
      choose.draggable=true;
      choose.ondragstart=e=>{
        dragged=item;
        e.dataTransfer.effectAllowed='move';
        e.dataTransfer.setData('application/x-aurora-track','move');
      };
      choose.ondragend=()=>{dragged=null;};
      row.ondragover=e=>{
        if(!dragged)return;
        e.preventDefault();e.stopPropagation();
        row.toggleAttribute('data-drop',item!==dragged);
      };
      row.ondragleave=()=>row.removeAttribute('data-drop');
      row.ondrop=e=>{
        if(!dragged)return;
        e.preventDefault();e.stopPropagation();
        row.removeAttribute('data-drop');
        const from=items.indexOf(dragged);
        if(from>=0 && from!==index)actions.move(dragged,index-from);
        dragged=null;
      };
      row.append(choose);
      const tools=el('div','ca-track-actions');
      if (items.length > 1) {
        const up = button('left','左移一位',()=>actions.move(item,-1));
        const down = button('right','右移一位',()=>actions.move(item,1));
        up.disabled = index === 0;
        down.disabled = index === items.length-1;
        tools.append(up,down);
      }
      if (!item.stream) tools.append(save);
      tools.append(remove);
      row.append(tools);
      rendered.push({item,choose,saved:item.saved,busy:item.busy});
      fragment.append(row);
    }
    queue.replaceChildren(fragment);
    queue.scrollLeft = scrollLeft;
    if(changed)revealSelection();
    refreshCovers();
  }

  return {
    repair() {
      for (const node of [launch,hud,back]) if (!node.isConnected) document.body.append(node);
    },
    warning(text) {
      warning = text;
      launch.toggleAttribute('data-warning',!!text);
      hudWarning.textContent = text;
      hudWarning.hidden = !text;
      keyLabels();
      message.textContent = text;
    },
    list, panel, hud, nav, preview, web, tab, countdown, counts(missing,skipped,links){
      missingList.replaceChildren();
      for (const item of links) {
        const row=el('div','codex-aurora-row');
        const remove=button('trash','取消失效关联',()=>{
          if(remove.dataset.armed==='yes') actions.unlink(item);
          else {remove.dataset.armed='yes';remove.textContent='确认移除';}
        },'取消关联');
        remove.onblur=()=>{delete remove.dataset.armed;remove.replaceChildren(icon('trash'),'取消关联');};
        row.append(el('span','codex-aurora-grow',item.name),remove);
        missingList.append(row);
      }
      report.textContent='源文件缺失 '+missing+' 项 · 已跳过 '+skipped+' 个不支持的项目';
    }, sample:library.sample, groups:library.groups, loading(value){library.loading(value);if(!value)refreshCovers();},
    show() { if (nav.show()) tab(section); },
    notify(text) { message.textContent = text; },
    update(s, current, video) {
      web.update(s);
      pressed(toggle, s.enabled);
      pressed(pin, s.pinned);
      pressed(peek, s.peek);
      back.hidden = !s.peek;
      launch.hidden = s.peek || nav.open || web.interactive;
      hud.hidden = nav.open || web.interactive || (web.active ? !video && !web.remote : !current) || !s.enabled || !(s.pinned || s.held);
      // Chromium can keep focus on a hidden button until the next paint.
      if (hud.hidden && hud.contains(document.activeElement)) document.activeElement.blur();
      const image=!web.active && current?.kind==='image';
      const isVideo=!web.active && current?.kind==='video';
      const still=!web.active && isStill(current);
      hud.dataset.action=still?'preview':'playback';
      peek.hidden=still;
      prev.hidden=next.hidden=shuffle.hidden=browse.hidden=web.active || (image && !s.canStep);
      hudLayout.hidden=web.active;
      slidePeriod.hidden=!image || !s.canRotate;
      clock.toggleAttribute('hidden',slidePeriod.hidden);
      slidePeriod.value=s.interval;
      interval.title=slidePeriod.title=s.browse ? '浏览模式生效中（图片 10 秒、视频播完即切）；重选间隔将退出浏览模式' : '轮播间隔';
      shade.hidden=!image || s.canRotate;
      shadeIcon.toggleAttribute('hidden',shade.hidden);
      if(!shade.hidden)paintRange(shade,s.shade);
      launchHud.disabled=!s.enabled || (web.active ? !video && !web.remote : !current);
      scrub.hidden = !video;
      pauseButton.disabled=web.active?!video:!current || still;
      muteButton.disabled=!video;
      gain.value=s.volume;rate.value=s.speed;
      flip.checked=s.flip;
      filter.value=s.filter;
      controls.hidden=itemHeader.hidden=hint.hidden=!current||web.active;
      reset.disabled=!s.customized;
      hint.textContent=current && !current.stream && !current.saved
        ? '仅本次有效，保存本机副本后记住设置'
        : s.customized?'已记住这张壁纸的设置':'使用默认设置';
      meter.textContent=s.muted?'已静音':s.volume+'%';
      audio.hidden=audioHint.hidden=!video;
      // Photos keep the video layout: same row of controls, inactive jumps.
      backward.hidden=ahead.hidden=!video && !image;
      if(!video)backward.disabled=ahead.disabled=true;
      if (!video) audioHint.textContent='';
      hudLayout.value=s.layout;
      pressed(shuffle,s.shuffle);
      pressed(browse,s.browse);
      hud.dataset.browse=String(Boolean(s.browse));
      updateIcon(pauseButton,s.paused?'play':'pause',s.paused?'继续视频':'暂停视频');
      updateIcon(muteButton,s.muted?'mute':'sound',s.muted?'开启视频声音':'关闭视频声音');
      hud.dataset.mode=web.remote?(video?'web-video':'web'):(video||isVideo)?'video':'image';
      hud.dataset.paused=String(s.paused);
      track.textContent=web.remote ? (video?.denied?'播放受限，请返回网页播放':web.host || (video?'网页视频':'网页背景')) :
        web.active ? '在线播放' : current?.file.name || '';
      track.title=track.textContent;
      interact.hidden=returnLocal.hidden=!web.active;
      reloadPage.hidden=!web.remote;
      focusVideo.hidden=!web.remote||!video;
      pressed(focusVideo,video?.focused!==false);
      play.hidden=web.remote&&!video;
      play.disabled=(isVideo && !video) || (web.remote && !video);
      seek.hidden=volume.hidden=rateGroup.hidden=!video;
      percentage.hidden=!video && shade.hidden;
      mute.hidden=!video&&!web.remote;
      timeRow.hidden=!video && !image;
      rotation.hidden=!!video||isVideo||web.remote;
      if(still)updateIcon(play,'eye',s.peek?'退出透视':'透视观影');
      else updateIcon(play, s.paused ? 'play' : 'pause', s.paused ? '播放' : '暂停');
      updateIcon(mute, s.muted ? 'mute' : 'sound', s.muted ? '取消静音' : '静音');
      if(dragging!==volume){
        const level=s.muted?0:s.volume;
        paintRange(volume,level);
        percentage.textContent=(shade.hidden?level:s.shade)+'%';
      }
      speed.value = s.speed;
      cycle.textContent=(Number.isInteger(s.speed)?s.speed.toFixed(1):s.speed)+'×';
      layout.value = s.layout;
      interval.value = s.interval;
      sliders.forEach(fn => fn(s));
      const fast = Boolean(s.smooth && video);
      blur.disabled = checks.get('glass').disabled = fast;
      blur.closest('label').hidden = fast;
      for (const [key, input] of checks) input.checked = s[key];
    },
    progress(video) {
      if(video && video.currentTime>1 && !video.muted && video.webkitAudioDecodedByteCount===0)
        audioHint.textContent='暂未解码到音轨，请检查原视频是否有声。';
      else audioHint.textContent='';
      const duration=Number.isFinite(video?.duration)?video.duration:0;
      progress.value=duration ? video.currentTime / duration * 1000 : 0;
      elapsed.textContent=timecode(video?.currentTime)+' / '+timecode(duration);
      if(!video){rotationTime();return;}
      durationSeconds=duration;
      seek.disabled=backward.disabled=ahead.disabled=!duration;
      if(dragging!==seek){
        paintRange(seek,progress.value);
        position.textContent=hudTime(video.currentTime);
        durationLabel.textContent=duration?timecode(duration):'--:--';
      }
    },
    destroy() {
      library.visible(false);
      for (const node of [launch, hud, panel, back]) node.remove();
    }
  };
}
