// Keep Codex's own workspace tree mounted so drafts, focus and scroll positions survive a visit.
const navSelector = '[data-testid="sidebar-navigation-items"],.sidebar-navigation';
const sideSelector = '[data-slate-sidebar-content],.app-shell-left-panel,[data-testid="sidebar"]';
const titleSelector = '[data-app-shell-titlebar]';
const composerSelector = '[data-composer-surface-variant="default"]';
const activeHost = 'data-codex-aurora-view';
const mainSelectors = [
  '[data-app-shell-focus-area="main"]', '[data-app-shell-main-surface="default"]',
  '[data-app-shell-page-surface="true"] main', 'main', '[role="main"]',
  '[data-app-shell-pane-content-viewport]', '[data-app-shell-page-surface="true"]'
];

function findMain(entry) {
  for (const selector of mainSelectors) {
    for (const node of document.querySelectorAll(selector)) {
      if (node.closest('.codex-aurora-ui,aside,[role="dialog"]') || node.contains(entry)) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width >= Math.min(260, innerWidth - 20) && rect.height > 140) return node;
    }
  }
}

export function navigation(entry, page, signal) {
  let host, previousFocus, composer, scheduled = 0;
  page.hidden = true;
  page.tabIndex = -1;
  page.setAttribute('role','region');
  entry.setAttribute('aria-expanded','false');
  function schedule() {
    if (!scheduled) scheduled = requestAnimationFrame(reconcile);
  }
  const sizes = new ResizeObserver(schedule);
  sizes.observe(entry);
  window.addEventListener('resize',schedule,{signal});
  function locateEntry() {
    if (!entry.isConnected) document.body.append(entry);
    if (!page.hidden || entry.hidden) return;
    if (!composer?.isConnected) {
      if (composer) sizes.unobserve(composer);
      composer=document.querySelector(composerSelector);
      if (composer) sizes.observe(composer);
    }
    const box=composer?.getBoundingClientRect();
    const button=entry.getBoundingClientRect();
    let bottom=52;
    if (box && box.right > button.left-10 && box.bottom > innerHeight-bottom-button.height &&
        box.top < innerHeight-bottom && box.top > button.height+80) {
      bottom=Math.ceil(innerHeight-box.top+12);
    }
    entry.style.bottom=bottom+'px';
  }

  function close(restoreFocus = true) {
    if (page.hidden) return;
    page.hidden = true;
    page.removeAttribute('open');
    host?.removeAttribute(activeHost);
    entry.setAttribute('aria-expanded','false');
    if (restoreFocus && previousFocus?.isConnected) previousFocus.focus({preventScroll:true});
    previousFocus = null;
    page.dispatchEvent(new Event('close'));
    if (!signal.aborted) schedule();
  }

  function show() {
    const target = findMain(entry);
    if (!target) {
      entry.title = '未找到 Codex 主工作区。请先打开一个聊天。';
      return false;
    }
    if (page.hidden) previousFocus = document.activeElement;
    if (host !== target) host?.removeAttribute(activeHost);
    host = target;
    if (page.parentElement !== target) target.append(page);
    host.setAttribute(activeHost,'');
    entry.setAttribute('aria-expanded','true');
    const bar = document.querySelector(titleSelector);
    const top = Math.max(bar?.getBoundingClientRect().bottom || 0, location.protocol === 'app:' ? 78 : 0);
    const inset = Math.max(0, Math.min(96,top) - target.getBoundingClientRect().top);
    page.style.setProperty('--ca-inset', inset+'px');
    page.hidden = false;
    page.setAttribute('open','');
    page.focus({preventScroll:true});
    return true;
  }

  function reconcile() {
    scheduled = 0;
    locateEntry();
    if (!page.hidden && !page.isConnected) close(false);
  }
  const observer = new MutationObserver(records => {
    if (scheduled) return;
    if (!entry.isConnected || (!page.hidden && !page.isConnected) || (composer && !composer.isConnected)) schedule();
    else if (!composer && page.hidden && records.some(r=>Array.from(r.addedNodes).some(n=>
      n.matches?.(composerSelector) || n.querySelector?.(composerSelector)))) schedule();
  });
  locateEntry();
  observer.observe(document.body, { childList:true, subtree:true });
  document.addEventListener('click', e => {
    if (page.hidden || page.contains(e.target) || entry.contains(e.target)) return;
    if (e.target.closest?.(sideSelector + ',' + navSelector + ',' + titleSelector) ||
        e.target.closest?.('aside,nav')) close(false);
  }, {capture:true, signal});
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !page.hidden && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }, {capture:true, signal});
  window.addEventListener('popstate', () => close(false), {signal});
  window.addEventListener('hashchange', () => close(false), {signal});
  signal.addEventListener('abort', () => {
    observer.disconnect();
    sizes.disconnect();
    cancelAnimationFrame(scheduled);
    close(false);
    page.remove();
    entry.remove();
  });
  return { show, close, get open() { return !page.hidden; } };
}
