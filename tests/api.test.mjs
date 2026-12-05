import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toQuote, toPoints } from '../web/js/yahoo-parse.js';

// Struktur entspricht der echten Yahoo-v8-Chart-Antwort (gekürzt).
const fixture = {
  meta: {
    currency: 'USD', symbol: 'TTWO', exchangeName: 'NMS', fullExchangeName: 'NasdaqGS', instrumentType: 'EQUITY',
    regularMarketTime: 1763500000, regularMarketPrice: 240.12, regularMarketDayHigh: 242.5, regularMarketDayLow: 236.8,
    regularMarketVolume: 1523000, longName: 'Take-Two Interactive Software, Inc.', chartPreviousClose: 238.0, previousClose: 238.0,
    currentTradingPeriod: { regular: { start: 1763476200, end: 1763499600 } },
  },
  timestamp: [1763476200, 1763476500, 1763476800],
  indicators: { quote: [{ close: [238.5, null, 240.12], high: [239, null, 242.5], low: [237, null, 236.8], volume: [1000, null, 2000] }] },
};

test('toPoints entfernt Nullwerte', () => {
  assert.deepEqual(toPoints(fixture), [[1763476200, 238.5, 1000], [1763476800, 240.12, 2000]]);
});

test('toQuote berechnet Veränderung und Marktstatus', () => {
  const q = toQuote(fixture, 1763480000);
  assert.equal(q.price, 240.12);
  assert.equal(q.currency, 'USD');
  assert.ok(Math.abs(q.change - 2.12) < 1e-9);
  assert.ok(Math.abs(q.changePct - (2.12 / 238) * 100) < 1e-9);
  assert.equal(q.dayHigh, 242.5);
  assert.equal(q.marketState, 'OPEN');
  assert.equal(toQuote(fixture, 1763510000).marketState, 'CLOSED');
  assert.equal(q.name, 'Take-Two Interactive Software, Inc.');
});
