// @ts-check
/**
 * Historischer Portfolio-Verlauf.
 *
 * Prinzip: Zu jedem Zeitpunkt t ist aus den gespeicherten Transaktionen exakt bekannt,
 * wie viel Guthaben und welche Stückzahlen ich hielt. Bewertet wird mit dem echten
 * historischen Kurs (in CHF, mit historischem Wechselkurs) zum Zeitpunkt t.
 * Es wird also NICHT der heutige Wert zurückprojiziert und es werden keine Werte erfunden:
 * fehlt eine Kursreihe, wird stattdessen auf die laufend gespeicherten Datenpunkte zurückgegriffen.
 */
import { valueAt } from './market.js';
import { round8 } from './format.js';

/** Auflösung (Sekunden) passend zur Spannweite. */
export function stepFor(spanSec) {
  if (spanSec <= 2 * 86400) return 300;
  if (spanSec <= 10 * 86400) return 1800;
  if (spanSec <= 90 * 86400) return 3600;
  return 86400;
}

/**
 * @typedef {import('./engine.js').Transaction} Transaction
 * @typedef {{ t: number, total: number, cash: number, invested: number }} HistPoint
 */

/**
 * Reine Rekonstruktion (testbar).
 * @param {{ transactions: Transaction[], startCapital: number, from: number, to: number, step: number,
 *   series: Map<string, [number, number][]>, livePrices?: Map<string, number> }} p
 * @returns {{ points: HistPoint[], missing: string[] }}
 */
export function reconstruct(p) {
  const txs = [...p.transactions].sort((a, b) => a.ts - b.ts);
  const { from, to, step } = p;
  // Zeitraster + exakte Transaktionszeitpunkte
  const times = new Set();
  const first = Math.ceil(from / step) * step;
  times.add(Math.floor(from));
  for (let t = first; t < to; t += step) times.add(t);
  for (const tx of txs) {
    const ts = Math.floor(tx.ts / 1000);
    if (ts >= from && ts <= to) times.add(ts);
  }
  times.add(Math.floor(to));
  const grid = [...times].sort((a, b) => a - b);

  /** letzte Ausführungspreise je Asset: [t, priceChf][] */
  const execs = new Map();
  for (const tx of txs) {
    const arr = execs.get(tx.assetId) || [];
    arr.push([Math.floor(tx.ts / 1000), tx.priceChf]);
    execs.set(tx.assetId, arr);
  }

  const tolerance = Math.max(step * 2, 3600);
  const missing = new Set();
  const points = [];
  let i = 0;
  let cash = p.startCapital;
  const qty = new Map();
  const cost = new Map();

  for (const t of grid) {
    while (i < txs.length && Math.floor(txs[i].ts / 1000) <= t) {
      const tx = txs[i++];
      cash += tx.cashDelta;
      const q = qty.get(tx.assetId) || 0;
      const c = cost.get(tx.assetId) || 0;
      if (tx.side === 'buy') {
        qty.set(tx.assetId, round8(q + tx.qty));
        cost.set(tx.assetId, c + tx.gross + tx.fee);
      } else {
        const nq = round8(q - tx.qty);
        const basis = tx.costBasis ?? (q > 0 ? (c / q) * tx.qty : 0);
        if (nq <= 1e-9) { qty.delete(tx.assetId); cost.delete(tx.assetId); }
        else { qty.set(tx.assetId, nq); cost.set(tx.assetId, c - basis); }
      }
    }
    let value = 0;
    let ok = true;
    const isLast = t === grid[grid.length - 1];
    for (const [id, q] of qty) {
      let price = null;
      if (isLast && p.livePrices?.has(id)) price = p.livePrices.get(id) ?? null;
      if (price == null) {
        const s = p.series.get(id) || [];
        const e = execs.get(id) || [];
        // jüngster bekannter Preis ≤ t: Marktkurs oder eigener Ausführungskurs
        const sIdx = lastIndexLE(s, t);
        const eIdx = lastIndexLE(e, t);
        const sT = sIdx >= 0 ? s[sIdx][0] : -Infinity;
        const eT = eIdx >= 0 ? e[eIdx][0] : -Infinity;
        if (sT > eT && sIdx >= 0) price = s[sIdx][1];
        else if (eIdx >= 0) price = e[eIdx][1];
        else price = valueAt(s, t, tolerance);
      }
      if (price == null) { ok = false; missing.add(id); break; }
      value += q * price;
    }
    if (!ok) continue; // Lücke statt erfundener Wert
    let invested = 0;
    for (const c of cost.values()) invested += c;
    points.push({ t, total: cash + value, cash, invested });
  }
  return { points, missing: [...missing] };
}

function lastIndexLE(series, t) {
  let lo = 0, hi = series.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid][0] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** Welche Assets wurden im Fenster [from, to] irgendwann gehalten? */
export function assetsHeldIn(transactions, from, to) {
  const txs = [...transactions].sort((a, b) => a.ts - b.ts);
  const qty = new Map();
  const held = new Set();
  for (const tx of txs) {
    const ts = tx.ts / 1000;
    if (ts > to) break;
    const q = (qty.get(tx.assetId) || 0) + (tx.side === 'buy' ? tx.qty : -tx.qty);
    qty.set(tx.assetId, round8(q));
    if (ts >= from) held.add(tx.assetId);
  }
  // vor dem Fenster gekauft und zu Fensterbeginn noch gehalten
  const qtyAtFrom = new Map();
  for (const tx of txs) {
    if (tx.ts / 1000 >= from) break;
    qtyAtFrom.set(tx.assetId, round8((qtyAtFrom.get(tx.assetId) || 0) + (tx.side === 'buy' ? tx.qty : -tx.qty)));
  }
  for (const [id, q] of qtyAtFrom) if (q > 1e-9) held.add(id);
  return [...held];
}

/** Gespeicherte Datenpunkte im Fenster als Fallback. */
export function snapshotsIn(snapshots, from, to) {
  return snapshots.filter((s) => s[0] >= from && s[0] <= to).map(([t, total, cash, invested]) => ({ t, total, cash, invested }));
}
