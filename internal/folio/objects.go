package folio

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/volcengine/ve-tos-golang-sdk/v2/tos"
	"github.com/volcengine/ve-tos-golang-sdk/v2/tos/enum"
)

// Keys are opaque, never derived from filenames, paths, tags or user input.
type Objects struct {
	client               *tos.ClientV2
	internalReader       objectReader
	retryInternalAt      atomic.Int64
	bucket, prefix, base string
	direct               bool
}

func NewObjects(c Config) (*Objects, error) {
	t := c.TOS
	o := &Objects{bucket: t.Bucket, prefix: t.Prefix, base: filepath.Join(c.Work, "objects"), direct: t.Direct && t.Bucket != ""}
	if t.Bucket != "" {
		common := []tos.ClientOption{
			tos.WithRegion(t.Region),
			tos.WithCredentials(tos.NewStaticCredentials(t.ID, t.Secret)),
			tos.WithSocketTimeout(90*time.Second, 90*time.Second),
			tos.WithRequestTimeout(40 * time.Minute),
		}
		cli, e := tos.NewClientV2(t.Endpoint, append(common, tos.WithConnectionTimeout(10*time.Second))...)
		if e != nil {
			return nil, errors.New("invalid TOS settings")
		}
		o.client = cli
		if c.Schema == "folio_test" && os.Getenv("FOLIO_TOS_INTERNAL_READ") == "1" {
			if endpoint := internalEndpoint(t.Region, t.Endpoint); endpoint != "" {
				reader, err := tos.NewClientV2(endpoint, append(common, tos.WithConnectionTimeout(3*time.Second), tos.WithMaxRetryCount(0))...)
				if err != nil {
					return nil, errors.New("invalid TOS read configuration")
				}
				o.internalReader = reader
			}
		}
	}
	return o, nil
}

var objectRX = regexp.MustCompile(`^(originals|previews|thumbnails|waveforms|avatars|temporary)/[a-zA-Z0-9/_-]+(\.[a-z0-9]+)?$`)

func (o *Objects) key(k string) string {
	if !objectRX.MatchString(k) {
		panic("invalid object path")
	}
	return o.prefix + k
}
func (o *Objects) path(k string) string { return filepath.Join(o.base, filepath.FromSlash(o.key(k))) }

func (o *Objects) Put(ctx context.Context, key, src, mime string) error {
	f, e := os.Open(src)
	if e != nil {
		return e
	}
	defer f.Close()
	info, e := f.Stat()
	if e != nil {
		return e
	}
	if o.client == nil {
		return writeFile(o.path(key), f, info.Size())
	}
	_, e = o.client.PutObjectV2(ctx, &tos.PutObjectV2Input{PutObjectBasicInput: tos.PutObjectBasicInput{Bucket: o.bucket, Key: o.key(key), ContentLength: info.Size(), ContentType: mime, ACL: enum.ACLPrivate}, Content: f})
	return e
}
func writeFile(path string, src io.Reader, size int64) error {
	if e := os.MkdirAll(filepath.Dir(path), 0700); e != nil {
		return e
	}
	f, e := os.CreateTemp(filepath.Dir(path), ".pending-")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	n, e := io.Copy(f, io.LimitReader(src, size+1))
	ce := f.Close()
	if e != nil {
		return e
	}
	if ce != nil {
		return ce
	}
	if n != size {
		return bad("分片大小不匹配")
	}
	return os.Rename(f.Name(), path)
}
func (o *Objects) Open(ctx context.Context, key, interval string) (io.ReadCloser, error) {
	if o.client == nil {
		return os.Open(o.path(key))
	}
	return o.openRemote(ctx, o.client, key, interval)
}

// The internal address is server-only. Signatures given to the browser always
// come from client, which remains bound to the configured public endpoint.
type objectReader interface {
	GetObjectV2(context.Context, *tos.GetObjectV2Input) (*tos.GetObjectV2Output, error)
}

var regionCode = regexp.MustCompile("^[a-z0-9-]+$")

func internalEndpoint(region, endpoint string) string {
	if !regionCode.MatchString(region) || endpoint != "https://tos-"+region+".volces.com" {
		return ""
	}
	return "https://tos-" + region + ".ivolces.com"
}

