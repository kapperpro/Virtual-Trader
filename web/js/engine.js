// @ts-check
/**
 * Reine Trading-Logik (keine DOM-/Netzwerk-Abhängigkeiten, daher testbar).
 * Einzige Quelle der Wahrheit sind die gespeicherten Transaktionen:
 * Guthaben, Positionen und realisierte Gewinne werden daraus berechnet.
 * Bewertungsmethode: Durchschnittskosten (inkl. Kaufgebühren) in CHF.
 */
import { round2, round8 } from './format.js';

const EPS = 1e-9;

/**
 * @typedef {{ id: string, ts: number, side: 'buy'|'sell', assetId: string, kind: 'stock'|'crypto',
 *   symbol: string, name: string, qty: number, price: number, currency: string, fx: number,
 *   priceChf: number, gross: number, fee: number, cashDelta: number,
 *   costBasis?: number, realized?: number, quoteTime?: number, source?: string }} Transaction
 * @typedef {{ assetId: string, kind: 'stock'|'crypto', symbol: string, name: string, currency: string,
 *   qty: number, cost: number, avgCost: number, firstTs: number }} Position
 * @typedef {{ price: number, currency: string, fx: number, priceChf: number, time: number, source?: string }} ExecQuote
 */

/**
 * Spielt alle Transaktionen ab.
 * @param {Transaction[]} transactions
 * @param {number} startCapital
 */
export function replay(transactions, startCapital) {
  let cash = startCapital;
  let realized = 0;
  let fees = 0;
  /** @type {Map<string, Position>} */
  const positions = new Map();
  const sorted = [...transactions].sort((a, b) => a.ts - b.ts);
  for (const tx of sorted) {
    cash = round2(cash + tx.cashDelta);
    fees = round2(fees + (tx.fee || 0));
    const p = positions.get(tx.assetId);
    if (tx.side === 'buy') {
      if (p) {
        p.qty = round8(p.qty + tx.qty);
        p.cost = p.cost + tx.gross + tx.fee;
        p.avgCost = p.cost / p.qty;
      } else {
        positions.set(tx.assetId, {
          assetId: tx.assetId, kind: tx.kind, symbol: tx.symbol, name: tx.name, currency: tx.currency,
          qty: tx.qty, cost: tx.gross + tx.fee, avgCost: (tx.gross + tx.fee) / tx.qty, firstTs: tx.ts,
        });
      }
    } else {
      realized = realized + (tx.realized ?? 0);
      if (p) {
        p.qty = round8(p.qty - tx.qty);
        p.cost = p.cost - (tx.costBasis ?? p.avgCost * tx.qty);
        if (p.qty <= EPS) positions.delete(tx.assetId);
        else p.avgCost = p.cost / p.qty;
      }
    }
  }
  const invested = [...positions.values()].reduce((s, p) => s + p.cost, 0);
  return { cash, positions, realized: round2(realized), fees, invested };
}

const uid = () => (globalThis.crypto?.randomUUID?.() ?? `tx-${Date.now()}-${Math.random().toString(36).slice(2)}`);

/**
 * Erstellt (validiert) eine Kauf-Transaktion.
 * @param {{ asset: {id:string, kind:'stock'|'crypto', symbol:string, name:string}, quote: ExecQuote,
 *   amountChf?: number, qty?: number, fee: number, transactions: Transaction[], startCapital: number, now?: number }} p
 * @returns {{ ok: true, tx: Transaction } | { ok: false, error: string }}
 */
export function buildBuy(p) {
  const { asset, quote, fee } = p;
  if (!quote || !(quote.priceChf > 0)) return { ok: false, error: 'Kein gültiger aktueller Kurs verfügbar.' };
  const cash = round2(replay(p.transactions, p.startCapital).cash - (p.reserved?.cash || 0));
  let qty, gross;
  if (p.amountChf != null) {
    gross = round2(p.amountChf);
    if (!(gross >= 0.01)) return { ok: false, error: 'Bitte einen Betrag von mindestens CHF 0.01 eingeben.' };
    qty = round8(gross / quote.priceChf);
  } else if (p.qty != null) {
    qty = round8(p.qty);
    if (!(qty > 0)) return { ok: false, error: 'Bitte eine Stückzahl grösser als 0 eingeben.' };
    gross = round2(qty * quote.priceChf);
    if (!(gross >= 0.01)) return { ok: false, error: 'Der Gegenwert ist kleiner als CHF 0.01.' };
  } else return { ok: false, error: 'Betrag oder Stückzahl fehlt.' };
  if (!(qty > 0)) return { ok: false, error: 'Der Betrag ist zu klein für eine Einheit dieses Assets.' };
  const total = round2(gross + fee);
  if (total > cash + EPS) {
    return { ok: false, error: `Nicht genügend Guthaben. Verfügbar: CHF ${cash.toFixed(2)}${p.reserved?.cash ? ' (Rest für offene Orders reserviert)' : ''}, benötigt: CHF ${total.toFixed(2)}.` };
  }
  return {
    ok: true,
    tx: {
      id: uid(), ts: p.now ?? Date.now(), side: 'buy', assetId: asset.id, kind: asset.kind, symbol: asset.symbol, name: asset.name,
      qty, price: quote.price, currency: quote.currency, fx: quote.fx, priceChf: quote.priceChf,
      gross, fee: round2(fee), cashDelta: -total, quoteTime: quote.time, source: quote.source,
    },
  };
}

