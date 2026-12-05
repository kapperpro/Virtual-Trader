// @ts-check
/**
 * Kauf-/Verkaufsdialog: Market, Limit, Stop-Loss, Take-Profit, optionale Absicherung beim Kauf
 * und Notiz/Begründung. Market-Orders werden mit frisch abgerufenem Kurs ausgeführt; bei
 * geschlossener Börse sowie bei bedingten Orders wird eine offene Order vorgemerkt.
 */
import { ASSET_BY_ID } from './config.js';
import { store } from './store.js';
import { buildBuy, buildSell, buildOrder, ORDER_LABEL, distancePct } from './engine.js';
import { getQuote, getExecQuote } from './market.js';
import { book, reserved, availableCash } from './context.js';
import { nextOpen, fmtOpen } from './session.js';
import { openModal, avatar, esc, icons, toast } from './ui.js';
import { chf, num, qty as fq, signedChf, pct, money, time, dateTime, tone, round2 } from './format.js';

const parseNum = (s) => {
  const n = parseFloat(String(s).replace(/[’'\s]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
};
const uid = () => (globalThis.crypto?.randomUUID?.() ?? `oco-${Date.now()}-${Math.random().toString(36).slice(2)}`);
const roundPrice = (p) => (p >= 100 ? round2(p) : p >= 1 ? Math.round(p * 1e4) / 1e4 : Number(p.toPrecision(6)));

/** Beschreibt, wann eine bedingte Order auslöst. */
export function triggerText(side, type, target) {
  const t = chf(target, { precise: true });
  if (type === 'limit') return side === 'buy' ? `Kauf, sobald der Kurs auf ${t} oder tiefer fällt` : `Verkauf, sobald der Kurs ${t} oder mehr erreicht`;
  if (type === 'stop') return `Verkauf, sobald der Kurs auf ${t} oder tiefer fällt (Verlust begrenzen)`;
  if (type === 'takeprofit') return `Verkauf, sobald der Kurs ${t} oder mehr erreicht (Gewinn sichern)`;
  return '';
}

/**
 * @param {string} assetId
 * @param {'buy'|'sell'} [initialSide]
 * @param {{ orderType?: 'market'|'limit'|'stop'|'takeprofit' }} [opts]
 */
export function openTrade(assetId, initialSide = 'buy', opts = {}) {
  const asset = ASSET_BY_ID.get(assetId);
  if (!asset) return;
  const st = {
    side: initialSide, mode: 'chf', input: '', all: false, busy: false,
    orderType: opts.orderType || 'market', target: '', protect: false, sl: '', tp: '', note: '',
  };
  const m = openModal({ title: asset.name, headHtml: avatar(asset) });
  const fee = () => store.get().settings.feeFixed || 0;
  const showOrig = () => store.get().settings.showOriginalCurrency;
  const isClosed = () => asset.kind === 'stock' && getQuote(assetId)?.marketState === 'CLOSED';

  function previewQuote() {
    const q = getQuote(assetId);
    if (!q || q.priceChf == null) return null;
    return { price: q.price, currency: q.currency, fx: q.fx ?? 1, priceChf: q.priceChf, time: q.time, source: q.source, quote: q };
  }

  /** Sofort-Ausführung (Market) als Vorschau bzw. mit Ausführungskurs. */
  function draftTx(quote) {
    const s = store.get();
    const n = parseNum(st.input);
    const base = { asset, quote, fee: fee(), transactions: s.transactions, startCapital: s.startCapital, reserved: reserved() };
    if (st.side === 'sell' && st.all) return buildSell({ ...base, all: true });
    if (!st.input || !Number.isFinite(n)) return null;
    const amt = st.mode === 'chf' ? { amountChf: n } : { qty: n };
    return st.side === 'buy' ? buildBuy({ ...base, ...amt }) : buildSell({ ...base, ...amt });
  }

  /** Offene Order (bedingt oder Market bei geschlossener Börse). */
  function draftOrder(priceChf, extra = {}) {
    const s = store.get();
    const n = parseNum(st.input);
    const type = /** @type {any} */ (st.orderType);
    const target = type === 'market' ? undefined : parseNum(st.target);
    const refPrice = type === 'limit' && st.side === 'buy' && target > 0 ? target : priceChf;
    const params = st.side === 'buy'
      ? { amountChf: st.mode === 'chf' ? n : round2(n * refPrice) }
      : st.all ? { all: true } : { qty: st.mode === 'qty' ? n : n / refPrice };
    if (!st.all && (!st.input || !Number.isFinite(n))) return null;
    return buildOrder({
      asset, side: /** @type {'buy'|'sell'} */ (st.side), ...params, estPriceChf: priceChf, fee: fee(),
      transactions: s.transactions, orders: s.orders, startCapital: s.startCapital,
      orderType: type, targetPrice: target, note: st.note, ...extra,
    });
  }

  const needsOrder = () => st.orderType !== 'market' || isClosed();

  function typeButtons() {
    const types = st.side === 'buy' ? ['market', 'limit'] : ['market', 'limit', 'stop', 'takeprofit'];
    return types.map((t) => `<button data-type="${t}" class="${st.orderType === t ? 'active' : ''}">${ORDER_LABEL[t]}</button>`).join('');
  }

  function targetChips() {
    const set = st.orderType === 'stop' ? [-2, -5, -10] : st.orderType === 'limit' && st.side === 'buy' ? [-1, -2, -5] : [2, 5, 10];
    return set.map((p) => `<button data-tgt="${p}">${p > 0 ? '+' : ''}${p}%</button>`).join('');
  }

  function renderForm() {
    const b = book();
    const pos = b.positions.get(assetId);
    const q = previewQuote();
    const quote = getQuote(assetId);
    if (st.side === 'sell' && !pos) st.side = 'buy';
    if (st.side === 'buy' && (st.orderType === 'stop' || st.orderType === 'takeprofit')) st.orderType = 'market';
    if (st.orderType !== 'market' && !st.target && q) st.target = String(roundPrice(q.priceChf));
    const canProtect = st.side === 'buy' && st.orderType === 'market' && !isClosed();
    m.body.innerHTML = `
      <div class="seg wide" role="tablist">
        <button data-side="buy" class="${st.side === 'buy' ? 'active' : ''}">Kaufen</button>
        <button data-side="sell" class="${st.side === 'sell' ? 'active' : ''}" ${pos ? '' : 'disabled title="Keine Position vorhanden"'}>Verkaufen</button>
      </div>
      <div class="price-box">
        <div>
          <div class="label">Aktueller Kurs</div>
          <div class="num" style="font-size:18px;margin-top:4px">${q ? chf(q.priceChf, { precise: true }) : '–'}</div>
          ${q && showOrig() && q.currency !== 'CHF' ? `<div class="small faint mono">${money(q.price, q.currency)} · 1 ${q.currency} = ${num(q.fx, { digits: 4 })} CHF</div>` : ''}
        </div>
        <div style="text-align:right">
          ${quote ? `<span class="badge ${quote.marketState === 'OPEN' ? 'open' : 'closed'}">${quote.marketState === 'OPEN' ? 'Markt offen' : 'Markt geschlossen'}</span>
          <div class="small faint mono mt8">${quote.stale ? 'veraltet · ' : ''}${quote.marketState === 'OPEN' ? time(quote.time) : `Kurs vom ${dateTime(quote.time)}`}</div>
          ${asset.kind === 'stock' && quote.marketState !== 'OPEN' ? `<div class="small faint mono">Öffnet ${fmtOpen(nextOpen(assetId))}</div>` : ''}` : '<span class="small neg">Kein Kurs geladen</span>'}
        </div>
      </div>

      <div class="label mt16" style="margin-bottom:6px">Ordertyp</div>
      <div class="seg wide types">${typeButtons()}</div>
      ${st.orderType !== 'market' ? `
        <div class="amount-input" style="margin-top:10px">
          <span class="u">Zielkurs CHF</span>
          <input id="tgt" inputmode="decimal" autocomplete="off" value="${esc(st.target)}" aria-label="Zielkurs in CHF" />
        </div>
        <div class="quick">${targetChips()}</div>
        <p class="small muted" id="tgt-hint" style="margin:-4px 0 6px"></p>` : ''}

      <div class="between mt16">
        <span class="label">${st.side === 'buy' ? 'Investitionsbetrag' : 'Verkaufsmenge'}</span>
        <div class="seg" aria-label="Eingabeart">
          <button data-mode="chf" class="${st.mode === 'chf' && !st.all ? 'active' : ''}">CHF</button>
          <button data-mode="qty" class="${st.mode === 'qty' || st.all ? 'active' : ''}">Stück</button>
        </div>
      </div>
      <div class="amount-input">
        <span class="u">${st.mode === 'chf' ? 'CHF' : esc(asset.symbol)}</span>
        <input id="amt" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${esc(st.all && pos ? String(pos.qty) : st.input)}" aria-label="Betrag" />
      </div>
      <div class="quick">
        ${st.side === 'buy'
          ? '<button data-q="10">10</button><button data-q="25">25</button><button data-q="half">50%</button><button data-q="max">Max</button>'
          : '<button data-q="0.25">25%</button><button data-q="0.5">50%</button><button data-q="0.75">75%</button><button data-q="all">Alles</button>'}
      </div>

      ${canProtect ? `
        <details class="protect" ${st.protect ? 'open' : ''}>
          <summary>Absicherung nach dem Kauf <span class="faint">(optional)</span></summary>
          <div class="grid halves" style="gap:8px;margin-top:10px">
            <label class="small muted">Stop-Loss bei CHF<input class="input mt8" id="sl" inputmode="decimal" value="${esc(st.sl)}" placeholder="${q ? roundPrice(q.priceChf * 0.95) : ''}" /></label>
            <label class="small muted">Take-Profit bei CHF<input class="input mt8" id="tp" inputmode="decimal" value="${esc(st.tp)}" placeholder="${q ? roundPrice(q.priceChf * 1.1) : ''}" /></label>
          </div>
          <p class="small faint" style="margin:8px 0 0">Wird einer der beiden Kurse erreicht, verkauft die App die gekaufte Menge automatisch – die andere Order wird dann storniert.</p>
        </details>` : ''}

      <label class="label" for="note" style="display:block;margin-top:14px">Notiz / Begründung <span style="text-transform:none;letter-spacing:0">(optional)</span></label>
      <textarea id="note" class="input mt8" rows="2" maxlength="280" placeholder="Warum dieser Trade?">${esc(st.note)}</textarea>

      <div class="kv-list mt16" id="sum"></div>
      <div class="err-text" id="err"></div>
      ${st.orderType === 'market' && isClosed() ? `<p class="small muted" style="margin:0 0 10px">Börse geschlossen: Deine Order wird vorgemerkt und bei Öffnung (${fmtOpen(nextOpen(assetId))}) zum dann aktuellen Kurs ausgeführt.</p>` : ''}
      <button class="btn block ${st.side === 'buy' ? 'buy' : 'sell'}" id="review" disabled>Überprüfen</button>
      <p class="small faint" style="margin:12px 0 0;text-align:center">Simulation mit virtuellem Geld · keine echte Order</p>`;

    m.body.querySelectorAll('[data-side]').forEach((el) => el.addEventListener('click', () => {
      st.side = /** @type {any} */ (el).dataset.side; st.all = false; st.input = ''; st.target = '';
      if (st.side === 'buy' && st.orderType !== 'limit') st.orderType = 'market';
      renderForm();
    }));
    m.body.querySelectorAll('[data-type]').forEach((el) => el.addEventListener('click', () => {
      st.orderType = /** @type {any} */ (el).dataset.type; st.target = ''; renderForm();
    }));
    m.body.querySelectorAll('[data-mode]').forEach((el) => el.addEventListener('click', () => {
      st.mode = /** @type {any} */ (el).dataset.mode; st.all = false; st.input = ''; renderForm();
    }));
    const input = /** @type {HTMLInputElement} */ (m.body.querySelector('#amt'));
    input.addEventListener('input', () => { st.input = input.value; st.all = false; updateSummary(); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') review(); });
    const tgt = /** @type {HTMLInputElement|null} */ (m.body.querySelector('#tgt'));
    tgt?.addEventListener('input', () => { st.target = tgt.value; updateSummary(); });
    m.body.querySelectorAll('[data-tgt]').forEach((el) => el.addEventListener('click', () => {
      if (!q) return;
      st.target = String(roundPrice(q.priceChf * (1 + Number(/** @type {any} */ (el).dataset.tgt) / 100)));
      if (tgt) tgt.value = st.target;
      updateSummary();
    }));
    const details = m.body.querySelector('details.protect');
    details?.addEventListener('toggle', () => { st.protect = /** @type {HTMLDetailsElement} */ (details).open; updateSummary(); });
    ['sl', 'tp'].forEach((k) => {
      const f = /** @type {HTMLInputElement|null} */ (m.body.querySelector(`#${k}`));
      f?.addEventListener('input', () => { st[k] = f.value; st.protect = true; updateSummary(); });
    });
    const note = /** @type {HTMLTextAreaElement} */ (m.body.querySelector('#note'));
    note.addEventListener('input', () => { st.note = note.value; });
    m.body.querySelectorAll('[data-q]').forEach((el) => el.addEventListener('click', () => {
      const v = /** @type {any} */ (el).dataset.q;
      const cash = availableCash();
      if (st.side === 'buy') {
        st.mode = 'chf';
        const max = Math.max(0, Math.floor((cash - fee()) * 100) / 100);
        st.input = v === 'max' ? String(max) : v === 'half' ? String(Math.floor((max / 2) * 100) / 100) : String(Math.min(Number(v), max));
      } else if (pos) {
        const free = Math.max(0, pos.qty - (reserved().qty.get(assetId) || 0));
        if (v === 'all') { st.all = true; st.mode = 'qty'; st.input = String(free); }
        else { st.all = false; st.mode = 'qty'; st.input = String(Math.floor(free * Number(v) * 1e8) / 1e8); }
      }
      renderForm();
    }));
    m.body.querySelector('#review')?.addEventListener('click', review);
    updateSummary();
    if (!st.input) setTimeout(() => input.focus(), 30);
  }

  function txRows(tx, pos) {
    if (tx.side === 'buy') {
      return `
        <div><span>Menge</span><span>${fq(tx.qty)} ${esc(asset.symbol)}</span></div>
        <div><span>Kurs in CHF</span><span>${chf(tx.priceChf, { precise: true })}</span></div>
        ${tx.currency !== 'CHF' ? `<div><span>Wechselkurs</span><span>1 ${tx.currency} = ${num(tx.fx, { digits: 4 })} CHF</span></div>` : ''}
        <div><span>Gegenwert</span><span>${chf(tx.gross)}</span></div>
        <div><span>Gebühr (simuliert)</span><span>${chf(tx.fee)}</span></div>
        <div class="total"><span>Total</span><span>${chf(-tx.cashDelta)}</span></div>
        <div><span>Guthaben danach</span><span>${chf(round2(availableCash() + tx.cashDelta))}</span></div>`;
    }
    return `
      <div><span>Menge</span><span>${fq(tx.qty)} ${esc(asset.symbol)}</span></div>
      <div><span>Verkaufskurs in CHF</span><span>${chf(tx.priceChf, { precise: true })}</span></div>
      <div><span>Ø Einkaufspreis</span><span>${chf(pos?.avgCost, { precise: true })}</span></div>
      <div><span>Gegenwert</span><span>${chf(tx.gross)}</span></div>
      <div><span>Gebühr (simuliert)</span><span>${chf(tx.fee)}</span></div>
      <div class="total"><span>Gutschrift</span><span>${chf(tx.cashDelta)}</span></div>
      <div><span>Erwarteter Gewinn/Verlust</span><span class="${tone(tx.realized ?? 0)}">${signedChf(tx.realized)} · ${pct(((tx.realized ?? 0) / (tx.costBasis || 1)) * 100)}</span></div>`;
  }

  function orderRows(o, priceChf) {
    const dist = o.targetPrice ? distancePct(o.targetPrice, priceChf) : null;
    const ref = o.targetPrice || priceChf;
    return `
      <div><span>Ordertyp</span><span>${ORDER_LABEL[o.orderType]}${o.side === 'buy' ? ' · Kauf' : ' · Verkauf'}</span></div>
      ${o.targetPrice ? `<div><span>Zielkurs</span><span>${chf(o.targetPrice, { precise: true })}</span></div>
      <div><span>Abstand zum Kurs</span><span class="${tone(dist ?? 0)}">${pct(dist)}</span></div>` : ''}
      ${o.side === 'buy'
        ? `<div><span>Betrag</span><span>${chf(o.amountChf)}</span></div><div><span>Geschätzte Menge</span><span>≈ ${fq((o.amountChf || 0) / ref)} ${esc(asset.symbol)}</span></div>`
        : `<div><span>Menge</span><span>${fq(o.qty)} ${esc(asset.symbol)}</span></div><div><span>Geschätzter Erlös</span><span>≈ ${chf((o.qty || 0) * ref)}</span></div>`}
      <div><span>Gebühr (simuliert)</span><span>${chf(o.fee)}</span></div>
      ${o.side === 'buy' ? `<div class="total"><span>Reserviert bis zur Ausführung</span><span>${chf((o.amountChf || 0) + o.fee)}</span></div>` : ''}`;
  }

  /** Validiert die optionale Absicherung (Stop-Loss/Take-Profit) für eine Kauf-Transaktion. */
  function protectionOrders(tx, priceChf) {
    if (!(st.side === 'buy' && st.orderType === 'market' && st.protect)) return { ok: true, orders: [] };
    const sl = parseNum(st.sl), tp = parseNum(st.tp);
    if (!(sl > 0) && !(tp > 0)) return { ok: true, orders: [] };
    const s = store.get();
    const txs = [...s.transactions, tx];
    const ocoId = sl > 0 && tp > 0 ? uid() : undefined;
    const out = [];
    for (const [type, price] of [['stop', sl], ['takeprofit', tp]]) {
      if (!(price > 0)) continue;
      const r = buildOrder({
        asset, side: 'sell', qty: tx.qty, estPriceChf: priceChf, fee: fee(), transactions: txs, orders: [...s.orders, ...out],
        startCapital: s.startCapital, orderType: /** @type {any} */ (type), targetPrice: price, ocoId, note: st.note,
      });
      if (!r.ok) return { ok: false, error: `${ORDER_LABEL[type]}: ${r.error}` };
      out.push(r.order);
    }
    return { ok: true, orders: out };
  }

  function updateSummary() {
    const q = previewQuote();
    const sum = m.body.querySelector('#sum');
    const err = m.body.querySelector('#err');
    const btn = /** @type {HTMLButtonElement} */ (m.body.querySelector('#review'));
    const hint = m.body.querySelector('#tgt-hint');
    if (!sum || !err || !btn) return;
    const pos = book().positions.get(assetId);
    if (!q) {
      sum.innerHTML = '';
      err.textContent = 'Für dieses Asset ist noch kein Kurs geladen. Bitte kurz warten.';
      btn.disabled = false;
      return;
    }
    if (hint) {
      const t = parseNum(st.target);
      hint.textContent = t > 0 ? `${triggerText(st.side, st.orderType, t)} · Abstand ${pct(distancePct(t, q.priceChf))}` : '';
    }
    let html = '';
    let error = '';
    let ok = false;
    if (needsOrder()) {
      const r = draftOrder(q.priceChf);
      if (r?.ok) { html = orderRows(r.order, q.priceChf); ok = true; } else if (r) error = r.error;
    } else {
      const r = draftTx(q);
      if (r?.ok) {
        html = txRows(r.tx, pos);
        const p = protectionOrders(r.tx, q.priceChf);
        if (!p.ok) error = p.error;
        else {
          ok = true;
          for (const o of p.orders) html += `<div><span>${ORDER_LABEL[o.orderType]} danach</span><span>${chf(o.targetPrice, { precise: true })} · ${pct(distancePct(o.targetPrice, q.priceChf))}</span></div>`;
        }
      } else if (r) error = r.error;
    }
    sum.innerHTML = html || `
      <div><span>Verfügbares Guthaben</span><span>${chf(availableCash())}${reserved().cash ? ` <span class="faint">(${chf(reserved().cash)} reserviert)</span>` : ''}</span></div>
      ${pos ? `<div><span>Deine Position</span><span>${fq(pos.qty)} ${esc(asset.symbol)}</span></div>` : ''}`;
    err.textContent = error;
    btn.disabled = !ok;
    btn.textContent = needsOrder() ? 'Order prüfen' : 'Überprüfen';
  }

  async function review() {
    if (st.busy) return;
    st.busy = true;
    const btn = /** @type {HTMLButtonElement} */ (m.body.querySelector('#review'));
    if (btn) { btn.disabled = true; btn.textContent = 'Aktueller Kurs wird abgerufen …'; }
    let exec;
    try {
      exec = await getExecQuote(assetId);
    } catch (e) {
      st.busy = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Erneut versuchen'; }
      const err = m.body.querySelector('#err');
      if (err) err.textContent = e.message;
      return;
    }
    st.busy = false;
    if (st.orderType !== 'market' || (asset.kind === 'stock' && exec.quote.marketState !== 'OPEN')) { renderOrderConfirm(exec); return; }
    const r = draftTx(exec);
    const p = r?.ok ? protectionOrders(r.tx, exec.priceChf) : null;
    if (!r || !r.ok || !p?.ok) {
      renderForm();
      const err = m.body.querySelector('#err');
      if (err) err.textContent = r && !r.ok ? r.error : p && !p.ok ? p.error : '';
      return;
    }
    renderConfirm(r.tx, exec, p.orders);
  }

  /** Offene Order bestätigen (Limit/Stop-Loss/Take-Profit oder Market bei geschlossener Börse). */
  function renderOrderConfirm(exec) {
    const r = draftOrder(exec.priceChf);
    if (!r || !r.ok) {
      renderForm();
      const err = m.body.querySelector('#err');
      if (err && r && !r.ok) err.textContent = r.error;
      return;
    }
    const o = r.order;
    const conditional = o.orderType !== 'market';
    const open = nextOpen(assetId);
    const closed = asset.kind === 'stock' && exec.quote.marketState !== 'OPEN';
    m.setTitle(`${ORDER_LABEL[o.orderType]}-Order ${o.side === 'buy' ? '(Kauf)' : '(Verkauf)'} aufgeben`);
    m.body.innerHTML = `
      ${conditional
        ? `<div class="notice">${icons.info}<div class="grow"><b>${triggerText(o.side, o.orderType, o.targetPrice)}.</b> Die App prüft das bei jeder Kursaktualisierung${asset.kind === 'stock' ? ' während der Börsenzeiten' : ' (Krypto: jede Sekunde)'} und führt dann zum aktuellen Kurs aus.</div></div>`
        : `<div class="notice warn">${icons.alert}<div class="grow"><b>Börse geschlossen.</b> Die Order wird bei Öffnung (<b>${fmtOpen(open)}</b>) zum ersten verfügbaren Kurs ausgeführt.</div></div>`}
      ${conditional && closed ? `<p class="small muted">Börse aktuell geschlossen – frühestens ab ${fmtOpen(open)}.</p>` : ''}
      <div class="kv-list">
        <div><span>Asset</span><span>${esc(asset.name)} · ${esc(asset.symbol)}</span></div>
        <div><span>Aktueller Kurs</span><span>${chf(exec.priceChf, { precise: true })}<br/><span class="faint small">${dateTime(exec.time)}</span></span></div>
        ${orderRows(o, exec.priceChf)}
        ${o.note ? `<div><span>Notiz</span><span style="white-space:normal;max-width:60%">${esc(o.note)}</span></div>` : ''}
      </div>
      <p class="small faint mt16">Offene Orders kannst du jederzeit stornieren (Dashboard oder Transaktionen).</p>
      <div class="flex mt16">
        <button class="btn ghost" id="back" style="flex:1">Zurück</button>
        <button class="btn ${o.side === 'buy' ? 'buy' : 'sell'}" id="go" style="flex:2">Order aufgeben</button>
      </div>`;
    m.body.querySelector('#back')?.addEventListener('click', () => { m.setTitle(asset.name); renderForm(); });
    m.body.querySelector('#go')?.addEventListener('click', () => {
      const again = draftOrder(exec.priceChf);
      if (!again?.ok) { toast(again ? again.error : 'Ungültige Order', 'err'); renderForm(); return; }
      store.addOrder(again.order);
      m.setTitle('Order aufgegeben');
      m.body.innerHTML = `<div class="success-mark">${icons.check}</div>
        <p style="text-align:center;margin:0 0 18px"><b>${ORDER_LABEL[o.orderType]}</b> · ${o.side === 'buy' ? `Kauf über <b class="mono">${chf(o.amountChf)}</b>` : `Verkauf von <b class="mono">${fq(again.order.qty)} ${esc(asset.symbol)}</b>`}<br/>
        <span class="muted">${conditional ? triggerText(o.side, o.orderType, o.targetPrice) : `wird ausgeführt ab ${fmtOpen(open)}`}</span></p>
        <button class="btn primary block" id="done">Fertig</button>`;
      m.body.querySelector('#done')?.addEventListener('click', () => m.close());
      toast(`Order für ${asset.symbol} aufgegeben`);
    });
  }

  function renderConfirm(tx, exec, protection) {
    const pos = book().positions.get(assetId);
    m.setTitle(tx.side === 'buy' ? 'Kauf bestätigen' : 'Verkauf bestätigen');
    m.body.innerHTML = `
      <div class="kv-list">
        <div><span>Asset</span><span>${esc(asset.name)} · ${esc(asset.symbol)}</span></div>
        <div><span>Art</span><span class="${tx.side === 'buy' ? 'pos' : 'neg'}">${tx.side === 'buy' ? 'Kauf' : 'Verkauf'} · Market</span></div>
        ${tx.currency !== 'CHF' ? `<div><span>Kurs (${tx.currency})</span><span>${money(tx.price, tx.currency)}</span></div>` : ''}
        ${txRows(tx, pos)}
        ${protection.map((o) => `<div><span>Danach ${ORDER_LABEL[o.orderType]}</span><span>${chf(o.targetPrice, { precise: true })}</span></div>`).join('')}
        ${st.note.trim() ? `<div><span>Notiz</span><span style="white-space:normal;max-width:60%">${esc(st.note.trim())}</span></div>` : ''}
        <div><span>Kurszeit</span><span>${dateTime(exec.time, true)}</span></div>
        <div><span>Quelle</span><span>${esc(exec.source)}</span></div>
      </div>
      <div class="flex mt24">
        <button class="btn ghost" id="back" style="flex:1">Zurück</button>
        <button class="btn ${tx.side === 'buy' ? 'buy' : 'sell'}" id="go" style="flex:2">${tx.side === 'buy' ? 'Kauf ausführen' : 'Verkauf ausführen'}</button>
      </div>`;
    m.body.querySelector('#back')?.addEventListener('click', () => { m.setTitle(asset.name); renderForm(); });
    m.body.querySelector('#go')?.addEventListener('click', () => {
      // Letzte Prüfung gegen den aktuellen Stand (z. B. anderes Fenster)
      const s = store.get();
      const common = { asset, quote: exec, fee: fee(), transactions: s.transactions, startCapital: s.startCapital, reserved: reserved() };
      const check = tx.side === 'buy'
        ? buildBuy({ ...common, ...(st.mode === 'chf' ? { amountChf: tx.gross } : { qty: tx.qty }) })
        : buildSell({ ...common, ...(st.all ? { all: true } : { qty: tx.qty }) });
      if (!check.ok) { toast(check.error, 'err'); renderForm(); return; }
      const final = { ...check.tx, orderType: 'market', note: st.note.trim().slice(0, 280) };
      const p = protectionOrders(final, exec.priceChf);
      if (!p.ok) { toast(p.error, 'err'); renderForm(); return; }
      if (p.orders.length) store.addTransactionWithOrders(final, p.orders);
      else store.addTransaction(final);
      renderDone(final, p.orders);
    });
  }

  function renderDone(tx, protection) {
    m.setTitle(tx.side === 'buy' ? 'Kauf ausgeführt' : 'Verkauf ausgeführt');
    m.body.innerHTML = `
      <div class="success-mark">${icons.check}</div>
      <p style="text-align:center;margin:0 0 18px">${tx.side === 'buy' ? 'Gekauft' : 'Verkauft'}: <b class="mono">${fq(tx.qty)} ${esc(asset.symbol)}</b><br/>
      <span class="muted">für ${chf(Math.abs(tx.cashDelta))}${tx.side === 'sell' ? ` · <span class="${tone(tx.realized)}">${signedChf(tx.realized)}</span>` : ''}</span></p>
      <div class="kv-list"><div><span>Neues Guthaben</span><span>${chf(availableCash())}</span></div>
      ${protection.map((o) => `<div><span>${ORDER_LABEL[o.orderType]} aktiv</span><span>${chf(o.targetPrice, { precise: true })}</span></div>`).join('')}</div>
      <div class="flex mt24">
        <a class="btn ghost" href="#/portfolio" id="toPf" style="flex:1">Zum Portfolio</a>
        <button class="btn primary" id="done" style="flex:1">Fertig</button>
      </div>`;
    m.body.querySelector('#done')?.addEventListener('click', () => m.close());
    m.body.querySelector('#toPf')?.addEventListener('click', () => m.close());
    toast(`${tx.side === 'buy' ? 'Kauf' : 'Verkauf'} von ${asset.symbol} gespeichert`);
  }

  renderForm();
}
