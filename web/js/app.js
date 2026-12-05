// @ts-check
/** Einstiegspunkt: Navigation, Router, Aktualisierungsschleife. */
import { store } from './store.js';
import { refreshQuotes, subscribeMarket, getStatus, getQuote } from './market.js';
import { book, valuation, availableCash } from './context.js';
import { buildBuy, buildSell, reservations, triggerReached, ORDER_LABEL } from './engine.js';
import { initDesktop } from './desktop.js';
import { ASSET_BY_ID } from './config.js';
import { refreshTop30 } from './top30.js';
import { icons, toast, $ } from './ui.js';
import { chf } from './format.js';
import * as dashboard from './views/dashboard.js';
import * as markets from './views/markets.js';
import * as portfolio from './views/portfolio.js';
import * as watchlist from './views/watchlist.js';
import * as transactions from './views/transactions.js';
import * as settings from './views/settings.js';
import * as asset from './views/asset.js';

const ROUTES = {
  dashboard: { view: dashboard, label: 'Dashboard', icon: icons.dashboard },
  markets: { view: markets, label: 'Märkte', icon: icons.markets },
  portfolio: { view: portfolio, label: 'Portfolio', icon: icons.portfolio },
  watchlist: { view: watchlist, label: 'Watchlist', icon: icons.watchlist },
  transactions: { view: transactions, label: 'Transaktionen', icon: icons.transactions },
  settings: { view: settings, label: 'Einstellungen', icon: icons.settings },
  asset: { view: asset, label: 'Asset', icon: '', hidden: true },
};

/** @type {any} */
let current = null;
let currentName = '';
let currentTheme = store.get().settings.theme;

function renderNav() {
  $('#nav').innerHTML = Object.entries(ROUTES).filter(([, r]) => !r.hidden)
    .map(([k, r]) => `<a href="#/${k}" data-route="${k}">${r.icon}<span>${r.label}</span></a>`).join('');
  $('#top-settings').innerHTML = icons.settings;
}

function parseHash() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const name = parts[0] && ROUTES[parts[0]] ? parts[0] : 'dashboard';
  return { name, params: parts.slice(1) };
}

