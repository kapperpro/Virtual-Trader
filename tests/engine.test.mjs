import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replay, buildBuy, buildSell, valuate } from '../web/js/engine.js';
import { reconstruct, assetsHeldIn, stepFor } from '../web/js/history.js';
import { START_CAPITAL } from '../web/js/config.js';
import { compactSnapshots, normalize } from '../web/js/store.js';

const NVDA = { id: 'NVDA', kind: 'stock', symbol: 'NVDA', name: 'NVIDIA' };
const BTC = { id: 'bitcoin', kind: 'crypto', symbol: 'BTC', name: 'Bitcoin' };
const q = (price, fx = 0.8) => ({ price, currency: fx === 1 ? 'CHF' : 'USD', fx, priceChf: price * fx, time: 0 });

test('1. Startkapital beträgt exakt 100 CHF', () => {
  assert.equal(START_CAPITAL, 100);
  assert.equal(replay([], START_CAPITAL).cash, 100);
});

test('2. Kauf reduziert das Guthaben korrekt (Betrag in CHF)', () => {
  const r = buildBuy({ asset: NVDA, quote: q(200), amountChf: 20, fee: 0, transactions: [], startCapital: 100 });
  assert.ok(r.ok);
  assert.equal(r.tx.gross, 20);
  assert.equal(r.tx.qty, 0.125); // 20 / (200*0.8)
  const b = replay([r.tx], 100);
  assert.equal(b.cash, 80);
  assert.equal(b.positions.get('NVDA').qty, 0.125);
});

test('2b. Kauf per Stückzahl inkl. Gebühr', () => {
  const r = buildBuy({ asset: NVDA, quote: q(100), qty: 0.5, fee: 1, transactions: [], startCapital: 100 });
  assert.ok(r.ok);
  assert.equal(r.tx.gross, 40);
  assert.equal(r.tx.cashDelta, -41);
  assert.equal(replay([r.tx], 100).cash, 59);
  assert.equal(replay([r.tx], 100).positions.get('NVDA').avgCost, 82); // (40+1)/0.5
});

test('Kein Kauf ohne ausreichendes Guthaben', () => {
  const r = buildBuy({ asset: NVDA, quote: q(100), amountChf: 100.01, fee: 0, transactions: [], startCapital: 100 });
  assert.equal(r.ok, false);
  const r2 = buildBuy({ asset: NVDA, quote: q(100), amountChf: 100, fee: 0.5, transactions: [], startCapital: 100 });
  assert.equal(r2.ok, false);
  const r3 = buildBuy({ asset: NVDA, quote: q(100), amountChf: 100, fee: 0, transactions: [], startCapital: 100 });
  assert.ok(r3.ok);
});

test('Kein Kauf ohne gültigen Kurs', () => {
  const r = buildBuy({ asset: NVDA, quote: null, amountChf: 10, fee: 0, transactions: [], startCapital: 100 });
  assert.equal(r.ok, false);
});

test('Kein Verkauf ohne Position', () => {
  const r = buildSell({ asset: NVDA, quote: q(100), qty: 1, fee: 0, transactions: [], startCapital: 100 });
  assert.equal(r.ok, false);
});

test('3./4. Verkauf erhöht Guthaben, realisierter G/V korrekt', () => {
  const buy = buildBuy({ asset: BTC, quote: q(50000, 1), amountChf: 50, fee: 0, transactions: [], startCapital: 100, now: 1000 });
  assert.ok(buy.ok);
  const txs = [buy.tx];
  // Kurs steigt um 10 %
  const sell = buildSell({ asset: BTC, quote: q(55000, 1), qty: 0.0005, fee: 0, transactions: txs, startCapital: 100, now: 2000 });
  assert.ok(sell.ok);
  assert.equal(sell.tx.gross, 27.5);
  assert.equal(sell.tx.realized, 2.5);
  txs.push(sell.tx);
  const b = replay(txs, 100);
  assert.equal(b.cash, 77.5);
  assert.equal(b.realized, 2.5);
  assert.ok(Math.abs(b.positions.get('bitcoin').qty - 0.0005) < 1e-12);
  // Rest komplett verkaufen mit Verlust
  const sellAll = buildSell({ asset: BTC, quote: q(40000, 1), all: true, fee: 0, transactions: txs, startCapital: 100, now: 3000 });
  assert.ok(sellAll.ok);
  assert.equal(sellAll.tx.realized, -5); // 20 - 25
  txs.push(sellAll.tx);
  const b2 = replay(txs, 100);
  assert.equal(b2.positions.size, 0);
  assert.equal(b2.cash, 97.5);
  assert.equal(b2.realized, -2.5);
});

