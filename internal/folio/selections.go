package folio

import (
	"context"
	"net/http"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
)

type selectRequest struct {
	View       string
	Start, End *int
}

// Use a compact projection for membership, modifier keys and the inspector.
// Most rows share the same folder, status, tag set and kind. Never return
// notes, clip data, processing details, paths, blob identifiers or media URLs.
type groupSignature struct {
	folder, kind, status, tags, reason string
	favorite                           bool
}

func selectionSummary(ctx context.Context, tx pgx.Tx, u user, items []assetRef) (M, error) {
	rows, e := tx.Query(ctx, `select a.id,a.revision,b.bytes,coalesce(a.folder_id,''),b.kind,
        case when x.digest is not null then 'blocked' else a.status end,
        exists(select from folio_favorites f where f.user_id=$1 and f.asset_id=a.id),
        coalesce((select array_agg(tag_id order by tag_id) from folio_asset_tags t where t.asset_id=a.id),'{}'),
        case when n.ord<=3 or x.digest is not null then a.name else '' end,
        coalesce(x.reason,'')
        from unnest($2::text[]) with ordinality n(id,ord)
        join folio_assets a on a.id=n.id and a.trashed_at is null
        join folio_blobs b on b.digest=a.digest
        left join folio_restrictions x on x.digest=a.digest
        order by n.ord`, u.ID, refIDs(items))
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	groups := []M{}
	dict := map[groupSignature]int{}
	members := make([][4]any, 0, len(items))
	captions := map[string][2]string{}
	for rows.Next() {
		var id, name string
		var rev, size int64
		var tags []string
		var g groupSignature
		if e = rows.Scan(&id, &rev, &size, &g.folder, &g.kind, &g.status, &g.favorite, &tags, &name, &g.reason); e != nil {
			return nil, e
		}
		if items[len(members)] != (assetRef{id, rev}) {
			return nil, stale
		}
		g.tags = strings.Join(tags, "\x00")
		n, ok := dict[g]
		if !ok {
			n = len(groups)
			groups = append(groups, M{"folder": g.folder, "kind": g.kind, "status": g.status, "reason": g.reason, "favorite": g.favorite, "tags": tags})
			dict[g] = n
		}
		members = append(members, [4]any{id, rev, size, n})
		// Subsequent restricted names are resolved on demand in the
		// inspector. A single widely referenced digest must not duplicate
		// the same long reason across hundreds of thousands of captions.
		if name != "" && len(captions) < 23 {
			captions[id] = [2]string{name, g.reason}
		}
	}
	if e = rows.Err(); e != nil {
		return nil, e
	}
	if len(members) != len(items) {
		return nil, stale
	}
	return M{"groups": groups, "members": members, "captions": captions, "total": len(items), "ttl": int(selectionTTL.Seconds())}, nil
}

func (s *Server) selections(w http.ResponseWriter, r *http.Request, u user) error {
	var in selectRequest
	if e := read(r, &in); e != nil {
		return e
	}
	v, e := s.views.get(in.View, ownerOf(r, u), false)
	if e != nil {
		return e
	}
	start, end := 0, len(v.rows)-1
	if in.Start != nil && in.End != nil {
		start, end = *in.Start, *in.End
	}
	if (in.Start == nil) != (in.End == nil) || start < 0 || end < start || end >= len(v.rows) {
		return bad("请重新选择素材范围")
	}
	ctx := r.Context()
	var result M
	e = pgx.BeginTxFunc(ctx, s.DB, consistentRead, func(tx pgx.Tx) error {
		if e := checkScope(ctx, tx, u, v.scope); e != nil {
			return e
		}
		stamp, e := currentStamp(ctx, tx, u, v.scope)
		if e != nil {
			return e
		}
		// New uploads must not enter an existing selection. Existing rows
		// that have left the scope require a new confirmation.
		picked := v.rows[start : end+1]
		if stamp != v.stamp {
			q, err := buildAssetQuery(v.scope, u)
			if err != nil {
				return err
			}
			current, err := q.index(ctx, tx)
			if err != nil {
				return err
			}
			i := 0
			for _, asset := range current {
				if i < len(picked) && asset == picked[i] {
					i++
				}
			}
			if i != len(picked) {
				return stale
			}
		}
		result, e = selectionSummary(ctx, tx, u, picked)
		if e != nil {
			return e
		}
		if err := activeSession(ctx, tx, r, u); err != nil {
			return err
		}
		handle, err := s.views.put(&assetView{owner: v.owner, scope: v.scope, rows: slices.Clone(picked), selection: true})
		result["selection"] = handle
		return err
	})
	if e != nil {
		return e
	}
	return ok(w, result)
}

