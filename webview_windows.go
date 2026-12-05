//go:build windows

// Eigenes, rahmenloses Programmfenster mit Microsoft WebView2 (in Windows 10/11 enthalten).
// Reines Go über die Windows-API – keine zusätzlichen DLLs nötig. Schlägt etwas fehl,
// fällt das Programm automatisch auf das Edge-App-Fenster zurück (window_windows.go).
package main

import (
	"errors"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"
)

var (
	user32   = syscall.NewLazyDLL("user32.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")
	gdi32    = syscall.NewLazyDLL("gdi32.dll")
	ole32    = syscall.NewLazyDLL("ole32.dll")
	dwmapi   = syscall.NewLazyDLL("dwmapi.dll")

	pRegisterClassExW   = user32.NewProc("RegisterClassExW")
	pCreateWindowExW    = user32.NewProc("CreateWindowExW")
	pDefWindowProcW     = user32.NewProc("DefWindowProcW")
	pShowWindow         = user32.NewProc("ShowWindow")
	pUpdateWindow       = user32.NewProc("UpdateWindow")
	pGetMessageW        = user32.NewProc("GetMessageW")
	pTranslateMessage   = user32.NewProc("TranslateMessage")
	pDispatchMessageW   = user32.NewProc("DispatchMessageW")
	pPostQuitMessage    = user32.NewProc("PostQuitMessage")
	pPostMessageW       = user32.NewProc("PostMessageW")
	pSendMessageW       = user32.NewProc("SendMessageW")
	pGetClientRect      = user32.NewProc("GetClientRect")
	pGetWindowRect      = user32.NewProc("GetWindowRect")
	pSetWindowPos       = user32.NewProc("SetWindowPos")
	pIsZoomed           = user32.NewProc("IsZoomed")
	pReleaseCapture     = user32.NewProc("ReleaseCapture")
	pLoadCursorW        = user32.NewProc("LoadCursorW")
	pLoadImageW         = user32.NewProc("LoadImageW")
	pGetSystemMetrics   = user32.NewProc("GetSystemMetrics")
	pDestroyWindow      = user32.NewProc("DestroyWindow")
	pSetProcessDpiCtx   = user32.NewProc("SetProcessDpiAwarenessContext")
	pGetDpiForWindow    = user32.NewProc("GetDpiForWindow")
	pGetModuleHandleW   = kernel32.NewProc("GetModuleHandleW")
	pCreateSolidBrush   = gdi32.NewProc("CreateSolidBrush")
	pCoInitializeEx     = ole32.NewProc("CoInitializeEx")
	pDwmExtendFrame     = dwmapi.NewProc("DwmExtendFrameIntoClientArea")
	pDwmSetWindowAttrib = dwmapi.NewProc("DwmSetWindowAttribute")
	wvCreateEnvInternal *syscall.LazyProc
	wvHwnd              uintptr
	wvController        uintptr
	wvActive            atomic.Bool
	wvMaximized         atomic.Bool
	wvReady             chan error
	wvURL               *uint16
	wvKeep              []any // hält COM-Objekte am Leben
	wvStartedController atomic.Bool
)

const (
	wmDestroy       = 0x0002
	wmSize          = 0x0005
	wmActivate      = 0x0006
	wmClose         = 0x0010
	wmGetMinMaxInfo = 0x0024
	wmMove          = 0x0003
	wmNcCalcSize    = 0x0083
	wmNcHitTest     = 0x0084
	wmNcLButtonDown = 0x00A1
	wmDpiChanged    = 0x02E0
	wmApp           = 0x8000
	wmSetIcon       = 0x0080

	appDrag     = wmApp + 1
	appMinimize = wmApp + 2
	appMaximize = wmApp + 3
	appClose    = wmApp + 4
	appZoom     = wmApp + 5

	wsOverlappedWindow = 0x00CF0000
	cwUseDefault       = 0x80000000
)

