// @ts-check
/** Zusätzliche Portfolio-Kennzahlen (rein, testbar). */

/**
 * Maximaler Drawdown: grösster prozentualer Rückgang von einem Höchststand bis zu einem späteren Tiefpunkt.
 * @param {{ t: number, total: number }[]} points
 * @returns {{ pct: number, peakT: number|null, troughT: number|null }}
 */
export function maxDrawdown(points) {
  let peak = -Infinity, peakT = null, best = 0, bestPeakT = null, bestTroughT = null;
  for (const p of points) {
    if (p.total > peak) { peak = p.total; peakT = p.t; }
    if (peak > 0) {
      const dd = (p.total - peak) / peak * 100;
      if (dd < best) { best = dd; bestPeakT = peakT; bestTroughT = p.t; }
    }
  }
  return { pct: best, peakT: bestPeakT, troughT: bestTroughT };
}

/**
 * Win-Rate: Anteil der Verkäufe mit Gewinn (realisierter G/V > 0).
 * @param {{ side: string, realized?: number }[]} transactions
 */
export function winRate(transactions) {
  const sells = transactions.filter((t) => t.side === 'sell');
  const wins = sells.filter((t) => (t.realized ?? 0) > 0).length;
  return { pct: sells.length ? (wins / sells.length) * 100 : null, wins, total: sells.length };
}

/** Aufteilung nach Anlageklasse. */
export function assetClasses(rows, cash) {
  let stocks = 0, crypto = 0;
  for (const r of rows) {
    if (r.value == null) continue;
    if (r.kind === 'crypto') crypto += r.value; else stocks += r.value;
  }
  const total = stocks + crypto + cash;
  const share = (v) => (total > 0 ? (v / total) * 100 : 0);
  return { stocks, crypto, cash, total, stocksPct: share(stocks), cryptoPct: share(crypto), cashPct: share(cash) };
}

/** CSV-Export der Transaktionen (Semikolon, für Excel mit Schweizer Einstellungen). */
export function transactionsCsv(transactions) {
  const head = ['Datum', 'Uhrzeit', 'Asset', 'Symbol', 'Anlageklasse', 'Art', 'Ordertyp', 'Zielkurs CHF', 'Menge', 'Preis Original', 'Währung',
    'Wechselkurs', 'Preis CHF', 'Betrag CHF', 'Gebühr CHF', 'Realisiert CHF', 'Notiz'];
  const label = { market: 'Market', limit: 'Limit', stop: 'Stop-Loss', takeprofit: 'Take-Profit' };
  const n = (v, d = 2) => (v == null || !Number.isFinite(v) ? '' : v.toFixed(d));
  const cell = (v) => {
    const str = String(v ?? '');
    return /[";\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const rows = [...transactions].sort((a, b) => a.ts - b.ts).map((t) => {
    const d = new Date(t.ts);
    return [
      d.toLocaleDateString('de-CH'), d.toLocaleTimeString('de-CH'), t.name, t.symbol, t.kind === 'crypto' ? 'Krypto' : 'Aktie',
      t.side === 'buy' ? 'Kauf' : 'Verkauf', label[t.orderType || 'market'] || 'Market', n(t.targetPrice, 4), n(t.qty, 8),
      n(t.price, 6), t.currency, n(t.fx, 6), n(t.priceChf, 6), n(Math.abs(t.cashDelta)), n(t.fee),
      t.side === 'sell' ? n(t.realized) : '', t.note || '',
    ];
  });
  return '﻿' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}

/** Speichert eine Datei über das Programm im Download-Ordner; Ausweich: Browser-Download. */
export async function saveFile(name, content, type) {
  try {
    const r = await fetch(`/api/save-file?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'X-VT': '1', 'Content-Type': type }, body: content });
    if (r.ok) return (await r.json()).path;
  } catch { /* Ausweich unten */ }
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  return '';
}
