package folio

import (
	"bytes"
	"compress/gzip"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestStaticGzip(t *testing.T) {
	web := t.TempDir()
	dir := filepath.Join(web, "assets")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	plain := bytes.Repeat([]byte("/* sample */\n"), 100)
	var packed bytes.Buffer
	zw := gzip.NewWriter(&packed)
	if _, err := zw.Write(plain); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"app.js", "app.css", "worker.mjs", "older.js", "icon.svg", "empty.css"} {
		target := filepath.Join(dir, name)
		if err := os.WriteFile(target, plain, 0600); err != nil {
			t.Fatal(err)
		}
		if name == "older.js" {
			continue
		}
		data := packed.Bytes()
		if name == "empty.css" {
			data = nil
		}
		if err := os.WriteFile(target+".gz", data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	s := Server{C: Config{Web: web}}
	h := s.Handler()
	for _, tc := range []struct {
		name, accept, part string
		gzip               bool
	}{
		{"app.js", "br, gzip, deflate", "", true},
		{"worker.mjs", "gzip", "", true},
		{"app.css", "GZIP;Q=0.2", "", true},
		{"app.js", "", "", false},
		{"app.js", "br", "", false},
		{"app.js", "gzip;q=0.0, *", "", false},
		{"app.js", "xgzip", "", false},
		{"app.js", "gzip;q=no", "", false},
		{"app.js", "gzip", "bytes=0-6", false},
		{"older.js", "gzip", "", false},
		{"empty.css", "gzip", "", false},
		{"icon.svg", "gzip", "", false},
	} {
		t.Run(tc.name+"-"+tc.accept+"-"+tc.part, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/folio/assets/"+tc.name, nil)
			r.Header.Set("Accept-Encoding", tc.accept)
			if tc.part != "" {
				r.Header.Set("Range", tc.part)
			}
			w := httptest.NewRecorder()
			h.ServeHTTP(w, r)
			code, want, encoding := http.StatusOK, plain, ""
			if tc.gzip {
				want, encoding = packed.Bytes(), "gzip"
				media := "text/javascript"
				if tc.name == "app.css" {
					media = "text/css"
				}
				if !strings.HasPrefix(w.Header().Get("Content-Type"), media) {
					t.Fatal("wrong MIME")
				}
			} else if tc.part != "" {
				code, want = http.StatusPartialContent, plain[:7]
			}
			if w.Code != code || w.Header().Get("Content-Encoding") != encoding || !bytes.Equal(w.Body.Bytes(), want) {
				t.Fatalf("code=%d encoding=%q length=%d", w.Code, w.Header().Get("Content-Encoding"), w.Body.Len())
			}
			if tc.name != "icon.svg" && w.Header().Get("Vary") != "Accept-Encoding" {
				t.Fatal("unkeyed representations")
			}
			if !strings.Contains(w.Header().Get("Cache-Control"), "immutable") {
				t.Fatal("immutable policy lost")
			}
		})
	}
}
