package folio

import (
	"context"
	"net/http"
	"path"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
)

type moveReceipt struct {
	ID       string `json:"id"`
	From     string `json:"from"`
	Name     string `json:"name"`
	To       string `json:"to"`
	Next     string `json:"next"`
	Revision int64  `json:"revision"`
}

// Undo is an ordinary authorized move with stronger preconditions. Resolve
// collisions per entry; never overwrite a newer change with a best guess.
func (s *Server) undoMoves(w http.ResponseWriter, r *http.Request, u user) error {
	var in struct{ Moves []moveReceipt }
	if e := read(r, &in); e != nil {
		return e
	}
	if len(in.Moves) < 1 || len(in.Moves) > 300 {
		return bad("请选择要撤销的移动")
	}
	skipped := []M{}
	ctx := r.Context()
	e := txDo(ctx, s.DB, func(tx pgx.Tx) error {
		for _, m := range in.Moves {
			if !validName(m.Name) || !strings.EqualFold(path.Ext(m.Name), path.Ext(m.Next)) {
				return bad("无效的原名")
			}
			var unchanged, live, occupied bool
			e := tx.QueryRow(ctx, `select
   exists(select from folio_assets where id=$1 and revision=$2 and name=$3 and coalesce(folder_id,'')=$4 and trashed_at is null),
   ($5='' or exists(select from folio_folders where id=$5 and trashed_at is null)),
   exists(select from folio_assets where id<>$1 and lower(name)=lower($6) and coalesce(folder_id,'')=$5 and trashed_at is null)`, m.ID, m.Revision, m.Next, m.To, m.From, m.Name).Scan(&unchanged, &live, &occupied)
			if e != nil {
				return e
			}
			if !unchanged || !live || occupied {
				reason := "素材已被修改或移除"
				if !live {
					reason = "原位置已失效"
				} else if occupied {
					reason = "原位置已有同名素材"
				}
				skipped = append(skipped, M{"id": m.ID, "reason": reason})
				continue
			}
			if _, e = tx.Exec(ctx, "update folio_assets set name=$1,folder_id=nullif($2,''),code=coalesce(nullif(code,''),$4),updated_at=now() where id=$3", m.Name, m.From, m.ID, sourceCode.FindString(m.Next)); e != nil {
				return e
			}
			start, e := trail(ctx, tx, m.To)
			if e != nil {
				return e
			}
			end, e := trail(ctx, tx, m.From)
			if e != nil {
				return e
			}
			if e = audit(ctx, tx, u.ID, "move", m.ID, m.Name, "撤销 · "+start+" → "+end); e != nil {
				return e
			}
		}
		return nil
	})
	if e != nil {
		return e
	}
	return ok(w, M{"skipped": skipped, "restored": len(in.Moves) - len(skipped)})
}

type renameRequest struct {
	IDs       []string          `json:"ids"`
	Title     string            `json:"title"`
	Start     int               `json:"start"`
	Apply     bool              `json:"apply"`
	Expected  map[string]string `json:"expected"`
	Revisions map[string]int64  `json:"revisions"`
}

func (s *Server) batchNames(w http.ResponseWriter, r *http.Request, u user) error {
	var in renameRequest
	if e := read(r, &in); e != nil {
		return e
	}
	if len(in.IDs) == 0 || !uniqueIDs(in.IDs, 300) || !validName(in.Title) || in.Start < 1 || in.Start > 1000000 {
		return bad("请检查名称、起始编号和范围")
	}
	ctx := r.Context()
	originals, names := map[string]string{}, map[string]string{}
	e := txDo(ctx, s.DB, func(tx pgx.Tx) error {
		seq := in.Start
		for _, id := range in.IDs {
			var name, folder string
			var rev int64
			e := tx.QueryRow(ctx, "select name,coalesce(folder_id,''),revision from folio_assets where id=$1 and trashed_at is null", id).Scan(&name, &folder, &rev)
			if e != nil {
				return e
			}
			if in.Revisions[id] != rev {
				return stale
			}
			originals[id] = name
			if in.Apply {
				// Earlier chunks may have freed numbers skipped by the preview.
				// Keep the approved sequence, but validate the entire generated name.
				suffix := strings.TrimPrefix(in.Expected[id], in.Title+"_")
				digits, _, _ := strings.Cut(suffix, ".")
				chosen, err := strconv.Atoi(digits)
				if err != nil || chosen < seq || chosen > seq+10000 {
					return stale
				}
				seq = chosen
			}
			for tries := 0; ; tries++ {
				if tries > 10000 {
					return bad("同名素材过多，请改用其他名称")
				}
				next := canonical(name, in.Title, "内容描述_序号", seq)
				seq++
				if !validName(next) {
					return bad("名称过长，请缩短后重试")
				}
				var exists bool
				if e = tx.QueryRow(ctx, "select exists(select from folio_assets where id<>$1 and coalesce(folder_id,'')=$2 and lower(name)=lower($3) and trashed_at is null)", id, folder, next).Scan(&exists); e != nil {
					return e
				}
				if in.Apply && (exists || next != in.Expected[id]) {
					return stale
				}
				if !exists {
					names[id] = next
					break
				}
			}
		}
		// Never expose the name released by an earlier row to later rows.
		if !in.Apply {
			return nil
		}
		for _, id := range in.IDs {
			name := originals[id]
			var e error
			if _, e = tx.Exec(ctx, "update folio_assets set name=$1,code=coalesce(nullif(code,''),$3),updated_at=now() where id=$2", names[id], id, sourceCode.FindString(name)); e != nil {
				return e
			}
			if e = audit(ctx, tx, u.ID, "rename", id, name, name+" → "+names[id]); e != nil {
				return e
			}
		}
		return nil
	})
	if e != nil {
		return e
	}
	return ok(w, M{"names": names})
}

// Used to verify a rule or membership after a long request.
func activeSession(ctx context.Context, tx pgx.Tx, r *http.Request, u user) error {
	var active bool
	e := tx.QueryRow(ctx, `select exists(select from folio_sessions s join folio_users p on p.id=s.user_id where s.token_hash=$1 and s.user_id=$2 and s.expires_at>now() and p.role=$3 and not p.disabled and not p.must_change)`, sessionKey(r), u.ID, u.Role).Scan(&active)
	if e != nil {
		return e
	}
	if !active {
		return expired
	}
	return nil
}
