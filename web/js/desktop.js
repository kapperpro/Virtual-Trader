// @ts-check
/**
 * Desktop-Feeling: eigene Titelleiste (wenn das Programm ein rahmenloses Fenster nutzt),
 * keine Browser-Zoom-Gesten, UI-Skalierung aus den Einstellungen.
 */
const P = (d) => `<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.1" aria-hidden="true">${d}</svg>`;
const ICONS = {
  minimize: P('<path d="M1.5 6.5h9"/>'),
  maximize: P('<rect x="1.5" y="1.5" width="9" height="9" rx="1"/>'),
  restore: P('<rect x="1.5" y="3.5" width="7" height="7" rx="1"/><path d="M3.5 3.5V2.5a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1"/>'),
  close: P('<path d="M2 2l8 8M10 2l-8 8"/>'),
};
const LOGO = `<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#000" stroke="#2e2e33"/>
  <path d="M6 21l5.5-4 4 2 5.5-7.5 5 2" fill="none" stroke="#f4f4f2" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="25" cy="9" r="3" fill="#e8202a"/></svg>`;

let frameless = false;

const post = (path) => fetch(path, { method: 'POST', headers: { 'X-VT': '1' } }).then((r) => r.json()).catch(() => ({}));

export const isFrameless = () => frameless;

async function refreshMaxIcon() {
  const st = await fetch('/api/window/state').then((r) => r.json()).catch(() => ({}));
  const b = document.querySelector('[data-win="maximize"]');
  if (b) {
    b.innerHTML = st.maximized ? ICONS.restore : ICONS.maximize;
    b.setAttribute('aria-label', st.maximized ? 'Wiederherstellen' : 'Maximieren');
  }
}

function mountTitlebar() {
  const bar = document.createElement('div');
  bar.className = 'titlebar';
  bar.innerHTML = `<div class="tb-drag" title="Doppelklick: Maximieren">${LOGO}<span class="tb-title">Virtual Trader</span><span class="tb-sub">Paper Trading · CHF</span></div>
    <div class="tb-btns">
      <button data-win="minimize" aria-label="Minimieren">${ICONS.minimize}</button>
      <button data-win="maximize" aria-label="Maximieren">${ICONS.maximize}</button>
      <button data-win="close" class="close" aria-label="Schliessen">${ICONS.close}</button>
    </div>`;
  document.body.prepend(bar);
  document.body.classList.add('frameless');
  const drag = /** @type {HTMLElement} */ (bar.querySelector('.tb-drag'));
  drag.addEventListener('mousedown', (e) => {
    if (e.button === 0 && e.detail === 1) post('/api/window/drag');
  });
  drag.addEventListener('dblclick', () => post('/api/window/maximize').then(() => setTimeout(refreshMaxIcon, 150)));
  bar.querySelectorAll('[data-win]').forEach((b) => b.addEventListener('click', () => {
    const cmd = /** @type {HTMLElement} */ (b).dataset.win;
    if (cmd === 'close') {
      // letzte Speicherung abwarten, dann schliessen
      window.dispatchEvent(new Event('vt-before-close'));
      setTimeout(() => post('/api/window/close'), 250);
    } else post(`/api/window/${cmd}`).then(() => setTimeout(refreshMaxIcon, 150));
  }));
  let t = 0;
  window.addEventListener('resize', () => { clearTimeout(t); t = window.setTimeout(refreshMaxIcon, 120); });
}

/** Browser-Zoom per Strg+Mausrad / Strg+Plus/Minus/0 unterbinden. */
function blockBrowserZoom() {
  window.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && ['+', '-', '=', '0', 'Add', 'Subtract'].includes(e.key)) e.preventDefault();
  });
  // Pinch-Zoom auf Touchpads (Safari/Gesten)
  window.addEventListener('gesturestart', (e) => e.preventDefault());
}

/** UI-Skalierung (0.8–1.1). Im Programmfenster nativ, sonst per CSS. */
export function applyUiScale(scale) {
  const s = [0.8, 0.9, 1, 1.1].includes(scale) ? scale : 1;
  if (frameless) {
    document.documentElement.style.zoom = '';
    post(`/api/window/zoom?f=${Math.round(s * 100)}`);
  } else {
    document.documentElement.style.zoom = s === 1 ? '' : String(s);
  }
}

export async function initDesktop(scale) {
  blockBrowserZoom();
  try {
    const st = await fetch('/api/window/state').then((r) => r.json());
    frameless = !!st.frameless;
  } catch { frameless = false; }
  if (frameless) mountTitlebar();
  applyUiScale(scale);
  if (frameless) refreshMaxIcon();
}
