package folio

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type libraryFixture struct {
	*Server
	admin, writer, reader *browser
	aID, wID, rID         string
}

func newLibrary(t *testing.T) *libraryFixture {
	t.Helper()
	c := isolatedConfig(t)
	if e := Migrate(c); e != nil {
		t.Fatal(e)
	}
	db, e := Database(t.Context(), c)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(db.Close)
	s, e := New(c, db)
	if e != nil {
		t.Fatal(e)
	}
	p := randomID()
	if e = Bootstrap(t.Context(), db, "library", "管理", p); e != nil {
		t.Fatal(e)
	}
	h := s.Handler()
	a := &browser{t: t, h: h}
	a.login("library", p)
	a.post("/me/password", M{"current": p, "password": randomID()})
	member := func(account string) (*browser, string) {
		password := randomID()
		id := a.post("/members", M{"account": account, "role": "member", "name": account, "password": password})["id"].(string)
		b := &browser{t: t, h: h}
		b.login(account, password)
		b.post("/me/password", M{"current": password, "password": randomID()})
		return b, id
	}
	w, wi := member("editor")
	r, ri := member("reader")
	return &libraryFixture{s, a, w, r, a.obj("GET", "/me", nil)["id"].(string), wi, ri}
}
func (l *libraryFixture) folderID(name, parent string) string {
	return l.writer.post("/folders", M{"name": name, "parent": parent})["id"].(string)
}
func (l *libraryFixture) exec(sql string, args ...any) {
	l.admin.t.Helper()
	if _, e := l.DB.Exec(context.Background(), sql, args...); e != nil {
		l.admin.t.Fatal(e)
	}
}
func (b *browser) list(path string) []M {
	b.t.Helper()
	var rows []M
	if e := json.Unmarshal(b.req("GET", path, nil, 200), &rows); e != nil {
		b.t.Fatal(e)
	}
	return rows
}
func (b *browser) record(key, id string) M {
	b.t.Helper()
	for _, item := range b.obj("GET", "/catalog", nil)[key].([]any) {
		if item.(M)["id"] == id {
			return item.(M)
		}
	}
	b.t.Fatal("missing " + key)
	return nil
}
func TestLibraryIntegrationDirectory(t *testing.T) {
	l := newLibrary(t)
	u := l.writer
	root := l.folderID("样本库", "")
	var child, empty, inbox string
	for i := 0; i < 9; i++ {
		name := fmt.Sprintf("目录 %02d", i)
		if i == 8 {
			name = "90 待整理"
		}
		id := l.folderID(name, root)
		switch i {
		case 0:
			child = id
		case 1:
			empty = id
		case 8:
			inbox = id
		}
	}
	leaf := l.folderID("下级", child)
	tag := u.post("/tags", M{"name": "手机端", "color": "#458aff"})["id"].(string)
	digest := sum("fixture")
	l.exec("insert into folio_blobs(digest,bytes,object_key,mime,kind,state) values($1,7,'synthetic','image/png','image','ready')", digest)
	l.exec("insert into folio_asset_variants values($1,'thumb','synthetic-thumb','image/jpeg',7)", digest)
	l.exec(`insert into folio_assets(id,folder_id,name,digest,owner_id) select md5(i::text),$1,'素材'||i||'.png',$2,$3 from generate_series(1,51) i`, leaf, digest, l.wID)
	l.exec("insert into folio_asset_tags select id,$1 from folio_assets", tag)
	l.exec("insert into folio_assets(id,folder_id,name,digest,owner_id) values(md5('p'),$1,'待选.png',$2,$3),(md5('n'),null,'旧项.png',$2,$3)", inbox, digest, l.wID)
	f := u.record("folders", root)
	if f["children"] != float64(9) || f["count"] != float64(0) || f["total"] != float64(52) || f["images"] != float64(52) {
		t.Fatal("wrong recursive stats")
	}
	count := func(filter string) int { return int(u.obj("GET", "/assets?"+filter, nil)["total"].(float64)) }
	if count("folder="+root) != 0 || count("folder="+root+"&deep=1") != 52 || count("folder="+empty+"&deep=1&tags="+tag) != 0 || count("tags="+tag) != 51 || count("scope=unfiled") != 2 {
		t.Fatal("scope mismatch")
	}
	if count("q=手机端") != 51 || count("q=手机端&literal=1") != 0 || count("q=素材&literal=1&tags="+tag) != 51 {
		t.Fatal("text search must stay distinct from tag suggestions")
	}
	f = u.record("folders", child)
	id := f["covers"].([]any)[1].(string)
	u.obj("PATCH", "/folders/"+child, M{"cover": id, "description": "目录说明", "revision": f["revision"]})
	if u.record("folders", child)["covers"].([]any)[0] != id {
		t.Fatal("cover ignored")
	}
	u.req("PATCH", "/folders/"+child, M{"description": "stale", "revision": f["revision"]}, 409)
	u.req("PATCH", "/folders/"+empty, M{"cover": id}, 400)
	l.admin.post("/batch", M{"action": "status", "ids": []string{id}, "value": "blocked", "reason": "test"})
	if len(u.record("folders", root)["covers"].([]any)) != 0 {
		t.Fatal("restricted cover")
	}
	u.req("PATCH", "/folders/"+empty, M{"inbox": true}, 403)
	l.admin.post("/batch", M{"action": "trash", "type": "folder", "ids": []string{child}})
	if count("folder="+root+"&deep=1") != 1 {
		t.Fatal("trash included")
	}
	u.req("GET", "/assets/"+id, nil, 404)
}