type selectionCheck struct {
	Missing    []string          `json:"missing"`
	Conflicts  []string          `json:"conflicts"`
	Restricted []string          `json:"restricted"`
	Names      map[string]string `json:"names,omitempty"`
}

// This check never authorizes an action. Each action still applies its own
// role, restriction, quota and destination checks inside the write transaction.
func (s *Server) checkSelection(tx pgx.Tx, r *http.Request, u user, token string, ids []string) (selectionCheck, error) {
	check := selectionCheck{Missing: []string{}, Conflicts: []string{}, Restricted: []string{}, Names: map[string]string{}}
	if len(ids) == 0 || !uniqueIDs(ids, 300) {
		return check, bad("每次请选择 1 到 300 个不同的素材")
	}
	v, e := s.views.get(token, ownerOf(r, u), true)
	if e != nil {
		return check, e
	}
	ctx := r.Context()
	if e = activeSession(ctx, tx, r, u); e != nil {
		return check, e
	}
	if e = checkScope(ctx, tx, u, v.scope); e != nil {
		return check, e
	}
	expected := make(map[string]int64, len(ids))
	for _, id := range ids {
		expected[id] = 0
	}
	for _, a := range v.rows {
		if _, exists := expected[a.ID]; exists {
			expected[a.ID] = a.Revision
		}
	}
	for _, revision := range expected {
		if revision == 0 {
			return check, denied
		}
	}
	rows, e := tx.Query(ctx, `select a.id,a.revision,x.digest is not null,a.name
        from folio_assets a left join folio_restrictions x on x.digest=a.digest
        where a.id=any($1::text[]) and a.trashed_at is null
        and ($2::text='' or exists(select from folio_collection_items where collection_id=$2 and asset_id=a.id))`, ids, v.scope.Get("collection"))
	if e != nil {
		return check, e
	}
	defer rows.Close()
	for rows.Next() {
		var id, name string
		var revision int64
		var blocked bool
		if e = rows.Scan(&id, &revision, &blocked, &name); e != nil {
			return check, e
		}
		if expected[id] != revision {
			check.Conflicts = append(check.Conflicts, id)
			check.Names[id] = name
		}
		if blocked && u.Role != "admin" {
			check.Restricted = append(check.Restricted, id)
			check.Names[id] = name
		}
		delete(expected, id)
	}
	if e = rows.Err(); e != nil {
		return check, e
	}
	for _, id := range ids {
		if _, absent := expected[id]; absent {
			check.Missing = append(check.Missing, id)
		}
	}
	return check, nil
}
func (s *Server) verifySelection(tx pgx.Tx, r *http.Request, u user, ids []string) error {
	token := r.Header.Get("X-Folio-Selection")
	if token == "" {
		return nil
	}
	receipt, e := s.checkSelection(tx, r, u, token, ids)
	if e != nil {
		return e
	}
	if len(receipt.Missing) > 0 {
		return missing
	}
	if len(receipt.Conflicts) > 0 {
		return stale
	}
	return nil
}
func (s *Server) preflight(w http.ResponseWriter, r *http.Request, u user) error {
	var in struct {
		Selection string
		IDs       []string
	}
	if e := read(r, &in); e != nil {
		return e
	}
	var result selectionCheck
	e := pgx.BeginTxFunc(r.Context(), s.DB, consistentRead, func(tx pgx.Tx) error {
		var e error
		result, e = s.checkSelection(tx, r, u, in.Selection, in.IDs)
		return e
	})
	if e != nil {
		return e
	}
	return ok(w, result)
}
