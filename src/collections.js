// Only stable IDs belong here. Blob URLs are valid only for the current view.
const KEY = 'codex-aurora.collections.v1';
const stable = item => item.saved || item.stream;
const SORTS = new Set(['default','newest','oldest','name-asc','name-desc','size-desc','size-asc','video-first','image-first','random']);
const ids = values => Array.isArray(values)
  ? [...new Set(values.filter(id => typeof id === 'string' && /^[a-z0-9-]{1,80}$/i.test(id)))]
  : [];

export function collections() {
  let raw;
  try { raw = JSON.parse(localStorage.getItem(KEY)); } catch {}
  const groups = new Map();
  for (const g of Array.isArray(raw?.groups) ? raw.groups : []) {
    const title = typeof g?.title === 'string' && g.title.trim().slice(0, 40);
    const members = ids(g?.members);
    if (title && members.length) groups.set(title, members);
  }
  const starred=new Set((Array.isArray(raw?.starred)?raw.starred:[]).filter(key=>groups.has(key)));
  const favorites = new Set(ids(raw?.favorites));
  let recent = ids(raw?.recent).slice(0, 50);
  let order = ids(raw?.order);
  let sort = SORTS.has(raw?.sort) ? raw.sort : 'default';
  const queue = Array.isArray(raw?.queue) ? ids(raw.queue) : null;
  const missing = new Map();
  return {
    favorites, groups, queue, starred, missing,
    get sort() { return sort; },
    setSort(value) { if (SORTS.has(value)) sort = value; },
    get order() { return order; },
    prepend(newIds) {
      const fresh = ids(newIds);
      const seen = new Set(fresh);
      order = fresh.concat(order.filter(id => !seen.has(id)));
    },
    reorder(rows) {
      const sorted = rows.map(r=>r.id);
      const visible = new Set(sorted);
      order = sorted.concat(order.filter(id=>!visible.has(id)));
    },
    clearRecent() { recent = []; },
    get recent() { return recent; },
    remember(item) {
      if (item) recent = [item.id, ...recent.filter(id => id !== item.id)].slice(0, 50);
    },
    forget(id) {
      missing.delete(id);
      favorites.delete(id);
      order = order.filter(key => key !== id);
      recent = recent.filter(key => key !== id);
      for (const [title, members] of groups) {
        const rest = members.filter(key => key !== id);
        if (rest.length) groups.set(title, rest);
        else groups.delete(title);
      }
    },
    save(items, imported) {
      const temporary = new Set(imported.filter(i => !stable(i)).map(i => i.id));
      const keep = id => !temporary.has(id);
      const queueIds = items.filter(stable).map(i=>i.id);
      for (const [id,index] of missing) {
        if (!queueIds.includes(id)) queueIds.splice(index,0,id);
      }
      const data = {
        favorites: [...favorites].filter(keep), recent: recent.filter(keep),
        order: order.filter(keep),
        sort,
        queue: queueIds,
        groups: [...groups].map(([title, members]) => ({title, members: members.filter(keep)}))
          .filter(g => g.members.length),
        starred:[...starred].filter(name=>groups.has(name))
      };
      try {
        localStorage.setItem(KEY, JSON.stringify(data));
        return true;
      } catch { return false; }
    }
  };
}