func TestLibraryIntegrationInbox(t *testing.T) {
	l := newLibrary(t)
	u := l.writer
	known := l.folderID("已有产品", "")
	in := planned("完整原名.txt", "", "pending")
	in["relative"] = "新一批/子目录"
	if len(u.plan(in)[0]["missing"].([]any)) == 0 {
		t.Fatal("no explicit target")
	}
	in["pending"] = true
	if len(u.plan(in)[0]["missing"].([]any)) != 2 {
		t.Fatal("inbox needs description and source")
	}
	in["title"] = "临时素材"
	in["source"] = "合成"
	in["relative"] = "已有产品/子目录"
	u.req("POST", "/uploads", u.plan(in)[0]["input"], 400)
	if u.record("folders", known)["inbox"] != false {
		t.Fatal("changed existing folder")
	}
	in["relative"] = "新一批/子目录"
	p := u.plan(in)[0]
	if len(u.obj("GET", "/catalog", nil)["folders"].([]any)) != 1 || len(p["missing"].([]any)) != 0 {
		t.Fatal("bad inbox preflight")
	}
	result := u.sendFile(in, []byte("pending"))
	dest := result["folder"].(string)
	if u.record("folders", dest)["inbox"] != true || u.obj("GET", "/assets?scope=unfiled&owner="+l.wID, nil)["total"] != float64(1) {
		t.Fatal("missing inbox subtree")
	}
	if u.obj("GET", "/assets?scope=unfiled&owner="+l.rID, nil)["total"] != float64(0) {
		t.Fatal("wrong owner")
	}
	in = planned("另一个原名.txt", known, "inbox")
	in["relative"] = "整理组/90 待整理/子目录"
	if len(u.plan(in)[0]["missing"].([]any)) != 2 {
		t.Fatal("new historical alias lost requirements")
	}
	if len(u.plan(planned("clipboard.png", known, "clip"))[0]["missing"].([]any)) == 0 {
		t.Fatal("clipboard placeholder is not descriptive")
	}
}

func TestLibraryIntegrationRules(t *testing.T) {
	l := newLibrary(t)
	a, u := l.admin, l.writer
	root := l.folderID("第一组", "")
	second := l.folderID("第二组", "")
	child := l.folderID("子级", root)
	gid := a.post("/groups", M{"name": "用途", "position": 3})["id"].(string)
	tag := a.post("/tags", M{"name": "成片", "color": "#1265dc", "group": gid})["id"].(string)
	u.req("POST", "/groups", M{"name": "用途二"}, 403)
	moved := M{"ids": []string{tag}, "group": gid, "revisions": M{tag: 1}}
	u.req("PATCH", "/tags/group", moved, 403)
	a.req("PATCH", "/tags/group", moved, 200)
	a.req("PATCH", "/tags/group", moved, 409)
	u.req("POST", "/tags", M{"name": "广告", "color": "#cccccc", "group": gid}, 403)
	path := "/folders/" + root + "/rules"
	sub := "/folders/" + child + "/rules"
	version := a.obj("GET", path, nil)["version"]
	before := u.obj("GET", sub, nil)["version"]
	rule := M{"version": version, "local": M{"source": "授权拍摄", "tags": []string{tag}, "groups": []string{gid}, "requireTags": true}}
	u.req("PUT", path, rule, 403)
	a.req("PUT", path, M{"version": version, "local": M{"status": "approved"}}, 400)
	if a.obj("PUT", path, rule)["affected"] != float64(2) {
		t.Fatal("affected")
	}
	a.req("PUT", path, rule, 409)
	a.req("DELETE", "/tags/"+tag, nil, 409)
	a.req("DELETE", "/groups/"+gid, M{"revision": 1}, 409)
	inherited := u.obj("GET", sub, nil)
	if inherited["version"] == before || inherited["effective"].(M)["source"] != "授权拍摄" || inherited["origins"].(M)["tags"] != root {
		t.Fatal("chain")
	}
	info := a.obj("PUT", sub, M{"version": inherited["version"], "local": M{"source": "外部", "tags": []string{}}})
	if info["effective"].(M)["source"] != "外部" || len(info["effective"].(M)["tags"].([]any)) != 0 || info["effective"].(M)["requireTags"] != true {
		t.Fatal("field override")
	}
	info = a.obj("PUT", sub, M{"version": info["version"], "local": M{"inherit": false}})
	if info["effective"].(M)["requireTags"] != false {
		t.Fatal("disable")
	}
	info = a.obj("PUT", sub, M{"version": info["version"], "local": M{}})
	if info["effective"].(M)["source"] != "授权拍摄" {
		t.Fatal("restore")
	}
	u.obj("PATCH", "/folders/"+child, M{"parent": second})
	if u.obj("GET", sub, nil)["effective"].(M)["source"] != "" {
		t.Fatal("stale path")
	}
	digest := sum("sample")
	id := randomID()
	l.exec("insert into folio_blobs(digest,bytes,object_key,mime,kind,state,duration_ms) values($1,6,'sample','video/mp4','video','ready',12000)", digest)
	l.exec("insert into folio_assets(id,folder_id,name,digest,owner_id,note) values($1,$2,'HYB-0051_片段.mp4',$3,$4,'旧备注')", id, child, digest, l.wID)
	resource := "/assets/" + id
	for _, p := range []M{{"start": 3000, "end": 2000}, {"start": -1, "end": 1000}, {"start": 11000, "end": 12001}} {
		u.req("PATCH", resource, M{"revision": 1, "clips": []M{p}}, 400)
	}
	updated := u.obj("PATCH", resource, M{"revision": 1, "purpose": "室外投放", "clips": []M{{"start": 700, "end": 12000, "label": "片段"}}})
	if updated["note"] != "旧备注" || updated["revision"] != float64(2) {
		t.Fatal("lost note")
	}
	l.reader.req("PATCH", resource, M{"revision": 1, "note": "冲突"}, 409)
	u.post("/batch", M{"action": "rename", "ids": []string{id}, "value": "片段.mp4"})
	legacy := u.obj("GET", resource, nil)
	if legacy["code"] != "HYB-0051" || legacy["original"] != "" || u.obj("GET", "/assets?literal=1&q=HYB-0051", nil)["total"] != float64(1) {
		t.Fatal("lost legacy number or inferred an unknown original")
	}
	if u.obj("GET", "/assets?q=室外投放", nil)["total"] != float64(1) {
		t.Fatal("metadata lookup")
	}
	u.post("/batch", M{"action": "tags", "ids": []string{id}, "add": []string{tag}})
	if len(u.obj("GET", resource, nil)["tags"].([]any)) != 1 {
		t.Fatal("tags")
	}
}

