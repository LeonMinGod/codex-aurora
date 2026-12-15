import { defaults, preferences, itemKeys } from './model.js';

const KEY = 'codex-aurora.preferences.v1';
export const MAX_FILE = 256 * 1024 ** 2;
export const MAX_LIBRARY = 1024 * 1024 ** 2;

export function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    // Legacy layout and mute were global. Only explicit per-item choices should travel with a wallpaper.
    const settings=preferences(raw);
    settings.layout=defaults.layout;
    settings.muted=defaults.muted;
    const profiles=new Map();
    for(const [id,profile] of Object.entries(raw?.profiles || {})){
      if(!profile || typeof profile!=='object')continue;
      const valid=preferences(profile);
      const overrides=Object.fromEntries(itemKeys.filter(key=>valid[key]===profile[key]).map(key=>[key,valid[key]]));
      if(overrides.layout===settings.layout)delete overrides.layout;
      if(overrides.muted===settings.muted)delete overrides.muted;
      if(Object.keys(overrides).length)profiles.set(id,overrides);
    }
    return { settings, profiles, selected: typeof raw?.selected === 'string' ? raw.selected : null,
      status: raw ? 'config-read' : 'config-new' };
  } catch {
    return { settings: preferences(), status: 'config-error' };
  }
}

export function saveSettings(settings, selected, profiles=new Map()) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...preferences(settings), selected, profiles:Object.fromEntries(profiles) }));
  } catch {
    return false;
  }
  return true;
}

// Only explicit saves enter IndexedDB. Opening per transaction avoids keeping a
// connection alive after the host unloads the package. Commit before reporting success.
export async function library(action, item) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('codex-aurora.library', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files', { keyPath: 'id' });
    request.onblocked = () => reject(new Error('媒体库正忙，请稍后重试。'));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('files', ['list','get'].includes(action) ? 'readonly' : 'readwrite');
      const files = tx.objectStore('files');
      let result, failure;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure || tx.error);
      if (action === 'delete') return void files.delete(item.id);
      if (action === 'get') {
        const req=files.get(item);
        req.onsuccess=()=>{ result=req.result; };
        return;
      }
      const read = files.getAll();
      read.onsuccess = () => {
        const rows = read.result;
        if (action === 'list') {
          result = rows.sort((a, b) => a.order - b.order);
          return;
        }
        const used = rows.reduce((sum, row) => sum + (row.id === item.id ? 0 : row.file.size), 0);
        if (item.file.size > MAX_FILE || used + item.file.size > MAX_LIBRARY) {
          failure = new RangeError('保存上限为单项 256 MiB、合计 1 GiB。仍可在本次会话播放。');
          tx.abort();
          return;
        }
        files.put({ id: item.id, order: item.order, file: item.file });
      };
    });
  } finally {
    db.close();
  }
}
