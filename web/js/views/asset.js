// @ts-check
import { ASSET_BY_ID } from '../config.js';
import { store } from '../store.js';
import { getQuote, getAssetHistory, getStatus, fxRate } from '../market.js';
import { book } from '../context.js';
import { createPriceChart } from '../charts.js';
import { avatar, esc, icons, notice, toast } from '../ui.js';
import { chf, money, num, pct, signedChf, tone, qty, dateTime, compact, time } from '../format.js';
import { rangeTabs, txLine, ordersHtml, bindCancel } from './shared.js';
import { nextOpen, fmtOpen, localHours } from '../session.js';
import { openTrade } from '../trade.js';

let el = null;
let chart = null;
let assetId = '';
let range = /** @type {import('../config.js').RangeKey} */ ('1M');
let showChf = true;
let token = 0;
let chartReady = false;
let txCount = 0;

export const neededIds = () => (assetId ? [assetId] : []);

export function mount(root, params) {
  el = root;
  assetId = decodeURIComponent(params[0] || '');
  const a = ASSET_BY_ID.get(assetId);
  if (!a) {
    el.innerHTML = `<a class="back" href="#/markets">${icons.back}Märkte</a><div class="card"><div class="empty"><h3>Asset nicht gefunden</h3><p>Dieses Symbol wird nicht unterstützt.</p></div></div>`;
    return;
  }
  if (a.kind === 'crypto') showChf = true;
  el.innerHTML = `
    <a class="back" href="#/markets">${icons.back}Märkte</a>
    <div class="between mb16" style="align-items:flex-start">
      <div class="flex" style="gap:14px">${avatar(a, 'lg')}
        <div><h1 style="margin:0;font-size:24px;font-weight:500;letter-spacing:-.02em">${esc(a.name)}</h1>
          <div class="flex small muted mono" style="gap:8px;margin-top:4px">${esc(a.symbol)} · ${a.kind === 'crypto' ? 'Kryptowährung' : 'Aktie'}<span id="a-exch"></span>${a.highlight ? '<span class="badge red">Fokus</span>' : ''}</div></div>
      </div>
      <div class="flex">
        <button class="icon-btn" id="a-watch" aria-label="Watchlist"></button>
        <button class="btn buy desk-trade" data-trade="buy">Kaufen</button>
        <button class="btn sell desk-trade" data-trade="sell" id="a-sell-d">Verkaufen</button>
      </div>
    </div>
    <div id="a-notice"></div><div id="a-closed"></div>
    <section class="card dots">
      <div class="between" style="align-items:flex-end">
        <div>
          <div class="label">Aktueller Kurs</div>
          <div class="hero-value" style="font-size:clamp(32px,5vw,46px)" id="a-price">–</div>
          <div class="hero-sub" id="a-change"></div>
        </div>
        <div style="display:grid;gap:8px;justify-items:end">
          ${a.kind === 'stock' ? `<div class="seg" id="a-cur"><button data-cur="chf" class="${showChf ? 'active' : ''}">CHF</button><button data-cur="orig" class="${showChf ? '' : 'active'}">Original</button></div>` : ''}
          ${rangeTabs(range)}
        </div>
      </div>
      <div class="chart-box md" id="a-chart"></div>
      <div class="chart-foot"><span id="a-src">–</span><span id="a-delay"></span></div>
    </section>
    <section class="stats mt16" id="a-stats"></section>
    <section class="grid halves mt16">
      <div class="card"><div class="card-head"><h2>Meine Position</h2></div><div id="a-pos"></div></div>
      <div class="card"><div class="card-head"><h2>Meine Transaktionen</h2></div><div class="list" id="a-orders"></div><div class="list" id="a-tx"></div></div>
    </section>
    <div class="sticky-trade"><button class="btn buy" data-trade="buy">Kaufen</button><button class="btn sell" data-trade="sell" id="a-sell-m">Verkaufen</button></div>`;

  el.querySelectorAll('[data-trade]').forEach((b) => b.addEventListener('click', () => openTrade(assetId, /** @type {any} */ (b).dataset.trade)));
  el.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => {
    range = /** @type {any} */ (b).dataset.range;
    el.querySelectorAll('[data-range]').forEach((x) => x.classList.toggle('active', x === b));
    loadChart();
  }));
  el.querySelectorAll('[data-cur]').forEach((b) => b.addEventListener('click', () => {
    showChf = /** @type {any} */ (b).dataset.cur === 'chf';
    el.querySelectorAll('[data-cur]').forEach((x) => x.classList.toggle('active', x === b));
    loadChart();
  }));
  el.querySelector('#a-watch')?.addEventListener('click', () => {
    store.toggleWatch(assetId);
    toast(store.get().watchlist.includes(assetId) ? 'Zur Watchlist hinzugefügt' : 'Von Watchlist entfernt');
  });
  bindCancel(/** @type {HTMLElement} */ (el.querySelector('#a-orders')));
  txCount = store.get().transactions.length;
  chart = createPriceChart(/** @type {HTMLElement} */ (el.querySelector('#a-chart')));
  update();
  loadChart();
}

