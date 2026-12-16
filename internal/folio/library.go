package folio

import (
	"context"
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

// Historical folders remain addressable. Administrators can explicitly opt a folder
// in or out, independent of the product or the numbering of its directory tree.
const inboxPattern = `^[[:digit:] ._-]*(待整理|未分类)$`
const inboxTree = `with recursive pending(id) as (
 select id from folio_folders where trashed_at is null and coalesce(inbox, name ~ '` + inboxPattern + `')
 union select f.id from folio_folders f join pending p on f.parent_id=p.id
 where f.trashed_at is null and f.inbox is distinct from false
) select id from pending`
const inboxCondition = "(a.folder_id is null or a.folder_id in (" + inboxTree + "))"

// A subtree's three earliest automatic covers must be among the first
// three of its constituent folders. Gather those before the recursive join.
// Resolve each explicit cover separately, including covers outside the top three.
const folderStats = `with recursive live as (
 select * from folio_folders where trashed_at is null
), tree(root,id) as (
 select id,id from live union all select t.root,c.id from tree t join live c on c.parent_id=t.id
), direct as materialized (
 select a.folder_id, count(*) as n,
 count(*) filter(where b.kind='image') as images,
 count(*) filter(where b.kind='video') as videos,
 count(*) filter(where b.kind='audio') as audio,
 count(*) filter(where b.kind in ('text','pdf','office')) as documents
 from folio_assets a join folio_blobs b on b.digest=a.digest
 where a.trashed_at is null and a.folder_id is not null group by a.folder_id
), stats as (
 select t.root,sum(d.n)::bigint as total,max(d.n) filter(where t.root=t.id) as direct,
 sum(d.images)::bigint as images,sum(d.videos)::bigint as videos,
 sum(d.audio)::bigint as audio,sum(d.documents)::bigint as documents
 from tree t join direct d on d.folder_id=t.id group by t.root
), candidates as materialized (
 select d.folder_id,p.id,p.created_at from direct d cross join lateral (
   select a.id,a.created_at from folio_assets a
   join folio_blobs b on b.digest=a.digest and b.kind in ('video','image')
   join folio_asset_variants v on v.digest=a.digest and v.variant='thumb'
   where a.trashed_at is null and a.folder_id=d.folder_id
   and not exists(select from folio_restrictions x where x.digest=a.digest)
   order by a.created_at,a.id limit 3
 ) p where d.images+d.videos>0
), picks as (
 select t.root,c.id,c.created_at,false as chosen from tree t join candidates c on c.folder_id=t.id
 join live f on f.id=t.root where c.id is distinct from f.cover_id
 union all
 select f.id,a.id,a.created_at,true from live f
 join folio_assets a on a.id=f.cover_id and a.trashed_at is null
 join tree t on t.root=f.id and t.id=a.folder_id
 join folio_blobs b on b.digest=a.digest and b.kind in ('video','image')
 join folio_asset_variants v on v.digest=a.digest and v.variant='thumb'
 where not exists(select from folio_restrictions x where x.digest=a.digest)
), covers as (
 select root,(array_agg(id order by chosen desc,created_at,id))[1:3] as ids from picks group by root
)
select f.id,f.name,coalesce(f.parent_id,'') parent,f.description,f.revision,
 f.id in (` + inboxTree + `) as inbox,coalesce(s.direct,0) as count,
 coalesce(s.total,0) as total,coalesce(s.videos,0) as videos,coalesce(s.images,0) as images,
 coalesce(s.audio,0) as audio,coalesce(s.documents,0) as documents,
 coalesce(cv.ids,'{}') as covers,case when f.cover_id=any(cv.ids) then f.cover_id else '' end as cover,
 coalesce(c.children,0) as children
 from live f left join stats s on s.root=f.id left join covers cv on cv.root=f.id
 left join (select parent_id,count(*) children from live group by parent_id) c on c.parent_id=f.id
 order by lower(f.name),f.id`

func (s *Server) catalog(w http.ResponseWriter, r *http.Request, u user) error {
	ctx := r.Context()
	folders, e := maps(ctx, s.DB, folderStats)
	if e != nil {
		return e
	}
	var pending int
	if e = s.DB.QueryRow(ctx, "select count(*) from folio_assets a where a.trashed_at is null and "+inboxCondition).Scan(&pending); e != nil {
		return e
	}
	people, e := maps(ctx, s.DB, "select id,name,color,avatar,disabled from folio_users order by created_at")
	if e != nil {
		return e
	}
	groups, e := maps(ctx, s.DB, "select id,name,position,revision from folio_tag_groups order by position,name,id")
	if e != nil {
		return e
	}
	tags, e := s.Q.ListTags(ctx)
	if e != nil {
		return e
	}
	collections, e := maps(ctx, s.DB, collectionList+" order by c.created_at,c.id", u.ID, u.Role == "admin")
	if e != nil {
		return e
	}
	return ok(w, M{"collections": collections, "folders": folders, "pending": pending, "people": people, "groups": groups, "tags": tags, "direct": s.directAllowed(r), "maxBytes": s.C.MaxBytes})
}
func page(v string, maxN int) int { n, _ := strconv.Atoi(v); return max(0, min(n, maxN)) }

// A blob update replaces the available renditions. Restriction changes also
// invalidate decoded previews, including every other reference to this digest.
const mediaStamp = `md5(concat_ws(':', b.xmin::text,b.state,x.xmin::text))`

const assetFields = `a.id,a.name,a.note,a.title,a.original_name as original,a.code,a.source,a.sound,a.purpose,a.limits,a.clips,a.revision,
 coalesce(a.folder_id,'') as folder,a.owner_id as owner,a.created_at as created,
 case when x.digest is not null then 'blocked' else a.status end as status, coalesce(x.reason,'') reason,
 b.kind,b.mime,b.bytes,b.width,b.height,b.duration_ms as duration,b.state,b.details,
 ` + mediaStamp + ` as media,
 coalesce((select array_agg(t.tag_id) from folio_asset_tags t where t.asset_id=a.id),'{}') as tags,
 exists(select from folio_favorites f where f.asset_id=a.id and f.user_id=$1) as favorite,
 coalesce((select array_agg(v.variant) from folio_asset_variants v where v.digest=a.digest),'{}') as variants`
const assetJoin = ` from folio_assets a join folio_blobs b on b.digest=a.digest left join folio_restrictions x on x.digest=a.digest `

func (s *Server) asset(w http.ResponseWriter, r *http.Request, u user) error {
	rows, e := maps(r.Context(), s.DB, "select "+assetFields+assetJoin+" where a.id=$2 and a.trashed_at is null", u.ID, param(r, "id"))
	if e != nil {
		return e
	}
	if len(rows) != 1 {
		return missing
	}
	return ok(w, rows[0])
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
func ensureFolders(ctx context.Context, tx pgx.Tx, uid, parent, rel string, pending bool) (string, error) {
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
			if _, e = tx.Exec(ctx, `insert into folio_folders(id,parent_id,name,owner_id,inbox)
             values($1,nullif($2,''),$3,$4,case when $5::boolean then true end)`, id, parent, name, uid, pending && parent == ""); e != nil {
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
		Name               string
		Parent             *string
		Description, Cover *string
		Inbox              *bool
		Revision           int64
	}
	if e := read(r, &in); e != nil {
		return e
	}
	id := param(r, "id")
	var revision int64
	ctx := r.Context()
	e := txDo(ctx, s.DB, func(tx pgx.Tx) error {
		var old, parent, action string
		var rev int64
		if in.Inbox != nil && u.Role != "admin" {
			return denied
		}
		if id != "" {
			if e := tx.QueryRow(ctx, "select name,coalesce(parent_id,''),revision from folio_folders where id=$1 and trashed_at is null", id).Scan(&old, &parent, &rev); e != nil {
				return e
			}
			if in.Revision != 0 && in.Revision != rev {
				return stale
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
			if in.Description != nil && len(*in.Description) > 4000 {
				return bad("说明过长")
			}
			if in.Cover != nil && *in.Cover != "" {
				var allowed bool
				if e = tx.QueryRow(ctx, `with recursive sub(id) as (select $1::text union select f.id from folio_folders f join sub on f.parent_id=sub.id where f.trashed_at is null)
                select exists(select from folio_assets a join folio_asset_variants v on v.digest=a.digest and v.variant='thumb'
                join folio_blobs b on b.digest=a.digest and b.kind in ('image','video')
                where a.id=$2 and a.trashed_at is null and a.folder_id in (select id from sub)
                and not exists(select from folio_restrictions where digest=a.digest))`, id, *in.Cover).Scan(&allowed); e != nil {
					return e
				}
				if !allowed {
					return bad("请选择此文件夹内可用的图片或视频封面")
				}
			}
			if _, e = tx.Exec(ctx, `update folio_folders set parent_id=nullif($1,''),name=$2,
             description=coalesce($4,description),cover_id=nullif(coalesce($5,cover_id),''),inbox=coalesce($6,inbox)
             where id=$3`, parent, in.Name, id, in.Description, in.Cover, in.Inbox); e != nil {
				return e
			}
			end, e := trail(ctx, tx, id)
			if e != nil {
				return e
			}
			desc = start + " → " + end
			action = "move"
			if start == end {
				action = "folderInfo"
			}
			if old != in.Name {
				action = "rename"
			}
		}
		revision = rev + 1
		return audit(ctx, tx, u.ID, action, id, in.Name, desc)
	})
	if e != nil {
		return e
	}
	return ok(w, M{"id": id, "revision": revision})
}

var colorRx = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

func (s *Server) tag(w http.ResponseWriter, r *http.Request, u user) error {
	var in struct {
		Name, Color string
		Group       *string
		Position    *int32
		Revision    int64
	}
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
			if u.Role != "admin" && (in.Position != nil || in.Group != nil && *in.Group != "") {
				return denied
			}
			id = randomID()
			_, e = tx.Exec(ctx, "insert into folio_tags(id,name,color,group_id,position) values($1,$2,$3,nullif($4,''),coalesce($5,0))", id, in.Name, in.Color, in.Group, in.Position)
		case "DELETE":
			if e = unusedTerm(ctx, tx, id); e != nil {
				return e
			}
			e = tx.QueryRow(ctx, "delete from folio_tags where id=$1 returning name", id).Scan(&in.Name)
		default:
			var changed string
			e = tx.QueryRow(ctx, `update folio_tags set name=$1,color=$2,group_id=nullif(coalesce($4,group_id),''),position=coalesce($5,position)
             where id=$3 and (revision=$6 or $6=0) returning id`, in.Name, in.Color, id, in.Group, in.Position, in.Revision).Scan(&changed)
			if e == pgx.ErrNoRows {
				return stale
			}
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
