// @ts-check
/**
 * Persistenter Zustand (localStorage). Alles wird sofort nach jeder Änderung gespeichert,
 * sodass Neuladen/Browser-Neustart nichts verliert. Ein Reset passiert nur über
 * resetPortfolio()/deleteAll(), die ausschliesslich nach bestätigtem Dialog aufgerufen werden.
 */
import { START_CAPITAL, STORAGE_KEY, DEFAULT_SETTINGS, DEFAULT_WATCHLIST, ASSET_BY_ID, registerStock } from './config.js';

/** @typedef {import('./engine.js').Transaction} Transaction */
/**
 * @typedef {{ version: 1, savedAt?: number, createdAt: number, startCapital: number, transactions: Transaction[],
 *   watchlist: string[], snapshots: [number, number, number, number][], settings: typeof DEFAULT_SETTINGS,
 *   orders: import('./engine.js').Order[] }} State
 */

/** @returns {State} */
function freshState(settings = DEFAULT_SETTINGS, watchlist = DEFAULT_WATCHLIST, capital = START_CAPITAL) {
  return {
    version: 1, createdAt: Date.now(), startCapital: capital,
    transactions: [], orders: [], watchlist: [...watchlist], snapshots: [], settings: structuredClone(settings),
  };
}

function mergeSettings(s) {
  return { ...DEFAULT_SETTINGS, ...(s || {}), chart: { ...DEFAULT_SETTINGS.chart, ...(s?.chart || {}) } };
}

/** Prüft/normalisiert geladene Daten. Wirft bei ungültigem Format. */
export function normalize(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Ungültiges Format');
  if (!Array.isArray(raw.transactions)) throw new Error('Transaktionen fehlen');
  for (const t of raw.transactions) {
    if (!t || (t.side !== 'buy' && t.side !== 'sell') || !Number.isFinite(t.qty) || !Number.isFinite(t.cashDelta) || !Number.isFinite(t.ts)) {
      throw new Error('Ungültige Transaktion gefunden');
    }
  }
  // Aktien aus früheren Trades bleiben bekannt, auch wenn sie nicht mehr in den Top 30 sind.
  for (const t of [...raw.transactions, ...(Array.isArray(raw.orders) ? raw.orders : [])]) {
    if (t?.kind === 'stock' && !ASSET_BY_ID.has(t.assetId)) registerStock({ id: t.assetId, name: t.name, symbol: t.symbol });
  }
  return {
    version: 1,
    savedAt: Number.isFinite(raw.savedAt) ? raw.savedAt : 0,
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
    startCapital: Number.isFinite(raw.startCapital) && raw.startCapital > 0 ? Math.round(raw.startCapital * 100) / 100 : START_CAPITAL,
    transactions: raw.transactions.map((t) => ({ orderType: 'market', note: '', ...t })),
    // Migration: neue Felder mit Standardwerten ergänzen, nichts löschen
    orders: (Array.isArray(raw.orders) ? raw.orders.filter((o) => o && (o.side === 'buy' || o.side === 'sell') && o.assetId) : [])
      .map((o) => ({ orderType: 'market', note: '', ...o })),
    watchlist: Array.isArray(raw.watchlist) ? raw.watchlist.filter((id) => ASSET_BY_ID.has(id)) : [...DEFAULT_WATCHLIST],
    snapshots: Array.isArray(raw.snapshots) ? raw.snapshots.filter((s) => Array.isArray(s) && s.length === 4) : [],
    settings: mergeSettings(raw.settings),
  };
}

let storageOk = true;
let loadWarning = '';

/** @returns {State} */
function load() {
  let text = null;
  try {
    text = localStorage.getItem(STORAGE_KEY);
  } catch {
    storageOk = false;
    return freshState();
  }
  if (!text) return freshState();
  try {
    return normalize(JSON.parse(text));
  } catch (e) {
    // Beschädigte Daten nicht stillschweigend überschreiben: Kopie sichern.
    try { localStorage.setItem(`${STORAGE_KEY}.corrupt.${Date.now()}`, text); } catch { /* ignore */ }
    loadWarning = 'Gespeicherte Daten waren beschädigt. Eine Kopie wurde gesichert und ein neues Konto angelegt.';
    return freshState();
  }
}

/** @type {State} */
let state = load();
const listeners = new Set();

function persistLocal() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    storageOk = true;
  } catch {
    storageOk = false;
  }
}

/** Jede echte Änderung: Zeitstempel setzen, lokal speichern und an das Programm (Datei) senden. */
function persist() {
  state.savedAt = Date.now();
  persistLocal();
  schedulePush();
}