test('Verkauf von mehr als vorhanden wird abgelehnt', () => {
  const buy = buildBuy({ asset: BTC, quote: q(50000, 1), amountChf: 50, fee: 0, transactions: [], startCapital: 100 });
  const r = buildSell({ asset: BTC, quote: q(50000, 1), qty: 0.01, fee: 0, transactions: [buy.tx], startCapital: 100 });
  assert.equal(r.ok, false);
});

test('Durchschnittlicher Einkaufspreis über mehrere Käufe', () => {
  const t1 = buildBuy({ asset: NVDA, quote: q(100, 1), amountChf: 10, fee: 0, transactions: [], startCapital: 100, now: 1 }).tx;
  const t2 = buildBuy({ asset: NVDA, quote: q(200, 1), amountChf: 10, fee: 0, transactions: [t1], startCapital: 100, now: 2 }).tx;
  const p = replay([t1, t2], 100).positions.get('NVDA');
  assert.equal(p.qty, 0.15);
  assert.ok(Math.abs(p.avgCost - 133.3333333) < 1e-5);
});

test('5. Währungsumrechnung USD→CHF und Bewertung', () => {
  const t = buildBuy({ asset: NVDA, quote: q(100, 0.9), amountChf: 45, fee: 0, transactions: [], startCapital: 100 }).tx;
  assert.equal(t.priceChf, 90);
  assert.equal(t.qty, 0.5);
  const v = valuate(replay([t], 100), () => 110 * 0.85, 100); // Kurs + FX ändern sich
  assert.ok(Math.abs(v.marketValue - 46.75) < 1e-9);
  assert.ok(Math.abs(v.total - 101.75) < 1e-9);
  assert.ok(Math.abs(v.pnlPct - 1.75) < 1e-9);
});

test('Bewertung markiert fehlende Kurse statt sie zu erfinden', () => {
  const t = buildBuy({ asset: NVDA, quote: q(100, 1), amountChf: 50, fee: 0, transactions: [], startCapital: 100 }).tx;
  const v = valuate(replay([t], 100), () => null, 100);
  assert.equal(v.complete, false);
  assert.equal(v.rows[0].value, null);
});

test('8./9. Rekonstruktion nutzt historische Kurse, Transaktionspunkte liegen exakt im Verlauf', () => {
  const t0 = 1_699_999_200; // volle Stunde
  const buy = buildBuy({ asset: NVDA, quote: q(100, 1), amountChf: 50, fee: 0, transactions: [], startCapital: 100, now: (t0 + 3600) * 1000 }).tx;
  const series = new Map([['NVDA', [[t0, 95], [t0 + 3600, 100], [t0 + 7200, 110], [t0 + 10800, 120]]]]);
  const { points, missing } = reconstruct({ transactions: [buy], startCapital: 100, from: t0, to: t0 + 10800, step: 3600, series });
  assert.deepEqual(missing, []);
  const at = (t) => points.find((p) => p.t === t);
  assert.equal(at(t0).total, 100); // vor dem Kauf: nur Guthaben
  assert.equal(at(t0 + 3600).total, 100); // Kauf ändert Gesamtwert nicht (ohne Gebühr)
  assert.equal(at(t0 + 7200).total, 105); // 0.5 × 110 + 50
  assert.equal(at(t0 + 10800).total, 110);
  assert.equal(at(t0 + 7200).invested, 50);
});