async function loadChart() {
  if (!chart) return;
  const t = ++token;
  chartReady = false;
  chart.overlay('<span class="faint">Kursdaten werden geladen …</span>');
  try {
    const h = await getAssetHistory(assetId, range);
    if (t !== token || !chart) return;
    const pts = showChf ? h.chf : h.orig;
    const created = 0;
    const markers = store.get().transactions
      .filter((tx) => tx.assetId === assetId)
      .map((tx) => ({ time: nearestTime(pts, Math.floor(tx.ts / 1000)), side: tx.side }))
      .filter((m) => m.time != null && m.time >= (pts[0]?.[0] ?? created))
      .sort((a, b) => a.time - b.time);
    const bucket = { '1D': 300, '1W': 1800, '1M': 3600, '3M': h.source === 'Binance' ? 14400 : 86400, '6M': 86400, '1Y': 86400, ALL: 604800 }[range];
    chart.setData(pts, { currency: showChf ? 'CHF' : h.currency, intraday: ['1D', '1W', '1M'].includes(range), markers, bucket });
    chartReady = true;
    const src = el.querySelector('#a-src');
    if (src) src.textContent = `${h.source}${showChf && h.currency !== 'CHF' ? ' · mit historischen Wechselkursen in CHF' : ''} · ${pts.length} Datenpunkte`;
  } catch (e) {
    if (t !== token || !chart) return;
    chart.overlay(`<div>${icons.alert}<div class="mt8">Kursverlauf nicht verfügbar: ${esc(e.message)}</div><button class="btn sm mt16" id="a-retry">Erneut versuchen</button></div>`, 'err');
    el.querySelector('#a-retry')?.addEventListener('click', loadChart);
  }
}

function nearestTime(pts, t) {
  if (!pts.length || t < pts[0][0] - 86400 * 7) return null;
  let best = null;
  for (const p of pts) { if (p[0] <= t) best = p[0]; else break; }
  return best ?? pts[0][0];
}

