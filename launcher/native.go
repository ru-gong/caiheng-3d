package main

// The helper receives only the uploaded bytes, never a caller-supplied pathname.
// One request owns one child. Cancellation drops the child, including tessellation.
import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"hash"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const (
	stepAPI = "/.caiheng-step"
	maxStep = 640 << 20
)

func parserPath(root *os.Root) string { return geometryPath(root, "chstep") }
func geometryPath(root *os.Root, name string) string {
	if name != "chstep" && name != "chverify" {
		return ""
	}
	var file string
	switch runtime.GOOS {
	case "darwin":
		file = "native/macos/" + name
	case "linux":
		file = "native/linux/" + name
	case "windows":
		file = "native/windows/" + name + ".exe"
	default:
		return ""
	}
	info, err := root.Lstat(filepath.FromSlash(file))
	if err != nil || !info.Mode().IsRegular() || info.Size() == 0 {
		return ""
	}
	for _, dir := range []string{"native", filepath.Dir(file)} {
		entry, err := root.Lstat(dir)
		if err != nil || !entry.IsDir() {
			return ""
		}
	}
	abs, err := filepath.Abs(filepath.Join(root.Name(), filepath.FromSlash(file)))
	if err != nil {
		return ""
	}
	return abs
}

func warmReader(program string) {
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, program, "--version")
	prepare(cmd)
	cmd.Dir = filepath.Dir(program)
	_ = cmd.Run()
}

// stdin and stdout are copied by independent os/exec goroutines. Publish the
// digest only after reading exactly the announced body. The streaming reader
// drains stdin before its first successful frame. For older readers and early
// errors the caller can always fingerprint its own File snapshot instead.
type sourceReader struct {
	io.Reader
	h         hash.Hash
	remaining int64
	done      chan string
}

func fingerprint(in io.Reader, size int64) *sourceReader {
	return &sourceReader{Reader: in, h: sha256.New(), remaining: size, done: make(chan string, 1)}
}

func (s *sourceReader) Read(buf []byte) (int, error) {
	n, err := s.Reader.Read(buf)
	if n > 0 && s.remaining > 0 {
		_, _ = s.h.Write(buf[:n])
		s.remaining -= int64(n)
		if s.remaining == 0 {
			s.done <- hex.EncodeToString(s.h.Sum(nil))
		}
	}
	return n, err
}

type frameSink struct {
	source <-chan string
	w      http.ResponseWriter
	sent   bool
	total  int64
}

func (s *frameSink) Write(data []byte) (int, error) {
	s.total += int64(len(data))
	if s.total > 624<<20 {
		return 0, errors.New("payload exceeds limit")
	}
	if !s.sent {
		select {
		case sum := <-s.source:
			s.w.Header().Set("X-Caiheng-Source", sum)
		default:
		}
	}
	s.sent = true
	n, err := s.w.Write(data)
	if err == nil {
		_ = http.NewResponseController(s.w).Flush()
	}
	return n, err
}

