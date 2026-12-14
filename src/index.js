import { createScene } from './scene.js';
import { createUI } from './ui.js';
import { clamp, isAuxiliary, mediaKind, nextIndex } from './model.js';
import { loadSettings, saveSettings, library } from './storage.js';
import css from './style.css';
import { resources } from './gallery.js';
import { collections } from './collections.js';
import { shortcuts } from './hotkeys.js';
import { desktopBridge } from './bridge.js';

const instance = Symbol.for('codex-aurora.desktop');
export function install(rawCatalog) {
  if (!document.body || isAuxiliary(location.href)) return false;
  if (window[instance]) return true;
  const abort = new AbortController();
  const { signal } = abort;
  const style = document.createElement('style');
  style.textContent = css;
  const { settings, selected, status } = loadSettings();
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const keys=shortcuts();
  const state = { ...settings, paused: settings.reduceMotion && reduce.matches, pinned: false, held: false, peek: false };
  let minimized = false;
  const bridge = rawCatalog === 'desktop' ? desktopBridge(signal, hidden => {
    if (minimized === hidden) return;
    minimized = hidden;
    refresh();
  }) : null;
  const isHidden = () => bridge ? minimized : document.hidden;
  const report = code => bridge?.report(code);
  report(status);
  report(settings.resume ? 'resume-on' : 'resume-off');
  report(settings.enabled ? 'enabled' : 'disabled');
  report(selected ? 'selection-present' : 'selection-empty');
  const catalog = resources();
  let loading = false, loaded = false, webMode=false, restoringSound=false;
  const forward=[];
  const shelf = collections();
  let lastStable = selected, generation = 0, pendingRestore, collectionDirty = false;
  const items = [], history = [], imported = [];
  const refreshList = () => ui.list(items,active,imported);
  let active, timer, ui, broken, returnToLibrary = false, order = Date.now();
  const scene = createScene({
    report,
    samplePoster: (item, video) => ui.sample(item, video),
    changed: () => {
      if (!ui.hud.hidden || ui.nav.open) ui.progress(scene.video);
    },
    failed(text) {
      broken = active;
      state.peek = false;
      ui.warning(text);
      render();
    },
    blocked(reason, muted) {
      if (reason==='NotAllowedError' && !muted) {
        report('autoplay-muted');
        restoringSound=true;
        render();
        ui.warning('系统限制有声自动播放，已先静音。在 Codex 里点一下或按任意键即可恢复声音。');
        return;
      }
      report('play-blocked');
      state.paused = true;
      state.pinned = true;
      ui.warning('播放未能启动，请点播放器中的播放键。');
      render();
    }
  });

  // Log why we hold playback, so a bare "paused" in the log is known to come from Chromium.
  let holdReason = null;
  function render() {
    if (signal.aborted) return;
    const reason = state.paused ? 'user' : state.pauseHidden && isHidden() ? 'minimized' :
      state.pauseOnBlur && !document.hasFocus() ? 'blur' : null;
    if (reason !== holdReason) report('hold-' + (reason || 'none'));
    holdReason = reason;
    const paused = reason !== null;
    const view={...state,paused,muted:state.muted||restoringSound,webMode};
    scene.update(state.enabled && !webMode && !broken ? active : null, { ...view,dock:ui.nav.open && ui.preview.parentElement && !ui.preview.closest('[hidden].ca-body') ? ui.preview : null });
    ui.update(view,active,scene.video);
    ui.progress(scene.video);
  }

  function rotate() {
    clearTimeout(timer);
    ui.countdown(0);
    if (state.enabled && !state.paused && !webMode && (!state.pauseHidden || !isHidden()) && !(state.reduceMotion && reduce.matches) && !ui.nav.open &&
        (loaded ? items.length : shelf.queue?.length) > 1 && active && state.interval && (!state.pauseOnBlur || document.hasFocus())) {
      ui.countdown(state.interval);
      timer = setTimeout(() => step(1), state.interval * 1000);
    }
  }

  function persist() {
    if (active?.saved || active?.stream) lastStable = active.id;
    if (!saveSettings(state, lastStable)) {
      report('config-write-error');
      ui.warning('此窗口不允许保存偏好，当前设置仅本次有效。');
    }
  }

  function saveCollection() {
    if (!loaded) { collectionDirty = true; return true; }
    const ok = shelf.save(items, imported);
    if (!ok) ui.notify('本机存储不可用，媒体库更改仅在本次会话有效。');
    return ok;
  }

  function choose(item, enable = true, restoring = false, walk = false) {
    generation++;
    if (!item && !restoring) lastStable = null;
    if (webMode && item) ui.web.stop();
    if (!walk) forward.length=0;
    active = item;
    broken = null;
    state.peek = false;
    if (enable && active) state.enabled = true;
    ui.warning('');
    ui.notify('');
    if (enable) shelf.remember(item);
    refreshList();
    render();
    rotate();
    if (!restoring) { persist(); saveCollection(); }
  }

  function step(direction) {
    if (!loaded && active && shelf.queue?.length > 1) {
      void stepBeforeScan(direction);
      return;
    }
    if (items.length < 2) return;
    if (state.shuffle && direction < 0 && history.length) {
      forward.push(active);
      return choose(history.pop(),true,false,true);
    }
    if (state.shuffle && direction > 0) {
      history.push(active);
      if (history.length > 50) history.shift();
      if (forward.length) return choose(forward.pop(),true,false,true);
    }
    choose(items[nextIndex(items.indexOf(active), items.length, direction, state.shuffle)]);
  }

  function add(files) {
    const valid = files.filter(mediaKind);
    const newItems = valid.map(file => ({
      id: crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-'),
      file, order: ++order, kind: mediaKind(file), saved: false
    }));
    if (newItems.length) {
      imported.unshift(...newItems);
      items.push(...newItems);
      choose(newItems[0]);
    }
    if (valid.length !== files.length) ui.notify('已跳过空文件或不支持的格式。');
    else if (valid.length) ui.notify('本次会话可用。点书签保存副本，下次打开时自动加载。');
  }

  async function store(item, remove = false) {
    if (item.busy) return;
    item.busy = true;
    refreshList();
    try {
      if (item.saved || !remove) await library(item.saved ? 'delete' : 'put', item);
      if (signal.aborted) return;
      if (item.saved && lastStable === item.id) lastStable = null;
      if (remove) {
        const index = items.indexOf(item);
        if (index >= 0) items.splice(index, 1);
        if (imported.includes(item)) {
          imported.splice(imported.indexOf(item),1);
          shelf.forget(item.id);
        }
        history.length = 0;
        choose(item === active ? items[index] ?? items[0] : active, false);
        ui.notify('已移除，原文件未改动。');
      } else {
        item.saved = !item.saved;
        persist();
        if (saveCollection()) ui.notify(item.saved ? '已保存到本机，可再次点书签移除副本。' : '已移除本机副本，本次会话仍可播放。');
      }
    } catch (error) {
      if (!signal.aborted) ui.notify(error instanceof RangeError ? error.message : '本机存储不可用或空间不足。');
    } finally {
      item.busy = false;
      if (!signal.aborted) refreshList();
    }
  }

  function set(key, value) {
    if (key==='muted'||key==='volume') {
      if (restoringSound) { ui.warning(''); report('audio-adjusted'); }
      restoringSound=false;
    }
    state[key] = value;
    if(key==='muted'&&!value&&!state.volume)state.volume=35;
    if (!state.enabled) state.peek = state.held = false;
    if (key==='enabled' && !value && webMode)ui.web.stop();
    if (key === 'volume') state.muted = !value;
    if (key === 'shuffle') history.length = forward.length = 0;
    if (key === 'enabled' && value) broken = null;
    if (key === 'enabled' || key === 'resume') {
      generation++;
      if (state.enabled && state.resume && !active && lastStable) pendingRestore = resumeLast();
    }
    render();
    if (['enabled','interval','pauseOnBlur','paused','pauseHidden','reduceMotion'].includes(key)) rotate();
    persist();
  }

  function toggle(key) { set(key, key==='muted'&&restoringSound ? false : !state[key]); }
  function enqueue(item) {
    if (!items.includes(item)) items.push(item);
    if (!active) choose(item); else { refreshList(); rotate(); saveCollection(); }
  }
  function removeQueued(item) {
    const index = items.indexOf(item);
    if (index === -1) return;
    items.splice(index, 1);
    if (item.id === lastStable) lastStable = null;
    history.length = forward.length = 0;
    if (item === active) choose(items[index] ?? items[0], false);
    else { refreshList(); saveCollection(); rotate(); }
  }
  function favorite(item) {
    if (shelf.favorites.has(item.id)) shelf.favorites.delete(item.id);
    else shelf.favorites.add(item.id);
    refreshList();
    if (saveCollection()) ui.notify(!item.stream && !item.saved && shelf.favorites.has(item.id)
      ? '此收藏仅本次有效。点队列中的书签保存文件后可长期保留。' : '');
  }
  function saveGroup(title, replace=false) {
    title = title.trim();
    if (!title || title.length > 40 || !items.length) return false;
    if (!replace && shelf.groups.has(title)) { ui.notify('列表名称已存在，请换一个名称。'); return false; }
    if (items.some(i => !i.saved && !i.stream)) {
      ui.notify('队列含临时文件，请先点书签保存，或从队列移除后再创建列表。');
      return false;
    }
    shelf.groups.set(title, items.map(item => item.id));
    refreshList();
    if (saveCollection()) ui.notify('已保存「' + title + '」，可在播放列表中选择。');
    return true;
  }
  function manageGroup(title, name, mode) {
    const members=shelf.groups.get(title);
    if(!members)return;
    name=name.trim();
    if(mode==='rename'){
      if(!name||name.length>40||shelf.groups.has(name)){ui.notify('名称为空或已使用，请换个名称。');return false;}
      shelf.groups.delete(title);shelf.groups.set(name,members);
      if(shelf.starred.delete(title))shelf.starred.add(name);
    }
    if(mode==='star'){
      if(!shelf.starred.delete(title))shelf.starred.add(title);
    }
    if(mode==='replace')return saveGroup(title,true);
    refreshList();saveCollection();return true;
  }
  function deleteGroup(title) {
    shelf.starred.delete(title);
    if (!shelf.groups.delete(title)) return;
    refreshList();
    if (saveCollection()) ui.notify('已删除播放列表，原文件和当前队列不变。');
  }
  function move(item, delta) {
    const from = items.indexOf(item), to = from + delta;
    if (from < 0 || to < 0 || to >= items.length) return;
    items.splice(to, 0, items.splice(from, 1)[0]);
    refreshList();
    saveCollection();
  }
  function playGroup(rows) {
    if (!rows.length) return;
    items.splice(0, items.length, ...rows);
    history.length = 0;
    choose(items[0]);
    ui.notify('已载入 ' + rows.length + ' 项，可设置轮播间隔。');
  }
  function show() {
    state.peek = false;
    state.held = false;
    ui.show();
    if (ui.nav.open && !loaded && !loading) loadLibrary();
    render();
    rotate();
  }
  function panel() { if (ui.nav.open) ui.nav.close(); else show(); }
  function peek() {
    if (!scene.visible) return;
    if (state.peek) {
      const resume = returnToLibrary;
      returnToLibrary = false;
      if (resume) show(); else toggle('peek');
      return;
    }
    returnToLibrary = ui.nav.open;
    if (returnToLibrary) ui.nav.close();
    toggle('peek');
  }
  function seek(value) {
    const video = scene.video;
    if (video && Number.isFinite(video.duration)) video.currentTime = value / 1000 * video.duration;
  }

  function destroy() {
    if (signal.aborted) return;
    abort.abort();
    clearTimeout(timer);
    scene.reset();
    style.remove();
    ui.destroy();
    delete window[instance];
  }

  ui = createUI({
    add, choose, step, enqueue, playGroup, favorite, saveGroup, deleteGroup, manageGroup, move, keys,
    startRotation:()=>{
      if(!state.interval)set('interval',60);
      state.paused=false;
      ui.nav.close();render();rotate();
    },
    refresh:()=>loadLibrary('scan'),link:bridge?()=>loadLibrary('link'):null,
    unlink:item=>loadLibrary('unlink',item.id),
    skip:amount=>{const v=scene.video;if(v&&Number.isFinite(v.duration))v.currentTime=clamp(v.currentTime+amount,0,v.duration);},
    web:value=>{webMode=value;render();rotate();},repaint:render,
    openBrowser:()=>{if(!ui.nav.open)show();ui.tab('web');}, close:()=>ui.nav.close(),
    apply: item => {
      if (!items.includes(item)) items.push(item);
      choose(item);
    },
    save: item => store(item), remove: removeQueued, forget: item => store(item, true),
    set, toggle, panel, peek, seek, pause: () => toggle('paused'),
    mute: () => toggle('muted'), pin: () => toggle('pinned')
  }, signal, catalog, shelf);
  document.head.append(style);
  if (!style.sheet) {
    destroy();
    return false;
  }
  window[instance] = { destroy, bridge };
  // The Store shell can replace a root without a document navigation. Keep
  // the original decoder and its time position when reattaching our nodes.
  const roots = new MutationObserver(() => {
    if (signal.aborted || !document.body || !document.head) return;
    if (!style.isConnected) document.head.append(style);
    ui.repair();
    scene.repair();
  });
  roots.observe(document.documentElement,{childList:true});
  roots.observe(document.head,{childList:true});
  roots.observe(document.body,{childList:true});
  signal.addEventListener('abort',()=>roots.disconnect(),{once:true});
  ui.panel.addEventListener('close', () => { render(); rotate(); }, { signal });

  function refresh() {
    state.held = false;
    if (document.hidden || !document.hasFocus()) state.peek = false;
    render();
    rotate();
  }
  // Chromium mutes an unattended startup. The first real gesture in Codex brings
  // back the saved sound; the saved preference itself is never overwritten.
  function unlockSound(event) {
    if (!event.isTrusted || !restoringSound || state.muted || !scene.video || webMode) return;
    if (event.target.closest?.('.ca-playbar,.codex-aurora-hud,.ca-audio') || keys.match(event)==='mute') return;
    restoringSound = false;
    report('audio-adjusted');
    ui.warning('');
    render();
  }
  document.addEventListener('pointerdown',unlockSound,{signal,capture:true});
  document.addEventListener('keydown',unlockSound,{signal,capture:true});
  window.addEventListener('blur', refresh, { signal });
  window.addEventListener('focus', refresh, { signal });
  document.addEventListener('visibilitychange', () => {
    bridge?.syncWindow();
    refresh();
  }, { signal });
  window.addEventListener('resize', scene.resize, { signal });
  reduce.addEventListener('change', () => { if (state.reduceMotion && reduce.matches) state.paused = true; refresh(); }, { signal });
  window.addEventListener('keyup', e => {
    if (state.held && (!e.altKey || !e.ctrlKey)) { state.held = false; render(); }
  }, { signal, capture: true });

  function keydown(e) {
    if (e.defaultPrevented || e.isComposing || e.metaKey || e.getModifierState('AltGraph')) return;
    const editing = e.target instanceof Element &&
      (e.target.isContentEditable || e.target.closest('input, textarea, select, [role=textbox]'));
    if (editing && !(state.peek && e.code === 'Escape')) return;
    let fn;
    if(e.code==='Escape'&&ui.web.interactive)fn=()=>ui.web.interact(false);
    else if(e.code==='Escape'&&state.peek)fn=peek;
    else {
      if(e.ctrlKey && e.altKey && !e.shiftKey && active && state.enabled && !ui.nav.open && !state.held){
        state.held=true;render();
      }
      const action=keys.match(e);
      const skip=offset=>()=>{const v=scene.video;if(v&&Number.isFinite(v.duration))v.currentTime=clamp(v.currentTime+offset,0,v.duration);};
      const commands={panel,interact:()=>ui.web.interact(),browser:()=>ui.web.toggle(),enabled:()=>toggle('enabled'),
        peek,pin:()=>toggle('pinned'),pause:()=>toggle('paused'),mute:()=>toggle('muted'),next:()=>step(1),prev:()=>step(-1),
        back:skip(-10),forward:skip(10)};
      if(action && (active||webMode||['panel','browser','enabled'].includes(action)))fn=commands[action];
      if(e.ctrlKey&&e.altKey&&e.shiftKey&&/^Arrow(Left|Right)$/.test(e.code))fn=skip(e.code==='ArrowRight'?30:-30);
    }
    if (!fn && !ui.hud.hidden && scene.video && !e.metaKey && e.target.tagName !== 'BUTTON' &&
        ((!e.ctrlKey && !e.altKey) || (e.ctrlKey && e.altKey))) {
      const video = scene.video;
      const delta = e.shiftKey ? 30 : 5;
      if (e.code === 'Space') fn = () => toggle('paused');
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') fn = () => {
        if (Number.isFinite(video.duration)) video.currentTime = clamp(video.currentTime + (e.code === 'ArrowRight' ? delta : -delta), 0, video.duration);
      };
      if (e.code === 'ArrowUp' || e.code === 'ArrowDown') fn = () =>
        set('volume', clamp(state.volume + (e.code === 'ArrowUp' ? 10 : -10), 0, 100));
    }
    if (!fn) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat || e.code.startsWith('Arrow')) fn();
  }
  window.addEventListener('keydown', keydown, { capture: true, signal });
  refreshList();
  render();
  // Resolve one selection first. Thumbnails and the rest of the library wait for the user's click.
  async function resolveOne(id) {
    const known = catalog.index.get(id) || imported.find(i=>i.id===id);
    if (known) return known;
    if (/^lib-[a-f0-9]{32}$/i.test(id)) {
      const data = bridge ? await bridge.resume(id) : rawCatalog;
      return resources(data,bridge).index.get(id);
    }
    const row = await library('get',id);
    if (row?.file instanceof File && mediaKind(row.file)) return {...row,saved:true,kind:mediaKind(row.file)};
  }

  async function resumeLast() {
    if (!lastStable || !state.resume || !state.enabled) return;
    const ticket = ++generation;
    report('resume-start');
    try {
      const item = await resolveOne(lastStable);
      if (signal.aborted || ticket !== generation || active) return;
      if (!item) {
        report('resume-missing');
        ui.warning('找不到上次壁纸，请检查原文件或保存的副本。');
        return;
      }
      report(item.stream ? 'match-' + item.source : 'match-saved');
      if (!item.stream && !imported.includes(item)) imported.push(item);
      if (!items.includes(item)) items.push(item);
      choose(item,false,true);
    } catch {
      if (signal.aborted || ticket !== generation) return;
      report('resume-error');
      ui.warning('读取上次壁纸失败，请检查启动器日志。');
    }
  }

  // A shortcut or timer needs only one more ID, never the entire catalog.
  async function stepBeforeScan(direction) {
    const ids = shelf.queue;
    const ticket = ++generation;
    const stack = direction < 0 ? history : forward;
    const old = active;
    const remembered = state.shuffle && stack.at(-1);
    const id = remembered?.id || ids[nextIndex(ids.indexOf(old.id),ids.length,direction,state.shuffle)];
    let item;
    try { item = await resolveOne(id); }
    catch { report('resume-error'); }
    if (signal.aborted || ticket !== generation || loaded || ui.nav.open) return;
    if (!item) { ui.warning('队列中的文件不可用，请打开媒体库检查。'); return; }
    if (state.shuffle) {
      if (remembered) stack.pop();
      const record = direction < 0 ? forward : history;
      record.push(old);
      if (record.length > 50) record.shift();
    }
    items.splice(0,items.length,item);
    if (!item.stream) imported.splice(0,imported.length,item);
    choose(item,true,false,true);
  }
  pendingRestore = resumeLast();
  function restoreQueue(rows) {
    if (signal.aborted) return;
    for (const row of rows) {
      if (!(row?.file instanceof File) || typeof row.id !== 'string' || !mediaKind(row.file) || imported.some(x => x.id === row.id)) continue;
      const item = { ...row, saved: true, kind: mediaKind(row.file) };
      imported.push(item);
    }
    const available = new Map(catalog.index);
    for (const item of imported) available.set(item.id, item);
    const previous = shelf.queue ?? [lastStable, ...imported.filter(i => i.saved).map(i => i.id)];
    if (active && items.length===1 && previous.includes(active.id)) items.length=0;
    for (const id of previous) {
      const item = available.get(id);
      if (item && !items.includes(item)) items.push(item);
    }
    if (!active && state.resume && state.enabled && lastStable && available.has(lastStable)) choose(available.get(lastStable), false, true);
    else {
      refreshList();
      rotate();
    }
  }
  async function loadLibrary(method='scan',id) {
    if (loading) return;
    const reloading=loaded;
    loading = true;
    ui.loading(true);
    try {
      await pendingRestore;
      if (signal.aborted || (!reloading && !ui.nav.open)) return;
      const raw = bridge ? await bridge[method](id) : rawCatalog;
      if(raw?.cancelled)return;
      if (signal.aborted) return;
      const fresh=resources(raw,bridge);
      // Preserve object identity, the decoder and queue order across a metadata refresh.
      for(const item of [...items]){
        if(!item.stream)continue;
        const row=fresh.index.get(item.id);
        if(!row){
          if(reloading){removeQueued(item);shelf.forget(item.id);}
          continue;
        }
        Object.assign(item,row);
        fresh.items[fresh.items.indexOf(row)]=item;
        fresh.index.set(item.id,item);
      }
      for(const group of fresh.groups)group.items=group.items.map(row=>fresh.index.get(row.id));
      Object.assign(catalog, fresh);
      ui.counts(raw?.missing||0,raw?.skipped||0);
      ui.groups();
      refreshList();
      if(reloading){saveCollection();ui.notify('媒体库已更新，共 '+catalog.items.length+' 项。');return;}
      let rows = [];
      try { rows = await library('list'); }
      catch { ui.notify('本机副本不可用，仍可浏览原始媒体库。'); }
      if (signal.aborted) return;
      if (!ui.nav.open) {
        // Closing while scanning must not unexpectedly start a movie.
        return;
      }
      loaded = true;
      history.length = forward.length = 0;
      restoreQueue(rows);
      if (collectionDirty) { collectionDirty = false; saveCollection(); }
    } catch {
      if (!signal.aborted) ui.notify('媒体库连接已中断，请检查启动器状态后重新打开。');
    } finally {
      loading = false;
      if (!signal.aborted) ui.loading(false);
    }
  }
  return true;
}

export function uninstall() {
  window[instance]?.destroy();
  return !window[instance];
}
