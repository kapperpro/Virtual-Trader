// @ts-check
import { STOCKS, CRYPTOS, ASSET_BY_ID } from '../config.js';
import { store } from '../store.js';
import { getStatus, refreshQuotes, getQuote } from '../market.js';
import { icons, notice, toast, esc } from '../ui.js';
import { assetRow, bindRows, dataStatusHtml, patchRows } from './shared.js';
import { nextOpen, fmtOpen } from '../session.js';
import { refreshTop30, subscribeTop30 } from '../top30.js';
let unsubTop = null;
import { openTrade } from '../trade.js';

let el = null;
let tab = 'all';
let query = '';
let sort = 'default';

export const neededIds = () => [...STOCKS, ...CRYPTOS].map((a) => a.id);

export function mount(root) {
  el = root;
  el.innerHTML = `
    <div class="page-head">
      <div><h1>Märkte</h1><p>Echte Kurse in CHF umgerechnet · antippen für Details und Diagramm</p></div>
      <div class="flex wrap" id="m-status"></div>
    </div>
    <div id="m-notice"></div>
    <div class="card">
      <div class="between mb16">
        <div class="seg" role="tablist">
          <button data-tab="all" class="${tab === 'all' ? 'active' : ''}">Alle</button>
          <button data-tab="stock" class="${tab === 'stock' ? 'active' : ''}">Aktien</button>
          <button data-tab="crypto" class="${tab === 'crypto' ? 'active' : ''}">Krypto</button>
        </div>
        <div class="flex" style="flex:1;max-width:420px;min-width:220px">
          <label class="search" style="flex:1"><span class="sr-only">Suche</span>${icons.search}<input class="input" id="m-q" placeholder="Name oder Symbol suchen" value="${esc(query)}" /></label>
          <select class="input" id="m-sort" style="width:auto" aria-label="Sortierung">
            <option value="default">Standard</option><option value="gain">Top-Gewinner</option><option value="loss">Top-Verlierer</option><option value="name">Name</option>
          </select>
        </div>
      </div>
      <div class="list" id="m-list"></div>
    </div>`;
  /** @type {HTMLSelectElement} */ (el.querySelector('#m-sort')).value = sort;
  el.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
    tab = /** @type {any} */ (b).dataset.tab;
    el.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('active', x === b));
    renderList();
  }));
  el.querySelector('#m-q')?.addEventListener('input', (e) => { query = /** @type {HTMLInputElement} */ (e.target).value; renderList(); });
  el.querySelector('#m-sort')?.addEventListener('change', (e) => { sort = /** @type {HTMLSelectElement} */ (e.target).value; renderList(); });
  unsubTop = subscribeTop30(() => renderList());
  refreshTop30();
  bindRows(/** @type {HTMLElement} */ (el.querySelector('#m-list')), {
    onOpen: (id) => { location.hash = `#/asset/${encodeURIComponent(id)}`; },
    onBuy: (id) => openTrade(id, 'buy'),
    onWatch: (id) => { store.toggleWatch(id); toast(store.get().watchlist.includes(id) ? 'Zur Watchlist hinzugefügt' : 'Von Watchlist entfernt'); },
  });
  update();
}

function renderList() {
  const list = /** @type {HTMLElement} */ (el.querySelector('#m-list'));
  const q = query.trim().toLowerCase();
  let items = [...STOCKS, ...CRYPTOS].filter((a) => tab === 'all' || a.kind === tab)
    .filter((a) => !q || a.name.toLowerCase().includes(q) || a.symbol.toLowerCase().includes(q));
  const chg = (a) => getQuote(a.id)?.changePct ?? null;
  if (sort === 'gain') items.sort((a, b) => (chg(b) ?? -1e9) - (chg(a) ?? -1e9));
  else if (sort === 'loss') items.sort((a, b) => (chg(a) ?? 1e9) - (chg(b) ?? 1e9));
  else if (sort === 'name') items.sort((a, b) => a.name.localeCompare(b.name, 'de'));
  if (!items.length) { list.innerHTML = '<div class="empty"><p>Keine Treffer.</p></div>'; return; }
  let html = '';
  if (sort === 'default' && tab === 'all') {
    const stocks = items.filter((a) => a.kind === 'stock');
    const cryptos = items.filter((a) => a.kind === 'crypto');
    if (stocks.length) html += `<div class="label" style="padding:4px 10px 8px">Aktien · ${stocks.length}</div>${stocks.map((a) => assetRow(a.id)).join('')}`;
    if (cryptos.length) html += `<div class="label" style="padding:22px 10px 8px">Kryptowährungen · ${cryptos.length}</div>${cryptos.map((a) => assetRow(a.id)).join('')}`;
  } else {
    html += items.map((a) => assetRow(a.id)).join('');
  }
  list.innerHTML = html;
}

export function update(reason) {
  if (!el) return;
  const s = getStatus();
  /** @type {HTMLElement} */ (el.querySelector('#m-status')).innerHTML = dataStatusHtml('stock') + dataStatusHtml('crypto');
  const errs = [];
  if (s.stocks.ok === false) errs.push(`<b>Aktienkurse nicht erreichbar.</b> ${esc(s.stocks.error)}`);
  if (s.crypto.ok === false) errs.push(`<b>Kryptokurse nicht erreichbar.</b> ${esc(s.crypto.error)}`);
  const n = /** @type {HTMLElement} */ (el.querySelector('#m-notice'));
  if (errs.length) {
    n.innerHTML = notice('err', `${errs.join('<br/>')}<br/><span class="muted small">Angezeigt werden die zuletzt geladenen Kurse (mit „alt“ markiert). Handel ist erst mit aktuellen Kursen möglich.</span>`,
      '<button class="btn sm" id="m-retry">Erneut laden</button>');
    n.querySelector('#m-retry')?.addEventListener('click', async () => { await refreshQuotes(neededIds(), { force: true }); });
  } else if (s.stocks.ok && s.stocks.error) {
    n.innerHTML = notice('warn', esc(s.stocks.error));
  } else {
    const usClosed = getQuote('TTWO')?.marketState === 'CLOSED';
    const closedMsg = usClosed ? `US-Börsen geschlossen – angezeigt werden die echten letzten Schlusskurse. Nächste Öffnung ${fmtOpen(nextOpen('TTWO'))}. Aktien-Orders werden bis dahin vorgemerkt. ` : '';
    const msg = closedMsg + 'Krypto: Binance live, jede Sekunde (USDT, mit USD/CHF umgerechnet; Hoch/Tief = 24 h). Aktien: Yahoo Finance, US-Börsen Mo–Fr 15:30–22:00 Uhr, je nach Börse bis 15 Min. verzögert.';
    if (n.dataset.msg !== msg) { n.innerHTML = notice(usClosed ? 'warn' : '', msg); n.dataset.msg = msg; }
  }
  if (errs.length || (s.stocks.ok && s.stocks.error)) n.dataset.msg = '';
  const list = /** @type {HTMLElement} */ (el.querySelector('#m-list'));
  if (reason === 'market' && sort === 'default' && list.querySelector('.row')) patchRows(list);
  else renderList();
}

export function unmount() { el = null; unsubTop?.(); unsubTop = null; }
export { ASSET_BY_ID };
