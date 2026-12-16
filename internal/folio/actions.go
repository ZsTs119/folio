package folio

import (
	"context"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"

	"github.com/jackc/pgx/v5"
)

func uniqueName(ctx context.Context, tx pgx.Tx, folder, name string, isFolder bool) (string, error) {
	ext := filepath.Ext(name)
	if isFolder || ext == name {
		ext = ""
	}
	base := strings.TrimSuffix(name, ext)
	query := "select exists(select from folio_assets where coalesce(folder_id,'')=$1 and lower(name)=lower($2) and trashed_at is null)"
	if isFolder {
		query = strings.ReplaceAll(strings.ReplaceAll(query, "folio_assets", "folio_folders"), "folder_id", "parent_id")
	}
	for n := 1; n <= 1000; n++ {
		next := name
		if n > 1 {
			suffix := fmt.Sprintf(" (%d)%s", n, ext)
			for len(base)+len(suffix) > 245 && len(base) > 0 {
				v := []rune(base)
				base = string(v[:len(v)-1])
			}
			if base == "" {
				return "", bad("名称过长，请缩短后再试")
			}
			next = base + suffix
		}
		var used bool
		if e := tx.QueryRow(ctx, query, folder, next).Scan(&used); e != nil {
			return "", e
		}
		if !used {
			return next, nil
		}
	}
	return "", bad("同名项目过多，请修改名称")
}

type mutation struct {
	IDs                         []string
	Action, Value, Reason, Type string
	Enabled                     bool
	Revisions                   map[string]int64
	Add, Remove                 []string
}

