package folio

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/volcengine/ve-tos-golang-sdk/v2/tos"
)

// CORS origins have no path. Caddy routes only /folio/ to this application.
const testUploadOrigin = "https://note-test.patch-x.cn"

// These values are used only to recognize the previous policy and to verify denial.
var previousUploadOrigins = [...]string{
	"https://note-test.patch-x.cn:18673",
	"https://folio-test.patch-x.cn",
}

func (s *Server) directAllowed(r *http.Request) bool {
	if !s.Objects.direct {
		return false
	}
	origin := "https://" + strings.TrimSuffix(strings.ToLower(r.Host), ":443")
	if sent := r.Header.Get("Origin"); sent != "" && sent != origin {
		return false
	}
	if s.C.Schema == "folio_test" && (!s.C.Secure || origin != testUploadOrigin) {
		return false
	}
	return slices.Contains(s.C.Origins, origin)
}

func testCORSRule() tos.CorsRule {
	return tos.CorsRule{
		AllowedOrigin: []string{testUploadOrigin},
		AllowedMethod: []string{"PUT"},
		AllowedHeader: []string{"content-type"},
		ExposeHeader:  []string{"ETag"},
		MaxAgeSeconds: 600,
		ResponseVary:  true,
	}
}

func matchesTestRule(v tos.CorsRule) bool {
	return matchesOrigins(v, []string{testUploadOrigin})
}

func matchesOrigins(v tos.CorsRule, origins []string) bool {
	expected := testCORSRule()
	if len(v.AllowedOrigin) != len(origins) {
		return false
	}
	for _, origin := range origins {
		if !slices.Contains(v.AllowedOrigin, origin) {
			return false
		}
	}
	return slices.Equal(v.AllowedMethod, expected.AllowedMethod) &&
		slices.EqualFunc(v.AllowedHeader, expected.AllowedHeader, strings.EqualFold) &&
		slices.EqualFunc(v.ExposeHeader, expected.ExposeHeader, strings.EqualFold) &&
		v.MaxAgeSeconds == expected.MaxAgeSeconds && v.ResponseVary
}

// The provider replaces the entire ruleset in a single write. Refuse to overwrite
// any unrelated or edited rule, even if our own rule is also present.
func pendingCORS(rules []tos.CorsRule, readErr error, migrate bool) (bool, error) {
	if readErr != nil {
		var se *tos.TosServerError
		if !migrate && errors.As(readErr, &se) && se.StatusCode == 404 && se.Code == "NoSuchCORSConfiguration" {
			return true, nil
		}
		return false, errors.New("cannot verify expected previous CORS policy")
	}
	if len(rules) == 1 {
		if matchesTestRule(rules[0]) {
			return false, nil
		}
		if migrate && matchesOrigins(rules[0], previousUploadOrigins[:]) {
			return true, nil
		}
	}
	return false, errors.New("unexpected CORS policy, refusing replacement")
}

// Neither the ordinary release nor a transfer mode switch can update bucket policy.
func (o *Objects) ConfigureTestCORS(ctx context.Context, c Config, migrate bool) error {
	if o.client == nil || o.prefix != "folio/test/" || c.Schema != "folio_test" || !c.Secure || !slices.Contains(c.Origins, testUploadOrigin) {
		return errors.New("unexpected Folio environment")
	}
	input := &tos.GetBucketCORSInput{Bucket: o.bucket}
	current, err := o.client.GetBucketCORS(ctx, input)
	var rules []tos.CorsRule
	if current != nil {
		rules = current.CORSRules
	}
	change, err := pendingCORS(rules, err, migrate)
	if err != nil {
		return err
	}
	if !change {
		fmt.Println("Folio shared origin PUT rule already verified")
		return nil
	}
	_, err = o.client.PutBucketCORS(ctx, &tos.PutBucketCORSInput{Bucket: o.bucket, CORSRules: []tos.CorsRule{testCORSRule()}})
	if err != nil {
		return err
	}
	actual, err := o.client.GetBucketCORS(ctx, input)
	if err != nil {
		return err
	}
	if len(actual.CORSRules) != 1 || !matchesTestRule(actual.CORSRules[0]) {
		return errors.New("CORS readback mismatch")
	}
	fmt.Println("Verified one PUT rule restricted to the shared HTTPS origin")
	return nil
}
