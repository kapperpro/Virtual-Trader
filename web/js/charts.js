// @ts-check
/**
 * Diagramme auf Basis von TradingView Lightweight Charts (v4).
 * Zoomen (Mausrad/Pinch), Verschieben (Ziehen), Fadenkreuz, Tooltips, Transaktionsmarkierungen.
 */
import { num, chf, dateTime, shortDate, pct, signedChf } from './format.js';

const LWC = () => /** @type {any} */ (window).LightweightCharts;
export const chartsAvailable = () => !!LWC();

function css(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Uhrzeit-Achsenbeschriftung in lokaler Zeit. */
function tickFormatter(time, tickType) {
  const d = new Date(time * 1000);
  switch (tickType) {
    case 0: return String(d.getFullYear());
    case 1: return d.toLocaleDateString('de-CH', { month: 'short' });
    case 2: return d.toLocaleDateString('de-CH', { day: 'numeric', month: 'short' });
    default: return d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
  }
}

function baseOptions(intraday = true) {
  const text = css('--text-3');
  const line = css('--line');
  return {
    autoSize: true,
    layout: { background: { type: 'solid', color: 'transparent' }, textColor: text, fontFamily: 'Geist Mono, ui-monospace, monospace', fontSize: 11, attributionLogo: false },
    grid: { vertLines: { visible: false }, horzLines: { color: line, style: 1 } },
    rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.08 } },
    timeScale: { borderVisible: false, timeVisible: intraday, secondsVisible: false, rightOffset: 2, fixLeftEdge: true, fixRightEdge: true, lockVisibleTimeRangeOnResize: true, tickMarkFormatter: tickFormatter },
    crosshair: {
      mode: 0,
      vertLine: { color: css('--text-3'), width: 1, style: 3, labelBackgroundColor: css('--surface-3') },
      horzLine: { color: css('--text-3'), width: 1, style: 3, labelBackgroundColor: css('--surface-3') },
    },
    localization: { locale: 'de-CH', timeFormatter: (t) => dateTime(t), priceFormatter: (p) => num(p) },
    handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: false } },
    kineticScroll: { touch: true, mouse: false },
  };
}

function overlay(el, html, cls = '') {
  let o = el.querySelector('.chart-overlay');
  if (!html) { o?.remove(); return; }
  if (!o) { o = document.createElement('div'); el.appendChild(o); }
  o.className = `chart-overlay ${cls}`;
  o.innerHTML = html;
}

function tooltip(el) {
  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  el.appendChild(tip);
  return {
    show(x, y, html) {
      tip.innerHTML = html;
      const w = tip.offsetWidth, h = tip.offsetHeight;
      const W = el.clientWidth;
      let left = x + 16;
      if (left + w > W - 60) left = x - w - 16;
      tip.style.left = `${Math.max(4, left)}px`;
      tip.style.top = `${Math.max(4, Math.min(y - h / 2, el.clientHeight - h - 30))}px`;
      tip.classList.add('show');
    },
    hide() { tip.classList.remove('show'); },
  };
}

/**
 * Portfolio-Diagramm mit Transaktionsmarkierungen.
 * @param {HTMLElement} el
 * @param {{ onMarkerClick: (txId: string) => void }} opts
 */