test('Rekonstruktion: fehlende Kursreihe führt zu Lücke statt erfundener Werte', () => {
  const t0 = 1_700_000_000;
  // Kauf vor dem Fenster, keine Kursreihe → nur Ausführungspreis bekannt (echter Wert)
  const buy = buildBuy({ asset: NVDA, quote: q(100, 1), amountChf: 50, fee: 0, transactions: [], startCapital: 100, now: (t0 - 100) * 1000 }).tx;
  const r = reconstruct({ transactions: [buy], startCapital: 100, from: t0, to: t0 + 3600, step: 3600, series: new Map() });
  // Ausführungskurs ist ein echter Datenpunkt → wird fortgeschrieben
  assert.equal(r.points[0].total, 100);
});

test('assetsHeldIn berücksichtigt Positionen vor dem Fenster', () => {
  const b = buildBuy({ asset: NVDA, quote: q(100, 1), amountChf: 50, fee: 0, transactions: [], startCapital: 100, now: 1000 * 1000 }).tx;
  assert.deepEqual(assetsHeldIn([b], 2000, 3000), ['NVDA']);
  const s = buildSell({ asset: NVDA, quote: q(100, 1), all: true, fee: 0, transactions: [b], startCapital: 100, now: 1500 * 1000 }).tx;
  assert.deepEqual(assetsHeldIn([b, s], 2000, 3000), []);
});

test('stepFor wählt sinnvolle Auflösung', () => {
  assert.equal(stepFor(86400), 300);
  assert.equal(stepFor(7 * 86400), 1800);
  assert.equal(stepFor(30 * 86400), 3600);
  assert.equal(stepFor(365 * 86400), 86400);
});

test('Snapshots werden ausgedünnt', () => {
  const now = 10_000_000;
  const snaps = [];
  for (let t = now - 5 * 86400; t <= now; t += 60) snaps.push([t, 100, 100, 0]);
  const c = compactSnapshots(snaps, now);
  assert.ok(c.length < snaps.length);
  assert.ok(c.length > 48 * 60 - 5);
  assert.equal(c[c.length - 1][0], now);
});

test('Import validiert Daten', () => {
  assert.throws(() => normalize({}));
  assert.throws(() => normalize({ transactions: [{ side: 'x' }] }));
  const s = normalize({ transactions: [], watchlist: ['TTWO', 'FAKE'] });
  assert.deepEqual(s.watchlist, ['TTWO']);
  assert.equal(s.startCapital, 100);
});

import { buildOrder, reservations } from '../web/js/engine.js';
import { nextOpen } from '../web/js/session.js';

test('Börse geschlossen: Kauforder reserviert Guthaben', () => {
  const o = buildOrder({ asset: NVDA, side: 'buy', amountChf: 30, estPriceChf: 150, fee: 1, transactions: [], orders: [], startCapital: 100 });
  assert.ok(o.ok);
  const res = reservations([o.order]);
  assert.equal(res.cash, 31);
  // zweite Order darüber hinaus wird abgelehnt
  const o2 = buildOrder({ asset: NVDA, side: 'buy', amountChf: 70, estPriceChf: 150, fee: 0, transactions: [], orders: [o.order], startCapital: 100 });
  assert.equal(o2.ok, false);
  // Sofortkauf (Krypto) berücksichtigt Reservierung
  const b = buildBuy({ asset: BTC, quote: q(50000, 1), amountChf: 70, fee: 0, transactions: [], startCapital: 100, reserved: res });
  assert.equal(b.ok, false);
  const b2 = buildBuy({ asset: BTC, quote: q(50000, 1), amountChf: 69, fee: 0, transactions: [], startCapital: 100, reserved: res });
  assert.ok(b2.ok);
});

test('Verkaufsorder reserviert Stückzahl, Ausführung realisiert korrekt', () => {
  const buy = buildBuy({ asset: NVDA, quote: q(100, 1), amountChf: 50, fee: 0, transactions: [], startCapital: 100, now: 1 }).tx;
  const o = buildOrder({ asset: NVDA, side: 'sell', all: true, estPriceChf: 100, fee: 0, transactions: [buy], orders: [], startCapital: 100 });
  assert.ok(o.ok);
  assert.equal(o.order.qty, 0.5);
  // weitere Verkäufe nicht möglich, solange reserviert
  const s2 = buildSell({ asset: NVDA, quote: q(100, 1), qty: 0.1, fee: 0, transactions: [buy], startCapital: 100, reserved: reservations([o.order]) });
  assert.equal(s2.ok, false);
  // Ausführung bei Öffnung (eigene Order nicht reserviert)
  const fill = buildSell({ asset: NVDA, quote: q(110, 1), qty: o.order.qty, fee: 0, transactions: [buy], startCapital: 100, reserved: reservations([]) });
  assert.ok(fill.ok);
  assert.equal(fill.tx.realized, 5);
});