// The verifier receives a bounded list of distinct occurrence ordinals, never a path.
func parseOrdinals(value string) ([]string, bool) {
	return parseMembers(value, 2, 2)
}
func parseMembers(value string, low, high int) ([]string, bool) {
	if len(value) > high*7 {
		return nil, false
	}
	seen := make(map[string]bool)
	fields := strings.Split(value, ",")
	if len(fields) < low || len(fields) > high {
		return nil, false
	}
	for _, v := range fields {
		if len(v) < 1 || len(v) > 6 || seen[v] {
			return nil, false
		}
		seen[v] = true
		n, err := strconv.Atoi(v)
		if err != nil || n < 0 || n >= 120000 || strconv.Itoa(n) != v {
			return nil, false
		}
	}
	return fields, true
}
func parserHandler(root *os.Root, addr string) http.Handler {
	program := parserPath(root)
	verifier := geometryPath(root, "chverify")
	slots := make(chan struct{}, 1)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		if program == "" {
			http.NotFound(w, r)
			return
		}
		if r.Host != addr || r.URL.RawQuery != "" || r.URL.Path != stepAPI || r.Header.Get("X-Caiheng-Step") != "1" {
			http.Error(w, "Local viewer only", http.StatusForbidden)
			return
		}
		if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" {
			http.Error(w, "Same origin only", http.StatusForbidden)
			return
		}
		if r.Method == http.MethodHead {
			if verifier != "" {
				w.Header().Set("X-Caiheng-Properties", "1")
				w.Header().Set("X-Caiheng-Pair", "1")
			}
			w.Header().Set("X-Caiheng-Step", "1")
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", "HEAD, POST")
			http.Error(w, "Not supported", http.StatusMethodNotAllowed)
			return
		}
		if r.Header.Get("Origin") != "http://"+addr {
			http.Error(w, "Local viewer only", http.StatusForbidden)
			return
		}
		if r.Header.Get("Content-Type") != "application/octet-stream" || r.Header.Get("Content-Encoding") != "" {
			http.Error(w, "STEP bytes only", http.StatusUnsupportedMediaType)
			return
		}
		if r.ContentLength <= 0 || r.ContentLength > maxStep {
			http.Error(w, "Input size", http.StatusRequestEntityTooLarge)
			return
		}
		args := []string{}
		switch r.Header.Get("X-Caiheng-Detail") {
		case "normal":
		case "robust":
			args = append(args, "--robust")
		case "robust-fine":
			args = append(args, "--robust", "--fine")
		case "fine":
			args = append(args, "--fine")
		case "full":
			args = append(args, "--full")
		case "full-fine":
			args = append(args, "--full", "--fine")
		default:
			http.Error(w, "Invalid mode", http.StatusBadRequest)
			return
		}
		if r.Header.Get("X-Caiheng-Early") == "1" {
			args = append(args, "--early")
		}
		if r.Header.Get("X-Caiheng-Preview") == "1" {
			args = append(args, "--preview")
		}
		if r.Header.Get("X-Caiheng-Light") == "1" {
			args = append(args, "--light")
		}
		executable := program
		duration := 25 * time.Minute
		pair := r.Header.Values("X-Caiheng-Pair")
		props := r.Header.Values("X-Caiheng-Properties")
		if len(props) > 0 {
			ids, ok := parseMembers(props[0], 1, 32)
			if !ok || len(pair) > 0 || len(props) != 1 || len(args) > 0 {
				http.Error(w, "Invalid members", http.StatusBadRequest)
				return
			}
			if verifier == "" {
				http.Error(w, "Properties unavailable", http.StatusNotImplemented)
				return
			}
			executable = verifier
			args = append([]string{"--properties"}, ids...)
			duration = 4 * time.Minute
			w.Header().Set("X-Caiheng-Properties", "1")
		}
		if len(pair) > 0 {
			ids, ok := parseOrdinals(pair[0])
			if len(pair) != 1 || len(args) != 0 || !ok {
				http.Error(w, "Invalid selection", http.StatusBadRequest)
				return
			}
			if verifier == "" {
				http.Error(w, "Pair verification unavailable", http.StatusNotImplemented)
				return
			}
			executable = verifier
			args = ids
			duration = 4 * time.Minute
			w.Header().Set("X-Caiheng-Pair", "1")
		}
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
		case <-time.After(1200 * time.Millisecond):
			http.Error(w, "Busy", http.StatusServiceUnavailable)
			return
		case <-r.Context().Done():
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), duration)
		defer cancel()
		cmd := exec.CommandContext(ctx, executable, args...)
		prepare(cmd)
		cmd.Dir = filepath.Dir(executable)
		cmd.WaitDelay = 2 * time.Second
		in := http.MaxBytesReader(w, r.Body, maxStep)
		defer in.Close()
		source := fingerprint(in, r.ContentLength)
		cmd.Stdin = source
		// The writer may receive an early format error from a child that
		// has stopped reading. Avoid an implicit drain racing with cmd.Stdin.
		_ = http.NewResponseController(w).EnableFullDuplex()
		sink := &frameSink{w: w, source: source.done}
		cmd.Stdout = sink
		cmd.Stderr = io.Discard
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("X-Caiheng-Step", "1")
		if err := cmd.Run(); err != nil && !sink.sent && ctx.Err() == nil {
			http.Error(w, "Local parser unavailable", http.StatusBadGateway)
		}
	})
}
