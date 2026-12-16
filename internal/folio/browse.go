package folio

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
)

// Browser windows, selection, change projection and the original /assets API
// must agree about ordering (including ties), filters and access.
type assetQuery struct {
	from, order   string
	args          []any
	planForValues bool
}

func scopeOf(v url.Values) url.Values {
	out := url.Values{}
	for _, k := range []string{"folder", "deep", "collection", "scope", "q", "literal", "tags", "any", "type", "owner", "status", "before", "after", "sort"} {
		if value := v.Get(k); value != "" {
			out.Set(k, value)
		}
	}
	return out
}

func checkScope(ctx context.Context, tx pgx.Tx, u user, v url.Values) error {
	if id := v.Get("collection"); id != "" {
		if _, e := collectionAccess(ctx, tx, u, id); e != nil {
			return e
		}
	}
	if id := v.Get("folder"); id != "" {
		var live bool
		if e := tx.QueryRow(ctx, "select exists(select from folio_folders where id=$1 and trashed_at is null)", id).Scan(&live); e != nil {
			return e
		}
		if !live {
			return missing
		}
	}
	return nil
}

func buildAssetQuery(v url.Values, u user) (assetQuery, error) {
	args := []any{u.ID}
	arg := func(x any) string { args = append(args, x); return fmt.Sprintf("$%d", len(args)) }
	join := " from folio_assets a "
	if v.Get("type") != "" || v.Get("sort") == "size" {
		join += " join folio_blobs b on b.digest=a.digest "
	}
	if v.Get("status") != "" {
		join += " left join folio_restrictions x on x.digest=a.digest "
	}
	where := " where a.trashed_at is null and $1::text<>''"
	if id := v.Get("collection"); id != "" {
		join += " join folio_collection_items pick on pick.asset_id=a.id join folio_collections c on c.id=pick.collection_id "
		where += " and c.id=" + arg(id) + " and " + strings.ReplaceAll(collectionVisibility, "$2", arg(u.Role == "admin"))
	}
	switch v.Get("scope") {
	case "unfiled":
		where += " and " + inboxCondition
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
		where += " and (strpos(lower(concat_ws(' ',a.name,a.note,a.original_name,a.title,a.code,a.source,a.sound,a.purpose,a.limits,case when a.clips='[]'::jsonb then '[]' else jsonb_path_query_array(a.clips,'$[*].label')::text end)),lower(" + x + "))>0"
		if v.Get("literal") != "1" {
			where += " or exists(select from folio_asset_tags m join folio_tags t on m.tag_id=t.id where m.asset_id=a.id and strpos(lower(t.name),lower(" + x + "))>0)"
		}
		where += ")"
	}
	if v.Get("tags") != "" {
		tags := strings.Split(v.Get("tags"), ",")
		if len(tags) > 48 {
			return assetQuery{}, bad("最多筛选 48 个标签")
		}
		slices.Sort(tags)
		tags = slices.Compact(tags)
		list := arg(tags) + "::text[]"
		sub := "select asset_id from folio_asset_tags where tag_id=any(" + list + ")"
		if v.Get("any") != "1" && len(tags) > 1 {
			sub += " group by asset_id having count(*)=cardinality(" + list + ")"
		}
		where += " and a.id in (" + sub + ")"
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
	if v.Get("collection") != "" {
		order = "pick.position,a.id"
	}
	switch v.Get("sort") {
	case "new":
		order = "a.created_at desc,a.id"
	case "name":
		order = "lower(a.name),a.id"
	case "size":
		order = "b.bytes desc,a.id"
	case "old":
		order = "a.created_at,a.id"
	}

	return assetQuery{join + where, " order by " + order, args, v.Get("tags") != "" || v.Get("type") != ""}, nil
}

// Keep the index small. In particular don't aggregate tags, variants or full
// notes for all the rows before the first row actually requested.
type assetRef struct {
	ID       string
	Revision int64
}

// On a deep scope a cached generic plan cannot estimate array cardinality.
// It can multiply tag matches by every descendant (see the M2 plan pair).
// Keep values bound, but plan these variable arrays per execution.
func (q assetQuery) bind(args []any) []any {
	if q.planForValues {
		return append([]any{pgx.QueryExecModeExec}, args...)
	}
	return args
}

func (q assetQuery) index(ctx context.Context, tx pgx.Tx) ([]assetRef, error) {
	sql := "select a.id,a.revision" + q.from + q.order + fmt.Sprintf(" limit %d", maxViewRows+1)
	rows, e := tx.Query(ctx, sql, q.bind(q.args)...)
	if e != nil {
		return nil, e
	}
	refs, e := pgx.CollectRows(rows, pgx.RowToStructByPos[assetRef])
	if len(refs) > maxViewRows {
		return nil, problem{413, "结果过多，请先缩小搜索范围"}
	}
	return refs, e
}

func refIDs(list []assetRef) []string {
	ids := make([]string, len(list))
	for i, a := range list {
		ids[i] = a.ID
	}
	return ids
}

// A primary key lookup on a short list. Keep the frozen order even if a
// sort field was edited between requests. Never return a removed membership.
func assetDetails(ctx context.Context, tx pgx.Tx, u user, scope url.Values, ids []string) ([]M, error) {
	if len(ids) == 0 {
		return []M{}, nil
	}
	args := []any{u.ID, ids}
	sql := "select " + assetFields + assetJoin + " where a.trashed_at is null and a.id=any($2::text[])"
	if c := scope.Get("collection"); c != "" {
		sql += " and exists (select from folio_collection_items i where i.asset_id=a.id and i.collection_id=$3)"
		args = append(args, c)
	}
	rows, e := maps(ctx, tx, sql, args...)
	if e != nil {
		return nil, e
	}
	lookup := make(map[string]M, len(rows))
	for _, a := range rows {
		lookup[a["id"].(string)] = a
	}
	result := make([]M, 0, len(ids))
	for _, id := range ids {
		if a := lookup[id]; a != nil {
			result = append(result, a)
		}
	}
	return result, nil
}

// Older clients still use offset and snapshot=1. Preserve the wire format,
// including the total field on individual rows. An empty past-end page must
// not falsely report that an existing result set has no members.
func (q assetQuery) legacy(ctx context.Context, tx pgx.Tx, u user, scope url.Values, limit, offset int, all bool) (M, error) {
	args := slices.Clone(q.args)
	sql := "select a.id,count(*) over()" + q.from + q.order
	if !all {
		sql += fmt.Sprintf(" limit $%d offset $%d", len(args)+1, len(args)+2)
		args = append(args, limit, offset)
	}
	rows, e := tx.Query(ctx, sql, q.bind(args)...)
	if e != nil {
		return nil, e
	}
	total := 0
	ids, e := pgx.CollectRows(rows, func(row pgx.CollectableRow) (string, error) {
		var id string
		err := row.Scan(&id, &total)
		return id, err
	})
	if e != nil {
		return nil, e
	}
	if !all && len(ids) == 0 && offset != 0 {
		if e = tx.QueryRow(ctx, "select count(*)"+q.from, q.bind(q.args)...).Scan(&total); e != nil {
			return nil, e
		}
	}
	items := make([]M, 0, len(ids))
	for batch := range slices.Chunk(ids, 5000) {
		part, err := assetDetails(ctx, tx, u, scope, batch)
		if err != nil {
			return nil, err
		}
		for _, a := range part {
			a["total"] = total
			delete(a, "media")
		}
		items = append(items, part...)
	}
	return M{"items": items, "total": total}, nil
}

var consistentRead = pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}

func (s *Server) assets(w http.ResponseWriter, r *http.Request, u user) error {
	ctx := r.Context()
	v := r.URL.Query()
	scope := scopeOf(v)
	q, e := buildAssetQuery(scope, u)
	if e != nil {
		return e
	}
	limit := page(v.Get("limit"), 200)
	if limit == 0 {
		limit = 100
	}
	offset := page(v.Get("offset"), 10000000)
	var result M
	e = pgx.BeginTxFunc(ctx, s.DB, consistentRead, func(tx pgx.Tx) error {
		if err := checkScope(ctx, tx, u, scope); err != nil {
			return err
		}
		var err error
		if v.Get("window") == "1" {
			result, err = s.window(ctx, tx, r, u, scope, q, limit, offset, v.Get("around"))
		} else {
			result, err = q.legacy(ctx, tx, u, scope, limit, offset, v.Get("snapshot") == "1")
		}
		return err
	})
	if e != nil {
		return e
	}
	return ok(w, result)
}
