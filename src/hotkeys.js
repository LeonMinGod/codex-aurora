const presets={
  pause:['暂停或继续','Alt+Digit0'], mute:['切换静音','Alt+Digit1'],
  next:['下一张','Alt+Digit2'], prev:['上一张','Alt+Digit3'], enabled:['背景开关','Alt+Digit9'],
  pin:['固定播放器','Ctrl+Alt+KeyP'], peek:['透视预览','Alt+KeyV'], panel:['媒体库','Alt+KeyA'],
  browser:['网络媒体与壁纸切换','Alt+KeyB'], interact:['网页或直链全屏交互','Alt+KeyW'],
  back:['快退 10 秒','Ctrl+Alt+ArrowLeft'], forward:['快进 10 秒','Ctrl+Alt+ArrowRight']
};
const defaults=Object.fromEntries(Object.entries(presets).map(([k,v])=>[k,v[1]]));
const key='codex-aurora.hotkeys.v1';
export function chord(e) {
  if (e.metaKey || !(e.altKey || e.ctrlKey || e.shiftKey) || /^(Alt|Control|Shift|Meta)/.test(e.code)) return '';
  return [e.ctrlKey && 'Ctrl',e.altKey && 'Alt',e.shiftKey && 'Shift',e.code].filter(Boolean).join('+');
}
export function shortcuts(){
  let keys={...defaults};
  try {
    const saved=JSON.parse(localStorage.getItem(key));
    for (const action in defaults) if (typeof saved?.[action]==='string') keys[action]=saved[action];
  }catch {}
  const label=action=>keys[action].replace(/Key|Digit/g,'').replace('ArrowLeft','←').replace('ArrowRight','→');
  const match=e=>{const c=chord(e);return c && Object.keys(keys).find(action=>keys[action]===c);};
  function editor(el){
    const box=el('div','ca-keys');
    const note=el('p','ca-hint','点按键框后输入组合键，按退格键解绑。');
    const list=el('div','ca-key-grid');
    const reset=el('button','codex-aurora-btn ca-reset','恢复默认快捷键');
    box.append(note,list,reset);
    const save=()=>{
      try{localStorage.setItem(key,JSON.stringify(keys));note.textContent='快捷键已保存。';}
      catch{note.textContent='本机无法保存，仅本次有效。';}
      for(const input of list.querySelectorAll('input')) input.value=label(input.dataset.action);
      box.dispatchEvent(new Event('change'));
    };
    for(const [action,[name]] of Object.entries(presets)){
      const row=el('label','',name);
      const input=el('input');
      input.readOnly=true; input.placeholder='未绑定'; input.dataset.action=action;
      input.setAttribute('aria-label',name+'快捷键');
      input.value=label(action);
      input.onkeydown=e=>{
        if(e.code==='Tab'||e.code==='Escape')return;
        e.preventDefault(); e.stopPropagation();
        if (e.repeat || /^(Alt|Control|Shift|Meta)/.test(e.code))return;
        const next=chord(e);
        const other=match(e);
        const conflict=other && other!==action;
        if (e.code==='Backspace'||e.code==='Delete') keys[action]='';
        else if (!next || conflict || e.getModifierState('AltGraph')) {
          input.setAttribute('aria-invalid','true');
          note.textContent=conflict?'与「'+presets[other][0]+'」冲突，未保存。':'请带上 Ctrl、Alt 或 Shift。';
          return;
        } else keys[action]=next;
        input.removeAttribute('aria-invalid');
        save();
      };
      row.append(input);
      list.append(row);
    }
    reset.onclick=()=>{keys={...defaults};for(const input of list.querySelectorAll('input'))input.removeAttribute('aria-invalid');save();};
    return box;
  }
  return {label,match,editor};
}
