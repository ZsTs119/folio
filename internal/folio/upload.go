package folio

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

type upload struct {
	ID, UID, Key, Multi, Digest, Name, Folder, State, Asset string
	Bytes, Chunk                                            int64
}

func (t upload) count() int            { return int((t.Bytes + t.Chunk - 1) / t.Chunk) }
func (t upload) chunkSize(n int) int64 { return min(t.Chunk, t.Bytes-int64(n-1)*t.Chunk) }

const uploadCols = "id,user_id,object_key,multipart_id,digest,name,folder_id,state,coalesce(asset_id,''),bytes,part_size"

func (t *upload) scan(row pgx.Row) error {
	return row.Scan(&t.ID, &t.UID, &t.Key, &t.Multi, &t.Digest, &t.Name, &t.Folder, &t.State, &t.Asset, &t.Bytes, &t.Chunk)
}
func (s *Server) getUpload(r *http.Request, u user) (upload, error) {
	var t upload
	e := t.scan(s.DB.QueryRow(r.Context(), "select "+uploadCols+" from folio_uploads where id=$1 and user_id=$2", param(r, "id"), u.ID))
	return t, e
}
func (t upload) info(direct bool) M {
	return M{"id": t.ID, "state": t.State, "asset": t.Asset, "name": t.Name, "folder": t.Folder, "size": t.Bytes, "chunkSize": t.Chunk, "count": t.count(), "direct": direct}
}

var shaRX = regexp.MustCompile("^[a-f0-9]{64}$")

