// @ts-check
/**
 * Marktdaten-Client.
 *  - Aktien & Wechselkurse: Yahoo Finance über den lokalen Proxy (/api/yahoo, Auswertung in yahoo-parse.js)
 *  - Krypto: Binance in Echtzeit (WebSocket + REST), mit USD/CHF umgerechnet; Ausweich: CoinGecko
 *  - FX-Ausweich: Frankfurter (EZB-Referenzkurse)
 * Es werden niemals Kurse erfunden: fehlt ein Wert, bleibt er leer und die UI zeigt das an.
 */
import { ASSET_BY_ID, STOCKS, CRYPTOS, QUOTE_CACHE_KEY, YAHOO_RANGE, COINGECKO_DAYS, BENCHMARK, FOREIGN_CURRENCIES } from './config.js';
import { toQuote, toPoints } from './yahoo-parse.js';

/**
 * @typedef {{ assetId: string, kind: 'stock'|'crypto', price: number, currency: string, fx: number|null,
 *   priceChf: number|null, change: number|null, changePct: number|null, dayHigh: number|null, dayLow: number|null,
 *   volume: number|null, volumeCurrency?: string, time: number, marketState: string, spark: number[], source: string,
 *   fetchedAt: number, stale?: boolean, delayNote: string }} Quote
 */

const CG = 'https://api.coingecko.com/api/v3';
const FX_FALLBACK = 'https://api.frankfurter.dev/v1';

/** @type {Map<string, Quote>} */
const quotes = new Map();
/** @type {Map<string, {rate:number, time:number, source:string}>} */
const fx = new Map([['CHF', { rate: 1, time: Date.now() / 1000, source: 'fix' }]]);
const status = {
  stocks: { ok: null, error: '', fetchedAt: 0 },
  crypto: { ok: null, error: '', fetchedAt: 0 },
  fx: { ok: null, error: '', fetchedAt: 0, source: '' },
};
const listeners = new Set();
const emit = () => listeners.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });

// Letzte bekannte Kurse laden (werden als „veraltet“ markiert, bis frische Daten da sind).
try {
  const cached = JSON.parse(localStorage.getItem(QUOTE_CACHE_KEY) || 'null');
  if (cached?.quotes) for (const q of cached.quotes) quotes.set(q.assetId, { ...q, stale: true });
  if (cached?.fx) for (const [c, v] of cached.fx) fx.set(c, v);
} catch { /* ignore */ }

function saveCache() {
  try {
    localStorage.setItem(QUOTE_CACHE_KEY, JSON.stringify({ quotes: [...quotes.values()], fx: [...fx.entries()] }));
  } catch { /* ignore */ }
}

