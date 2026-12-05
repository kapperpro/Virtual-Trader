// @ts-check
import { ASSET_BY_ID } from '../config.js';
import { store } from '../store.js';
import { getQuote } from '../market.js';
import { book, valuation, availableCash, reserved } from '../context.js';
import { loadPortfolioHistory } from '../portfolio-history.js';
import { createPortfolioChart } from '../charts.js';
import { avatar, esc, emptyState, setNum, icons } from '../ui.js';
import { chf, signedChf, pct, tone, qty, time, dateTime, shortDate } from '../format.js';
import { rangeTabs, txLine, dataStatusHtml, ordersHtml, bindCancel } from './shared.js';
import { openTxInfo } from './txinfo.js';
import { openTrade } from '../trade.js';

let range = /** @type {import('../config.js').RangeKey} */ ('ALL');
let chart = null;
let el = null;
let loadToken = 0;
let lastSource = '';
let lastTotal = null;

export function mount(root) {
  el = root;
  const s = store.get();
  el.innerHTML = `
    <div class="page-head">
      <div><h1>Dashboard</h1><p>Paper Trading mit virtuellem Geld · Konto seit ${shortDate(s.createdAt)}</p></div>
      <div class="flex wrap" id="d-status"></div>
    </div>

    <section class="card hero dots" aria-label="Portfolio-Entwicklung">
      <div class="hero-top">
        <div>
          <div class="label">Gesamtvermögen</div>
          <div class="hero-value" id="d-total"><span class="cur">CHF</span><span>–</span></div>
          <div class="hero-sub"><span class="chip" id="d-pnl">–</span><span id="d-pnl-sub">seit Start mit ${chf(s.startCapital)}</span></div>
        </div>
        <div>${rangeTabs(range)}</div>
      </div>
      <div class="toggles mt16" id="d-toggles"></div>
      <div class="chart-box" id="d-chart"></div>
      <div class="tx-strip" id="d-strip"></div>
      <div class="chart-foot"><span id="d-source">–</span><span>Zoomen: Mausrad/Pinch · Verschieben: ziehen</span></div>
    </section>

    <div id="d-empty"></div>
    <section class="card mt16 hidden" id="d-orders-card">
      <div class="card-head"><h2>Offene Orders</h2><span class="label">Limit · Stop-Loss · Take-Profit · vorgemerkt</span></div>
      <div class="list" id="d-orders"></div>
    </section>

    <section class="grid kpis mt16" id="d-kpis"></section>

    <section class="grid two mt16">
      <div class="card">
        <div class="card-head"><h2>Positionen</h2><a class="more" href="#/portfolio">Alle ansehen →</a></div>
        <div class="list" id="d-positions"></div>
      </div>
      <div class="card">
        <div class="card-head"><h2>Letzte Transaktionen</h2><a class="more" href="#/transactions">Historie →</a></div>
        <div class="list" id="d-tx"></div>
      </div>
    </section>`;

  el.querySelectorAll('[data-range]').forEach((b) => b.addEventListener('click', () => {
    range = /** @type {any} */ (b).dataset.range;
    el.querySelectorAll('[data-range]').forEach((x) => { x.classList.toggle('active', x === b); x.setAttribute('aria-selected', String(x === b)); });
    loadChart();
  }));
  el.querySelector('#d-positions')?.addEventListener('click', (e) => {
    const r = /** @type {HTMLElement} */ (e.target).closest('[data-asset]');
    if (r) location.hash = `#/asset/${encodeURIComponent(/** @type {HTMLElement} */ (r).dataset.asset || '')}`;
  });
  el.querySelector('#d-tx')?.addEventListener('click', (e) => {
    const r = /** @type {HTMLElement} */ (e.target).closest('[data-asset]');
    if (r) location.hash = `#/asset/${encodeURIComponent(/** @type {HTMLElement} */ (r).dataset.asset || '')}`;
  });
  el.querySelector('#d-strip')?.addEventListener('click', (e) => {
    const p = /** @type {HTMLElement} */ (e.target).closest('[data-tx]');
    if (p) openTxInfo(/** @type {HTMLElement} */ (p).dataset.tx);
  });

  bindCancel(/** @type {HTMLElement} */ (el.querySelector('#d-orders-card')));
  el.querySelector('#d-orders')?.addEventListener('click', (e) => {
    const r = /** @type {HTMLElement} */ (e.target).closest('[data-asset]');
    if (r && !/** @type {HTMLElement} */ (e.target).closest('[data-stop]')) location.hash = `#/asset/${encodeURIComponent(/** @type {HTMLElement} */ (r).dataset.asset || '')}`;
  });
  renderToggles();
  chart = createPortfolioChart(/** @type {HTMLElement} */ (el.querySelector('#d-chart')), { onMarkerClick: openTxInfo });
  renderNumbers();
  renderLists();
  loadChart();
}