func (s *Server) start(w http.ResponseWriter, r *http.Request, u user) error {
	var in struct {
		Name, Digest, Folder, Relative, Mode string
		Bytes                                int64
	}
	if e := read(r, &in); e != nil {
		return e
	}
	if in.Mode != "" && in.Mode != "keep" {
		return bad("无效的上传方式")
	}
	if !shaRX.MatchString(in.Digest) || in.Bytes < 1 || in.Bytes > s.C.MaxBytes || !validName(in.Name) {
		return bad("请检查文件名、大小和校验值")
	}
	ctx := r.Context()
	var result M
	var folder string
	e := txDo(ctx, s.DB, func(tx pgx.Tx) error {
		var e error
		folder, e = ensureFolders(ctx, tx, u.ID, in.Folder, in.Relative)
		if e != nil {
			return e
		}
		var t upload
		e = t.scan(tx.QueryRow(ctx, "select "+uploadCols+` from folio_uploads where user_id=$1 and folder_id=$2 and name=$3 and digest=$4 and bytes=$5 and state='open' order by touched_at desc limit 1`, u.ID, folder, in.Name, in.Digest, in.Bytes))
		if e == nil {
			result = t.info(s.directAllowed(r))
			return nil
		}
		if e != pgx.ErrNoRows {
			return e
		}
		var existing, id, existingFolder string
		e = tx.QueryRow(ctx, `select id,name,coalesce(folder_id,'') from folio_assets where digest=$1 and trashed_at is null order by (coalesce(folder_id,'')=$2) desc limit 1`, in.Digest, folder).Scan(&id, &existing, &existingFolder)
		if e != nil && e != pgx.ErrNoRows {
			return e
		}
		next, e := uniqueName(ctx, tx, folder, in.Name, false)
		if e != nil {
			return e
		}
		if id != "" && in.Mode != "keep" {
			p, err := trail(ctx, tx, existingFolder)
			if err != nil {
				return err
			}
			result = M{"conflict": "same", "existing": id, "existingName": existing, "path": p, "next": next, "folder": folder}
			return nil
		}
		if next != in.Name && in.Mode != "keep" {
			result = M{"conflict": "name", "next": next, "folder": folder}
			return nil
		}
		if id != "" {
			var matches bool
			if e = tx.QueryRow(ctx, "select bytes=$1 from folio_blobs where digest=$2", in.Bytes, in.Digest).Scan(&matches); e != nil || !matches {
				return bad("校验与原件不一致")
			}
			id = randomID()
			if e = createAsset(ctx, tx, id, folder, next, in.Digest, u.ID); e != nil {
				return e
			}
			result = M{"state": "done", "asset": id, "name": next, "reused": true}
			return nil
		}
		var active int
		if e = tx.QueryRow(ctx, "select count(*) from folio_uploads where user_id=$1 and state='open'", u.ID).Scan(&active); e != nil {
			return e
		}
		if active >= 64 {
			return bad("请先完成或取消其它上传任务")
		}
		return nil
	})
	if e != nil {
		return e
	}
	if result != nil {
		return ok(w, result)
	}
	id := randomID()
	t := upload{ID: id, UID: u.ID, Digest: in.Digest, Folder: folder, Name: in.Name, Key: "originals/" + id[:2] + "/" + id, State: "open", Bytes: in.Bytes, Chunk: 16 << 20}
	if t.Multi, e = s.Objects.Start(ctx, t.Key); e != nil {
		return e
	}
	_, e = s.DB.Exec(ctx, `insert into folio_uploads(id,user_id,object_key,multipart_id,digest,name,folder_id,bytes,part_size,mode) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, id, u.ID, t.Key, t.Multi, t.Digest, t.Name, t.Folder, t.Bytes, t.Chunk, in.Mode)
	if e != nil {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer cancel()
		_ = s.Objects.Abort(cleanup, t)
		return e
	}
	return ok(w, t.info(s.directAllowed(r)))
}
func createAsset(ctx context.Context, tx pgx.Tx, id, folder, name, digest, uid string) error {
	if _, e := tx.Exec(ctx, "insert into folio_assets(id,folder_id,name,digest,owner_id) values($1,nullif($2,''),$3,$4,$5)", id, folder, name, digest, uid); e != nil {
		return e
	}
	path, e := trail(ctx, tx, folder)
	if e != nil {
		return e
	}
	return audit(ctx, tx, uid, "upload", id, name, path)
}
func (s *Server) progress(w http.ResponseWriter, r *http.Request, u user) error {
	t, e := s.getUpload(r, u)
	if e != nil {
		return e
	}
	v := t.info(s.directAllowed(r))
	parts := []int{}
	if t.State == "open" {
		ps, e := s.Objects.parts(r.Context(), t)
		if e != nil {
			// A previous finalize call may already have assembled a complete object.
			if !s.Objects.assembled(r.Context(), t) {
				return e
			}
			for i := 1; i <= t.count(); i++ {
				parts = append(parts, i)
			}
		} else {
			for _, p := range ps {
				parts = append(parts, p.PartNumber)
			}
		}
	}
	v["parts"] = parts
	return ok(w, v)
}
func (s *Server) partCheck(r *http.Request, u user) (upload, int, error) {
	t, e := s.getUpload(r, u)
	if e != nil {
		return t, 0, e
	}
	n, _ := strconv.Atoi(param(r, "n"))
	if n < 1 || n > t.count() || t.State != "open" {
		return t, 0, bad("无效分片或上传已结束")
	}
	_, e = s.DB.Exec(r.Context(), "update folio_uploads set touched_at=now() where id=$1", t.ID)
	return t, n, e
}
func (s *Server) sign(w http.ResponseWriter, r *http.Request, u user) error {
	t, n, e := s.partCheck(r, u)
	if e != nil {
		return e
	}
	if !s.directAllowed(r) {
		return problem{409, "当前上传使用服务端中转"}
	}
	link, e := s.Objects.SignPart(t, n)
	if e != nil {
		return e
	}
	return ok(w, M{"url": link})
}
func (s *Server) part(w http.ResponseWriter, r *http.Request, u user) error {
	t, n, e := s.partCheck(r, u)
	if e != nil {
		return e
	}
	size := t.chunkSize(n)
	if r.ContentLength != size {
		return bad("分片长度不符")
	}
	if e = s.Objects.SavePart(r.Context(), t, n, http.MaxBytesReader(w, r.Body, size)); e != nil {
		return e
	}
	return ok(w, nil)
}
func (s *Server) cancel(w http.ResponseWriter, r *http.Request, u user) error {
	t, e := s.getUpload(r, u)
	if e != nil {
		return e
	}
	if e = s.dropUpload(r.Context(), t); e != nil {
		return e
	}
	return ok(w, nil)
}
func (s *Server) dropUpload(ctx context.Context, t upload) error {
	res, e := s.DB.Exec(ctx, "update folio_uploads set state='cancelled' where id=$1 and state='open'", t.ID)
	if e != nil || res.RowsAffected() == 0 {
		return e
	}
	return s.cleanupUpload(ctx, t)
}
func (s *Server) cleanupUpload(ctx context.Context, t upload) error {
	if e := s.Objects.Abort(ctx, t); e != nil {
		return e
	}
	if e := s.Objects.Delete(ctx, t.Key); e != nil {
		return e
	}
	_, e := s.DB.Exec(ctx, "delete from folio_uploads where id=$1 and state='cancelled'", t.ID)
	return e
}
func mediaType(name string, data []byte) (string, string) {
	ext := strings.ToLower(filepath.Ext(name))
	det := http.DetectContentType(data)
	switch ext {
	case ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".avif", ".heic", ".tif", ".tiff":
		if strings.HasPrefix(det, "image/") || ext == ".avif" || ext == ".heic" || ext == ".tif" || ext == ".tiff" {
			return "image", det
		}
	case ".mp4", ".mov", ".webm", ".mkv", ".m4v", ".avi":
		return "video", det
	case ".wav", ".m4a", ".aac", ".ogg", ".mp3", ".flac", ".opus":
		return "audio", det
	case ".pdf":
		if det == "application/pdf" {
			return "pdf", det
		}
	case ".zip":
		if det == "application/zip" {
			return "zip", det
		}
	case ".txt", ".srt", ".md", ".vtt", ".json", ".csv", ".log", ".yaml", ".yml":
		return "text", "text/plain"
	case ".doc", ".docx", ".ppt", ".pptx", ".xls", ".xlsx", ".pages", ".key":
		return "office", det
	}
	return "other", "application/octet-stream"
}
func (s *Server) finish(w http.ResponseWriter, r *http.Request, u user) error {
	ctx := r.Context()
	t, e := s.getUpload(r, u)
	if e != nil {
		return e
	}
	if t.State == "done" {
		return ok(w, t.info(s.directAllowed(r)))
	}
	if t.State != "open" {
		return bad("上传已取消")
	}
	select {
	case s.heavy <- struct{}{}:
		defer func() { <-s.heavy }()
	case <-ctx.Done():
		return ctx.Err()
	}
	if e = s.Objects.Complete(ctx, t); e != nil {
		return e
	}
	// Recompute against assembled bytes before trusting a client digest or allowing downloads.
	f, e := s.Objects.Open(ctx, t.Key, "")
	if e != nil {
		return e
	}
	h := sha256.New()
	rd := io.TeeReader(io.LimitReader(f, t.Bytes+1), h)
	head, e := io.ReadAll(io.LimitReader(rd, 512))
	if e != nil {
		f.Close()
		return e
	}
	n, e := io.Copy(io.Discard, rd)
	closeErr := f.Close()
	if e != nil {
		return e
	}
	if closeErr != nil {
		return closeErr
	}
	if n+int64(len(head)) != t.Bytes || hex.EncodeToString(h.Sum(nil)) != t.Digest {
		_ = s.dropUpload(ctx, t)
		return bad("文件校验失败，请重新选择")
	}
	kind, mime := mediaType(t.Name, head)
	e = txDo(ctx, s.DB, func(tx pgx.Tx) error {
		if e := t.scan(tx.QueryRow(ctx, "select "+uploadCols+" from folio_uploads where id=$1 for update", t.ID)); e != nil {
			return e
		}
		if t.State == "done" {
			return nil
		}
		if t.State != "open" {
			return bad("上传已取消")
		}
		if e := activeFolder(ctx, tx, t.Folder); e != nil {
			return e
		}
		var valid bool
		if e := tx.QueryRow(ctx, "select exists(select from folio_users where id=$1 and not disabled)", u.ID).Scan(&valid); e != nil || !valid {
			return denied
		}
		res, e := tx.Exec(ctx, `insert into folio_blobs(digest,object_key,bytes,mime,kind) values($1,$2,$3,$4,$5) on conflict(digest) do nothing`, t.Digest, t.Key, t.Bytes, mime, kind)
		if e != nil {
			return e
		}
		if res.RowsAffected() == 0 {
			if _, e = tx.Exec(ctx, "insert into folio_jobs(kind,target) values('remove',$1) on conflict do nothing", t.Key); e != nil {
				return e
			}
		} else {
			if _, e = tx.Exec(ctx, "insert into folio_jobs(kind,target) values('preview',$1) on conflict do nothing", t.Digest); e != nil {
				return e
			}
		}
		if t.Name, e = uniqueName(ctx, tx, t.Folder, t.Name, false); e != nil {
			return e
		}
		t.Asset = randomID()
		t.State = "done"
		if e = createAsset(ctx, tx, t.Asset, t.Folder, t.Name, t.Digest, u.ID); e != nil {
			return e
		}
		_, e = tx.Exec(ctx, "update folio_uploads set state='done',asset_id=$1,name=$2,touched_at=now() where id=$3", t.Asset, t.Name, t.ID)
		return e
	})
	if e != nil {
		return e
	}
	return ok(w, t.info(s.directAllowed(r)))
}
