// @ts-check
/** Wiederverwendbare Bausteine für mehrere Ansichten. */
import { ASSET_BY_ID, RANGES } from '../config.js';
import { getQuote, getStatus } from '../market.js';
import { avatar, esc, icons, sparkline, changeChip } from '../ui.js';
import { chf, num, money, dateTime, time, qty, signedChf, tone, ago, pct } from '../format.js';
import { store } from '../store.js';
import { nextOpen, fmtOpen } from '../session.js';
import { confirmDialog, toast } from '../ui.js';
import { ORDER_LABEL, distancePct } from '../engine.js';

export function rangeTabs(active, attr = 'data-range') {
  return `<div class="seg ranges" role="tablist" aria-label="Zeitraum">${RANGES.map((r) => `<button ${attr}="${r}" class="${r === active ? 'active' : ''}" role="tab" aria-selected="${r === active}">${r}</button>`).join('')}</div>`;
}

/** Statuszeile mit Quelle, Zeit und Verzögerung. */
export function dataStatusHtml(kind) {
  const s = getStatus();
  const st = kind === 'crypto' ? s.crypto : s.stocks;
  const src = kind === 'crypto' ? (st.source || 'Binance') : 'Yahoo Finance';
  if (st.ok === null) return `<span class="status-pill warn"><i class="led"></i>${src} · lädt …</span>`;
  if (!st.ok) return `<span class="status-pill err" title="${esc(st.error)}"><i class="led"></i>${src} · nicht erreichbar${st.fetchedAt ? ` · Stand ${time(st.fetchedAt)}` : ''}</span>`;
  return `<span class="status-pill ok"><i class="led"></i>${src} · aktualisiert ${time(st.fetchedAt)}</span>`;
}

