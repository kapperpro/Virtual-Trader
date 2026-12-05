// Virtual Trader – eigenständiges Programm.
//
// Startet einen lokalen Server (nur für diesen PC), öffnet die App in einem eigenen Fenster
// (Microsoft Edge bzw. Chrome im App-Modus) und beendet sich vollständig, sobald das Fenster
// geschlossen wird. Der Fortschritt wird zusätzlich als Datei gespeichert:
//
//	Windows: %LOCALAPPDATA%\VirtualTrader\portfolio.json
//
// Build (Windows, ohne Konsolenfenster):
//
//	GOOS=windows GOARCH=amd64 go build -ldflags "-H=windowsgui -s -w" -o VirtualTrader.exe .
package main

import (
	"bytes"
	"context"
	"embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

//go:embed web
var webFS embed.FS

//go:embed icon.ico
var iconData []byte

var iconFile string

const userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"

var (
	symbolRe  = regexp.MustCompile(`^[A-Z0-9.^=\-]{1,15}$`)
	intervals = set("5m", "15m", "30m", "60m", "1h", "1d", "1wk", "1mo")
	ranges    = set("1d", "5d", "1mo", "3mo", "6mo", "1y", "2y", "5y", "max")
	client    = &http.Client{Timeout: 10 * time.Second}

	dataDir   string
	statePath string
	stateMu   sync.Mutex

	lastBeat atomic.Int64 // Unix-ms des letzten Lebenszeichens der App
	byeAt    atomic.Int64 // Unix-ms, wann die Seite „tschüss“ gesagt hat
	quit     = make(chan string, 4)
)

func set(v ...string) map[string]bool {
	m := map[string]bool{}
	for _, s := range v {
		m[s] = true
	}
	return m
}

// ---------------------------------------------------------------- Cache

type cacheEntry struct {
	at   time.Time
	body []byte
}

var (
	cacheMu sync.Mutex
	cache   = map[string]cacheEntry{}
)

func cacheGet(key string, ttl time.Duration) ([]byte, bool) {
	cacheMu.Lock()
	defer cacheMu.Unlock()
	e, ok := cache[key]
	if ok && time.Since(e.at) < ttl {
		return e.body, true
	}
	return nil, false
}

func cachePut(key string, body []byte) {
	cacheMu.Lock()
	defer cacheMu.Unlock()
	if len(cache) > 3000 {
		cache = map[string]cacheEntry{}
	}
	cache[key] = cacheEntry{time.Now(), body}
}

func fetch(u string, header map[string]string) ([]byte, int, error) {
	req, err := http.NewRequest("GET", u, nil)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", "application/json, text/csv, */*")
	for k, v := range header {
		req.Header.Set(k, v)
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 32<<20))
	return body, resp.StatusCode, err
}

// ---------------------------------------------------------------- Helfer

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeRaw(w http.ResponseWriter, status int, ctype string, body []byte) {
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write(body)
}

func errJSON(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

// ---------------------------------------------------------------- /api/yahoo

// Reicht Yahoo-Finance-Chartantworten unverändert durch (Yahoo erlaubt keine Browser-Abfragen).
func handleYahoo(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	var symbols []string
	seen := map[string]bool{}
	for _, s := range strings.Split(q.Get("symbols"), ",") {
		s = strings.ToUpper(strings.TrimSpace(s))
		if s != "" && !seen[s] {
			seen[s] = true
			symbols = append(symbols, s)
		}
	}
	interval := q.Get("interval")
	if interval == "" {
		interval = "1d"
	}
	if len(symbols) == 0 || len(symbols) > 80 || !intervals[interval] {
		errJSON(w, 400, "Ungültige Parameter")
		return
	}
	for _, s := range symbols {
		if !symbolRe.MatchString(s) {
			errJSON(w, 400, "Ungültiges Symbol")
			return
		}
	}
	params := url.Values{"interval": {interval}, "includePrePost": {"false"}, "events": {"div,splits"}}
	ttl := 60 * time.Second
	if q.Get("period1") != "" && q.Get("period2") != "" {
		p1, e1 := strconv.ParseInt(q.Get("period1"), 10, 64)
		p2, e2 := strconv.ParseInt(q.Get("period2"), 10, 64)
		if e1 != nil || e2 != nil || p1 >= p2 {
			errJSON(w, 400, "Ungültiger Zeitraum")
			return
		}
		params.Set("period1", strconv.FormatInt(p1, 10))
		params.Set("period2", strconv.FormatInt(p2, 10))
	} else {
		rg := q.Get("range")
		if rg == "" {
			rg = "1d"
		}
		if !ranges[rg] {
			errJSON(w, 400, "Ungültiger Zeitraum")
			return
		}
		params.Set("range", rg)
		if rg == "1d" {
			ttl = 5 * time.Second
		}
	}
	if interval == "1d" || interval == "1wk" || interval == "1mo" {
		ttl = 15 * time.Minute
	}

	type result struct {
		sym  string
		body []byte
		err  string
	}
	out := make(chan result, len(symbols))
	sem := make(chan struct{}, 8)
	for _, sym := range symbols {
		go func(sym string) {
			sem <- struct{}{}
			defer func() { <-sem }()
			qs := params.Encode()
			key := sym + "?" + qs
			if b, ok := cacheGet(key, ttl); ok {
				out <- result{sym, b, ""}
				return
			}
			var lastErr string
			for _, host := range []string{"query1", "query2"} {
				body, status, err := fetch(fmt.Sprintf("https://%s.finance.yahoo.com/v8/finance/chart/%s?%s", host, url.PathEscape(sym), qs), nil)
				if err != nil {
					lastErr = "Yahoo Finance nicht erreichbar – Internetverbindung prüfen"
					continue
				}
				if status != 200 {
					lastErr = fmt.Sprintf("Yahoo HTTP %d", status)
					if status == 404 {
						break
					}
					continue
				}
				if !bytes.Contains(body, []byte(`"result":[`)) {
					lastErr = "Keine Daten für " + sym
					break
				}
				cachePut(key, body)
				out <- result{sym, body, ""}
				return
			}
			out <- result{sym, nil, lastErr}
		}(sym)
	}
	results := map[string]json.RawMessage{}
	errs := map[string]string{}
	for range symbols {
		res := <-out
		if res.err != "" {
			errs[res.sym] = res.err
		} else {
			results[res.sym] = res.body
		}
	}
	if len(results) == 0 {
		first := "Yahoo Finance nicht erreichbar"
		for _, e := range errs {
			first = e
			break
		}
		writeJSON(w, 502, map[string]any{"error": first, "errors": errs})
		return
	}
	writeJSON(w, 200, map[string]any{"results": results, "errors": errs})
}

// ---------------------------------------------------------------- Krypto-Ausweichrouten

var (
	cgPathRe    = regexp.MustCompile(`^(coins/markets|coins/[a-z0-9-]{1,40}/market_chart(/range)?)$`)
	cgKeyRe     = regexp.MustCompile(`^[a-z0-9_]{1,40}$`)
	cgValRe     = regexp.MustCompile(`^[a-z0-9,.\-_]{0,400}$`)
	bnKeys      = set("symbol", "symbols", "interval", "startTime", "endTime", "limit")
	bnValRe     = regexp.MustCompile(`^[A-Za-z0-9"\[\],]{1,400}$`)
	binancePath = set("ticker/24hr", "klines")
)

func passthrough(w http.ResponseWriter, base, p string, q url.Values, ttl time.Duration, header map[string]string, name string) {
	u := base + p + "?" + q.Encode()
	if b, ok := cacheGet(u, ttl); ok {
		writeRaw(w, 200, "application/json; charset=utf-8", b)
		return
	}
	body, status, err := fetch(u, header)
	if err != nil {
		errJSON(w, 502, name+" nicht erreichbar")
		return
	}
	if status != 200 {
		code := 502
		if status == 429 {
			code = 429
		}
		errJSON(w, code, fmt.Sprintf("%s HTTP %d", name, status))
		return
	}
	cachePut(u, body)
	writeRaw(w, 200, "application/json; charset=utf-8", body)
}

func handleCrypto(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	p := q.Get("path")
	q.Del("path")
	if !cgPathRe.MatchString(p) {
		errJSON(w, 400, "Pfad nicht erlaubt")
		return
	}
	for k, v := range q {
		if !cgKeyRe.MatchString(k) || len(v) != 1 || !cgValRe.MatchString(v[0]) {
			errJSON(w, 400, "Ungültige Parameter")
			return
		}
	}
	h := map[string]string{}
	if key := os.Getenv("COINGECKO_API_KEY"); key != "" {
		h["x-cg-demo-api-key"] = key
	}
	passthrough(w, "https://api.coingecko.com/api/v3/", p, q, 30*time.Second, h, "CoinGecko")
}

func handleBinance(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	p := q.Get("path")
	q.Del("path")
	if !binancePath[p] {
		errJSON(w, 400, "Pfad nicht erlaubt")
		return
	}
	for k, v := range q {
		if !bnKeys[k] || len(v) != 1 || !bnValRe.MatchString(v[0]) {
			errJSON(w, 400, "Ungültige Parameter")
			return
		}
	}
	passthrough(w, "https://data-api.binance.vision/api/v3/", p, q, 2*time.Second, nil, "Binance")
}

// ---------------------------------------------------------------- /api/top30

func handleTop30(w http.ResponseWriter, r *http.Request) {
	const u = "https://companiesmarketcap.com/?download=csv"
	if b, ok := cacheGet(u, time.Hour); ok {
		writeRaw(w, 200, "text/csv; charset=utf-8", b)
		return
	}
	body, status, err := fetch(u, nil)
	if err != nil {
		errJSON(w, 502, "companiesmarketcap.com nicht erreichbar")
		return
	}
	if status != 200 || !regexp.MustCompile(`(?i)symbol`).Match(body) {
		errJSON(w, 502, fmt.Sprintf("companiesmarketcap HTTP %d", status))
		return
	}
	cachePut(u, body)
	writeRaw(w, 200, "text/csv; charset=utf-8", body)
}

// ---------------------------------------------------------------- /api/state (Fortschritt als Datei)

func handleState(w http.ResponseWriter, r *http.Request) {
	stateMu.Lock()
	defer stateMu.Unlock()
	switch r.Method {
	case http.MethodGet:
		b, err := os.ReadFile(statePath)
		if errors.Is(err, os.ErrNotExist) || len(b) == 0 {
			writeJSON(w, 200, map[string]any{"state": nil, "path": statePath})
			return
		}
		if err != nil || !json.Valid(b) {
			writeJSON(w, 200, map[string]any{"state": nil, "path": statePath, "error": "Datei beschädigt"})
			return
		}
		writeJSON(w, 200, map[string]any{"state": json.RawMessage(b), "path": statePath})
	case http.MethodPut, http.MethodPost:
		if r.Header.Get("X-VT") != "1" {
			errJSON(w, 403, "Nicht erlaubt")
			return
		}
		b, err := io.ReadAll(io.LimitReader(r.Body, 50<<20))
		if err != nil || !json.Valid(b) || !bytes.Contains(b, []byte(`"transactions"`)) {
			errJSON(w, 400, "Ungültige Daten")
			return
		}
		if old, err := os.ReadFile(statePath); err == nil && len(old) > 0 && !bytes.Equal(old, b) {
			_ = os.WriteFile(statePath+".bak", old, 0o600)
		}
		tmp := statePath + ".tmp"
		if err := os.WriteFile(tmp, b, 0o600); err != nil {
			errJSON(w, 500, "Speichern fehlgeschlagen: "+err.Error())
			return
		}
		if err := os.Rename(tmp, statePath); err != nil {
			errJSON(w, 500, "Speichern fehlgeschlagen: "+err.Error())
			return
		}
		writeJSON(w, 200, map[string]any{"ok": true, "path": statePath})
	default:
		errJSON(w, 405, "Methode nicht erlaubt")
	}
}

// ---------------------------------------------------------------- Statische Dateien

var mimeTypes = map[string]string{
	".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
}

func staticHandler(sub fs.FS) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if p == "" {
			p = "index.html"
		}
		b, err := fs.ReadFile(sub, p)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		ct := mimeTypes[path.Ext(p)]
		if ct == "" {
			ct = "application/octet-stream"
		}
		w.Header().Set("Content-Type", ct)
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		_, _ = w.Write(b)
	}
}

// ---------------------------------------------------------------- Programmfenster

// GET /api/window/state · POST /api/window/{drag|minimize|maximize|close|zoom}
func handleWindow(w http.ResponseWriter, r *http.Request) {
	cmd := strings.TrimPrefix(r.URL.Path, "/api/window/")
	if cmd == "state" {
		frameless, maximized := windowState()
		writeJSON(w, 200, map[string]bool{"frameless": frameless, "maximized": maximized})
		return
	}
	if r.Method != http.MethodPost || r.Header.Get("X-VT") != "1" {
		errJSON(w, 403, "Nicht erlaubt")
		return
	}
	arg, _ := strconv.Atoi(r.URL.Query().Get("f"))
	writeJSON(w, 200, map[string]bool{"ok": windowCommand(cmd, arg)})
}

// ---------------------------------------------------------------- Dateien speichern (CSV-Export, Backup)

var safeName = regexp.MustCompile(`^[A-Za-z0-9._\-]{1,80}\.(csv|json)$`)

// POST /api/save-file?name=… – speichert in den Download-Ordner und zeigt die Datei im Explorer.
func handleSaveFile(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Query().Get("name")
	if r.Method != http.MethodPost || r.Header.Get("X-VT") != "1" || !safeName.MatchString(name) {
		errJSON(w, 400, "Ungültige Anfrage")
		return
	}
	b, err := io.ReadAll(io.LimitReader(r.Body, 50<<20))
	if err != nil {
		errJSON(w, 400, "Ungültige Daten")
		return
	}
	dir := downloadsDir()
	_ = os.MkdirAll(dir, 0o755)
	target := filepath.Join(dir, name)
	for i := 2; ; i++ {
		if _, err := os.Stat(target); errors.Is(err, os.ErrNotExist) {
			break
		}
		ext := filepath.Ext(name)
		target = filepath.Join(dir, fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(name, ext), i, ext))
	}
	if err := os.WriteFile(target, b, 0o644); err != nil {
		errJSON(w, 500, "Speichern fehlgeschlagen: "+err.Error())
		return
	}
	revealFile(target)
	writeJSON(w, 200, map[string]string{"path": target})
}

func downloadsDir() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, "Downloads")
}

// ---------------------------------------------------------------- Lebenszeichen

func handleHeartbeat(w http.ResponseWriter, r *http.Request) {
	lastBeat.Store(time.Now().UnixMilli())
	byeAt.Store(0)
	w.WriteHeader(204)
}

func handleBye(w http.ResponseWriter, r *http.Request) {
	byeAt.Store(time.Now().UnixMilli())
	w.WriteHeader(204)
}

// Beendet das Programm, wenn die App nicht mehr offen ist (zusätzlich zur Fenster-Überwachung).
func watchdog() {
	start := time.Now().UnixMilli()
	for range time.Tick(time.Second) {
		now := time.Now().UnixMilli()
		if lastBeat.Load() == 0 && now-start > 90_000 {
			quit <- "App-Fenster hat sich nie gemeldet"
			return
		}
		beat := lastBeat.Load()
		bye := byeAt.Load()
		if bye > 0 && now-bye > 5000 && beat < bye {
			quit <- "Fenster geschlossen"
			return
		}
		// Minimierte Fenster melden sich seltener (Browser drosselt Timer) – grosszügiger Puffer.
		if beat > 0 && now-beat > 150_000 {
			quit <- "keine Verbindung zur App mehr"
			return
		}
	}
}

// ---------------------------------------------------------------- main

func main() {
	noBrowser := flag.Bool("nobrowser", false, "kein App-Fenster öffnen (für Tests)")
	portFlag := flag.Int("port", 5173, "Port")
	dirFlag := flag.String("data", "", "Datenordner")
	flag.Parse()

	dataDir = *dirFlag
	if dataDir == "" {
		dataDir = defaultDataDir()
	}
	_ = os.MkdirAll(dataDir, 0o700)
	statePath = filepath.Join(dataDir, "portfolio.json")
	iconFile = filepath.Join(dataDir, "icon.ico")
	_ = os.WriteFile(iconFile, iconData, 0o600)
	if f, err := os.OpenFile(filepath.Join(dataDir, "virtualtrader.log"), os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600); err == nil {
		log.SetOutput(f)
		defer f.Close()
	}

	sub, _ := fs.Sub(webFS, "web")
	mux := http.NewServeMux()
	mux.HandleFunc("/api/ping", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]string{"app": "virtual-trader", "server": "exe"})
	})
	mux.HandleFunc("/api/yahoo", handleYahoo)
	mux.HandleFunc("/api/crypto", handleCrypto)
	mux.HandleFunc("/api/binance", handleBinance)
	mux.HandleFunc("/api/top30", handleTop30)
	mux.HandleFunc("/api/state", handleState)
	mux.HandleFunc("/api/heartbeat", handleHeartbeat)
	mux.HandleFunc("/api/window/", handleWindow)
	mux.HandleFunc("/api/save-file", handleSaveFile)
	mux.HandleFunc("/api/bye", handleBye)
	mux.HandleFunc("/", staticHandler(sub))

	// Port suchen (5173 bevorzugt). Der Fortschritt liegt in der Datei, daher ist der Port egal.
	var ln net.Listener
	var err error
	port := *portFlag
	for p := port; p < port+20; p++ {
		ln, err = net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", p))
		if err == nil {
			port = p
			break
		}
	}
	if ln == nil {
		showError("Virtual Trader konnte nicht starten: kein freier Port gefunden.")
		os.Exit(1)
	}
	appURL := fmt.Sprintf("http://localhost:%d/", port)
	log.Printf("Virtual Trader läuft auf %s, Daten: %s", appURL, statePath)
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			quit <- "Serverfehler: " + err.Error()
		}
	}()

	if *noBrowser {
		fmt.Println("Virtual Trader läuft auf", appURL, "– Daten:", statePath)
	} else {
		go watchdog()
		go func() {
			reason, err := openAppWindow(appURL, filepath.Join(dataDir, "browser"))
			if err != nil {
				showError("Es wurde kein passender Browser gefunden (Microsoft Edge oder Google Chrome).\n\n" + err.Error())
				quit <- "kein Browser"
				return
			}
			if reason != "" {
				quit <- reason
			}
		}()
	}

	reason := <-quit
	log.Println("Beende:", reason)
	// Kurz warten, damit letzte Speicherungen der App noch ankommen.
	time.Sleep(1500 * time.Millisecond)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
}
