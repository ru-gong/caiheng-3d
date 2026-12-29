// Offline integration checks. Run from launcher/ after building the reader.
// go test -race .
package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"runtime"
	"testing"
)

func TestFingerprint(t *testing.T) {
	b := bytes.Repeat([]byte("ABC-三维-0123456789"), 17325)
	in := fingerprint(bytes.NewReader(b), int64(len(b)))
	if _, e := io.CopyN(io.Discard, in, 45); e != nil {
		t.Fatal(e)
	}
	select {
	case <-in.done:
		t.Fatal("premature publication")
	default:
	}
	if _, e := io.Copy(io.Discard, in); e != nil {
		t.Fatal(e)
	}
	sum := sha256.Sum256(b)
	if got := <-in.done; got != hex.EncodeToString(sum[:]) {
		t.Fatal("wrong source")
	}
}

func TestPrivateResources(t *testing.T) {
	for _, s := range []string{"launcher/main.go", "native/macos/chstep", "native/windows/libTKDE.dll", "tests/a.mjs", "a/../file.js", "/unlisted.glb", "other.stp", "x/inner.js", ".a.css"} {
		if mimeFor(s) != "" {
			t.Error("unexpected route", s)
		}
	}
	for _, s := range []string{"vendor/licenses/occt79.txt", "vendor/licenses/llvm-mingw.txt", "vendor/licenses/delabella.txt", "index.html", "creo-guide.html", "quality-guide.html", "step-metadata-worker.js", "assets/drive.step"} {
		if mimeFor(s) == "" {
			t.Error("missing route", s)
		}
	}
}

func TestPublicResources(t *testing.T) {
	for name := range public {
		if mimeFor(name) == "" {
			t.Errorf("unrecognized public resource %s", name)
		}
	}
	expected := map[string]string{
		"assets/brand.svg":                "image/svg+xml",
		"assets/sample.jpg":               "image/jpeg",
		"vendor/manifest.json":            "application/json",
		"vendor/occt/occt-import-js.wasm": "application/wasm",
		"assets/drive.step":               "application/step",
		"launcher/LICENSE-Go.txt":         "text/plain; charset=utf-8",
		"app.js":                          "text/javascript; charset=utf-8",
		"app.css":                         "text/css; charset=utf-8",
		"assets/other.glb":                "",
		"assets/other.json":               "",
		"assets/other.jpg":                "",
		"vendor/other.js":                 "",
		"local-review.js":                 "",
		"unlisted.css":                    "",
		"other.html":                      "",
		"native/linux/chstep":             "",
	}
	for name, want := range expected {
		if got := mimeFor(name); got != want {
			t.Errorf("resource %s: got %q, want %q", name, got, want)
		}
	}
}

