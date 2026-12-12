const get = id => document.getElementById(id);
const storageKey = 'lab.observations.v1';
export function setupObserverTools({host, capture, restore, onSecret, isSecret, toast}) {
  const box = get('views-dialog');
  const link = get('view-link');
  const feedback = get('view-feedback');
  let saved = [], current;
  try {
    const items = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(items)) saved = items.filter(v => typeof v === 'string').slice(0, 12);
  } catch { /* Saving is optional in restricted contexts. */ }
  function persist() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(saved));
      feedback.textContent = '已更新此浏览器的观测记录';
    } catch { feedback.textContent = '浏览器未允许本地保存，可复制链接。'; }
    showSaved();
  }
  function showSaved() {
    const list = get('saved-views');
    list.replaceChildren();
    for (const item of saved) {
      const row = document.createElement('div');
      const key = new URLSearchParams(item);
      const open = document.createElement('button');
      const remove = document.createElement('button');
      open.textContent = key.get('name') + ' · ' + key.get('at')?.slice(0, 19).replace('T', ' ') + ' UTC';
      open.onclick = () => { box.close(); restore(key); };
      remove.textContent = '移除';
      remove.onclick = () => { saved = saved.filter(value => value !== item); persist(); };
      row.append(open, remove);
      list.append(row);
    }
  }
  get('share').onclick = () => {
    current = capture().toString();
    link.value = location.origin + location.pathname + '#' + current;
    feedback.textContent = '';
    showSaved();
    box.showModal();
  };
  get('save-view').onclick = () => {
    saved = [current, ...saved.filter(v => v !== current)].slice(0, 12);
    persist();
  };
  get('copy-view').onclick = async () => {
    link.select();
    try {
      await navigator.clipboard.writeText(link.value);
      feedback.textContent = '观测链接已复制';
    } catch { feedback.textContent = '链接已选中，请手动复制'; }
  };
  const readHash = () => {
    const key = new URLSearchParams(location.hash.slice(1));
    if (key.has('view') && !isSecret()) restore(key);
  };
  window.addEventListener('hashchange', readHash);
  function clean(enabled) {
    host.classList.toggle('clean', enabled);
    get('hud').inert = enabled;
    get('restore-hud').hidden = !enabled;
    if (enabled) toast('按 H 或轻点画面恢复界面');
  }
  get('restore-hud').onclick = () => clean(false);
  get('hide-hud').onclick = () => clean(true);
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (document.fullscreenEnabled) await document.documentElement.requestFullscreen();
      else toast('此浏览器未开放全屏功能，可用 H 隐藏界面');
    } catch { toast('无法切换全屏'); }
  }
  get('fullscreen').onclick = fullscreen;
  let lastActivity = performance.now();
  function wake() {
    lastActivity = performance.now();
    host.classList.remove('idle');
  }
  for (const name of ['pointermove', 'pointerdown', 'wheel', 'keydown', 'focusin']) {
    window.addEventListener(name, wake, {passive:true});
  }
  setInterval(() => {
    if (!document.hidden && !isSecret() && performance.now() - lastActivity > 12_000 &&
        !document.querySelector('dialog[open]') && !host.querySelector(':focus-visible')) host.classList.add('idle');
  }, 1000);
  function trigger() {
    if (isSecret() || document.querySelector('dialog[open]')) return;
    clean(false);
    onSecret();
  }
  let keylog = '', lastKey = 0, hits = [];
  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.isComposing ||
        e.target.matches('input, select, textarea, [contenteditable]') || document.querySelector('dialog[open]')) return;
    const key = e.key.toLowerCase();
    if (key === 'f') fullscreen();
    if (isSecret()) return;
    if (key === 'h') clean(!host.classList.contains('clean'));
    if (key === 'escape') clean(false);
    if (performance.now() - lastKey > 2000) keylog = '';
    lastKey = performance.now();
    keylog = (keylog + key).slice(-4);
    if (keylog === '2044' || keylog === '2075') { keylog = ''; trigger(); }
  });
  get('emblem').onclick = () => {
    const time = performance.now();
    hits = hits.filter(t => time - t < 3200);
    hits.push(time);
    if (hits.length === 5) { hits = []; trigger(); }
  };
  const button = document.querySelector('[data-view="earth"]');
  let hold;
  button.addEventListener('contextmenu', event => event.preventDefault());
  button.addEventListener('pointerdown', e => {
    if (e.isPrimary && e.button === 0) hold = setTimeout(trigger, 3000);
  });
  for (const name of ['pointerup','pointercancel','pointerleave']) button.addEventListener(name, () => clearTimeout(hold));
  return {readHash, clean};
}
