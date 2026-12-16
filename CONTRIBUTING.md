# Contributing to Folio

[Home](README.md) · [中文开发说明](docs/guide/usage.zh-CN.md#开发) · [Security reporting](SECURITY.md)

Start with a small reproducible case. For media or access issues use synthetic data, two independent test accounts where needed, and a copy of the library you can discard. Keep private content, credentials, cookies and signed URLs out of logs, issues and attachments.

## Development

Use Go 1.26, Node.js 22, npm, PostgreSQL 16 or 17, Make, Python 3, and a recent FFmpeg with ffprobe, libx264 and AAC. Optional tools include vipsthumbnail and sqlc 1.31.1 for database code generation.

```bash
export GOMAXPROCS=1 GOFLAGS=-p=1
make -j1 deps
mkdir -p .local
cp -n config/example.yaml .local/folio.yaml
chmod 600 .local/folio.yaml
```

Set up a separate local database. Configure the database role in the private copy so it can create the `folio_dev` schema. Keep the listener on loopback. With no TOS configuration files stay in the private work directory.

```bash
make -j1 migrate
make -j1 bootstrap
make -j1 web
make -j1 serve
```

Skip bootstrap on an existing instance. Run `make -j1 worker` for previews. The API serves [the workspace](http://127.0.0.1:18674/folio/). For frontend development, `make -j1 dev` runs the Vite development server on port 5173. Do not run a Compose instance on the same host port at the same time.

## Change and verify

- Cover the defect with a failing test, implement the smallest change, and rerun the affected paths. Keep changes that affect permissions enforced server-side. See [the product rules](docs/product.md) and [acceptance scenarios](docs/acceptance.md).
- UI strings use Chinese source keys and English values in [the locale directory](web/src/i18n). Keep persistent identifiers and user content out of translation. Check both languages, both themes, keyboard navigation and narrow screens. Use only the designated Chrome extension for UI testing.
- For schema or query changes, run `make -j1 generate` with sqlc and inspect the diff. Test fresh installs and upgrades with disposable data. Do not run down migrations against shared data.
- Update [notices](THIRD_PARTY_NOTICES.md) when dependencies or assets change. Keep both READMEs synchronized. Describe user impact, verification and untested paths in a pull request.

```bash
export GOMAXPROCS=1 GOFLAGS=-p=1
make -j1 test
go vet -p 1 ./...
make -j1 test-db
make -j1 build
python3 -B docs/v1.1.1/verify.py
git diff --check
```

Database tests require a separate PostgreSQL instance on loopback port 55487, a role named `folio_ci` with permission to create temporary databases, and a privately supplied `FOLIO_CI_KEY`. Skipped tests do not count as a pass. When running Go directly use `go test -count=1 -p 1 -parallel 1 ./...`. Document any missing prerequisites.

Please submit only work you have the right to contribute under [AGPL-3.0-only](LICENSE). Keep the public project free of team media and private service addresses.