function renderToggles() {
  const c = store.get().settings.chart;
  const items = [
    ['startLine', 'Startkapital', '<i class="dashed"></i>'],
    ['investedLine', 'Eingesetztes Kapital', '<i style="color:#7aa7ff"></i>'],
    ['benchmark', 'S&P 500 (CHF)', '<i style="color:#e8b339"></i>'],
    ['markers', 'Transaktionen', '<span style="color:var(--pos)">▲</span><span style="color:var(--neg);margin-left:-4px">▼</span>'],
  ];
  const box = /** @type {HTMLElement} */ (el.querySelector('#d-toggles'));
  box.innerHTML = items.map(([k, label, ic]) => `<button class="toggle ${c[k] ? 'on' : ''}" data-toggle="${k}" aria-pressed="${!!c[k]}">${ic}${label}</button>`).join('');
  box.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', () => {
    const k = /** @type {any} */ (b).dataset.toggle;
    store.update((s) => { s.settings.chart[k] = !s.settings.chart[k]; }, { silent: true });
    renderToggles();
    loadChart();
  }));
}

async function loadChart() {
  if (!chart) return;
  const token = ++loadToken;
  chart.overlay('<span class="faint">Verlauf wird aus historischen Kursen berechnet …</span>');
  const s = store.get();
  try {
    const h = await loadPortfolioHistory(s, range, { benchmark: s.settings.chart.benchmark });
    if (token !== loadToken || !chart) return;
    if (h.error) {
      chart.setData({ points: [], startCapital: s.startCapital, markers: [], benchmark: null, show: s.settings.chart });
      chart.overlay(`<div>${icons.alert}<div class="mt8">${esc(h.error)}</div><button class="btn sm mt16" id="d-retry">Erneut versuchen</button></div>`, 'err');
      el.querySelector('#d-retry')?.addEventListener('click', loadChart);
      setSource('Fehler beim Laden der Kursdaten');
      return;
    }
    lastSource = h.source;
    chart.setData({ points: h.points, startCapital: s.startCapital, markers: h.markers, benchmark: h.benchmark, show: s.settings.chart });
    const stepTxt = h.step >= 86400 ? 'Tageswerte' : h.step >= 3600 ? 'Stundenwerte' : `${h.step / 60}-Min.-Werte`;
    let src = h.source === 'reconstructed'
      ? `Aus echten historischen Kursen & Wechselkursen berechnet · ${stepTxt} · ${time(Date.now())}`
      : `Gespeicherte Datenpunkte (Kursreihe für ${h.failed.map((id) => ASSET_BY_ID.get(id)?.symbol || id).join(', ')} nicht verfügbar)`;
    if (h.benchmarkError) src += ' · S&P 500 nicht verfügbar';
    setSource(src);
    renderStrip(h.markers);
  } catch (e) {
    if (token !== loadToken || !chart) return;
    chart.overlay(`<div>${esc(e.message || 'Unbekannter Fehler')}</div>`, 'err');
  }
}

function setSource(t) {
  const n = el?.querySelector('#d-source');
  if (n) n.textContent = t;
}

function renderStrip(markers) {
  const strip = /** @type {HTMLElement} */ (el.querySelector('#d-strip'));
  const txs = store.get().transactions;
  const inRange = markers.map((m) => txs.find((t) => t.id === m.id)).filter(Boolean).reverse();
  strip.innerHTML = inRange.slice(0, 30).map((t) => `<button class="tx-pill" data-tx="${esc(t.id)}" title="${dateTime(t.ts)}">
    <span class="m ${t.side}">${t.side === 'buy' ? '▲' : '▼'}</span>${esc(t.symbol)} <span class="faint mono">${chf(Math.abs(t.cashDelta))}</span></button>`).join('');
  strip.classList.toggle('hidden', !inRange.length);
}

