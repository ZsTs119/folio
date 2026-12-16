package folio

import (
	"bytes"
	"context"
	"encoding/json"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
	"golang.org/x/image/draw"
	"image"
	"image/jpeg"
	_ "image/png"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const cookie = "folio_session"

var accountRX = regexp.MustCompile(`^[a-z0-9][a-z0-9_.@-]{1,63}$`)
var dummyHash = []byte("$2a$11$0Ddlqo7p7Y1bMpjwwwtX7u4tn1a0wKz8IhCQSivpKKC7gFlZMVc1G")

func passHash(pass string) (string, error) {
	if len([]rune(pass)) < 10 || len(pass) > 72 || strings.TrimSpace(pass) == "" {
		return "", bad("密码至少 10 个字符，最长 72 字节")
	}
	b, e := bcrypt.GenerateFromPassword([]byte(pass), 11)
	return string(b), e
}
func Bootstrap(ctx context.Context, db *pgxpool.Pool, account, name, pass string) error {
	account = strings.ToLower(strings.TrimSpace(account))
	if !accountRX.MatchString(account) || !validName(name) {
		return bad("请检查初始管理员信息")
	}
	h, e := passHash(pass)
	if e != nil {
		return e
	}
	return txDo(ctx, db, func(tx pgx.Tx) error {
		res, e := tx.Exec(ctx, "insert into folio_users(id,name,account,password_hash,role,preferences) select $1,$2,$3,$4,'admin',jsonb_build_object('locale','auto') where not exists(select 1 from folio_users)", randomID(), name, account, h)
		if e == nil && res.RowsAffected() == 0 {
			return bad("已初始化，不能覆盖已有账号")
		}
		return e
	})
}
func sessionKey(r *http.Request) string {
	c, e := r.Cookie(cookie)
	if e != nil || len(c.Value) != 64 {
		return ""
	}
	return sum(c.Value)
}
func (s *Server) setCookie(w http.ResponseWriter, r *http.Request, v string, age int) {
	http.SetCookie(w, &http.Cookie{Name: cookie, Value: v, Path: Base, Secure: s.C.Secure, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: age})
}
func (s *Server) allowLogin(ip string) bool {
	s.throttle.Lock()
	defer s.throttle.Unlock()
	now := time.Now()
	if len(s.attempts) > 2000 {
		for k, a := range s.attempts {
			if a.until.Before(now) {
				delete(s.attempts, k)
			}
		}
		if len(s.attempts) > 4096 {
			return false
		}
	}
	a := s.attempts[ip]
	if now.After(a.until) {
		a = attempt{until: now.Add(5 * time.Minute)}
	}
	a.n++
	s.attempts[ip] = a
	return a.n <= 25
}
func (s *Server) login(w http.ResponseWriter, r *http.Request, _ user) error {
	var in struct{ Account, Password string }
	if e := read(r, &in); e != nil {
		return e
	}
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	if s.C.Secure && net.ParseIP(ip).IsLoopback() {
		if f := net.ParseIP(r.Header.Get("X-Real-IP")); f != nil {
			ip = f.String()
		}
	}
	if !s.allowLogin(ip) {
		return problem{429, "尝试次数过多，请稍后再试"}
	}
	select {
	case s.authSlots <- struct{}{}:
		defer func() { <-s.authSlots }()
	default:
		return problem{429, "请稍后再试"}
	}
	ctx := r.Context()
	a, e := s.Q.AccountByName(ctx, strings.TrimSpace(in.Account))
	h := []byte(a.PasswordHash)
	if e != nil {
		h = dummyHash
	}
	if bcrypt.CompareHashAndPassword(h, []byte(in.Password)) != nil || e != nil || a.Disabled || len(in.Password) > 72 {
		return problem{401, "账号或密码不正确，或账号已停用"}
	}
	key := randomID() + randomID()
	res, e := s.DB.Exec(ctx, "insert into folio_sessions(token_hash,user_id,expires_at) select $1,id,now()+interval '7 days' from folio_users where id=$2 and password_hash=$3 and not disabled", sum(key), a.ID, a.PasswordHash)
	if e != nil {
		return e
	}
	if res.RowsAffected() == 0 {
		return expired
	}
	u, e := s.Q.Session(ctx, sum(key))
	if e != nil {
		return expired
	}
	if old := sessionKey(r); old != "" {
		_ = s.Q.RemoveSession(ctx, old)
	}
	s.setCookie(w, r, key, 7*86400)
	return s.me(w, r, u)
}
func (s *Server) me(w http.ResponseWriter, r *http.Request, u user) error {
	return ok(w, M{"source": s.C.SourceURL, "id": u.ID, "account": u.Account, "name": u.Name, "role": u.Role, "color": u.Color, "avatar": u.Avatar, "mustChange": u.MustChange, "preferences": json.RawMessage(u.Preferences), "maxBytes": s.C.MaxBytes})
}
func (s *Server) logout(w http.ResponseWriter, r *http.Request, _ user) error {
	if e := s.Q.RemoveSession(r.Context(), sessionKey(r)); e != nil {
		return e
	}
	s.views.forget(sessionKey(r))
	s.setCookie(w, r, "", -1)
	return ok(w, nil)
}
func (s *Server) password(w http.ResponseWriter, r *http.Request, u user) error {
	var in struct{ Current, Password string }
	if e := read(r, &in); e != nil {
		return e
	}
	if !s.allowLogin("change:" + u.ID) {
		return problem{429, "尝试次数过多，请稍后再试"}
	}
	select {
	case s.authSlots <- struct{}{}:
		defer func() { <-s.authSlots }()
	default:
		return problem{429, "请稍后再试"}
	}
	if in.Password == in.Current {
		return bad("请使用不同的新密码")
	}
	ctx := r.Context()
	a, e := s.Q.AccountByName(ctx, u.Account)
	if e != nil || len(in.Current) > 72 || bcrypt.CompareHashAndPassword([]byte(a.PasswordHash), []byte(in.Current)) != nil {
		return invalidCurrentPassword
	}
	h, e := passHash(in.Password)
	if e != nil {
		return e
	}
	key := randomID() + randomID()
	e = txDo(ctx, s.DB, func(tx pgx.Tx) error {
		res, e := tx.Exec(ctx, "update folio_users set password_hash=$1,must_change=false where id=$2 and password_hash=$3 and not disabled", h, u.ID, a.PasswordHash)
		if e != nil {
			return e
		}
		if res.RowsAffected() != 1 {
			return expired
		}
		if _, e = tx.Exec(ctx, "delete from folio_sessions where user_id=$1", u.ID); e != nil {
			return e
		}
		_, e = tx.Exec(ctx, "insert into folio_sessions values ($1,$2,now()+interval '7 days',now())", sum(key), u.ID)
		return e
	})
	if e != nil {
		return e
	}
	s.setCookie(w, r, key, 7*86400)
	return ok(w, nil)
}
func (s *Server) revoke(w http.ResponseWriter, r *http.Request, u user) error {
	_, e := s.DB.Exec(r.Context(), "delete from folio_sessions where user_id=$1 and token_hash<>$2", u.ID, sessionKey(r))
	if e != nil {
		return e
	}
	return ok(w, nil)
}
func (s *Server) profile(w http.ResponseWriter, r *http.Request, u user) error {
	var in struct {
		Name        *string
		Color       *int16
		Preferences map[string]any
		ClearAvatar bool
	}
	if e := read(r, &in); e != nil {
		return e
	}
	if in.Name != nil && (!validName(*in.Name) || len([]rune(*in.Name)) > 40) {
		return bad("请填写有效姓名")
	}
	for key, v := range in.Preferences {
		switch key {
		case "locale":
			if v != "auto" && v != "en" && v != "zh-CN" {
				return bad("无效的偏好设置")
			}
		case "theme":
			if v != "auto" && v != "light" && v != "dark" {
				return bad("无效的外观")
			}
		case "wallpaper":
			if v != "auto" && v != "morning" && v != "day" && v != "evening" && v != "night" {
				return bad("无效的壁纸")
			}
		case "reduce", "hideTips", "liveWallpaper":
			if _, ok := v.(bool); !ok {
				return bad("无效的偏好设置")
			}
		default:
			return bad("未知的偏好设置")
		}
	}
	if in.Preferences == nil {
		in.Preferences = map[string]any{}
	}
	ctx := r.Context()
	e := txDo(ctx, s.DB, func(tx pgx.Tx) error {
		if in.ClearAvatar {
			if err := replaceAvatar(ctx, tx, u.ID, ""); err != nil {
				return err
			}
		}
		_, err := tx.Exec(ctx, "update folio_users set name=coalesce($1,name),color=coalesce($2,color),preferences=preferences||$3::jsonb where id=$4", in.Name, in.Color, in.Preferences, u.ID)
		return err
	})
	if e != nil {
		return e
	}
	return ok(w, nil)
}
func replaceAvatar(ctx context.Context, tx pgx.Tx, uid, key string) error {
	var prev string
	if e := tx.QueryRow(ctx, "select avatar from folio_users where id=$1 for update", uid).Scan(&prev); e != nil {
		return e
	}
	if _, e := tx.Exec(ctx, "update folio_users set avatar=$1 where id=$2", key, uid); e != nil {
		return e
	}
	if prev != "" && prev != key {
		_, e := tx.Exec(ctx, "insert into folio_jobs(kind,target) values('remove',$1) on conflict do nothing", prev)
		return e
	}
	return nil
}
func (s *Server) setAvatar(w http.ResponseWriter, r *http.Request, u user) error {
	select {
	case s.heavy <- struct{}{}:
		defer func() { <-s.heavy }()
	default:
		return problem{429, "处理繁忙，请稍后重试"}
	}
	data, e := io.ReadAll(http.MaxBytesReader(w, r.Body, 4<<20))
	if e != nil {
		return bad("头像不能超过 4 MB")
	}
	conf, _, e := image.DecodeConfig(bytes.NewReader(data))
	if e != nil || conf.Width <= 0 || conf.Height <= 0 || int64(conf.Width)*int64(conf.Height) > 16000000 {
		return bad("请使用尺寸合适的图片")
	}
	pic, _, e := image.Decode(bytes.NewReader(data))
	if e != nil {
		return bad("图片无法解码")
	}
	target := image.NewRGBA(image.Rect(0, 0, 320, 320))
	draw.CatmullRom.Scale(target, target.Bounds(), pic, pic.Bounds(), draw.Src, nil)
	f, e := os.CreateTemp(s.C.Work, "profile-*")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	e = jpeg.Encode(f, target, &jpeg.Options{Quality: 90})
	f.Close()
	if e != nil {
		return e
	}
	key := "avatars/" + u.ID + "/" + randomID() + ".jpg"
	if e = s.Objects.Put(r.Context(), key, f.Name(), "image/jpeg"); e != nil {
		return e
	}
	if e = txDo(r.Context(), s.DB, func(tx pgx.Tx) error { return replaceAvatar(r.Context(), tx, u.ID, key) }); e != nil {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
		defer cancel()
		_, _ = s.DB.Exec(ctx, "insert into folio_jobs(kind,target) select 'remove',$1::text where not exists(select from folio_users where avatar=$1) on conflict do nothing", key)
		return e
	}
	return ok(w, nil)
}
func (s *Server) avatar(w http.ResponseWriter, r *http.Request, u user) error {
	var k string
	if s.DB.QueryRow(r.Context(), "select avatar from folio_users where id=$1", param(r, "id")).Scan(&k) != nil || k == "" || filepath.Base(k) == "." {
		return missing
	}
	f, e := s.Objects.Open(r.Context(), k, "")
	if e != nil {
		return missing
	}
	defer f.Close()
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "private, max-age=120")
	_, _ = io.Copy(w, f)
	return nil
}
func (s *Server) members(w http.ResponseWriter, r *http.Request, u user) error {
	return respondRows(w, r, s.DB, `select id,account,name,role,color,avatar,disabled,must_change as "mustChange" from folio_users order by created_at`)
}
func (s *Server) memberSave(w http.ResponseWriter, r *http.Request, u user) error {
	var in struct {
		Account, Name, Role, Password string
		Disabled                      *bool
	}
	if e := read(r, &in); e != nil {
		return e
	}
	id := param(r, "id")
	in.Account = strings.ToLower(strings.TrimSpace(in.Account))
	if id == u.ID {
		return bad("不能在此修改自己的账号")
	}
	if in.Role != "" && in.Role != "member" && in.Role != "admin" {
		return bad("无效角色")
	}
	if (id == "" || in.Name != "") && (!validName(in.Name) || len([]rune(in.Name)) > 40) {
		return bad("请填写姓名")
	}
	if id == "" && (!accountRX.MatchString(in.Account) || in.Role == "") {
		return bad("请输入 2–64 位英文账号和角色")
	}
	var h string
	var e error
	if in.Password != "" || id == "" {
		h, e = passHash(in.Password)
		if e != nil {
			return e
		}
	}
	ctx := r.Context()
	e = txDo(ctx, s.DB, func(tx pgx.Tx) error {
		var active bool
		if e := tx.QueryRow(ctx, "select role='admin' and not disabled from folio_users where id=$1 for update", u.ID).Scan(&active); e != nil || !active {
			return denied
		}
		if id == "" {
			id = randomID()
			if _, err := tx.Exec(ctx, "insert into folio_users(id,account,name,role,password_hash,color,preferences) values($1,$2,$3,$4,$5,$6,jsonb_build_object('locale','auto'))", id, in.Account, in.Name, in.Role, h, int(id[0])%6); err != nil {
				return err
			}
			return audit(ctx, tx, u.ID, "createUser", id, in.Name, "")
		}
		var name string
		if e := tx.QueryRow(ctx, `update folio_users set name=coalesce(nullif($1,''),name), role=coalesce(nullif($2,''),role),disabled=coalesce($3,disabled), password_hash=coalesce(nullif($4,''),password_hash),must_change=must_change or $4<>'' where id=$5 returning name`, in.Name, in.Role, in.Disabled, h, id).Scan(&name); e != nil {
			return e
		}
		if h != "" || in.Role != "" || in.Disabled != nil {
			if _, e := tx.Exec(ctx, "delete from folio_sessions where user_id=$1", id); e != nil {
				return e
			}
		}
		var hasAdmin bool
		if e := tx.QueryRow(ctx, "select exists(select from folio_users where role='admin' and not disabled)").Scan(&hasAdmin); e != nil || !hasAdmin {
			return bad("至少保留一名有效管理员")
		}
		action := "editUser"
		if h != "" {
			action = "resetPassword"
		} else if in.Disabled != nil {
			if *in.Disabled {
				action = "disableUser"
			} else {
				action = "enableUser"
			}
		}
		return audit(ctx, tx, u.ID, action, id, name, "")
	})
	if e != nil {
		return e
	}
	return ok(w, M{"id": id})
}