func (s *Server) batch(w http.ResponseWriter, r *http.Request, u user) error {
	var in mutation
	if e := read(r, &in); e != nil {
		return e
	}
	if len(in.IDs) == 0 || len(in.IDs) > 300 {
		return bad("每次请选择 1 到 300 项")
	}
	if (in.Action == "note" || in.Action == "rename") && len(in.IDs) != 1 {
		return bad("请只选一个文件")
	}
	if in.Action == "trash" && u.Role != "admin" {
		return denied
	}
	ctx := r.Context()
	moves := []moveReceipt{}
	e := txDo(ctx, s.DB, func(tx pgx.Tx) error {
		if e := s.verifySelection(tx, r, u, in.IDs); e != nil {
			return e
		}
		if in.Action == "move" {
			if e := activeFolder(ctx, tx, in.Value); e != nil {
				return e
			}
		}
		if !uniqueIDs(in.IDs, 300) {
			return bad("请重新选择项目")
		}
		if in.Action == "tags" {
			tags := append(append([]string{}, in.Add...), in.Remove...)
			if !uniqueIDs(tags, 256) {
				return bad("请检查标签")
			}
			if e := validateTerms(ctx, tx, tags, nil); e != nil {
				return e
			}
		}
		for _, id := range in.IDs {
			if in.Type == "folder" {
				if in.Action != "trash" || u.Role != "admin" {
					return denied
				}
				if e := trashTree(ctx, tx, id, u.ID); e != nil {
					return e
				}
				continue
			}
			var name, digest, folder, old string
			var blocked bool
			var revision int64
			e := tx.QueryRow(ctx, `select name,digest,coalesce(folder_id,''),status,revision,exists(select from folio_restrictions x where x.digest=a.digest)
      from folio_assets a where id=$1 and trashed_at is null for update`, id).Scan(&name, &digest, &folder, &old, &revision, &blocked)
			if e != nil {
				return e
			}
			if in.Revisions != nil && in.Revisions[id] != revision {
				return stale
			}
			var detail string
			switch in.Action {
			case "trash":
				detail, e = trail(ctx, tx, folder)
				if e != nil {
					return e
				}
				_, e = tx.Exec(ctx, "update folio_assets set trashed_at=now(),trash_group=id,deleted_by=$1,original_path=$2 where id=$3", u.ID, detail, id)
			case "move":
				if folder == in.Value {
					continue
				}
				start, err := trail(ctx, tx, folder)
				if err != nil {
					return err
				}
				end, err := trail(ctx, tx, in.Value)
				if err != nil {
					return err
				}
				detail = start + " → " + end
				next, err := uniqueName(ctx, tx, in.Value, name, false)
				if err != nil {
					return err
				}
				if next != name {
					detail += " · " + next
				}
				_, e = tx.Exec(ctx, "update folio_assets set folder_id=nullif($1,''),name=$2,code=coalesce(nullif(code,''),$4),updated_at=now() where id=$3", in.Value, next, id, sourceCode.FindString(name))
				moves = append(moves, moveReceipt{id, folder, name, in.Value, next, revision + 1})
			case "rename":
				if !validName(in.Value) || !strings.EqualFold(filepath.Ext(in.Value), filepath.Ext(name)) {
					return bad("请输入有效名称并保留原扩展名")
				}
				detail = name + " → " + in.Value
				_, e = tx.Exec(ctx, "update folio_assets set name=$1,code=coalesce(nullif(code,''),$3),updated_at=now() where id=$2", in.Value, id, sourceCode.FindString(name))
			case "note":
				if len(in.Value) > 4000 {
					return bad("备注过长")
				}
				// Older clients may still add the first note, but cannot
				// overwrite an existing one without an edit revision.
				res, err := tx.Exec(ctx, "update folio_assets set note=$1,updated_at=now() where id=$2 and (revision=$3 or note='')", in.Value, id, in.Revisions[id])
				if err != nil {
					return err
				}
				if res.RowsAffected() == 0 {
					return stale
				}
			case "favorite":
				if in.Enabled {
					_, e = tx.Exec(ctx, "insert into folio_favorites(user_id,asset_id) values($1,$2) on conflict do nothing", u.ID, id)
				} else {
					_, e = tx.Exec(ctx, "delete from folio_favorites where user_id=$1 and asset_id=$2", u.ID, id)
				}
				if e != nil {
					return e
				}
				continue
			case "tags":
				if _, e = tx.Exec(ctx, "delete from folio_asset_tags where asset_id=$1 and tag_id=any($2::text[])", id, in.Remove); e != nil {
					return e
				}
				if _, e = tx.Exec(ctx, "insert into folio_asset_tags(asset_id,tag_id) select $1,k from unnest($2::text[]) k on conflict do nothing", id, in.Add); e != nil {
					return e
				}
				_, e = tx.Exec(ctx, "update folio_assets set updated_at=now() where id=$1", id)
			case "tag":
				if in.Enabled {
					_, e = tx.Exec(ctx, "insert into folio_asset_tags(asset_id,tag_id) values($1,$2) on conflict do nothing", id, in.Value)
				} else {
					_, e = tx.Exec(ctx, "delete from folio_asset_tags where asset_id=$1 and tag_id=$2", id, in.Value)
				}
				if e == nil {
					_, e = tx.Exec(ctx, "update folio_assets set updated_at=now() where id=$1", id)
				}
			case "status":
				if blocked {
					old = "blocked"
				}
				if u.Role != "admin" && (in.Value != "candidate" || (old != "none" && old != "candidate")) {
					return denied
				}
				if in.Value == "blocked" {
					if strings.TrimSpace(in.Reason) == "" || len(in.Reason) > 1200 {
						return bad("请填写禁止使用的原因")
					}
					_, e = tx.Exec(ctx, `insert into folio_restrictions(digest,reason,user_id) values($1,$2,$3)
      on conflict(digest) do update set reason=excluded.reason,user_id=excluded.user_id,updated_at=now()`, digest, in.Reason, u.ID)
					if e == nil {
						_, e = tx.Exec(ctx, "update folio_assets set updated_at=now() where id=$1", id)
					}
				} else {
					if blocked {
						if !in.Enabled {
							return bad("请确认同时解除所有相同内容的限制")
						}
						if _, e = tx.Exec(ctx, "delete from folio_restrictions where digest=$1", digest); e != nil {
							return e
						}
					}
					_, e = tx.Exec(ctx, "update folio_assets set status=$1,updated_at=now() where id=$2", in.Value, id)
				}
				detail = old + " → " + in.Value
			default:
				return bad("不支持的操作")
			}
			if e != nil {
				return e
			}
			if e = audit(ctx, tx, u.ID, in.Action, id, name, detail); e != nil {
				return e
			}
		}
		return nil
	})
	if e != nil {
		return e
	}
	return ok(w, M{"moves": moves})
}

