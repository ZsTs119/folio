package folio

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"time"

	"github.com/jackc/pgx/v5"
)

// Successful operations belong to a fixed, authenticated selection and live
// no longer than that selection. A lost HTTP response can be read once more
// without asking the database to apply the mutation a second time.
type batchReceipt struct {
	digest   string
	complete bool
	body     []byte
}

var operationID = regexp.MustCompile("^[0-9a-f]{32}$")

type resultBuffer struct {
	bytes.Buffer
	header http.Header
}

func (b *resultBuffer) Header() http.Header { return b.header }
func (b *resultBuffer) WriteHeader(_ int)   {}

func (v *viewStore) reserve(token, op, digest string, owner viewOwner, readOnly bool) ([]byte, *viewLease, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	lease := v.entries[token]
	if lease == nil || lease.view.owner != owner || !lease.view.selection || !time.Now().Before(lease.expires) {
		return nil, nil, selectionExpired
	}
	if prior, found := lease.receipts[op]; found {
		if prior.digest != digest {
			return nil, nil, stale
		}
		if !prior.complete {
			return nil, nil, problem{409, "这批操作正在处理，请稍后核对结果"}
		}
		if prior.body == nil {
			return nil, nil, problem{409, "这批操作已完成，请刷新核对结果"}
		}
		return prior.body, lease, nil
	}
	if readOnly {
		return nil, nil, problem{409, "尚未收到完成回执，请核对后重试"}
	}
	if len(lease.receipts) >= 4096 {
		return nil, nil, problem{409, "请重新确认选择范围"}
	}
	if lease.receipts == nil {
		lease.receipts = map[string]batchReceipt{}
	}
	lease.receipts[op] = batchReceipt{digest: digest}
	return nil, lease, nil
}
func (v *viewStore) finish(token, op string, lease *viewLease, result []byte) {
	v.mu.Lock()
	defer v.mu.Unlock()
	if v.entries[token] != lease {
		return
	}
	if result == nil {
		delete(lease.receipts, op)
		return
	}
	slot := lease.receipts[op]
	slot.complete = true
	// Bound stored responses even when large batches contain long names.
	// Above budget keep only a completion marker, never replay the write.
	if v.bytes+len(result) <= 16<<20 {
		slot.body = bytes.Clone(result)
		v.bytes += len(result)
		lease.bytes += len(result)
	}
	lease.receipts[op] = slot
}

func (s *Server) withReceipt(write endpoint) endpoint {
	return func(w http.ResponseWriter, r *http.Request, u user) error {
		token, op := r.Header.Get("X-Folio-Selection"), r.Header.Get("X-Folio-Operation")
		checkOnly := r.Header.Get("X-Folio-Receipt") == "only"
		if op == "" && !checkOnly {
			return write(w, r, u)
		}
		if !operationID.MatchString(op) || token == "" {
			return bad("请检查批次编号")
		}
		data, e := io.ReadAll(io.LimitReader(r.Body, (1<<20)+1))
		if e != nil || len(data) > 1<<20 {
			return bad("请检查输入内容")
		}
		digest := sum(r.URL.Path + "\n" + string(data))
		prior, lease, e := s.views.reserve(token, op, digest, ownerOf(r, u), checkOnly)
		if e != nil {
			return e
		}
		if prior == nil {
			var receipt []byte
			defer func() { s.views.finish(token, op, lease, receipt) }()
			r.Body = io.NopCloser(bytes.NewReader(data))
			copied := &resultBuffer{header: http.Header{}}
			if e = write(copied, r, u); e != nil {
				return e
			}
			receipt = copied.Bytes()
			prior = receipt
		} else {
			// Recheck current source and destination access before disclosing
			// a previous receipt after a network interruption.
			if r.URL.Path == Base+"/batch/names" {
				var in renameRequest
				if e = json.Unmarshal(data, &in); e != nil {
					return bad("请检查重命名范围")
				}
				e = pgx.BeginTxFunc(r.Context(), s.DB, consistentRead, func(tx pgx.Tx) error {
					return s.checkRename(tx, r, u, in, true)
				})
				if e != nil {
					return e
				}
			}
			for _, id := range []string{lease.view.scope.Get("collection"), param(r, "id")} {
				if id != "" {
					if _, e = collectionAccess(r.Context(), s.DB, u, id); e != nil {
						return e
					}
				}
			}
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_, e = w.Write(prior)
		return e
	}
}
