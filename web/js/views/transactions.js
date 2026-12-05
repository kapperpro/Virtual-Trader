// @ts-check
import { ASSET_BY_ID } from '../config.js';
import { store } from '../store.js';
import { avatar, esc, emptyState } from '../ui.js';
import { chf, money, qty, signedChf, tone, dateTime } from '../format.js';
import { openTxInfo } from './txinfo.js';
import { ordersHtml, bindCancel } from './shared.js';
import { transactionsCsv, saveFile } from '../metrics.js';
import { toast, icons } from '../ui.js';
import { ORDER_LABEL } from '../engine.js';

let el = null;
const f = { kind: 'all', side: 'all', from: '', to: '', sortKey: 'ts', dir: -1 };

export function mount(root) {
  el = root;
  el.innerHTML = `
    <div class="page-head"><div><h1>Transaktionen</h1><p>Vollständige, nachvollziehbare Historie aller simulierten Trades</p></div>
      <button class="btn" id="t-csv">${icons.download}CSV-Export</button></div>
    <section class="card mb16 hidden" id="t-orders-card"><div class="card-head"><h2>Offene Orders</h2><span class="label">Limit · Stop-Loss · Take-Profit · vorgemerkt</span></div><div class="list" id="t-orders"></div></section>
    <section class="grid three mb16" id="t-sum"></section>
    <div class="card">
      <div class="between mb16">
        <div class="flex wrap">
          <div class="seg"><button data-kind="all">Alle</button><button data-kind="stock">Aktien</button><button data-kind="crypto">Krypto</button></div>
          <div class="seg"><button data-side="all">Alle</button><button data-side="buy">Käufe</button><button data-side="sell">Verkäufe</button></div>
        </div>
        <div class="flex wrap">
          <label class="small muted">Von <input type="date" class="input" id="t-from" style="width:auto;padding:7px 10px" /></label>
          <label class="small muted">Bis <input type="date" class="input" id="t-to" style="width:auto;padding:7px 10px" /></label>
          <select class="input" id="t-sort-m" style="width:auto" aria-label="Sortierung">
            <option value="ts:-1">Neueste zuerst</option><option value="ts:1">Älteste zuerst</option>
            <option value="total:-1">Betrag absteigend</option><option value="realized:-1">Gewinn absteigend</option><option value="name:1">Asset A–Z</option>
          </select>
        </div>
      </div>
      <div class="table-wrap collapse"><table class="data"><thead><tr>
        <th class="sortable" data-sort="ts">Datum & Zeit</th><th class="sortable" data-sort="name">Asset</th><th>Art</th>
        <th class="r sortable" data-sort="qty">Menge</th><th class="r">Preis/Einheit</th><th class="r sortable" data-sort="total">Total CHF</th>
        <th class="r">Gebühr</th><th class="r sortable" data-sort="realized">Realisiert</th><th>Notiz</th>
      </tr></thead><tbody id="t-rows"></tbody></table></div>
      <div class="mcards" id="t-cards"></div>
      <div id="t-empty"></div>
    </div>`;
  el.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => { f.kind = /** @type {any} */ (b).dataset.kind; render(); }));
  el.querySelectorAll('[data-side]').forEach((b) => b.addEventListener('click', () => { f.side = /** @type {any} */ (b).dataset.side; render(); }));
  el.querySelector('#t-from')?.addEventListener('change', (e) => { f.from = /** @type {HTMLInputElement} */ (e.target).value; render(); });
  el.querySelector('#t-to')?.addEventListener('change', (e) => { f.to = /** @type {HTMLInputElement} */ (e.target).value; render(); });
  el.querySelector('#t-sort-m')?.addEventListener('change', (e) => {
    const [k, d] = /** @type {HTMLSelectElement} */ (e.target).value.split(':');
    f.sortKey = k; f.dir = Number(d); render();
  });
  el.querySelectorAll('[data-sort]').forEach((th) => th.addEventListener('click', () => {
    const k = /** @type {any} */ (th).dataset.sort;
    if (f.sortKey === k) f.dir *= -1; else { f.sortKey = k; f.dir = k === 'name' ? 1 : -1; }
    render();
  }));
  bindCancel(/** @type {HTMLElement} */ (el.querySelector('#t-orders-card')));
  el.querySelector('#t-csv')?.addEventListener('click', async () => {
    const txs = store.get().transactions;
    if (!txs.length) { toast('Noch keine Transaktionen zum Exportieren'); return; }
    const name = `virtual-trader-transaktionen-${new Date().toISOString().slice(0, 10)}.csv`;
    const path = await saveFile(name, transactionsCsv(txs), 'text/csv;charset=utf-8');
    toast(path ? `Gespeichert: ${path}` : `${name} heruntergeladen`);
  });
  el.addEventListener('click', (e) => {
    const r = /** @type {HTMLElement} */ (e.target).closest('[data-tx]');
    if (r) openTxInfo(/** @type {HTMLElement} */ (r).dataset.tx);
  });
  /** @type {HTMLInputElement} */ (el.querySelector('#t-from')).value = f.from;
  /** @type {HTMLInputElement} */ (el.querySelector('#t-to')).value = f.to;
  render();
}