func (b *browser) plan(in ...M) []M {
	b.t.Helper()
	out := b.post("/uploads/plan", M{"items": in})["items"].([]any)
	result := []M{}
	for _, v := range out {
		result = append(result, v.(M))
	}
	return result
}
func (b *browser) sendFile(in M, data []byte) M {
	b.t.Helper()
	p := b.plan(in)[0]
	if len(p["missing"].([]any)) > 0 {
		b.t.Fatal(p["missing"])
	}
	start := b.post("/uploads", p["input"])
	if start["state"] == "done" {
		return start
	}
	if start["conflict"] != nil {
		b.t.Fatalf("unexpected %v", start["conflict"])
	}
	url := "/uploads/" + start["id"].(string)
	b.req("PUT", url+"/parts/1", data, 200)
	return b.post(url+"/finish", nil)
}
func planned(name, folder, data string) M {
	return M{"itemKey": randomID(), "name": name, "folder": folder, "bytes": len(data), "digest": sum(data)}
}
func TestLibraryIntegrationPlanning(t *testing.T) {
	l := newLibrary(t)
	u, a := l.writer, l.admin
	root := l.folderID("入库测试", "")
	sub := l.folderID("项目", root)
	g := a.post("/groups", M{"name": "场景"})["id"].(string)
	tag := a.post("/tags", M{"name": "测试室", "group": g, "color": "#55aacc"})["id"].(string)
	rules := "/folders/" + sub + "/rules"
	version := a.obj("GET", rules, nil)["version"]
	r := a.obj("PUT", rules, M{"local": M{"groups": []string{g}, "tags": []string{tag}, "status": "candidate", "source": "现场", "requireTitle": true}, "version": version})
	u.req("POST", "/uploads", M{"name": "IMG_8888.MOV", "bytes": 5, "digest": sum("hello")}, 400)
	u.req("POST", "/uploads", M{"folder": sub, "name": "IMG_8888.MOV", "bytes": 5, "digest": sum("hello")}, 400)
	var batch []M
	for i := 1; i <= 12; i++ {
		input := planned(fmt.Sprintf("HYB-%03d.MOV", i), root, fmt.Sprintf("file-%02d", i))
		input["sequence"] = i
		input["relative"] = "项目/镜头"
		if i <= 9 {
			input["title"] = "机位演示"
		}
		batch = append(batch, input)
	}
	plans := u.plan(batch...)
	if len(u.obj("GET", "/catalog", nil)["folders"].([]any)) != 2 {
		t.Fatal("precheck wrote folders")
	}
	for i, p := range plans {
		if (len(p["missing"].([]any)) == 0) != (i < 9) {
			t.Fatalf("wrong missing %d", i)
		}
		if i >= 9 {
			continue
		}
		if p["next"] != fmt.Sprintf("机位演示_%03d.mov", i+1) {
			t.Fatal("preview name")
		}
		in := p["input"].(M)
		if in["source"] != "现场" || in["tags"].([]any)[0] != tag {
			t.Fatal("wrong target rules")
		}
		task := u.post("/uploads", in)
		if i == 0 && len(u.obj("GET", "/catalog", nil)["folders"].([]any)) != 2 {
			t.Fatal("ghost folder before registration")
		}
		base := "/uploads/" + task["id"].(string)
		u.req("PUT", base+"/parts/1", []byte(fmt.Sprintf("file-%02d", i+1)), 200)
		result := u.post(base+"/finish", nil)
		if result["asset"] != u.post(base+"/finish", nil)["asset"] || result["asset"] != u.post("/uploads", in)["asset"] {
			t.Fatal("duplicate retry")
		}
		asset := u.obj("GET", "/assets/"+result["asset"].(string), nil)
		if asset["name"] != p["next"] || asset["original"] != in["name"] || asset["code"] != fmt.Sprintf("HYB-%03d", i+1) || asset["status"] != "candidate" {
			t.Fatal("registered data")
		}
	}
	if u.obj("GET", "/assets?q=HYB-009", nil)["total"] != float64(1) {
		t.Fatal("source id")
	}
	// V1.0 sessions used an empty item key and a fully resolved destination.
	legacy := M{"name": "旧任务.txt", "folder": root, "digest": sum("old"), "bytes": 3}
	session := u.post("/uploads", legacy)["id"].(string)
	u.req("PUT", "/uploads/"+session+"/parts/1", []byte("old"), 200)
	l.exec("update folio_uploads set plan='{}' where id=$1", session)
	adopt := planned("旧任务.txt", root, "old")
	payloadOld := u.plan(adopt)[0]["input"]
	if l.reader.post("/uploads", payloadOld)["id"] == session {
		t.Fatal("cross-account adoption")
	}
	if u.post("/uploads", payloadOld)["id"] != session {
		t.Fatal("lost pre-upgrade task")
	}
	doneOld := u.post("/uploads/"+session+"/finish", nil)
	if u.post("/uploads", payloadOld)["asset"] != doneOld["asset"] {
		t.Fatal("unstable legacy adoption")
	}
	in := planned("HYB-010.mov", sub, "file-01")
	in["title"] = "复用"
	in["mode"] = "keep"
	in["tags"] = []string{}
	u.req("POST", "/uploads", u.plan(in)[0]["input"], 400)
	in["tags"] = []string{tag}
	payload := u.plan(in)[0]["input"]
	reused := u.post("/uploads", payload)
	if reused["reused"] != true || u.post("/uploads", payload)["asset"] != reused["asset"] {
		t.Fatal("reuse retry")
	}
	id := reused["asset"].(string)
	a.post("/batch", M{"ids": []string{id}, "action": "status", "value": "blocked", "reason": "示例"})
	in["itemKey"] = randomID()
	copy := u.post("/uploads", u.plan(in)[0]["input"])
	u.req("GET", "/assets/"+copy["asset"].(string)+"/original", nil, 403)
	// Interleave two live upload sessions. The advisory lock must allocate distinct final names.
	var sessions []string
	for _, data := range []string{"left", "right"} {
		input := planned("record.txt", sub, data)
		input["title"] = "文字"
		task := u.post("/uploads", u.plan(input)[0]["input"])
		base := "/uploads/" + task["id"].(string)
		u.req("PUT", base+"/parts/1", []byte(data), 200)
		sessions = append(sessions, base)
	}
	for i, base := range sessions {
		if u.post(base+"/finish", nil)["name"] != fmt.Sprintf("文字_%03d.txt", i+1) {
			t.Fatal("number collision")
		}
	}
	// Two people chose the same bytes before either one committed. A name
	// collision decision cannot implicitly consent to a new duplicate.
	other := planned("并发副本.txt", root, "same-new")
	pending := u.plan(other)[0]["input"].(M)
	first := u.post("/uploads", pending)
	retryBase := "/uploads/" + first["id"].(string)
	u.req("PUT", retryBase+"/parts/1", []byte("same-new"), 200)
	original := l.reader.sendFile(planned("已入库.txt", root, "same-new"), []byte("same-new"))
	conflict := u.post(retryBase+"/finish", nil)
	if conflict["conflict"] != "same" || conflict["existing"] != original["asset"] || u.obj("GET", "/assets?q=并发副本", nil)["total"] != float64(0) {
		t.Fatal("late duplicate committed without confirmation")
	}
	pending["mode"] = "number"
	if u.post("/uploads", pending)["conflict"] != "same" {
		t.Fatal("name collision approval leaked to same-content reuse")
	}
	pending["mode"] = "keep"
	if u.post("/uploads", pending)["id"] != first["id"] || len(u.obj("GET", retryBase, nil)["parts"].([]any)) != 1 {
		t.Fatal("late duplicate lost parts")
	}
	duplicate := u.post(retryBase+"/finish", nil)
	if duplicate["asset"] == nil || duplicate["asset"] == original["asset"] || u.post(retryBase+"/finish", nil)["asset"] != duplicate["asset"] {
		t.Fatal("explicit reuse after late conflict")
	}
	in = planned("detail.txt", sub, "hello")
	in["title"] = "规则变动"
	item := u.plan(in)[0]["input"]
	base := "/uploads/" + u.post("/uploads", item)["id"].(string)
	u.req("PUT", base+"/parts/1", []byte("hello"), 200)
	a.obj("PUT", rules, M{"local": M{"requireSource": true}, "version": r["version"]})
	u.req("POST", base+"/finish", nil, 409)
	u.req("POST", "/uploads", item, 409)
	in["source"] = "补充"
	if "/uploads/"+u.post("/uploads", u.plan(in)[0]["input"])["id"].(string) != base {
		t.Fatal("did not reuse verified data")
	}
	if len(u.obj("GET", base, nil)["parts"].([]any)) != 1 {
		t.Fatal("lost assembled parts")
	}
	u.post(base+"/finish", nil)
}

