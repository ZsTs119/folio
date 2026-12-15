package folio

import (
	"net/http"
	"slices"

	"github.com/jackc/pgx/v5"
)

// A missing entry is an existing member's first visit to this edition.
// Hint acknowledgements are independent of the welcome dialog.
type exploreProgress struct {
	Page      int      `json:"page"`
	Completed bool     `json:"completed"`
	Tips      []string `json:"tips"`
}
type exploreEvent struct {
	Owner   string `json:"owner"`
	Version string `json:"version"`
	Action  string `json:"action"`
	Page    int    `json:"page"`
	Tip     string `json:"tip"`
}

func (ev exploreEvent) valid() bool {
	if ev.Version != "1.1" {
		return false
	}
	switch ev.Action {
	case "open", "finish":
		return ev.Page == 0 && ev.Tip == ""
	case "visit":
		return ev.Page >= 1 && ev.Page <= 6 && ev.Tip == ""
	case "hint", "used":
		return ev.Page == 0 && slices.Contains([]string{"folder", "search", "scrub", "multi", "time", "upload"}, ev.Tip)
	}
	return false
}

// A claim and its acknowledgement share one row lock. Even stale tabs can
// never each receive the first automatic dialog (or the same contextual tip).
func (s *Server) explore(w http.ResponseWriter, r *http.Request, u user) error {
	var event exploreEvent
	if err := read(r, &event); err != nil {
		return err
	}
	if event.Owner != u.ID {
		return denied
	}
	if !event.valid() {
		return bad("请检查引导版本与操作")
	}
	var state exploreProgress
	granted := false
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, s.DB, func(tx pgx.Tx) error {
		var hide bool
		if err := tx.QueryRow(ctx, `select coalesce(preferences->'exploreV11','{}'::jsonb),
   coalesce(preferences->'hideTips'='true'::jsonb,false)
   from folio_users where id=$1 and not disabled and not must_change for update`, u.ID).Scan(&state, &hide); err != nil {
			return err
		}
		if err := activeSession(ctx, tx, r, u); err != nil {
			return err
		}
		if state.Tips == nil {
			state.Tips = []string{}
		}
		switch event.Action {
		case "open":
			if state.Page != 0 || state.Completed {
				return nil
			}
			state.Page = 1
			granted = true
		case "visit":
			if state.Page == event.Page && !state.Completed {
				return nil
			}
			state.Page = event.Page
			state.Completed = false
		case "finish":
			if state.Completed {
				return nil
			}
			if state.Page != 6 {
				return bad("请先查看最后一页")
			}
			state.Page = 6
			state.Completed = true
		case "hint", "used":
			if slices.Contains(state.Tips, event.Tip) || (hide && event.Action == "hint") {
				return nil
			}
			granted = event.Action == "hint"
			state.Tips = append(state.Tips, event.Tip)
		}
		_, err := tx.Exec(ctx, `update folio_users
     set preferences=jsonb_set(preferences,'{exploreV11}',$1::jsonb,true) where id=$2`, state, u.ID)
		return err
	})
	if err != nil {
		return err
	}
	return ok(w, M{"granted": granted, "progress": state})
}