type wndClassEx struct {
	cbSize        uint32
	style         uint32
	lpfnWndProc   uintptr
	cbClsExtra    int32
	cbWndExtra    int32
	hInstance     uintptr
	hIcon         uintptr
	hCursor       uintptr
	hbrBackground uintptr
	lpszMenuName  *uint16
	lpszClassName *uint16
	hIconSm       uintptr
}

type rect struct{ Left, Top, Right, Bottom int32 }
type point struct{ X, Y int32 }
type msgT struct {
	hwnd    uintptr
	message uint32
	wParam  uintptr
	lParam  uintptr
	time    uint32
	pt      point
	private uint32
}
type minMaxInfo struct {
	reserved, maxSize, maxPosition, minTrackSize, maxTrackSize point
}

// ---------------------------------------------------------------- COM-Hilfen

// Ruft Methode Nr. idx der COM-Schnittstelle obj auf.
func comCall(obj uintptr, idx int, args ...uintptr) uintptr {
	vtbl := *(*uintptr)(unsafe.Pointer(obj))
	fn := *(*uintptr)(unsafe.Pointer(vtbl + uintptr(idx)*unsafe.Sizeof(uintptr(0))))
	r, _, _ := syscall.SyscallN(fn, append([]uintptr{obj}, args...)...)
	return r
}

// Ein minimales COM-Objekt mit einer Invoke-Methode (für die Fertig-Rückrufe von WebView2).
type comHandler struct {
	vtbl *[4]uintptr
}

func newHandler(invoke func(this, hr, result uintptr) uintptr) uintptr {
	vt := &[4]uintptr{
		syscall.NewCallback(func(this, riid, ppv uintptr) uintptr { *(*uintptr)(unsafe.Pointer(ppv)) = this; return 0 }),
		syscall.NewCallback(func(this uintptr) uintptr { return 1 }),
		syscall.NewCallback(func(this uintptr) uintptr { return 1 }),
		syscall.NewCallback(invoke),
	}
	h := &comHandler{vtbl: vt}
	wvKeep = append(wvKeep, h, vt)
	return uintptr(unsafe.Pointer(h))
}

// ---------------------------------------------------------------- WebView2-Laufzeit finden

func findWebView2() string {
	arch := "x64"
	if runtime.GOARCH == "arm64" {
		arch = "arm64"
	}
	var bases []string
	for _, env := range []string{"ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"} {
		if b := os.Getenv(env); b != "" {
			bases = append(bases, filepath.Join(b, "Microsoft", "EdgeWebView", "Application"))
		}
	}
	type cand struct {
		ver  []int
		path string
	}
	var cands []cand
	for _, base := range bases {
		entries, err := os.ReadDir(base)
		if err != nil {
			continue
		}
		for _, e := range entries {
			if !e.IsDir() {
				continue
			}
			parts := strings.Split(e.Name(), ".")
			ver := make([]int, 0, 4)
			ok := len(parts) == 4
			for _, p := range parts {
				n, err := strconv.Atoi(p)
				if err != nil {
					ok = false
					break
				}
				ver = append(ver, n)
			}
			dll := filepath.Join(base, e.Name(), "EBWebView", arch, "EmbeddedBrowserWebView.dll")
			if ok {
				if _, err := os.Stat(dll); err == nil {
					cands = append(cands, cand{ver, dll})
				}
			}
		}
	}
	sort.Slice(cands, func(i, j int) bool {
		for k := 0; k < 4; k++ {
			if cands[i].ver[k] != cands[j].ver[k] {
				return cands[i].ver[k] > cands[j].ver[k]
			}
		}
		return false
	})
	if len(cands) == 0 {
		return ""
	}
	return cands[0].path
}

// ---------------------------------------------------------------- Fenster

func dpiScale() float64 {
	if wvHwnd != 0 && pGetDpiForWindow.Find() == nil {
		if d, _, _ := pGetDpiForWindow.Call(wvHwnd); d > 0 {
			return float64(d) / 96
		}
	}
	return 1
}

