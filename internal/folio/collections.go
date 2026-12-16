package folio

import (
	"context"
	"net/http"
	"slices"

	"github.com/jackc/pgx/v5"
)

// A team collection is shared with named members only. Administrators can
// manage team collections but cannot enumerate another user's private ones.
const collectionVisibility = `(c.owner_id=$1 or (c.team and ($2::boolean or exists(
 select from folio_collection_members m where m.collection_id=c.id and m.user_id=$1))))`

const collectionList = `select c.id,c.name,c.description,c.owner_id as owner,c.team,c.editable,c.revision,
 (c.owner_id=$1 or $2) as manage,(c.owner_id=$1 or $2 or c.editable) as edit,
 array(select m.user_id from folio_collection_members m where m.collection_id=c.id order by m.user_id) as members,
 (select count(*) from folio_collection_items i join folio_assets a on a.id=i.asset_id
   where i.collection_id=c.id and a.trashed_at is null) as total,
 coalesce(images.covers,'{}') as covers,
 case when c.cover_id=any(images.covers) then c.cover_id else '' end as cover
 from folio_collections c cross join lateral (
 select (array_agg(p.id order by p.chosen desc,p.position,p.id))[1:3] as covers from (
  (select a.id,i.position,false as chosen from folio_collection_items i
    join folio_assets a on a.id=i.asset_id and a.trashed_at is null
    join folio_blobs b on b.digest=a.digest and b.kind in ('image','video')
    join folio_asset_variants v on v.digest=a.digest and v.variant='thumb'
    where i.collection_id=c.id and i.asset_id is distinct from c.cover_id
      and not exists(select from folio_restrictions r where r.digest=a.digest)
    order by i.position,i.asset_id limit 3)
   union all
   select a.id,i.position,true from folio_collection_items i
    join folio_assets a on a.id=i.asset_id and a.trashed_at is null
    join folio_blobs b on b.digest=a.digest and b.kind in ('image','video')
    join folio_asset_variants v on v.digest=a.digest and v.variant='thumb'
    where i.collection_id=c.id and i.asset_id=c.cover_id
      and not exists(select from folio_restrictions r where r.digest=a.digest)
  ) p
 ) images where ` + collectionVisibility

func (s *Server) collection(w http.ResponseWriter, r *http.Request, u user) error {
	ctx, id := r.Context(), param(r, "id")
	if id == "" {
		return respondRows(w, r, s.DB, collectionList+" order by c.created_at,c.id", u.ID, u.Role == "admin")
	}
	rows, e := maps(ctx, s.DB, collectionList+" and c.id=$3", u.ID, u.Role == "admin", id)
	if e != nil {
		return e
	}
	if len(rows) != 1 {
		return missing
	}
	return ok(w, rows[0])
}

type access struct {
	Owner, Name        string
	Revision           int64
	Team, Manage, Edit bool
}

func collectionAccess(ctx context.Context, db queryer, u user, id string) (access, error) {
	rows, e := db.Query(ctx, `select c.owner_id,c.name,c.revision,c.team,(c.owner_id=$1 or $2),
 (c.owner_id=$1 or $2 or c.editable) from folio_collections c where `+collectionVisibility+" and c.id=$3", u.ID, u.Role == "admin", id)
	if e != nil {
		return access{}, e
	}
	return pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[access])
}

type collectionChange struct {
	Revision                 int64
	Name, Description, Cover *string
	Editable                 *bool
	Team                     *bool
	Members                  *[]string
}

