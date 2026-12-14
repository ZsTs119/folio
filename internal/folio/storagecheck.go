package folio

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"time"

	"github.com/volcengine/ve-tos-golang-sdk/v2/tos"
)

// CheckPrivate creates exactly one throwaway object in the test prefix, then
// verifies signed multipart PUT, anonymous denial, ranged reads and cleanup.
func (o *Objects) CheckPrivate(ctx context.Context, origins []string) (err error) {
	if o.client == nil || o.prefix != "folio/test/" || !slices.Contains(origins, testUploadOrigin) {
		return errors.New("not a Folio test profile")
	}
	id := randomID()
	data := bytes.Repeat([]byte("Folio private transport check\n"), 4096)
	k := "temporary/transport-" + id
	multi, e := o.Start(ctx, k)
	if e != nil {
		return fmt.Errorf("open: %w", e)
	}
	t := upload{Key: k, Multi: multi, Bytes: int64(len(data)), Chunk: 16 << 20}
	complete := false
	defer func() {
		if !complete {
			_ = o.Abort(ctx, t)
		}
		if e := o.Delete(ctx, k); e != nil {
			err = e
		}
	}()
	direct := o.direct
	o.direct = true
	defer func() { o.direct = direct }()
	sign, e := o.SignPart(t, 1)
	if e != nil {
		return e
	}
	h := http.Client{Timeout: time.Second * 35, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	var putOK bool
	// Probe the old hosts even after they have been removed from the app config.
	probes := append([]string{testUploadOrigin}, previousUploadOrigins[:]...)
	for i, origin := range probes {
		req, e := http.NewRequestWithContext(ctx, "OPTIONS", sign, nil)
		if e != nil {
			return e
		}
		req.Header.Set("Origin", origin)
		req.Header.Set("Access-Control-Request-Method", "PUT")
		req.Header.Set("Access-Control-Request-Headers", "content-type")
		res, e := h.Do(req)
		if e != nil {
			return e
		}
		res.Body.Close()
		expected := origin == testUploadOrigin
		allowed := res.StatusCode/100 == 2 && res.Header.Get("Access-Control-Allow-Origin") == origin
		fmt.Println("PUT preflight", i, res.StatusCode, allowed)
		if !expected {
			if res.Header.Get("Access-Control-Allow-Origin") != "" {
				return errors.New("unexpected unauthorized CORS response")
			}
			continue
		}
		req, e = http.NewRequestWithContext(ctx, "PUT", sign, bytes.NewReader(data))
		if e != nil {
			return e
		}
		req.Header.Set("Origin", origin)
		req.Header.Set("Content-Type", "application/octet-stream")
		res, e = h.Do(req)
		if e != nil {
			return e
		}
		res.Body.Close()
		putOK = res.StatusCode/100 == 2
		cors := res.Header.Get("Access-Control-Allow-Origin") == origin
		fmt.Println("signed part", i, res.StatusCode, "CORS", cors)
		if !putOK {
			return errors.New("part rejected")
		}
		if direct && (!allowed || !cors) {
			return errors.New("missing required CORS headers")
		}
	}
	if !putOK {
		return errors.New("no authorized upload origin configured")
	}
	// OPTIONS is read-only. Confirm the same origin has no other cross-origin method.
	for _, method := range []string{"GET", "POST", "DELETE", "HEAD"} {
		probe, err := http.NewRequestWithContext(ctx, http.MethodOptions, sign, nil)
		if err != nil {
			return err
		}
		probe.Header.Set("Origin", testUploadOrigin)
		probe.Header.Set("Access-Control-Request-Method", method)
		res, err := h.Do(probe)
		if err != nil {
			return err
		}
		res.Body.Close()
		if res.Header.Get("Access-Control-Allow-Origin") != "" {
			return errors.New("unexpected cross-origin method authorized")
		}
	}
	fmt.Println("non-PUT preflights not authorized")
	if e = o.Complete(ctx, t); e != nil {
		return e
	}
	complete = true
	link, e := o.SignedGet(k, attachment("test.bin"))
	if e != nil {
		return e
	}
	anon, e := url.Parse(link)
	if e != nil {
		return e
	}
	anon.RawQuery = ""
	req, e := http.NewRequestWithContext(ctx, "GET", anon.String(), nil)
	if e != nil {
		return e
	}
	res, e := h.Do(req)
	if e != nil {
		return e
	}
	res.Body.Close()
	fmt.Println("unsigned GET", res.StatusCode)
	if res.StatusCode != 403 && res.StatusCode != 404 {
		return errors.New("private storage cannot be established")
	}
	req, e = http.NewRequestWithContext(ctx, "GET", link, nil)
	if e != nil {
		return e
	}
	res, e = h.Do(req)
	if e != nil {
		return e
	}
	defer res.Body.Close()
	read, e := io.ReadAll(io.LimitReader(res.Body, t.Bytes+1))
	if e != nil {
		return e
	}
	if sha256.Sum256(read) != sha256.Sum256(data) {
		return errors.New("mismatched signed read")
	}
	if o.internalReader != nil {
		// Explicitly exercise the private reader. A successful fallback would hide a misconfiguration.
		obj, err := o.internalReader.GetObjectV2(ctx, &tos.GetObjectV2Input{Bucket: o.bucket, Key: o.key(k)})
		if err != nil {
			return err
		}
		payload, err := io.ReadAll(io.LimitReader(obj.Content, t.Bytes+1))
		obj.Content.Close()
		if err != nil || sha256.Sum256(payload) != sha256.Sum256(data) {
			return errors.New("internal read verification failed")
		}
		fmt.Println("internal GET SHA-256 verified")
	}
	r, e := o.Open(ctx, k, "bytes=3-16")
	if e != nil {
		return e
	}
	defer r.Close()
	read, e = io.ReadAll(io.LimitReader(r, 16))
	if e != nil || !bytes.Equal(read, data[3:17]) {
		return errors.New("range read failed")
	}
	fmt.Println("verified multipart, signed digest and ranged read")
	return nil
}