/**
 * Erstellt (validiert) eine Verkaufs-Transaktion.
 * @param {{ asset: {id:string, kind:'stock'|'crypto', symbol:string, name:string}, quote: ExecQuote,
 *   amountChf?: number, qty?: number, all?: boolean, fee: number, transactions: Transaction[], startCapital: number, now?: number }} p
 * @returns {{ ok: true, tx: Transaction } | { ok: false, error: string }}
 */
export function buildSell(p) {
  const { asset, quote, fee } = p;
  if (!quote || !(quote.priceChf > 0)) return { ok: false, error: 'Kein gültiger aktueller Kurs verfügbar.' };
  const { positions } = replay(p.transactions, p.startCapital);
  const pos0 = positions.get(asset.id);
  if (!pos0 || pos0.qty <= EPS) return { ok: false, error: 'Du besitzt keine Position in diesem Asset.' };
  const reservedQty = p.reserved?.qty?.get(asset.id) || 0;
  const pos = { ...pos0, qty: round8(pos0.qty - reservedQty) };
  if (pos.qty <= EPS) return { ok: false, error: 'Deine ganze Position ist bereits für offene Verkaufsorders reserviert.' };
  let qty;
  if (p.all) qty = pos.qty;
  else if (p.amountChf != null) {
    if (!(p.amountChf >= 0.01)) return { ok: false, error: 'Bitte einen Betrag von mindestens CHF 0.01 eingeben.' };
    qty = round8(p.amountChf / quote.priceChf);
  } else if (p.qty != null) qty = round8(p.qty);
  else return { ok: false, error: 'Betrag oder Stückzahl fehlt.' };
  if (!(qty > 0)) return { ok: false, error: 'Bitte eine Menge grösser als 0 eingeben.' };
  if (qty > pos.qty + 1e-8) return { ok: false, error: `Du besitzt nur ${pos.qty} Einheiten.` };
  if (qty >= pos.qty - 1e-8) qty = pos.qty;
  const full = qty >= pos0.qty - 1e-8; // ganze Position (ohne Reservierungen) verkauft
  if (full) qty = pos0.qty;
  const gross = round2(qty * quote.priceChf);
  if (gross < fee) return { ok: false, error: 'Der Verkaufserlös deckt die Gebühr nicht.' };
  const costBasis = full ? pos0.cost : pos0.avgCost * qty;
  const proceeds = round2(gross - fee);
  return {
    ok: true,
    tx: {
      id: uid(), ts: p.now ?? Date.now(), side: 'sell', assetId: asset.id, kind: asset.kind, symbol: asset.symbol, name: asset.name,
      qty, price: quote.price, currency: quote.currency, fx: quote.fx, priceChf: quote.priceChf,
      gross, fee: round2(fee), cashDelta: proceeds, costBasis, realized: round2(proceeds - costBasis),
      quoteTime: quote.time, source: quote.source,
    },
  };
}

// ---------- Offene Orders: Market (Börse zu), Limit, Stop-Loss, Take-Profit ----------
/**
 * @typedef {'market'|'limit'|'stop'|'takeprofit'} OrderType
 * @typedef {{ id: string, ts: number, side: 'buy'|'sell', assetId: string, kind: 'stock'|'crypto', symbol: string, name: string,
 *   orderType: OrderType, targetPrice?: number, ocoId?: string, note?: string,
 *   amountChf?: number, qty?: number, fee: number, estPriceChf: number }} Order
 */

export const ORDER_LABEL = { market: 'Market', limit: 'Limit', stop: 'Stop-Loss', takeprofit: 'Take-Profit' };

/**
 * Für offene Orders reserviertes Guthaben bzw. Stückzahlen.
 * Orders derselben OCO-Gruppe (Stop-Loss + Take-Profit für dieselbe Menge) reservieren nur einmal.
 * @param {Order[]} orders
 */
export function reservations(orders) {
  let cash = 0;
  const groups = new Map();
  for (const o of orders || []) {
    if (o.side === 'buy') cash += (o.amountChf || 0) + (o.fee || 0);
    else {
      const key = o.ocoId || o.id;
      const g = groups.get(key);
      if (!g || (o.qty || 0) > g.qty) groups.set(key, { assetId: o.assetId, qty: o.qty || 0 });
    }
  }
  const qty = new Map();
  for (const g of groups.values()) qty.set(g.assetId, round8((qty.get(g.assetId) || 0) + g.qty));
  return { cash: round2(cash), qty };
}

/** Ist die Auslösebedingung einer Order beim aktuellen CHF-Kurs erfüllt? */
export function triggerReached(o, priceChf) {
  const t = o.targetPrice;
  switch (o.orderType || 'market') {
    case 'market': return true;
    case 'limit': return o.side === 'buy' ? priceChf <= t : priceChf >= t;
    case 'stop': return priceChf <= t;
    case 'takeprofit': return priceChf >= t;
    default: return false;
  }
}