func TestLibraryIntegrationMedia(t *testing.T) {
	for _, name := range []string{"ffmpeg", "ffprobe"} {
		if _, e := exec.LookPath(name); e != nil {
			t.Skip("requires local media tools")
		}
	}
	l := newLibrary(t)
	u := l.writer
	folder := l.folderID("媒体样本", "")
	dir := t.TempDir()
	encode := func(name string, args ...string) []byte {
		file := filepath.Join(dir, name)
		cmd := exec.CommandContext(t.Context(), "ffmpeg", append(append([]string{"-v", "error", "-nostdin", "-filter_threads", "1", "-threads", "1"}, args...), "-threads", "1", file)...)
		if output, e := cmd.CombinedOutput(); e != nil {
			t.Fatalf("synthetic media: %v %.350s", e, output)
		}
		data, e := os.ReadFile(file)
		if e != nil {
			t.Fatal(e)
		}
		return data
	}
	video := encode("tone.mp4", "-f", "lavfi", "-i", "testsrc2=duration=1:size=160x90:rate=10", "-f", "lavfi", "-i", "sine=frequency=300:duration=1", "-c:v", "libx264", "-c:a", "aac")
	silent := encode("silent.mp4", "-i", filepath.Join(dir, "tone.mp4"), "-an", "-c:v", "copy")
	help, _ := exec.CommandContext(t.Context(), "ffmpeg", "-hide_banner", "-h", "full").Output()
	var rotated []byte
	if bytes.Contains(help, []byte("-display_rotation")) {
		rotated = encode("rotate.mov", "-display_rotation", "90", "-i", filepath.Join(dir, "tone.mp4"), "-c", "copy")
	} else {
		rotated = encode("rotate.mov", "-i", filepath.Join(dir, "tone.mp4"), "-metadata:s:v:0", "rotate=90", "-c", "copy")
	}
	wav := encode("sound.wav", "-f", "lavfi", "-i", "sine=frequency=500:duration=1", "-c:a", "pcm_s16le")
	var pic bytes.Buffer
	img := image.NewNRGBA(image.Rect(0, 0, 80, 60))
	img.Set(30, 30, color.NRGBA{R: 128, A: 90})
	if e := png.Encode(&pic, img); e != nil {
		t.Fatal(e)
	}
	for _, v := range []struct {
		name         string
		data         []byte
		w, h, tracks int
	}{
		{"有声.mp4", video, 160, 90, 1}, {"无声.mp4", silent, 160, 90, 0}, {"旋转.mov", rotated, 90, 160, 1}, {"音频.wav", wav, 0, 0, 1}, {"透明.png", pic.Bytes(), 80, 60, 0}, {"文件.bin", []byte("binary"), 0, 0, -1},
	} {
		r := u.sendFile(planned(v.name, folder, string(v.data)), v.data)
		base := "/assets/" + r["asset"].(string)
		if done, e := l.RunOne(t.Context()); e != nil || !done {
			t.Fatal("worker", e)
		}
		meta := u.obj("GET", base, nil)
		if meta["state"] != "ready" || meta["width"] != float64(v.w) || meta["height"] != float64(v.h) || v.tracks >= 0 && meta["details"].(M)["tracks"] != float64(v.tracks) {
			t.Fatalf("metadata %s %v %v %v %v", v.name, meta["state"], meta["width"], meta["height"], meta["details"])
		}
		if !bytes.Equal(v.data, u.req("GET", base+"/original", nil, 200)) {
			t.Fatal("bytes changed")
		}
		req := httptest.NewRequest("GET", Base+base+"/original", nil)
		req.AddCookie(u.c)
		req.Header.Set("Range", "bytes=-3")
		out := httptest.NewRecorder()
		u.h.ServeHTTP(out, req)
		if out.Code != 206 || !bytes.Equal(out.Body.Bytes(), v.data[len(v.data)-3:]) {
			t.Fatal("range")
		}
		if v.tracks >= 0 {
			u.req("GET", base+"/view/preview", nil, 200)
		}
	}
}