func (s *Server) changeCollection(w http.ResponseWriter, r *http.Request, u user) error {
	var in collectionChange
	if e := read(r, &in); e != nil {
		return e
	}
	if in.Name != nil && !validName(*in.Name) || in.Description != nil && len(*in.Description) > 4000 {
		return bad("请检查选集名称或说明")
	}
	ctx, id := r.Context(), param(r, "id")
	e := txDo(ctx, s.DB, func(tx pgx.Tx) error {
		var current access
		var e error
		if r.Method == "POST" {
			if in.Name == nil {
				return bad("请输入选集名称")
			}
			id = randomID()
			current = access{Owner: u.ID, Name: *in.Name, Team: in.Team != nil && *in.Team, Manage: true, Edit: true}
			if _, e = tx.Exec(ctx, "insert into folio_collections(id,name,owner_id,team) values($1,$2,$3,$4)", id, *in.Name, u.ID, current.Team); e != nil {
				return e
			}
		} else {
			current, e = collectionAccess(ctx, tx, u, id)
			if e != nil {
				return e
			}
			if !current.Edit || !current.Manage && (r.Method == "DELETE" || in.Editable != nil || in.Members != nil || in.Team != nil || in.Name != nil) {
				return denied
			}
			if in.Revision != current.Revision {
				return stale
			}
			if in.Team != nil && *in.Team != current.Team {
				return bad("不能改变选集归属")
			}
		}
		if r.Method == "DELETE" {
			if _, e = tx.Exec(ctx, "delete from folio_collections where id=$1", id); e != nil {
				return e
			}
		} else {
			if !current.Team && (in.Editable != nil && *in.Editable || in.Members != nil && len(*in.Members) != 0) {
				return denied
			}
			if in.Members != nil {
				ids := *in.Members
				if !uniqueIDs(ids, 500) || slices.Contains(ids, current.Owner) {
					return bad("请检查协作成员")
				}
				if _, e = tx.Exec(ctx, "delete from folio_collection_members where collection_id=$1", id); e != nil {
					return e
				}
				res, e := tx.Exec(ctx, `insert into folio_collection_members select $1,id from folio_users where not disabled and id=any($2::text[])`, id, ids)
				if e != nil {
					return e
				}
				if int(res.RowsAffected()) != len(ids) {
					return bad("成员不存在或已停用")
				}
			}
			if in.Cover != nil && *in.Cover != "" {
				var allowed bool
				if e = tx.QueryRow(ctx, `select exists(select from folio_collection_items i join folio_assets a on a.id=i.asset_id
       join folio_blobs b on b.digest=a.digest join folio_asset_variants v on v.digest=a.digest and v.variant='thumb'
       where i.collection_id=$1 and i.asset_id=$2 and a.trashed_at is null and b.kind in ('video','image')
       and not exists(select from folio_restrictions where digest=a.digest))`, id, *in.Cover).Scan(&allowed); e != nil {
					return e
				}
				if !allowed {
					return bad("请选择选集内可用的封面")
				}
			}
			if _, e = tx.Exec(ctx, `update folio_collections set name=coalesce($2,name),description=coalesce($3,description),
      cover_id=nullif(coalesce($4,cover_id),''),editable=coalesce($5,editable) where id=$1`, id, in.Name, in.Description, in.Cover, in.Editable); e != nil {
				return e
			}
		}
		if current.Team {
			return audit(ctx, tx, u.ID, "collection", id, current.Name, r.Method)
		}
		return nil
	})
	if e != nil {
		return e
	}
	if r.Method == "DELETE" {
		return ok(w, nil)
	}
	rows, e := maps(ctx, s.DB, collectionList+" and c.id=$3", u.ID, u.Role == "admin", id)
	if e != nil {
		return e
	}
	if len(rows) != 1 {
		return missing
	}
	return ok(w, rows[0])
}
func (s *Server) collectionItems(w http.ResponseWriter, r *http.Request, u user) error {
	var in struct {
		Action, Before string
		IDs            []string
		Revision       int64
	}
	if e := read(r, &in); e != nil {
		return e
	}
	if len(in.IDs) == 0 || !uniqueIDs(in.IDs, 300) {
		return bad("每次请选择 1 到 300 个不同的素材")
	}
	ctx, id := r.Context(), param(r, "id")
	var revision, count int64
	e := txDo(ctx, s.DB, func(tx pgx.Tx) error {
		if e := s.verifySelection(tx, r, u, in.IDs); e != nil {
			return e
		}
		ac, e := collectionAccess(ctx, tx, u, id)
		if e != nil {
			return e
		}
		if !ac.Edit {
			return denied
		}
		if ac.Revision != in.Revision {
			return stale
		}
		var active int
		if e = tx.QueryRow(ctx, "select count(*) from folio_assets where id=any($1::text[]) and trashed_at is null", in.IDs).Scan(&active); e != nil {
			return e
		}
		if active != len(in.IDs) {
			return missing
		}
		switch in.Action {
		case "add":
			res, e := tx.Exec(ctx, `insert into folio_collection_items(collection_id,asset_id,position)
     select $1,k,(select coalesce(max(position),0) from folio_collection_items where collection_id=$1)+n
     from unnest($2::text[]) with ordinality as input(k,n) on conflict do nothing`, id, in.IDs)
			if e != nil {
				return e
			}
			count = res.RowsAffected()
		case "remove":
			res, e := tx.Exec(ctx, "delete from folio_collection_items where collection_id=$1 and asset_id=any($2::text[])", id, in.IDs)
			if e != nil {
				return e
			}
			count = res.RowsAffected()
		case "move":
			if slices.Contains(in.IDs, in.Before) {
				return bad("请选择其他排序位置")
			}
			rows, e := tx.Query(ctx, "select asset_id from folio_collection_items where collection_id=$1 order by position,asset_id", id)
			if e != nil {
				return e
			}
			all, e := pgx.CollectRows(rows, pgx.RowTo[string])
			if e != nil {
				return e
			}
			rest := slices.DeleteFunc(all, func(k string) bool { return slices.Contains(in.IDs, k) })
			if len(rest)+len(in.IDs) != len(all) {
				return missing
			}
			index := len(rest)
			if in.Before != "" {
				index = slices.Index(rest, in.Before)
				if index < 0 {
					return missing
				}
			}
			ordered := slices.Insert(rest, index, in.IDs...)
			if _, e = tx.Exec(ctx, `update folio_collection_items i set position=n from unnest($2::text[]) with ordinality v(k,n)
       where i.collection_id=$1 and i.asset_id=k`, id, ordered); e != nil {
				return e
			}
			count = int64(len(in.IDs))
		default:
			return bad("选集操作无效")
		}
		if e = tx.QueryRow(ctx, `update folio_collections set cover_id=case when $2::boolean and cover_id=any($3::text[]) then null else cover_id end
    where id=$1 returning revision`, id, in.Action == "remove", in.IDs).Scan(&revision); e != nil {
			return e
		}
		if ac.Team {
			return audit(ctx, tx, u.ID, "collection", id, ac.Name, in.Action)
		}
		return nil
	})
	if e != nil {
		return e
	}
	return ok(w, M{"revision": revision, "count": count})
}
