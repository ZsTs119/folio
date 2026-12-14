package folio

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/volcengine/ve-tos-golang-sdk/v2/tos"
)

func TestDirectOrigins(t *testing.T) {
	// A rollout can momentarily have the old config. Hard restrictions apply throughout.
	c := Config{Schema: "folio_test", Secure: true, Origins: append([]string{testUploadOrigin}, previousUploadOrigins[:]...)}
	s := &Server{C: c, Objects: &Objects{direct: true}}
	for _, v := range []struct {
		host, origin string
		allow        bool
	}{
		{"note-test.patch-x.cn", testUploadOrigin, true},
		{"note-test.patch-x.cn:443", testUploadOrigin, true},
		{"NOTE-TEST.PATCH-X.CN", "", true},
		{"note-test.patch-x.cn:18673", previousUploadOrigins[0], false},
		{"folio-test.patch-x.cn", previousUploadOrigins[1], false},
		{"folio-test.patch-x.cn", "", false},
		{"note-test.patch-x.cn", previousUploadOrigins[1], false},
		{"note-test.patch-x.cn", testUploadOrigin + "/folio/", false},
		{"note-test.patch-x.cn", "null", false},
		{"note-test.patch-x.cn.invalid", "", false},
		{"other.patch-x.cn", testUploadOrigin, false},
	} {
		req := httptest.NewRequest("POST", "https://"+v.host+Base+"/uploads", nil)
		req.Header.Set("Origin", v.origin)
		req.Header.Set("X-Forwarded-Host", "note-test.patch-x.cn")
		if s.directAllowed(req) != v.allow {
			t.Errorf("unexpected routing %q %q", v.host, v.origin)
		}
	}
	req := httptest.NewRequest("POST", testUploadOrigin+Base+"/uploads", nil)
	s.C.Origins = previousUploadOrigins[:]
	if s.directAllowed(req) {
		t.Fatal("origin not in configuration")
	}
	s.C.Origins = []string{testUploadOrigin}
	s.C.Secure = false
	if s.directAllowed(req) {
		t.Fatal("insecure test profile")
	}
	s.C.Secure = true
	s.Objects.direct = false
	if s.directAllowed(req) {
		t.Fatal("disabled direct upload")
	}
}

func TestCORSReplacementGuard(t *testing.T) {
	current := testCORSRule()
	if len(current.AllowedOrigin) != 1 || current.AllowedOrigin[0] != "https://note-test.patch-x.cn" || len(current.AllowedMethod) != 1 || current.AllowedMethod[0] != "PUT" {
		t.Fatal("unexpected desired policy")
	}
	previous := testCORSRule()
	previous.AllowedOrigin = []string{previousUploadOrigins[1], previousUploadOrigins[0]}
	denied := &tos.TosServerError{}
	denied.StatusCode = 403
	absent := &tos.TosServerError{}
	absent.StatusCode = 404
	absent.Code = "NoSuchCORSConfiguration"
	for _, v := range []struct {
		name                     string
		rules                    []tos.CorsRule
		err                      error
		migrating, write, refuse bool
	}{
		{"new bucket", nil, absent, false, true, false},
		{"migration on absent policy", nil, absent, true, false, true},
		{"missing rights", nil, denied, true, false, true},
		{"timeout", nil, errors.New("timeout"), true, false, true},
		{"empty response", nil, nil, true, false, true},
		{"previous during init", []tos.CorsRule{previous}, nil, false, false, true},
		{"known previous", []tos.CorsRule{previous}, nil, true, true, false},
		{"idempotent", []tos.CorsRule{current}, nil, true, false, false},
		{"additional policy", []tos.CorsRule{previous, current}, nil, true, false, true},
	} {
		write, err := pendingCORS(v.rules, v.err, v.migrating)
		if write != v.write || (err != nil) != v.refuse {
			t.Errorf("%s got write=%v error=%v", v.name, write, err)
		}
	}
	for _, alter := range []func(*tos.CorsRule){
		func(r *tos.CorsRule) { r.AllowedMethod = []string{"PUT", "GET"} },
		func(r *tos.CorsRule) { r.AllowedOrigin = []string{"*"} },
		func(r *tos.CorsRule) { r.AllowedHeader = []string{"*"} },
		func(r *tos.CorsRule) { r.ExposeHeader = nil },
		func(r *tos.CorsRule) { r.MaxAgeSeconds++ },
		func(r *tos.CorsRule) { r.ResponseVary = false },
	} {
		rule := previous
		alter(&rule)
		if write, err := pendingCORS([]tos.CorsRule{rule}, nil, true); write || err == nil {
			t.Fatal("unknown policy would be replaced")
		}
	}
}

func TestRoutedHome(t *testing.T) {
	web := t.TempDir()
	if err := os.WriteFile(filepath.Join(web, "index.html"), []byte("Folio"), 0600); err != nil {
		t.Fatal(err)
	}
	s := &Server{C: Config{Web: web, Secure: true, Origins: []string{testUploadOrigin}}}
	handler := s.Handler()
	// Caddy strips /folio on page requests; API requests keep the complete path.
	for _, method := range []string{"GET", "HEAD"} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest(method, testUploadOrigin+"/", nil))
		if w.Code != http.StatusOK || w.Header().Get("Content-Length") != "5" || (method == "HEAD" && w.Body.Len() != 0) {
			t.Fatal("page failed", method, w.Code)
		}
		if !strings.Contains(w.Header().Get("Content-Security-Policy"), "https://*.volces.com") {
			t.Fatal("TOS connections unavailable")
		}
	}
	for _, origin := range previousUploadOrigins {
		req := httptest.NewRequest("POST", testUploadOrigin+Base+"/login", nil)
		req.Header.Set("X-Folio", "1")
		req.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != http.StatusForbidden {
			t.Fatal("legacy origin still accepted", w.Code)
		}
	}
}
