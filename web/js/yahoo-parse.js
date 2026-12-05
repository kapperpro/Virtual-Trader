// @ts-check
/** Auswertung der Yahoo-Finance-Chart-Antworten (läuft im Browser und auf dem Server). */

/** Wandelt eine Yahoo-Chart-Antwort in kompakte Punkte [t, close, volume] um (Nullwerte entfernt). */
export function toPoints(result) {
  const ts = result.timestamp || [];
  const q = result.indicators?.quote?.[0] || {};
  const close = q.close || [];
  const vol = q.volume || [];
  const out = [];
  for (let i = 0; i < ts.length; i++) {
    const c = close[i];
    if (c == null || !Number.isFinite(c)) continue;
    out.push([ts[i], c, vol[i] ?? null]);
  }
  return out;
}

/** Bildet aus einer 1-Tages-Chartantwort ein Quote-Objekt. */
export function toQuote(result, nowSec = Math.floor(Date.now() / 1000)) {
  const m = result.meta || {};
  const pts = toPoints(result);
  const q = result.indicators?.quote?.[0] || {};
  const price = m.regularMarketPrice ?? pts[pts.length - 1]?.[1];
  const prev = m.previousClose ?? m.chartPreviousClose ?? null;
  const highs = (q.high || []).filter(Number.isFinite);
  const lows = (q.low || []).filter(Number.isFinite);
  const vols = (q.volume || []).filter(Number.isFinite);
  const reg = m.currentTradingPeriod?.regular;
  let marketState = 'UNKNOWN';
  if (m.instrumentType === 'CURRENCY' || m.instrumentType === 'CRYPTOCURRENCY') marketState = 'OPEN';
  else if (reg?.start && reg?.end) marketState = nowSec >= reg.start && nowSec < reg.end ? 'OPEN' : 'CLOSED';
  return {
    symbol: m.symbol,
    name: m.longName || m.shortName || m.symbol,
    currency: m.currency,
    exchange: m.fullExchangeName || m.exchangeName,
    price,
    prevClose: prev,
    change: prev != null && price != null ? price - prev : null,
    changePct: prev ? ((price - prev) / prev) * 100 : null,
    dayHigh: m.regularMarketDayHigh ?? (highs.length ? Math.max(...highs) : null),
    dayLow: m.regularMarketDayLow ?? (lows.length ? Math.min(...lows) : null),
    volume: m.regularMarketVolume ?? (vols.length ? vols.reduce((a, b) => a + b, 0) : null),
    time: m.regularMarketTime ?? pts[pts.length - 1]?.[0] ?? null,
    marketState,
    spark: downsample(pts.map((p) => p[1]), 60),
  };
}

export function downsample(arr, max) {
  const step = Math.max(1, Math.ceil(arr.length / max));
  return arr.filter((_, i) => i % step === 0 || i === arr.length - 1);
}