func TestLibraryIntegrationCollections(t *testing.T) {
	l := newLibrary(t)
	a, u, v := l.admin, l.writer, l.reader
	f1 := l.folderID("甲", "")
	f2 := l.folderID("乙", "")
	x := u.sendFile(planned("甲.txt", f1, "first"), []byte("first"))["asset"].(string)
	y := u.sendFile(planned("乙.txt", f2, "second"), []byte("second"))["asset"].(string)
	private := u.post("/collections", M{"name": "个人"})
	pid := private["id"].(string)
	privateURL := "/collections/" + pid
	u.post(privateURL+"/items", M{"ids": []string{x}, "action": "add", "revision": private["revision"]})
	for _, b := range []*browser{a, v} {
		b.req("GET", privateURL, nil, 404)
		b.req("GET", "/assets?collection="+pid, nil, 404)
		if len(b.list("/collections")) > 0 {
			t.Fatal("private list leaked")
		}
	}
	team := u.post("/collections", M{"name": "协作集", "team": true, "members": []string{l.rID}})
	id := team["id"].(string)
	base := "/collections/" + id
	revision := team["revision"]
	if team["manage"] != true || v.obj("GET", base, nil)["edit"] != false || a.obj("GET", base, nil)["manage"] != true {
		t.Fatal("bad ACL")
	}
	change := M{"ids": []string{x, y}, "action": "add", "revision": revision}
	v.req("POST", base+"/items", change, 403)
	res := u.post(base+"/items", change)
	if res["count"] != float64(2) {
		t.Fatal("items")
	}
	change["revision"] = res["revision"]
	res = u.post(base+"/items", change)
	if res["count"] != float64(0) {
		t.Fatal("duplicate reference")
	}
	info := u.obj("PATCH", base, M{"revision": res["revision"], "editable": true})
	v.req("PATCH", base, M{"revision": info["revision"], "members": []string{}}, 403)
	v.req("DELETE", base, M{"revision": info["revision"]}, 403)
	v.req("PATCH", base, M{"revision": revision, "description": "old"}, 409)
	info = v.obj("PATCH", base, M{"revision": info["revision"], "description": "共同维护"})
	v.req("PATCH", base, M{"revision": info["revision"], "cover": x}, 400)
	res = v.post(base+"/items", M{"ids": []string{y}, "before": x, "action": "move", "revision": info["revision"]})
	list := v.obj("GET", "/assets?collection="+id, nil)["items"].([]any)
	if len(list) != 2 || list[0].(M)["id"] != y {
		t.Fatal("manual order")
	}
	a.post("/batch", M{"action": "trash", "ids": []string{x}})
	if u.record("collections", id)["total"] != float64(1) {
		t.Fatal("trashed item visible")
	}
	a.post("/trash", M{"action": "restore", "ids": []string{x}})
	if u.record("collections", id)["total"] != float64(2) {
		t.Fatal("reference lost")
	}
	res = v.post(base+"/items", M{"ids": []string{y}, "action": "remove", "revision": res["revision"]})
	if v.obj("GET", "/assets/"+y, nil)["folder"] != f2 {
		t.Fatal("removed original")
	}
	ticket := strings.TrimPrefix(v.post("/bundles", M{"ids": []string{x}, "collection": id})["url"].(string), Base)
	info = u.obj("PATCH", base, M{"revision": res["revision"], "members": []string{}})
	v.req("GET", ticket, nil, 404)
	v.req("POST", "/bundles/plan", M{"collection": id}, 404)
	v.req("GET", base, nil, 404)
	v.req("GET", "/assets?collection="+id, nil, 404)
	v.req("POST", base+"/items", change, 404)
	a.req("DELETE", base, M{"revision": info["revision"]}, 200)
	if string(u.req("GET", "/assets/"+x+"/original", nil, 200)) != "first" || u.obj("GET", privateURL, nil)["total"] != float64(1) {
		t.Fatal("original or other collection lost")
	}
}