function renderNumbers() {
  if (!el) return;
  const v = valuation();
  const b = book();
  const s = store.get();
  const totalEl = el.querySelector('#d-total span:last-child');
  setNum(/** @type {HTMLElement} */ (totalEl), v.complete ? new Intl.NumberFormat('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v.total) : '–',
    lastTotal != null && v.complete ? Math.sign(v.total - lastTotal) : 0);
  if (v.complete) lastTotal = v.total;
  const pnlEl = /** @type {HTMLElement} */ (el.querySelector('#d-pnl'));
  pnlEl.className = `chip ${v.complete ? tone(v.pnl) : ''}`;
  pnlEl.textContent = v.complete ? `${signedChf(v.pnl)} · ${pct(v.pnlPct)}` : 'Kurse werden geladen …';

  const status = el.querySelector('#d-status');
  if (status) {
    const kinds = new Set([...b.positions.values()].map((p) => p.kind));
    if (!kinds.size) kinds.add('stock');
    status.innerHTML = [...kinds].map((k) => dataStatusHtml(k)).join('');
  }

  const kpis = /** @type {HTMLElement} */ (el.querySelector('#d-kpis'));
  const k = (label, value, sub = '', cls = '') => `<div class="card kpi"><div class="label">${label}</div><div class="value ${cls}">${value}</div><div class="sub">${sub}</div></div>`;
  kpis.innerHTML = [
    k('Gesamtvermögen', v.complete ? chf(v.total) : '–', 'Guthaben + Investments'),
    k('Verfügbar', chf(availableCash()), reserved().cash ? `${chf(reserved().cash)} für Orders reserviert` : 'virtuelles Guthaben'),
    k('Investments', v.complete ? chf(v.marketValue) : '–', `Einstand ${chf(b.invested)}`),
    k('Gewinn / Verlust', v.complete ? signedChf(v.pnl) : '–', `realisiert ${signedChf(v.realized)}`, v.complete ? tone(v.pnl) : ''),
    k('Rendite', v.complete ? pct(v.pnlPct) : '–', `auf ${chf(s.startCapital)}`, v.complete ? tone(v.pnl) : ''),
    k('Anzahl Positionen', String(b.positions.size), `${s.transactions.length} Transaktionen`),
  ].join('');

  // Leerer Zustand
  const empty = /** @type {HTMLElement} */ (el.querySelector('#d-empty'));
  if (!s.transactions.length && !s.orders.length) {
    empty.innerHTML = `<div class="card mt16">${emptyState({
      glyph: String(Math.round(s.startCapital)).slice(0, 6), title: `Dein virtuelles Startkapital: ${chf(s.startCapital)}`,
      text: 'Kaufe deine erste Aktie oder Kryptowährung. Jede Transaktion erscheint danach als Markierung im Diagramm.',
      actionHtml: '<div class="flex" style="justify-content:center;flex-wrap:wrap"><a class="btn primary" href="#/markets">Märkte entdecken</a><button class="btn" id="d-ttwo">Take-Two (TTWO) kaufen</button></div>',
    })}</div>`;
    empty.querySelector('#d-ttwo')?.addEventListener('click', () => openTrade('TTWO', 'buy'));
  } else empty.innerHTML = '';
}

function renderLists() {
  if (!el) return;
  const v = valuation();
  const rows = [...v.rows].sort((a, b) => (b.value ?? 0) - (a.value ?? 0)).slice(0, 6);
  const pos = /** @type {HTMLElement} */ (el.querySelector('#d-positions'));
  pos.innerHTML = rows.length ? rows.map((r) => {
    const a = ASSET_BY_ID.get(r.assetId) || { symbol: r.symbol, kind: r.kind, name: r.name };
    return `<div class="row" data-asset="${esc(r.assetId)}" style="grid-template-columns:minmax(0,1fr) auto">
      <div class="who">${avatar(a)}<div class="t"><div class="n">${esc(r.name)}</div><div class="s">${qty(r.qty)} ${esc(r.symbol)}</div></div></div>
      <div class="px"><div>${r.value != null ? chf(r.value) : '–'}</div><div class="o ${tone(r.pnl ?? 0)}">${r.pnl != null ? `${signedChf(r.pnl)} · ${pct(r.pnlPct)}` : 'kein Kurs'}</div></div></div>`;
  }).join('') : emptyState({ glyph: '···', title: 'Noch keine Positionen', text: 'Gekaufte Assets erscheinen hier.' });
  const orders = store.get().orders;
  /** @type {HTMLElement} */ (el.querySelector('#d-orders-card')).classList.toggle('hidden', !orders.length);
  /** @type {HTMLElement} */ (el.querySelector('#d-orders')).innerHTML = ordersHtml(orders);
  const txs = [...store.get().transactions].sort((a, b) => b.ts - a.ts).slice(0, 6);
  const txEl = /** @type {HTMLElement} */ (el.querySelector('#d-tx'));
  txEl.innerHTML = txs.length ? txs.map(txLine).join('') : emptyState({ glyph: '···', title: 'Noch keine Transaktionen', text: 'Deine Käufe und Verkäufe werden hier aufgelistet.' });
}

/** @param {'market'|'store'} reason */
export function update(reason) {
  if (!el) return;
  renderNumbers();
  renderLists();
  if (reason === 'store') { loadChart(); return; }
  // Live-Punkt anhängen (ohne Zoom zurückzusetzen)
  const v = valuation();
  const fresh = [...book().positions.keys()].every((id) => { const q = getQuote(id); return q && !q.stale; });
  if (chart && v.complete && fresh && lastSource === 'reconstructed') {
    chart.updateLast({ t: Math.floor(Date.now() / 1000), total: v.total, cash: v.cash, invested: v.invested });
  }
}

export function unmount() {
  loadToken++;
  chart?.destroy();
  chart = null;
  el = null;
}
