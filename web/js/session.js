// @ts-check
/**
 * Handelszeiten der Börsen (ohne Feiertage). Ob eine Börse gerade offen ist, meldet Yahoo selbst;
 * hier wird nur berechnet, wann sie als Nächstes öffnet – für verständliche Hinweise.
 */
import { ASSET_BY_ID } from './config.js';

const MON_FRI = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const SESSIONS = {
  US: { tz: 'America/New_York', open: [9, 30], close: [16, 0], name: 'US-Börse' },
  Tadawul: { tz: 'Asia/Riyadh', open: [10, 0], close: [15, 0], name: 'Tadawul (Saudi-Arabien)', days: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu'] },
  KRX: { tz: 'Asia/Seoul', open: [9, 0], close: [15, 30], name: 'Korea Exchange' },
  SSE: { tz: 'Asia/Shanghai', open: [9, 30], close: [15, 0], name: 'Börse Shanghai/Shenzhen' },
  HKEX: { tz: 'Asia/Hong_Kong', open: [9, 30], close: [16, 0], name: 'Hongkong' },
  TSE: { tz: 'Asia/Tokyo', open: [9, 0], close: [15, 30], name: 'Tokio' },
  TWSE: { tz: 'Asia/Taipei', open: [9, 0], close: [13, 30], name: 'Taiwan' },
  NSE: { tz: 'Asia/Kolkata', open: [9, 15], close: [15, 30], name: 'Indien (NSE)' },
  LSE: { tz: 'Europe/London', open: [8, 0], close: [16, 30], name: 'London' },
  SIX: { tz: 'Europe/Zurich', open: [9, 0], close: [17, 30], name: 'SIX Swiss Exchange' },
  XETRA: { tz: 'Europe/Berlin', open: [9, 0], close: [17, 30], name: 'Xetra' },
  Euronext: { tz: 'Europe/Amsterdam', open: [9, 0], close: [17, 30], name: 'Euronext' },
};

export function sessionOf(assetId) {
  const a = ASSET_BY_ID.get(assetId);
  if (!a || a.kind !== 'stock') return null;
  return SESSIONS[a.exchange || inferExchange(a.yahoo || a.id)] || SESSIONS.US;
}

const SUFFIX = { SR: 'Tadawul', KS: 'KRX', KQ: 'KRX', SS: 'SSE', SZ: 'SSE', HK: 'HKEX', T: 'TSE', TW: 'TWSE', NS: 'NSE', BO: 'NSE', L: 'LSE',
  SW: 'SIX', DE: 'XETRA', F: 'XETRA', AS: 'Euronext', PA: 'Euronext', BR: 'Euronext', MI: 'Euronext', MC: 'Euronext' };
/** Börse aus dem Yahoo-Suffix ableiten, z. B. „7203.T“ → Tokio. */
export function inferExchange(symbol) {
  const m = String(symbol).match(/\.([A-Z]{1,2})$/);
  return (m && SUFFIX[m[1]]) || 'US';
}

/** Offset (ms) der Zeitzone zum Zeitpunkt ts. */
function tzOffset(ts, tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ts)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  return asUtc - Math.floor(ts / 1000) * 1000;
}

/** Wandzeit in einer Zeitzone → UTC-Millisekunden. */
function zoned(y, m, d, h, mi, tz) {
  const guess = Date.UTC(y, m, d, h, mi);
  const off = tzOffset(guess, tz);
  const ts = guess - off;
  const off2 = tzOffset(ts, tz); // Sommerzeit-Wechsel
  return off2 === off ? ts : guess - off2;
}

/** Nächste reguläre Öffnung nach `now` (Handelstage je Börse), in UTC-ms. */
export function nextOpen(assetId, now = Date.now()) {
  const s = sessionOf(assetId);
  if (!s) return null;
  for (let i = 0; i < 8; i++) {
    const day = new Date(now + i * 86400000);
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: s.tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' })
      .formatToParts(day).map((x) => [x.type, x.value]));
    if (!(s.days || MON_FRI).includes(p.weekday)) continue;
    const open = zoned(+p.year, +p.month - 1, +p.day, s.open[0], s.open[1], s.tz);
    if (open > now) return open;
  }
  return null;
}

/** „Mo 23.11., 15:30“ in lokaler Zeit */
export function fmtOpen(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return `${d.toLocaleDateString('de-CH', { weekday: 'short' })} ${d.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit' })}, ${d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })}`;
}

/** Lokale Handelszeit als Text, z. B. „15:30–22:00“ (heute umgerechnet). */
export function localHours(assetId) {
  const s = sessionOf(assetId);
  if (!s) return '';
  const o = nextOpen(assetId);
  if (!o) return '';
  const close = o + ((s.close[0] - s.open[0]) * 60 + (s.close[1] - s.open[1])) * 60000;
  const f = (t) => new Date(t).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
  return `${f(o)}–${f(close)}`;
}
