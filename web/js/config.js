// @ts-check
/** Zentrale Konfiguration: Assets, Zeiträume, Konstanten. */

export const START_CAPITAL = 100; // CHF – exakt 100.00
export const BASE_CURRENCY = 'CHF';
export const STORAGE_KEY = 'vt.state.v1';
export const QUOTE_CACHE_KEY = 'vt.quotes.v1';

/**
 * @typedef {{ id: string, kind: 'stock'|'crypto', symbol: string, name: string,
 *   yahoo?: string, coingecko?: string, binance?: string, currency?: string, rank?: number, dynamic?: boolean, exchange?: string, highlight?: boolean }} Asset
 */

/** Feste Aktienliste. Die aktuellen Top 30 nach Börsenwert kommen live dazu (js/top30.js). */
/** @type {Asset[]} */
export const STOCKS = [
  { id: 'TTWO', kind: 'stock', symbol: 'TTWO', name: 'Take-Two Interactive', yahoo: 'TTWO', highlight: true },
  { id: 'AAPL', kind: 'stock', symbol: 'AAPL', name: 'Apple', yahoo: 'AAPL' },
  { id: 'MSFT', kind: 'stock', symbol: 'MSFT', name: 'Microsoft', yahoo: 'MSFT' },
  { id: 'NVDA', kind: 'stock', symbol: 'NVDA', name: 'NVIDIA', yahoo: 'NVDA' },
  { id: 'TSLA', kind: 'stock', symbol: 'TSLA', name: 'Tesla', yahoo: 'TSLA' },
  { id: 'AMZN', kind: 'stock', symbol: 'AMZN', name: 'Amazon', yahoo: 'AMZN' },
  { id: 'GOOGL', kind: 'stock', symbol: 'GOOGL', name: 'Alphabet (Google)', yahoo: 'GOOGL' },
  { id: 'META', kind: 'stock', symbol: 'META', name: 'Meta Platforms', yahoo: 'META' },
  { id: 'NFLX', kind: 'stock', symbol: 'NFLX', name: 'Netflix', yahoo: 'NFLX' },
  { id: 'AMD', kind: 'stock', symbol: 'AMD', name: 'AMD', yahoo: 'AMD' },
  { id: 'EA', kind: 'stock', symbol: 'EA', name: 'Electronic Arts', yahoo: 'EA' },
  { id: 'SONY', kind: 'stock', symbol: 'SONY', name: 'Sony Group', yahoo: 'SONY' },
  { id: 'DIS', kind: 'stock', symbol: 'DIS', name: 'Walt Disney', yahoo: 'DIS' },
  { id: 'NKE', kind: 'stock', symbol: 'NKE', name: 'Nike', yahoo: 'NKE' },
  { id: 'KO', kind: 'stock', symbol: 'KO', name: 'Coca-Cola', yahoo: 'KO' },
  { id: 'NESN.SW', kind: 'stock', symbol: 'NESN', name: 'Nestlé', yahoo: 'NESN.SW', exchange: 'SIX', currency: 'CHF' },
  { id: 'NOVN.SW', kind: 'stock', symbol: 'NOVN', name: 'Novartis', yahoo: 'NOVN.SW', exchange: 'SIX', currency: 'CHF' },
  { id: 'ROG.SW', kind: 'stock', symbol: 'ROG', name: 'Roche', yahoo: 'ROG.SW', exchange: 'SIX', currency: 'CHF' },
  { id: 'UBSG.SW', kind: 'stock', symbol: 'UBSG', name: 'UBS Group', yahoo: 'UBSG.SW', exchange: 'SIX', currency: 'CHF' },
  { id: 'LOGN.SW', kind: 'stock', symbol: 'LOGN', name: 'Logitech', yahoo: 'LOGN.SW', exchange: 'SIX', currency: 'CHF' },
  { id: 'SAP.DE', kind: 'stock', symbol: 'SAP', name: 'SAP', yahoo: 'SAP.DE', exchange: 'XETRA', currency: 'EUR' },
  { id: 'ASML.AS', kind: 'stock', symbol: 'ASML', name: 'ASML Holding', yahoo: 'ASML.AS', exchange: 'Euronext', currency: 'EUR' },
];

/** @type {Asset[]} */
export const CRYPTOS = [
  { id: 'bitcoin', kind: 'crypto', symbol: 'BTC', name: 'Bitcoin', coingecko: 'bitcoin', binance: 'BTCUSDT' },
  { id: 'ethereum', kind: 'crypto', symbol: 'ETH', name: 'Ethereum', coingecko: 'ethereum', binance: 'ETHUSDT' },
  { id: 'solana', kind: 'crypto', symbol: 'SOL', name: 'Solana', coingecko: 'solana', binance: 'SOLUSDT' },
  { id: 'ripple', kind: 'crypto', symbol: 'XRP', name: 'XRP', coingecko: 'ripple', binance: 'XRPUSDT' },
  { id: 'binancecoin', kind: 'crypto', symbol: 'BNB', name: 'BNB', coingecko: 'binancecoin', binance: 'BNBUSDT' },
  { id: 'dogecoin', kind: 'crypto', symbol: 'DOGE', name: 'Dogecoin', coingecko: 'dogecoin', binance: 'DOGEUSDT' },
  { id: 'cardano', kind: 'crypto', symbol: 'ADA', name: 'Cardano', coingecko: 'cardano', binance: 'ADAUSDT' },
  { id: 'tron', kind: 'crypto', symbol: 'TRX', name: 'TRON', coingecko: 'tron', binance: 'TRXUSDT' },
  { id: 'avalanche-2', kind: 'crypto', symbol: 'AVAX', name: 'Avalanche', coingecko: 'avalanche-2', binance: 'AVAXUSDT' },
  { id: 'chainlink', kind: 'crypto', symbol: 'LINK', name: 'Chainlink', coingecko: 'chainlink', binance: 'LINKUSDT' },
  { id: 'polkadot', kind: 'crypto', symbol: 'DOT', name: 'Polkadot', coingecko: 'polkadot', binance: 'DOTUSDT' },
  { id: 'litecoin', kind: 'crypto', symbol: 'LTC', name: 'Litecoin', coingecko: 'litecoin', binance: 'LTCUSDT' },
  { id: 'official-trump', kind: 'crypto', symbol: 'TRUMP', name: 'Official Trump', coingecko: 'official-trump', binance: 'TRUMPUSDT' },
  // Nicht bei Binance gelistet → Kurse über CoinGecko (ca. jede Minute, sehr geringes Handelsvolumen)
  { id: 'hawk-tuah', kind: 'crypto', symbol: 'HAWKTUAH', name: 'Hawk Tuah', coingecko: 'hawk-tuah' },
];

