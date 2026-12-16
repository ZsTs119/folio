package folio

import (
	"context"
	"net/http"
	"net/url"
	"slices"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
)

const (
	maxViewRows   = 250000
	maxStoredRows = 1500000
	browseTTL     = 10 * time.Minute
	selectionTTL  = 15 * time.Minute
	maxSelections = 4
)

var viewExpired = problem{410, "浏览位置已过期，请重新载入"}
var selectionExpired = problem{410, "选择已过期，请重新选择素材"}

type viewOwner struct{ session, userID, role string }

func ownerOf(r *http.Request, u user) viewOwner { return viewOwner{sessionKey(r), u.ID, u.Role} }

// A published view is immutable. Concurrent requests always read their own
// version, so an older response cannot mutate an acknowledged version.
type assetView struct {
	owner     viewOwner
	scope     url.Values
	rows      []assetRef
	pending   map[string]bool
	stamp     libraryStamp
	selection bool
}
type viewLease struct {
	view     *assetView
	used     uint64
	expires  time.Time
	receipts map[string]batchReceipt
	bytes    int
}
type viewStore struct {
	mu      sync.Mutex
	entries map[string]*viewLease
	rows    int
	counter uint64
	bytes   int
}

func (v *assetView) weight() int { return len(v.rows) + len(v.pending) }
func (c *viewStore) remove(key string) {
	c.rows -= c.entries[key].view.weight()
	c.bytes -= c.entries[key].bytes
	delete(c.entries, key)
}
func (c *viewStore) forget(session string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for k, e := range c.entries {
		if e.view.owner.session == session {
			c.remove(k)
		}
	}
}

func (c *viewStore) get(key string, owner viewOwner, selection bool) (*assetView, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	if e := c.entries[key]; e != nil {
		if !e.expires.After(now) {
			c.remove(key)
		} else if e.view.owner == owner && e.view.selection == selection {
			c.counter++
			e.used = c.counter
			if !selection {
				e.expires = now.Add(browseTTL)
			}
			return e.view, nil
		}
	}
	if selection {
		return nil, selectionExpired
	}
	return nil, viewExpired
}

// Bound both empty results (entry count) and large queries (row budget).
// Browsing must never displace a valid selection. When capacity really runs
// out fail explicitly instead of silently dropping any part of the selection.
func (c *viewStore) put(v *assetView) (string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	if c.entries == nil {
		c.entries = map[string]*viewLease{}
	}
	for k, e := range c.entries {
		if !e.expires.After(now) {
			c.remove(k)
		}
	}
	ttl, n := browseTTL, 12
	if v.selection {
		ttl, n = selectionTTL, maxSelections
	}
	for {
		own, old, key := 0, "", ""
		for k, e := range c.entries {
			if e.view.owner == v.owner && e.view.selection == v.selection {
				own++
				if old == "" || e.used < c.entries[old].used {
					old = k
				}
			}
			if !e.view.selection && (key == "" || e.used < c.entries[key].used) {
				key = k
			}
		}
		if own >= n {
			c.remove(old)
			continue
		}
		if len(c.entries) < 256 && c.rows+v.weight() <= maxStoredRows {
			break
		}
		if key == "" {
			return "", problem{503, "当前选择较多，请稍后重试"}
		}
		c.remove(key)
	}
	c.counter++
	key := randomID()
	c.entries[key] = &viewLease{view: v, used: c.counter, expires: now.Add(ttl)}
	c.rows += v.weight()
	return key, nil
}

// Library changes are serialized by txDo's transaction-scoped lock. Download
// audits are unrelated and can commit out of order, so never use them as a
// watermark. Private collections and favorites deliberately do not add audit
// entries and need their own signals. The caller reads this and the membership
// within the same repeatable-read snapshot.
type libraryStamp struct {
	event              int64
	collections, stars string
	recent             int64
}

func currentStamp(ctx context.Context, tx pgx.Tx, u user, scope url.Values) (libraryStamp, error) {
	var stamp libraryStamp
	e := tx.QueryRow(ctx, `select
      coalesce((select id from folio_activity_logs where action<>'download' order by id desc limit 1),0),
      coalesce((select md5(string_agg(c.id||':'||c.revision,',' order by c.id))
       from folio_collections c where `+collectionVisibility+`),''),
      coalesce((select md5(string_agg(asset_id,',' order by asset_id)) from folio_favorites where user_id=$1),'')`,
		u.ID, u.Role == "admin").Scan(&stamp.event, &stamp.collections, &stamp.stars)
	if scope.Get("scope") == "recent" {
		stamp.recent = time.Now().Unix() / 30
	}
	return stamp, e
}

func position(rows []assetRef, id string) int {
	if id == "" {
		return -1
	}
	return slices.IndexFunc(rows, func(a assetRef) bool { return a.ID == id })
}
func (v *assetView) page(ctx context.Context, tx pgx.Tx, u user, key string, limit, offset int, around string) (M, error) {
	index := position(v.rows, around)
	if index >= 0 {
		offset = index / limit * limit
	}
	if around != "" && index == -1 && offset >= len(v.rows) {
		offset = max(0, len(v.rows)-1) / limit * limit
	}
	start := min(offset, len(v.rows))
	page := v.rows[start:min(start+limit, len(v.rows))]
	items, e := assetDetails(ctx, tx, u, v.scope, refIDs(page))
	if e != nil {
		return nil, e
	}
	if len(items) != len(page) {
		return nil, stale
	}
	return M{"view": key, "total": len(v.rows), "incoming": len(v.pending), "items": items, "index": index, "offset": offset}, nil
}

func (s *Server) window(ctx context.Context, tx pgx.Tx, r *http.Request, u user, scope url.Values, q assetQuery, limit, offset int, around string) (M, error) {
	owner := ownerOf(r, u)
	key := r.Header.Get("X-Folio-View")
	if key != "" {
		view, e := s.views.get(key, owner, false)
		if e != nil {
			return nil, e
		}
		if view.scope.Encode() != scope.Encode() {
			return nil, stale
		}
		return view.page(ctx, tx, u, key, limit, offset, around)
	}
	stamp, e := currentStamp(ctx, tx, u, scope)
	if e != nil {
		return nil, e
	}
	rows, e := q.index(ctx, tx)
	if e != nil {
		return nil, e
	}
	view := &assetView{owner: owner, scope: scope, rows: rows, stamp: stamp}
	key, e = s.views.put(view)
	if e != nil {
		return nil, e
	}
	return view.page(ctx, tx, u, key, limit, offset, around)
}