export function update(reason) {
  if (!el || !ASSET_BY_ID.get(assetId)) return;
  if (reason === 'store' && store.get().transactions.length !== txCount) { txCount = store.get().transactions.length; loadChart(); }
  const a = /** @type {import('../config.js').Asset} */ (ASSET_BY_ID.get(assetId));
  const q = getQuote(assetId);
  const st = getStatus()[a.kind === 'crypto' ? 'crypto' : 'stocks'];
  const showOrig = store.get().settings.showOriginalCurrency;
  const watched = store.get().watchlist.includes(assetId);
  const wb = /** @type {HTMLElement} */ (el.querySelector('#a-watch'));
  wb.innerHTML = watched ? icons.starFill : icons.watchlist;
  wb.classList.toggle('on', watched);

  /** @type {HTMLElement} */ (el.querySelector('#a-notice')).innerHTML = st.ok === false
    ? notice('err', `<b>Live-Daten nicht erreichbar.</b> ${esc(st.error)}${q ? `<br/><span class="small muted">Letzter bekannter Kurs von ${dateTime(q.fetchedAt)}.</span>` : ''}`) : '';

  const priceEl = /** @type {HTMLElement} */ (el.querySelector('#a-price'));
  const chEl = /** @type {HTMLElement} */ (el.querySelector('#a-change'));
  if (q) {
    priceEl.innerHTML = `<span class="cur">CHF</span>${q.priceChf != null ? num(q.priceChf) : '–'}`;
    const changeChf = q.change != null && q.fx != null ? q.change * q.fx : null;
    chEl.innerHTML = `<span class="chip ${tone(q.changePct ?? 0)}">${changeChf != null ? signedChf(changeChf) : '–'} · ${pct(q.changePct)}</span>
      <span>${a.kind === 'crypto' ? '24 h' : 'heute'}</span>
      ${showOrig && q.currency !== 'CHF' ? `<span class="mono faint">${money(q.price, q.currency)}</span>` : ''}
      <span class="badge ${q.marketState === 'OPEN' ? 'open' : 'closed'}">${q.marketState === 'OPEN' ? 'offen' : 'geschlossen'}</span>`;
    /** @type {HTMLElement} */ (el.querySelector('#a-delay')).textContent = q.marketState === 'CLOSED'
      ? `Börse geschlossen · Schlusskurs vom ${dateTime(q.time)} · öffnet ${fmtOpen(nextOpen(assetId))}`
      : `${q.source === 'Binance live' ? 'Live · ' : ''}Kurszeit ${dateTime(q.time, true)}${q.stale ? ' · veraltet' : ''}`;
    if (chart && chartReady && !q.stale) chart.live(q.time, showChf ? q.priceChf : q.price);
  } else {
    priceEl.innerHTML = '<span class="sk" style="display:inline-block;width:180px">.</span>';
    chEl.innerHTML = '';
  }
  const ex = el.querySelector('#a-exch');
  if (ex && a.exchange) ex.textContent = ` · ${a.exchange}`;

  const f = q?.fx ?? (q ? fxRate(q.currency) : null);
  const toChf = (v) => (v != null && f != null ? v * f : null);
  const stat = (label, v, sub = '') => `<div><div class="label">${label}</div><div class="v">${v}</div>${sub ? `<div class="small faint mono">${sub}</div>` : ''}</div>`;
  /** @type {HTMLElement} */ (el.querySelector('#a-stats')).innerHTML = q ? [
    stat(a.kind === 'crypto' ? '24h-Hoch' : 'Tageshoch', chf(toChf(q.dayHigh), { precise: true }), showOrig && q.currency !== 'CHF' ? money(q.dayHigh, q.currency) : ''),
    stat(a.kind === 'crypto' ? '24h-Tief' : 'Tagestief', chf(toChf(q.dayLow), { precise: true }), showOrig && q.currency !== 'CHF' ? money(q.dayLow, q.currency) : ''),
    stat(a.kind === 'crypto' ? 'Volumen 24h' : 'Volumen', q.volume != null ? (q.volumeCurrency ? `CHF ${compact(q.volume)}` : `${compact(q.volume)} Stk.`) : 'nicht verfügbar'),
    stat('Währung / FX', q.currency === 'CHF' ? 'CHF' : `1 ${q.currency} = ${num(q.fx, { digits: 4 })}`, `${q.source} · ${time(q.fetchedAt)}`),
  ].join('') : '<div style="grid-column:1/-1" class="muted">Marktdaten werden geladen …</div>';

  // Position
  const pos = book().positions.get(assetId);
  /** @type {HTMLElement} */ (el.querySelector('#a-sell-d')).toggleAttribute('disabled', !pos);
  /** @type {HTMLElement} */ (el.querySelector('#a-sell-m')).toggleAttribute('disabled', !pos);
  const posEl = /** @type {HTMLElement} */ (el.querySelector('#a-pos'));
  if (pos) {
    const value = q?.priceChf != null ? pos.qty * q.priceChf : null;
    const pnl = value != null ? value - pos.cost : null;
    posEl.innerHTML = `<div class="kv-list">
      <div><span>Menge</span><span>${qty(pos.qty)} ${esc(a.symbol)}</span></div>
      <div><span>Ø Einkaufspreis</span><span>${chf(pos.avgCost, { precise: true })}</span></div>
      <div><span>Investiert (Einstand)</span><span>${chf(pos.cost)}</span></div>
      <div><span>Aktueller Wert</span><span>${value != null ? chf(value) : '–'}</span></div>
      <div class="total"><span>Gewinn / Verlust</span><span class="${tone(pnl ?? 0)}">${pnl != null ? `${signedChf(pnl)} · ${pct((pnl / pos.cost) * 100)}` : '–'}</span></div></div>
      <div class="flex wrap mt16"><button class="btn sm" data-cond="stop">Stop-Loss setzen</button><button class="btn sm" data-cond="takeprofit">Take-Profit setzen</button><button class="btn sm" data-cond="limit">Limit-Verkauf</button></div>`;
    posEl.querySelectorAll('[data-cond]').forEach((b) => b.addEventListener('click', () => openTrade(assetId, 'sell', { orderType: /** @type {any} */ (b).dataset.cond })));
  } else {
    posEl.innerHTML = `<div class="empty" style="padding:20px 0"><p>Du hältst dieses Asset nicht.</p><button class="btn buy" id="a-first">${esc(a.symbol)} kaufen</button></div>`;
    posEl.querySelector('#a-first')?.addEventListener('click', () => openTrade(assetId, 'buy'));
  }
  /** @type {HTMLElement} */ (el.querySelector('#a-orders')).innerHTML = ordersHtml(store.get().orders.filter((o) => o.assetId === assetId));
  /** @type {HTMLElement} */ (el.querySelector('#a-closed')).innerHTML = a.kind === 'stock' && q && q.marketState === 'CLOSED' && st.ok !== false
    ? notice('', `<b>Börse geschlossen.</b> Der angezeigte Kurs ist der echte letzte Schlusskurs (${dateTime(q.time)}) – am Wochenende und nachts wird nicht gehandelt. Nächste Öffnung: <b>${fmtOpen(nextOpen(assetId))}</b> (Handelszeit ${localHours(assetId)} Uhr). Käufe/Verkäufe werden bis dahin als Order vorgemerkt.`) : '';
  const txs = store.get().transactions.filter((t) => t.assetId === assetId).sort((x, y) => y.ts - x.ts);
  /** @type {HTMLElement} */ (el.querySelector('#a-tx')).innerHTML = txs.length ? txs.map(txLine).join('') : (store.get().orders.some((o) => o.assetId === assetId) ? '' : '<div class="empty" style="padding:20px 0"><p>Noch keine Transaktionen.</p></div>');
}

export function unmount() { token++; chart?.destroy(); chart = null; el = null; }
