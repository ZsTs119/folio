package folio

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"github.com/ZsTs119/patchx-note-matter/internal/store"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

const Base = "/folio/api/v1"

type M = map[string]any
type user = store.SessionRow
type Server struct {
	C         Config
	DB        *pgxpool.Pool
	Q         *store.Queries
	Objects   *Objects
	throttle  sync.Mutex
	attempts  map[string]attempt
	heavy     chan struct{}
	authSlots chan struct{}
	downloads bundleQueue
	views     viewStore
}
type attempt struct {
	n     int
	until time.Time
}
type problem struct {
	code int
	msg  string
}

func (p problem) Error() string { return p.msg }
func bad(s string) error        { return problem{400, s} }

var invalidCurrentPassword = problem{400, "当前密码不正确"}
var changeRequired = problem{403, "请先修改初始密码"}
var stale = problem{409, "内容已变更，请核对最新信息后重试"}
var denied = problem{403, "当前账号没有此操作权限"}
var expired = problem{401, "请重新登录"}
var missing = problem{404, "项目不存在或已移入回收站"}

func randomID() string    { var buf [16]byte; rand.Read(buf[:]); return hex.EncodeToString(buf[:]) }
func sum(s string) string { k := sha256.Sum256([]byte(s)); return hex.EncodeToString(k[:]) }
func validName(v string) bool {
	return v != "" && v != "." && v != ".." && strings.TrimSpace(v) == v && len(v) <= 245 && utf8.ValidString(v) && !strings.ContainsAny(v, "/\\") && strings.IndexFunc(v, unicode.IsControl) < 0
}
func ok(w http.ResponseWriter, x any) error {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if x == nil {
		x = M{"ok": true}
	}
	return json.NewEncoder(w).Encode(x)
}

// Keep the original message for older clients. Callers branch on reason, not display text.
func reason(p problem) string {
	switch p {
	case invalidCurrentPassword:
		return "invalid_current_password"
	case stale:
		return "stale"
	case changeRequired:
		return "password_change_required"
	}
	switch p.code {
	case 400:
		return "invalid_input"
	case 401:
		return "unauthenticated"
	case 403:
		return "forbidden"
	case 404:
		return "not_found"
	case 409:
		return "conflict"
	case 429:
		return "rate_limit"
	case 503:
		return "unavailable"
	}
	return "request_failed"
}
func reply(w http.ResponseWriter, e error) {
	if e == nil || errors.Is(e, context.Canceled) {
		return
	}
	p := problem{500, "操作未完成，请稍后重试"}
	var pg *pgconn.PgError
	if errors.Is(e, pgx.ErrNoRows) {
		p = missing
	} else if errors.As(e, &pg) {
		switch pg.Code {
		case "23505":
			p = problem{409, "此位置已有同名项目"}
		case "23503", "23514", "22001", "22P02":
			p = problem{400, "内容不正确或项目已变更"}
		case "40001", "40P01", "55P03":
			p = problem{409, "项目正被修改，请刷新后再试"}
		default:
			log.Printf("db error: %s", pg.Code)
		}
	} else if !errors.As(e, &p) {
		log.Printf("request error %T", e)
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(p.code)
	_ = json.NewEncoder(w).Encode(M{"error": p.msg, "code": reason(p)})
}
func read(r *http.Request, dst any) error {
	dec := json.NewDecoder(io.LimitReader(r.Body, 1<<20))
	dec.DisallowUnknownFields()
	if dec.Decode(dst) != nil || dec.Decode(&struct{}{}) != io.EOF {
		return bad("请检查输入内容")
	}
	return nil
}
func param(r *http.Request, k string) string { return chi.URLParam(r, k) }
func txDo(ctx context.Context, db *pgxpool.Pool, f func(pgx.Tx) error) error {
	return pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		// Serialize short mutations of the folder tree, names, membership and blob references.
		if _, e := tx.Exec(ctx, "select pg_advisory_xact_lock(hashtext(current_schema()::text), 752137)"); e != nil {
			return e
		}
		return f(tx)
	})
}
func audit(ctx context.Context, tx pgx.Tx, uid, action, id, name, detail string) error {
	return store.New(tx).Audit(ctx, store.AuditParams{UserID: uid, Action: action, ObjectID: id, Name: name, Detail: detail})
}

