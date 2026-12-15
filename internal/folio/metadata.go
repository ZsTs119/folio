package folio

import (
	"github.com/jackc/pgx/v5"
	"net/http"
)

type clip struct {
	Start int64  `json:"start"`
	End   int64  `json:"end"`
	Label string `json:"label"`
}
type metadata struct {
	Revision                                    int64
	Note, Title, Purpose, Limits, Sound, Source *string
	Clips                                       *[]clip
}

func (s *Server) metadata(w http.ResponseWriter, r *http.Request, u user) error {
	var in metadata
	if e := read(r, &in); e != nil {
		return e
	}
	for _, val := range []*string{in.Note, in.Title, in.Purpose, in.Limits, in.Sound, in.Source} {
		if val != nil && len(*val) > 4000 {
			return bad("请缩短说明文字")
		}
	}
	if in.Title != nil && len(*in.Title) > 400 || in.Source != nil && len(*in.Source) > 300 {
		return bad("请缩短画面描述或来源")
	}
	ctx, id := r.Context(), param(r, "id")
	e := txDo(ctx, s.DB, func(tx pgx.Tx) error {
		var rev, duration int64
		var kind, name string
		if e := tx.QueryRow(ctx, `select a.revision,b.duration_ms,b.kind,a.name from folio_assets a join folio_blobs b on b.digest=a.digest
   where a.id=$1 and a.trashed_at is null for update of a`, id).Scan(&rev, &duration, &kind, &name); e != nil {
			return e
		}
		if in.Revision != rev {
			return stale
		}
		if in.Clips != nil {
			if len(*in.Clips) > 100 {
				return bad("推荐片段过多")
			}
			for _, c := range *in.Clips {
				if kind != "video" && kind != "audio" || c.Start < 0 || c.Start >= c.End || c.End > duration || len(c.Label) > 300 {
					return bad("请核对片段起止时间与文件时长")
				}
			}
		}
		if _, e := tx.Exec(ctx, `update folio_assets set title=coalesce($2,title),note=coalesce($3,note),source=coalesce($4,source),
  purpose=coalesce($5,purpose),sound=coalesce($6,sound),limits=coalesce($7,limits),clips=coalesce($8,clips),updated_at=now() where id=$1`,
			id, in.Title, in.Note, in.Source, in.Purpose, in.Sound, in.Limits, in.Clips); e != nil {
			return e
		}
		return audit(ctx, tx, u.ID, "note", id, name, "素材说明")
	})
	if e != nil {
		return e
	}
	return s.asset(w, r, u)
}
func (s *Server) retryPreview(w http.ResponseWriter, r *http.Request, u user) error {
	ctx := r.Context()
	e := txDo(ctx, s.DB, func(tx pgx.Tx) error {
		var digest, name string
		if e := tx.QueryRow(ctx, `select a.digest,a.name from folio_assets a join folio_blobs b on a.digest=b.digest where a.id=$1 and a.trashed_at is null and b.state='failed'`, param(r, "id")).Scan(&digest, &name); e != nil {
			return e
		}
		if _, e := tx.Exec(ctx, "update folio_blobs set state='queued' where digest=$1", digest); e != nil {
			return e
		}
		if _, e := tx.Exec(ctx, "insert into folio_jobs(kind,target) values('preview',$1) on conflict do nothing", digest); e != nil {
			return e
		}
		return audit(ctx, tx, u.ID, "preview", param(r, "id"), name, "重新生成预览")
	})
	if e != nil {
		return e
	}
	return ok(w, nil)
}
