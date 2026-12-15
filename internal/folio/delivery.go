package folio

import (
	"archive/zip"
	"context"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"path"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/ZsTs119/patchx-note-matter/internal/store"
	"github.com/jackc/pgx/v5"
)

func attachment(name string) string {
	return mime.FormatMediaType("attachment", map[string]string{"filename": name})
}
func (s *Server) getFile(ctx context.Context, id string, u user, original bool) (store.AssetObjectRow, error) {
	a, e := s.Q.AssetObject(ctx, id)
	if e != nil {
		return a, e
	}
	if a.Deleted && (u.Role != "admin" || original) {
		return a, missing
	}
	if original && a.Blocked && u.Role != "admin" {
		return a, problem{403, "此文件禁止使用，仅允许预览"}
	}
	return a, nil
}
func (s *Server) logDownload(ctx context.Context, u user, a store.AssetObjectRow) error {
	return s.Q.Audit(ctx, store.AuditParams{UserID: u.ID, Action: "download", ObjectID: a.ID, Name: a.Name, Detail: "请求下载"})
}
func (s *Server) download(w http.ResponseWriter, r *http.Request, u user) error {
	ctx := r.Context()
	a, e := s.getFile(ctx, param(r, "id"), u, true)
	if e != nil {
		return e
	}
	out := Base + "/assets/" + a.ID + "/original"
	if s.directAllowed(r) {
		out, e = s.Objects.SignedGet(a.ObjectKey, attachment(a.Name))
		if e != nil {
			return e
		}
		if e = s.logDownload(ctx, u, a); e != nil {
			return e
		}
	}
	return ok(w, M{"url": out, "bytes": a.Bytes, "name": a.Name})
}
func (s *Server) original(w http.ResponseWriter, r *http.Request, u user) error {
	a, e := s.getFile(r.Context(), param(r, "id"), u, true)
	if e != nil {
		return e
	}
	if e = s.logDownload(r.Context(), u, a); e != nil {
		return e
	}
	w.Header().Set("Content-Disposition", attachment(a.Name))
	return s.stream(w, r, a.ObjectKey, "application/octet-stream", a.Bytes)
}

func (s *Server) view(w http.ResponseWriter, r *http.Request, u user) error {
	a, e := s.getFile(r.Context(), param(r, "id"), u, false)
	if e != nil {
		return e
	}
	key := param(r, "variant")
	restricted := a.Blocked && u.Role != "admin"
	if key == "excerpt" && a.Kind == "text" {
		// Only a fragment is available to the restricted viewer. Never serve the source.
		f, err := s.Objects.Open(r.Context(), a.ObjectKey, "")
		if err != nil {
			return err
		}
		defer f.Close()
		data, err := io.ReadAll(io.LimitReader(f, 4096))
		if err != nil {
			return err
		}
		chars := []rune(strings.ToValidUTF8(string(data), "�"))
		return ok(w, M{"text": string(chars[:min(240, len(chars)/2)]), "truncated": true, "restricted": true})
	}
	if key == "source" {
		if restricted {
			return denied
		}
		switch a.Kind {
		case "image":
			if !strings.HasPrefix(a.Mime, "image/") {
				return missing
			}
		case "pdf":
			a.Mime = "application/pdf"
		case "text":
			f, err := s.Objects.Open(r.Context(), a.ObjectKey, "")
			if err != nil {
				return err
			}
			defer f.Close()
			data, err := io.ReadAll(io.LimitReader(f, 2<<20))
			if err != nil {
				return err
			}
			return ok(w, M{"text": strings.ToValidUTF8(string(data), "�"), "truncated": int64(len(data)) < a.Bytes})
		default:
			return missing
		}
		return s.stream(w, r, a.ObjectKey, a.Mime, a.Bytes)
	}
	if restricted && key == "preview" && a.Kind == "image" {
		key = "medium"
	}
	if key != "preview" && key != "thumb" && key != "medium" && key != "peaks" {
		return missing
	}
	v, e := s.Q.Variant(r.Context(), store.VariantParams{Digest: a.Digest, Variant: key})
	if e != nil {
		return e
	}
	return s.stream(w, r, v.ObjectKey, v.Mime, v.Bytes)
}
func byteRange(header string, total int64) (int64, int64, error) {
	if header == "" {
		return 0, total - 1, nil
	}
	left, right, found := strings.Cut(strings.TrimPrefix(header, "bytes="), "-")
	fail := problem{416, "无效的读取范围"}
	if !strings.HasPrefix(header, "bytes=") || !found || total <= 0 {
		return 0, 0, fail
	}
	if left == "" {
		n, e := strconv.ParseInt(right, 10, 64)
		if e != nil || n <= 0 {
			return 0, 0, fail
		}
		return max(0, total-n), total - 1, nil
	}
	first, e := strconv.ParseInt(left, 10, 64)
	if e != nil || first < 0 || first >= total {
		return 0, 0, fail
	}
	last := total - 1
	if right != "" {
		n, e := strconv.ParseInt(right, 10, 64)
		if e != nil || n < first {
			return 0, 0, fail
		}
		last = min(n, last)
	}
	return first, last, nil
}
func (s *Server) stream(w http.ResponseWriter, r *http.Request, key, m string, n int64) error {
	if s.Objects.client == nil {
		f, e := os.Open(s.Objects.path(key))
		if e != nil {
			return missing
		}
		defer f.Close()
		st, e := f.Stat()
		if e != nil {
			return e
		}
		w.Header().Set("Content-Type", m)
		http.ServeContent(w, r, "", st.ModTime(), f)
		return nil
	}
	h := r.Header.Get("Range")
	start, end, e := byteRange(h, n)
	if e != nil {
		w.Header().Set("Content-Range", fmt.Sprintf("bytes */%d", n))
		return e
	}
	interval := ""
	code := 200
	if h != "" {
		interval = fmt.Sprintf("bytes=%d-%d", start, end)
		code = 206
	}
	f, e := s.Objects.Open(r.Context(), key, interval)
	if e != nil {
		return e
	}
	defer f.Close()
	w.Header().Set("Content-Type", m)
	w.Header().Set("Accept-Ranges", "bytes")
	if code == 206 {
		w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, n))
	}
	w.Header().Set("Content-Length", strconv.FormatInt(end-start+1, 10))
	w.WriteHeader(code)
	if _, e = io.CopyN(w, f, end-start+1); e != nil {
		panic(http.ErrAbortHandler)
	}
	return nil
}

