.NOTPARALLEL:
SHELL := /bin/bash
export GOMAXPROCS := 1
export GOFLAGS := -p=1
export UV_THREADPOOL_SIZE := 1
export RAYON_NUM_THREADS := 1
CONFIG ?= .local/folio.yaml
FOLIO_HOST ?=
ROOT := /data/zhangxuetan/folio
REV ?= $(shell date -u +%Y%m%dT%H%M%SZ)
REV := $(REV)
SSH := ssh -o BatchMode=yes -o StrictHostKeyChecking=yes
.PHONY: deps generate build web test test-db dev worker serve migrate bootstrap verify-refs deploy2test-folio install-site retire-port test-logs test-status test-rollback
deps:
	go mod download
	cd web && npm ci --no-fund --no-audit --ignore-scripts
generate:
	sqlc generate
web:
	cd web && npm run build
build: web
	mkdir -p build/bin
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -buildvcs=false -ldflags="-s -w" -o build/bin/folio ./cmd/folio
verify-refs:
	python3 scripts/verify_design.py
test: verify-refs
	go test -count=1 -p 1 -parallel 1 ./...
	cd web && npm run check && npm test
test-db:
	@test -n "$$FOLIO_CI_KEY"
	go test -v -count=1 -p 1 -parallel 1 -run TestLibraryIntegration ./internal/folio
dev:
	cd web && npm run dev
worker:
	go run ./cmd/folio worker -config $(CONFIG)
serve:
	go run ./cmd/folio serve -config $(CONFIG)
migrate:
	go run ./cmd/folio migrate -config $(CONFIG)
bootstrap:
	@read -rsp 'Initial password: ' p; echo; printf '%s\n' "$$p" | go run ./cmd/folio bootstrap -config $(CONFIG) -account admin
deploy2test-folio: build
	@test -n "$(FOLIO_HOST)" && [[ "$(REV)" =~ ^[a-zA-Z0-9_-]+$$ ]]
	mkdir -p build/release
	cp -R build/bin build/release/
	rsync -a --delete deploy/ build/release/deploy/
	rsync -a --delete web/dist/ build/release/web/
	cd build && tar czf $(REV).tar.gz -C release bin web deploy && sha256sum $(REV).tar.gz > $(REV).sha256
	scp -o BatchMode=yes -o StrictHostKeyChecking=yes build/$(REV).tar.gz build/$(REV).sha256 deploy/release.sh $(FOLIO_HOST):$(ROOT)/staging/
	$(SSH) $(FOLIO_HOST) 'bash $(ROOT)/staging/release.sh $(REV)'
install-site: connect-path
retire-port:
	@test -n "$(FOLIO_HOST)"
	$(SSH) $(FOLIO_HOST) 'python3 -B $(ROOT)/current/deploy/retire-port.py'
test-status:
	@test -n "$(FOLIO_HOST)"
	$(SSH) $(FOLIO_HOST) 'systemctl is-active folio-api folio-worker && curl -fsS http://127.0.0.1:18674/folio/api/v1/health && curl -fsS --resolve note-test.patch-x.cn:443:127.0.0.1 https://note-test.patch-x.cn/folio/api/v1/health'
test-logs:
	@test -n "$(FOLIO_HOST)"
	$(SSH) $(FOLIO_HOST) 'journalctl --no-pager -n 60 -u folio-api -u folio-worker'
test-rollback:
	@test -n "$(FOLIO_HOST)" && [[ "$(REV)" =~ ^[a-zA-Z0-9_-]+$$ ]]
	$(SSH) $(FOLIO_HOST) 'bash $(ROOT)/current/deploy/release.sh $(REV) rollback'

.PHONY: connect-path
connect-path:
	@test -n "$(FOLIO_HOST)"
	$(SSH) $(FOLIO_HOST) 'python3 -B $(ROOT)/current/deploy/connect-path.py'


.PHONY: enable-direct use-relay
enable-direct:
	@test -n "$(FOLIO_HOST)"
	$(SSH) $(FOLIO_HOST) 'python3 -B $(ROOT)/current/deploy/transfer-mode.py direct'
use-relay:
	@test -n "$(FOLIO_HOST)"
	$(SSH) $(FOLIO_HOST) 'python3 -B $(ROOT)/current/deploy/transfer-mode.py relay'
