package folio

import (
	"context"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
)

type queryer interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}

func maps(ctx context.Context, db queryer, sql string, args ...any) ([]M, error) {
	rows, e := db.Query(ctx, sql, args...)
	if e != nil {
		return nil, e
	}
	return pgx.CollectRows(rows, pgx.RowToMap)
}
func respondRows(w http.ResponseWriter, r *http.Request, db queryer, sql string, args ...any) error {
	rows, e := maps(r.Context(), db, sql, args...)
	if e != nil {
		return e
	}
	if rows == nil {
		rows = []M{}
	}
	return ok(w, rows)
}
func (s *Server) catalog(w http.ResponseWriter, r *http.Request, u user) error {
	ctx := r.Context()
	folders, e := maps(ctx, s.DB, `select f.id,f.name,coalesce(parent_id,'') parent,(select count(*) from folio_assets a where a.folder_id=f.id and a.trashed_at is null) as count from folio_folders f where f.trashed_at is null order by f.created_at,id`)
	if e != nil {
		return e
	}
	people, e := maps(ctx, s.DB, "select id,name,color,avatar from folio_users order by created_at")
	if e != nil {
		return e
	}
	tags, e := s.Q.ListTags(ctx)
	if e != nil {
		return e
	}
	return ok(w, M{"folders": folders, "people": people, "tags": tags, "direct": s.directAllowed(r), "maxBytes": s.C.MaxBytes})
}
func page(v string, maxN int) int { n, _ := strconv.Atoi(v); return max(0, min(n, maxN)) }

const assetFields = `a.id,a.name,a.note,coalesce(a.folder_id,'') as folder,a.owner_id as owner,a.created_at as created,
 case when x.digest is not null then 'blocked' else a.status end as status, coalesce(x.reason,'') reason,
 b.kind,b.mime,b.bytes,b.width,b.height,b.duration_ms as duration,b.state,b.details,
 coalesce((select array_agg(t.tag_id) from folio_asset_tags t where t.asset_id=a.id),'{}') as tags,
 exists(select from folio_favorites f where f.asset_id=a.id and f.user_id=$1) as favorite,
 coalesce((select array_agg(v.variant) from folio_asset_variants v where v.digest=a.digest),'{}') as variants`
const assetJoin = ` from folio_assets a join folio_blobs b on b.digest=a.digest left join folio_restrictions x on x.digest=a.digest `

