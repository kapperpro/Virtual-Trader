// @ts-check
/** Gemeinsame abgeleitete Daten für alle Ansichten. */
import { store } from './store.js';
import { replay, valuate, reservations } from './engine.js';
import { priceChfOf } from './market.js';

let memoKey = '';
let memoBook = null;

export function book() {
  const s = store.get();
  const key = `${s.createdAt}:${s.transactions.length}:${s.transactions[s.transactions.length - 1]?.id ?? ''}`;
  if (key !== memoKey || !memoBook) {
    memoBook = replay(s.transactions, s.startCapital);
    memoKey = key;
  }
  return memoBook;
}

export function valuation() {
  return valuate(book(), priceChfOf, store.get().startCapital);
}

export const settings = () => store.get().settings;

/** Reservierungen durch offene Orders */
export const reserved = () => reservations(store.get().orders);
/** Frei verfügbares Guthaben (abzüglich offener Kauforders) */
export const availableCash = () => Math.round((book().cash - reserved().cash) * 100) / 100;