func TestLibraryIntegrationOrganize(t *testing.T) {
	l := newLibrary(t)
	u, v := l.writer, l.reader
	root := l.folderID("发布", "")
	f1 := l.folderID("中文", root)
	f2 := l.folderID("英文", root)
	to := l.folderID("合并", "")
	x := u.sendFile(planned("说明.txt", f1, "first"), []byte("first"))["asset"].(string)
	y := u.sendFile(planned("说明.txt", f2, "second"), []byte("second"))["asset"].(string)
	ids := []string{x, y}
	plan := u.post("/bundles/plan", M{"folder": root})
	if plan["available"] != float64(2) || plan["selected"] != float64(2) {
		t.Fatal("pack plan")
	}
	// A stale package cannot be replayed. The same small part can be reissued without rebuilding the selection.
	ticket := u.post("/bundles", M{"ids": ids, "folder": root})["url"].(string)
	token := strings.TrimPrefix(ticket, Base+"/bundles/")
	l.downloads.mu.Lock()
	prior := l.downloads.tickets[token]
	prior.expires = time.Now().Add(-time.Second)
	l.downloads.tickets[token] = prior
	l.downloads.mu.Unlock()
	u.req("GET", strings.TrimPrefix(ticket, Base), nil, 410)
	u.req("GET", strings.TrimPrefix(ticket, Base), nil, 404)
	link := u.post("/bundles", M{"ids": ids, "folder": root})["url"].(string)
	data := u.req("GET", strings.TrimPrefix(link, Base), nil, 200)
	z, e := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if e != nil {
		t.Fatal(e)
	}
	if len(z.File) != 2 || z.File[0].Name != "发布/中文/说明.txt" || z.File[1].Name != "发布/英文/说明.txt" {
		t.Fatal("relative paths")
	}
	for i, f := range z.File {
		reader, e := f.Open()
		if e != nil {
			t.Fatal(e)
		}
		raw, e := io.ReadAll(reader)
		reader.Close()
		if e != nil || string(raw) != []string{"first", "second"}[i] {
			t.Fatal("zip bytes")
		}
	}
	old := l.admin.list("/activity?action=download&owner=" + l.wID)
	if len(old) != 2 || old[0]["detail"] != "请求打包" {
		t.Fatal("download request audit")
	}
	l.exec("update folio_activity_logs set created_at=now()-interval '367 days' where action='download' and object_id=$1", x)
	if e = l.maintenance(t.Context()); e != nil {
		t.Fatal(e)
	}
	if len(l.admin.list("/activity?action=download&owner="+l.wID)) != 1 {
		t.Fatal("audit retention")
	}
	moves := u.post("/batch", M{"action": "move", "ids": ids, "value": to})["moves"]
	logs := l.admin.list("/activity?action=move&owner=" + l.wID)
	if len(logs) != 2 || !strings.Contains(logs[0]["detail"].(string), "发布 /") || !strings.Contains(logs[0]["detail"].(string), " → 合并") {
		t.Fatal("move audit trail")
	}
	if u.obj("GET", "/assets/"+y, nil)["name"] != "说明 (2).txt" {
		t.Fatal("overwrite")
	}
	undone := u.post("/batch/undo", M{"moves": moves})
	if undone["restored"] != float64(2) || u.obj("GET", "/assets/"+y, nil)["name"] != "说明.txt" {
		t.Fatal("undo")
	}
	moves = u.post("/batch", M{"action": "move", "ids": ids, "value": to})["moves"]
	v.post("/batch", M{"action": "rename", "ids": []string{x}, "value": "另存.txt"})
	undone = u.post("/batch/undo", M{"moves": moves})
	if undone["restored"] != float64(1) || u.obj("GET", "/assets/"+x, nil)["name"] != "另存.txt" {
		t.Fatal("overwrote editor")
	}
	a := u.obj("GET", "/assets/"+x, nil)
	b := u.obj("GET", "/assets/"+y, nil)
	req := M{"ids": ids, "title": "夜景", "start": 1, "revisions": M{x: a["revision"], y: b["revision"]}}
	names := u.post("/batch/names", req)["names"].(M)
	if names[y] != "夜景_002.txt" || u.obj("GET", "/assets/"+y, nil)["name"] != "说明.txt" {
		t.Fatal("rename preview mutated")
	}
	req["apply"] = true
	req["expected"] = names
	u.post("/batch/names", req)
	u.req("POST", "/batch/names", req, 409)
	if u.obj("GET", "/assets/"+y, nil)["original"] != "说明.txt" {
		t.Fatal("original name lost")
	}
	// The first rename frees the second candidate. Preview and apply must
	// consider the same snapshot even when names shift in the same folder.
	zID := u.sendFile(planned("窗口_002.txt", to, "third"), []byte("third"))["asset"].(string)
	req = M{"ids": []string{zID, x}, "title": "窗口", "start": 1, "revisions": M{zID: 1, x: u.obj("GET", "/assets/"+x, nil)["revision"]}}
	names = u.post("/batch/names", req)["names"].(M)
	if names[x] != "窗口_003.txt" {
		t.Fatal("missing occupied number")
	}
	req["apply"] = true
	req["expected"] = names
	u.post("/batch/names", req)
	if u.obj("GET", "/assets/"+x, nil)["name"] != names[x] {
		t.Fatal("renumbered on apply")
	}
	latest := u.obj("GET", "/assets/"+x, nil)["revision"]
	v.obj("PATCH", "/assets/"+x, M{"revision": latest, "note": "新说明"})
	u.req("POST", "/batch", M{"ids": []string{x}, "action": "note", "value": "旧窗口未提供修订号"}, 409)
	if u.obj("GET", "/assets/"+x, nil)["note"] != "新说明" {
		t.Fatal("legacy note overwrite")
	}
	moves = u.post("/batch", M{"action": "move", "ids": []string{x}, "value": f2})["moves"]
	l.admin.post("/batch", M{"action": "status", "ids": []string{x}, "value": "blocked", "reason": "已改变状态"})
	if u.post("/batch/undo", M{"moves": moves})["restored"] != float64(0) {
		t.Fatal("undo ignored intervening policy edit")
	}
}
func TestLibraryIntegrationLarge(t *testing.T) {
	l := newLibrary(t)
	u := l.writer
	folder := l.folderID("大量样本", "")
	x := u.sendFile(planned("样本.txt", folder, "file"), []byte("file"))["asset"].(string)
	l.exec(`insert into folio_assets(id,folder_id,name,owner_id,digest)
 select md5(i::text),folder_id,'副本_'||i||'.txt',owner_id,digest from folio_assets cross join generate_series(1,324) i where id=$1`, x)
	snapshot := u.obj("GET", "/assets?snapshot=1&folder="+folder, nil)["items"].([]any)
	if len(snapshot) != 325 || len(u.obj("GET", "/assets?folder="+folder, nil)["items"].([]any)) != 100 {
		t.Fatal("wrong snapshot")
	}
	ids := []string{}
	for _, item := range snapshot {
		ids = append(ids, item.(M)["id"].(string))
	}
	u.req("POST", "/batch", M{"action": "favorite", "ids": ids}, 400)
	for _, chunk := range [][]string{ids[:300], ids[301:]} {
		u.post("/batch", M{"action": "favorite", "enabled": true, "ids": chunk})
	}
	if u.obj("GET", "/assets?scope=favorites", nil)["total"] != float64(324) {
		t.Fatal("exclusion")
	}
	plan := u.post("/bundles/plan", M{"ids": ids[:220]})["packs"].([]any)
	if len(plan) != 3 {
		t.Fatal("pack count")
	}
	for i, part := range plan {
		p := part.(M)["ids"].([]any)
		if len(p) != []int{100, 100, 20}[i] {
			t.Fatal("wrong size")
		}
		url := u.post("/bundles", M{"ids": p})["url"].(string)
		raw := u.req("GET", strings.TrimPrefix(url, Base), nil, 200)
		z, e := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
		if e != nil || len(z.File) != len(p) {
			t.Fatal("bad package")
		}
	}
	l.admin.post("/batch", M{"action": "status", "ids": []string{x}, "value": "blocked", "reason": "受限"})
	blocked := u.post("/bundles/plan", M{"folder": folder})
	if blocked["available"] != float64(0) || blocked["restricted"] != float64(325) {
		t.Fatal("policy bypass")
	}
}
func TestPackageLimits(t *testing.T) {
	p := partition([]packageFile{{ID: "a", Bytes: packLimit - 1}, {ID: "b", Bytes: 1}, {ID: "c", Bytes: 3}, {ID: "d", Bytes: packLimit + 1}, {ID: "e", Restricted: true}}, 6)
	if p.Available != 3 || p.Restricted != 1 || p.Skipped != 2 || len(p.Packs) != 2 || p.Packs[0].Bytes != packLimit {
		t.Fatal("byte cap")
	}
	for name, part := range map[string]string{"横版封面.png": "landscape", "封面_竖.png": "portrait", "无方向.png": "image"} {
		if releasePart(packageFile{Kind: "image", Name: name}) != part {
			t.Fatal(name)
		}
	}
	if archiveName(packageFile{Name: "con.txt", Path: "../a:b"}) != "_/a_b/_con.txt" {
		t.Fatal("unsafe archive")
	}
}

