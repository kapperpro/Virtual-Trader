// @ts-check
import { ALL_ASSETS, ASSET_BY_ID } from '../config.js';
import { store } from '../store.js';
import { getAssetHistory } from '../market.js';
import { createCompareChart } from '../charts.js';
import { avatar, esc, icons, openModal, toast, emptyState, PALETTE } from '../ui.js';
import { assetRow, bindRows, rangeTabs, dataStatusHtml, patchRows } from './shared.js';
import { openTrade } from '../trade.js';

let el = null;
let chart = null;
let compareSel = new Set();
let range = /** @type {import('../config.js').RangeKey} */ ('1M');
let token = 0;

export const neededIds = () => store.get().watchlist;

export function mount(root) {
  el = root;
  el.innerHTML = `
    <div class="page-head">
      <div><h1>Watchlist</h1><p>Beobachte Assets, vergleiche sie und kaufe direkt</p></div>
      <div class="flex wrap"><span id="w-status" class="flex wrap"></span><button class="btn primary" id="w-add">${icons.plus}Hinzufügen</button></div>
    </div>
    <div class="card"><div class="list" id="w-list"></div></div>
    <section class="card mt16" id="w-compare">
      <div class="between">
        <div><h2 style="margin:0;font-size:15px;font-weight:500">Vergleich</h2><div class="small faint mt8">Wähle bis zu 4 Assets aus der Liste (Symbol ${icons.compare.replace('<svg', '<svg style="width:14px;height:14px;vertical-align:-2px"')}). Prozentuale Entwicklung im gewählten Zeitraum.</div></div>
        ${rangeTabs(range)}
      </div>
      <div class="chart-box md" id="w-chart"></div>
      <div class="toggles mt8" id="w-legend"></div>
    </section>`;
  el.querySelector('#w-add')?.addEventListener('click', openPicker);
  el.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => {
    range = /** @type {any} */ (b).dataset.range;
    el.querySelectorAll('[data-range]').forEach((x) => x.classList.toggle('active', x === b));
    loadCompare();
  }));
  const list = /** @type {HTMLElement} */ (el.querySelector('#w-list'));
  list.addEventListener('click', (e) => {
    const c = /** @type {HTMLElement} */ (e.target).closest('[data-cmp]');
    if (!c) return;
    e.stopPropagation();
    const id = /** @type {HTMLElement} */ (c).dataset.cmp || '';
    if (compareSel.has(id)) compareSel.delete(id);
    else if (compareSel.size >= 4) { toast('Maximal 4 Assets vergleichen'); return; }
    else compareSel.add(id);
    renderList();
    loadCompare();
  }, true);
  bindRows(list, {
    onOpen: (id) => { location.hash = `#/asset/${encodeURIComponent(id)}`; },
    onBuy: (id) => openTrade(id, 'buy'),
    onWatch: (id) => { store.toggleWatch(id); compareSel.delete(id); toast('Von Watchlist entfernt'); },
  });
  // Standardauswahl für den Vergleich
  const wl = store.get().watchlist;
  compareSel = new Set([...compareSel].filter((id) => wl.includes(id)));
  if (!compareSel.size) wl.slice(0, 3).forEach((id) => compareSel.add(id));
  chart = createCompareChart(/** @type {HTMLElement} */ (el.querySelector('#w-chart')));
  update();
  loadCompare();
}

function renderList() {
  const wl = store.get().watchlist;
  const list = /** @type {HTMLElement} */ (el.querySelector('#w-list'));
  if (!wl.length) {
    list.innerHTML = emptyState({ glyph: '☆', title: 'Deine Watchlist ist leer', text: 'Füge Aktien oder Kryptowährungen hinzu, um ihre Kurse im Blick zu behalten.', actionHtml: '<button class="btn primary" id="w-add2">Assets hinzufügen</button>' });
    list.querySelector('#w-add2')?.addEventListener('click', openPicker);
    /** @type {HTMLElement} */ (el.querySelector('#w-compare')).classList.add('hidden');
    return;
  }
  /** @type {HTMLElement} */ (el.querySelector('#w-compare')).classList.remove('hidden');
  list.innerHTML = wl.map((id) => {
    const sel = compareSel.has(id);
    const idx = [...compareSel].indexOf(id);
    return assetRow(id, {
      actions: `<button class="icon-btn ${sel ? 'on' : ''}" data-cmp="${esc(id)}" aria-pressed="${sel}" aria-label="Vergleichen" ${sel ? `style="color:${PALETTE[idx % PALETTE.length]};border-color:currentColor"` : ''}>${icons.compare}</button>
        <button class="btn sm" data-buy="${esc(id)}">Kaufen</button>`,
    });
  }).join('');
}