function render() {
  if (!el) return;
  el.querySelectorAll('[data-kind]').forEach((b) => b.classList.toggle('active', /** @type {any} */ (b).dataset.kind === f.kind));
  el.querySelectorAll('[data-side]').forEach((b) => b.classList.toggle('active', /** @type {any} */ (b).dataset.side === f.side));
  el.querySelectorAll('[data-sort]').forEach((th) => {
    const k = /** @type {any} */ (th).dataset.sort;
    th.querySelector('.arr')?.remove();
    if (k === f.sortKey) th.insertAdjacentHTML('beforeend', `<span class="arr">${f.dir > 0 ? '↑' : '↓'}</span>`);
  });
  const all = store.get().transactions;
  const orders = store.get().orders;
  /** @type {HTMLElement} */ (el.querySelector('#t-orders-card')).classList.toggle('hidden', !orders.length);
  /** @type {HTMLElement} */ (el.querySelector('#t-orders')).innerHTML = ordersHtml(orders);
  const fromMs = f.from ? new Date(`${f.from}T00:00:00`).getTime() : -Infinity;
  const toMs = f.to ? new Date(`${f.to}T23:59:59.999`).getTime() : Infinity;
  const val = (t) => ({ ts: t.ts, name: t.name, qty: t.qty, total: Math.abs(t.cashDelta), realized: t.realized ?? -Infinity })[f.sortKey];
  const txs = all
    .filter((t) => (f.kind === 'all' || t.kind === f.kind) && (f.side === 'all' || t.side === f.side) && t.ts >= fromMs && t.ts <= toMs)
    .sort((a, b) => {
      const x = val(a), y = val(b);
      return (typeof x === 'string' ? x.localeCompare(String(y), 'de') : x - y) * f.dir || b.ts - a.ts;
    });

  const realized = all.filter((t) => t.side === 'sell').reduce((s, t) => s + (t.realized ?? 0), 0);
  const fees = all.reduce((s, t) => s + (t.fee || 0), 0);
  const volume = all.reduce((s, t) => s + t.gross, 0);
  /** @type {HTMLElement} */ (el.querySelector('#t-sum')).innerHTML = `
    <div class="card kpi"><div class="label">Transaktionen</div><div class="value">${all.length}</div><div class="sub">${all.filter((t) => t.side === 'buy').length} Käufe · ${all.filter((t) => t.side === 'sell').length} Verkäufe</div></div>
    <div class="card kpi"><div class="label">Realisierter G/V</div><div class="value ${tone(realized)}">${signedChf(realized)}</div><div class="sub">aus Verkäufen</div></div>
    <div class="card kpi"><div class="label">Handelsvolumen</div><div class="value">${chf(volume)}</div><div class="sub">Gebühren ${chf(fees)}</div></div>`;

  const art = (t) => `<span class="chip ${t.side === 'buy' ? 'pos' : 'neg'}">${t.side === 'buy' ? 'Kauf' : 'Verkauf'}</span>${t.orderType && t.orderType !== 'market' ? ` <span class="badge">${ORDER_LABEL[t.orderType]}</span>` : ''}`;
  const priceCell = (t) => `${chf(t.priceChf, { precise: true })}${t.currency !== 'CHF' ? `<div class="small faint">${money(t.price, t.currency)}</div>` : ''}`;
  /** @type {HTMLElement} */ (el.querySelector('#t-rows')).innerHTML = txs.map((t) => {
    const a = ASSET_BY_ID.get(t.assetId) || { symbol: t.symbol, kind: t.kind };
    return `<tr class="click" data-tx="${esc(t.id)}">
      <td class="mono">${dateTime(t.ts, true)}</td>
      <td><div class="flex">${avatar(a)}<div><div>${esc(t.name)}</div><div class="small faint mono">${esc(t.symbol)}</div></div></div></td>
      <td>${art(t)}</td><td class="r mono">${qty(t.qty)}</td><td class="r mono">${priceCell(t)}</td>
      <td class="r mono">${t.side === 'buy' ? '−' : '+'}${chf(Math.abs(t.cashDelta))}</td><td class="r mono">${chf(t.fee)}</td>
      <td class="r mono ${t.side === 'sell' ? tone(t.realized ?? 0) : 'faint'}">${t.side === 'sell' ? signedChf(t.realized) : '–'}</td>
      <td class="note-cell" title="${esc(t.note || '')}">${t.note ? esc(t.note.length > 60 ? `${t.note.slice(0, 60)}…` : t.note) : '<span class="faint">–</span>'}</td></tr>`;
  }).join('');
  /** @type {HTMLElement} */ (el.querySelector('#t-cards')).innerHTML = txs.map((t) => {
    const a = ASSET_BY_ID.get(t.assetId) || { symbol: t.symbol, kind: t.kind };
    return `<div class="mcard" data-tx="${esc(t.id)}"><div class="top">${avatar(a)}
      <div style="flex:1;min-width:0"><div>${esc(t.name)} ${art(t)}</div><div class="small faint mono">${dateTime(t.ts, true)}</div></div>
      <div style="text-align:right" class="mono">${t.side === 'buy' ? '−' : '+'}${chf(Math.abs(t.cashDelta))}${t.side === 'sell' ? `<div class="small ${tone(t.realized ?? 0)}">${signedChf(t.realized)}</div>` : ''}</div></div>
      <div class="kv small"><div><span class="faint">Menge</span><span class="mono">${qty(t.qty)} ${esc(t.symbol)}</span></div>
      <div><span class="faint">Preis</span><span class="mono">${priceCell(t)}</span></div>
      <div><span class="faint">Gebühr</span><span class="mono">${chf(t.fee)}</span></div></div>
      ${t.note ? `<div class="small muted mt8">„${esc(t.note)}“</div>` : ''}</div>`;
  }).join('');
  /** @type {HTMLElement} */ (el.querySelector('#t-empty')).innerHTML = txs.length ? '' : emptyState({
    glyph: '···', title: all.length ? 'Keine Treffer' : 'Noch keine Transaktionen',
    text: all.length ? 'Passe die Filter an.' : 'Sobald du ein Asset kaufst, erscheint es hier.',
    actionHtml: all.length ? '' : '<a class="btn primary" href="#/markets">Zu den Märkten</a>',
  });
}

export const update = render;
export function unmount() { el = null; }