// ---------- Speicherung als Datei über das Virtual-Trader-Programm ----------
let filePath = '';
let fileOk = /** @type {boolean|null} */ (null);
let pushTimer = 0;
let pushPending = false;
function schedulePush() {
  pushPending = true;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => pushNow(), 400);
}
async function pushNow(keepalive = false) {
  if (!pushPending) return;
  pushPending = false;
  try {
    const r = await fetch('/api/state', {
      method: 'PUT', keepalive, headers: { 'X-VT': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(state),
    });
    fileOk = r.ok;
    if (r.ok) filePath = (await r.json()).path || filePath;
  } catch {
    fileOk = false;
    pushPending = true;
  }
}
try {
  window.addEventListener('pagehide', () => { pushNow(true); });
  window.addEventListener('vt-before-close', () => { pushNow(true); });
} catch { /* ignore (Tests) */ }

/** Beim Start: Stand aus der Datei laden (massgeblich, wenn neuer) oder lokalen Stand hochladen. */
async function syncFromFile() {
  try {
    const r = await fetch('/api/state');
    const j = await r.json();
    filePath = j.path || '';
    fileOk = true;
    if (j.state) {
      const fromFile = normalize(j.state);
      if ((fromFile.savedAt || 0) >= (state.savedAt || 0)) {
        state = fromFile;
        persistLocal();
        emit();
        return;
      }
    }
    if (state.transactions.length || state.orders.length || state.savedAt) { pushPending = true; await pushNow(); }
  } catch {
    fileOk = false;
  }
}
// Erst-Speicherung lokal, damit createdAt fix ist (ohne Zeitstempel → Datei hat Vorrang).
persistLocal();

// Browser bitten, die Daten nicht automatisch zu löschen.
try { navigator.storage?.persist?.(); } catch { /* ignore */ }

// Synchronisation zwischen mehreren Tabs.
try {
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY || !e.newValue) return;
    try {
      state = normalize(JSON.parse(e.newValue));
      emit();
    } catch { /* ignore */ }
  });
} catch { /* ignore (Tests) */ }

function emit() {
  for (const fn of listeners) {
    try { fn(state); } catch (err) { console.error(err); }
  }
}

export const store = {
  get: () => state,
  isStorageOk: () => storageOk,
  fileStatus: () => ({ ok: fileOk, path: filePath }),
  syncFromFile,
  takeLoadWarning: () => { const w = loadWarning; loadWarning = ''; return w; },
  /** @param {(s: State) => void} fn */
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  /** @param {(s: State) => void} mutator */
  update(mutator, { silent = false } = {}) {
    mutator(state);
    persist();
    if (!silent) emit();
  },
  /** @param {Transaction} tx */
  addTransaction(tx) {
    this.update((s) => { s.transactions.push(tx); });
  },
  addOrder(order) { this.update((s) => { s.orders.push(order); }); },
  cancelOrder(id) { this.update((s) => { s.orders = s.orders.filter((o) => o.id !== id); }); },
  /** Order ausführen: Transaktion speichern und Order entfernen (eine Speicherung). */
  fillOrder(id, tx, cancelIds = []) {
    this.update((s) => { s.orders = s.orders.filter((o) => o.id !== id && !cancelIds.includes(o.id)); if (tx) s.transactions.push(tx); });
  },
  /** Transaktion und zugehörige Absicherungs-Orders (Stop-Loss/Take-Profit) in einem Schritt speichern. */
  addTransactionWithOrders(tx, orders) { this.update((s) => { s.transactions.push(tx); s.orders.push(...orders); }); },
  toggleWatch(id) {
    this.update((s) => {
      const i = s.watchlist.indexOf(id);
      if (i >= 0) s.watchlist.splice(i, 1); else s.watchlist.push(id);
    });
  },
  /** Speichert einen Portfolio-Datenpunkt (Sekunden, Gesamt, Guthaben, Einstand). */
  addSnapshot(t, total, cash, invested) {
    const snaps = state.snapshots;
    const last = snaps[snaps.length - 1];
    if (last && t - last[0] < 60) snaps[snaps.length - 1] = [t, total, cash, invested];
    else snaps.push([t, total, cash, invested]);
    state.snapshots = compactSnapshots(snaps, t);
    persistLocal();
    schedulePush();
  },
  /** Portfolio zurücksetzen: Transaktionen und Verlauf weg, Watchlist & Einstellungen bleiben. */
  /** @param {number} [capital] individuelles Startkapital in CHF */
  resetPortfolio(capital = START_CAPITAL) {
    state = freshState(state.settings, state.watchlist, Math.round(capital * 100) / 100);
    persist();
    emit();
  },
  deleteAll() {
    try {
      Object.keys(localStorage).filter((k) => k.startsWith('vt.')).forEach((k) => localStorage.removeItem(k));
    } catch { /* ignore */ }
    state = freshState();
    persist();
    emit();
  },
  exportJson() {
    return JSON.stringify({ app: 'virtual-trader', exportedAt: new Date().toISOString(), ...state }, null, 2);
  },
  importJson(text) {
    const next = normalize(JSON.parse(text));
    state = next;
    persist();
    emit();
  },
};

/**
 * Dünnt alte Datenpunkte aus: 48 h minütlich, bis 90 Tage stündlich, danach täglich.
 * @param {[number, number, number, number][]} snaps
 */
export function compactSnapshots(snaps, now) {
  const out = [];
  let lastBucket = null;
  for (const s of snaps) {
    const age = now - s[0];
    const size = age < 48 * 3600 ? 60 : age < 90 * 86400 ? 3600 : 86400;
    const bucket = `${size}:${Math.floor(s[0] / size)}`;
    if (bucket === lastBucket) out[out.length - 1] = s; // letzter Wert je Bucket
    else out.push(s);
    lastBucket = bucket;
  }
  return out.slice(-6000);
}
