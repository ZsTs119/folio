package folio

import "testing"

func TestLibraryIntegrationExplore(t *testing.T) {
	lib := newLibrary(t)
	u, v := lib.writer, lib.reader
	path := "/me/explore"
	start := M{"owner": lib.wID, "version": "1.1", "action": "open"}
	(&browser{t: t, h: u.h}).req("POST", path, start, 401)
	v.req("POST", path, start, 403)
	// Both sessions begin with the same untouched preferences.
	temp, next := randomID(), randomID()
	lib.admin.obj("PATCH", "/members/"+lib.wID, M{"password": temp})
	u.login("editor", temp)
	u.req("POST", path, start, 403)
	u.post("/me/password", M{"current": temp, "password": next})
	other := &browser{t: t, h: u.h}
	other.login("editor", next)
	u.obj("PATCH", "/me", M{"preferences": M{"wallpaper": "morning", "theme": "light", "reduce": true}})
	for _, entry := range []M{
		{"owner": lib.wID, "action": "open", "version": "1.2"},
		{"owner": lib.wID, "action": "open", "version": "1.1", "page": 2},
		{"owner": lib.wID, "action": "visit", "version": "1.1", "page": 7},
		{"owner": lib.wID, "action": "finish", "version": "1.1"},
		{"owner": lib.wID, "action": "hint", "version": "1.1", "tip": "name"},
		{"owner": lib.wID, "action": "visit", "version": "1.1", "page": 0},
		{"owner": lib.wID, "action": "open", "version": "1.1", "completed": true},
	} {
		u.req("POST", path, entry, 400)
	}
	u.req("PATCH", "/me", M{"preferences": M{"exploreV11": M{"completed": true}}}, 400)
	u.req("PATCH", "/me", M{"preferences": M{"hideTips": 1}}, 400)
	pref := func(b *browser) M { return b.obj("GET", "/me", nil)["preferences"].(M) }
	if pref(u)["exploreV11"] != nil {
		t.Fatal("unexpected initial state")
	}
	// A deep-link visit can use the feature before ever seeing the dialog.
	action := func(b *browser, act, tip string) M {
		return b.post(path, M{"action": act, "tip": tip, "version": "1.1", "owner": lib.wID})
	}
	action(u, "used", "time")
	if action(other, "hint", "time")["granted"] != false {
		t.Fatal("known feature was suggested")
	}
	if u.post(path, start)["granted"] != true || other.post(path, start)["granted"] != false {
		t.Fatal("once per member")
	}
	visit := func(n int) { u.post(path, M{"owner": lib.wID, "version": "1.1", "action": "visit", "page": n}) }
	visit(4)
	if other.post(path, start)["progress"].(M)["page"] != float64(4) {
		t.Fatal("did not resume after dismiss")
	}
	if action(other, "hint", "search")["granted"] != true || action(u, "hint", "search")["granted"] != false {
		t.Fatal("duplicate hint")
	}
	u.obj("PATCH", "/me", M{"preferences": M{"hideTips": true}})
	if action(other, "hint", "multi")["granted"] != false {
		t.Fatal("tips disabled")
	}
	u.obj("PATCH", "/me", M{"preferences": M{"hideTips": false}})
	if action(other, "hint", "multi")["granted"] != true {
		t.Fatal("unseen hint lost")
	}
	visit(6)
	action(u, "finish", "")
	u.post("/logout", nil)
	u.login("editor", next)
	got := pref(u)
	state := got["exploreV11"].(M)
	if state["completed"] != true || len(state["tips"].([]any)) != 3 || got["theme"] != "light" || got["wallpaper"] != "morning" || got["reduce"] != true {
		t.Fatal("lost existing or introduction preferences")
	}
	if u.post(path, start)["granted"] != false || pref(v)["exploreV11"] != nil || pref(lib.admin)["exploreV11"] != nil {
		t.Fatal("account isolation")
	}
	visit(2)
	if other.post(path, start)["progress"].(M)["page"] != float64(2) {
		t.Fatal("manual replay progress")
	}
	if v.post(path, M{"action": "open", "owner": lib.rID, "version": "1.1"})["granted"] != true {
		t.Fatal("new member missed tour")
	}
}
