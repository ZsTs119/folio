package folio

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"github.com/jackc/pgx/v5"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestBoundaries(t *testing.T) {
	for _, v := range []string{"", "a/b", "..", ".", "foo\\bar", " bad", "a\x00b"} {
		if validName(v) {
			t.Fatal("invalid name accepted")
		}
	}
	for _, s := range []string{"public", "folio_test,public", "", "pg_catalog"} {
		if validSchema(s) {
			t.Fatal("schema accepted")
		}
	}
	for _, v := range []struct {
		q      string
		lo, hi int64
		valid  bool
	}{
		{"", 0, 99, true}, {"bytes=2-8", 2, 8, true}, {"bytes=-2", 98, 99, true}, {"bytes=91-", 91, 99, true}, {"bytes=80-1024", 80, 99, true}, {"bytes=-", 0, 0, false}, {"bytes=100-", 0, 0, false}, {"bytes=0-5,8-10", 0, 0, false}} {
		a, b, e := byteRange(v.q, 100)
		if (e == nil) != v.valid || a != v.lo || b != v.hi {
			t.Fatal(v.q, a, b, e)
		}
	}
}

type browser struct {
	t *testing.T
	h http.Handler
	c *http.Cookie
}

func (b *browser) req(method, path string, value any, expected int) []byte {
	b.t.Helper()
	var data []byte
	if raw, ok := value.([]byte); ok {
		data = raw
	} else if value != nil {
		data, _ = json.Marshal(value)
	}
	req := httptest.NewRequest(method, Base+path, bytes.NewReader(data))
	req.Header.Set("X-Folio", "1")
	if b.c != nil {
		req.AddCookie(b.c)
	}
	w := httptest.NewRecorder()
	b.h.ServeHTTP(w, req)
	res := w.Result()
	for _, c := range res.Cookies() {
		b.c = c
	}
	if res.StatusCode != expected {
		b.t.Fatalf("%s %s => %d expected %d: %.240s", method, path, res.StatusCode, expected, w.Body.String())
	}
	return w.Body.Bytes()
}
func (b *browser) obj(method, path string, v any) M {
	b.t.Helper()
	var m M
	raw := b.req(method, path, v, 200)
	if e := json.Unmarshal(raw, &m); e != nil {
		b.t.Fatal(e)
	}
	return m
}
func (b *browser) post(path string, v any) M { b.t.Helper(); return b.obj("POST", path, v) }
func (b *browser) login(account, pw string) {
	b.t.Helper()
	b.post("/login", M{"account": account, "password": pw})
}

func isolatedConfig(t *testing.T) Config {
	// A unique temporary database in an explicit loopback-only cluster. Never a live profile.
	dir := t.TempDir()
	pgpass := os.Getenv("FOLIO_CI_KEY")
	if pgpass == "" {
		t.Skip("set FOLIO_CI_KEY for isolated local PostgreSQL tests")
	}
	c := Config{Listen: "127.0.0.1:18674", Schema: "folio_ci", Work: dir, Web: filepath.Join(dir, "web"), MaxBytes: 10 << 30}
	c.Postgres.Host = "127.0.0.1"
	c.Postgres.Port = 55487
	c.Postgres.SSL = "disable"
	c.Postgres.Database = "postgres"
	c.Postgres.Username = "folio_ci"
	c.Postgres.Password = pgpass
	ctx := context.Background()
	conn, e := poolConfig(c)
	if e != nil {
		t.Fatal(e)
	}
	initDB, e := pgx.ConnectConfig(ctx, conn.ConnConfig)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { initDB.Close(ctx) })
	dbName := "folio_ci_" + randomID()
	if _, e = initDB.Exec(ctx, "create database "+dbName); e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() {
		if _, e := initDB.Exec(ctx, "drop database "+dbName); e != nil {
			t.Error(e)
		}
	})
	c.Postgres.Database = dbName
	return c
}