func isZoomed() bool {
	r, _, _ := pIsZoomed.Call(wvHwnd)
	return r != 0
}

func resizeWebView() {
	if wvController == 0 {
		return
	}
	var rc rect
	pGetClientRect.Call(wvHwnd, uintptr(unsafe.Pointer(&rc)))
	if !isZoomed() {
		// schmaler Rand zum Ziehen der Fenstergrösse
		b := int32(math.Round(4 * dpiScale()))
		rc.Left += b
		rc.Right -= b
		rc.Bottom -= b
		rc.Top += 1
	}
	comCall(wvController, 6, uintptr(unsafe.Pointer(&rc))) // put_Bounds
}

func wndProc(hwnd, msg, wParam, lParam uintptr) uintptr {
	switch msg {
	case wmNcCalcSize:
		if wParam == 1 {
			if isZoomed() {
				// maximiert: Rahmen ausserhalb des Bildschirms abziehen
				r := (*rect)(unsafe.Pointer(lParam))
				fx, _, _ := pGetSystemMetrics.Call(32)  // SM_CXFRAME
				fy, _, _ := pGetSystemMetrics.Call(33)  // SM_CYFRAME
				pad, _, _ := pGetSystemMetrics.Call(92) // SM_CXPADDEDBORDER
				r.Left += int32(fx + pad)
				r.Right -= int32(fx + pad)
				r.Top += int32(fy + pad)
				r.Bottom -= int32(fy + pad)
			}
			return 0 // keine Standard-Titelleiste
		}
	case wmNcHitTest:
		if isZoomed() {
			return 1 // HTCLIENT
		}
		x := int32(int16(lParam & 0xFFFF))
		y := int32(int16((lParam >> 16) & 0xFFFF))
		var wr rect
		pGetWindowRect.Call(hwnd, uintptr(unsafe.Pointer(&wr)))
		b := int32(math.Round(6 * dpiScale()))
		left, right := x < wr.Left+b, x >= wr.Right-b
		top, bottom := y < wr.Top+b, y >= wr.Bottom-b
		switch {
		case top && left:
			return 13
		case top && right:
			return 14
		case bottom && left:
			return 16
		case bottom && right:
			return 17
		case left:
			return 10
		case right:
			return 11
		case top:
			return 12
		case bottom:
			return 15
		}
		return 1
	case wmGetMinMaxInfo:
		mmi := (*minMaxInfo)(unsafe.Pointer(lParam))
		s := dpiScale()
		mmi.minTrackSize = point{int32(860 * s), int32(560 * s)}
		return 0
	case wmSize:
		wvMaximized.Store(isZoomed())
		resizeWebView()
	case wmMove:
		if wvController != 0 {
			comCall(wvController, 23) // NotifyParentWindowPositionChanged
		}
	case wmDpiChanged:
		r := (*rect)(unsafe.Pointer(lParam))
		pSetWindowPos.Call(hwnd, 0, uintptr(r.Left), uintptr(r.Top), uintptr(r.Right-r.Left), uintptr(r.Bottom-r.Top), 0x0014)
		return 0
	case appDrag:
		pReleaseCapture.Call()
		pSendMessageW.Call(hwnd, wmNcLButtonDown, 2, 0) // HTCAPTION
		return 0
	case appMinimize:
		pShowWindow.Call(hwnd, 6)
		return 0
	case appMaximize:
		if isZoomed() {
			pShowWindow.Call(hwnd, 9)
		} else {
			pShowWindow.Call(hwnd, 3)
		}
		return 0
	case appClose:
		pDestroyWindow.Call(hwnd)
		return 0
	case appZoom:
		if wvController != 0 && wParam >= 50 && wParam <= 200 {
			comCall(wvController, 8, uintptr(math.Float64bits(float64(wParam)/100))) // put_ZoomFactor
		}
		return 0
	case wmDestroy:
		wvActive.Store(false)
		pPostQuitMessage.Call(0)
		return 0
	}
	r, _, _ := pDefWindowProcW.Call(hwnd, msg, wParam, lParam)
	return r
}