// Hand native downloads to the browser without buffering gigabytes in a browser Blob.
// A ticket is one-shot, bound to the requesting session, and never grants access by itself.
type bundleTicket struct {
	session string
	expires time.Time
	request bundleRequest
}
type bundleQueue struct {
	mu      sync.Mutex
	tickets map[string]bundleTicket
}

func (q *bundleQueue) save(session string, request bundleRequest) (string, error) {
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.tickets == nil {
		q.tickets = make(map[string]bundleTicket)
	}
	now := time.Now()
	for k, t := range q.tickets {
		if !t.expires.After(now) {
			delete(q.tickets, k)
		}
	}
	if len(q.tickets) >= 512 {
		return "", problem{429, "下载任务繁忙，请稍后重试"}
	}
	key := randomID()
	q.tickets[key] = bundleTicket{session, now.Add(90 * time.Second), request}
	return key, nil
}
func (q *bundleQueue) take(key, session string) (bundleRequest, error) {
	q.mu.Lock()
	defer q.mu.Unlock()
	t, ok := q.tickets[key]
	if !ok || session != t.session || session == "" {
		return bundleRequest{}, missing
	}
	delete(q.tickets, key)
	if !t.expires.After(time.Now()) {
		return bundleRequest{}, problem{410, "下载已过期，请重新选择"}
	}
	return t.request, nil
}
func (s *Server) bundleAssets(ctx context.Context, u user, request bundleRequest) ([]packageFile, error) {
	if len(request.IDs) == 0 || len(request.IDs) > 100 {
		return nil, bad("每批最多下载 100 项")
	}
	files, e := s.packageFiles(ctx, u, request)
	if e != nil {
		return nil, e
	}
	if len(files) != len(request.IDs) {
		return nil, missing
	}
	var size int64
	for _, v := range files {
		if v.Restricted {
			return nil, denied
		}
		size += v.Bytes
		if size > packLimit {
			return nil, bad("打包总量超过 10 GiB，请分批下载")
		}
	}
	return files, nil
}
func (s *Server) prepareBundle(w http.ResponseWriter, r *http.Request, u user) error {
	var in bundleRequest
	if e := read(r, &in); e != nil {
		return e
	}
	if _, e := s.bundleAssets(r.Context(), u, in); e != nil {
		return e
	}
	ticket, e := s.downloads.save(sessionKey(r), in)
	if e != nil {
		return e
	}
	return ok(w, M{"url": Base + "/bundles/" + ticket})
}
func (s *Server) takeBundle(w http.ResponseWriter, r *http.Request, u user) error {
	request, e := s.downloads.take(param(r, "ticket"), sessionKey(r))
	if e != nil {
		return e
	}
	return s.streamBundle(w, r, u, request)
}
func (s *Server) bundle(w http.ResponseWriter, r *http.Request, u user) error {
	var in bundleRequest
	if e := read(r, &in); e != nil {
		return e
	}
	return s.streamBundle(w, r, u, in)
}
func (s *Server) streamBundle(w http.ResponseWriter, r *http.Request, u user, request bundleRequest) error {
	select {
	case s.heavy <- struct{}{}:
		defer func() { <-s.heavy }()
	default:
		return problem{429, "下载任务繁忙，请稍后再试"}
	}
	ctx := r.Context()
	list, e := s.bundleAssets(ctx, u, request)
	if e != nil {
		return e
	}
	if e := pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		for _, a := range list {
			if e := audit(ctx, tx, u.ID, "download", a.ID, a.Name, "请求打包"); e != nil {
				return e
			}
		}
		return nil
	}); e != nil {
		return e
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", attachment("Folio.zip"))
	w.WriteHeader(http.StatusOK)
	z := zip.NewWriter(w)
	names := map[string]bool{}
	for _, a := range list {
		object, err := s.getFile(ctx, a.ID, u, true)
		if err != nil || object.Name != a.Name {
			panic(http.ErrAbortHandler)
		}
		n := archiveName(a)
		dir, name := path.Split(n)
		for j := 2; names[strings.ToLower(n)]; j++ {
			n = dir + fmt.Sprintf("(%d) %s", j, name)
		}
		names[strings.ToLower(n)] = true
		part, e := z.CreateHeader(&zip.FileHeader{Name: n, Method: zip.Store})
		if e != nil {
			panic(http.ErrAbortHandler)
		}
		f, e := s.Objects.Open(ctx, object.ObjectKey, "")
		if e != nil {
			panic(http.ErrAbortHandler)
		}
		_, e = io.CopyN(part, f, a.Bytes)
		f.Close()
		if e != nil {
			panic(http.ErrAbortHandler)
		}
	}
	if e = z.Close(); e != nil {
		panic(http.ErrAbortHandler)
	}
	return nil
}

