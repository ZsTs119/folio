package folio

import (
	"context"
	"net/http"
	"slices"

	"github.com/jackc/pgx/v5"
)

type changeRequest struct {
	View, Anchor string
	Offset       int
	Offsets      []int
	Watch        map[string]string
	Confirmed    []string
	Accept       bool
	Sort         *string
	Force        bool
}

// Read only committed uploads made after the view was created. Scopes are
// applied by intersecting with the ordered result below. A move, a tag edit
// or a restore can change membership but is not another upload.
func newUploads(ctx context.Context, tx pgx.Tx, uid string, after int64) (map[string]bool, error) {
	rows, e := tx.Query(ctx, `select object_id,user_id=$1 from folio_activity_logs
        where id>$2 and action='upload' order by id limit $3`, uid, after, maxViewRows+1)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var id string
		var own bool
		if e = rows.Scan(&id, &own); e != nil {
			return nil, e
		}
		out[id] = own
		if len(out) > maxViewRows {
			return nil, viewExpired
		}
	}
	return out, rows.Err()
}

// pending holds only matching new identities and whether this account made
// the upload. Accepting an older receipt must not consume a later insert.
func projectView(v *assetView, fresh []assetRef, uploads map[string]bool, in changeRequest, collectionChanged bool) ([]assetRef, map[string]bool, []string, string) {
	old := make(map[string]bool, len(v.rows))
	for _, a := range v.rows {
		old[a.ID] = true
	}
	confirmed := make(map[string]bool, len(in.Confirmed))
	for _, id := range in.Confirmed {
		confirmed[id] = true
	}
	pending := map[string]bool{}
	first := ""
	result := fresh[:0]
	for _, a := range fresh {
		wasVisible := old[a.ID]
		delete(old, a.ID)
		if !wasVisible {
			mine, known := v.pending[a.ID]
			if !known {
				mine = uploads[a.ID]
			}
			_, uploaded := uploads[a.ID]
			if known && in.Accept {
				if first == "" {
					first = a.ID
				}
			} else if (known || uploaded || collectionChanged) && !(mine && confirmed[a.ID]) {
				pending[a.ID] = mine
				continue
			}
		}
		result = append(result, a)
	}
	removed := make([]string, 0, len(old))
	for _, a := range v.rows {
		if old[a.ID] {
			removed = append(removed, a.ID)
		}
	}
	clear(fresh[len(result):])
	if len(result)*2 < len(fresh) {
		result = slices.Clone(result)
	}
	return result, pending, removed, first
}

func sameOrder(a, b []assetRef) bool {
	return slices.EqualFunc(a, b, func(x, y assetRef) bool { return x.ID == y.ID })
}

// Watch media independently of library activity. The worker can finish
// without changing an asset revision. No tracking request reads file bytes.
func changedMedia(ctx context.Context, tx pgx.Tx, watch map[string]string, changed map[string]bool) error {
	if len(watch) == 0 {
		return nil
	}
	ids := make([]string, 0, len(watch))
	for id := range watch {
		ids = append(ids, id)
	}
	rows, e := tx.Query(ctx, "select a.id,"+mediaStamp+assetJoin+" where a.id=any($1::text[]) and a.trashed_at is null", ids)
	if e != nil {
		return e
	}
	defer rows.Close()
	for rows.Next() {
		var id, stamp string
		if e = rows.Scan(&id, &stamp); e != nil {
			return e
		}
		if watch[id] != stamp {
			changed[id] = true
		}
	}
	return rows.Err()
}

func changedDetails(ctx context.Context, tx pgx.Tx, u user, old, next *assetView, in changeRequest) ([]M, error) {
	changed := map[string]bool{}
	if e := changedMedia(ctx, tx, in.Watch, changed); e != nil {
		return nil, e
	}
	if old != next {
		// Only compare resident pages. A digest restriction applies even to
		// references whose own asset revision never changed.
		ids := make([]string, 0, len(in.Offsets)*100)
		for _, start := range in.Offsets {
			if start < 0 || start >= len(next.rows) {
				continue
			}
			for i := start; i < min(start+100, len(next.rows)); i++ {
				a := next.rows[i]
				if old.rows[i].Revision != a.Revision {
					changed[a.ID] = true
				}
				ids = append(ids, a.ID)
			}
		}
		if len(ids) > 0 && old.stamp.event != next.stamp.event {
			rows, e := tx.Query(ctx, `select a.id from folio_assets a where a.id=any($1::text[]) and
              (a.digest in (select t.digest from folio_activity_logs l join folio_assets t on t.id=l.object_id
                 where l.id>$2 and l.action in ('status','preview')) or
               exists(select from folio_activity_logs where action='tag' and detail='DELETE' and id>$2))`, ids, old.stamp.event)
			if e != nil {
				return nil, e
			}
			affected, e := pgx.CollectRows(rows, pgx.RowTo[string])
			if e != nil {
				return nil, e
			}
			for _, id := range affected {
				changed[id] = true
			}
		}
	}
	if len(changed) == 0 {
		return []M{}, nil
	}
	ids := make([]string, 0, len(changed))
	for _, a := range next.rows {
		if changed[a.ID] {
			ids = append(ids, a.ID)
		}
	}
	return assetDetails(ctx, tx, u, next.scope, ids)
}

type statusPatch struct {
	Status string   `json:"status"`
	Reason string   `json:"reason"`
	IDs    []string `json:"ids"`
}

