// @ts-check
/** Lädt die benötigten Kursreihen und berechnet den Portfolio-Verlauf für einen Zeitraum. */
import { RANGE_SECONDS } from './config.js';
import { reconstruct, assetsHeldIn, snapshotsIn, stepFor } from './history.js';
import { getSeriesBetween, getBenchmarkSeries, getQuote, valueAt } from './market.js';

/**
 * @param {import('./store.js').State} state
 * @param {import('./config.js').RangeKey} range
 * @param {{ benchmark?: boolean }} [opts]
 */
export async function loadPortfolioHistory(state, range, opts = {}) {
  const now = Math.floor(Date.now() / 1000);
  const created = Math.floor(state.createdAt / 1000);
  const rs = RANGE_SECONDS[range];
  let from = rs == null ? created : Math.max(now - rs, created);
  if (now - from < 120) from = now - 120; // frisches Konto: Mini-Fenster
  from = Math.max(from, created - 1);
  const step = stepFor(now - from);
  const txs = state.transactions;
  const held = assetsHeldIn(txs, from, now);

  const results = await Promise.allSettled(held.map((id) => getSeriesBetween(id, from, now, step)));
  const series = new Map();
  const failed = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value.length) series.set(held[i], r.value);
    else failed.push(held[i]);
  });

  const livePrices = new Map();
  for (const id of held) {
    const q = getQuote(id);
    if (q && !q.stale && q.priceChf != null) livePrices.set(id, q.priceChf);
  }

  let points;
  let source = 'reconstructed';
  if (failed.length) {
    const snaps = snapshotsIn(state.snapshots, from, now);
    if (snaps.length >= 2) {
      points = snaps;
      source = 'snapshots';
    } else {
      return { points: [], markers: [], benchmark: null, source: 'none', failed, from, step, error: 'Historische Kurse konnten nicht geladen werden und es gibt noch keine gespeicherten Datenpunkte für diesen Zeitraum.' };
    }
  } else {
    points = reconstruct({ transactions: txs, startCapital: state.startCapital, from, to: now, step, series, livePrices }).points;
  }

  const pointTimes = points.map((p) => p.t);
  const markers = txs
    .filter((tx) => Math.floor(tx.ts / 1000) >= from && Math.floor(tx.ts / 1000) <= now)
    .map((tx) => {
      let time = Math.floor(tx.ts / 1000);
      if (source !== 'reconstructed') time = snapTime(pointTimes, time);
      return { time, side: tx.side, id: tx.id, symbol: tx.symbol };
    })
    .filter((m) => m.time != null)
    .sort((a, b) => a.time - b.time);

  let benchmark = null;
  let benchmarkError = '';
  if (opts.benchmark && points.length) {
    try {
      const b = await getBenchmarkSeries(from, now, step);
      const tol = 7 * 86400;
      const b0 = valueAt(b, points[0].t, tol);
      if (b0) {
        const base = points[0].total;
        benchmark = points
          .map((p) => { const v = valueAt(b, p.t, tol); return v == null ? null : [p.t, (v / b0) * base]; })
          .filter(Boolean);
      }
    } catch (e) {
      benchmarkError = e.message;
    }
  }
  return { points, markers, benchmark, source, failed, from, step, error: '', benchmarkError };
}

function snapTime(times, t) {
  if (!times.length) return null;
  let best = times[0];
  for (const x of times) { if (x <= t) best = x; else break; }
  return best;
}
