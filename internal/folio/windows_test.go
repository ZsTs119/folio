package folio

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"testing"
	"time"
)

func TestViewStore(t *testing.T) {
	owner := viewOwner{"one", "user", "member"}
	var pool viewStore
	hold := func(sel bool) string {
		k, e := pool.put(&assetView{owner: owner, selection: sel, rows: make([]assetRef, 8)})
		if e != nil {
			t.Fatal(e)
		}
		return k
	}
	selected := hold(true)
	old := hold(false)
	for range 13 {
		hold(false)
	}
	if len(pool.entries) != 13 || pool.rows != 104 {
		t.Fatal("entry or row count")
	}
	if _, e := pool.get(old, owner, false); e != viewExpired {
		t.Fatal("stale retained")
	}
	if _, e := pool.get(selected, owner, false); e != viewExpired {
		t.Fatal("selection used for paging")
	}
	for _, other := range []viewOwner{{"two", "user", "member"}, {"one", "user", "admin"}, {"one", "other", "member"}} {
		if _, e := pool.get(selected, other, true); e != selectionExpired {
			t.Fatal("different session or role admitted")
		}
	}
	expiry := pool.entries[selected].expires
	if _, e := pool.get(selected, owner, true); e != nil || pool.entries[selected].expires != expiry {
		t.Fatal("sliding selection")
	}
	pool.entries[selected].expires = time.Now().Add(-time.Second)
	if _, e := pool.get(selected, owner, true); e != selectionExpired {
		t.Fatal("expired selection")
	}
	pool.forget(owner.session)
	if len(pool.entries) != 0 || pool.rows != 0 {
		t.Fatal("logout")
	}
}

func (b *browser) window(path, view string, status int) M {
	b.t.Helper()
	r := httptest.NewRequest("GET", Base+"/assets?window=1&"+path, nil)
	r.AddCookie(b.c)
	r.Header.Set("X-Folio-View", view)
	w := httptest.NewRecorder()
	b.h.ServeHTTP(w, r)
	if w.Code != status {
		b.t.Fatalf("window status %d, want %d", w.Code, status)
	}
	var out M
	if e := json.Unmarshal(w.Body.Bytes(), &out); e != nil {
		b.t.Fatal(e)
	}
	return out
}

func rowID(n int) string { return fmt.Sprintf("%032x", n) }
func windowFixture(l *libraryFixture, n int) string {
	folder := l.folderID("窗口", "")
	digest := sum("window")
	l.exec("insert into folio_blobs(digest,bytes,object_key,mime,kind,state) values($1,6,'synthetic','image/jpeg','image','ready')", digest)
	l.exec(`insert into folio_assets(id,name,folder_id,owner_id,digest,created_at)
        select lpad(to_hex(i),32,'0'),lpad(i::text,6,'0')||'.jpg',$1,$2,$3,
        now()-interval '1 second'*((i-1)/7) from generate_series(1,$4::int) i`, folder, l.wID, digest, n)
	return folder
}

func TestLibraryIntegrationWindows(t *testing.T) {
	l := newLibrary(t)
	folder := windowFixture(l, 10000)
	u := l.writer
	path := "folder=" + folder
	var token string
	for _, n := range []int{9900, 10000, 101, 100, 1, 9300, 201, 101} {
		page := u.window(path+"&around="+rowID(n), token, 200)
		offset := (n - 1) / 100 * 100
		if page["index"] != float64(n-1) || page["offset"] != float64(offset) || page["total"] != float64(10000) {
			t.Fatalf("position %d", n)
		}
		if token == "" {
			token = page["view"].(string)
		}
		if token == "" || token != page["view"] {
			t.Fatal("wrong window")
		}
		for i, v := range page["items"].([]any) {
			a := v.(M)
			if a["id"] != rowID(offset+i+1) || a["media"] == "" || a["folder"] != folder {
				t.Fatal("entry order")
			}
		}
	}
	past := u.window(path+"&offset=20000", token, 200)
	if len(past["items"].([]any)) != 0 || past["total"] != float64(10000) {
		t.Fatal("past end")
	}
	if u.obj("GET", "/assets?offset=10000", nil)["total"] != float64(10000) {
		t.Fatal("legacy past end")
	}
	if u.window(path+"&around="+rowID(99999), token, 200)["index"] != float64(-1) {
		t.Fatal("absent target")
	}
	l.reader.window(path, token, 410)
	u.window(path+"&sort=name", token, 409)
	u.window("q=0", token, 409)
	u.window("folder="+rowID(123), "", 404)
	l.exec("insert into folio_assets(id,name,folder_id,owner_id,digest) values($1,'新素材',$2,$3,$4)", rowID(10001), folder, l.wID, sum("window"))
	if u.window(path+"&offset=100", token, 200)["items"].([]any)[0].(M)["id"] != rowID(101) {
		t.Fatal("page drift")
	}
	if u.window(path+"&around="+rowID(101), "", 200)["index"] != float64(101) {
		t.Fatal("fresh order")
	}
	l.exec("update folio_assets set trashed_at=now() where id=$1", rowID(101))
	u.window(path+"&offset=100", token, 409)
	u.post("/logout", M{})
	if len(l.views.entries) != 0 {
		t.Fatal("session left behind")
	}
}