export function createPortfolioChart(el, opts) {
  if (!chartsAvailable()) {
    overlay(el, 'Chart-Bibliothek konnte nicht geladen werden. Bitte Internetverbindung prüfen und neu laden.', 'err');
    return null;
  }
  const L = LWC();
  const chart = L.createChart(el, baseOptions(true));
  const pos = css('--pos'), neg = css('--neg'), text = css('--text'), t3 = css('--text-3');
  const main = chart.addAreaSeries({
    lineColor: text, topColor: 'rgba(160,160,160,0.18)', bottomColor: 'rgba(160,160,160,0)', lineWidth: 2,
    priceLineVisible: false, lastValueVisible: true, crosshairMarkerRadius: 4, crosshairMarkerBorderColor: css('--bg'),
    priceFormat: { type: 'custom', formatter: (p) => num(p, { digits: 2 }) },
    // Mindest-Skala ±1 %: Rappen-Schwankungen sollen nicht wie ein Absturz aussehen.
    autoscaleInfoProvider: (original) => {
      const r = original();
      if (!r || !r.priceRange) return r;
      const { minValue, maxValue } = r.priceRange;
      const mid = (minValue + maxValue) / 2;
      const half = Math.max((maxValue - minValue) / 2, Math.abs(mid) * 0.01, 0.5);
      return { ...r, priceRange: { minValue: mid - half, maxValue: mid + half } };
    },
  });
  const start = chart.addLineSeries({ color: t3, lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
  const invested = chart.addLineSeries({ color: '#7aa7ff', lineWidth: 1, lineStyle: 0, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
  const bench = chart.addLineSeries({ color: '#e8b339', lineWidth: 1, lineStyle: 0, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
  const tip = tooltip(el);
  /** @type {Map<number, any>} */
  let byTime = new Map();
  let markerList = [];
  let startCapital = 100;
  let benchMap = new Map();

  chart.subscribeCrosshairMove((param) => {
    if (!param.time || !param.point || param.point.x < 0 || param.point.y < 0) return tip.hide();
    const d = param.seriesData.get(main);
    if (!d) return tip.hide();
    const p = byTime.get(param.time);
    const diff = d.value - startCapital;
    const txs = markerList.filter((m) => m.time === param.time);
    const b = benchMap.get(param.time);
    tip.show(param.point.x, param.point.y, `
      <div class="tt">${dateTime(param.time)}</div>
      <div class="tv">${chf(d.value)}</div>
      <div class="tr"><span>seit Start</span><span class="${diff >= 0 ? 'pos' : 'neg'}">${signedChf(diff)} · ${pct((diff / startCapital) * 100)}</span></div>
      ${p ? `<div class="tr"><span>Guthaben</span><span>${chf(p.cash)}</span></div><div class="tr"><span>Investiert</span><span>${chf(p.total - p.cash)}</span></div>` : ''}
      ${b != null ? `<div class="tr"><span>S&amp;P 500</span><span>${chf(b)}</span></div>` : ''}
      ${txs.length ? `<div class="tr" style="color:var(--text)"><span>${txs.length === 1 ? '1 Transaktion' : `${txs.length} Transaktionen`}</span><span>antippen ›</span></div>` : ''}`);
  });

  chart.subscribeClick((param) => {
    if (param.hoveredObjectId) return opts.onMarkerClick(String(param.hoveredObjectId));
    if (!param.point || !markerList.length) return;
    // nächstgelegene Markierung innerhalb von 16 px (wichtig für Touch)
    const ts = chart.timeScale();
    let best = null, bestDx = 16;
    for (const m of markerList) {
      const x = ts.timeToCoordinate(m.time);
      if (x == null) continue;
      const dx = Math.abs(x - param.point.x);
      if (dx < bestDx) { bestDx = dx; best = m; }
    }
    if (best) opts.onMarkerClick(best.id);
  });

  return {
    /**
     * @param {{ points: {t:number,total:number,cash:number,invested:number}[], startCapital: number,
     *   markers: {time:number, side:'buy'|'sell', id:string, symbol:string}[], benchmark?: [number, number][] | null,
     *   show: { startLine: boolean, investedLine: boolean, benchmark: boolean, markers: boolean } }} d
     */
    setData(d) {
      startCapital = d.startCapital;
      byTime = new Map(d.points.map((p) => [p.t, p]));
      overlay(el, '');
      const last = d.points[d.points.length - 1];
      const up = last ? last.total >= d.startCapital : true;
      const c = up ? pos : neg;
      main.applyOptions({ lineColor: c, topColor: hexA(c, 0.22), bottomColor: hexA(c, 0) });
      main.setMarkers([]); // alte Markierungen nie gegen neue Daten stehen lassen
      main.setData(d.points.map((p) => ({ time: p.t, value: p.total })));
      start.setData(d.show.startLine ? d.points.map((p) => ({ time: p.t, value: d.startCapital })) : []);
      invested.setData(d.show.investedLine ? d.points.map((p) => ({ time: p.t, value: p.invested })) : []);
      benchMap = new Map(d.show.benchmark && d.benchmark ? d.benchmark : []);
      bench.setData(d.show.benchmark && d.benchmark ? d.benchmark.map(([t, v]) => ({ time: t, value: v })) : []);
      markerList = d.show.markers ? d.markers : [];
      main.setMarkers(markerList.map((m) => ({
        time: m.time, id: m.id,
        position: m.side === 'buy' ? 'belowBar' : 'aboveBar',
        color: m.side === 'buy' ? pos : neg,
        shape: m.side === 'buy' ? 'arrowUp' : 'arrowDown',
        text: m.symbol, size: 1,
      })));
      chart.timeScale().fitContent();
    },
    /** Live-Aktualisierung des letzten Punkts ohne Zoom-Reset. */
    updateLast(p) {
      try {
        main.update({ time: p.t, value: p.total });
        byTime.set(p.t, p);
      } catch { /* älterer Zeitpunkt → ignorieren */ }
    },
    overlay: (html, cls) => overlay(el, html, cls),
    fit: () => chart.timeScale().fitContent(),
    destroy() { chart.remove(); },
  };
}

/**
 * Kursdiagramm eines Assets mit Volumen.
 * @param {HTMLElement} el
 */
export function createPriceChart(el) {
  if (!chartsAvailable()) {
    overlay(el, 'Chart-Bibliothek konnte nicht geladen werden.', 'err');
    return null;
  }
  const L = LWC();
  const chart = L.createChart(el, baseOptions(true));
  const pos = css('--pos'), neg = css('--neg');
  const area = chart.addAreaSeries({ lineWidth: 2, priceLineVisible: false, lastValueVisible: true, crosshairMarkerRadius: 4, crosshairMarkerBorderColor: css('--bg') });
  const vol = chart.addHistogramSeries({ priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
  chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 }, visible: false });
  const tip = tooltip(el);
  let currency = 'CHF';
  let volMap = new Map();
  let lastTime = 0;
  let bucket = 300;
  chart.subscribeCrosshairMove((param) => {
    if (!param.time || !param.point || param.point.x < 0) return tip.hide();
    const d = param.seriesData.get(area);
    if (!d) return tip.hide();
    const v = volMap.get(param.time);
    tip.show(param.point.x, param.point.y, `<div class="tt">${dateTime(param.time)}</div>
      <div class="tv">${currency} ${num(d.value)}</div>${v ? `<div class="tr"><span>Volumen</span><span>${new Intl.NumberFormat('de-CH', { notation: 'compact' }).format(v)}</span></div>` : ''}`);
  });
  return {
    /** @param {[number, number, number|null][]} points */
    setData(points, opts = { currency: 'CHF', intraday: true, markers: [], bucket: 300 }) {
      currency = opts.currency;
      bucket = opts.bucket || 300;
      lastTime = points.length ? points[points.length - 1][0] : 0;
      chart.applyOptions({ timeScale: { timeVisible: opts.intraday } });
      if (!points.length) { area.setData([]); vol.setData([]); overlay(el, 'Für diesen Zeitraum sind keine Kursdaten verfügbar.'); return; }
      overlay(el, '');
      const up = points[points.length - 1][1] >= points[0][1];
      const c = up ? pos : neg;
      area.applyOptions({ lineColor: c, topColor: hexA(c, 0.2), bottomColor: hexA(c, 0) });
      area.setMarkers([]);
      area.setData(points.map(([t, p]) => ({ time: t, value: p })));
      volMap = new Map(points.filter((p) => p[2] != null).map((p) => [p[0], p[2]]));
      vol.setData(points.filter((p) => p[2] != null).map(([t, p, v], i, arr) => ({
        time: t, value: v, color: i > 0 && p < arr[i - 1][1] ? hexA(neg, 0.35) : hexA(pos, 0.35),
      })));
      area.setMarkers((opts.markers || []).map((m) => ({
        time: m.time, position: m.side === 'buy' ? 'belowBar' : 'aboveBar', color: m.side === 'buy' ? pos : neg,
        shape: m.side === 'buy' ? 'arrowUp' : 'arrowDown', text: m.side === 'buy' ? 'K' : 'V',
      })));
      chart.timeScale().fitContent();
    },
    /** Live-Kurs in die letzte Kerze schreiben bzw. neue Kerze anfangen (ohne Zoom-Reset). */
    live(t, value) {
      if (!lastTime || !Number.isFinite(value) || t < lastTime) return;
      const time = t < lastTime + bucket ? lastTime : lastTime + Math.floor((t - lastTime) / bucket) * bucket;
      try { area.update({ time, value }); lastTime = time; } catch { /* ignorieren */ }
    },
    overlay: (html, cls) => overlay(el, html, cls),
    destroy() { chart.remove(); },
  };
}

/**
 * Vergleichsdiagramm (prozentuale Entwicklung mehrerer Assets).
 * @param {HTMLElement} el
 */
export function createCompareChart(el) {
  if (!chartsAvailable()) {
    overlay(el, 'Chart-Bibliothek konnte nicht geladen werden.', 'err');
    return null;
  }
  const L = LWC();
  const chart = L.createChart(el, {
    ...baseOptions(true),
    localization: { locale: 'de-CH', timeFormatter: (t) => dateTime(t), priceFormatter: (p) => `${p >= 0 ? '+' : ''}${p.toFixed(2)}%` },
  });
  let series = [];
  const tip = tooltip(el);
  let current = [];
  chart.subscribeCrosshairMove((param) => {
    if (!param.time || !param.point) return tip.hide();
    const rows = current.map((c, i) => {
      const d = param.seriesData.get(series[i]);
      return d ? `<div class="tr"><span style="color:${c.color}">${c.label}</span><span>${pct(d.value)}</span></div>` : '';
    }).join('');
    if (!rows) return tip.hide();
    tip.show(param.point.x, param.point.y, `<div class="tt">${dateTime(param.time)}</div>${rows}`);
  });
  return {
    /** @param {{label:string, color:string, points:[number, number][]}[]} list */
    setData(list, intraday = true) {
      series.forEach((s) => chart.removeSeries(s));
      chart.applyOptions({ timeScale: { timeVisible: intraday } });
      current = list;
      series = list.map((l) => {
        const s = chart.addLineSeries({ color: l.color, lineWidth: 2, priceLineVisible: false, lastValueVisible: true });
        const base = l.points[0]?.[1];
        s.setData(base ? l.points.map(([t, p]) => ({ time: t, value: ((p - base) / base) * 100 })) : []);
        return s;
      });
      chart.timeScale().fitContent();
    },
    overlay: (html, cls) => overlay(el, html, cls),
    destroy() { chart.remove(); },
  };
}

function hexA(color, a) {
  const c = color.replace('#', '');
  if (c.length !== 6) return color;
  const n = parseInt(c, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

export { shortDate };
