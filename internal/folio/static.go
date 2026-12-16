package folio

import (
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Static build assets only. Never transform the private API, source bytes,
// media ranges, wallpaper or content negotiated by a storage service.
func serveCompressedAsset(w http.ResponseWriter, r *http.Request, original string) bool {
	var mime string
	switch filepath.Ext(original) {
	case ".js", ".mjs":
		mime = "text/javascript; charset=utf-8"
	case ".css":
		mime = "text/css; charset=utf-8"
	default:
		return false
	}
	w.Header().Add("Vary", "Accept-Encoding")
	if r.Header.Get("Range") != "" || !allowGzip(r.Header.Values("Accept-Encoding")) {
		return false
	}
	packed := original + ".gz"
	file, err := os.Open(packed)
	if err != nil {
		return false
	}
	defer file.Close()
	stat, err := file.Stat()
	if err != nil || !stat.Mode().IsRegular() || stat.Size() == 0 {
		return false
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("Content-Encoding", "gzip")
	w.Header().Set("Content-Length", strconv.FormatInt(stat.Size(), 10))
	http.ServeContent(w, r, filepath.Base(original), stat.ModTime(), file)
	return true
}

// Select only an explicitly advertised gzip coding. A client with no
// preference or an invalid quality value keeps the original response.
func allowGzip(values []string) bool {
	for _, v := range values {
		for _, coding := range strings.Split(v, ",") {
			token, param, weight := strings.Cut(coding, ";")
			if !strings.EqualFold(strings.TrimSpace(token), "gzip") {
				continue
			}
			if !weight {
				return true
			}
			k, val, ok := strings.Cut(strings.TrimSpace(param), "=")
			if !ok || !strings.EqualFold(strings.TrimSpace(k), "q") {
				return false
			}
			n, err := strconv.ParseFloat(strings.TrimSpace(val), 64)
			return err == nil && n > 0 && n <= 1
		}
	}
	return false
}
