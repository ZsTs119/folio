// Folio services share one binary. No configuration is read from adjacent apps.
package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/ZsTs119/patchx-note-matter/internal/folio"
	"github.com/jackc/pgx/v5/pgconn"
)

func main() {
	log.SetFlags(log.Ldate | log.Ltime | log.LUTC)
	if e := run(); e != nil {
		var pg *pgconn.PgError
		switch {
		case errors.As(e, &pg):
			log.Printf("database error, SQLSTATE %s", pg.Code)
		default:
			log.Printf("Folio failed (%T). Check config, service permissions and migrations.", e)
		}
		os.Exit(1)
	}
}
func run() error {
	if len(os.Args) < 2 {
		return errors.New("expected command")
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	fs := flag.NewFlagSet("folio", flag.ContinueOnError)
	conf := fs.String("config", ".local/folio.yaml", "private YAML path")
	account := fs.String("account", "admin", "initial login")
	name := fs.String("name", "管理员", "display name")
	if e := fs.Parse(os.Args[2:]); e != nil {
		return e
	}
	cfg, e := folio.Load(*conf)
	if e != nil {
		return e
	}
	command := os.Args[1]
	switch command {
	case "migrate":
		return folio.Migrate(cfg)
	case "check-storage", "verify-private", "init-test-cors", "switch-test-cors":
		o, e := folio.NewObjects(cfg)
		if e != nil {
			return e
		}
		if command == "verify-private" {
			return o.CheckPrivate(ctx, cfg.Origins)
		}
		if command == "init-test-cors" || command == "switch-test-cors" {
			return o.ConfigureTestCORS(ctx, cfg, command == "switch-test-cors")
		}
		return o.Probe(ctx, cfg.Origins)
	case "check":
		fmt.Println("config ok", cfg.Schema)
		return nil
	}
	db, e := folio.Database(ctx, cfg)
	if e != nil {
		return e
	}
	defer db.Close()
	if command == "bootstrap" {
		reader := bufio.NewReader(os.Stdin)
		pass, _, e := reader.ReadLine()
		if e != nil {
			return e
		}
		return folio.Bootstrap(ctx, db, *account, *name, strings.TrimSpace(string(pass)))
	}
	s, e := folio.New(cfg, db)
	if e != nil {
		return e
	}
	switch command {
	case "worker":
		return s.Work(ctx)
	case "once":
		_, e = s.RunOne(ctx)
		return e
	case "serve":
		srv := http.Server{Addr: cfg.Listen, Handler: s.Handler(), ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 20 * time.Minute, WriteTimeout: 2 * time.Hour, IdleTimeout: 70 * time.Second, MaxHeaderBytes: 1 << 16}
		stop := make(chan struct{})
		go func() {
			<-ctx.Done()
			c, done := context.WithTimeout(context.Background(), 20*time.Second)
			defer done()
			_ = srv.Shutdown(c)
			close(stop)
		}()
		log.Print("Folio listening on loopback")
		if e = srv.ListenAndServe(); e != nil && !errors.Is(e, http.ErrServerClosed) {
			return e
		}
		<-stop
		return nil
	default:
		return errors.New("unknown command")
	}
}
