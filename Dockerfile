FROM node:22-alpine AS frontend
WORKDIR /src/web
ENV UV_THREADPOOL_SIZE=1 RAYON_NUM_THREADS=1 GOMAXPROCS=1
COPY web/package*.json ./
RUN npm ci --ignore-scripts --no-fund --no-audit --maxsockets=1 --replace-registry-host=always --registry=https://registry.npmjs.org
COPY web/ ./
RUN npm run build

FROM golang:1.26-alpine AS backend
WORKDIR /src
ENV CGO_ENABLED=0 GOMAXPROCS=1 GOFLAGS=-p=1
COPY go.mod go.sum ./
RUN go mod download && go mod verify
COPY cmd/ cmd/
COPY internal/ internal/
COPY migrations/ migrations/
RUN go build -trimpath -buildvcs=false -ldflags="-s -w" -o /build/folio ./cmd/folio

COPY --from=frontend /src/web/dist /build/web

FROM alpine:3.24
RUN apk add --no-cache ca-certificates ffmpeg tzdata && mkdir -p /var/lib/folio && chown 10001:10001 /var/lib/folio
COPY --from=backend /build/folio /usr/local/bin/folio
WORKDIR /opt/folio
COPY --from=backend /build/web ./web
COPY LICENSE THIRD_PARTY_NOTICES.md docker/folio.yaml ./
COPY docker/setup-admin /usr/local/bin/setup-admin
RUN chmod 755 /usr/local/bin/setup-admin
USER 10001:10001
ENTRYPOINT ["folio"]
CMD ["serve","-config","/opt/folio/folio.yaml"]
