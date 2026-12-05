// @ts-check
/**
 * Aktuelle Top 30 der wertvollsten Unternehmen (companiesmarketcap.com, CSV über den lokalen Server).
 * Die Liste wird alle 6 Stunden neu geladen; neue Unternehmen werden automatisch handelbar.
 */
import { registerStock, unregisterStock, saveDynamic, STOCKS, STOCK_SYMBOL_RE } from './config.js';
import { store } from './store.js';

const KEY = 'vt.top30.v1';
const MAX_AGE = 6 * 3600_000;
/** Gleiche Firma, andere Aktiengattung/Börse → bestehenden Eintrag verwenden. */
const ALIAS = { GOOG: 'GOOGL', ASML: 'ASML.AS', 'RO.SW': 'ROG.SW' };

/** @type {{ items: {rank:number, id:string, name:string, country:string}[], fetchedAt: number, error: string }} */
let state = { items: [], fetchedAt: 0, error: '' };
const listeners = new Set();

try {
  const c = JSON.parse(localStorage.getItem(KEY) || 'null');
  if (c?.items?.length) state = { items: c.items, fetchedAt: c.fetchedAt, error: '' };
} catch { /* ignore */ }
apply();

/** Einfacher CSV-Parser (mit Anführungszeichen). */
export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

/** Wandelt die CSV in die Top-30-Liste um. */
export function parseTop30(text) {
  const rows = parseCsv(text.replace(/^﻿/, ''));
  const head = rows.shift()?.map((h) => h.trim().toLowerCase()) || [];
  const col = (name) => head.findIndex((h) => h === name || h.startsWith(name));
  const iRank = col('rank'), iName = col('name'), iSym = col('symbol'), iCountry = col('country');
  if (iName < 0 || iSym < 0) throw new Error('Unerwartetes Format der Rangliste');
  const items = [];
  for (const r of rows) {
    const raw = (r[iSym] || '').trim().toUpperCase();
    const id = ALIAS[raw] || raw;
    if (!STOCK_SYMBOL_RE.test(id)) continue;
    items.push({ rank: iRank >= 0 ? Number(r[iRank]) || items.length + 1 : items.length + 1, id, name: (r[iName] || id).trim(), country: (r[iCountry] || '').trim() });
    if (items.length >= 30) break;
  }
  if (items.length < 10) throw new Error('Rangliste unvollständig');
  return items.sort((a, b) => a.rank - b.rank);
}

function apply() {
  for (const s of STOCKS) delete s.rank;
  state.items.forEach((it, i) => registerStock({ id: it.id, name: it.name, rank: i + 1 }, false));
  // Unternehmen, die aus den Top 30 gefallen sind, verschwinden – ausser du hältst, beobachtest oder bestellst sie.
  const st = store.get();
  const used = new Set([...st.transactions.map((t) => t.assetId), ...st.orders.map((o) => o.assetId), ...st.watchlist]);
  for (const a of [...STOCKS]) if (a.dynamic && !a.rank && !used.has(a.id)) unregisterStock(a.id);
  saveDynamic();
}

/** Lädt die Liste neu, wenn sie älter als 6 Stunden ist (oder force). */
export async function refreshTop30(force = false) {
  if (!force && state.items.length && Date.now() - state.fetchedAt < MAX_AGE) return;
  try {
    const r = await fetch('/api/top30', { headers: { Accept: 'text/csv' } });
    const text = await r.text();
    if (!r.ok) throw new Error(JSON.parse(text)?.error || `HTTP ${r.status}`);
    state = { items: parseTop30(text), fetchedAt: Date.now(), error: '' };
    try { localStorage.setItem(KEY, JSON.stringify({ items: state.items, fetchedAt: state.fetchedAt })); } catch { /* ignore */ }
    apply();
  } catch (e) {
    state = { ...state, error: e instanceof TypeError ? 'Lokaler Server nicht erreichbar' : String(e.message || e) };
  }
  listeners.forEach((fn) => { try { fn(); } catch (err) { console.error(err); } });
}

export const getTop30 = () => state;
export function subscribeTop30(fn) { listeners.add(fn); return () => listeners.delete(fn); }
