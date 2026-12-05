// @ts-check
import { store } from '../store.js';
import { getStatus, getFx } from '../market.js';
import { confirmDialog, toast, esc, icons } from '../ui.js';
import { applyUiScale } from '../desktop.js';
import { saveFile } from '../metrics.js';
import { chf, num, dateTime } from '../format.js';

let el = null;

const sw = (id, checked) => `<label class="switch"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''}/><span></span></label>`;

export function mount(root) {
  el = root;
  render();
}

function render() {
  const s = store.get();
  const st = s.settings;
  const fx = getFx();
  const status = getStatus();
  el.innerHTML = `
    <div class="page-head"><div><h1>Einstellungen</h1><p>Darstellung, Daten und Konto</p></div></div>
    <div class="grid halves">
      <section class="card">
        <div class="card-head"><h2>Darstellung</h2></div>
        <div class="settings-list">
          <div class="set"><div><div>Design</div><div class="d">Dark Mode ist Standard</div></div>
            <div class="seg"><button data-theme="dark" class="${st.theme === 'dark' ? 'active' : ''}">Dunkel</button><button data-theme="light" class="${st.theme === 'light' ? 'active' : ''}">Hell</button></div></div>
          <div class="set"><div><div>UI-Skalierung</div><div class="d">Grösse der gesamten Oberfläche</div></div>
            <div class="seg">${[0.8, 0.9, 1, 1.1].map((v) => `<button data-scale="${v}" class="${(st.uiScale || 1) === v ? 'active' : ''}">${Math.round(v * 100)}%</button>`).join('')}</div></div>
          <div class="set"><div><div>Basiswährung</div><div class="d">Alle Werte werden in CHF berechnet</div></div><span class="badge">CHF</span></div>
          <div class="set"><div><div>Originalwährung anzeigen</div><div class="d">z. B. USD-Kurs zusätzlich zum CHF-Preis</div></div>${sw('s-orig', st.showOriginalCurrency)}</div>
        </div>
        <div class="card-head mt24"><h2>Portfolio-Diagramm</h2></div>
        <div class="settings-list">
          <div class="set"><div>Startkapital als Referenzlinie</div>${sw('s-c-start', st.chart.startLine)}</div>
          <div class="set"><div>Eingesetztes Kapital</div>${sw('s-c-inv', st.chart.investedLine)}</div>
          <div class="set"><div><div>Vergleich mit S&amp;P 500</div><div class="d">Index in CHF, auf deinen Startwert normiert</div></div>${sw('s-c-bench', st.chart.benchmark)}</div>
          <div class="set"><div>Transaktionsmarkierungen</div>${sw('s-c-mark', st.chart.markers)}</div>
        </div>
      </section>

      <section class="card">
        <div class="card-head"><h2>Daten & Handel</h2></div>
        <div class="settings-list">
          <div class="set"><div><div>Aktualisierungsintervall</div><div class="d">Aktien &amp; Wechselkurse · Krypto kommt live (jede Sekunde)</div></div>
            <select class="input" id="s-refresh" style="width:auto">${[5, 10, 15, 30, 60].map((v) => `<option value="${v}" ${st.refreshSeconds === v ? 'selected' : ''}>${v < 60 ? `${v} Sek.` : `${v / 60} Min.`}</option>`).join('')}</select></div>
          <div class="set"><div><div>Simulierte Gebühr pro Trade</div><div class="d">Zum Üben realistischer Kosten</div></div>
            <select class="input" id="s-fee" style="width:auto">${[0, 0.5, 1, 2].map((v) => `<option value="${v}" ${st.feeFixed === v ? 'selected' : ''}>${v ? chf(v) : 'Keine'}</option>`).join('')}</select></div>
        </div>
        <div class="card-head mt24"><h2>Datenquellen</h2></div>
        <div class="kv-list small">
          <div><span>Aktien</span><span>Yahoo Finance · ${status.stocks.ok === false ? '<span class="neg">Fehler</span>' : status.stocks.fetchedAt ? dateTime(status.stocks.fetchedAt, true) : '–'}</span></div>
          <div><span>Krypto</span><span>${esc(status.crypto.source || 'Binance')} · ${status.crypto.ok === false ? '<span class="neg">Fehler</span>' : status.crypto.fetchedAt ? dateTime(status.crypto.fetchedAt, true) : '–'}</span></div>
          <div><span>Wechselkurse</span><span>${esc(status.fx.source || 'Yahoo Finance')}</span></div>
          ${[...fx.entries()].filter(([c]) => c !== 'CHF').map(([c, v]) => `<div><span>${c}/CHF</span><span>${num(v.rate, { digits: 4 })} · ${esc(v.source)}</span></div>`).join('')}
        </div>
        <p class="small faint mt16">Google bietet keine offizielle Wechselkurs-API an. Deshalb kommen die Kurse von Yahoo Finance, mit Ausweich auf die Referenzkurse der Europäischen Zentralbank (Frankfurter).</p>
      </section>

      <section class="card">
        <div class="card-head"><h2>Speicherung & Sicherung</h2></div>
        <div class="kv-list small">
          <div><span>Speicherort</span><span style="white-space:normal;word-break:break-all">${esc(store.fileStatus().path || 'Datei auf diesem PC')}</span></div>
          <div><span>Status</span><span class="${store.fileStatus().ok !== false ? 'pos' : 'neg'}">${store.fileStatus().ok !== false ? 'Gespeichert ✓' : 'Datei nicht erreichbar – Programm beendet?'}</span></div>
          <div><span>Konto eröffnet</span><span>${dateTime(s.createdAt)}</span></div>
          <div><span>Transaktionen</span><span>${s.transactions.length}</span></div>
          <div><span>Gespeicherte Datenpunkte</span><span>${s.snapshots.length}</span></div>
        </div>
        <p class="small faint mt16">Alles wird nach jeder Aktion automatisch in diese Datei gespeichert (plus eine .bak-Kopie des vorherigen Stands). Für einen anderen PC oder als Sicherheitskopie: Backup herunterladen. Den Stand aus der alten Version holst du mit „Backup importieren“.</p>
        <div class="flex wrap mt16">
          <button class="btn" id="s-export">${icons.download}Backup herunterladen</button>
          <button class="btn" id="s-copy">${icons.copy}Backup kopieren</button>
          <label class="btn" style="cursor:pointer">${icons.upload}Backup importieren<input type="file" accept="application/json,.json" id="s-import" class="sr-only" /></label>
        </div>
      </section>

      <section class="card" style="border-color:color-mix(in srgb, var(--neg) 30%, var(--line))">
        <div class="card-head"><h2>Gefahrenzone</h2></div>
        <div class="settings-list">
          <div class="set" style="flex-wrap:wrap"><div style="flex:1;min-width:220px"><div>Portfolio zurücksetzen</div><div class="d">Neustart mit dem gewählten Startkapital. Transaktionen, Orders und Verlauf werden gelöscht, Watchlist und Einstellungen bleiben.</div></div>
            <div class="flex"><label class="flex small muted">CHF <input class="input" id="s-capital" inputmode="decimal" value="${s.startCapital.toFixed(2)}" style="width:110px" aria-label="Startkapital in CHF" /></label>
            <button class="btn danger" id="s-reset">Zurücksetzen</button></div></div>
          <div class="set"><div><div>Alle Daten löschen</div><div class="d">Entfernt wirklich alles aus diesem Browser.</div></div>
            <button class="btn danger" id="s-wipe">Alles löschen</button></div>
        </div>
      </section>
    </div>
    <p class="small faint mt24" style="text-align:center">Virtual Trader ist eine Lern-Simulation. Es wird kein echtes Geld verwendet, es gibt keine Broker-Verbindung und keine Zahlungsfunktionen.</p>`;

  const set = (fn) => store.update(fn);
  el.querySelectorAll('[data-theme]').forEach((b) => b.addEventListener('click', () => {
    const theme = /** @type {any} */ (b).dataset.theme;
    set((s) => { s.settings.theme = theme; });
    document.documentElement.setAttribute('data-theme', theme);
    render();
  }));
  const bindSwitch = (id, fn) => el.querySelector(`#${id}`)?.addEventListener('change', (e) => set((s) => fn(s, /** @type {HTMLInputElement} */ (e.target).checked)));
  bindSwitch('s-orig', (s, v) => { s.settings.showOriginalCurrency = v; });
  bindSwitch('s-c-start', (s, v) => { s.settings.chart.startLine = v; });
  bindSwitch('s-c-inv', (s, v) => { s.settings.chart.investedLine = v; });
  bindSwitch('s-c-bench', (s, v) => { s.settings.chart.benchmark = v; });
  bindSwitch('s-c-mark', (s, v) => { s.settings.chart.markers = v; });
  el.querySelector('#s-refresh')?.addEventListener('change', (e) => { set((s) => { s.settings.refreshSeconds = Number(/** @type {HTMLSelectElement} */ (e.target).value); }); toast('Intervall gespeichert'); });
  el.querySelector('#s-fee')?.addEventListener('change', (e) => { set((s) => { s.settings.feeFixed = Number(/** @type {HTMLSelectElement} */ (e.target).value); }); toast('Gebühr gespeichert'); });

  el.querySelector('#s-export')?.addEventListener('click', async () => {
    const name = `virtual-trader-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const path = await saveFile(name, store.exportJson(), 'application/json');
    toast(path ? `Backup gespeichert: ${path}` : `${name} heruntergeladen`);
  });
  el.querySelectorAll('[data-scale]').forEach((b) => b.addEventListener('click', () => {
    const v = Number(/** @type {any} */ (b).dataset.scale);
    store.update((x) => { x.settings.uiScale = v; }, { silent: true });
    applyUiScale(v);
    el.querySelectorAll('[data-scale]').forEach((x) => x.classList.toggle('active', x === b));
  }));
  el.querySelector('#s-copy')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(store.exportJson()); toast('Backup in die Zwischenablage kopiert'); }
    catch { toast('Kopieren nicht möglich', 'err'); }
  });
  el.querySelector('#s-import')?.addEventListener('change', async (e) => {
    const input = /** @type {HTMLInputElement} */ (e.target);
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const ok = await confirmDialog({ title: 'Backup importieren?', text: 'Dein aktueller Fortschritt wird durch das Backup ersetzt.', confirmLabel: 'Importieren', danger: true });
    if (!ok) return;
    try { store.importJson(await file.text()); toast('Backup importiert'); render(); }
    catch (err) { toast(`Import fehlgeschlagen: ${err.message}`, 'err'); }
  });
  el.querySelector('#s-reset')?.addEventListener('click', async () => {
    const raw = /** @type {HTMLInputElement} */ (el.querySelector('#s-capital')).value;
    const capital = Math.round(parseFloat(raw.replace(/[’'\s]/g, '').replace(',', '.')) * 100) / 100;
    if (!(capital >= 1 && capital <= 10_000_000)) { toast('Bitte ein Startkapital zwischen CHF 1 und CHF 10 Mio. eingeben', 'err'); return; }
    const ok = await confirmDialog({
      title: 'Portfolio wirklich zurücksetzen?',
      text: `Alle ${s.transactions.length} Transaktionen, ${s.orders.length} offenen Orders und der gesamte Verlauf werden gelöscht. Du startest neu mit <b>${chf(capital)}</b>. Das kann nicht rückgängig gemacht werden.`,
      confirmLabel: 'Endgültig zurücksetzen', danger: true, typeToConfirm: 'RESET',
    });
    if (!ok) return;
    store.resetPortfolio(capital);
    toast(`Portfolio zurückgesetzt – ${chf(capital)} Startkapital`);
    render();
  });
  el.querySelector('#s-wipe')?.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Alle Daten löschen?', text: 'Transaktionen, Watchlist, Einstellungen und gespeicherte Kurse werden aus diesem Browser entfernt.',
      confirmLabel: 'Alles löschen', danger: true, typeToConfirm: 'LÖSCHEN',
    });
    if (!ok) return;
    store.deleteAll();
    document.documentElement.setAttribute('data-theme', 'dark');
    toast('Alle Daten gelöscht');
    render();
  });
}

export function update(reason) { if (reason === 'store' && el && !el.contains(document.activeElement)) render(); }
export function unmount() { el = null; }