func TestStep(t *testing.T) {
	if runtime.GOOS != "darwin" && runtime.GOOS != "windows" && runtime.GOOS != "linux" {
		t.Skip("Desktop binary needed")
	}
	root, e := os.OpenRoot("..")
	if e != nil {
		t.Fatal(e)
	}
	defer root.Close()
	if parserPath(root) == "" {
		t.Skip("Build the reader first")
	}
	addr := "127.0.0.1:8619"
	base := "http://" + addr
	h := parserHandler(root, addr)
	f, e := os.ReadFile("../assets/drive.step")
	if e != nil {
		t.Fatal(e)
	}
	request := func(body []byte, change func(*http.Request)) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, base+stepAPI, bytes.NewReader(body))
		r.Header.Set("Origin", base)
		r.Header.Set("Content-Type", "application/octet-stream")
		r.Header.Set("X-Caiheng-Step", "1")
		r.Header.Set("Sec-Fetch-Site", "same-origin")
		r.Header.Set("X-Caiheng-Detail", "normal")
		if change != nil {
			change(r)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	for _, v := range []string{"", "1,1", "2,01", "-1,2", "000,234", "1", "0, 1", "1,2,3", "120000,3", "1,2.4", "x,1"} {
		if got := request(f, func(r *http.Request) { r.Header.Set("X-Caiheng-Pair", v) }); got.Code != 400 {
			t.Fatalf("expected rejection %q %d", v, got.Code)
		}
	}
	if geometryPath(root, "chverify") != "" {
		for _, value := range []string{"", "-1", "00", "+1", "120000", "0,0", "1,2,1", "4,", "1234567", "0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32"} {
			if got := request(f, func(r *http.Request) { r.Header.Set("X-Caiheng-Properties", value) }); got.Code != 400 {
				t.Fatal(value, got.Code)
			}
		}
		if got := request(f, func(r *http.Request) {
			r.Header.Set("X-Caiheng-Properties", "0,1")
			r.Header.Set("X-Caiheng-Pair", "0,1")
		}); got.Code != 400 {
			t.Fatal(got.Code)
		}
		props := request(f, func(r *http.Request) { r.Header.Set("X-Caiheng-Properties", "1,0") })
		var measurements struct {
			Items []struct {
				Id           int
				Area, Volume float64
			}
		}
		if props.Code != 200 || props.Header().Get("X-Caiheng-Properties") != "1" || json.Unmarshal(props.Body.Bytes(), &measurements) != nil || len(measurements.Items) != 2 || measurements.Items[0].Id != 1 || measurements.Items[1].Id != 0 || math.Abs(measurements.Items[1].Volume-236384.61872) > .01 || math.Abs(measurements.Items[0].Area-20151.58) > .1 {
			t.Fatalf("wrong properties response: %d %s", props.Code, props.Body.String())
		}
		got := request(f, func(r *http.Request) { r.Header.Set("X-Caiheng-Pair", "0,1") })
		ref := sha256.Sum256(f)
		if got.Code != 200 || got.Header().Get("X-Caiheng-Pair") != "1" || got.Header().Get("X-Caiheng-Source") != hex.EncodeToString(ref[:]) {
			t.Fatalf("check %d %+v", got.Code, got.Header())
		}
		var result struct {
			Distance float64
			Count    int
			A        struct{ Volume float64 }
		}
		if json.Unmarshal(got.Body.Bytes(), &result) != nil || math.Abs(result.Distance-2) > 1e-6 || result.Count != 32 || math.Abs(result.A.Volume-236384.61872) > .01 {
			t.Fatalf("wrong pair: %+v", result)
		}
	}
	for _, c := range []struct {
		want   int
		change func(*http.Request)
	}{
		{204, func(r *http.Request) { r.Method = http.MethodHead }},
		{405, func(r *http.Request) { r.Method = http.MethodGet }},
		{403, func(r *http.Request) { r.Header.Del("Origin") }},
		{403, func(r *http.Request) { r.Header.Del("X-Caiheng-Step") }},
		{403, func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "cross-site") }},
		{403, func(r *http.Request) { r.Header.Set("Origin", "https://example.invalid") }},
		{403, func(r *http.Request) { r.URL.RawQuery = "trace=1" }},
		{403, func(r *http.Request) { r.Host = "localhost" }},
		{413, func(r *http.Request) { r.ContentLength = maxStep + 1 }},
		{413, func(r *http.Request) { r.ContentLength = -1 }},
		{415, func(r *http.Request) { r.Header.Set("Content-Type", "text/plain") }},
		{400, func(r *http.Request) { r.Header.Set("X-Caiheng-Detail", "unknown") }},
		{400, func(r *http.Request) { r.Header.Set("X-Caiheng-Pair", "0,1"); r.Header.Set("X-Caiheng-Preview", "1") }},
		{400, func(r *http.Request) { r.Header.Set("X-Caiheng-Pair", "0,1"); r.Header.Add("X-Caiheng-Pair", "0,3") }},
	} {
		if got := request(f, c.change); got.Code != c.want {
			t.Errorf("got %d want %d", got.Code, c.want)
		}
	}
	for _, c := range []struct {
		b              []byte
		preview, valid bool
	}{
		{f, true, true}, {f[:len(f)-80], false, false}, {[]byte("bad input"), false, false}, {f, false, true},
	} {
		rec := request(c.b, func(r *http.Request) {
			if c.preview {
				r.Header.Set("X-Caiheng-Preview", "1")
			}
		})
		if rec.Code != 200 {
			t.Fatal("output", rec.Code)
		}
		sum := sha256.Sum256(c.b)
		hdr := rec.Result().Header
		if c.valid && hdr.Get("X-Caiheng-Source") != hex.EncodeToString(sum[:]) {
			t.Fatal("no digest")
		}
		frames := map[uint32]int{}
		p := rec.Body.Bytes()
		for len(p) > 0 {
			if len(p) < 12 || binary.LittleEndian.Uint32(p) != 0x32534843 {
				t.Fatal("header")
			}
			kind := binary.LittleEndian.Uint32(p[4:])
			n := binary.LittleEndian.Uint32(p[8:])
			if int(n) > len(p)-12 {
				t.Fatal("payload")
			}
			frames[kind]++
			p = p[12+n:]
		}
		if c.valid {
			if frames[3] != 1 || frames[4] != 1 || frames[6] != 1 || frames[5] != 0 || (frames[2] > 0) != c.preview {
				t.Fatal("incomplete response", frames)
			}
		} else if frames[5] != 1 || frames[4] != 0 {
			t.Fatal("invalid input accepted", frames)
		}
	}
}