async function fetchJson(url, timeoutMs = 10000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!r.ok) {
      let msg = `HTTP ${r.status}`;
      try { const j = await r.json(); if (j?.error) msg = j.error; } catch { /* ignore */ }
      throw Object.assign(new Error(msg), { status: r.status });
    }
    return await r.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Zeitüberschreitung bei der Datenabfrage');
    if (e instanceof TypeError) {
      throw new Error(url.startsWith('/api/')
        ? 'Das Virtual-Trader-Programm läuft nicht mehr. Bitte VirtualTrader.exe neu starten.'
        : 'Netzwerkfehler – Datenquelle nicht erreichbar');
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ---------- CoinGecko mit Drosselung (öffentliche API hat enge Limits) ----------
let cgChain = Promise.resolve();
let cgBlockedUntil = 0;
function coingecko(path, params) {
  const run = async () => {
    if (Date.now() < cgBlockedUntil) throw new Error('CoinGecko-Limit erreicht – neuer Versuch in Kürze');
    const qs = new URLSearchParams(params).toString();
    try {
      return await fetchJson(`${CG}/${path}?${qs}`);
    } catch (e) {
      if (e.status === 429) cgBlockedUntil = Date.now() + 60_000;
      // Ausweich-Route über den eigenen Server
      try {
        return await fetchJson(`/api/crypto?${new URLSearchParams({ path, ...params })}`);
      } catch (e2) {
        if (e2.status === 429) cgBlockedUntil = Date.now() + 60_000;
        throw e.status === 429 || e2.status === 429 ? new Error('CoinGecko-Limit erreicht – neuer Versuch in Kürze') : e;
      }
    }
  };
  const p = cgChain.then(run, run);
  cgChain = p.then(() => wait(1100), () => wait(1100));
  return p;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Wechselkurse ----------
const fxSymbol = (cur) => `${cur}CHF=X`;
const normCurrency = (cur) => (cur === 'GBp' || cur === 'GBX' ? 'GBP' : cur);
const unitFactor = (cur) => (cur === 'GBp' || cur === 'GBX' ? 0.01 : 1);

export function fxRate(currency) {
  const c = normCurrency(currency);
  const r = fx.get(c)?.rate;
  return r == null ? null : r * unitFactor(currency);
}

async function fxFallback(currencies) {
  const need = currencies.filter((c) => c !== 'CHF');
  for (const c of need) {
    const j = await fetchJson(`${FX_FALLBACK}/latest?base=${c}&symbols=CHF`);
    const rate = j?.rates?.CHF;
    if (rate > 0) fx.set(c, { rate, time: Date.parse(j.date) / 1000, source: 'EZB (Frankfurter)' });
  }
}

// ---------- Aktuelle Kurse ----------
const knownCurrencies = new Set(FOREIGN_CURRENCIES);
let lastCryptoFetch = 0;

// ---------- Ticker-Fallback (z. B. Schweizer Titel) ----------
const SYMFIX_KEY = 'vt.symfix.v1';
const KNOWN_ALTS = { 'ROG.SW': ['RO.SW', 'ROG.VX'], 'NESN.SW': ['NESN.VX'], 'NOVN.SW': ['NOVN.VX'], 'UBSG.SW': ['UBSG.VX'], 'LOGN.SW': ['LOGN.VX'] };
let symfix = {};
try { symfix = JSON.parse(localStorage.getItem(SYMFIX_KEY) || '{}'); } catch { /* ignore */ }
for (const [id, sym] of Object.entries(symfix)) { const a = ASSET_BY_ID.get(id); if (a) a.yahoo = /** @type {string} */ (sym); }

/** Alternative Yahoo-Symbole für eine Aktie. */
function altSymbols(a) {
  const base = a.id;
  const list = [...(KNOWN_ALTS[base] || [])];
  if (base.endsWith('.SW')) list.push(base.replace(/\.SW$/, '.VX'));
  if (a.yahoo !== base) list.unshift(base);
  return [...new Set(list)].filter((x) => x !== a.yahoo);
}
function rememberSymbol(a, sym) {
  a.yahoo = sym;
  symfix[a.id] = sym;
  try { localStorage.setItem(SYMFIX_KEY, JSON.stringify(symfix)); } catch { /* ignore */ }
}

// ---------- Sparkline-Fallback: zu wenige Intraday-Punkte → 5 Tage ----------
const sparkTried = new Map();
async function fillMissingSparks(stocks) {
  const need = stocks.filter((a) => {
    const q = quotes.get(a.id);
    return q && (q.spark?.length || 0) < 5 && Date.now() - (sparkTried.get(a.id) || 0) > 15 * 60_000;
  });
  if (!need.length) return;
  need.forEach((a) => sparkTried.set(a.id, Date.now()));
  try {
    const raw = await fetchJson(`/api/yahoo?${new URLSearchParams({ symbols: need.map((a) => a.yahoo).join(','), range: '5d', interval: '30m' })}`);
    let changed = false;
    for (const a of need) {
      const r = raw.results?.[a.yahoo]?.chart?.result?.[0];
      const closes = r ? toPoints(r).map((p) => p[1]) : [];
      const q = quotes.get(a.id);
      if (q && closes.length >= 2) {
        const step = Math.max(1, Math.ceil(closes.length / 60));
        q.spark = closes.filter((_, i) => i % step === 0 || i === closes.length - 1);
        changed = true;
      }
    }
    if (changed) emitSoon();
  } catch { /* nächster Versuch später */ }
}

/**
 * Aktualisiert Kurse für die angegebenen Assets.
 * @param {string[]} ids
 * @param {{ force?: boolean }} [opts]
 */
export async function refreshQuotes(ids, opts = {}) {
  const stocks = ids.map((id) => ASSET_BY_ID.get(id)).filter((a) => a?.kind === 'stock');
  const cryptos = ids.map((id) => ASSET_BY_ID.get(id)).filter((a) => a?.kind === 'crypto');
  const tasks = [];
  if (stocks.length) tasks.push(refreshStocks(stocks));
  else if (!fx.get('USD') || Date.now() / 1000 - (fx.get('USD')?.time ?? 0) > 3600) tasks.push(refreshStocks([]));
  if (cryptos.length) {
    startCryptoStream();
    const age = Date.now() - lastCryptoFetch;
    // Mit Live-Stream reicht ein Kontrollabruf pro Minute, sonst alle 10 s.
    if (opts.force || age > (wsLive ? 60_000 : 10_000)) tasks.push(refreshCryptos(cryptos, !!opts.force));
  }
  await Promise.allSettled(tasks);
  saveCache();
  emit();
}

async function refreshStocks(stocks) {
  const fxSyms = [...knownCurrencies].map(fxSymbol);
  const symbols = [...stocks.map((a) => a.yahoo), ...fxSyms];
  try {
    const raw = await fetchJson(`/api/yahoo?${new URLSearchParams({ symbols: symbols.join(','), range: '1d', interval: '5m' })}`);
    const data = { quotes: {} };
    for (const [sym, body] of Object.entries(raw.results || {})) {
      const result = /** @type {any} */ (body)?.chart?.result?.[0];
      if (result) data.quotes[sym] = toQuote(result);
    }
    // Wechselkurse übernehmen
    let fxOk = true;
    for (const cur of knownCurrencies) {
      const q = data.quotes?.[fxSymbol(cur)];
      if (q?.price > 0) fx.set(cur, { rate: q.price, time: q.time, source: 'Yahoo Finance' });
      else fxOk = false;
    }
    // neue Währungen entdeckt? (z. B. GBP)
    const newCurrencies = [];
    // Ticker-Fallback: liefert Yahoo für ein Symbol nichts (z. B. ROG.SW), Alternativen probieren.
    const noData = stocks.filter((a) => !data.quotes?.[a.yahoo] && altSymbols(a).length);
    if (noData.length) {
      try {
        const alts = [...new Set(noData.flatMap(altSymbols))];
        const altRaw = await fetchJson(`/api/yahoo?${new URLSearchParams({ symbols: alts.join(','), range: '1d', interval: '5m' })}`);
        for (const a of noData) {
          for (const sym of altSymbols(a)) {
            const r = altRaw.results?.[sym]?.chart?.result?.[0];
            if (r) { data.quotes[sym] = toQuote(r); rememberSymbol(a, sym); break; }
          }
        }
      } catch { /* Alternativen ebenfalls nicht erreichbar */ }
    }
    for (const a of stocks) {
      const c = normCurrency(data.quotes?.[a.yahoo]?.currency);
      if (c && c !== 'CHF' && !knownCurrencies.has(c)) { knownCurrencies.add(c); newCurrencies.push(c); }
    }
    if (newCurrencies.length) {
      // Wechselkurse für neu entdeckte Währungen sofort bei Yahoo nachladen (z. B. JPY, HKD, INR)
      try {
        const fxRaw = await fetchJson(`/api/yahoo?${new URLSearchParams({ symbols: newCurrencies.map(fxSymbol).join(','), range: '1d', interval: '5m' })}`);
        for (const c of newCurrencies) {
          const r = fxRaw.results?.[fxSymbol(c)]?.chart?.result?.[0];
          const q = r ? toQuote(r) : null;
          if (q?.price > 0) fx.set(c, { rate: q.price, time: q.time, source: 'Yahoo Finance' });
        }
      } catch { /* ignore */ }
    }
    const missingFx = [...knownCurrencies].filter((c) => !fx.get(c));
    if (!fxOk || missingFx.length) {
      try { await fxFallback(fxOk ? missingFx : [...knownCurrencies]); } catch { /* ignore */ }
    }
    status.fx = { ok: [...knownCurrencies].every((c) => fx.get(c)), error: '', fetchedAt: Date.now(), source: fxOk ? 'Yahoo Finance' : 'EZB (Frankfurter)' };
    const now = Date.now();
    for (const a of stocks) {
      const q = data.quotes?.[a.yahoo];
      if (!q || !(q.price > 0)) continue;
      const rate = fxRate(q.currency);
      quotes.set(a.id, {
        assetId: a.id, kind: 'stock', price: q.price, currency: normCurrency(q.currency), fx: rate,
        priceChf: rate != null ? q.price * rate : null,
        change: q.change, changePct: q.changePct, dayHigh: q.dayHigh, dayLow: q.dayLow,
        volume: q.volume, volumeCurrency: undefined, time: q.time, marketState: q.marketState,
        spark: q.spark || [], source: 'Yahoo Finance', fetchedAt: now, stale: false,
        delayNote: 'Kann je nach Börse bis zu 15–20 Min. verzögert sein',
      });
    }
    const missing = stocks.filter((a) => data.quotes?.[a.yahoo] == null).map((a) => a.symbol);
    status.stocks = { ok: true, error: missing.length ? `Keine Daten für: ${missing.join(', ')}` : '', fetchedAt: now };
    fillMissingSparks(stocks);
  } catch (e) {
    status.stocks = { ok: false, error: e.message, fetchedAt: status.stocks.fetchedAt };
    // FX notfalls separat
    try {
      await fxFallback([...knownCurrencies]);
      status.fx = { ok: true, error: '', fetchedAt: Date.now(), source: 'EZB (Frankfurter)' };
    } catch (e2) {
      status.fx = { ...status.fx, ok: false, error: e2.message };
    }
  }
}

// ---------- Krypto: Binance (Echtzeit), Ausweich CoinGecko ----------
const BN_REST = ['https://data-api.binance.vision/api/v3', 'https://api.binance.com/api/v3'];
const BN_WS = 'wss://data-stream.binance.vision/stream?streams=';
const CRYPTO_NOTE = 'Binance in Echtzeit (USDT), mit aktuellem USD/CHF-Kurs umgerechnet. Hoch/Tief/Volumen = 24 h';

async function binance(path, params) {
  const qs = new URLSearchParams(params).toString();
  let err;
  for (const base of BN_REST) {
    try { return await fetchJson(`${base}/${path}?${qs}`, 8000); } catch (e) { err = e; }
  }
  try { return await fetchJson(`/api/binance?${new URLSearchParams({ path, ...params })}`); } catch { throw err; }
}

const usdChf = () => fx.get('USD')?.rate ?? null; // USDT ≈ USD

async function ensureUsdChf() {
  if (usdChf()) return;
  await refreshStocks([]);
  if (!usdChf()) { try { await fxFallback(['USD']); } catch { /* ignore */ } }
}

/** @param {{last:number, open:number, high:number, low:number, quoteVol:number, time:number}} d */
function setCryptoQuote(a, d, source) {
  const r = usdChf();
  if (r == null || !(d.last > 0)) return false;
  const prev = quotes.get(a.id);
  quotes.set(a.id, {
    assetId: a.id, kind: 'crypto', price: d.last, currency: 'USDT', fx: r, priceChf: d.last * r,
    change: d.last - d.open, changePct: d.open ? ((d.last - d.open) / d.open) * 100 : null,
    dayHigh: d.high, dayLow: d.low, volume: d.quoteVol * r, volumeCurrency: 'CHF',
    time: Math.floor(d.time / 1000), marketState: 'OPEN', spark: prev?.spark || [], source,
    fetchedAt: Date.now(), stale: false, delayNote: CRYPTO_NOTE,
  });
  return true;
}

let lastSparkFetch = 0;
async function refreshCryptos(cryptos, force = false) {
  try {
    await ensureUsdChf();
    if (!usdChf()) throw new Error('Kein USD/CHF-Wechselkurs verfügbar');
    const rows = await binance('ticker/24hr', { symbols: JSON.stringify(BN_CRYPTOS.map((c) => c.binance)) });
    for (const r of rows) {
      const a = CRYPTOS.find((c) => c.binance === r.symbol);
      if (a) setCryptoQuote(a, { last: +r.lastPrice, open: +r.openPrice, high: +r.highPrice, low: +r.lowPrice, quoteVol: +r.quoteVolume, time: r.closeTime }, 'Binance');
    }
    lastCryptoFetch = Date.now();
    status.crypto = { ok: true, error: '', fetchedAt: lastCryptoFetch, source: 'Binance' };
    if (Date.now() - lastSparkFetch > 10 * 60_000) refreshSparks();
  } catch (e) {
    await refreshCryptosCoinGecko(e, CRYPTOS);
    return;
  }
  // Coins ohne Binance-Handel (z. B. Hawk Tuah) über CoinGecko, max. 1× pro Minute
  if (CG_ONLY.length && ((force && cryptos.some((c) => !c.binance)) || Date.now() - lastCgOnly > 60_000)) {
    lastCgOnly = Date.now();
    await refreshCryptosCoinGecko(null, CG_ONLY);
  }
}
const BN_CRYPTOS = CRYPTOS.filter((c) => c.binance);
const CG_ONLY = CRYPTOS.filter((c) => !c.binance);
let lastCgOnly = 0;

/** Mini-Verläufe (24 h, stündlich) für die Listen. */
async function refreshSparks() {
  lastSparkFetch = Date.now();
  await Promise.allSettled(BN_CRYPTOS.map(async (a) => {
    const k = await binance('klines', { symbol: a.binance, interval: '1h', limit: '25' });
    const q = quotes.get(a.id);
    if (q) q.spark = k.map((x) => +x[4]);
  }));
  emitSoon();
}

async function refreshCryptosCoinGecko(binanceError, list) {
  const ids = list.map((c) => c.coingecko).join(',');
  try {
    const rows = await coingecko('coins/markets', { vs_currency: 'chf', ids, sparkline: 'true', price_change_percentage: '24h' });
    const now = Date.now();
    lastCryptoFetch = now;
    for (const r of rows) {
      const a = CRYPTOS.find((c) => c.coingecko === r.id);
      if (!a || !(r.current_price > 0)) continue;
      const spark = r.sparkline_in_7d?.price || [];
      quotes.set(a.id, {
        assetId: a.id, kind: 'crypto', price: r.current_price, currency: 'CHF', fx: 1, priceChf: r.current_price,
        change: r.price_change_24h, changePct: r.price_change_percentage_24h, dayHigh: r.high_24h, dayLow: r.low_24h,
        volume: r.total_volume, volumeCurrency: 'CHF', time: Math.floor(Date.parse(r.last_updated) / 1000) || Math.floor(now / 1000),
        marketState: 'OPEN', spark: spark.slice(-24), source: 'CoinGecko', fetchedAt: now, stale: false,
        delayNote: 'CoinGecko (Ausweichquelle) aktualisiert ca. alle 1–2 Min.; Hoch/Tief/Volumen = 24 h',
      });
    }
    if (binanceError) status.crypto = { ok: true, error: '', fetchedAt: now, source: 'CoinGecko' };
  } catch (e) {
    if (binanceError) status.crypto = { ok: false, error: `Binance: ${binanceError.message || 'Fehler'} · CoinGecko: ${e.message}`, fetchedAt: status.crypto.fetchedAt };
  }
}

// Live-Stream: Binance sendet jede Sekunde neue Kurse (miniTicker).
let ws = null;
let wsLive = false;
let wsRetry = 0;
function startCryptoStream() {
  if (ws || typeof WebSocket === 'undefined') return;
  const streams = BN_CRYPTOS.map((c) => `${String(c.binance).toLowerCase()}@miniTicker`).join('/');
  try { ws = new WebSocket(BN_WS + streams); } catch { ws = null; return; }
  ws.onopen = () => { wsRetry = 0; wsLive = true; };
  ws.onmessage = (ev) => {
    let m;
    try { m = JSON.parse(ev.data)?.data; } catch { return; }
    if (!m?.s) return;
    const a = CRYPTOS.find((c) => c.binance === m.s);
    if (a && setCryptoQuote(a, { last: +m.c, open: +m.o, high: +m.h, low: +m.l, quoteVol: +m.q, time: m.E }, 'Binance live')) {
      status.crypto = { ok: true, error: '', fetchedAt: Date.now(), source: 'Binance live' };
      emitSoon();
    }
  };
  ws.onerror = () => { try { ws?.close(); } catch { /* ignore */ } };
  ws.onclose = () => {
    ws = null;
    wsLive = false;
    setTimeout(startCryptoStream, Math.min(30_000, 1000 * 2 ** wsRetry++));
  };
}
export const isCryptoLive = () => wsLive;

// UI höchstens einmal pro Sekunde benachrichtigen, Cache alle 10 s speichern.
let emitTimer = 0;
let lastSave = 0;
function emitSoon() {
  if (emitTimer) return;
  emitTimer = setTimeout(() => {
    emitTimer = 0;
    if (Date.now() - lastSave > 10_000) { saveCache(); lastSave = Date.now(); }
    emit();
  }, 1000);
}

/**
 * Holt unmittelbar vor einem Trade einen frischen Kurs. Wirft, wenn kein aktueller Kurs verfügbar ist.
 * @param {string} assetId
 * @returns {Promise<import('./engine.js').ExecQuote & { quote: Quote }>}
 */
export async function getExecQuote(assetId) {
  const before = quotes.get(assetId)?.fetchedAt ?? 0;
  await refreshQuotes([assetId], { force: true });
  const q = quotes.get(assetId);
  if (!q || q.stale || q.fetchedAt === before || q.priceChf == null) {
    const st = ASSET_BY_ID.get(assetId)?.kind === 'crypto' ? status.crypto : status.stocks;
    throw new Error(`Kein aktueller Kurs verfügbar${st.error ? `: ${st.error}` : ''}. Handel ist erst wieder möglich, wenn Live-Daten geladen werden.`);
  }
  return { price: q.price, currency: q.currency, fx: q.fx ?? 1, priceChf: q.priceChf, time: q.time, source: q.source, quote: q };
}

export const getQuote = (id) => quotes.get(id);
export const priceChfOf = (id) => quotes.get(id)?.priceChf ?? null;
export const getStatus = () => status;
export const getFx = () => fx;
export function subscribeMarket(fn) { listeners.add(fn); return () => listeners.delete(fn); }

// ---------- Historische Daten ----------
const histCache = new Map();
async function cached(key, ttlMs, loader) {
  const hit = histCache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  if (hit?.pending) return hit.pending;
  const pending = loader();
  histCache.set(key, { ...hit, pending });
  try {
    const value = await pending;
    histCache.set(key, { at: Date.now(), value });
    return value;
  } catch (e) {
    histCache.delete(key);
    throw e;
  }
}

/** Letzter Wert ≤ t (Vorwärtsfüllen); vor dem ersten Punkt: erster Punkt, falls innerhalb tolerance. */
export function valueAt(series, t, tolerance = 0) {
  if (!series.length) return null;
  let lo = 0, hi = series.length - 1;
  if (t < series[0][0]) return series[0][0] - t <= tolerance ? series[0][1] : null;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (series[mid][0] <= t) lo = mid; else hi = mid - 1;
  }
  return series[lo][1];
}

/** Rechnet eine Kursreihe mit einer FX-Reihe in CHF um. */
export function convertSeries(points, fxSeries, factor = 1) {
  if (!fxSeries) return points.map(([t, p, v]) => [t, p * factor, v]);
  const out = [];
  for (const [t, p, v] of points) {
    const r = valueAt(fxSeries, t, 7 * 86400);
    if (r != null) out.push([t, p * r * factor, v]);
  }
  return out;
}

/** Kursreihe über den lokalen Proxy: { currency, points: [t, close, volume][] } */
async function yahooChart(symbol, params, ttl) {
  const qs = new URLSearchParams({ symbols: symbol, ...params }).toString();
  return cached(`y:${qs}`, ttl, async () => {
    const raw = await fetchJson(`/api/yahoo?${qs}`);
    const result = raw.results?.[symbol]?.chart?.result?.[0];
    if (!result) throw new Error(raw.errors?.[symbol] || `Keine Kursdaten für ${symbol}`);
    return { currency: result.meta?.currency, points: toPoints(result) };
  });
}

/**
 * Kursverlauf eines Assets für die Detailansicht, in CHF (historische Wechselkurse) und Originalwährung.
 * @param {string} assetId
 * @param {import('./config.js').RangeKey} range
 * @returns {Promise<{ chf: [number, number, number|null][], orig: [number, number, number|null][], currency: string, source: string }>}
 */
export async function getAssetHistory(assetId, range) {
  const a = ASSET_BY_ID.get(assetId);
  if (!a) throw new Error('Unbekanntes Asset');
  const ttl = range === '1D' ? 60_000 : range === '1W' ? 5 * 60_000 : 30 * 60_000;
  if (a.kind === 'crypto') {
    try {
      if (!a.binance) throw new Error('nicht bei Binance');
      const { interval, seconds } = BN_RANGE[range];
      const end = Date.now();
      const start = seconds ? end - seconds * 1000 : Date.parse('2017-01-01');
      const k = await cached(`bn:${a.binance}:${range}`, range === '1D' ? 30_000 : ttl, () => binanceKlines(a.binance, interval, start, end));
      const orig = dedupe(k.map((x) => [Math.floor(x[0] / 1000), +x[4], +x[7]]));
      const { range: yr, interval: yi } = YAHOO_RANGE[range];
      const f = await yahooChart(fxSymbol('USD'), { range: yr, interval: yi }, ttl);
      const fxPts = f.points.map(([t, c]) => [t, c]);
      const chf = [];
      for (const [t, p, v] of orig) {
        const r = valueAt(fxPts, t, 7 * 86400);
        if (r != null) chf.push([t, p * r, v * r]);
      }
      return { chf, orig, currency: 'USDT', source: 'Binance' };
    } catch (e) {
      const j = await cached(`cg:${a.coingecko}:${range}`, ttl, () =>
        coingecko(`coins/${a.coingecko}/market_chart`, { vs_currency: 'chf', days: COINGECKO_DAYS[range] }));
      const vols = new Map((j.total_volumes || []).map(([t, v]) => [Math.floor(t / 1000), v]));
      const pts = (j.prices || []).map(([t, p]) => [Math.floor(t / 1000), p, vols.get(Math.floor(t / 1000)) ?? null]);
      return { chf: dedupe(pts), orig: dedupe(pts), currency: 'CHF', source: 'CoinGecko' };
    }
  }
  const { range: yr, interval } = YAHOO_RANGE[range];
  const data = await yahooChart(a.yahoo, { range: yr, interval }, ttl);
  const cur = data.currency || 'USD';
  let fxPts = null;
  if (normCurrency(cur) !== 'CHF') {
    const f = await yahooChart(fxSymbol(normCurrency(cur)), { range: yr, interval: interval === '1wk' ? '1wk' : interval }, ttl);
    fxPts = f.points.map(([t, c]) => [t, c]);
  }
  const orig = dedupe(data.points);
  return { chf: convertSeries(orig, fxPts, unitFactor(cur)), orig, currency: normCurrency(cur), source: 'Yahoo Finance' };
}

const BN_RANGE = {
  '1D': { interval: '5m', seconds: 86400 }, '1W': { interval: '30m', seconds: 7 * 86400 }, '1M': { interval: '1h', seconds: 30 * 86400 },
  '3M': { interval: '4h', seconds: 91 * 86400 }, '6M': { interval: '1d', seconds: 182 * 86400 }, '1Y': { interval: '1d', seconds: 365 * 86400 },
  ALL: { interval: '1w', seconds: 0 },
};
const RES_TO_BINANCE = { 300: '5m', 1800: '30m', 3600: '1h', 86400: '1d' };

/** Binance-Kerzen mit Seitenabruf (max. 1000 pro Abfrage). */
async function binanceKlines(symbol, interval, startMs, endMs) {
  const out = [];
  let from = startMs;
  for (let page = 0; page < 6 && from < endMs; page++) {
    const k = await binance('klines', { symbol, interval, startTime: String(Math.floor(from)), endTime: String(Math.floor(endMs)), limit: '1000' });
    if (!Array.isArray(k) || !k.length) break;
    out.push(...k);
    if (k.length < 1000) break;
    from = k[k.length - 1][0] + 1;
  }
  return out;
}

function dedupe(points) {
  const out = [];
  let last = -Infinity;
  for (const p of points) {
    if (p[0] > last) { out.push(p); last = p[0]; }
  }
  return out;
}

/** Yahoo-Intervall passend zur Auflösung der Portfolio-Rekonstruktion. */
const RES_TO_YAHOO = { 300: '5m', 1800: '30m', 3600: '60m', 86400: '1d' };

/**
 * CHF-Kursreihe eines Assets zwischen from und to (Sekunden) für die Portfolio-Rekonstruktion.
 * @param {string} assetId
 * @returns {Promise<[number, number][]>}
 */
export async function getSeriesBetween(assetId, from, to, step) {
  const a = ASSET_BY_ID.get(assetId);
  if (!a) throw new Error('Unbekanntes Asset');
  // Zeitfenster grob runden, damit der Cache greift.
  const bucket = step >= 86400 ? 3600 : 300;
  const f = Math.floor(from / bucket) * bucket;
  const t = Math.ceil(to / bucket) * bucket;
  if (a.kind === 'crypto') {
    try {
      if (!a.binance) throw new Error('nicht bei Binance');
      const interval = RES_TO_BINANCE[step] || '1d';
      const nowS = Math.floor(Date.now() / 1000);
      const k = await cached(`bnr:${a.binance}:${interval}:${f}:${t}`, 2 * 60_000, () => binanceKlines(a.binance, interval, (f - step) * 1000, t * 1000));
      // Schlusskurs gilt ab Kerzenende (nicht vorher bekannt)
      const usdt = dedupe(k.map((x) => [Math.min(Math.floor((x[6] + 1) / 1000), nowS), +x[4]]));
      const fxPts = await fxSeriesBetween('USD', f, t, step);
      return /** @type {[number, number][]} */ (convertSeries(usdt, fxPts).map(([ts, p]) => [ts, p]));
    } catch {
      const j = await cached(`cgr:${a.coingecko}:${f}:${t}`, 5 * 60_000, () =>
        coingecko(`coins/${a.coingecko}/market_chart/range`, { vs_currency: 'chf', from: String(f), to: String(t) }));
      return dedupe((j.prices || []).map(([ms, p]) => [Math.floor(ms / 1000), p]));
    }
  }
  return yahooSeriesChf(a.yahoo, f, t, step);
}

async function yahooSeriesChf(symbol, f, t, step) {
  const interval = RES_TO_YAHOO[step] || '1d';
  const pad = step >= 86400 ? 7 * 86400 : 4 * 86400; // Wochenenden/Feiertage überbrücken
  const data = await yahooChart(symbol, { period1: String(f - pad), period2: String(t), interval }, 5 * 60_000);
  const cur = data.currency || 'USD';
  const pts = dedupe(data.points.map(([ts, c]) => [ts, c]));
  if (normCurrency(cur) === 'CHF') return pts.map(([ts, c]) => [ts, c * unitFactor(cur)]);
  const fxPts = await fxSeriesBetween(normCurrency(cur), f, t, step);
  return /** @type {[number, number][]} */ (convertSeries(pts, fxPts, unitFactor(cur)).map(([ts, p]) => [ts, p]));
}

/** Historische Wechselkurse (Währung → CHF) für ein Zeitfenster. */
async function fxSeriesBetween(cur, f, t, step) {
  const interval = RES_TO_YAHOO[step] || '1d';
  const pad = step >= 86400 ? 7 * 86400 : 4 * 86400;
  const fxData = await yahooChart(fxSymbol(cur), { period1: String(f - pad), period2: String(t), interval }, 5 * 60_000);
  return dedupe(fxData.points.map(([ts, c]) => [ts, c]));
}

/** Vergleichsindex (S&P 500) in CHF. */
export function getBenchmarkSeries(from, to, step) {
  const bucket = step >= 86400 ? 3600 : 300;
  return yahooSeriesChf(BENCHMARK.yahoo, Math.floor(from / bucket) * bucket, Math.ceil(to / bucket) * bucket, step);
}

/** Alle Asset-IDs, die für die aktuelle Ansicht Kurse brauchen. */
export const allStockIds = () => STOCKS.map((s) => s.id);
export const allCryptoIds = () => CRYPTOS.map((c) => c.id);
