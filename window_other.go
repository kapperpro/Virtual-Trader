//go:build !windows

package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"
)

func defaultDataDir() string {
	if d, err := os.UserConfigDir(); err == nil {
		return filepath.Join(d, "VirtualTrader")
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".virtualtrader")
}

func showError(msg string) { fmt.Fprintln(os.Stderr, msg) }

func findBrowser() string {
	cands := []string{"google-chrome", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"}
	if runtime.GOOS == "darwin" {
		for _, p := range []string{"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"} {
			if _, err := os.Stat(p); err == nil {
				return p
			}
		}
	}
	for _, c := range cands {
		if p, err := exec.LookPath(c); err == nil {
			return p
		}
	}
	return ""
}

func openAppWindow(appURL, profileDir string) (string, error) {
	exe := findBrowser()
	if exe == "" {
		opener := "xdg-open"
		if runtime.GOOS == "darwin" {
			opener = "open"
		}
		if err := exec.Command(opener, appURL).Start(); err != nil {
			return "", errors.New("kein Browser gefunden")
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
		return "", nil
	}
	return "Fenster geschlossen", nil
}

func windowCommand(cmd string, arg int) bool   { return false }
func windowState() (frameless, maximized bool) { return false, false }

func revealFile(path string) {}
