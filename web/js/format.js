// @ts-check
/** Formatierung für CHF, Prozent, Mengen, Datum (de-CH). */

const chf2 = new Intl.NumberFormat('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Rundet auf Rappen. */
export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
/** Rundet Mengen auf 8 Nachkommastellen. */
export const round8 = (n) => Math.round(n * 1e8) / 1e8;

/** Preis mit sinnvoller Genauigkeit (kleine Kryptopreise brauchen mehr Stellen). */
export function num(n, opts = {}) {
  if (n == null || !Number.isFinite(n)) return '–';
  const abs = Math.abs(n);
  const digits = opts.digits ?? (abs === 0 ? 2 : abs < 0.0001 ? 8 : abs < 0.01 ? 6 : abs < 1 ? 4 : 2);
  return new Intl.NumberFormat('de-CH', { minimumFractionDigits: Math.min(digits, 2), maximumFractionDigits: digits }).format(n);
}

/** z. B. „CHF 1’234.50“ */
export function chf(n, opts = {}) {
  if (n == null || !Number.isFinite(n)) return '–';
  const s = opts.precise ? num(n) : chf2.format(n);
  return `${opts.noPrefix ? '' : 'CHF '}${s}`;
}

/** Vorzeichenbehaftet: „+CHF 3.20“ / „−CHF 1.05“ */
export function signedChf(n) {
  if (n == null || !Number.isFinite(n)) return '–';
  const v = round2(n);
  const sign = v > 0 ? '+' : v < 0 ? '−' : '±';
  return `${sign}CHF ${chf2.format(Math.abs(v))}`;
}

export function pct(n, opts = {}) {
  if (n == null || !Number.isFinite(n)) return '–';
  const v = Math.round(n * 100) / 100;
  const sign = opts.signed === false ? '' : v > 0 ? '+' : v < 0 ? '−' : '±';
  return `${sign}${new Intl.NumberFormat('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(v))}%`;
}

export function money(n, currency) {
  if (n == null || !Number.isFinite(n)) return '–';
  return `${currency} ${num(n)}`;
}

export function qty(n) {
  if (n == null || !Number.isFinite(n)) return '–';
  const abs = Math.abs(n);
  const digits = abs >= 1000 ? 2 : abs >= 1 ? 4 : 8;
  return new Intl.NumberFormat('de-CH', { maximumFractionDigits: digits }).format(n);
}

export function compact(n) {
  if (n == null || !Number.isFinite(n)) return '–';
  return new Intl.NumberFormat('de-CH', { notation: 'compact', maximumFractionDigits: 2 }).format(n);
}

/** Unix-Sekunden oder ms → „18.11.2026, 14:32“ */
export function dateTime(t, withSeconds = false) {
  const d = new Date(t > 1e12 ? t : t * 1000);
  return d.toLocaleString('de-CH', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
    ...(withSeconds ? { second: '2-digit' } : {}),
  });
}

export function time(t) {
  const d = new Date(t > 1e12 ? t : t * 1000);
  return d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function shortDate(t) {
  const d = new Date(t > 1e12 ? t : t * 1000);
  return d.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

/** „vor 2 Min.“ */
export function ago(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 10) return 'gerade eben';
  if (s < 60) return `vor ${s} Sek.`;
  const m = Math.round(s / 60);
  if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60);
  if (h < 48) return `vor ${h} Std.`;
  return `vor ${Math.round(h / 24)} Tagen`;
}

/** CSS-Klasse für Gewinn/Verlust. */
export const tone = (n) => (n > 0.004 ? 'pos' : n < -0.004 ? 'neg' : 'flat');

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
}