func (s *Server) assets(w http.ResponseWriter, r *http.Request, u user) error {
	v := r.URL.Query()
	args := []any{u.ID}
	arg := func(x any) string { args = append(args, x); return fmt.Sprintf("$%d", len(args)) }
	where := " where a.trashed_at is null"
	switch v.Get("scope") {
	case "unfiled":
		where += " and a.folder_id is null"
	case "favorites":
		where += " and exists(select from folio_favorites f where f.asset_id=a.id and f.user_id=$1)"
	case "recent":
		where += " and a.created_at>now()-interval '30 days'"
	}
	if k := v.Get("folder"); k != "" {
		if v.Get("deep") == "1" {
			where += " and a.folder_id in (with recursive sub(id) as (select " + arg(k) + "::text union select f.id from folio_folders f join sub on sub.id=f.parent_id where f.trashed_at is null) select id from sub)"
		} else {
			where += " and a.folder_id=" + arg(k)
		}
	}
	if q := strings.TrimSpace(v.Get("q")); q != "" {
		x := arg(q)
		where += " and (strpos(lower(a.name||' '||a.note),lower(" + x + "))>0 or exists(select from folio_asset_tags m join folio_tags t on m.tag_id=t.id where m.asset_id=a.id and strpos(lower(t.name),lower(" + x + "))>0))"
	}
	if v.Get("tags") != "" {
		tags := strings.Split(v.Get("tags"), ",")
		if len(tags) > 48 {
			return bad("最多筛选 48 个标签")
		}
		op := "@>"
		if v.Get("any") == "1" {
			op = "&&"
		}
		where += " and array(select tag_id from folio_asset_tags where asset_id=a.id) " + op + " " + arg(tags) + "::text[]"
	}
	if k := v.Get("type"); k != "" {
		where += " and b.kind=any(" + arg(strings.Split(k, ",")) + "::text[])"
	}
	if k := v.Get("owner"); k != "" {
		where += " and a.owner_id=" + arg(k)
	}
	if k := v.Get("status"); k != "" {
		if k == "blocked" {
			where += " and x.digest is not null"
		} else {
			where += " and x.digest is null and a.status=" + arg(k)
		}
	}
	if v.Get("before") != "" {
		where += " and a.created_at<" + arg(v.Get("before")) + "::text::timestamptz"
	}
	if v.Get("after") != "" {
		where += " and a.created_at>=" + arg(v.Get("after")) + "::text::timestamptz"
	}
	order := "a.created_at desc,a.id"
	switch v.Get("sort") {
	case "name":
		order = "lower(a.name),a.id"
	case "size":
		order = "b.bytes desc,a.id"
	case "old":
		order = "a.created_at,a.id"
	}
	limit := page(v.Get("limit"), 200)
	if limit == 0 {
		limit = 100
	}
	offset := page(v.Get("offset"), 10000000)
	sql := "select " + assetFields + ", count(*) over() as total " + assetJoin + where + " order by " + order + " limit " + arg(limit) + " offset " + arg(offset)
	items, e := maps(r.Context(), s.DB, sql, args...)
	if e != nil {
		return e
	}
	var count any = 0
	if len(items) > 0 {
		count = items[0]["total"]
	} else {
		items = []M{}
	}
	return ok(w, M{"items": items, "total": count})
}
func (s *Server) activity(w http.ResponseWriter, r *http.Request, u user) error {
	v := r.URL.Query()
	return respondRows(w, r, s.DB, `select l.id,l.user_id as owner,l.action,l.object_id as target,l.name,l.detail,l.created_at as created from folio_activity_logs l
 where ($1::text='' or l.user_id=$1) and ($2::text='' or l.action=$2) and strpos(lower(l.name),lower($3))>0
 and ($4='' or l.created_at>=nullif($4::text,'')::timestamptz) and ($5='' or l.created_at<nullif($5::text,'')::timestamptz)
 order by l.id desc limit 101 offset $6`, v.Get("owner"), v.Get("action"), v.Get("q"), v.Get("after"), v.Get("before"), page(v.Get("offset"), 10000000))
}
func activeFolder(ctx context.Context, tx pgx.Tx, id string) error {
	if id == "" {
		return nil
	}
	var exists bool
	if e := tx.QueryRow(ctx, "select exists(select from folio_folders where id=$1 and trashed_at is null)", id).Scan(&exists); e != nil {
		return e
	}
	if !exists {
		return bad("目标文件夹已不存在，请重新选择")
	}
	return nil
}
func trail(ctx context.Context, tx pgx.Tx, id string) (string, error) {
	if id == "" {
		return "未分类", nil
	}
	var v string
	e := tx.QueryRow(ctx, `with recursive p as (select id,name,parent_id,1 as depth from folio_folders where id=$1 union all select f.id,f.name,f.parent_id,p.depth+1 from folio_folders f join p on f.id=p.parent_id where p.depth<64) select coalesce(string_agg(name,' / ' order by depth desc),'') from p`, id).Scan(&v)
	return v, e
}
func ensureFolders(ctx context.Context, tx pgx.Tx, uid, parent, rel string) (string, error) {
	if e := activeFolder(ctx, tx, parent); e != nil {
		return "", e
	}
	if rel == "" {
		return parent, nil
	}
	parts := strings.Split(rel, "/")
	if len(parts) > 32 || len(rel) > 2048 {
		return "", bad("文件夹层级过深")
	}
	for _, name := range parts {
		if !validName(name) {
			return "", bad("目录名不合法")
		}
		var id string
		e := tx.QueryRow(ctx, `select id from folio_folders where coalesce(parent_id,'')=$1 and lower(name)=lower($2) and trashed_at is null`, parent, name).Scan(&id)
		if e == pgx.ErrNoRows {
			id = randomID()
			if _, e = tx.Exec(ctx, "insert into folio_folders(id,parent_id,name,owner_id) values($1,nullif($2,''),$3,$4)", id, parent, name, uid); e != nil {
				return "", e
			}
			e = audit(ctx, tx, uid, "createFolder", id, name, "")
		}
		if e != nil {
			return "", e
		}
		parent = id
	}
	return parent, nil
}
func (s *Server) folder(w http.ResponseWriter, r *http.Request, u user) error {
	var in struct {
		Name   string
		Parent *string
	}
	if e := read(r, &in); e != nil {
		return e
	}
	id := param(r, "id")
	ctx := r.Context()
	e := txDo(ctx, s.DB, func(tx pgx.Tx) error {
		var old, parent, action string
		if id != "" {
			if e := tx.QueryRow(ctx, "select name,coalesce(parent_id,'') from folio_folders where id=$1 and trashed_at is null", id).Scan(&old, &parent); e != nil {
				return e
			}
			if in.Name == "" {
				in.Name = old
			}
		}
		if !validName(in.Name) {
			return bad("文件夹名称不合法")
		}
		if in.Parent != nil {
			parent = *in.Parent
		}
		if e := activeFolder(ctx, tx, parent); e != nil {
			return e
		}
		desc := ""
		if id == "" {
			id = randomID()
			action = "createFolder"
			if _, e := tx.Exec(ctx, "insert into folio_folders(id,parent_id,name,owner_id) values($1,nullif($2,''),$3,$4)", id, parent, in.Name, u.ID); e != nil {
				return e
			}
		} else {
			var cyc bool
			if e := tx.QueryRow(ctx, `with recursive sub(id) as (select $1::text union select f.id from folio_folders f join sub on f.parent_id=sub.id) select exists(select from sub where id=$2)`, id, parent).Scan(&cyc); e != nil {
				return e
			}
			if cyc {
				return bad("文件夹不能移动到自身或子目录")
			}
			start, e := trail(ctx, tx, id)
			if e != nil {
				return e
			}
			if _, e = tx.Exec(ctx, "update folio_folders set parent_id=nullif($1,''),name=$2 where id=$3", parent, in.Name, id); e != nil {
				return e
			}
			end, e := trail(ctx, tx, id)
			if e != nil {
				return e
			}
			desc = start + " → " + end
			action = "move"
			if old != in.Name {
				action = "rename"
			}
		}
		return audit(ctx, tx, u.ID, action, id, in.Name, desc)
	})
	if e != nil {
		return e
	}
	return ok(w, M{"id": id})
}

var colorRx = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

func (s *Server) tag(w http.ResponseWriter, r *http.Request, u user) error {
	var in struct{ Name, Color string }
	id := param(r, "id")
	ctx := r.Context()
	if r.Method != "DELETE" {
		if e := read(r, &in); e != nil {
			return e
		}
		if !validName(in.Name) || len([]rune(in.Name)) > 20 || !colorRx.MatchString(in.Color) {
			return bad("标签名称或颜色不合法")
		}
	}
	e := txDo(ctx, s.DB, func(tx pgx.Tx) error {
		var e error
		switch r.Method {
		case "POST":
			id = randomID()
			_, e = tx.Exec(ctx, "insert into folio_tags(id,name,color) values($1,$2,$3)", id, in.Name, in.Color)
		case "DELETE":
			e = tx.QueryRow(ctx, "delete from folio_tags where id=$1 returning name", id).Scan(&in.Name)
		default:
			_, e = tx.Exec(ctx, "update folio_tags set name=$1,color=$2 where id=$3", in.Name, in.Color, id)
		}
		if e != nil {
			return e
		}
		return audit(ctx, tx, u.ID, "tag", id, in.Name, r.Method)
	})
	if e != nil {
		return e
	}
	return ok(w, M{"id": id})
}
