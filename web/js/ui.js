// @ts-check
/** UI-Hilfen: Icons, Modals, Toasts, kleine SVG-Grafiken. */
import { escapeHtml, tone, pct, chf } from './format.js';

const P = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

export const icons = {
  dashboard: P('<rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/>'),
  markets: P('<path d="M3 17l5-5 4 4 8-9"/><path d="M15 7h5v5"/>'),
  portfolio: P('<path d="M21 12a9 9 0 1 1-9-9v9z"/><path d="M14.5 2.6A9 9 0 0 1 21.4 9.5H14.5z"/>'),
  watchlist: P('<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>'),
  starFill: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>',
  transactions: P('<path d="M7 4v16M7 20l-3-3M7 20l3-3"/><path d="M17 20V4M17 4l-3 3M17 4l3 3"/>'),
  settings: P('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  close: P('<path d="M6 6l12 12M18 6L6 18"/>'),
  back: P('<path d="M15 18l-6-6 6-6"/>'),
  search: P('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>'),
  plus: P('<path d="M12 5v14M5 12h14"/>'),
  trash: P('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
  alert: P('<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17.5v.01"/>'),
  info: P('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/>'),
  check: P('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  refresh: P('<path d="M20 11a8 8 0 0 0-14.6-4.5M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.6 4.5M20 20v-4h-4"/>'),
  compare: P('<path d="M4 19V5M4 19h16"/><path d="M7 15l4-5 3 3 5-7"/><path d="M7 17l4-2 3 1 5-4" opacity=".5"/>'),
  copy: P('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
  download: P('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
  upload: P('<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>'),
};

export const $ = (sel, root = document) => /** @type {HTMLElement} */ (root.querySelector(sel));
export const $$ = (sel, root = document) => /** @type {HTMLElement[]} */ ([...root.querySelectorAll(sel)]);
export const esc = escapeHtml;

/** Monogramm-Avatar */
export function avatar(asset, size = '') {
  let sym = asset.symbol.replace(/[^A-Z0-9]/gi, '').slice(0, 4);
  if (/^\d+$/.test(asset.symbol) && asset.name) { // z. B. 005930 → SAMS
    const words = asset.name.split(/\s+/).filter(Boolean);
    sym = (words.length >= 3 ? words.map((w) => w[0]).join('') : words[0]).slice(0, 4).toUpperCase();
  }
  return `<div class="avatar ${asset.kind} ${size} ${asset.highlight ? 'focus' : ''}" aria-hidden="true">${esc(sym)}</div>`;
}

export function changeChip(changePct, extra = '') {
  if (changePct == null || !Number.isFinite(changePct)) return '<span class="chip">–</span>';
  return `<span class="chip ${tone(changePct)}">${pct(changePct)}${extra}</span>`;
}

/** Mini-Kursverlauf als SVG. */
export function sparkline(values, { w = 120, h = 34 } = {}) {
  const v = (values || []).filter((x) => Number.isFinite(x));
  if (v.length < 2) return `<svg class="spark" viewBox="0 0 ${w} ${h}"></svg>`;
  const min = Math.min(...v), max = Math.max(...v);
  const span = max - min || 1;
  const pts = v.map((y, i) => [(i / (v.length - 1)) * w, h - 3 - ((y - min) / span) * (h - 6)]);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
  const up = v[v.length - 1] >= v[0];
  const color = up ? 'var(--pos)' : 'var(--neg)';
  const id = `g${Math.random().toString(36).slice(2, 8)}`;
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".22"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    <path d="${d}L${w},${h}L0,${h}Z" fill="url(#${id})"/>
    <path d="${d}" fill="none" stroke="${color}" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>`;
}

export const PALETTE = ['#f4f4f2', '#35c97f', '#7aa7ff', '#e8b339', '#c38dff', '#ff8a5c', '#5fd4d4', '#ff5c97', '#a3e05f', '#9a9aa0'];

/** Kreisdiagramm (Donut). segments: {label, value, color}[] */
export function donut(segments, centerTop, centerBottom) {
  const total = segments.reduce((s, x) => s + Math.max(0, x.value), 0) || 1;
  const r = 80, c = 2 * Math.PI * r;
  let offset = 0;
  const arcs = segments.map((s) => {
    const len = (Math.max(0, s.value) / total) * c;
    const gap = segments.length > 1 ? Math.min(3, len / 3) : 0;
    const el = `<circle r="${r}" cx="100" cy="100" fill="none" stroke="${s.color}" stroke-width="18"
      stroke-dasharray="${Math.max(0, len - gap)} ${c}" stroke-dashoffset="${-offset}" transform="rotate(-90 100 100)"><title>${esc(s.label)}: ${((s.value / total) * 100).toFixed(1)}%</title></circle>`;
    offset += len;
    return el;
  }).join('');
  return `<svg viewBox="0 0 200 200" role="img" aria-label="Portfolio-Aufteilung">
    <circle r="${r}" cx="100" cy="100" fill="none" stroke="var(--surface-2)" stroke-width="18"/>${arcs}
    <text x="100" y="96" text-anchor="middle" font-family="var(--mono)" font-size="17" fill="var(--text)">${esc(centerTop)}</text>
    <text x="100" y="117" text-anchor="middle" font-family="var(--mono)" font-size="10" letter-spacing="1.5" fill="var(--text-3)">${esc(centerBottom)}</text></svg>`;
}

// ---------- Toasts ----------
export function toast(msg, type = '') {
  const host = $('#toasts');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  host.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; }, 3200);
  setTimeout(() => el.remove(), 3600);
}

// ---------- Modals ----------
let openModals = 0;
/**
 * Öffnet ein Modal (Bottom-Sheet auf Mobile).
 * @param {{ title?: string, html?: string, wide?: boolean, onClose?: () => void, headHtml?: string }} opts
 */
export function openModal(opts) {
  const host = $('#modal-host');
  const root = document.createElement('div');
  root.className = 'modal-root';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.innerHTML = `<div class="modal-backdrop"></div>
    <div class="modal ${opts.wide ? 'wide' : ''}">
      <div class="modal-head">${opts.headHtml || ''}<h2>${esc(opts.title || '')}</h2>
        <button class="icon-btn" data-close aria-label="Schliessen">${icons.close}</button></div>
      <div class="modal-body">${opts.html || ''}</div>
    </div>`;
  host.appendChild(root);
  openModals++;
  document.body.style.overflow = 'hidden';
  const prevFocus = /** @type {HTMLElement|null} */ (document.activeElement);
  const close = () => {
    if (!root.isConnected) return;
    root.remove();
    openModals--;
    if (!openModals) document.body.style.overflow = '';
    document.removeEventListener('keydown', onKey);
    opts.onClose?.();
    prevFocus?.focus?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  root.querySelector('.modal-backdrop')?.addEventListener('click', close);
  root.querySelector('[data-close]')?.addEventListener('click', close);
  const body = /** @type {HTMLElement} */ (root.querySelector('.modal-body'));
  setTimeout(() => /** @type {HTMLElement|null} */ (root.querySelector('input, .btn.primary, .btn'))?.focus(), 50);
  return { root, body, close, setTitle: (t) => { const h = root.querySelector('.modal-head h2'); if (h) h.textContent = t; } };
}

/**
 * Sicherheitsabfrage. Optional mit Tipp-Bestätigung (z. B. „RESET“).
 * @returns {Promise<boolean>}
 */
export function confirmDialog({ title, text, confirmLabel = 'Bestätigen', danger = false, typeToConfirm = '' }) {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal({
      title,
      html: `<p class="muted" style="margin:0 0 16px">${text}</p>
        ${typeToConfirm ? `<label class="label" for="cf-in">Zur Bestätigung „${esc(typeToConfirm)}“ eingeben</label>
          <input id="cf-in" class="input mt8" autocomplete="off" autocapitalize="characters" spellcheck="false" />` : ''}
        <div class="flex mt24" style="justify-content:flex-end">
          <button class="btn ghost" data-no>Abbrechen</button>
          <button class="btn ${danger ? 'danger solid' : 'primary'}" data-yes ${typeToConfirm ? 'disabled' : ''}>${esc(confirmLabel)}</button>
        </div>`,
      onClose: () => { if (!done) resolve(false); },
    });
    const yes = /** @type {HTMLButtonElement} */ (m.body.querySelector('[data-yes]'));
    const input = /** @type {HTMLInputElement|null} */ (m.body.querySelector('#cf-in'));
    input?.addEventListener('input', () => { yes.disabled = input.value.trim().toUpperCase() !== typeToConfirm; });
    m.body.querySelector('[data-no]')?.addEventListener('click', () => m.close());
    yes.addEventListener('click', () => { if (yes.disabled) return; done = true; resolve(true); m.close(); });
  });
}

export function emptyState({ glyph = '···', title, text, actionHtml = '' }) {
  return `<div class="empty"><div class="glyph">${esc(glyph)}</div><h3>${esc(title)}</h3><p>${text}</p>${actionHtml}</div>`;
}

export function notice(type, html, actionHtml = '') {
  return `<div class="notice ${type}">${type === 'err' || type === 'warn' ? icons.alert : icons.info}<div class="grow">${html}</div>${actionHtml}</div>`;
}

/** Zahl animiert hervorheben, wenn sie sich ändert. */
export function setNum(el, text, direction = 0) {
  if (!el || el.textContent === text) return;
  el.textContent = text;
  if (direction) {
    el.classList.remove('flash-up', 'flash-down');
    void el.offsetWidth;
    el.classList.add(direction > 0 ? 'flash-up' : 'flash-down');
  }
}

export { chf };
