package folio

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type upload struct {
	Plan                                                    uploadPlan
	ID, UID, Key, Multi, Digest, Name, Folder, State, Asset string
	Bytes, Chunk                                            int64
}

func (t upload) count() int            { return int((t.Bytes + t.Chunk - 1) / t.Chunk) }
func (t upload) chunkSize(n int) int64 { return min(t.Chunk, t.Bytes-int64(n-1)*t.Chunk) }

const uploadCols = "id,user_id,object_key,multipart_id,digest,name,folder_id,state,coalesce(asset_id,''),bytes,part_size,plan"

func (t *upload) scan(row pgx.Row) error {
	return row.Scan(&t.ID, &t.UID, &t.Key, &t.Multi, &t.Digest, &t.Name, &t.Folder, &t.State, &t.Asset, &t.Bytes, &t.Chunk, &t.Plan)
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
	var in uploadInput
	if e := read(r, &in); e != nil {
		return e
	}
	ctx := r.Context()
	var result M
	t := upload{ID: randomID(), UID: u.ID, Digest: in.Digest, Folder: in.Folder, Name: in.Name, State: "open", Bytes: in.Bytes, Chunk: 16 << 20}
	t.Key = "originals/" + t.ID[:2] + "/" + t.ID
	e := txDo(ctx, s.DB, func(tx pgx.Tx) error {
		var old upload
		var err error
		if in.ItemKey != "" {
			err = old.scan(tx.QueryRow(ctx, "select "+uploadCols+" from folio_uploads where user_id=$1 and item_key=$2 for update", u.ID, in.ItemKey))
		} else {
			err = old.scan(tx.QueryRow(ctx, "select "+uploadCols+` from folio_uploads where user_id=$1 and folder_id=$2 and name=$3 and digest=$4 and bytes=$5 and state='open' and item_key='' and coalesce(plan->'input'->>'relative','')=$6 order by touched_at desc limit 1 for update`, u.ID, in.Folder, in.Name, in.Digest, in.Bytes, in.Relative))
		}
		if err != nil && err != pgx.ErrNoRows {
			return err
		}
		if err == nil {
			if old.Digest != in.Digest || old.Bytes != in.Bytes || old.State == "cancelled" || old.Plan.Input.Name != "" && old.Plan.Input.Name != in.Name {
				return problem{409, "与原任务不符，请重新选择同一文件"}
			}
			if old.State == "done" {
				result = old.info(s.directAllowed(r))
				result["reused"] = old.Key == "reuse/"+old.ID
				return nil
			}
		}
		p, e := s.planOne(ctx, tx, in, true, nil)
		if e != nil {
			return e
		}
		if len(p.Missing) > 0 {
			return bad("请补充或调整：" + strings.Join(p.Missing, "、"))
		}
		// A confirmed name collision only authorizes numbering. If another
		// session has since inserted the digest, ask again before reusing it.
		if p.Conflict == "same" && in.Mode != "keep" {
			result = p.conflictInfo()
			if err == nil {
				result["id"] = old.ID
			}
			return nil
		}
		if p.Conflict != "same" && p.Input.Mode == "keep" {
			p.Input.Mode = "number"
		}
		t.Plan = p.uploadPlan
		// V1.0 stored the fully resolved destination before the first part.
		// Adopt only an exact, owner-scoped match after validating today's rules.
		if err == pgx.ErrNoRows && in.ItemKey != "" {
			dest, suffix, e := plannedFolder(ctx, tx, in)
			if e != nil {
				return e
			}
			if len(suffix) == 0 {
				err = old.scan(tx.QueryRow(ctx, "select "+uploadCols+` from folio_uploads where user_id=$1 and folder_id=$2 and name=$3 and digest=$4 and bytes=$5
             and item_key='' and state='open' and plan='{}'::jsonb order by touched_at desc limit 1 for update`, u.ID, dest, in.Name, in.Digest, in.Bytes))
				if err != nil && err != pgx.ErrNoRows {
					return err
				}
			}
		}
		if err == nil {
			old.Plan = t.Plan
			if _, e = tx.Exec(ctx, "update folio_uploads set plan=$2,folder_id=$3,item_key=$4,touched_at=now() where id=$1", old.ID, old.Plan, in.Folder, in.ItemKey); e != nil {
				return e
			}
			old.Folder = in.Folder
			result = old.info(s.directAllowed(r))
			return nil
		}
		if p.Conflict == "name" && in.Mode == "" {
			result = p.conflictInfo()
			return nil
		}
		if p.Existing != "" {
			var matches bool
			if e = tx.QueryRow(ctx, "select bytes=$1 from folio_blobs where digest=$2", in.Bytes, in.Digest).Scan(&matches); e != nil {
				return e
			}
			if !matches {
				return bad("校验与原件不一致")
			}
			t.State = "done"
			t.Asset = randomID()
			t.Name = p.Next
			t.Key = "reuse/" + t.ID
			if t.Folder, e = ensureFolders(ctx, tx, u.ID, in.Folder, in.Relative, in.Pending); e != nil {
				return e
			}
			if e = createAsset(ctx, tx, t); e != nil {
				return e
			}
			if in.ItemKey != "" {
				if e = saveUpload(ctx, tx, t); e != nil {
					return e
				}
			}
			result = t.info(s.directAllowed(r))
			result["reused"] = true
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
	if t.Multi, e = s.Objects.Start(ctx, t.Key); e != nil {
		return e
	}
	if e = saveUpload(ctx, s.DB, t); e != nil {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer cancel()
		_ = s.Objects.Abort(cleanup, t)
		var pg *pgconn.PgError
		if errors.As(e, &pg) && pg.Code == "23505" && in.ItemKey != "" {
			var old upload
			if old.scan(s.DB.QueryRow(ctx, "select "+uploadCols+" from folio_uploads where user_id=$1 and item_key=$2", u.ID, in.ItemKey)) == nil && old.Digest == t.Digest && old.Bytes == t.Bytes && old.Plan.Input.Name == in.Name {
				return ok(w, old.info(s.directAllowed(r)))
			}
		}
		return e
	}
	return ok(w, t.info(s.directAllowed(r)))
}
func saveUpload(ctx context.Context, db interface {
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
}, t upload) error {
	_, e := db.Exec(ctx, `insert into folio_uploads(id,user_id,object_key,multipart_id,digest,name,folder_id,bytes,part_size,mode,item_key,plan,state,asset_id)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,nullif($14,''))`, t.ID, t.UID, t.Key, t.Multi, t.Digest, t.Name, t.Folder, t.Bytes, t.Chunk, t.Plan.Input.Mode, t.Plan.Input.ItemKey, t.Plan, t.State, t.Asset)
	return e
}
func createAsset(ctx context.Context, tx pgx.Tx, t upload) error {
	in := t.Plan.Input
	code := sourceCode.FindString(in.Name)
	if code == "" {
		if e := tx.QueryRow(ctx, "select 'F-'||nextval('folio_asset_number')::text").Scan(&code); e != nil {
			return e
		}
	}
	if _, e := tx.Exec(ctx, `insert into folio_assets(id,folder_id,name,digest,owner_id,original_name,title,source,code,status)
 values($1,nullif($2,''),$3,$4,$5,$6,$7,$8,$9,$10)`, t.Asset, t.Folder, t.Name, t.Digest, t.UID, in.Name, in.Title, in.Source, code, t.Plan.Status); e != nil {
		return e
	}
	if _, e := tx.Exec(ctx, "insert into folio_asset_tags(asset_id,tag_id) select $1,k from unnest($2::text[]) k", t.Asset, in.Tags); e != nil {
		return e
	}
	location, e := trail(ctx, tx, t.Folder)
	if e != nil {
		return e
	}
	return audit(ctx, tx, t.UID, "upload", t.Asset, t.Name, location)
}

// Follow only the signed-in uploader's unfinished previews. This projection
// is independent of the page currently being browsed.
func (s *Server) uploadStates(w http.ResponseWriter, r *http.Request, u user) error {
	var request struct{ IDs []string }
	if e := read(r, &request); e != nil {
		return e
	}
	if len(request.IDs) == 0 || !uniqueIDs(request.IDs, 500) {
		return bad("请检查上传任务范围")
	}
	rows, e := s.DB.Query(r.Context(), `select a.id,b.state from folio_assets a join folio_blobs b on a.digest=b.digest
        where a.id=any($1::text[]) and a.owner_id=$2 and a.trashed_at is null`, request.IDs, u.ID)
	if e != nil {
		return e
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var id, state string
		if e = rows.Scan(&id, &state); e != nil {
			return e
		}
		out[id] = state
	}
	if e = rows.Err(); e != nil {
		return e
	}
	return ok(w, out)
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
		if (e != nil || len(ps) == 0) && s.Objects.assembled(r.Context(), t) {
			// A previous finalize may have assembled the bytes before a rule conflict.
			for i := 1; i <= t.count(); i++ {
				parts = append(parts, i)
			}
		} else if e != nil {
			return e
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
	var conflict M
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
		input := t.Plan.Input
		if input.Name == "" {
			// A V1.0 in-flight transfer has no stored plan. Do not rewrite its
			// name or infer missing facts. Require a fresh review if needed.
			input = uploadInput{Name: t.Name, Bytes: t.Bytes, Digest: t.Digest, Folder: t.Folder, Naming: "original"}
		}
		p, e := s.planOne(ctx, tx, input, true, nil)
		if e != nil {
			return e
		}
		if len(p.Missing) > 0 {
			return problem{409, "请重新整理：" + strings.Join(p.Missing, "、")}
		}
		if p.Conflict == "same" && input.Mode != "keep" {
			// The verified bytes are still private and resumable. Do not create
			// the directory or a second asset until the uploader opts in.
			conflict = p.conflictInfo()
			conflict["id"] = t.ID
			return nil
		}
		t.Plan = p.uploadPlan
		t.Name = p.Next
		if t.Folder, e = ensureFolders(ctx, tx, u.ID, input.Folder, input.Relative, input.Pending); e != nil {
			return e
		}
		if e = activeSession(ctx, tx, r, u); e != nil {
			return e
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
		t.Asset = randomID()
		t.State = "done"
		if e = createAsset(ctx, tx, t); e != nil {
			return e
		}
		_, e = tx.Exec(ctx, "update folio_uploads set state='done',asset_id=$1,name=$2,folder_id=$4,plan=$5,touched_at=now() where id=$3", t.Asset, t.Name, t.ID, t.Folder, t.Plan)
		return e
	})
	if e != nil {
		return e
	}
	if conflict != nil {
		return ok(w, conflict)
	}
	return ok(w, t.info(s.directAllowed(r)))
}