test('Nächste Börsenöffnung (US) am Wochenende = Montag 15:30 Zürich', () => {
  const sun = Date.parse('2026-11-22T16:12:00Z');
  assert.equal(new Date(nextOpen('TTWO', sun)).toISOString(), '2026-11-23T14:30:00.000Z');
  assert.equal(new Date(nextOpen('NESN.SW', sun)).toISOString(), '2026-11-23T08:00:00.000Z');
});

import { parseTop30 } from '../web/js/top30.js';
test('Top-30-CSV wird korrekt gelesen (inkl. Aliase und Anführungszeichen)', () => {
  const rows = ['Rank,Name,Symbol,marketcap,price (USD),country'];
  const names = [['Apple', 'AAPL'], ['Microsoft', 'MSFT'], ['Alphabet (Google)', 'GOOG'], ['NVIDIA', 'NVDA'], ['Amazon', 'AMZN'], ['SpaceX', 'SPCX'], ['Saudi Aramco', '2222.SR'], ['"TSMC, Ltd"', 'TSM']];
  for (let i = 0; i < 35; i++) { const [n, s] = names[i] || [`Firma ${i}`, `F${i}`]; rows.push(`${i + 1},${n},${s},1000,10,USA`); }
  const items = parseTop30(rows.join('\r\n'));
  assert.equal(items.length, 30);
  assert.equal(items[2].id, 'GOOGL');
  assert.equal(items[6].id, '2222.SR');
  assert.equal(items[7].name, 'TSMC, Ltd');
  assert.throws(() => parseTop30('foo,bar\n1,2'));
});

import { triggerReached, distancePct } from '../web/js/engine.js';
import { maxDrawdown, winRate, assetClasses, transactionsCsv } from '../web/js/metrics.js';
import { normalize as normalizeState } from '../web/js/store.js';

test('Update 2: Auslösebedingungen Limit/Stop-Loss/Take-Profit', () => {
  assert.equal(triggerReached({ side: 'buy', orderType: 'limit', targetPrice: 100 }, 99.9), true);
  assert.equal(triggerReached({ side: 'buy', orderType: 'limit', targetPrice: 100 }, 100.1), false);
  assert.equal(triggerReached({ side: 'sell', orderType: 'limit', targetPrice: 100 }, 100), true);
  assert.equal(triggerReached({ side: 'sell', orderType: 'stop', targetPrice: 90 }, 89), true);
  assert.equal(triggerReached({ side: 'sell', orderType: 'stop', targetPrice: 90 }, 91), false);
  assert.equal(triggerReached({ side: 'sell', orderType: 'takeprofit', targetPrice: 120 }, 121), true);
  assert.ok(Math.abs(distancePct(110, 100) - 10) < 1e-9);
});

