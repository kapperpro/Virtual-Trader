// @ts-check
import { ASSET_BY_ID } from '../config.js';
import { store } from '../store.js';
import { valuation, book, availableCash, reserved } from '../context.js';
import { avatar, esc, donut, PALETTE, emptyState, notice } from '../ui.js';
import { chf, signedChf, pct, tone, qty } from '../format.js';
import { openTrade } from '../trade.js';
import { maxDrawdown, winRate, assetClasses } from '../metrics.js';
import { loadPortfolioHistory } from '../portfolio-history.js';
import { dateTime } from '../format.js';

let dd = { key: '', value: /** @type {any} */ (null), loading: false, error: '' };

let el = null;

export function mount(root) {
  el = root;
  el.innerHTML = `
    <div class="page-head"><div><h1>Portfolio</h1><p>Alle Positionen, bewertet mit aktuellen Kursen in CHF</p></div></div>
    <div id="p-warn"></div>
    <section class="grid kpis" id="p-kpis"></section>
    <section class="grid three mt16" id="p-metrics"></section>
    <section class="grid halves mt16">
      <div class="card"><div class="card-head"><h2>Aufteilung</h2><span class="label">inkl. Guthaben</span></div><div id="p-alloc"></div></div>
      <div class="card"><div class="card-head"><h2>Performance je Position</h2><span class="label">nicht realisiert</span></div><div id="p-perf"></div></div>
    </section>
    <section class="card mt16">
      <div class="card-head"><h2>Positionen</h2><span class="label" id="p-count"></span></div>
      <div class="table-wrap collapse"><table class="data"><thead><tr>
        <th>Asset</th><th class="r">Einheiten</th><th class="r">Ø Einkauf</th><th class="r">Investiert</th><th class="r">Kurs</th><th class="r">Marktwert</th><th class="r">G/V CHF</th><th class="r">G/V %</th><th class="r">Anteil</th><th></th>
      </tr></thead><tbody id="p-rows"></tbody></table></div>
      <div class="mcards" id="p-cards"></div>
      <div id="p-empty"></div>
    </section>
    <section class="grid halves mt16">
      <div class="card"><div class="card-head"><h2>Beste Investments</h2></div><div class="list" id="p-best"></div></div>
      <div class="card"><div class="card-head"><h2>Schlechteste Investments</h2></div><div class="list" id="p-worst"></div></div>
    </section>`;
  el.addEventListener('click', (e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    const tr = t.closest('[data-trade]');
    if (tr) { e.stopPropagation(); const [id, side] = String(/** @type {HTMLElement} */ (tr).dataset.trade).split('|'); openTrade(id, /** @type {any} */ (side)); return; }
    const r = t.closest('[data-asset]');
    if (r) location.hash = `#/asset/${encodeURIComponent(/** @type {HTMLElement} */ (r).dataset.asset || '')}`;
  });
  update();
}

/** Max Drawdown aus dem echten Portfolio-Verlauf (seit Kontoeröffnung). */
async function loadDrawdown() {
  const s = store.get();
  const key = `${s.createdAt}:${s.transactions.length}:${Math.floor(Date.now() / 600_000)}`;
  if (dd.key === key || dd.loading) return;
  dd.loading = true;
  try {
    const h = await loadPortfolioHistory(s, 'ALL');
    dd = { key, value: h.points.length ? maxDrawdown(h.points) : null, loading: false, error: h.error || '' };
  } catch (e) {
    dd = { key, value: null, loading: false, error: e.message };
  }
  if (el) renderMetrics();
}

function renderMetrics() {
  const v = valuation();
  const s = store.get();
  const wr = winRate(s.transactions);
  const ac = assetClasses(v.rows, v.cash);
  const ddv = dd.value;
  const box = /** @type {HTMLElement} */ (el.querySelector('#p-metrics'));
  box.innerHTML = `
    <div class="card kpi"><div class="label">Max Drawdown</div>
      <div class="value ${ddv && ddv.pct < -0.004 ? 'neg' : ''}">${ddv ? pct(ddv.pct) : dd.loading || !dd.key ? '…' : '–'}</div>
      <div class="sub">${ddv && ddv.pct < -0.005 ? `Hoch ${dateTime(ddv.peakT)} → Tief ${dateTime(ddv.troughT)}` : dd.error ? esc(dd.error) : ddv ? 'bisher kein Rückgang vom Höchststand' : 'grösster Rückgang vom Höchststand'}</div></div>
    <div class="card kpi"><div class="label">Win-Rate</div>
      <div class="value">${wr.pct == null ? '–' : `${wr.pct.toFixed(1)}%`}</div>
      <div class="sub">${wr.total ? `${wr.wins} von ${wr.total} Verkäufen mit Gewinn` : 'noch keine Verkäufe'}</div></div>
    <div class="card kpi"><div class="label">Anlageklassen</div>
      <div class="classbar" aria-label="Aufteilung">
        <i style="width:${ac.stocksPct}%;background:#7aa7ff" title="Aktien"></i><i style="width:${ac.cryptoPct}%;background:#e8b339" title="Krypto"></i><i style="width:${ac.cashPct}%;background:var(--surface-3)" title="Guthaben"></i>
      </div>
      <div class="sub classlegend"><span><b style="background:#7aa7ff"></b>Aktien ${ac.stocksPct.toFixed(0)}%</span><span><b style="background:#e8b339"></b>Krypto ${ac.cryptoPct.toFixed(0)}%</span><span><b style="background:var(--surface-3)"></b>CHF ${ac.cashPct.toFixed(0)}%</span></div></div>`;
}

