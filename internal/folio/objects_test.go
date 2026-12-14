package folio

import (
	"context"
	"errors"
	"io"
	"net/url"
	"strings"
	"testing"

	"github.com/volcengine/ve-tos-golang-sdk/v2/tos"
)

type observedReader struct {
	calls int
	input tos.GetObjectV2Input
	err   error
}

func (r *observedReader) GetObjectV2(_ context.Context, input *tos.GetObjectV2Input) (*tos.GetObjectV2Output, error) {
	r.calls++
	r.input = *input
	if r.err != nil {
		return nil, r.err
	}
	return &tos.GetObjectV2Output{Content: io.NopCloser(strings.NewReader("sample"))}, nil
}

func TestInternalReadSelection(t *testing.T) {
	for _, tc := range []struct {
		name         string
		code         int
		failed       bool
		wantFallback bool
	}{
		{"ok", 0, false, false},
		{"network", 0, true, true},
		{"unavailable", 503, true, true},
		{"access denied", 403, true, false},
		{"missing", 404, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			internal, public := &observedReader{}, &observedReader{}
			if tc.code > 0 {
				e := &tos.TosServerError{}
				e.StatusCode = tc.code
				internal.err = e
			} else if tc.failed {
				internal.err = errors.New("network failure")
			}
			obj := Objects{bucket: "sample", prefix: "folio/test/", internalReader: internal}
			for i := 0; i < 2; i++ {
				rd, e := obj.openRemote(context.Background(), public, "originals/ab/item", "bytes=3-7")
				if rd != nil {
					rd.Close()
				}
				if (e != nil) != (tc.failed && !tc.wantFallback) {
					t.Fatal("wrong read result")
				}
			}
			if tc.wantFallback {
				if public.calls != 2 || internal.calls != 1 {
					t.Fatal("fallback or cooldown failed")
				}
				if public.input.Bucket != internal.input.Bucket || public.input.Range != "bytes=3-7" || public.input.Key != "folio/test/originals/ab/item" {
					t.Fatal("changed range or private object")
				}
			} else if public.calls != 0 || internal.calls != 2 {
				t.Fatal("unexpected fallback")
			}
		})
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	primary, public := &observedReader{err: context.Canceled}, &observedReader{}
	obj := Objects{internalReader: primary}
	if _, err := obj.openRemote(ctx, public, "originals/ab/item", ""); !errors.Is(err, context.Canceled) || public.calls != 0 {
		t.Fatal("canceled read retried")
	}
}

func TestBrowserSignaturesRemainPublic(t *testing.T) {
	t.Setenv("FOLIO_TOS_INTERNAL_READ", "1")
	c := Config{Schema: "folio_test", Secure: true}
	c.TOS.Region = "cn-beijing"
	c.TOS.Endpoint = "https://tos-cn-beijing.volces.com"
	c.TOS.Bucket = "sample-objects"
	c.TOS.Prefix = "folio/test/"
	c.TOS.Direct = true
	c.TOS.ID = randomID()
	c.TOS.Secret = randomID()
	obj, err := NewObjects(c)
	if err != nil || obj.internalReader == nil {
		t.Fatal("expected internal reader")
	}
	key := "originals/ab/placeholder"
	get, err := obj.SignedGet(key, "attachment")
	if err != nil {
		t.Fatal("cannot sign GET")
	}
	put, err := obj.SignPart(upload{Key: key, Multi: randomID()}, 1)
	if err != nil {
		t.Fatal("cannot sign PUT")
	}
	for _, link := range []string{get, put} {
		target, err := url.Parse(link)
		if err != nil || target.Scheme != "https" || target.Hostname() != "sample-objects.tos-cn-beijing.volces.com" || target.Path != "/folio/test/"+key {
			t.Fatal("unexpected public signature destination")
		}
	}
	if internalEndpoint(c.TOS.Region, c.TOS.Endpoint) != "https://tos-cn-beijing.ivolces.com" || internalEndpoint(c.TOS.Region, "https://custom.invalid") != "" || internalEndpoint("../foo", "https://tos-../foo.volces.com") != "" {
		t.Fatal("unsupported endpoint mapping")
	}
	c.Schema = "folio_prod"
	obj, err = NewObjects(c)
	if err != nil || obj.internalReader != nil {
		t.Fatal("test setting leaked to other environments")
	}
	c.Schema = "folio_test"
	t.Setenv("FOLIO_TOS_INTERNAL_READ", "0")
	obj, err = NewObjects(c)
	if err != nil || obj.internalReader != nil {
		t.Fatal("read switch ignored")
	}
}