/** Zeile in Markt-/Watchlist-Listen. */
export function assetRow(id, { actions = '' } = {}) {
  const a = ASSET_BY_ID.get(id);
  if (!a) return '';
  const q = getQuote(id);
  const watched = store.get().settings && store.get().watchlist.includes(id);
  const showOrig = store.get().settings.showOriginalCurrency;
  return `<div class="row" data-asset="${esc(id)}" tabindex="0" role="link" aria-label="${esc(a.name)}">
    <div class="who">${avatar(a)}<div class="t"><div class="n">${esc(a.name)}</div>
      <div class="s">${a.rank ? `<span class="faint">#${a.rank}</span>` : ''}${esc(a.symbol)}${a.highlight ? '<span class="badge red">Fokus</span>' : ''}${q?.stale ? '<span class="badge">alt</span>' : ''}</div></div></div>
    <div class="spark-cell">${sparkline(q?.spark)}</div>
    <div class="px">${q ? `<div data-px>${q.priceChf != null ? chf(q.priceChf, { precise: true }) : '–'}</div>${showOrig && q.currency !== 'CHF' ? `<div class="o">${money(q.price, q.currency)}</div>` : ''}` : '<div class="sk" style="width:90px;margin-left:auto">.</div>'}</div>
    <div class="chg">${q ? changeChip(q.changePct) : '<span class="chip sk" style="width:60px">.</span>'}</div>
    <div class="acts">
      <button class="icon-btn ${watched ? 'on' : ''}" data-watch="${esc(id)}" aria-label="${watched ? 'Von Watchlist entfernen' : 'Zur Watchlist hinzufügen'}">${watched ? icons.starFill : icons.watchlist}</button>
      ${actions || `<button class="btn sm" data-buy="${esc(id)}">Kaufen</button>`}
    </div>
  </div>`;
}

/** Aktualisiert nur Kurs-, Änderungs- und Sparkline-Zellen (kein Flackern, Fokus bleibt). */
export function patchRows(root) {
  const showOrig = store.get().settings.showOriginalCurrency;
  root.querySelectorAll('.row[data-asset]').forEach((row) => {
    const id = /** @type {HTMLElement} */ (row).dataset.asset || '';
    const q = getQuote(id);
    if (!q) return;
    const px = row.querySelector('.px');
    const chg = row.querySelector('.chg');
    const sp = row.querySelector('.spark-cell');
    if (px) {
      const old = parseFloat(px.getAttribute('data-v') || 'NaN');
      const html = `<div data-px>${q.priceChf != null ? chf(q.priceChf, { precise: true }) : '–'}</div>${showOrig && q.currency !== 'CHF' ? `<div class="o">${money(q.price, q.currency)}</div>` : ''}`;
      if (px.innerHTML !== html) {
        px.innerHTML = html;
        if (Number.isFinite(old) && q.priceChf != null && q.priceChf !== old) {
          const d = /** @type {HTMLElement} */ (px.firstElementChild);
          d.classList.add(q.priceChf > old ? 'flash-up' : 'flash-down');
        }
      }
      if (q.priceChf != null) px.setAttribute('data-v', String(q.priceChf));
    }
    if (chg) { const h = changeChip(q.changePct); if (chg.innerHTML !== h) chg.innerHTML = h; }
    if (sp && q.spark?.length && sp.getAttribute('data-n') !== String(q.spark.length) + q.spark[q.spark.length - 1]) {
      sp.innerHTML = sparkline(q.spark);
      sp.setAttribute('data-n', String(q.spark.length) + q.spark[q.spark.length - 1]);
    }
    row.querySelectorAll('.badge').forEach((b) => { if (b.textContent === 'alt' && !q.stale) b.remove(); });
  });
}

/** Verknüpft Standard-Aktionen in Listen. */
export function bindRows(root, { onOpen, onBuy, onWatch }) {
  root.addEventListener('click', (e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    const w = t.closest('[data-watch]');
    if (w) { e.stopPropagation(); onWatch(/** @type {HTMLElement} */ (w).dataset.watch); return; }
    const b = t.closest('[data-buy]');
    if (b) { e.stopPropagation(); onBuy(/** @type {HTMLElement} */ (b).dataset.buy); return; }
    if (t.closest('[data-stop]')) return;
    const r = t.closest('[data-asset]');
    if (r) onOpen(/** @type {HTMLElement} */ (r).dataset.asset);
  });
  root.addEventListener('keydown', (e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    if (e.key === 'Enter' && t.matches('[data-asset]')) onOpen(t.dataset.asset);
  });
}

/** Kompakte Transaktionszeile. */
export function txLine(tx) {
  const a = ASSET_BY_ID.get(tx.assetId) || { symbol: tx.symbol, kind: tx.kind, name: tx.name };
  return `<div class="row" data-asset="${esc(tx.assetId)}" style="grid-template-columns:minmax(0,1fr) auto">
    <div class="who">${avatar(a)}<div class="t"><div class="n">${tx.side === 'buy' ? 'Kauf' : 'Verkauf'} · ${esc(tx.name)}</div>
    <div class="s">${dateTime(tx.ts)} · ${qty(tx.qty)} ${esc(tx.symbol)}</div></div></div>
    <div class="px"><div class="${tx.side === 'buy' ? '' : 'pos'}">${tx.side === 'buy' ? '−' : '+'}${chf(Math.abs(tx.cashDelta))}</div>
    ${tx.side === 'sell' ? `<div class="o ${tone(tx.realized)}">${signedChf(tx.realized)}</div>` : `<div class="o">@ ${chf(tx.priceChf, { precise: true })}</div>`}</div>
  </div>`;
}

export { ago, num };

/** Liste offener Orders mit Zielkurs und aktuellem Abstand. */
export function ordersHtml(orders) {
  if (!orders.length) return '';
  return orders.map((o) => {
    const a = ASSET_BY_ID.get(o.assetId) || { symbol: o.symbol, kind: o.kind, name: o.name };
    const q = getQuote(o.assetId);
    const now = q?.priceChf ?? null;
    const est = now ?? o.estPriceChf;
    const type = o.orderType || 'market';
    const dist = o.targetPrice && now ? distancePct(o.targetPrice, now) : null;
    const when = type === 'market'
      ? `Ausführung ab ${fmtOpen(nextOpen(o.assetId))}`
      : `Ziel ${chf(o.targetPrice, { precise: true })}${dist != null ? ` · Abstand <span class="${tone(dist)}">${pct(dist)}</span>` : ''}${now != null ? ` · jetzt ${chf(now, { precise: true })}` : ''}`;
    const ref = o.targetPrice || est;
    return `<div class="row" data-asset="${esc(o.assetId)}" style="grid-template-columns:minmax(0,1fr) auto auto">
      <div class="who">${avatar(a)}<div class="t"><div class="n"><span class="badge">${ORDER_LABEL[type]}</span> ${o.side === 'buy' ? 'Kauf' : 'Verkauf'} · ${esc(o.name)}${o.ocoId ? ' <span class="faint small">(OCO)</span>' : ''}</div>
        <div class="s" style="white-space:normal">${when}</div>${o.note ? `<div class="small faint" style="margin-top:2px">„${esc(o.note)}“</div>` : ''}</div></div>
      <div class="px"><div>${o.side === 'buy' ? chf(o.amountChf) : `${qty(o.qty)} ${esc(o.symbol)}`}</div>
        <div class="o">${o.side === 'buy' ? `≈ ${qty((o.amountChf || 0) / ref)} ${esc(o.symbol)}` : `≈ ${chf((o.qty || 0) * ref)}`}</div></div>
      <div class="acts" data-stop><button class="btn sm danger" data-cancel="${esc(o.id)}">Stornieren</button></div></div>`;
  }).join('');
}

/** Stornieren-Knöpfe verdrahten. */
export function bindCancel(root) {
  root.addEventListener('click', async (e) => {
    const b = /** @type {HTMLElement} */ (e.target).closest('[data-cancel]');
    if (!b) return;
    e.stopPropagation();
    e.preventDefault();
    const id = /** @type {HTMLElement} */ (b).dataset.cancel;
    const o = store.get().orders.find((x) => x.id === id);
    if (!o) return;
    const ok = await confirmDialog({ title: 'Order stornieren?', text: `${ORDER_LABEL[o.orderType || 'market']}-${o.side === 'buy' ? 'Kauforder' : 'Verkaufsorder'} für ${esc(o.name)} wird gelöscht. ${o.side === 'buy' ? `Die reservierten ${chf((o.amountChf || 0) + (o.fee || 0))} werden wieder frei.` : 'Die reservierten Stück werden wieder frei.'}`, confirmLabel: 'Stornieren', danger: true });
    if (ok) { store.cancelOrder(id); toast('Order storniert'); }
  }, true);
}