/** Abstand des aktuellen Kurses zum Zielkurs in % (positiv = Kurs muss steigen). */
export const distancePct = (target, priceChf) => (priceChf > 0 ? ((target - priceChf) / priceChf) * 100 : null);

/**
 * Prüft eine Order. Kauforders sind Betragsorders (CHF), Verkaufsorders Stückzahlen.
 * @param {{ asset: {id:string, kind:'stock'|'crypto', symbol:string, name:string}, side: 'buy'|'sell', amountChf?: number, qty?: number,
 *   all?: boolean, estPriceChf: number, fee: number, transactions: Transaction[], orders: Order[], startCapital: number, now?: number,
 *   orderType?: OrderType, targetPrice?: number, ocoId?: string, note?: string }} p
 * @returns {{ ok: true, order: Order } | { ok: false, error: string }}
 */
export function buildOrder(p) {
  const orderType = p.orderType || 'market';
  if (p.side === 'buy' && (orderType === 'stop' || orderType === 'takeprofit')) {
    return { ok: false, error: 'Stop-Loss und Take-Profit sind Verkaufsorders für eine bestehende Position.' };
  }
  if (orderType !== 'market' && !(p.targetPrice > 0)) return { ok: false, error: 'Bitte einen gültigen Zielkurs in CHF eingeben.' };
  if (orderType === 'stop' && p.targetPrice >= p.estPriceChf) return { ok: false, error: 'Der Stop-Loss muss unter dem aktuellen Kurs liegen.' };
  if (orderType === 'takeprofit' && p.targetPrice <= p.estPriceChf) return { ok: false, error: 'Der Take-Profit muss über dem aktuellen Kurs liegen.' };
  // Geschwister derselben OCO-Gruppe nicht doppelt reservieren
  const res = reservations((p.orders || []).filter((o) => !p.ocoId || o.ocoId !== p.ocoId));
  const book = replay(p.transactions, p.startCapital);
  const base = {
    id: uid(), ts: p.now ?? Date.now(), side: p.side, assetId: p.asset.id, kind: p.asset.kind, symbol: p.asset.symbol, name: p.asset.name,
    fee: round2(p.fee), estPriceChf: p.estPriceChf, orderType,
    ...(orderType !== 'market' ? { targetPrice: p.targetPrice } : {}),
    ...(p.ocoId ? { ocoId: p.ocoId } : {}),
    note: (p.note || '').trim().slice(0, 280),
  };
  if (p.side === 'buy') {
    const amount = round2(p.amountChf ?? 0);
    if (!(amount >= 0.01)) return { ok: false, error: 'Bitte einen Betrag von mindestens CHF 0.01 eingeben.' };
    const avail = round2(book.cash - res.cash);
    if (amount + p.fee > avail + EPS) return { ok: false, error: `Nicht genügend Guthaben. Verfügbar: CHF ${avail.toFixed(2)}.` };
    return { ok: true, order: { ...base, amountChf: amount } };
  }
  const pos = book.positions.get(p.asset.id);
  const avail = round8((pos?.qty || 0) - (res.qty.get(p.asset.id) || 0));
  if (avail <= EPS) return { ok: false, error: 'Keine (freie) Position zum Verkaufen vorhanden.' };
  let qty = p.all ? avail : round8(p.qty ?? 0);
  if (!(qty > 0)) return { ok: false, error: 'Bitte eine Menge grösser als 0 eingeben.' };
  if (qty > avail + 1e-8) return { ok: false, error: `Verfügbar sind nur ${avail} Einheiten.` };
  if (qty >= avail - 1e-8) qty = avail;
  return { ok: true, order: { ...base, qty } };
}

/**
 * Bewertet das Portfolio mit aktuellen CHF-Preisen.
 * @param {ReturnType<typeof replay>} book
 * @param {(assetId: string) => number | null | undefined} priceChfOf
 * @param {number} startCapital
 */
export function valuate(book, priceChfOf, startCapital) {
  let marketValue = 0;
  let complete = true;
  const rows = [];
  for (const p of book.positions.values()) {
    const price = priceChfOf(p.assetId);
    if (price == null || !Number.isFinite(price)) {
      complete = false;
      rows.push({ ...p, priceChf: null, value: null, pnl: null, pnlPct: null });
      continue;
    }
    const value = p.qty * price;
    marketValue += value;
    rows.push({ ...p, priceChf: price, value, pnl: value - p.cost, pnlPct: p.cost > 0 ? ((value - p.cost) / p.cost) * 100 : 0 });
  }
  const total = book.cash + marketValue;
  const unrealized = rows.reduce((s, r) => s + (r.pnl ?? 0), 0);
  return {
    rows, complete, cash: book.cash, marketValue, total,
    unrealized, realized: book.realized, invested: book.invested,
    pnl: total - startCapital, pnlPct: ((total - startCapital) / startCapital) * 100,
  };
}