func (b *browser) frozenPost(path, token string, in M, status int, op ...string) {
	b.t.Helper()
	body, e := json.Marshal(in)
	if e != nil {
		b.t.Fatal(e)
	}
	r := httptest.NewRequest("POST", Base+path, bytes.NewReader(body))
	r.AddCookie(b.c)
	r.Header.Set("X-Folio", "1")
	r.Header.Set("X-Folio-Selection", token)
	if len(op) > 0 {
		r.Header.Set("X-Folio-Operation", op[0])
	}
	if len(op) > 1 {
		r.Header.Set("X-Folio-Receipt", op[1])
	}
	w := httptest.NewRecorder()
	b.h.ServeHTTP(w, r)
	if w.Code != status {
		b.t.Fatalf("operation status %d, want %d", w.Code, status)
	}
}
func TestLibraryIntegrationChanges(t *testing.T) {
	l := newLibrary(t)
	folder := windowFixture(l, 320)
	u := l.writer
	v := u.window("folder="+folder, "", 200)
	page := v["view"].(string)
	first := v["items"].([]any)[0].(M)
	change := func(view string, opts M, total, incoming int) M {
		t.Helper()
		opts["view"] = view
		result := u.post("/changes", opts)
		if result["incoming"] != float64(incoming) || result["total"] != float64(total) {
			t.Fatalf("changed count %v/%v, want %d/%d", result["total"], result["incoming"], total, incoming)
		}
		return result
	}
	add := func(from, n int, actor string) {
		l.exec(`with added as (insert into folio_assets(id,name,folder_id,owner_id,digest,created_at)
          select lpad(to_hex(i),32,'0'),i||'.jpg',$1,$2,$3,now()+interval '1 second'*$4::int from generate_series($4::int,$5::int) i
          returning id,name) insert into folio_activity_logs(user_id,action,object_id,name) select $2,'upload',id,name from added`, folder, actor, sum("window"), from, from+n-1)
	}
	add(400, 5, l.rID)
	a := change(page, M{}, 320, 5)
	add(405, 7, l.rID)
	b := change(a["view"].(string), M{"confirmed": []string{rowID(405)}}, 320, 12)
	if b["page"] != nil || len(b["patch"].([]any)) != 0 {
		t.Fatal("additions moved the page")
	}
	change(page, M{}, 320, 12) // Replaying an earlier cursor is idempotent.
	add(412, 2, l.rID)
	accept := change(b["view"].(string), M{"accept": true}, 332, 2)
	if accept["first"] != rowID(405) || accept["page"].(M)["index"] != float64(0) {
		t.Fatal("accept position")
	}
	l.admin.post("/batch", M{"action": "trash", "ids": []string{rowID(412)}})
	next := change(accept["view"].(string), M{"sort": "name"}, 332, 1)
	add(414, 1, l.wID)
	own := change(next["view"].(string), M{"confirmed": []string{rowID(414)}}, 333, 1)
	l.exec("update folio_blobs set state='failed'")
	media := change(own["view"].(string), M{"watch": M{rowID(1): first["media"]}}, 333, 1)
	if p := media["patch"].([]any); len(p) != 1 || p[0].(M)["state"] != "failed" {
		t.Fatal("worker not projected")
	}
	u.post("/batch", M{"action": "note", "ids": []string{rowID(3)}, "value": "更新"})
	note := change(media["view"].(string), M{"offsets": []int{0, 100}}, 333, 1)
	if p := note["patch"].([]any); len(p) != 1 || p[0].(M)["note"] != "更新" {
		t.Fatal("note not projected")
	}
	l.admin.post("/batch", M{"action": "status", "ids": []string{rowID(299)}, "value": "blocked", "reason": "限制"})
	blocked := change(note["view"].(string), M{"offsets": []int{0}}, 333, 1)
	if p := blocked["patch"].([]any); len(p) != 100 || p[0].(M)["status"] != "blocked" {
		t.Fatal("all references must be restricted")
	}
	groups := blocked["statuses"].([]any)
	if len(groups) != 1 || groups[0].(M)["status"] != "blocked" || groups[0].(M)["reason"] != "限制" || len(groups[0].(M)["ids"].([]any)) != 333 {
		t.Fatal("selection status must include evicted pages but exclude pending")
	}
	l.reader.req("POST", "/changes", M{"view": blocked["view"]}, 410)
	s := change(blocked["view"].(string), M{"accept": true}, 334, 0)
	if s["first"] != rowID(413) {
		t.Fatal("revoked entry visible")
	}
}

