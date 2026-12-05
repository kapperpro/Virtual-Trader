package main

// Browser im App-Modus: eigenes Fenster ohne Tabs/Adressleiste, eigenes Profil (dadurch eigener Prozess).
func appArgs(appURL, profileDir string) []string {
	return []string{
		"--app=" + appURL,
		"--user-data-dir=" + profileDir,
		"--no-first-run",
		"--no-default-browser-check",
		"--disable-background-mode",
		"--disable-features=Translate",
		"--window-size=1440,920",
	}
}
