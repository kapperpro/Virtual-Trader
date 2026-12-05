# Virtual Trader

**Paper Trading mit echten Kursen – in Schweizer Franken, ohne echtes Geld.**

Virtual Trader ist ein Windows-Programm zum Üben an der Börse. Du startest mit **CHF 100.00** virtuellem Guthaben
und handelst echte Aktien und Kryptowährungen zu echten, aktuellen Kursen. Alle Käufe und Verkäufe sind simuliert –
es gibt keine Broker-Verbindung, keine Zahlungsfunktion und kein echtes Geld.

![Version](https://img.shields.io/badge/version-1.1-black)
![Plattform](https://img.shields.io/badge/plattform-Windows%2010%2F11-black)
![Go](https://img.shields.io/badge/Go-1.24-black)
![Abhängigkeiten](https://img.shields.io/badge/abh%C3%A4ngigkeiten-keine-black)

---

## Funktionen

**Handeln**
- Aktien (u. a. Take-Two, Apple, NVIDIA, Nestlé, Roche) und die **aktuellen Top 30** nach Börsenwert – automatisch von companiesmarketcap.com
- Kryptowährungen mit **Live-Kursen jede Sekunde** (Bitcoin, Ethereum, Solana, XRP, BNB, Dogecoin, TRUMP u. v. m.)
- Ordertypen **Market, Limit, Stop-Loss, Take-Profit** – beim Kauf optional mit Absicherung (Stop-Loss + Take-Profit als OCO)
- Realistisch: Ist die Börse geschlossen, wird die Order vorgemerkt und bei Öffnung zum ersten Kurs ausgeführt
- Bruchteile von Aktien, simulierte Gebühren, Notiz/Begründung zu jedem Trade

**Auswerten**
- Grosses interaktives Portfolio-Diagramm mit allen Käufen/Verkäufen als Markierung (antippen für Details)
- Verlauf aus **echten historischen Kursen und Wechselkursen** berechnet – nichts wird erfunden oder zurückgerechnet
- Vergleich mit dem S&P 500 (in CHF), Zeiträume 1D bis ALL, Zoomen und Verschieben
- Kennzahlen: Gesamtrendite, realisierter/unrealisierter Gewinn, **Max Drawdown, Win-Rate, Anlageklassen**
- Transaktionshistorie mit Filtern und **CSV-Export** (öffnet sauber in Excel)

**Programm**
- Eigenes, rahmenloses Fenster mit eigener Titelleiste im Dark-Mode-Design (optional Light Mode)
- Fenster schliessen = Programm beendet – nichts läuft im Hintergrund weiter
- Fortschritt wird automatisch als Datei gespeichert, inkl. Sicherungskopie
- Watchlist mit Vergleichsdiagramm, UI-Skalierung 80–110 %, individuelles Startkapital beim Zurücksetzen

---

## Installation

### Variante A: fertiges Programm
1. Unter [**Releases**](https://github.com/kapperpro/Virtual-Trader/releases) `VirtualTrader.exe` (oder `VirtualTrader-Setup.exe`) herunterladen.
2. Doppelklick – fertig. Es muss nichts zusätzlich installiert werden.

Beim ersten Start zeigt Windows evtl. „Der Computer wurde durch Windows geschützt“, weil das Programm nicht digital
signiert ist: **„Weitere Informationen“ → „Trotzdem ausführen“**.

### Variante B: selbst bauen
Voraussetzung: [Go](https://go.dev/dl/) 1.24 oder neuer.

```powershell
git clone https://github.com/kapperpro/Virtual-Trader.git
cd Virtual-Trader
$env:GOOS="windows"; $env:GOARCH="amd64"
go build -trimpath -ldflags "-H=windowsgui -s -w" -o VirtualTrader.exe .
```

Optional lässt sich mit [Inno Setup](https://jrsoftware.org/isinfo.php) ein Installationsprogramm daraus erstellen.

### Systemvoraussetzungen
- Windows 10 oder 11 (64 Bit)
- Microsoft WebView2 (in Windows 10/11 enthalten). Fehlt es, öffnet sich die App automatisch in einem
  Edge- oder Chrome-Fenster im App-Modus.
- Internetverbindung für die Kurse

---

## Wo wird mein Fortschritt gespeichert?

```
%LOCALAPPDATA%\VirtualTrader\portfolio.json      aktueller Stand
%LOCALAPPDATA%\VirtualTrader\portfolio.json.bak  vorheriger Stand (automatische Sicherung)
%LOCALAPPDATA%\VirtualTrader\virtualtrader.log   Protokoll bei Problemen
```

- Die `.exe` kann beliebig verschoben werden – der Fortschritt bleibt erhalten.
- Beim Deinstallieren oder Aktualisieren bleibt der Fortschritt bestehen.
- Neue Versionen ergänzen ältere `portfolio.json`-Dateien automatisch, ohne Einträge zu löschen.
- Sicherung/Umzug auf einen anderen PC: in der App unter **Einstellungen → Backup herunterladen / importieren**.

---

## Datenquellen

| Daten | Quelle | Hinweis |
|---|---|---|
| Aktien | Yahoo Finance | je nach Börse bis 15 Min. verzögert, nur während der Handelszeiten |
| Krypto | Binance (Live-Stream) | jede Sekunde, mit USD/CHF umgerechnet |
| Krypto ohne Binance-Handel | CoinGecko | ca. jede Minute (z. B. Hawk Tuah) |
| Wechselkurse | Yahoo Finance, Ausweich: EZB (Frankfurter) | historische Kurse für den Verlauf |
| Top 30 | companiesmarketcap.com | alle 6 Stunden neu |
| Vergleichsindex | S&P 500 | in CHF umgerechnet |

Es werden nie Kurse erfunden. Fällt eine Quelle aus, zeigt die App das deutlich an und sperrt den Handel,
bis wieder aktuelle Kurse vorliegen. Es werden keine API-Schlüssel benötigt.

---

## Für Entwickler

Ein Go-Programm mit eingebetteter Web-Oberfläche – **keine externen Abhängigkeiten** (nur die Go-Standardbibliothek;
die Diagramm-Bibliothek TradingView Lightweight Charts wird zur Laufzeit geladen).

```powershell
go run . -nobrowser   # lokaler Server ohne Fenster → http://localhost:5173
npm test              # Unit-Tests der Trading-Logik (Node.js 18+)
```

```
main.go               lokaler Server: Proxys (Yahoo, Binance, CoinGecko, Top 30), Speicherdatei, Fenster-Befehle
webview_windows.go    rahmenloses Programmfenster mit WebView2 (reines Go über die Windows-API)
window_*.go           Ausweich-Fenster (Edge/Chrome im App-Modus)
web/index.html        App-Hülle
web/css/styles.css    Design-System (Dark/Light, responsive)
web/js/engine.js      Kauf/Verkauf, Ordertypen, Durchschnittskosten, Gewinn/Verlust
web/js/history.js     Portfolio-Verlauf aus echten historischen Kursen
web/js/market.js      Marktdaten mit Caching, Fallbacks und Fehlerstatus
web/js/trade.js       Order-Dialog
web/js/metrics.js     Drawdown, Win-Rate, Anlageklassen, CSV-Export
web/js/views/         Seiten (Dashboard, Märkte, Portfolio, Watchlist, Transaktionen, Einstellungen)
tests/                node --test
```

---

## Versionen

| Version | Datum | Wichtigste Änderungen |
|---|---|---|
| **1.1** | 25.11.2026 | Eigene Titelleiste, Limit/Stop-Loss/Take-Profit, Kennzahlen, CSV-Export, Notizen, Ticker-Fallbacks |
| **1.0** | 22.11.2026 | Eigenständiges Windows-Programm (Go), Speicherung als Datei, Fenster schliessen beendet alles |

---

## Hinweis

Virtual Trader ist ein **Lern- und Übungsprojekt**. Es ist keine Anlageberatung und keine Aufforderung zum Kauf
oder Verkauf von Wertpapieren oder Kryptowährungen. Kurse können verzögert oder unvollständig sein.
Das Projekt steht in keiner Verbindung zu Yahoo, Binance, CoinGecko, companiesmarketcap.com oder TradingView.