// Befehle aus der Oberfläche (über den lokalen Server) an das Fenster senden.
func windowCommand(cmd string, arg int) bool {
	if !wvActive.Load() || wvHwnd == 0 {
		return false
	}
	m := map[string]uintptr{"drag": appDrag, "minimize": appMinimize, "maximize": appMaximize, "close": appClose, "zoom": appZoom}[cmd]
	if m == 0 {
		return false
	}
	pPostMessageW.Call(wvHwnd, m, uintptr(arg), 0)
	return true
}

func windowState() (frameless, maximized bool) {
	return wvActive.Load() && wvStartedController.Load(), wvMaximized.Load()
}

// runWebView öffnet das Programmfenster. Fehler beim Start werden über started gemeldet;
// danach blockiert die Funktion, bis das Fenster geschlossen ist.
func runWebView(appURL, userDataDir, iconPath string, started chan<- error) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	fail := func(err error) { started <- err }

	dll := findWebView2()
	if dll == "" {
		fail(errors.New("WebView2-Laufzeit nicht gefunden"))
		return
	}
	embedded := syscall.NewLazyDLL(dll)
	wvCreateEnvInternal = embedded.NewProc("CreateWebViewEnvironmentWithOptionsInternal")
	if err := wvCreateEnvInternal.Find(); err != nil {
		fail(err)
		return
	}
	if pSetProcessDpiCtx.Find() == nil {
		pSetProcessDpiCtx.Call(^uintptr(3)) // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 (-4)
	}
	pCoInitializeEx.Call(0, 2) // COINIT_APARTMENTTHREADED

	hInst, _, _ := pGetModuleHandleW.Call(0)
	className, _ := syscall.UTF16PtrFromString("VirtualTraderWindow")
	title, _ := syscall.UTF16PtrFromString("Virtual Trader")
	cursor, _, _ := pLoadCursorW.Call(0, 32512)
	brush, _, _ := pCreateSolidBrush.Call(0x000a0a0a)
	var icon uintptr
	if iconPath != "" {
		p, _ := syscall.UTF16PtrFromString(iconPath)
		icon, _, _ = pLoadImageW.Call(0, uintptr(unsafe.Pointer(p)), 1, 0, 0, 0x0010|0x0040) // IMAGE_ICON, LR_LOADFROMFILE|LR_DEFAULTSIZE
	}
	wc := wndClassEx{
		style: 0x0003, lpfnWndProc: syscall.NewCallback(wndProc), hInstance: hInst,
		hIcon: icon, hIconSm: icon, hCursor: cursor, hbrBackground: brush, lpszClassName: className,
	}
	wc.cbSize = uint32(unsafe.Sizeof(wc))
	if r, _, err := pRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc))); r == 0 {
		fail(err)
		return
	}
	sw, _, _ := pGetSystemMetrics.Call(0)
	sh, _, _ := pGetSystemMetrics.Call(1)
	w, h := uintptr(1440), uintptr(920)
	if sw > 0 && w > sw*9/10 {
		w = sw * 9 / 10
	}
	if sh > 0 && h > sh*9/10 {
		h = sh * 9 / 10
	}
	x, y := (sw-w)/2, (sh-h)/2
	hwnd, _, err := pCreateWindowExW.Call(0, uintptr(unsafe.Pointer(className)), uintptr(unsafe.Pointer(title)),
		wsOverlappedWindow, x, y, w, h, 0, 0, hInst, 0)
	if hwnd == 0 {
		fail(err)
		return
	}
	wvHwnd = hwnd
	wvActive.Store(true)
	// dunkler Rahmen/Schatten unter Windows 11
	if pDwmSetWindowAttrib.Find() == nil {
		dark := int32(1)
		pDwmSetWindowAttrib.Call(hwnd, 20, uintptr(unsafe.Pointer(&dark)), 4) // DWMWA_USE_IMMERSIVE_DARK_MODE
	}
	if pDwmExtendFrame.Find() == nil {
		margins := [4]int32{0, 0, 1, 0}
		pDwmExtendFrame.Call(hwnd, uintptr(unsafe.Pointer(&margins)))
	}
	pSetWindowPos.Call(hwnd, 0, 0, 0, 0, 0, 0x0027) // SWP_FRAMECHANGED|NOMOVE|NOSIZE|NOZORDER
	pShowWindow.Call(hwnd, 1)
	pUpdateWindow.Call(hwnd)

	wvURL, _ = syscall.UTF16PtrFromString(appURL)
	reported := false
	report := func(err error) {
		if !reported {
			reported = true
			started <- err
		}
	}

	controllerDone := newHandler(func(this, hr, controller uintptr) uintptr {
		hr = uintptr(uint32(hr)) // HRESULT ist 32 Bit breit
		if hr != 0 || controller == 0 {
			report(errors.New("WebView2-Controller konnte nicht erstellt werden (0x" + strconv.FormatUint(uint64(hr), 16) + ")"))
			pDestroyWindow.Call(wvHwnd)
			return 0
		}
		comCall(controller, 1) // AddRef
		wvController = controller
		var webview uintptr
		comCall(controller, 25, uintptr(unsafe.Pointer(&webview))) // get_CoreWebView2
		if webview != 0 {
			var settings uintptr
			comCall(webview, 3, uintptr(unsafe.Pointer(&settings))) // get_Settings
			if settings != 0 {
				comCall(settings, 18, 0) // put_IsZoomControlEnabled(FALSE) – kein Browser-Zoom-Popup
				comCall(settings, 10, 0) // put_IsStatusBarEnabled(FALSE)
			}
			comCall(controller, 4, 1) // put_IsVisible(TRUE)
			resizeWebView()
			comCall(webview, 5, uintptr(unsafe.Pointer(wvURL))) // Navigate
		}
		wvStartedController.Store(true)
		report(nil)
		return 0
	})
	envDone := newHandler(func(this, hr, env uintptr) uintptr {
		hr = uintptr(uint32(hr))
		if hr != 0 || env == 0 {
			report(errors.New("WebView2-Umgebung konnte nicht erstellt werden (0x" + strconv.FormatUint(uint64(hr), 16) + ")"))
			pDestroyWindow.Call(wvHwnd)
			return 0
		}
		comCall(env, 1)                         // AddRef
		comCall(env, 3, wvHwnd, controllerDone) // CreateCoreWebView2Controller
		return 0
	})
	udf, _ := syscall.UTF16PtrFromString(userDataDir)
	if hr, _, _ := wvCreateEnvInternal.Call(1, 0, uintptr(unsafe.Pointer(udf)), 0, envDone); uint32(hr) != 0 {
		report(errors.New("WebView2 konnte nicht gestartet werden (0x" + strconv.FormatUint(uint64(hr), 16) + ")"))
		pDestroyWindow.Call(hwnd)
	}
	// Sicherheitsnetz: meldet sich WebView2 nicht, Fenster schliessen und auf Edge ausweichen.
	go func() {
		time.Sleep(20 * time.Second)
		if !wvStartedController.Load() && wvActive.Load() {
			pPostMessageW.Call(hwnd, appClose, 0, 0)
		}
	}()

	var m msgT
	for {
		r, _, _ := pGetMessageW.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(r) <= 0 {
			break
		}
		pTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
		pDispatchMessageW.Call(uintptr(unsafe.Pointer(&m)))
	}
	report(errors.New("Fenster wurde vor dem Start geschlossen"))
}