function route() {
  const { name, params } = parseHash();
  try { current?.view.unmount?.(); } catch (e) { console.error(e); }
  const host = $('#view');
  host.innerHTML = '';
  const container = document.createElement('div');
  container.className = 'view';
  host.appendChild(container);
  currentName = name;
  current = ROUTES[name];
  document.querySelectorAll('#nav a').forEach((a) => {
    const active = /** @type {HTMLElement} */ (a).dataset.route === (name === 'asset' ? 'markets' : name);
    a.classList.toggle('active', active);
    if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  document.title = `${name === 'asset' ? decodeURIComponent(params[0] || '') : current.label} · Virtual Trader`;
  window.scrollTo(0, 0);
  try { current.view.mount(container, params); } catch (e) {
    console.error(e);
    container.innerHTML = `<div class="notice err">Diese Ansicht konnte nicht geladen werden: ${String(e.message)}</div>`;
  }
  // sofort benötigte Kurse laden
  refresh(false);
}

// ---------- Kurs-Aktualisierung ----------
function neededIds() {
  const s = store.get();
  const ids = new Set([...book().positions.keys(), ...s.watchlist, ...s.orders.map((o) => o.assetId)]);
  const extra = current?.view.neededIds?.() || [];
  extra.forEach((id) => ids.add(id));
  if (currentName === 'dashboard' && !ids.size) ids.add('TTWO');
  return [...ids];
}

let refreshing = false;
let timer = 0;
async function refresh(force) {
  if (refreshing) return;
  refreshing = true;
  try { await refreshQuotes(neededIds(), { force }); } finally { refreshing = false; }
  processOrders();
  recordSnapshot();
}

function schedule() {
  clearInterval(timer);
  timer = window.setInterval(() => { if (!document.hidden || store.get().orders.length) refresh(false); }, Math.max(5, store.get().settings.refreshSeconds) * 1000);
}

/**
 * Prüft offene Orders bei jeder Kursaktualisierung (Aktien ca. alle 5 s, Krypto jede Sekunde):
 *  - Market (Börse war zu): erster Kurs nach Börsenöffnung
 *  - Limit / Stop-Loss / Take-Profit: sobald der Live-Kurs den Zielkurs erreicht
 * Ausgeführt wird zum aktuellen Kurs; OCO-Geschwister (Stop-Loss ↔ Take-Profit) werden storniert.
 */
function processOrders() {
  for (const o of [...store.get().orders]) {
    if (!store.get().orders.some((x) => x.id === o.id)) continue; // bereits per OCO storniert
    const q = getQuote(o.assetId);
    if (!q || q.stale || q.priceChf == null) continue;
    if (o.kind === 'stock' && q.marketState !== 'OPEN') continue;
    const type = o.orderType || 'market';
    if (type === 'market' ? q.time * 1000 <= o.ts : !triggerReached(o, q.priceChf)) continue;
    const st = store.get();
    const a = ASSET_BY_ID.get(o.assetId);
    if (!a) { store.fillOrder(o.id, null); continue; }
    const siblings = o.ocoId ? st.orders.filter((x) => x.ocoId === o.ocoId && x.id !== o.id).map((x) => x.id) : [];
    const quote = { price: q.price, currency: q.currency, fx: q.fx ?? 1, priceChf: q.priceChf, time: q.time, source: q.source };
    const others = st.orders.filter((x) => x.id !== o.id && !siblings.includes(x.id));
    const common = { asset: a, quote, fee: o.fee, transactions: st.transactions, startCapital: st.startCapital, reserved: reservations(others) };
    const r = o.side === 'buy' ? buildBuy({ ...common, amountChf: o.amountChf }) : buildSell({ ...common, qty: o.qty });
    if (r.ok) {
      store.fillOrder(o.id, { ...r.tx, orderTs: o.ts, orderType: type, targetPrice: o.targetPrice, note: o.note || '' }, siblings);
      toast(`${ORDER_LABEL[type]} ausgeführt: ${o.side === 'buy' ? 'Kauf' : 'Verkauf'} ${a.symbol} zu ${chf(q.priceChf, { precise: true })}`);
    } else {
      store.fillOrder(o.id, null, siblings);
      toast(`${ORDER_LABEL[type]}-Order ${a.symbol} storniert: ${r.error}`, 'err');
    }
  }
}

/** Speichert einen echten Datenpunkt, wenn alle Positionen frisch bewertet sind. */
function recordSnapshot() {
  const v = valuation();
  if (!v.complete) return;
  const fresh = [...book().positions.keys()].every((id) => { const q = getQuote(id); return q && !q.stale; });
  if (!fresh) return;
  store.addSnapshot(Math.floor(Date.now() / 1000), v.total, v.cash, v.invested);
}

function renderChrome() {
  $('#side-cash').textContent = chf(availableCash());
  const s = getStatus();
  const anyErr = s.stocks.ok === false || s.crypto.ok === false;
  const html = anyErr
    ? `<span class="status-pill err"><i class="led"></i>Daten gestört</span>`
    : s.stocks.ok || s.crypto.ok ? '<span class="status-pill ok"><i class="led"></i>Live</span>' : '<span class="status-pill warn"><i class="led"></i>Lädt</span>';
  $('#top-status').innerHTML = html;
  const line = (st, name) => `<span class="status-pill ${st.ok === false ? 'err' : st.ok ? 'ok' : 'warn'}"><i class="led"></i>${name} · ${st.ok === false ? 'gestört' : st.fetchedAt ? new Date(st.fetchedAt).toLocaleTimeString('de-CH') : 'lädt'}</span>`;
  $('#side-status').innerHTML = `<div style="display:grid;gap:6px">${line(s.stocks, 'Aktien')}${line(s.crypto, 'Krypto')}</div>`;
}

// ---------- Start ----------
renderNav();
window.addEventListener('hashchange', route);
subscribeMarket(() => {
  processOrders();
  renderChrome();
  try { current?.view.update?.('market'); } catch (e) { console.error(e); }
});
let lastRefreshSetting = store.get().settings.refreshSeconds;
store.subscribe((s) => {
  renderChrome();
  if (s.settings.refreshSeconds !== lastRefreshSetting) { lastRefreshSetting = s.settings.refreshSeconds; schedule(); }
  if (s.settings.theme !== currentTheme) {
    currentTheme = s.settings.theme;
    document.documentElement.setAttribute('data-theme', currentTheme);
    if (currentName !== 'settings') route();
    return;
  }
  try { current?.view.update?.('store'); } catch (e) { console.error(e); }
  // neu gekaufte Assets direkt mit Kursen versorgen
  if (neededIds().some((id) => !getQuote(id))) refresh(false);
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(false); });
window.addEventListener('online', () => { toast('Wieder online – Daten werden aktualisiert'); refresh(true); });
window.addEventListener('offline', () => toast('Keine Internetverbindung – Kurse sind nicht aktuell', 'err'));

const warn = store.takeLoadWarning();
if (warn) setTimeout(() => toast(warn, 'err'), 400);
if (!store.isStorageOk()) setTimeout(() => toast('Speichern nicht möglich (privater Modus?). Fortschritt geht beim Schliessen verloren.', 'err'), 600);

// Lebenszeichen an das Programm: Wird das Fenster geschlossen, beendet es sich.
const beat = () => fetch('/api/heartbeat', { method: 'POST', keepalive: true }).catch(() => {});
beat();
setInterval(beat, 15_000);
window.addEventListener('pagehide', () => { try { navigator.sendBeacon('/api/bye'); } catch { /* ignore */ } });
window.addEventListener('pageshow', beat);

await store.syncFromFile();
await initDesktop(store.get().settings.uiScale);
renderChrome();
route();
schedule();
refreshTop30();
setInterval(() => refreshTop30(), 3600_000);