// Support read-only ZIP indexing with bounded random access. No paths are extracted.
type rangedFile struct {
	ctx    context.Context
	o      *Objects
	key    string
	size   int64
	budget int64
	calls  int
}

func (f *rangedFile) ReadAt(buf []byte, off int64) (int, error) {
	if off < 0 || off >= f.size {
		return 0, io.EOF
	}
	n := min(int64(len(buf)), f.size-off)
	f.budget -= n
	f.calls++
	if f.budget < 0 || f.calls > 512 {
		return 0, bad("压缩包目录过大")
	}
	rd, e := f.o.Open(f.ctx, f.key, fmt.Sprintf("bytes=%d-%d", off, off+n-1))
	if e != nil {
		return 0, e
	}
	defer rd.Close()
	if f.o.client == nil {
		if _, e = rd.(io.Seeker).Seek(off, io.SeekStart); e != nil {
			return 0, e
		}
	}
	m, e := io.ReadFull(rd, buf[:n])
	if e == nil && m < len(buf) {
		e = io.EOF
	}
	return m, e
}

var textExt = regexp.MustCompile(`(?i)\.(txt|srt|vtt|json|md|csv|log|ya?ml)$`)

func (s *Server) archive(w http.ResponseWriter, r *http.Request, u user) error {
	a, e := s.getFile(r.Context(), param(r, "id"), u, false)
	if e != nil {
		return e
	}
	if a.Deleted {
		return missing
	}
	restricted := a.Blocked && u.Role != "admin"
	if restricted && r.URL.Query().Get("index") != "" {
		return denied
	}
	if a.Kind != "zip" {
		return bad("需要 ZIP 文件")
	}
	f := &rangedFile{r.Context(), s.Objects, a.ObjectKey, a.Bytes, 8 << 20, 0}
	zr, e := zip.NewReader(f, a.Bytes)
	if e != nil || len(zr.File) > 2000 {
		return bad("此压缩包不支持在线预览")
	}
	list := []M{}
	target := r.URL.Query().Get("index")
	for i, child := range zr.File {
		if child.FileInfo().IsDir() || !child.Mode().IsRegular() || !utf8.ValidString(child.Name) || strings.HasPrefix(child.Name, "/") || strings.Contains(child.Name, "\\") || child.Name == ".." || child.Name == "." || path.Clean(child.Name) != child.Name || strings.HasPrefix(child.Name, "../") {
			continue
		}
		safe := !restricted && textExt.MatchString(child.Name) && child.UncompressedSize64 <= 1<<20 && child.Flags&1 == 0
		if target == strconv.Itoa(i) {
			if !safe {
				return bad("仅支持预览 1 MB 以内的文本")
			}
			rd, err := child.Open()
			if err != nil {
				return bad("无法读取文件")
			}
			defer rd.Close()
			data, err := io.ReadAll(io.LimitReader(rd, (1<<20)+1))
			if err != nil || len(data) > 1<<20 || !utf8.Valid(data) {
				return bad("文本过大或编码不支持")
			}
			return ok(w, M{"text": string(data)})
		}
		list = append(list, M{"name": child.Name, "bytes": child.UncompressedSize64, "index": i, "readable": safe})
	}
	if target != "" {
		return missing
	}
	return ok(w, list)
}