func TestLibraryIntegrationSelections(t *testing.T) {
	l := newLibrary(t)
	folder := windowFixture(l, 10000)
	u := l.writer
	v := u.window("folder="+folder, "", 200)["view"]
	sel := u.post("/selections", M{"view": v})
	mark := sel["selection"].(string)
	ids := sel["members"].([]any)
	if len(ids) != 10000 || len(sel["captions"].(M)) != 3 || len(sel["groups"].([]any)) != 1 {
		t.Fatal("selection projection")
	}
	for i, m := range ids {
		a := m.([]any)
		if len(a) != 4 || a[0] != rowID(i+1) || a[1] != float64(1) || a[2] != float64(6) || a[3] != float64(0) {
			t.Fatal("wrong member")
		}
	}
	span := u.post("/selections", M{"view": v, "start": 99, "end": 100})
	if span["total"] != float64(2) || span["members"].([]any)[1].([]any)[0] != rowID(101) {
		t.Fatal("range")
	}
	u.req("POST", "/selections", M{"view": v, "start": -1, "end": 9}, 400)
	l.reader.req("POST", "/selections/check", M{"selection": mark, "ids": []string{rowID(1)}}, 410)
	fave := func(id string) M { return M{"action": "favorite", "enabled": true, "ids": []string{id}} }
	u.frozenPost("/batch", mark, fave(rowID(1)), 200)
	l.exec("insert into folio_assets(id,name,folder_id,owner_id,digest) values($1,'后到',$2,$3,$4)", rowID(10001), folder, l.wID, sum("window"))
	u.frozenPost("/batch", mark, fave(rowID(10001)), 403)
	l.admin.post("/batch", M{"action": "trash", "ids": []string{rowID(2)}})
	l.admin.post("/batch", M{"action": "status", "value": "blocked", "reason": "禁止", "ids": []string{rowID(3)}})
	check := u.post("/selections/check", M{"selection": mark, "ids": []string{rowID(1), rowID(2), rowID(3)}})
	if len(check["restricted"].([]any)) != 2 || check["missing"].([]any)[0] != rowID(2) || check["conflicts"].([]any)[0] != rowID(3) {
		t.Fatal("preflight")
	}
	if names := check["names"].(M); len(names) != 2 || names[rowID(2)] != nil || names[rowID(1)] == nil || names[rowID(3)] == nil {
		t.Fatal("do not disclose inaccessible captions")
	}
	projection := u.post("/selections", M{"view": u.window("folder="+folder, "", 200)["view"]})
	if len(projection["captions"].(M)) != 23 || projection["groups"].([]any)[0].(M)["reason"] != "禁止" {
		t.Fatal("limit long labels, preserving the reason in the group")
	}
	u.frozenPost("/batch", mark, fave(rowID(2)), 404)
	u.frozenPost("/batch", mark, fave(rowID(3)), 409)
	l.views.entries[mark].expires = time.Now().Add(-time.Second)
	u.frozenPost("/batch", mark, fave(rowID(1)), 410)
}