// A restriction changes every reference to a digest. Most of a frozen
// selection can be outside the resident pages. Group identical reasons and
// never send an identity that wasn't in both authorized projections.
func changedStatuses(ctx context.Context, tx pgx.Tx, old, next *assetView) ([]statusPatch, error) {
	rows, err := tx.Query(ctx, `select a.id,case when x.digest is not null then 'blocked' else a.status end,coalesce(x.reason,'')
 from folio_assets a left join folio_restrictions x on x.digest=a.digest
 where a.trashed_at is null and a.digest in (
  select t.digest from folio_activity_logs l join folio_assets t on t.id=l.object_id
  where l.id>$1 and l.action='status')`, old.stamp.event)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var members map[string]bool
	groups := make(map[[2]string]int)
	var out []statusPatch
	for rows.Next() {
		var id, status, reason string
		if err = rows.Scan(&id, &status, &reason); err != nil {
			return nil, err
		}
		if members == nil {
			members = make(map[string]bool, len(old.rows))
			for _, r := range old.rows {
				members[r.ID] = false
			}
			for _, r := range next.rows {
				if _, ok := members[r.ID]; ok {
					members[r.ID] = true
				}
			}
		}
		if !members[id] {
			continue
		}
		k := [2]string{status, reason}
		n, ok := groups[k]
		if !ok {
			n = len(out)
			groups[k] = n
			out = append(out, statusPatch{Status: status, Reason: reason})
		}
		out[n].IDs = append(out[n].IDs, id)
	}
	return out, rows.Err()
}

func (s *Server) collectChanges(ctx context.Context, tx pgx.Tx, u user, v *assetView, in changeRequest) (M, error) {
	if e := checkScope(ctx, tx, u, v.scope); e != nil {
		return nil, e
	}
	scope := v.scope
	if in.Sort != nil {
		scope = scopeOf(scope)
		if *in.Sort == "" {
			scope.Del("sort")
		} else {
			scope.Set("sort", *in.Sort)
		}
	}
	stamp, e := currentStamp(ctx, tx, u, scope)
	if e != nil {
		return nil, e
	}
	next, key := v, in.View
	result := M{"catalog": false, "removed": []string{}}
	first := ""
	if v.stamp != stamp || in.Force || in.Accept || in.Sort != nil || len(in.Confirmed) > 0 {
		if stamp.event < v.stamp.event {
			return nil, viewExpired
		}
		q, e := buildAssetQuery(scope, u)
		if e != nil {
			return nil, e
		}
		current, e := q.index(ctx, tx)
		if e != nil {
			return nil, e
		}
		var uploads map[string]bool
		if stamp.event != v.stamp.event {
			uploads, e = newUploads(ctx, tx, u.ID, v.stamp.event)
			if e != nil {
				return nil, e
			}
		}
		collectionChanged := scope.Get("collection") != "" && stamp.collections != v.stamp.collections
		rows, pending, removed, target := projectView(v, current, uploads, in, collectionChanged)
		next = &assetView{owner: v.owner, scope: scope, rows: rows, pending: pending, stamp: stamp}
		first = target
		result["removed"] = removed
		result["catalog"] = stamp.event != v.stamp.event || stamp.collections != v.stamp.collections
		if stamp.event != v.stamp.event {
			statuses, err := changedStatuses(ctx, tx, v, next)
			if err != nil {
				return nil, err
			}
			if len(statuses) > 0 {
				result["statuses"] = statuses
			}
		}
		key, e = s.views.put(next)
		if e != nil {
			return nil, e
		}
	}
	result["view"], result["total"], result["incoming"] = key, len(next.rows), len(next.pending)
	if next != v && (!sameOrder(v.rows, next.rows) || in.Force || in.Sort != nil) {
		anchor := in.Anchor
		if first != "" {
			anchor = first
		}
		pg, err := next.page(ctx, tx, u, key, 100, max(0, in.Offset), anchor)
		if err != nil {
			return nil, err
		}
		result["page"] = pg
		if first != "" {
			result["first"] = first
		}
	} else {
		patch, err := changedDetails(ctx, tx, u, v, next, in)
		if err != nil {
			return nil, err
		}
		result["patch"] = patch
	}
	if v.stamp.stars != stamp.stars {
		rows, err := tx.Query(ctx, "select asset_id from folio_favorites where user_id=$1", u.ID)
		if err != nil {
			return nil, err
		}
		favorites, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			return nil, err
		}
		result["favorites"] = favorites
	}
	return result, nil
}

func (s *Server) changes(w http.ResponseWriter, r *http.Request, u user) error {
	var in changeRequest
	if e := read(r, &in); e != nil {
		return e
	}
	if len(in.Watch) > 1000 || len(in.Offsets) > 10 || len(in.Confirmed) > 1000 || in.Offset < 0 || in.Offset > 10000000 ||
		(in.Sort != nil && !slices.Contains([]string{"", "new", "old", "size", "name"}, *in.Sort)) {
		return bad("请重新载入当前范围")
	}
	view, e := s.views.get(in.View, ownerOf(r, u), false)
	if e != nil {
		return e
	}
	ctx := r.Context()
	var result M
	e = pgx.BeginTxFunc(ctx, s.DB, consistentRead, func(tx pgx.Tx) error {
		var err error
		result, err = s.collectChanges(ctx, tx, u, view, in)
		return err
	})
	if e != nil {
		return e
	}
	return ok(w, result)
}