func trashTree(ctx context.Context, tx pgx.Tx, id, uid string) error {
	var name, parent string
	if e := tx.QueryRow(ctx, "select name,coalesce(parent_id,'') from folio_folders where id=$1 and trashed_at is null", id).Scan(&name, &parent); e != nil {
		return e
	}
	path, e := trail(ctx, tx, parent)
	if e != nil {
		return e
	}
	if parent == "" {
		path = "根目录"
	}
	_, e = tx.Exec(ctx, `with recursive sub(id) as (select $1::text union select f.id from folio_folders f join sub on f.parent_id=sub.id where f.trashed_at is null)
 update folio_folders set trashed_at=now(),trash_group=$1,deleted_by=$2,original_path=$3 where id in(select id from sub)`, id, uid, path)
	if e != nil {
		return e
	}
	_, e = tx.Exec(ctx, `update folio_assets set trashed_at=now(),trash_group=$1,deleted_by=$2,original_path=$3 where trashed_at is null and folder_id in (select id from folio_folders where trash_group=$1)`, id, uid, path)
	if e != nil {
		return e
	}
	return audit(ctx, tx, uid, "trash", id, name, path)
}
func (s *Server) trash(w http.ResponseWriter, r *http.Request, u user) error {
	return respondRows(w, r, s.DB, `select * from (
 select a.id,a.name,b.kind,b.bytes,a.original_path as path,a.deleted_by as owner,a.trashed_at as removed, coalesce(a.folder_id,'') as folder
 from folio_assets a join folio_blobs b on b.digest=a.digest where a.trash_group=a.id
 union all select id,name,'folder',0,original_path,deleted_by,trashed_at,coalesce(parent_id,'') from folio_folders where trash_group=id
 ) t order by removed desc`)
}

// Purge schedules physical cleanup only when no live OR trashed asset references the bytes.
func purge(ctx context.Context, tx pgx.Tx, g string) error {
	rows, e := tx.Query(ctx, "delete from folio_assets where trash_group=$1 returning digest", g)
	if e != nil {
		return e
	}
	digests, e := pgx.CollectRows(rows, pgx.RowTo[string])
	if e != nil {
		return e
	}
	if _, e = tx.Exec(ctx, "delete from folio_folders where trash_group=$1", g); e != nil {
		return e
	}
	if len(digests) == 0 {
		return nil
	}
	if _, e = tx.Exec(ctx, `insert into folio_jobs(kind,target)
 select 'remove',k from (select digest,object_key k from folio_blobs union all select digest,object_key from folio_asset_variants) b
 where b.digest=any($1::text[]) and not exists(select from folio_assets a where a.digest=b.digest) on conflict do nothing`, digests); e != nil {
		return e
	}
	_, e = tx.Exec(ctx, "delete from folio_blobs b where digest=any($1::text[]) and not exists(select from folio_assets a where a.digest=b.digest)", digests)
	return e
}
func (s *Server) restore(w http.ResponseWriter, r *http.Request, u user) error {
	var in struct {
		IDs     []string
		Action  string
		Parent  *string
		Confirm bool
	}
	if e := read(r, &in); e != nil {
		return e
	}
	if len(in.IDs) < 1 || len(in.IDs) > 300 {
		return bad("请选择项目")
	}
	ctx := r.Context()
	e := txDo(ctx, s.DB, func(tx pgx.Tx) error {
		for _, id := range in.IDs {
			var name, parent string
			var folder bool
			e := tx.QueryRow(ctx, `select name,coalesce(folder_id,''),false from folio_assets where id=$1 and trash_group=id
    union all select name,coalesce(parent_id,''),true from folio_folders where id=$1 and trash_group=id`, id).Scan(&name, &parent, &folder)
			if e != nil {
				return e
			}
			switch in.Action {
			case "purge":
				if !in.Confirm {
					return bad("请确认永久删除")
				}
				if e = purge(ctx, tx, id); e != nil {
					return e
				}
			case "restore":
				if in.Parent != nil {
					parent = *in.Parent
				}
				if e = activeFolder(ctx, tx, parent); e != nil {
					return e
				}
				next, e := uniqueName(ctx, tx, parent, name, folder)
				if e != nil {
					return e
				}
				if folder {
					if _, e = tx.Exec(ctx, `update folio_folders set trashed_at=null,trash_group=null,deleted_by=null,original_path='',
       name=case when id=$1 then $2 else name end,parent_id=case when id=$1 then nullif($3,'') else parent_id end where trash_group=$1`, id, next, parent); e != nil {
						return e
					}
				}
				_, e = tx.Exec(ctx, `update folio_assets set trashed_at=null,trash_group=null,deleted_by=null,original_path='',
    name=case when id=$1 then $2 else name end,folder_id=case when id=$1 then nullif($3,'') else folder_id end,
    code=case when id=$1 and code='' then $4 else code end where trash_group=$1`, id, next, parent, sourceCode.FindString(name))
				if e != nil {
					return e
				}
			default:
				return bad("无效操作")
			}
			if e = audit(ctx, tx, u.ID, in.Action, id, name, ""); e != nil {
				return e
			}
		}
		return nil
	})
	if e != nil {
		return e
	}
	return ok(w, nil)
}
