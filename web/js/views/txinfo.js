// @ts-check
/** Informationsfenster zu einer Transaktion (z. B. beim Antippen einer Diagramm-Markierung). */
import { ASSET_BY_ID } from '../config.js';
import { store } from '../store.js';
import { getQuote } from '../market.js';
import { openModal, avatar, esc } from '../ui.js';
import { chf, money, dateTime, qty, signedChf, pct, tone, num } from '../format.js';

export function openTxInfo(txId) {
  const tx = store.get().transactions.find((t) => t.id === txId);
  if (!tx) return;
  const a = ASSET_BY_ID.get(tx.assetId) || { symbol: tx.symbol, kind: tx.kind, name: tx.name };
  const q = getQuote(tx.assetId);
  const nowValue = q?.priceChf != null ? tx.qty * q.priceChf : null;
  const invested = tx.gross + tx.fee;
  let pnl = null, pnlPct = null, pnlLabel = '';
  if (tx.side === 'buy') {
    if (nowValue != null) { pnl = nowValue - invested; pnlPct = (pnl / invested) * 100; }
    pnlLabel = 'Gewinn/Verlust seit Kauf';
  } else {
    pnl = tx.realized ?? 0; pnlPct = tx.costBasis ? (pnl / tx.costBasis) * 100 : 0;
    pnlLabel = 'Realisierter Gewinn/Verlust';
  }
  const m = openModal({
    title: `${tx.side === 'buy' ? 'Kauf' : 'Verkauf'} · ${tx.symbol}`,
    headHtml: avatar(a),
    html: `
      <div class="between mb16">
        <div><div class="label">${tx.side === 'buy' ? 'Investierter Betrag' : 'Verkaufserlös'}</div>
          <div class="num" style="font-size:26px;margin-top:4px">${chf(tx.side === 'buy' ? invested : tx.cashDelta)}</div></div>
        <span class="chip ${tx.side === 'buy' ? 'pos' : 'neg'}">${tx.side === 'buy' ? '▲ Kauf' : '▼ Verkauf'}</span>
      </div>
      <div class="kv-list">
        <div><span>Asset</span><span>${esc(tx.name)}</span></div>
        <div><span>Symbol</span><span>${esc(tx.symbol)} · ${tx.kind === 'crypto' ? 'Krypto' : 'Aktie'}</span></div>
        <div><span>Datum & Uhrzeit</span><span>${dateTime(tx.ts, true)}</span></div>
        <div><span>${tx.side === 'buy' ? 'Einkaufskurs' : 'Verkaufskurs'}</span><span>${chf(tx.priceChf, { precise: true })}${tx.currency !== 'CHF' ? `<br/><span class="faint small">${money(tx.price, tx.currency)} · FX ${num(tx.fx, { digits: 4 })}</span>` : ''}</span></div>
        <div><span>${tx.side === 'buy' ? 'Gekaufte Menge' : 'Verkaufte Menge'}</span><span>${qty(tx.qty)}</span></div>
        <div><span>Gebühr</span><span>${chf(tx.fee)}</span></div>
        ${tx.orderType && tx.orderType !== 'market' ? `<div><span>Ordertyp</span><span>${({ limit: 'Limit', stop: 'Stop-Loss', takeprofit: 'Take-Profit' })[tx.orderType]}${tx.targetPrice ? ` · Ziel ${chf(tx.targetPrice, { precise: true })}` : ''}</span></div>` : ''}
        ${tx.note ? `<div><span>Notiz</span><span style="white-space:normal;max-width:62%;font-family:var(--font)">${esc(tx.note)}</span></div>` : ''}
        <div><span>Aktueller Wert dieser Menge</span><span>${nowValue != null ? chf(nowValue) : '<span class="faint">kein aktueller Kurs</span>'}</span></div>
        <div class="total"><span>${pnlLabel}</span><span class="${tone(pnl ?? 0)}">${pnl != null ? `${signedChf(pnl)} · ${pct(pnlPct)}` : '–'}</span></div>
      </div>
      <a class="btn block mt24" href="#/asset/${encodeURIComponent(tx.assetId)}" id="open-asset">${esc(tx.name)} öffnen</a>`,
  });
  m.body.querySelector('#open-asset')?.addEventListener('click', () => m.close());
}