export function update() {
  if (!el) return;
  renderMetrics();
  loadDrawdown();
  const v = valuation();
  const b = book();
  const s = store.get();
  /** @type {HTMLElement} */ (el.querySelector('#p-warn')).innerHTML = !v.complete && v.rows.length
    ? notice('warn', 'Für mindestens eine Position fehlt ein aktueller Kurs. Betroffene Werte werden mit „–“ angezeigt, bis Daten verfügbar sind.') : '';

  const k = (label, value, sub, cls = '') => `<div class="card kpi"><div class="label">${label}</div><div class="value ${cls}">${value}</div><div class="sub">${sub}</div></div>`;
  const totalReturn = v.complete ? v.pnl : null;
  /** @type {HTMLElement} */ (el.querySelector('#p-kpis')).innerHTML = [
    k('Gesamtvermögen', v.complete ? chf(v.total) : '–', 'aktuell'),
    k('Verfügbar', chf(availableCash()), reserved().cash ? `${chf(reserved().cash)} reserviert` : 'Guthaben'),
    k('Marktwert', v.complete ? chf(v.marketValue) : '–', `${b.positions.size} Positionen`),
    k('Nicht realisiert', v.complete ? signedChf(v.unrealized) : '–', 'offene Positionen', v.complete ? tone(v.unrealized) : ''),
    k('Realisiert', signedChf(v.realized), `Gebühren ${chf(b.fees)}`, tone(v.realized)),
    k('Gesamtrendite', totalReturn != null ? pct(v.pnlPct) : '–', totalReturn != null ? signedChf(totalReturn) : '', totalReturn != null ? tone(totalReturn) : ''),
  ].join('');

  const rows = [...v.rows].sort((x, y) => (y.value ?? 0) - (x.value ?? 0));
  /** @type {HTMLElement} */ (el.querySelector('#p-count')).textContent = `${rows.length} offen`;
  const total = v.total || 1;

  // Aufteilung
  const segs = rows.filter((r) => r.value != null).map((r, i) => ({ label: r.symbol, value: /** @type {number} */ (r.value), color: PALETTE[(i + 1) % PALETTE.length] }));
  segs.push({ label: 'Guthaben', value: v.cash, color: 'var(--surface-3)' });
  /** @type {HTMLElement} */ (el.querySelector('#p-alloc')).innerHTML = `<div class="alloc">
    ${donut(segs, v.complete ? chf(v.total, { noPrefix: true }) : '–', 'CHF GESAMT')}
    <div class="legend">${segs.map((sg) => `<div><i style="background:${sg.color}${sg.label === 'Guthaben' ? ';border:1px solid var(--line-strong)' : ''}"></i><span>${esc(sg.label)}</span><span class="mono muted">${chf(sg.value)}</span><span class="mono">${((sg.value / total) * 100).toFixed(1)}%</span></div>`).join('')}</div></div>`;

  // Performance-Balken
  const perf = rows.filter((r) => r.pnlPct != null);
  const maxAbs = Math.max(5, ...perf.map((r) => Math.abs(/** @type {number} */ (r.pnlPct))));
  /** @type {HTMLElement} */ (el.querySelector('#p-perf')).innerHTML = perf.length ? `<div class="bars">${perf.map((r) => {
    const p = /** @type {number} */ (r.pnlPct);
    const w = (Math.abs(p) / maxAbs) * 50;
    return `<div class="bar-row" data-asset="${esc(r.assetId)}" style="cursor:pointer"><span class="mono">${esc(r.symbol)}</span>
      <div class="bar-track"><div class="bar-fill" style="${p >= 0 ? `left:50%;width:${w}%;background:var(--pos)` : `right:50%;width:${w}%;background:var(--neg)`}"></div></div>
      <span class="mono ${tone(p)}" style="text-align:right">${pct(p)}</span></div>`;
  }).join('')}</div><div class="small faint mt16">Skala ±${maxAbs.toFixed(1)}% · Mitte = Einstand</div>` : emptyState({ glyph: '···', title: 'Keine Daten', text: 'Kaufe ein Asset, um die Performance zu sehen.' });

  // Tabelle
  const share = (r) => (r.value != null ? `${((r.value / total) * 100).toFixed(1)}%` : '–');
  /** @type {HTMLElement} */ (el.querySelector('#p-rows')).innerHTML = rows.map((r) => {
    const a = ASSET_BY_ID.get(r.assetId) || { symbol: r.symbol, kind: r.kind, name: r.name };
    return `<tr class="click" data-asset="${esc(r.assetId)}">
      <td><div class="flex">${avatar(a)}<div><div>${esc(r.name)}</div><div class="small faint mono">${esc(r.symbol)}</div></div></div></td>
      <td class="r mono">${qty(r.qty)}</td><td class="r mono">${chf(r.avgCost, { precise: true })}</td><td class="r mono">${chf(r.cost)}</td>
      <td class="r mono">${r.priceChf != null ? chf(r.priceChf, { precise: true }) : '–'}</td><td class="r mono">${r.value != null ? chf(r.value) : '–'}</td>
      <td class="r mono ${tone(r.pnl ?? 0)}">${r.pnl != null ? signedChf(r.pnl) : '–'}</td><td class="r mono ${tone(r.pnl ?? 0)}">${r.pnlPct != null ? pct(r.pnlPct) : '–'}</td>
      <td class="r mono">${share(r)}</td>
      <td class="r"><button class="btn sm" data-trade="${esc(r.assetId)}|sell">Verkaufen</button></td></tr>`;
  }).join('');
  /** @type {HTMLElement} */ (el.querySelector('#p-cards')).innerHTML = rows.map((r) => {
    const a = ASSET_BY_ID.get(r.assetId) || { symbol: r.symbol, kind: r.kind, name: r.name };
    return `<div class="mcard" data-asset="${esc(r.assetId)}">
      <div class="top">${avatar(a)}<div style="flex:1;min-width:0"><div>${esc(r.name)}</div><div class="small faint mono">${qty(r.qty)} ${esc(r.symbol)} · ${share(r)}</div></div>
        <div style="text-align:right"><div class="mono">${r.value != null ? chf(r.value) : '–'}</div><div class="small mono ${tone(r.pnl ?? 0)}">${r.pnl != null ? `${signedChf(r.pnl)} · ${pct(r.pnlPct)}` : '–'}</div></div></div>
      <div class="kv small"><div><span class="faint">Ø Einkauf</span><span class="mono">${chf(r.avgCost, { precise: true })}</span></div>
        <div><span class="faint">Investiert</span><span class="mono">${chf(r.cost)}</span></div>
        <div><span class="faint">Kurs</span><span class="mono">${r.priceChf != null ? chf(r.priceChf, { precise: true }) : '–'}</span></div>
        <div style="display:flex;align-items:flex-end;justify-content:flex-end"><button class="btn sm" data-trade="${esc(r.assetId)}|sell">Verkaufen</button></div></div></div>`;
  }).join('');
  /** @type {HTMLElement} */ (el.querySelector('#p-empty')).innerHTML = rows.length ? '' : emptyState({
    glyph: '0', title: 'Noch keine Positionen', text: `Du hast CHF ${v.cash.toFixed(2)} verfügbar.`, actionHtml: '<a class="btn primary" href="#/markets">Zu den Märkten</a>',
  });

  // Beste / schlechteste (offen + realisiert je Asset)
  const perAsset = new Map();
  for (const r of rows) perAsset.set(r.assetId, { id: r.assetId, name: r.name, symbol: r.symbol, kind: r.kind, pnl: r.pnl ?? 0, open: true });
  for (const tx of s.transactions) {
    if (tx.side !== 'sell') continue;
    const e = perAsset.get(tx.assetId) || { id: tx.assetId, name: tx.name, symbol: tx.symbol, kind: tx.kind, pnl: 0, open: false };
    e.pnl += tx.realized ?? 0;
    perAsset.set(tx.assetId, e);
  }
  const ranked = [...perAsset.values()].sort((x, y) => y.pnl - x.pnl);
  const line = (e) => {
    const a = ASSET_BY_ID.get(e.id) || { symbol: e.symbol, kind: e.kind };
    return `<div class="row" data-asset="${esc(e.id)}" style="grid-template-columns:minmax(0,1fr) auto"><div class="who">${avatar(a)}<div class="t"><div class="n">${esc(e.name)}</div><div class="s">${esc(e.symbol)} · ${e.open ? 'offen + realisiert' : 'nur realisiert'}</div></div></div>
      <div class="px ${tone(e.pnl)}">${signedChf(e.pnl)}</div></div>`;
  };
  const best = ranked.filter((e) => e.pnl > 0).slice(0, 3);
  const worst = ranked.filter((e) => e.pnl < 0).reverse().slice(0, 3);
  /** @type {HTMLElement} */ (el.querySelector('#p-best')).innerHTML = best.length ? best.map(line).join('') : '<div class="empty" style="padding:18px"><p>Noch keine Gewinner.</p></div>';
  /** @type {HTMLElement} */ (el.querySelector('#p-worst')).innerHTML = worst.length ? worst.map(line).join('') : '<div class="empty" style="padding:18px"><p>Noch keine Verlierer.</p></div>';
}

export function unmount() { el = null; }
