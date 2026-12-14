package folio

import (
	"net/http/httptest"
	"testing"
)

func TestDirectOrigins(t *testing.T) {
	c := Config{Schema: "folio_test", Secure: true, Origins: []string{"https://note-test.patch-x.cn:18673", "https://folio-test.patch-x.cn", "https://note-test.patch-x.cn"}}
	s := &Server{C: c, Objects: &Objects{direct: true}}
	for _, v := range []struct {
		host, origin string
		allow        bool
	}{
		{"note-test.patch-x.cn:18673", "https://note-test.patch-x.cn:18673", true},
		{"folio-test.patch-x.cn", "https://folio-test.patch-x.cn", true},
		{"folio-test.patch-x.cn", "", true},
		{"note-test.patch-x.cn", "https://note-test.patch-x.cn", false},
		{"note-test.patch-x.cn", "", false},
		{"note-test.patch-x.cn", "https://folio-test.patch-x.cn", false},
		{"folio-test.patch-x.cn", "https://note-test.patch-x.cn", false},
		{"any.patch-x.cn", "", false},
	} {
		req := httptest.NewRequest("POST", "https://"+v.host+Base+"/uploads", nil)
		req.Header.Set("Origin", v.origin)
		if s.directAllowed(req) != v.allow {
			t.Fatalf("wrong route %q %q", v.host, v.origin)
		}
	}
	rule := testCORSRule()
	if !matchesTestRule(rule) {
		t.Fatal("invalid test rule")
	}
	rule.AllowedMethod = append(rule.AllowedMethod, "GET")
	if matchesTestRule(rule) {
		t.Fatal("unexpected methods accepted")
	}
	rule = testCORSRule()
	rule.AllowedOrigin = append(rule.AllowedOrigin, "*")
	if matchesTestRule(rule) {
		t.Fatal("wildcard accepted")
	}
	s.Objects.direct = false
	req := httptest.NewRequest("POST", "https://folio-test.patch-x.cn"+Base+"/uploads", nil)
	if s.directAllowed(req) {
		t.Fatal("disabled direct upload")
	}
}