func TestLibraryIntegrationCovers(t *testing.T) {
	l := newLibrary(t)
	a, u, v := l.admin, l.writer, l.reader
	root := l.folderID("封面样本", "")
	child := l.folderID("两种画幅", root)
	ids := []string{randomID(), randomID()}
	for i, id := range ids {
		digest := sum(id)
		l.exec("insert into folio_blobs(digest,bytes,object_key,mime,kind,state,width,height) values($1,5,$2,'image/png','image','ready',$3,$4)", digest, "t-"+id, 80+i*40, 100)
		l.exec("insert into folio_asset_variants values($1,'thumb',$2,'image/jpeg',4)", digest, "fixture-"+id)
		l.exec("insert into folio_assets(id,folder_id,name,digest,owner_id) values($1,$2,$3,$4,$5)", id, child, fmt.Sprintf("发布封面_%d.png", i), digest, l.wID)
	}
	c := u.post("/collections", M{"name": "封面选择", "team": true, "members": []string{l.rID}})
	base := "/collections/" + c["id"].(string)
	add := u.post(base+"/items", M{"revision": c["revision"], "action": "add", "ids": ids})
	v.req("PATCH", base, M{"revision": add["revision"], "cover": ids[1]}, 403)
	c = u.obj("PATCH", base, M{"revision": add["revision"], "editable": true})
	c = v.obj("PATCH", base, M{"revision": c["revision"], "cover": ids[1]})
	u.obj("PATCH", "/folders/"+root, M{"revision": u.record("folders", root)["revision"], "cover": ids[1]})
	verify := func(wanted string, manual bool) {
		t.Helper()
		for _, entry := range []M{v.record("folders", root), v.obj("GET", base, nil)} {
			covers := entry["covers"].([]any)
			if len(covers) == 0 || covers[0] != wanted || manual && entry["cover"] != wanted || !manual && entry["cover"] != "" {
				t.Fatal("stale or inconsistent cover")
			}
		}
	}
	verify(ids[1], true)
	a.post("/batch", M{"action": "trash", "ids": ids[1:]})
	verify(ids[0], false)
	a.post("/trash", M{"action": "restore", "ids": ids[1:]})
	verify(ids[1], true)
	a.post("/batch", M{"action": "status", "ids": ids[1:], "value": "blocked", "reason": "样本"})
	verify(ids[0], false)
	v.req("PATCH", base, M{"revision": c["revision"], "cover": ids[1]}, 400)
	u.req("PATCH", "/folders/"+root, M{"revision": u.record("folders", root)["revision"], "cover": ids[1]}, 400)
	result := v.post("/bundles/plan", M{"collection": c["id"]})
	files := result["files"].([]any)
	if result["available"] != float64(1) || result["restricted"] != float64(1) || files[0].(M)["part"] != "portrait" || files[1].(M)["part"] != "landscape" {
		t.Fatal("release classification/access")
	}
	a.post("/batch", M{"action": "trash", "ids": ids[1:]})
	a.post("/trash", M{"action": "purge", "ids": ids[1:], "confirm": true})
	verify(ids[0], false)
	if v.obj("GET", base, nil)["total"] != float64(1) {
		t.Fatal("purged reference remained")
	}
}
