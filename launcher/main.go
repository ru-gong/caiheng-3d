// Loopback-only viewer and native bridge. Build with launcher/build.py.
package main

import (
	"bufio"
	"crypto/sha256"
	_ "embed"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const probe = "/.caiheng-viewer"

var skipBrowser = flag.Bool("no-browser", false, "只启动本地服务")
var preferred = flag.Int("port", 8712, "首选本地端口，0 代表自动选择")
var devRoot = flag.String("dir", "", "开发时指定包含 index.html 的资源目录")

func rootDir() (string, error) {
	if *devRoot != "" {
		return filepath.Abs(*devRoot)
	}
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	dir := filepath.Dir(exe)
	if filepath.Base(dir) == "launcher" {
		dir = filepath.Dir(dir)
	}
	return dir, nil
}

func matches(addr, identity string) bool {
	client := http.Client{
		Transport:     &http.Transport{DisableKeepAlives: true},
		Timeout:       400 * time.Millisecond,
		CheckRedirect: func(req *http.Request, via []*http.Request) error { return http.ErrUseLastResponse },
	}
	resp, err := client.Head("http://" + addr + probe)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	return resp.StatusCode == 204 && resp.Header.Get("X-Caiheng-Viewer") == identity
}

func bind(p int, identity string) (net.Listener, string, error) {
	if p < 0 || p > 65535 {
		return nil, "", errors.New("端口编号应在 0 至 65535 之间")
	}
	for attempt := 0; attempt < 6; attempt++ {
		port := p + attempt
		if p == 0 || port > 65535 || attempt == 5 {
			port = 0
		}
		addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
		l, err := net.Listen("tcp4", addr)
		if err == nil {
			return l, l.Addr().String(), nil
		}
		if port == 0 {
			return nil, "", err
		}
		if matches(addr, identity) {
			return nil, addr, nil
		}
	}
	return nil, "", errors.New("没有找到可用的本机端口")
}

// Only explicitly listed browser resources are available over loopback.
//
//go:embed public-files.txt
var publicFiles string

var public = func() map[string]bool {
	m := make(map[string]bool)
	for _, name := range strings.Fields(publicFiles) {
		m[name] = true
	}
	return m
}()

func mimeFor(name string) string {
	if !fs.ValidPath(name) || strings.ContainsAny(name, "\\:") || strings.HasPrefix(name, ".") || strings.Contains(name, "/.") {
		return ""
	}
	ext := strings.ToLower(path.Ext(name))
	if !public[name] {
		return ""
	}
	switch ext {
	case ".html":
		return "text/html; charset=utf-8"
	case ".txt", "":
		return "text/plain; charset=utf-8"
	case ".step":
		return "application/step"
	case ".json":
		return "application/json"
	case ".svg":
		return "image/svg+xml"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".js", ".mjs":
		return "text/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".wasm":
		return "application/wasm"
	}
	return ""
}

func serve(root *os.Root, addr, identity string) http.Handler {
	parser := parserHandler(root, addr)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != addr {
			http.Error(w, "Local host only", http.StatusForbidden)
			return
		}
		if r.URL.Path == stepAPI {
			parser.ServeHTTP(w, r)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "Read only", http.StatusMethodNotAllowed)
			return
		}
		// Browser navigation can originate from another page. Never serve it model data.
		if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "none" && site != "same-origin" && r.URL.Path != "/" && r.URL.Path != "/index.html" {
			http.Error(w, "Same origin only", http.StatusForbidden)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		w.Header().Set("Cache-Control", "private, no-cache")
		if r.URL.Path == probe {
			w.Header().Set("X-Caiheng-Viewer", identity)
			w.WriteHeader(http.StatusNoContent)
			return
		}
		name := strings.TrimPrefix(r.URL.Path, "/")
		if name == "" {
			name = "index.html"
		}
		t := mimeFor(name)
		if t == "" {
			http.NotFound(w, r)
			return
		}
		f, err := root.Open(filepath.FromSlash(name))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer f.Close()
		stat, err := f.Stat()
		if err != nil || !stat.Mode().IsRegular() {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", t)
		w.Header().Set("ETag", fmt.Sprintf("\"%x-%x\"", stat.Size(), stat.ModTime().UnixNano()))
		http.ServeContent(w, r, name, stat.ModTime(), f)
	})
}

func open(url string) {
	fmt.Println(url)
	if *skipBrowser {
		return
	}
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("/usr/bin/open", url)
	case "windows":
		cmd = exec.Command(filepath.Join(os.Getenv("SystemRoot"), "System32", "rundll32.exe"), "url.dll,FileProtocolHandler", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	if err := cmd.Start(); err != nil {
		fmt.Println("请复制上方地址到浏览器。")
		return
	}
	go cmd.Wait()
}

func run() error {
	dir, err := rootDir()
	if err != nil {
		return err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer root.Close()
	for _, name := range []string{
		"index.html", "app.js", "assets/drive.step", "vendor/three/build/three.module.js",
		"vendor/occt/occt-import-js.js", "vendor/occt/occt-import-js.wasm",
		"vendor/three/examples/jsm/libs/draco/gltf/draco_decoder.js",
		"vendor/three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js",
		"vendor/three/examples/jsm/libs/draco/gltf/draco_decoder.wasm",
	} {
		fi, err := root.Stat(filepath.FromSlash(name))
		if err != nil || !fi.Mode().IsRegular() || fi.Size() == 0 {
			return fmt.Errorf("资源缺失 %s，请确认源码完整并在源码根目录运行 python3 tools/prepare.py（Windows 用 py -3 tools/prepare.py）", name)
		}
	}
	identity := fmt.Sprintf("%x", sha256.Sum256([]byte("caiheng-generic-v2.6\x00"+dir)))
	listener, addr, err := bind(*preferred, identity)
	if err != nil {
		return err
	}
	url := "http://" + addr + "/index.html"
	if listener == nil {
		fmt.Println("采衡 3D 已在运行")
		open(url)
		return nil
	}
	defer listener.Close()
	server := http.Server{Handler: serve(root, addr, identity), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 45 * time.Second, MaxHeaderBytes: 16384}
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(stop)
	go func() { <-stop; server.Close() }()
	// Let the OS load and verify only the local libraries while the user
	// chooses a file. This starts no document parser and never blocks serving.
	if helper := parserPath(root); helper != "" && *devRoot == "" {
		go warmReader(helper)
	}
	fmt.Println("采衡 3D  ·  本机离线查看器")
	fmt.Println("请保留本窗口，按 Ctrl+C 停止。浏览器没有自动打开时，请复制下方地址。")
	open(url)
	err = server.Serve(listener)
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}
func main() {
	flag.Parse()
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		if !*skipBrowser {
			fmt.Println("按回车关闭窗口。")
			bufio.NewReader(os.Stdin).ReadString('\n')
		}
		os.Exit(1)
	}
}