func (o *Objects) openRemote(ctx context.Context, public objectReader, key, interval string) (io.ReadCloser, error) {
	input := tos.GetObjectV2Input{Bucket: o.bucket, Key: o.key(key), Range: interval}
	if o.internalReader != nil && time.Now().Unix() >= o.retryInternalAt.Load() {
		// Retry only before returning a stream. Never splice bytes from different reads.
		primary := input
		res, err := o.internalReader.GetObjectV2(ctx, &primary)
		if err == nil {
			return res.Content, nil
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		var se *tos.TosServerError
		if errors.As(err, &se) && se.StatusCode < 500 && se.StatusCode != 408 && se.StatusCode != 429 {
			return nil, err
		}
		o.retryInternalAt.Store(time.Now().Add(time.Minute).Unix())
	}
	res, e := public.GetObjectV2(ctx, &input)
	if e != nil {
		return nil, e
	}
	return res.Content, nil
}
func (o *Objects) Delete(ctx context.Context, key string) error {
	if o.client == nil {
		e := os.Remove(o.path(key))
		if os.IsNotExist(e) {
			return nil
		}
		return e
	}
	_, e := o.client.DeleteObjectV2(ctx, &tos.DeleteObjectV2Input{Bucket: o.bucket, Key: o.key(key)})
	return e
}
func (o *Objects) Start(ctx context.Context, k string) (string, error) {
	if o.client == nil {
		return "local", os.MkdirAll(o.path(k)+".chunks", 0700)
	}
	res, e := o.client.CreateMultipartUploadV2(ctx, &tos.CreateMultipartUploadV2Input{Bucket: o.bucket, Key: o.key(k), ContentType: "application/octet-stream", ACL: enum.ACLPrivate})
	if e != nil {
		return "", e
	}
	return res.UploadID, nil
}
func (o *Objects) SignPart(t upload, n int) (string, error) {
	if !o.direct {
		return "", nil
	}
	p, e := o.client.PreSignedURL(&tos.PreSignedURLInput{Bucket: o.bucket, Key: o.key(t.Key), HTTPMethod: enum.HttpMethodPut, Query: map[string]string{"uploadId": t.Multi, "partNumber": strconv.Itoa(n)}, Expires: 900})
	if e != nil {
		return "", e
	}
	return p.SignedUrl, nil
}
func (o *Objects) SignedGet(key, disposition string) (string, error) {
	p, e := o.client.PreSignedURL(&tos.PreSignedURLInput{Bucket: o.bucket, Key: o.key(key), HTTPMethod: enum.HttpMethodGet, Query: map[string]string{"response-content-disposition": disposition, "response-content-type": "application/octet-stream"}, Expires: 90})
	if e != nil {
		return "", e
	}
	return p.SignedUrl, nil
}
func (o *Objects) SavePart(ctx context.Context, t upload, n int, src io.Reader) error {
	size := t.chunkSize(n)
	if o.client == nil {
		return writeFile(o.path(t.Key)+".chunks/"+strconv.Itoa(n), src, size)
	}
	_, e := o.client.UploadPartV2(ctx, &tos.UploadPartV2Input{UploadPartBasicInput: tos.UploadPartBasicInput{Bucket: o.bucket, Key: o.key(t.Key), UploadID: t.Multi, PartNumber: n}, ContentLength: size, Content: src})
	return e
}
func (o *Objects) parts(ctx context.Context, t upload) ([]tos.UploadedPartV2, error) {
	out := []tos.UploadedPartV2{}
	if o.client == nil {
		for i := 1; i <= t.count(); i++ {
			if fi, e := os.Stat(o.path(t.Key) + ".chunks/" + strconv.Itoa(i)); e == nil && fi.Size() == t.chunkSize(i) {
				out = append(out, tos.UploadedPartV2{PartNumber: i, Size: fi.Size()})
			}
		}
		return out, nil
	}
	marker := 0
	for {
		p, e := o.client.ListParts(ctx, &tos.ListPartsInput{Bucket: o.bucket, Key: o.key(t.Key), UploadID: t.Multi, MaxParts: 1000, PartNumberMarker: marker})
		if e != nil {
			return nil, e
		}
		for _, part := range p.Parts {
			if part.PartNumber > 0 && part.PartNumber <= t.count() && part.Size == t.chunkSize(part.PartNumber) {
				out = append(out, part)
			}
		}
		if !p.IsTruncated {
			break
		}
		if p.NextPartNumberMarker <= marker || p.NextPartNumberMarker > 10000 {
			return nil, bad("分片列表无效")
		}
		marker = p.NextPartNumberMarker
	}
	return out, nil
}
func (o *Objects) Complete(ctx context.Context, t upload) error {
	if o.client != nil {
		if p, e := o.client.HeadObjectV2(ctx, &tos.HeadObjectV2Input{Bucket: o.bucket, Key: o.key(t.Key)}); e == nil && p.ContentLength == t.Bytes {
			return nil
		}
	} else if f, e := os.Stat(o.path(t.Key)); e == nil && f.Size() == t.Bytes {
		return nil
	}
	parts, e := o.parts(ctx, t)
	if e != nil {
		return e
	}
	if len(parts) != t.count() {
		return bad("分片尚未传完，请重试")
	}
	if o.client != nil {
		_, e = o.client.CompleteMultipartUploadV2(ctx, &tos.CompleteMultipartUploadV2Input{Bucket: o.bucket, Key: o.key(t.Key), UploadID: t.Multi, Parts: parts, ForbidOverwrite: true})
		return e
	}
	f, e := os.CreateTemp(filepath.Dir(o.path(t.Key)), ".join-")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	for i := 1; i <= t.count(); i++ {
		p, err := os.Open(o.path(t.Key) + ".chunks/" + strconv.Itoa(i))
		if err != nil {
			f.Close()
			return err
		}
		_, err = io.Copy(f, p)
		p.Close()
		if err != nil {
			f.Close()
			return err
		}
	}
	if e = f.Close(); e != nil {
		return e
	}
	if e = os.Rename(f.Name(), o.path(t.Key)); e != nil {
		return e
	}
	return os.RemoveAll(o.path(t.Key) + ".chunks")
}
func (o *Objects) Abort(ctx context.Context, t upload) error {
	if o.client == nil {
		return os.RemoveAll(o.path(t.Key) + ".chunks")
	}
	_, e := o.client.AbortMultipartUpload(ctx, &tos.AbortMultipartUploadInput{Bucket: o.bucket, Key: o.key(t.Key), UploadID: t.Multi})
	var se *tos.TosServerError
	if errors.As(e, &se) && se.StatusCode == 404 {
		return nil
	}
	return e
}

// Check only aggregate flags. Never log policies, credentials, hostnames or signed links.
func (o *Objects) Probe(ctx context.Context, origins []string) error {
	if o.client == nil {
		return errors.New("TOS not configured")
	}
	acl, e := o.client.GetBucketACL(ctx, &tos.GetBucketACLInput{Bucket: o.bucket})
	if e == nil {
		external := false
		for _, g := range acl.Grants {
			if g.GranteeV2.Type == enum.GranteeGroup {
				external = true
			}
		}
		fmt.Println("bucket group grant", external)
	} else {
		fmt.Println("bucket acl", classOf(e))
	}
	policy, e := o.client.GetBucketPolicyV2(ctx, &tos.GetBucketPolicyV2Input{Bucket: o.bucket})
	if e != nil {
		fmt.Println("bucket policy", classOf(e))
	} else {
		fmt.Println("policy present", len(policy.Policy) > 0, "contains Folio prefix", strings.Contains(policy.Policy, "folio/"))
	}
	cors, e := o.client.GetBucketCORS(ctx, &tos.GetBucketCORSInput{Bucket: o.bucket})
	if e != nil {
		var se *tos.TosServerError
		if errors.As(e, &se) && regexp.MustCompile("^[A-Za-z0-9]{1,72}$").MatchString(se.Code) {
			fmt.Println("cors", classOf(e), se.Code)
		} else {
			fmt.Println("cors", classOf(e))
		}
	} else {
		fmt.Println("cors total rules", len(cors.CORSRules), "matches approved rule", len(cors.CORSRules) == 1 && matchesTestRule(cors.CORSRules[0]))
		for i, origin := range origins {
			put := false
			for _, r := range cors.CORSRules {
				allow := false
				for _, a := range r.AllowedOrigin {
					if a == "*" || a == origin {
						allow = true
					}
				}
				if allow {
					for _, m := range r.AllowedMethod {
						if m == "PUT" || m == "*" {
							put = true
						}
					}
				}
			}
			fmt.Println("origin", i, "cors PUT", put)
		}
	}
	return nil
}
func classOf(e error) string {
	var se *tos.TosServerError
	if errors.As(e, &se) {
		return http.StatusText(se.StatusCode)
	}
	return "unavailable"
}

func (o *Objects) assembled(ctx context.Context, t upload) bool {
	if o.client == nil {
		a, e := os.Stat(o.path(t.Key))
		return e == nil && a.Size() == t.Bytes
	}
	p, e := o.client.HeadObjectV2(ctx, &tos.HeadObjectV2Input{Bucket: o.bucket, Key: o.key(t.Key)})
	return e == nil && p.ContentLength == t.Bytes
}
