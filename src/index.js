import { createScene } from './scene.js';
import { createUI } from './ui.js';
import { clamp, defaults, itemKeys, isAuxiliary, isStill, mediaKind, nextIndex, BROWSE_IMAGE_SECONDS } from './model.js';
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
  const { settings, selected, status, profiles=new Map() } = loadSettings();
  // A temporary import keeps its overrides in memory until explicitly saved.
  let webProfile={};
  function profile(){
    if(webMode)return webProfile;
    if(!active)return {};
    return active.stream || active.saved ? profiles.get(active.id) || {} : active.tuning || {};
  }
  function tune(values){
    if(webMode)webProfile=values;
    else if(active){
      if(active.stream || active.saved){
        if(Object.keys(values).length)profiles.set(active.id,values);
        else profiles.delete(active.id);
      }else active.tuning=values;
    }
  }
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const keys=shortcuts();
  const state = { ...settings, paused: settings.reduceMotion && reduce.matches, pinned: false, held: false, peek: false };
  let minimized = false, heldTimer, chordHeld=false, hudPressed=false;
  const currentVideo = () => webMode ? ui.web.video : scene.video;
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
  let loading = false, loaded = false, webMode=false;
  // Browser playback failures belong to the current source, never the user's preferences.
  let restoringSound=false, playBlocked=false;
  function clearPlaybackBlock(){
    if(restoringSound || playBlocked)ui.warning('');
    restoringSound=playBlocked=false;
  }
  function resetPlayback(){
    clearPlaybackBlock();
    state.paused=state.reduceMotion && reduce.matches;
  }
  const forward=[];
  const shelf = collections();
  let lastStable = selected, generation = 0, pendingRestore, collectionDirty = false;
  const items = [], history = [], imported = [];
  const refreshList = () => ui.list(items,active,imported);
  let active, timer, ui, broken, returnToLibrary = false, peekFocus = null, order = Date.now();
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
    blocked,
    ended() {
      if (!state.browse || !state.enabled || webMode || !active || active.kind !== 'video') return;
      if (!canStep()) return;
      if ((state.pauseHidden && isHidden()) || (state.pauseOnBlur && !document.hasFocus()) || (state.reduceMotion && reduce.matches)) return;
      step(1);
    }
  });

  function blocked(reason, muted) {
    if (reason==='NotAllowedError' && !muted) {
      report('autoplay-muted');
      restoringSound=true;
      render();
      ui.warning('系统限制有声自动播放，已先静音。在 Codex 里点一下或按任意键即可恢复声音。');
      return;
    }
    report('play-blocked');
    playBlocked = true;
    state.pinned = true;
    ui.warning('播放未能启动，请点播放器中的播放键。');
    render();
  }

  // Log why we hold playback, so a bare "paused" in the log is known to come from Chromium.
  let holdReason = null;
  const canRotate=()=> (loaded ? items.length : shelf.queue?.length)>1;
  const canStep=()=> canRotate() || (loaded && !items.length && imported.length+catalog.items.length>1);
  function render() {
    if (signal.aborted) return;
    const reason = state.paused ? 'user' : state.pauseHidden && isHidden() ? 'minimized' :
      state.pauseOnBlur && !document.hasFocus() ? 'blur' : null;
    if (reason !== holdReason) report('hold-' + (reason || 'none'));
    holdReason = reason;
    const paused = reason !== null || playBlocked;
    const tuning=profile();
    const view={...state,...tuning,paused,muted:(tuning.muted??state.muted)||restoringSound,webMode,
      customized:Object.keys(tuning).length>0,canRotate:canRotate(),
      canStep:canStep()};
    if(ui.web.remote){
      const video=ui.web.video;
      Object.assign(view,{paused:video?.paused??true,muted:ui.web.muted,
        volume:video?.volume??0,speed:video?.speed??1});
    }
    scene.update(state.enabled && !webMode && !broken ? active : null, { ...view,dock:ui.nav.open && ui.preview.parentElement && !ui.preview.closest('[hidden].ca-body') ? ui.preview : null });
    ui.update(view,active,currentVideo());
    ui.progress(currentVideo());
  }

  let deadline=0, remaining=0;
  function rotate(reset=false) {
    clearTimeout(timer);
    if (deadline) remaining=Math.max(0,deadline-Date.now());
    deadline=0;
    const browseImage=state.browse && active?.kind==='image';
    const browseVideo=state.browse && active?.kind==='video';
    const interval=browseVideo ? 0 : browseImage ? BROWSE_IMAGE_SECONDS*1000 : state.interval*1000;
    if (reset || !remaining) remaining=interval;
    const possible=interval && active && (browseImage ? canStep() : canRotate());
    const running=possible && state.enabled && !webMode &&
      (!state.pauseHidden || !isHidden()) && !(state.reduceMotion && reduce.matches) &&
      (!state.pauseOnBlur || document.hasFocus());
    if (running) {
      deadline=Date.now()+remaining;
      timer=setTimeout(()=>step(1),remaining);
    }
    ui.countdown(possible ? interval : 0, remaining, deadline);
  }

  function persist() {
    if (active?.saved || active?.stream) lastStable = active.id;
    if (!saveSettings(state, lastStable, profiles)) {
      report('config-write-error');
      ui.warning('此窗口不允许保存偏好，当前设置仅本次有效。');
    }
  }

  function saveCollection() {
    if (!loaded) { collectionDirty = true; return true; }
    const ok = shelf.save(items, imported);
    if (!ok) { report('storage-error'); ui.notify('本机存储不可用，媒体库更改仅在本次会话有效。'); }
    return ok;
  }

  function choose(item, enable = true, restoring = false, walk = false) {
    generation++;
    if (!item && !restoring) lastStable = null;
    if (item && (webMode || ui.web.loading)) ui.web.stop();
    if (!walk) forward.length=0;
    if(active!==item)resetPlayback();
    active = item;
    broken = null;
    state.peek = false;
    if (enable && active) state.enabled = true;
    ui.warning('');
    ui.notify('');
    if (enable) shelf.remember(item);
    refreshList();
    render();
    rotate(true);
    if (!restoring) { persist(); saveCollection(); }
  }

  function step(direction) {
    if (!loaded && active && shelf.queue?.length > 1) {
      void stepBeforeScan(direction);
      return;
    }
    const pool=loaded && !items.length ? imported.concat(catalog.items) : items;
    if (pool.length < 2) return;
    const stack=direction<0 ? history : forward;
    const record=direction<0 ? forward : history;
    const remembered=state.shuffle && pool.find(i=>i.id===stack.at(-1));
    if (state.shuffle) {
      if (remembered) stack.pop();
      if (active) record.push(active.id);
      if (record.length>50) record.shift();
    }
    choose(remembered || pool[nextIndex(pool.indexOf(active),pool.length,direction,state.shuffle)],true,false,true);
  }

  let persistQueue = Promise.resolve();
  function persistItems(targets) {
    const run = persistQueue.then(async () => {
      let savedCount = 0, oversized = 0, failed = 0;
      for (const item of targets) {
        if (signal.aborted || item.stream || item.saved || item.busy || (!imported.includes(item) && !items.includes(item))) continue;
        item.busy = true;
        refreshList();
        try {
          await library('put', item);
          report('storage-ready');
          if (signal.aborted) return { savedCount, oversized, failed };
          if (item.tuning && Object.keys(item.tuning).length) {
            profiles.set(item.id, item.tuning);
            delete item.tuning;
          }
          item.saved = true;
          savedCount++;
        } catch (error) {
          if (error instanceof RangeError) oversized++;
          else { failed++; if (!signal.aborted) report('storage-error'); }
        } finally {
          item.busy = false;
        }
      }
      if (!signal.aborted) {
        if (savedCount) {
          if (active && targets.includes(active)) render();
          persist();
          saveCollection();
        }
        refreshList();
      }
      return { savedCount, oversized, failed };
    });
    persistQueue = run.catch(() => {});
    return run;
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
      void persistItems(newItems).then(({ savedCount, oversized, failed }) => {
        if (signal.aborted || (broken && newItems.includes(broken))) return;
        if (valid.length !== files.length) ui.notify('已跳过空文件或不支持的格式。');
        else if (oversized > 0) ui.notify('部分大文件超过本机副本上限（256 MiB/1 GiB），建议点「导入本地文件」直接关联原文件长期保留。');
        else if (failed > 0) ui.notify('本机存储不可用或空间不足，本次会话仍可播放。');
        else if (savedCount > 0) ui.notify('已导入 ' + savedCount + ' 项并更新媒体库。');
      });
    } else if (valid.length !== files.length) {
      ui.notify('已跳过空文件或不支持的格式。');
    }
  }

  async function store(item, remove = false) {
    if (item.busy) return;
    item.busy = true;
    refreshList();
    try {
      if (item.saved || !remove) {
        await library(item.saved ? 'delete' : 'put', item);
        report('storage-ready');
      }
      if (signal.aborted) return;
      if (item.saved && lastStable === item.id) lastStable = null;
      if (remove) {
        const index = items.indexOf(item);
        if (index >= 0) items.splice(index, 1);
        if (imported.includes(item)) {
          imported.splice(imported.indexOf(item),1);
          shelf.forget(item.id);
          profiles.delete(item.id);
        }
        history.length = 0;
        choose(item === active ? items[index] ?? items[0] : active, false);
        ui.notify('已移除，原文件未改动。');
      } else {
        if(item.saved){
          item.tuning=profiles.get(item.id);
          profiles.delete(item.id);
        }else if(item.tuning && Object.keys(item.tuning).length)profiles.set(item.id,item.tuning);
        item.saved = !item.saved;
        if(item===active)render();
        persist();
        if (saveCollection()) ui.notify(item.saved ? '已保存到本机，可再次点书签移除副本。' : '已移除本机副本，本次会话仍可播放。');
      }
    } catch (error) {
      if (!signal.aborted) {
        report('storage-error');
        ui.notify(error instanceof RangeError ? error.message : '本机存储不可用或空间不足。');
      }
    } finally {
      item.busy = false;
      if (!signal.aborted) refreshList();
    }
  }

  function set(key, value) {
    if(webMode && ui.web.remote && ['paused','muted','volume','speed'].includes(key)){
      if(key==='paused')ui.web.control('toggle');
      else if(key==='muted')ui.web.control('mute');
      else ui.web.control(key,value);
      return;
    }
    if(key==='paused' && playBlocked)clearPlaybackBlock();
    if (key==='muted'||key==='volume') {
      if (restoringSound) { ui.warning(''); report('audio-adjusted'); }
      restoringSound=false;
    }
    if(itemKeys.includes(key)){
      const values={...profile(),[key]:value};
      if(key==='volume')values.muted=!value;
      if(key==='muted'&&!value&&!(values.volume??state.volume))values.volume=state.volume || defaults.volume;
      for(const k of Object.keys(values))if(values[k]===state[k])delete values[k];
      tune(values);
    }else state[key] = value;
    if (key==='interval' && state.browse) state.browse=false;
    if (key==='interval' && value>0) state.groupInterval=value;
    if (!state.enabled) state.peek = state.held = false;
    if (key==='enabled' && !value && (webMode || ui.web.loading))ui.web.stop();
    if (key === 'shuffle') history.length = forward.length = 0;
    if (key === 'enabled' && value) broken = null;
    if (key === 'enabled' || key === 'resume') {
      generation++;
      if (state.enabled && state.resume && !active && lastStable) pendingRestore = resumeLast();
    }
    render();
    if (['enabled','interval','browse','pauseOnBlur','pauseHidden','reduceMotion'].includes(key)) rotate(key==='interval' || key==='browse');
    if(key!=='pinned' && key!=='peek')persist();
  }

  function toggle(key) {
    if(key==='paused' && !webMode && isStill(active))return;
    const temporary=(key==='muted' && restoringSound) || (key==='paused' && playBlocked);
    set(key, !temporary && !(profile()[key]??state[key]));
  }
  function enqueue(item) {
    if (!items.includes(item)) items.unshift(item);
    if (!active) choose(item); else { refreshList(); render(); rotate(); saveCollection(); }
  }
  function removeQueued(item) {
    const index = items.indexOf(item);
    if (index === -1) return;
    items.splice(index, 1);
    if (item.id === lastStable) lastStable = null;
    history.length = forward.length = 0;
    if (item === active) choose(items[index] ?? items[0], false);
    else { refreshList(); render(); saveCollection(); rotate(); }
  }
  function favorite(item) {
    if (shelf.favorites.has(item.id)) shelf.favorites.delete(item.id);
    else shelf.favorites.add(item.id);
    refreshList();
    if (saveCollection()) ui.notify(!item.stream && !item.saved && shelf.favorites.has(item.id)
      ? '此收藏仅本次有效。点队列中的书签保存文件后可长期保留。' : '');
  }
  async function saveGroup(title, replace=false) {
    title = title.trim();
    if (!title) return { ok: false, message: '请输入播放列表名称。' };
    if (title.length > 40) return { ok: false, message: '列表名称最多 40 个字。' };
    if (!items.length) return { ok: false, message: '当前播放列表为空。' };
    if (!replace && shelf.groups.has(title)) {
      const message = '列表名称已存在，请换一个名称。';
      ui.notify(message);
      return { ok: false, message };
    }
    const unsaved = items.filter(i => !i.saved && !i.stream);
    if (unsaved.length) await persistItems(unsaved);
    if (signal.aborted) return { ok: false };
    if (items.some(i => !i.saved && !i.stream)) {
      const message = '部分大文件无法保存副本，请改用「导入本地文件」重新导入，或移出队列后再保存列表。';
      ui.notify(message);
      return { ok: false, message };
    }
    shelf.groups.set(title, items.map(item => item.id));
    refreshList();
    const saved = saveCollection();
    const message = saved
      ? '已保存播放列表「' + title + '」，可在上方筛选栏切换。'
      : '本机存储不可用，播放列表仅在本次会话有效。';
    ui.notify(message);
    return { ok: true, message };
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
    shelf.missing.clear();
    items.splice(0, items.length, ...rows);
    history.length = 0;
    state.interval=items.length>1 ? state.groupInterval : 0;
    if(active===items[0])resetPlayback();
    choose(items[0]);
  }
  function show() {
    state.peek = false;
    peekFocus = null;
    state.held = false;
    ui.show();
    if (ui.nav.open && !loaded && !loading) loadLibrary();
    render();
  }
  function panel() { if (ui.nav.open) ui.nav.close(); else show(); }
  function peek() {
    if (!scene.visible && !ui.web.active) return;
    if (state.peek) {
      const resume = returnToLibrary;
      const prevFocus = peekFocus;
      returnToLibrary = false;
      peekFocus = null;
      if (resume) show();
      else {
        toggle('peek');
        if (prevFocus?.isConnected) prevFocus.focus({ preventScroll: true });
      }
      return;
    }
    returnToLibrary = ui.nav.open;
    if (returnToLibrary) ui.nav.close();
    const focused = document.activeElement;
    peekFocus = !returnToLibrary && focused instanceof HTMLElement && focused !== document.body &&
      (focused.isContentEditable || focused.closest('input, textarea, select, [role=textbox]')) ? focused : null;
    if (peekFocus) peekFocus.blur();
    toggle('peek');
  }
  function seek(value) {
    const video = currentVideo();
    if(!video || !Number.isFinite(video.duration))return;
    const target=value / 1000 * video.duration;
    if(ui.web.remote)ui.web.control('seek',target);
    else video.currentTime=target;
  }
  function jump(amount){
    const video=currentVideo();
    if(!video||!Number.isFinite(video.duration))return;
    if(ui.web.remote)ui.web.control('jump',amount);
    else video.currentTime=clamp(video.currentTime+amount,0,video.duration);
  }

  function destroy() {
    if (signal.aborted) return;
    peekFocus = null;
    clearTimeout(heldTimer);
    heldTimer = null;
    abort.abort();
    clearTimeout(timer);
    scene.reset();
    style.remove();
    ui.destroy();
    delete window[instance];
  }

  ui = createUI({
    add, choose, step, enqueue, playGroup, favorite, saveGroup, deleteGroup, manageGroup, move, keys,
    clearRecent:()=>{ shelf.clearRecent(); refreshList(); saveCollection(); },
    reorder:rows=>{ shelf.reorder(rows); refreshList(); saveCollection(); },
    setSort:value=>{ shelf.setSort(value); saveCollection(); },
    clearQueue:()=>{
      shelf.missing.clear();
      items.length=history.length=forward.length=0;
      state.interval=0;
      refreshList();
      render();
      rotate(true);
      persist();
      saveCollection();
    },
    openHud:()=>{ state.pinned=true; ui.nav.close(); },
    closeHud,
    refresh:()=>loadLibrary('scan'),link:bridge?()=>loadLibrary('link'):null,
    unlink:item=>loadLibrary('unlink',item.id),
    // The launcher resolves the ID to its own path; the page never sees it.
    reveal:bridge?item=>bridge.reveal(item.id).then(r=>{
      if(!r?.revealed)ui.notify('找不到原文件，可能已被移动或删除。');
    },()=>ui.notify('无法打开所在文件夹，请检查启动器连接。')):null,
    storage:bridge?(op='get')=>bridge.storage(op).then(res=>{
      if(res?.changed)loadLibrary('scan');
      return res;
    }):null,
    skip:jump,
    guest:bridge?.guest,
    web:value=>{
      resetPlayback();
      webMode=value;
      if (value) state.enabled=true;
      state.peek=false;
      render();rotate();
    },webBlocked:blocked,repaint:render,
    webProgress:video=>ui.progress(video),
    openBrowser:()=>{if(!ui.nav.open)show();ui.tab('web');},
    close:()=>ui.nav.close(false),
    apply: item => {
      state.interval=0;
      if (!items.includes(item)) items.push(item);
      choose(item);
    },
    save: item => store(item), remove: removeQueued, forget: item => store(item, true),
    resetItem:()=>{
      if(!active||webMode)return;
      tune({});render();persist();
    },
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
  ui.panel.addEventListener('close', render, { signal });

  function refresh() {
    clearTimeout(heldTimer);
    heldTimer = null;
    chordHeld=hudPressed=false;
    state.held = false;
    if (document.hidden || !document.hasFocus()) {
      state.peek = false;
      peekFocus = null;
    }
    render();
    rotate();
  }
  // Chromium mutes an unattended startup. The first real gesture in Codex brings
  // back the saved sound; the saved preference itself is never overwritten.
  function unlockSound(event) {
    if (!event.isTrusted || !restoringSound || (profile().muted??state.muted) || !currentVideo()) return;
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
  function closeHud(){
    clearTimeout(heldTimer);
    state.pinned=state.held=chordHeld=hudPressed=false;
    render();
  }
  function scheduleHide(){
    clearTimeout(heldTimer);
    if(!state.held || chordHeld || hudPressed || ui.hud.matches(':hover') || ui.hud.querySelector('select:open'))return;
    heldTimer=setTimeout(()=>{state.held=false;heldTimer=null;render();},4000);
  }
  window.addEventListener('keyup',e=>{
    if(chordHeld && (!e.altKey || !e.ctrlKey)){chordHeld=false;scheduleHide();}
  },{signal,capture:true});
  ui.hud.addEventListener('pointerenter',()=>clearTimeout(heldTimer),{signal});
  ui.hud.addEventListener('pointerleave',scheduleHide,{signal});
  ui.hud.addEventListener('pointerdown',e=>{
    hudPressed=e.target.tagName!=='SELECT';
    clearTimeout(heldTimer);
  },{signal});
  const endPress=()=>{if(hudPressed){hudPressed=false;scheduleHide();}};
  window.addEventListener('pointerup',endPress,{signal});
  window.addEventListener('pointercancel',endPress,{signal});
  ui.hud.addEventListener('change',e=>{
    if(e.target.tagName==='SELECT'){e.target.blur();endPress();scheduleHide();}
  },{signal});

  function holdHud() {
    chordHeld=true;
    clearTimeout(heldTimer);
    heldTimer = null;
    if (!state.held) { state.held = true; render(); }
  }

  function keydown(e) {
    if (e.metaKey || e.getModifierState('AltGraph')) return;
    const recording = e.target instanceof Element && Boolean(e.target.closest('.ca-keys'));
    const matched = recording ? '' : keys.match(e);
    const isPeek = matched === 'peek' && (e.altKey || e.ctrlKey);
    if (!isPeek && (e.defaultPrevented || e.isComposing)) return;
    const editing = e.target instanceof Element &&
      (e.target.isContentEditable || e.target.closest('input, textarea, select, [role=textbox]'));
    // Holding modifiers can show controls over a focused composer without consuming any typing.
    if(e.ctrlKey && e.altKey && !e.shiftKey && !ui.nav.open && !ui.web.interactive && state.enabled &&
       (webMode ? ui.web.video || ui.web.remote : active) && (e.key==='Alt'||e.key==='Control'))holdHud();
    if (editing && !isPeek && !(state.peek && e.code === 'Escape')) return;
    let fn;
    if(e.code==='Escape'&&ui.web.interactive)fn=()=>ui.web.interact(false);
    else if(e.code==='Escape'&&state.peek)fn=peek;
    else if(e.code==='Escape'&&!ui.hud.hidden)fn=closeHud;
    else {
      const action = matched;
      const skip=offset=>()=>jump(offset);
      const commands={panel,interact:()=>ui.web.interact(),browser:()=>ui.web.toggle(),enabled:()=>toggle('enabled'),
        peek,pin:()=>toggle('pinned'),pause:()=>toggle('paused'),mute:()=>toggle('muted'),next:()=>step(1),prev:()=>step(-1),
        back:skip(-10),forward:skip(10)};
      if(action && !(webMode && ['prev','next'].includes(action)) && (active||webMode||['panel','browser','enabled'].includes(action)))fn=commands[action];
      if(!action && e.ctrlKey && e.altKey && e.shiftKey && /^Arrow(Left|Right)$/.test(e.code)) {
        const action=keys.match({ctrlKey:true,altKey:true,code:e.code});
        if(action==='back' || action==='forward') fn=skip(action==='forward'?30:-30);
      }
    }
    if (!fn && (!ui.hud.hidden || state.peek) && !e.metaKey && e.target.tagName !== 'BUTTON' &&
        !e.ctrlKey && !e.altKey) {
      const video = currentVideo();
      const delta = e.shiftKey ? 30 : 5;
      if (e.code === 'Space' && (!ui.web.remote || video)) fn = () => toggle('paused');
      if (video && (e.code === 'ArrowLeft' || e.code === 'ArrowRight'))
        fn = () => jump(e.code === 'ArrowRight' ? delta : -delta);
      if (video && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) fn = () =>
        set('volume', clamp((ui.web.remote ? video.volume : profile().volume??state.volume) + (e.code === 'ArrowUp' ? 10 : -10), 0, 100));
    }
    if (!fn) return;
    e.preventDefault();
    e.stopPropagation();
    if (isPeek) e.stopImmediatePropagation();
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
    const id = remembered || ids[nextIndex(ids.indexOf(old.id),ids.length,direction,state.shuffle)];
    let item;
    try { item = await resolveOne(id); }
    catch { report('resume-error'); }
    if (signal.aborted || ticket !== generation || loaded) return;
    if (!item) { ui.warning('队列中的文件不可用，请打开媒体库检查。'); return; }
    if (state.shuffle) {
      if (remembered) stack.pop();
      const record = direction < 0 ? forward : history;
      record.push(old.id);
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
    if (active && items.length===1 && (active.saved || active.stream) && (previous.includes(active.id) || shelf.queue?.length===0)) items.length=0;
    for (const [index,id] of previous.entries()) {
      const item = available.get(id);
      if (item && !items.includes(item)) items.push(item);
      if (id && !item) shelf.missing.set(id,index);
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
    const silent = reloading && method === 'link';
    loading = true;
    if (silent) ui.notify('请在弹出的文件窗口中选择媒体文件…');
    else ui.loading(true);
    try {
      if (signal.aborted || (!reloading && !ui.nav.open)) return;
      const raw = bridge ? await bridge[method](id) : rawCatalog;
      if(raw?.cancelled) {
        if (silent) ui.notify('');
        return;
      }
      if(!raw && bridge) throw new Error('catalog unavailable');
      if (signal.aborted) return;
      const fresh=resources(raw,bridge);
      // Preserve object identity, the decoder and queue order across a metadata refresh.
      const known = new Map(catalog.index);
      for (const item of items) known.set(item.id,item);
      if (active) known.set(active.id,active);
      fresh.items = fresh.items.map(row=>{
        const item=known.get(row.id);
        if (!item) return row;
        Object.assign(item,row);
        fresh.index.set(item.id,item);
        return item;
      });
      if (reloading) {
        for (const [key,index] of shelf.missing) {
          const returned=fresh.index.get(key);
          if (!returned) continue;
          items.splice(index,0,returned);
          shelf.missing.delete(key);
        }
        for (const [position,item] of [...items].entries()) {
          if (!item.stream || fresh.index.has(item.id)) continue;
          if (method!=='unlink' || item.id!==id) shelf.missing.set(item.id,position);
          removeQueued(item);
        }
        if (method==='unlink' && active?.id===id && !fresh.index.has(id)) choose(items[0],false);
      }
      const previousIds = new Set(catalog.index.keys());
      for(const group of fresh.groups)group.items=group.items.map(row=>fresh.index.get(row.id));
      Object.assign(catalog, fresh);
      const added = method === 'link' ? fresh.items.filter(item => !previousIds.has(item.id)) : [];
      if (added.length) {
        shelf.prepend(added.map(i => i.id));
        for (const item of added) if (!items.includes(item)) items.push(item);
      }
      if(method==='unlink' && !catalog.index.has(id)) { shelf.forget(id);profiles.delete(id);persist(); }
      ui.counts(raw?.missing||0,raw?.skipped||0,raw?.missingLinks||[]);
      report('library-ready');
      ui.groups();
      refreshList();
      if(reloading){
        rotate();
        if (saveCollection()) {
          ui.notify(added.length
            ? '已导入 ' + added.length + ' 项并更新媒体库（共 ' + catalog.items.length + ' 项）。'
            : method === 'link'
              ? '所选文件已在媒体库中（共 ' + catalog.items.length + ' 项）。'
              : '媒体库已更新，共 ' + catalog.items.length + ' 项。');
        }
        return;
      }
      let rows = [];
      try { rows = await library('list'); }
      catch { report('storage-error'); ui.notify('本机副本不可用，仍可浏览原始媒体库。'); }
      if (signal.aborted) return;
      if (!ui.nav.open) {
        // Closing while scanning must not unexpectedly start a movie.
        return;
      }
      loaded = true;
      restoreQueue(rows);
      if (collectionDirty) { collectionDirty = false; saveCollection(); }
    } catch {
      if (!signal.aborted) {
        report('library-error');
        ui.notify('媒体库操作失败，请检查启动器连接或关联索引。');
      }
    } finally {
      loading = false;
      if (!signal.aborted && !silent) ui.loading(false);
    }
  }
  return true;
}

export function uninstall() {
  window[instance]?.destroy();
  return !window[instance];
}