func TestLibraryIntegrationReceipts(t *testing.T) {
	l := newLibrary(t)
	folder := windowFixture(l, 305)
	u := l.writer
	l.exec("insert into folio_blobs(digest,bytes,object_key,mime,kind,state) values($1,7,'alt','image/jpeg','image','ready')", sum("locked"))
	l.exec("update folio_assets set digest=$1 where id=$2", sum("locked"), rowID(305))
	page := u.window("folder="+folder, "", 200)
	token := u.post("/selections", M{"view": page["view"]})["selection"].(string)
	mutation := func(from, n int) M {
		ids := make([]string, n)
		for i := range ids {
			ids[i] = rowID(i + from)
		}
		return M{"action": "status", "value": "candidate", "ids": ids}
	}
	first, second := mutation(1, 300), mutation(301, 5)
	k1, k2 := randomID(), randomID()
	u.frozenPost("/batch", token, first, 409, k1, "only")
	u.frozenPost("/batch", token, first, 200, k1)
	u.frozenPost("/batch", token, first, 200, k1, "only")
	u.frozenPost("/batch", token, first, 200, k1)
	u.frozenPost("/batch", token, second, 409, k1)
	l.reader.frozenPost("/batch", token, first, 410, k1, "only")
	// A partially failing batch must roll back and remain eligible for retry.
	l.exec("insert into folio_restrictions(digest,reason,user_id) values($1,'不可用',$2)", sum("locked"), l.aID)
	u.frozenPost("/batch", token, second, 403, k2)
	l.exec("delete from folio_restrictions where digest=$1", sum("locked"))
	u.frozenPost("/batch", token, second, 200, k2)
	var n int
	if e := l.DB.QueryRow(t.Context(), "select count(*) from folio_assets where status='candidate'").Scan(&n); e != nil || n != 305 {
		t.Fatal("wrong number of updated assets", n)
	}
	if e := l.DB.QueryRow(t.Context(), "select count(*) from folio_activity_logs where action='status'").Scan(&n); e != nil || n != 305 {
		t.Fatal("replayed successful mutations", n)
	}
	states := u.post("/uploads/states", M{"ids": []string{rowID(1), rowID(305)}})
	if len(states) != 2 || states[rowID(1)] != "ready" {
		t.Fatal("upload projection")
	}
	if len(l.reader.post("/uploads/states", M{"ids": []string{rowID(1)}})) != 0 {
		t.Fatal("another account's task")
	}
	u.post("/logout", M{})
	if l.views.bytes != 0 {
		t.Fatal("unreleased receipts")
	}
}

func TestLibraryIntegrationMixedRename(t *testing.T) {
	l := newLibrary(t)
	folder := windowFixture(l, 301)
	u := l.writer
	page := u.window("folder="+folder, "", 200)
	left := u.post("/selections", M{"view": page["view"], "start": 0, "end": 99})["selection"].(string)
	right := u.post("/selections", M{"view": page["view"], "start": 150, "end": 299})["selection"].(string)
	refs := make([]string, 300)
	ids := make([]string, 300)
	rev := map[string]int64{}
	for i := range ids {
		ids[i] = rowID(i + 1)
		rev[ids[i]] = 1
		if i < 100 {
			refs[i] = left
		}
		if i >= 150 {
			refs[i] = right
		}
	}
	const route = "/batch/names"
	req := M{"ids": ids, "title": "海岸", "start": 1, "revisions": rev}
	names := u.post(route, req)["names"].(M)
	if names[ids[299]] != "海岸_300.jpg" {
		t.Fatal("legacy sequence")
	}
	u.frozenPost(route, left, req, 403)
	req["selections"] = refs
	u.frozenPost(route, left, req, 200)
	u.frozenPost(route, "", req, 400)
	req["selections"] = refs[:299]
	u.frozenPost(route, left, req, 400)
	req["selections"] = refs
	refs[299] = left
	u.frozenPost(route, left, req, 403)
	refs[299] = right
	rev[ids[100]] = 0
	u.frozenPost(route, left, req, 409)
	req["refreshExplicit"] = true
	u.frozenPost(route, left, req, 200)
	rev[ids[299]] = 2
	u.frozenPost(route, left, req, 409)
	req["apply"] = true
	u.frozenPost(route, left, req, 400)
	delete(req, "refreshExplicit")
	rev[ids[100]] = 1
	req["apply"], req["expected"] = true, names
	// One conflict at the very end must leave earlier ranges and explicit
	// picks intact. They are one 300-item transaction, just as before.
	rev[ids[299]] = 2
	op := randomID()
	u.frozenPost(route, left, req, 409, op)
	var changed int
	count := func(want int) {
		t.Helper()
		if e := l.DB.QueryRow(t.Context(), "select count(*) from folio_assets where name like '海岸%'").Scan(&changed); e != nil || changed != want {
			t.Fatal("partial rename", changed)
		}
	}
	count(0)
	rev[ids[299]] = 1
	u.frozenPost(route, left, req, 200, op)
	u.frozenPost(route, left, req, 200, op, "only")
	count(300)
	if e := l.DB.QueryRow(t.Context(), "select count(*) from folio_activity_logs where action='rename'").Scan(&changed); e != nil || changed != 300 {
		t.Fatal("duplicated rename", changed)
	}
	req["ids"] = append(ids, rowID(301))
	u.frozenPost(route, left, req, 400)
	req["ids"] = ids
	l.views.entries[right].expires = time.Now().Add(-time.Second)
	u.frozenPost(route, left, req, 410, op, "only")
}
