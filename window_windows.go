//go:build windows

package main

import (
	"errors"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"
	"unsafe"
)

func defaultDataDir() string {
	if d := os.Getenv("LOCALAPPDATA"); d != "" {
		return filepath.Join(d, "VirtualTrader")
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, "VirtualTrader")
}

func showError(msg string) {
	user32 := syscall.NewLazyDLL("user32.dll")
	box := user32.NewProc("MessageBoxW")
	t, _ := syscall.UTF16PtrFromString(msg)
	c, _ := syscall.UTF16PtrFromString("Virtual Trader")
	_, _, _ = box.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), 0x10)
}

func findBrowser() string {
	var cands []string
	for _, env := range []string{"ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"} {
		base := os.Getenv(env)
		if base == "" {
			continue
		}
		cands = append(cands,
			filepath.Join(base, "Microsoft", "Edge", "Application", "msedge.exe"),
			filepath.Join(base, "Google", "Chrome", "Application", "chrome.exe"),
			filepath.Join(base, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
		)
	}
	for _, c := range cands {
		if st, err := os.Stat(c); err == nil && !st.IsDir() {
			return c
		}
	}
	return ""
}

// Öffnet die App als eigenes Programmfenster (WebView2, rahmenlos) und wartet, bis es geschlossen wird.
// Ist WebView2 nicht nutzbar, wird Edge/Chrome im App-Modus verwendet.
func openAppWindow(appURL, profileDir string) (string, error) {
	started := make(chan error, 1)
	done := make(chan struct{})
	go func() {
		runWebView(appURL, filepath.Join(dataDir, "webview2"), iconFile, started)
		close(done)
	}()
	err := <-started
	if err == nil {
		<-done
		return "Fenster geschlossen", nil
	}
	log.Println("WebView2 nicht verfügbar, verwende Browser-Fenster:", err)
	select {
	case <-done:
	case <-time.After(3 * time.Second):
	}
	return openBrowserWindow(appURL, profileDir)
}

func openBrowserWindow(appURL, profileDir string) (string, error) {
	exe := findBrowser()
	if exe == "" {
		// Notlösung: Standardbrowser – dann beendet die Lebenszeichen-Überwachung das Programm.
		cmd := exec.Command("rundll32", "url.dll,FileProtocolHandler", appURL)
		cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
		if err := cmd.Start(); err != nil {
			return "", errors.New("Auch der Standardbrowser konnte nicht geöffnet werden.")
		}
		return "", nil
	}
	cmd := exec.Command(exe, appArgs(appURL, profileDir)...)
	if err := cmd.Start(); err != nil {
		return "", err
	}
	started := time.Now()
	_ = cmd.Wait()
	if time.Since(started) < 4*time.Second {
		// Das Fenster wurde an einen bereits laufenden Browser übergeben → Lebenszeichen entscheiden.
		return "", nil
	}
	return "Fenster geschlossen", nil
}

// Zeigt die gespeicherte Datei im Explorer.
func revealFile(path string) {
	cmd := exec.Command("explorer.exe", "/select,"+path)
	_ = cmd.Start()
}
