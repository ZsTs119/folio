package folio

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSelfHostScope(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("FOLIO_SOURCE_URL", "")
	t.Setenv("FOLIO_ORIGIN", "")
	const example = `listen: "0.0.0.0:18674"
schema: folio_selfhost
web: ./web
work: ./work
origins: [http://localhost:18674]
secure: false
postgres:
  host: db
  username: folio_app
  database: folio
  port: 5432
  passwordfile: ./dbkey
`
	t.Chdir(dir)
	if e := os.WriteFile("dbkey", []byte(randomID()), 0600); e != nil {
		t.Fatal(e)
	}
	load := func(s string, want bool) Config {
		file := filepath.Join(dir, "test.yaml")
		if err := os.WriteFile(file, []byte(s), 0600); err != nil {
			t.Fatal(err)
		}
		c, err := Load(file)
		if (err == nil) != want {
			t.Fatalf("config acceptance expected %t, got %v", want, err)
		}
		return c
	}
	c := load(example, true)
	if len(c.Postgres.Password) == 0 || c.Secure || c.TOS.Bucket != "" {
		t.Fatal("invalid selfhost state")
	}
	for _, schema := range []string{"folio_dev", "folio_test", "folio_prod", "folio_ci", "public"} {
		load(strings.Replace(example, "folio_selfhost", schema, 1), false)
	}
	for _, schema := range []string{"folio_test", "folio_prod"} {
		load(strings.NewReplacer("folio_selfhost", schema, "0.0.0.0", "127.0.0.1").Replace(example), false)
	}
	load(strings.Replace(example, "./work", "./web/private", 1), false)
	load(strings.Replace(example, "./dbkey", "./missing", 1), false)
	load(strings.Replace(example, "0.0.0.0", "192.0.2.1", 1), false)
	for _, origin := range []string{"http://files.example", "https://u@files.example", "https://files.example/query", "https://files.example?q=1", "https://files.example#fragment", "https://*", "ftp://localhost"} {
		t.Setenv("FOLIO_ORIGIN", origin)
		load(example, false)
	}
	t.Setenv("FOLIO_ORIGIN", "https://media.example")
	if c := load(example, true); !c.Secure || len(c.Origins) != 1 || c.Origins[0] != "https://media.example" {
		t.Fatal("origin override")
	}
	t.Setenv("FOLIO_SOURCE_URL", "javascript:bad")
	load(example, false)
}