type endpoint func(http.ResponseWriter, *http.Request, user) error

func New(c Config, db *pgxpool.Pool) (*Server, error) {
	o, e := NewObjects(c)
	if e != nil {
		return nil, e
	}
	return &Server{C: c, DB: db, Q: store.New(db), Objects: o, attempts: map[string]attempt{}, heavy: make(chan struct{}, 3), authSlots: make(chan struct{}, 2)}, nil
}
func (s *Server) route(fn endpoint, level int) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var u user
		if level >= 1 {
			v, e := s.Q.Session(r.Context(), sessionKey(r))
			if errors.Is(e, pgx.ErrNoRows) {
				reply(w, expired)
				return
			}
			if e != nil {
				reply(w, problem{503, "会话暂时无法验证，请重试"})
				return
			}
			u = v
			if u.MustChange && r.URL.Path != Base+"/me/password" && r.URL.Path != Base+"/logout" && (r.URL.Path != Base+"/me" || r.Method != "GET") {
				reply(w, changeRequired)
				return
			}
			if level >= 2 && u.Role != "admin" {
				reply(w, denied)
				return
			}
		}
		reply(w, fn(w, r, u))
	}
}
func (s *Server) Handler() http.Handler {
	router := chi.NewRouter()
	router.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			defer func() {
				if x := recover(); x != nil {
					if x == http.ErrAbortHandler {
						panic(x)
					}
					log.Printf("request panic %T", x)
					reply(w, problem{500, "服务器暂时无法处理请求"})
				}
			}()
			h := w.Header()
			h.Set("X-Content-Type-Options", "nosniff")
			h.Set("Referrer-Policy", "no-referrer")
			h.Set("X-Frame-Options", "DENY")
			h.Set("Cache-Control", "no-store")
			h.Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' https://*.volces.com; frame-ancestors 'none'; object-src 'none'; base-uri 'self'")
			if r.Method != "GET" && r.Method != "HEAD" {
				if r.Header.Get("X-Folio") != "1" || (r.Header.Get("Origin") != "" && !slices.Contains(s.C.Origins, r.Header.Get("Origin"))) {
					reply(w, denied)
					return
				}
			}
			next.ServeHTTP(w, r)
		})
	})
	router.Use(middleware.Throttle(64))
	router.Route(Base, func(a chi.Router) {
		add := func(method, path string, fn endpoint, level int) { a.MethodFunc(method, path, s.route(fn, level)) }
		add("GET", "/health", s.health, 0)
		add("POST", "/login", s.login, 0)
		add("GET", "/me", s.me, 1)
		add("POST", "/logout", s.logout, 1)
		add("POST", "/me/password", s.password, 1)
		add("PATCH", "/me", s.profile, 1)
		add("POST", "/me/explore", s.explore, 1)
		add("POST", "/me/avatar", s.setAvatar, 1)
		add("GET", "/avatars/{id}", s.avatar, 1)
		add("POST", "/me/revoke", s.revoke, 1)
		add("GET", "/members", s.members, 2)
		add("POST", "/members", s.memberSave, 2)
		add("PATCH", "/members/{id}", s.memberSave, 2)
		add("GET", "/activity", s.activity, 2)
		add("GET", "/catalog", s.catalog, 1)
		add("GET", "/assets", s.assets, 1)
		add("POST", "/changes", s.changes, 1)
		add("POST", "/selections", s.selections, 1)
		add("POST", "/selections/check", s.preflight, 1)
		add("GET", "/assets/{id}", s.asset, 1)
		add("POST", "/folders", s.folder, 1)
		add("GET", "/folders/{id}/rules", s.rules, 1)
		add("PUT", "/folders/{id}/rules", s.rules, 2)
		add("POST", "/groups", s.group, 2)
		add("PATCH", "/groups/{id}", s.group, 2)
		add("DELETE", "/groups/{id}", s.group, 2)
		add("PATCH", "/assets/{id}", s.metadata, 1)
		add("POST", "/assets/{id}/preview", s.retryPreview, 1)
		add("PATCH", "/folders/{id}", s.folder, 1)
		add("POST", "/tags", s.tag, 1)
		add("PATCH", "/tags/group", s.groupTags, 2)
		add("PATCH", "/tags/{id}", s.tag, 2)
		add("DELETE", "/tags/{id}", s.tag, 2)
		add("GET", "/collections", s.collection, 1)
		add("GET", "/collections/{id}", s.collection, 1)
		add("POST", "/collections", s.changeCollection, 1)
		add("PATCH", "/collections/{id}", s.changeCollection, 1)
		add("DELETE", "/collections/{id}", s.changeCollection, 1)
		add("POST", "/collections/{id}/items", s.withReceipt(s.collectionItems), 1)
		add("POST", "/batch", s.withReceipt(s.batch), 1)
		add("POST", "/batch/names", s.withReceipt(s.batchNames), 1)
		add("POST", "/batch/undo", s.undoMoves, 1)
		add("GET", "/trash", s.trash, 2)
		add("POST", "/trash", s.restore, 2)
		add("POST", "/uploads/plan", s.planUploads, 1)
		add("POST", "/uploads/states", s.uploadStates, 1)
		add("POST", "/uploads", s.start, 1)
		add("GET", "/uploads/{id}", s.progress, 1)
		add("POST", "/uploads/{id}/sign/{n}", s.sign, 1)
		add("PUT", "/uploads/{id}/parts/{n}", s.part, 1)
		add("POST", "/uploads/{id}/finish", s.finish, 1)
		add("DELETE", "/uploads/{id}", s.cancel, 1)
		add("GET", "/assets/{id}/view/{variant}", s.view, 1)
		add("POST", "/assets/{id}/download", s.download, 1)
		add("GET", "/assets/{id}/original", s.original, 1)
		add("POST", "/bundle", s.bundle, 1)
		add("POST", "/bundles/plan", s.planBundle, 1)
		add("POST", "/bundles", s.prepareBundle, 1)
		add("GET", "/bundles/{ticket}", s.takeBundle, 1)
		add("GET", "/assets/{id}/archive", s.archive, 1)
		a.NotFound(func(w http.ResponseWriter, r *http.Request) { reply(w, missing) })
	})
	static := func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(strings.TrimPrefix(r.URL.Path, "/folio/"), "/")
		if p == "" {
			p = "index.html"
		}
		if strings.Contains(p, "..") || strings.ContainsAny(p, "\\:") {
			http.NotFound(w, r)
			return
		}
		if f, e := os.Stat(filepath.Join(s.C.Web, p)); e != nil || f.IsDir() {
			if filepath.Ext(p) != "" {
				http.NotFound(w, r)
				return
			}
			p = "index.html"
		}
		if strings.HasPrefix(p, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			if serveCompressedAsset(w, r, filepath.Join(s.C.Web, p)) {
				return
			}
		} else if strings.HasPrefix(p, "wallpapers/") || strings.HasPrefix(p, "pdf/") || p == "folio.svg" {
			w.Header().Set("Cache-Control", "public, max-age=86400")
		}
		http.ServeFile(w, r, filepath.Join(s.C.Web, p))
	}
	router.Get("/*", static)
	router.Head("/", static)
	return router
}
func (s *Server) health(w http.ResponseWriter, r *http.Request, u user) error {
	if s.DB.Ping(r.Context()) != nil {
		return problem{503, "数据库暂不可用"}
	}
	return ok(w, M{"service": "folio", "ok": true})
}
