package folio

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/ZsTs119/patchx-note-matter/migrations"
	"github.com/golang-migrate/migrate/v4"
	mg "github.com/golang-migrate/migrate/v4/database/pgx/v5"
	"github.com/golang-migrate/migrate/v4/source/iofs"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"gopkg.in/yaml.v3"
)

type Config struct {
	SourceURL string
	Listen    string
	Web       string
	Origins   []string
	Work      string
	Schema    string
	MaxBytes  int64
	Secure    bool
	Postgres  struct {
		Host, Username, Password, PasswordFile, Database string
		Port                                             int
		SSL                                              string
	}
	TOS struct {
		Endpoint, Region, Bucket, ID, Secret, Prefix string
		Direct                                       bool
	}
}

func Load(file string) (Config, error) {
	var c Config
	c.MaxBytes = 10 << 30
	c.Listen = "127.0.0.1:18674"
	c.Secure = true
	c.SourceURL = "https://github.com/ZsTs119/patchx-note-matter"
	f, e := os.Open(file)
	if e != nil {
		return c, e
	}
	defer f.Close()
	dec := yaml.NewDecoder(f)
	dec.KnownFields(true)
	if e = dec.Decode(&c); e != nil {
		return c, errors.New("invalid config fields")
	}
	if !validSchema(c.Schema) || c.Work == "" || c.Web == "" || c.Postgres.Database == "" || c.Postgres.Host == "" || c.Postgres.Username == "" || c.Postgres.Port < 1 || c.MaxBytes <= 0 || c.MaxBytes > 100<<30 || len(c.Origins) == 0 {
		return c, errors.New("invalid Folio scope")
	}
	if raw := os.Getenv("FOLIO_SOURCE_URL"); raw != "" {
		c.SourceURL = raw
	}
	if src, err := url.Parse(c.SourceURL); err != nil || src.Scheme != "https" || src.Hostname() == "" || src.User != nil || src.RawQuery != "" {
		return c, errors.New("expected HTTPS source location")
	}
	// Only the dedicated Compose profile can expose a container listener.
	container := c.Schema == "folio_selfhost"
	if container {
		if origin := os.Getenv("FOLIO_ORIGIN"); origin != "" {
			c.Origins = []string{origin}
			c.Secure = strings.HasPrefix(origin, "https://")
		}
		if c.Postgres.PasswordFile == "" || c.Postgres.Password != "" || c.TOS.Bucket != "" {
			return c, errors.New("invalid self-host storage")
		}
		password, err := os.ReadFile(c.Postgres.PasswordFile)
		if err != nil || strings.TrimSpace(string(password)) == "" {
			return c, errors.New("missing database credential")
		}
		c.Postgres.Password = strings.TrimSpace(string(password))
	} else if c.Postgres.PasswordFile != "" {
		return c, errors.New("unsupported password file")
	}
	for _, v := range c.Origins {
		u, err := url.Parse(v)
		if err != nil || u.Hostname() == "" || u.Path != "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || strings.ContainsAny(v, "#*") ||
			(u.Scheme != "https" && (u.Scheme != "http" || c.Secure || (u.Hostname() != "localhost" && u.Hostname() != "127.0.0.1"))) || (container && (u.Scheme == "https") != c.Secure) {
			return c, errors.New("invalid service origin")
		}
	}
	if h, _, e := net.SplitHostPort(c.Listen); e != nil || (h != "127.0.0.1" && h != "::1" && !(container && h == "0.0.0.0")) {
		return c, errors.New("bind Folio only on loopback")
	}
	c.Work, _ = filepath.Abs(c.Work)
	c.Web, _ = filepath.Abs(c.Web)
	if c.Web == c.Work || strings.HasPrefix(c.Work, c.Web+string(os.PathSeparator)) {
		return c, errors.New("private workdir must be outside web root")
	}
	if c.Schema == "folio_test" || c.Schema == "folio_prod" {
		if !c.Secure || c.TOS.Bucket == "" {
			return c, errors.New("deployed environments require HTTPS and TOS")
		}
	}
	if c.TOS.Bucket != "" {
		if c.TOS.Prefix != "folio/"+strings.TrimPrefix(c.Schema, "folio_")+"/" || c.TOS.Region == "" || c.TOS.ID == "" || c.TOS.Secret == "" || !strings.HasPrefix(c.TOS.Endpoint, "https://") {
			return c, errors.New("invalid private TOS configuration")
		}
	}
	return c, os.MkdirAll(c.Work, 0700)
}
func validSchema(s string) bool {
	switch s {
	case "folio_selfhost", "folio_dev", "folio_ci", "folio_test", "folio_prod":
		return true
	}
	return false
}

func poolConfig(c Config) (*pgxpool.Config, error) {
	if !validSchema(c.Schema) {
		return nil, errors.New("invalid schema")
	}
	pg := c.Postgres
	u := url.URL{Scheme: "postgres", User: url.UserPassword(pg.Username, pg.Password), Host: net.JoinHostPort(pg.Host, strconv.Itoa(pg.Port)), Path: "/" + pg.Database}
	ssl := pg.SSL
	if ssl == "" {
		ssl = "require"
	}
	u.RawQuery = url.Values{"sslmode": {ssl}, "connect_timeout": {"8"}, "application_name": {"folio"}, "search_path": {c.Schema}, "statement_timeout": {"20000"}, "lock_timeout": {"4000"}}.Encode()
	cfg, e := pgxpool.ParseConfig(u.String())
	if e != nil {
		return nil, errors.New("invalid postgres config")
	}
	cfg.MaxConns = 8
	cfg.MinConns = 0
	cfg.MaxConnLifetime = 30 * time.Minute
	return cfg, nil
}
func Migrate(c Config) error {
	cfg, e := poolConfig(c)
	if e != nil {
		return e
	}
	db := stdlib.OpenDB(*cfg.ConnConfig)
	defer db.Close()
	if _, e = db.Exec("CREATE SCHEMA IF NOT EXISTS " + pgx.Identifier{c.Schema}.Sanitize()); e != nil {
		return e
	}
	var active string
	if e = db.QueryRow("select current_schema()").Scan(&active); e != nil || active != c.Schema {
		return errors.New("refusing to migrate outside Folio")
	}
	driver, e := mg.WithInstance(db, &mg.Config{SchemaName: c.Schema, MigrationsTable: "folio_schema_migrations"})
	if e != nil {
		return e
	}
	src, e := iofs.New(migrations.Files, ".")
	if e != nil {
		return e
	}
	m, e := migrate.NewWithInstance("iofs", src, c.Postgres.Database, driver)
	if e != nil {
		return e
	}
	defer m.Close()
	if e = m.Up(); e != nil && !errors.Is(e, migrate.ErrNoChange) {
		return fmt.Errorf("folio migrate: %w", e)
	}
	return nil
}
func Database(ctx context.Context, c Config) (*pgxpool.Pool, error) {
	cfg, e := poolConfig(c)
	if e != nil {
		return nil, e
	}
	pool, e := pgxpool.NewWithConfig(ctx, cfg)
	if e != nil {
		return nil, e
	}
	var ok bool
	if e = pool.QueryRow(ctx, "select current_schema()=$1 and exists(select from folio_schema_migrations where version>=2 and not dirty)", c.Schema).Scan(&ok); e != nil || !ok {
		pool.Close()
		return nil, errors.New("folio database unavailable or migrations pending")
	}
	return pool, nil
}