test('Update 2: Stop-Loss + Take-Profit (OCO) reservieren die Menge nur einmal', () => {
  const buy = buildBuy({ asset: NVDA, quote: q(100, 1), amountChf: 50, fee: 0, transactions: [], startCapital: 100, now: 1 }).tx;
  const sl = buildOrder({ asset: NVDA, side: 'sell', qty: 0.5, estPriceChf: 100, fee: 0, transactions: [buy], orders: [], startCapital: 100, orderType: 'stop', targetPrice: 90, ocoId: 'g1' });
  assert.ok(sl.ok);
  const tp = buildOrder({ asset: NVDA, side: 'sell', qty: 0.5, estPriceChf: 100, fee: 0, transactions: [buy], orders: [sl.order], startCapital: 100, orderType: 'takeprofit', targetPrice: 120, ocoId: 'g1' });
  assert.ok(tp.ok, tp.error);
  assert.equal(reservations([sl.order, tp.order]).qty.get('NVDA'), 0.5);
  // ungültige Zielkurse
  assert.equal(buildOrder({ asset: NVDA, side: 'sell', qty: 0.1, estPriceChf: 100, fee: 0, transactions: [buy], orders: [], startCapital: 100, orderType: 'stop', targetPrice: 105 }).ok, false);
  assert.equal(buildOrder({ asset: NVDA, side: 'buy', amountChf: 10, estPriceChf: 100, fee: 0, transactions: [], orders: [], startCapital: 100, orderType: 'stop', targetPrice: 90 }).ok, false);
  // Limit-Kauf reserviert Guthaben
  const lim = buildOrder({ asset: NVDA, side: 'buy', amountChf: 40, estPriceChf: 100, fee: 1, transactions: [], orders: [], startCapital: 100, orderType: 'limit', targetPrice: 95 });
  assert.ok(lim.ok);
  assert.equal(reservations([lim.order]).cash, 41);
});

test('Update 4: Max Drawdown, Win-Rate, Anlageklassen', () => {
  const pts = [100, 110, 99, 105, 88, 120].map((total, t) => ({ t, total }));
  const dd = maxDrawdown(pts);
  assert.ok(Math.abs(dd.pct - (-20)) < 1e-9); // 110 → 88
  assert.equal(dd.peakT, 1);
  assert.equal(dd.troughT, 4);
  assert.equal(maxDrawdown([{ t: 0, total: 100 }, { t: 1, total: 101 }]).pct, 0);
  const wr = winRate([{ side: 'buy' }, { side: 'sell', realized: 2 }, { side: 'sell', realized: -1 }, { side: 'sell', realized: 0.5 }]);
  assert.equal(wr.total, 3);
  assert.ok(Math.abs(wr.pct - 66.6666) < 0.01);
  assert.equal(winRate([]).pct, null);
  const ac = assetClasses([{ kind: 'stock', value: 30 }, { kind: 'crypto', value: 20 }], 50);
  assert.equal(ac.stocksPct, 30);
  assert.equal(ac.cryptoPct, 20);
  assert.equal(ac.cashPct, 50);
});

test('Update 4: CSV-Export mit Notiz und Sonderzeichen', () => {
  const t = buildBuy({ asset: NVDA, quote: q(100, 0.8), amountChf: 20, fee: 0, transactions: [], startCapital: 100, now: Date.UTC(2026, 10, 25, 10) }).tx;
  const csv = transactionsCsv([{ ...t, note: 'KI-Boom; "Gewinne" erwartet' }]);
  assert.ok(csv.startsWith('﻿Datum;Uhrzeit;Asset'));
  assert.ok(csv.includes('"KI-Boom; ""Gewinne"" erwartet"'));
  assert.ok(csv.includes(';Kauf;Market;'));
  assert.ok(csv.includes(';20.00;0.00;'));
});

test('Migration: alte portfolio.json wird ergänzt, nichts geht verloren', () => {
  const oldTx = { id: 'a', ts: 1, side: 'buy', assetId: 'NVDA', kind: 'stock', symbol: 'NVDA', name: 'NVIDIA', qty: 0.1, price: 100, currency: 'USD', fx: 0.8, priceChf: 80, gross: 8, fee: 0, cashDelta: -8 };
  const oldOrder = { id: 'o', ts: 2, side: 'buy', assetId: 'NVDA', kind: 'stock', symbol: 'NVDA', name: 'NVIDIA', amountChf: 5, fee: 0, estPriceChf: 80 };
  const st = normalizeState({ createdAt: 5, startCapital: 100, transactions: [oldTx], orders: [oldOrder], watchlist: ['NVDA'], settings: { theme: 'dark' } });
  assert.equal(st.transactions[0].orderType, 'market');
  assert.equal(st.transactions[0].note, '');
  assert.equal(st.transactions[0].cashDelta, -8);
  assert.equal(st.orders[0].orderType, 'market');
  assert.equal(st.settings.uiScale, 1);
  assert.equal(st.settings.theme, 'dark');
  assert.equal(normalizeState({ transactions: [], startCapital: 250 }).startCapital, 250);
});
