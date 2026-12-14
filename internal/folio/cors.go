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

// Origins are exact. The temporary /folio/ site on the shared 443 origin
// continues to relay chunks. It must never request direct URLs in the browser.
var testUploadOrigins = [...]string{
	"https://note-test.patch-x.cn:18673",
	"https://folio-test.patch-x.cn",
}

func (s *Server) directAllowed(r *http.Request) bool {
	if !s.Objects.direct {
		return false
	}
	origin := "https://" + strings.ToLower(r.Host)
	if sent := r.Header.Get("Origin"); sent != "" && sent != origin {
		return false
	}
	if s.C.Schema == "folio_test" && !slices.Contains(testUploadOrigins[:], origin) {
		return false
	}
	return slices.Contains(s.C.Origins, origin)
}

func testCORSRule() tos.CorsRule {
	return tos.CorsRule{
		AllowedOrigin: slices.Clone(testUploadOrigins[:]),
		AllowedMethod: []string{"PUT"},
		AllowedHeader: []string{"content-type"},
		ExposeHeader:  []string{"ETag"},
		MaxAgeSeconds: 600,
		ResponseVary:  true,
	}
}
func matchesTestRule(v tos.CorsRule) bool {
	expected := testCORSRule()
	if len(v.AllowedOrigin) != len(expected.AllowedOrigin) {
		return false
	}
	for _, origin := range expected.AllowedOrigin {
		if !slices.Contains(v.AllowedOrigin, origin) {
			return false
		}
	}
	return slices.Equal(v.AllowedMethod, expected.AllowedMethod) && slices.EqualFunc(v.AllowedHeader, expected.AllowedHeader, strings.EqualFold) && slices.EqualFunc(v.ExposeHeader, expected.ExposeHeader, strings.EqualFold) && v.MaxAgeSeconds == expected.MaxAgeSeconds && v.ResponseVary
}

// Explicit one-time operation, deliberately absent from migration and release.
// Never issue a replacement if another rule now exists or if reading failed.
func (o *Objects) InitCORS(ctx context.Context, c Config) error {
	if o.client == nil || o.prefix != "folio/test/" || c.Schema != "folio_test" || !c.Secure {
		return errors.New("unexpected test scope")
	}
	for _, origin := range testUploadOrigins {
		if !slices.Contains(c.Origins, origin) {
			return errors.New("unexpected origin")
		}
	}
	current, err := o.client.GetBucketCORS(ctx, &tos.GetBucketCORSInput{Bucket: o.bucket})
	if err == nil {
		if slices.ContainsFunc(current.CORSRules, matchesTestRule) {
			fmt.Println("Folio PUT rule exists. No change.")
			return nil
		}
		return errors.New("existing policy must be preserved")
	}
	var se *tos.TosServerError
	if !errors.As(err, &se) || se.StatusCode != 404 || se.Code != "NoSuchCORSConfiguration" {
		return errors.New("unable to verify absent CORS policy")
	}
	_, err = o.client.PutBucketCORS(ctx, &tos.PutBucketCORSInput{Bucket: o.bucket, CORSRules: []tos.CorsRule{testCORSRule()}})
	if err != nil {
		return err
	}
	actual, err := o.client.GetBucketCORS(ctx, &tos.GetBucketCORSInput{Bucket: o.bucket})
	if err != nil {
		return err
	}
	if len(actual.CORSRules) != 1 || !matchesTestRule(actual.CORSRules[0]) {
		return errors.New("CORS verification failed")
	}
	fmt.Println("Verified one PUT rule limited to both approved origins")
	return nil
}