async function loadCompare() {
  if (!chart) return;
  const t = ++token;
  const ids = [...compareSel];
  const legend = /** @type {HTMLElement} */ (el.querySelector('#w-legend'));
  if (!ids.length) { chart.setData([]); chart.overlay('<span class="faint">Wähle Assets zum Vergleichen aus.</span>'); legend.innerHTML = ''; return; }
  chart.overlay('<span class="faint">Kursdaten werden geladen …</span>');
  const res = await Promise.allSettled(ids.map((id) => getAssetHistory(id, range)));
  if (t !== token || !chart) return;
  const list = [];
  const failed = [];
  res.forEach((r, i) => {
    const a = ASSET_BY_ID.get(ids[i]);
    if (r.status === 'fulfilled' && r.value.chf.length) list.push({ label: a?.symbol || ids[i], color: PALETTE[i % PALETTE.length], points: r.value.chf.map(([tt, p]) => [tt, p]) });
    else failed.push(a?.symbol || ids[i]);
  });
  chart.overlay(list.length ? '' : '<span>Keine Kursdaten verfügbar.</span>', list.length ? '' : 'err');
  chart.setData(list, ['1D', '1W', '1M'].includes(range));
  legend.innerHTML = list.map((l) => `<span class="toggle on"><i style="color:${l.color}"></i>${esc(l.label)}</span>`).join('')
    + (failed.length ? `<span class="small neg">Nicht verfügbar: ${esc(failed.join(', '))}</span>` : '')
    + '<span class="small faint">in CHF · Basis = Beginn des Zeitraums</span>';
}

function openPicker() {
  const m = openModal({
    title: 'Zur Watchlist hinzufügen', wide: true,
    html: `<label class="search"><span class="sr-only">Suche</span>${icons.search}<input class="input" id="pk-q" placeholder="Apple, BTC, Take-Two …" /></label><div class="list mt16" id="pk-list" style="max-height:55vh;overflow:auto"></div>`,
  });
  const render = () => {
    const q = /** @type {HTMLInputElement} */ (m.body.querySelector('#pk-q')).value.trim().toLowerCase();
    const wl = store.get().watchlist;
    /** @type {HTMLElement} */ (m.body.querySelector('#pk-list')).innerHTML = ALL_ASSETS
      .filter((a) => !q || a.name.toLowerCase().includes(q) || a.symbol.toLowerCase().includes(q))
      .map((a) => `<div class="row" style="grid-template-columns:minmax(0,1fr) auto" data-pick="${esc(a.id)}">
        <div class="who">${avatar(a)}<div class="t"><div class="n">${esc(a.name)}</div><div class="s">${esc(a.symbol)} · ${a.kind === 'crypto' ? 'Krypto' : 'Aktie'}</div></div></div>
        <button class="btn sm ${wl.includes(a.id) ? '' : 'primary'}">${wl.includes(a.id) ? 'Entfernen' : 'Hinzufügen'}</button></div>`).join('');
  };
  m.body.querySelector('#pk-q')?.addEventListener('input', render);
  m.body.querySelector('#pk-list')?.addEventListener('click', (e) => {
    const r = /** @type {HTMLElement} */ (e.target).closest('[data-pick]');
    if (!r) return;
    store.toggleWatch(/** @type {HTMLElement} */ (r).dataset.pick);
    render();
  });
  render();
}

export function update(reason) {
  if (!el) return;
  const list = /** @type {HTMLElement} */ (el.querySelector('#w-list'));
  if (reason === 'market' && list.querySelector('.row')) {
    patchRows(list);
    const kinds2 = new Set(store.get().watchlist.map((id) => ASSET_BY_ID.get(id)?.kind));
    /** @type {HTMLElement} */ (el.querySelector('#w-status')).innerHTML = [...kinds2].filter(Boolean).map((k) => dataStatusHtml(/** @type {string} */ (k))).join('');
    return;
  }
  const kinds = new Set(store.get().watchlist.map((id) => ASSET_BY_ID.get(id)?.kind));
  /** @type {HTMLElement} */ (el.querySelector('#w-status')).innerHTML = [...kinds].filter(Boolean).map((k) => dataStatusHtml(/** @type {string} */ (k))).join('');
  renderList();
}

export function unmount() { token++; chart?.destroy(); chart = null; el = null; }