export const ALL_ASSETS = [...STOCKS, ...CRYPTOS];

/** @type {Map<string, Asset>} */
export const ASSET_BY_ID = new Map(ALL_ASSETS.map((a) => [a.id, a]));

// ---------- Dynamische Aktien (Top 30 bzw. früher gehandelte) ----------
const ASSETS_KEY = 'vt.assets.v1';
export const STOCK_SYMBOL_RE = /^[A-Z0-9.^=\-]{1,15}$/;

/** Kurzsymbol für die Anzeige, z. B. „RO.SW“ → „RO“, „BRK-B“ → „BRK.B“. */
export function displaySymbol(yahoo) {
  const base = yahoo.replace(/\.[A-Z]{1,3}$/, '');
  return base.replace('-', '.');
}

/**
 * Registriert eine Aktie zur Laufzeit (Id = Yahoo-Symbol). Bekannte Assets werden nur ergänzt.
 * @param {{ id: string, name: string, symbol?: string, rank?: number }} a
 */
export function registerStock(a, persist = true) {
  if (!STOCK_SYMBOL_RE.test(a.id)) return null;
  const ex = ASSET_BY_ID.get(a.id);
  if (ex) { if (a.rank !== undefined) ex.rank = a.rank; return ex; }
  /** @type {Asset} */
  const asset = { id: a.id, kind: 'stock', symbol: a.symbol || displaySymbol(a.id), name: a.name || a.id, yahoo: a.id, dynamic: true, rank: a.rank };
  STOCKS.push(asset);
  ALL_ASSETS.push(asset);
  ASSET_BY_ID.set(asset.id, asset);
  if (persist) saveDynamic();
  return asset;
}

/** Entfernt eine dynamische Aktie wieder (nur wenn sie nirgends mehr gebraucht wird). */
export function unregisterStock(id) {
  const a = ASSET_BY_ID.get(id);
  if (!a?.dynamic) return;
  ASSET_BY_ID.delete(id);
  STOCKS.splice(STOCKS.indexOf(a), 1);
  ALL_ASSETS.splice(ALL_ASSETS.indexOf(a), 1);
}

export function saveDynamic() {
  try {
    const list = STOCKS.filter((x) => x.dynamic).map((x) => ({ id: x.id, name: x.name, symbol: x.symbol }));
    localStorage.setItem(ASSETS_KEY, JSON.stringify(list));
  } catch { /* ignore */ }
}

try {
  for (const a of JSON.parse(localStorage.getItem(ASSETS_KEY) || '[]')) registerStock(a, false);
} catch { /* ignore */ }

/** Vergleichsindex für das Portfolio-Diagramm. */
export const BENCHMARK = { yahoo: '^GSPC', name: 'S&P 500', currency: 'USD' };

export const RANGES = /** @type {const} */ (['1D', '1W', '1M', '3M', '6M', '1Y', 'ALL']);
/** @typedef {typeof RANGES[number]} RangeKey */

const DAY = 86400;
/** Sekunden je Zeitraum (ALL = null → seit Kontoeröffnung bzw. maximal). */
export const RANGE_SECONDS = { '1D': DAY, '1W': 7 * DAY, '1M': 30 * DAY, '3M': 91 * DAY, '6M': 182 * DAY, '1Y': 365 * DAY, ALL: null };

/** Yahoo-Parameter für Asset-Kursdiagramme. */
export const YAHOO_RANGE = {
  '1D': { range: '1d', interval: '5m' },
  '1W': { range: '5d', interval: '30m' },
  '1M': { range: '1mo', interval: '60m' },
  '3M': { range: '3mo', interval: '1d' },
  '6M': { range: '6mo', interval: '1d' },
  '1Y': { range: '1y', interval: '1d' },
  ALL: { range: 'max', interval: '1wk' },
};

/** CoinGecko „days“-Parameter. */
export const COINGECKO_DAYS = { '1D': '1', '1W': '7', '1M': '30', '3M': '90', '6M': '180', '1Y': '365', ALL: 'max' };

export const DEFAULT_SETTINGS = {
  theme: 'dark',
  refreshSeconds: 5,
  uiScale: 1,
  feeFixed: 0, // simulierte Gebühr pro Trade in CHF
  showOriginalCurrency: true,
  chart: { startLine: true, investedLine: false, benchmark: false, markers: true },
};

/** Fremdwährungen, deren Kurs nach CHF benötigt wird. */
export const FOREIGN_CURRENCIES = [...new Set(['USD', ...STOCKS.map((a) => a.currency || 'USD')])].filter((c) => c !== 'CHF');

export const DEFAULT_WATCHLIST = ['TTWO', 'NVDA', 'bitcoin', 'ethereum'];