func TestLibraryIntegration(t *testing.T) {
	c := isolatedConfig(t)
	ctx := context.Background()
	var e error
	if e = Migrate(c); e != nil {
		t.Fatal(e)
	}
	if e = Migrate(c); e != nil {
		t.Fatal(e)
	}
	db, e := Database(ctx, c)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	s, e := New(c, db)
	if e != nil {
		t.Fatal(e)
	}
	initial := randomID()
	secret := randomID()
	if e = Bootstrap(ctx, db, "admin", "林青", initial); e != nil {
		t.Fatal(e)
	}
	if Bootstrap(ctx, db, "admin2", "伪", secret) == nil {
		t.Fatal("bootstrap override")
	}
	a := browser{t: t, h: s.Handler()}
	u := browser{t: t, h: a.h}
	for _, origin := range []string{"", "https://invalid.test"} {
		req := httptest.NewRequest("POST", Base+"/login", nil)
		if origin != "" {
			req.Header.Set("X-Folio", "1")
			req.Header.Set("Origin", origin)
		}
		w := httptest.NewRecorder()
		a.h.ServeHTTP(w, req)
		if w.Code != 403 {
			t.Fatal("missing header or unexpected origin accepted")
		}
	}
	a.req("GET", "/assets", nil, 401)
	a.login("admin", initial)
	a.req("GET", "/catalog", nil, 403)
	wrong := a.req("POST", "/me/password", M{"current": randomID(), "password": secret}, 400)
	var problemBody M
	if json.Unmarshal(wrong, &problemBody) != nil || problemBody["code"] != "invalid_current_password" || problemBody["error"] != "当前密码不正确" {
		t.Fatal("wrong password contract")
	}
	a.post("/me/password", M{"current": initial, "password": secret})
	member := a.post("/members", M{"account": "member", "role": "member", "name": "周远", "password": initial})["id"].(string)
	u.login("member", initial)
	u.post("/me/password", M{"current": initial, "password": secret})
	u.req("GET", "/members", nil, 403)
	u.req("GET", "/activity", nil, 403)
	a.req("GET", "/members", nil, 200)
	u.obj("PATCH", "/me", M{"preferences": M{"theme": "dark", "wallpaper": "auto", "reduce": true, "liveWallpaper": false}})
	for _, v := range []any{"yes", nil, 1} {
		u.req("PATCH", "/me", M{"preferences": M{"liveWallpaper": v}}, 400)
	}
	u.obj("PATCH", "/me", M{"preferences": M{"locale": "en"}})
	for _, v := range []any{"fr", nil, 1, true, []string{"en"}} {
		u.req("PATCH", "/me", M{"preferences": M{"locale": v}}, 400)
	}
	u.obj("PATCH", "/me", M{"preferences": M{"wallpaper": "night"}})
	prefs := u.obj("GET", "/me", nil)["preferences"].(M)
	if prefs["locale"] != "en" || prefs["liveWallpaper"] != false || prefs["wallpaper"] != "night" || prefs["theme"] != "dark" || prefs["reduce"] != true {
		t.Fatal("wallpaper settings were not merged independently")
	}
	if a.obj("GET", "/me", nil)["preferences"].(M)["locale"] != "auto" || a.obj("GET", "/me", nil)["preferences"].(M)["liveWallpaper"] != nil {
		t.Fatal("wallpaper preference leaked between members")
	}
	u.req("PATCH", "/me", M{"preferences": M{"theme": "unknown"}}, 400)
	u.req("PATCH", "/me", M{"preferences": M{"reduce": "yes"}}, 400)
	me := a.obj("GET", "/me", nil)
	a.req("PATCH", "/members/"+me["id"].(string), M{"disabled": true}, 400)
	u.req("POST", "/members", M{"role": "admin"}, 403)
	pic := image.NewRGBA(image.Rect(0, 0, 12, 12))
	pic.Set(0, 0, color.RGBA{1, 2, 3, 255})
	var profile bytes.Buffer
	if e = png.Encode(&profile, pic); e != nil {
		t.Fatal(e)
	}
	u.req("POST", "/me/avatar", profile.Bytes(), 200)
	actual := a.req("GET", "/avatars/"+member, nil, 200)
	if !bytes.HasPrefix(actual, []byte{255, 216}) {
		t.Fatal("avatar was not normalized")
	}
	u.obj("PATCH", "/me", M{"clearAvatar": true})
	u.req("GET", "/avatars/"+member, nil, 404)
	if done, e := s.RunOne(ctx); !done || e != nil {
		t.Fatal("old avatar cleanup")
	}
	interrupted := u.post("/uploads", M{"pending": true, "title": "进度", "source": "合成", "naming": "original", "name": "进度.txt", "bytes": 1, "digest": sum("x")})["id"].(string)
	a.req("GET", "/uploads/"+interrupted, nil, 404)
	u.req("POST", "/uploads/"+interrupted+"/sign/1", nil, 409)
	u.req("POST", "/uploads/"+interrupted+"/finish", nil, 400)
	u.req("PUT", "/uploads/"+interrupted+"/parts/1", []byte("y"), 200)
	u.req("POST", "/uploads/"+interrupted+"/finish", nil, 400)
	u.req("GET", "/uploads/"+interrupted, nil, 404)
	abandoned := u.post("/uploads", M{"pending": true, "title": "取消", "source": "合成", "naming": "original", "name": "取消.txt", "bytes": 1, "digest": sum("x")})["id"].(string)
	u.req("DELETE", "/uploads/"+abandoned, nil, 200)
	u.req("GET", "/uploads/"+abandoned, nil, 404)
	p := u.post("/folders", M{"name": "品牌片"})["id"].(string)
	child := u.post("/folders", M{"name": "空镜", "parent": p})["id"].(string)
	u.req("PATCH", "/folders/"+p, M{"parent": child}, 400)
	t1 := u.post("/tags", M{"name": "户外", "color": "#457abc"})["id"].(string)
	t2 := a.post("/tags", M{"name": "海边", "color": "#456789"})["id"].(string)
	u.req("DELETE", "/tags/"+t1, nil, 403)
	u.req("GET", "/catalog", nil, 200)
	doc := []byte("海浪拍摄清单")
	uploadFile := func(name, folder, mode string, data []byte) M {
		t.Helper()
		start := M{"pending": folder == "", "title": "测试素材", "source": "合成", "naming": "original", "name": name, "bytes": len(data), "digest": sum(string(data)), "folder": folder, "mode": mode}
		task := u.post("/uploads", start)
		if task["conflict"] != nil || task["state"] == "done" {
			return task
		}
		path := "/uploads/" + task["id"].(string)
		chunk := int(task["chunkSize"].(float64))
		for n, i := 1, 0; i < len(data); i += chunk {
			url := path + "/parts/" + strconv.Itoa(n)
			u.req("PUT", url, data[i:min(i+chunk, len(data))], 200)
			resumed := u.post("/uploads", start)
			if resumed["id"] != task["id"] {
				t.Fatal("did not resume")
			}
			snap := u.obj("GET", path, nil)
			if len(snap["parts"].([]any)) != n {
				t.Fatal("wrong parts")
			}
			n++
		}
		done := u.post(path+"/finish", nil)
		if done["asset"] != u.post(path+"/finish", nil)["asset"] {
			t.Fatal("non-idempotent finalize")
		}
		return done
	}
	id := uploadFile("海.txt", child, "", doc)["asset"].(string)
	if worked, e := s.RunOne(ctx); !worked || e != nil {
		t.Fatal("worker", e)
	}
	ops := func(id, act, val string) M {
		return M{"action": act, "value": val, "ids": []string{id}, "enabled": true}
	}
	u.post("/batch", ops(id, "favorite", ""))
	u.post("/batch", ops(id, "tag", t1))
	u.post("/batch", ops(id, "note", "素材库备注"))
	search := func(q string) int { return int(u.obj("GET", "/assets?"+q, nil)["total"].(float64)) }
	if search("scope=favorites&folder="+p+"&deep=1&q=备注&tags="+t1+","+t2) != 0 {
		t.Fatal("all tags")
	}
	if search("scope=favorites&folder="+p+"&deep=1&q=备注&tags="+t1+","+t2+"&any=1&after=2020-01-01") != 1 {
		t.Fatal("any tags")
	}
	if search("folder="+p) != 0 || search("type=text&q=户外") != 1 {
		t.Fatal("search")
	}
	u.req("POST", "/batch", ops(id, "trash", ""), 403)
	u.req("POST", "/batch", ops(id, "status", "approved"), 403)
	u.post("/batch", ops(id, "status", "candidate"))
	a.post("/batch", ops(id, "status", "approved"))
	u.req("POST", "/batch", ops(id, "status", "candidate"), 403)
	if string(u.req("GET", "/assets/"+id+"/original", nil, 200)) != string(doc) {
		t.Fatal("mismatched download")
	}
	if uploadFile("海.txt", child, "", []byte("changed"))["conflict"] != "name" {
		t.Fatal("rename")
	}
	alt := uploadFile("海.txt", child, "keep", []byte("changed"))
	if alt["name"] != "海 (2).txt" {
		t.Fatal(alt["name"])
	}
	act := ops(id, "status", "blocked")
	act["reason"] = "待处理"
	a.post("/batch", act)
	if uploadFile("copy.txt", "", "", doc)["conflict"] != "same" {
		t.Fatal("duplicate detection")
	}
	id2 := uploadFile("copy.txt", "", "keep", doc)["asset"].(string)
	if search("status=blocked") != 2 {
		t.Fatal("restriction not shared")
	}
	u.req("POST", "/assets/"+id2+"/download", nil, 403)
	u.req("GET", "/assets/"+id2+"/original", nil, 403)
	u.req("POST", "/bundle", M{"ids": []string{id2}}, 403)
	u.req("POST", "/bundles", M{"ids": []string{id2}}, 403)
	u.req("GET", "/assets/"+id2+"/view/source", nil, 403)
	excerpt := u.obj("GET", "/assets/"+id2+"/view/excerpt", nil)
	if excerpt["text"] == string(doc) || excerpt["restricted"] != true {
		t.Fatal("restricted text excerpt")
	}
	u.req("POST", "/batch", ops(id2, "status", "candidate"), 403)
	u.req("POST", "/batch", ops(id2, "status", "none"), 403)
	a.req("POST", "/batch", M{"ids": []string{id2}, "action": "status", "value": "approved"}, 400)
	if a.obj("GET", "/assets?scope=favorites", nil)["total"].(float64) != 0 {
		t.Fatal("favorites leaked to another user")
	}
	a.post("/batch", ops(id, "status", "approved"))
	u.req("POST", "/bundle", M{"ids": []string{id, id2}}, 200)
	bundleLink := func() string {
		return strings.TrimPrefix(u.post("/bundles", M{"ids": []string{id, id2}})["url"].(string), Base)
	}
	link := bundleLink()
	a.req("GET", link, nil, 404)
	data := u.req("GET", link, nil, 200)
	zr, e := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if e != nil || len(zr.File) != 2 {
		t.Fatal("bad streamed ZIP")
	}
	for _, file := range zr.File {
		rd, e := file.Open()
		if e != nil {
			t.Fatal(e)
		}
		b, e := io.ReadAll(rd)
		rd.Close()
		if e != nil || !bytes.Equal(doc, b) {
			t.Fatal("streamed content mismatch")
		}
	}
	u.req("GET", link, nil, 404)
	link = bundleLink()
	a.post("/batch", act)
	u.req("GET", link, nil, 403)
	a.post("/batch", ops(id, "status", "approved"))
	a.post("/batch", M{"ids": []string{p}, "type": "folder", "action": "trash"})
	if search("") != 1 {
		t.Fatal("recursive trash")
	}
	u.req("GET", "/trash", nil, 403)
	a.req("GET", "/trash", nil, 200)
	u.post("/folders", M{"name": "品牌片"})
	a.post("/trash", M{"action": "restore", "ids": []string{p}})
	if search("") != 3 {
		t.Fatal("restore")
	}
	a.post("/batch", ops(id, "trash", ""))
	a.post("/trash", M{"action": "purge", "confirm": true, "ids": []string{id}})
	if string(u.req("GET", "/assets/"+id2+"/original", nil, 200)) != string(doc) {
		t.Fatal("shared content lost")
	}
	archive := new(bytes.Buffer)
	z := zip.NewWriter(archive)
	f, _ := z.Create("folder/readme.txt")
	_, _ = f.Write(doc)
	_ = z.Close()
	zid := uploadFile("素材.zip", "", "", archive.Bytes())["asset"].(string)
	u.req("GET", "/assets/"+zid+"/archive", nil, 200)
	if u.obj("GET", "/assets/"+zid+"/archive?index=0", nil)["text"] != string(doc) {
		t.Fatal("zip")
	}
	restrictZip := ops(zid, "status", "blocked")
	restrictZip["reason"] = "仅可预览"
	a.post("/batch", restrictZip)
	u.req("GET", "/assets/"+zid+"/archive?index=0", nil, 403)
	if bytes.Contains(u.req("GET", "/assets/"+zid+"/archive", nil, 200), []byte(`"readable":true`)) {
		t.Fatal("archive entry still readable")
	}
	multi := bytes.Repeat([]byte("x"), (16<<20)+10)
	mid := uploadFile("split.bin", "", "", multi)["asset"].(string)
	a.post("/batch", ops(mid, "trash", ""))
	_, e = db.Exec(ctx, "update folio_assets set trashed_at=now()-interval '32 days' where id=$1", mid)
	if e != nil {
		t.Fatal(e)
	}
	if e = s.maintenance(ctx); e != nil {
		t.Fatal(e)
	}
	a.req("GET", "/assets/"+mid+"/original", nil, 404)
	a.req("GET", "/activity?after="+time.Now().AddDate(0, 0, -1).UTC().Format(time.RFC3339), nil, 200)
	a.obj("PATCH", "/members/"+member, M{"password": initial})
	u.req("GET", "/me", nil, 401)
	u.login("member", initial)
	u.req("GET", "/assets", nil, 403)
	u.post("/me/password", M{"current": initial, "password": secret})
	u2 := browser{t: t, h: a.h}
	u2.login("member", secret)
	u.post("/me/revoke", nil)
	u2.req("GET", "/me", nil, 401)
	a.obj("PATCH", "/members/"+member, M{"disabled": true})
	u.req("GET", "/me", nil, 401)
	u.req("POST", "/login", M{"account": "member", "password": secret}, 401)
	a.post("/logout", nil)
	a.req("GET", "/me", nil, 401)
	t.Log("migration and remigration, accounts, tree, hash, multipart, ZIP, authz, expiry and audit OK")
}
