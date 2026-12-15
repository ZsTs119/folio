package folio

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

func (s *Server) Work(ctx context.Context) error {
	next := time.Time{}
	for ctx.Err() == nil {
		if time.Now().After(next) {
			if e := s.maintenance(ctx); e != nil {
				log.Printf("maintenance failed %T", e)
			}
			next = time.Now().Add(30 * time.Minute)
		}
		worked, e := s.RunOne(ctx)
		if e != nil {
			log.Printf("queue error %T", e)
		}
		if !worked || e != nil {
			select {
			case <-ctx.Done():
				return nil
			case <-time.After(1500 * time.Millisecond):
			}
		}
	}
	return nil
}
func (s *Server) RunOne(ctx context.Context) (bool, error) {
	j, e := s.Q.ClaimJob(ctx)
	if e == pgx.ErrNoRows {
		return false, nil
	}
	if e != nil {
		return false, e
	}
	sub, cancel := context.WithTimeout(ctx, 40*time.Minute)
	defer cancel()
	if j.Kind == "remove" {
		e = s.Objects.Delete(sub, j.Target)
	} else {
		e = s.preview(sub, j.Target)
	}
	if ctx.Err() != nil {
		// Shutdown should not spend a retry or leave an item leased for 45 minutes.
		cleanup, cancelJob := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
		defer cancelJob()
		_, err := s.DB.Exec(cleanup, "update folio_jobs set run_at=now(),attempts=greatest(0,attempts-1) where id=$1", j.ID)
		return true, err
	}
	if e != nil && !errors.Is(e, pgx.ErrNoRows) {
		log.Printf("job %d %s failed %T", j.ID, j.Kind, e)
		if j.Kind == "remove" || j.Attempts < 3 {
			_, err := s.DB.Exec(ctx, "update folio_jobs set run_at=now()+$1::int*interval '30 seconds' where id=$2", min(j.Attempts, 120), j.ID)
			return true, err
		}
		if _, e = s.DB.Exec(ctx, "update folio_blobs set state='failed' where digest=$1", j.Target); e != nil {
			return true, e
		}
	}
	_, e = s.DB.Exec(ctx, "delete from folio_jobs where id=$1", j.ID)
	return true, e
}

func (s *Server) maintenance(ctx context.Context) error {
	for _, sql := range []string{
		"delete from folio_sessions where expires_at<now()",
		"delete from folio_activity_logs where created_at<now()-interval '1 year'",
		"delete from folio_uploads where state='done' and touched_at<now()-interval '7 days'",
		"update folio_uploads set state='cancelled' where state='open' and touched_at<now()-interval '7 days'",
	} {
		if _, e := s.DB.Exec(ctx, sql); e != nil {
			return e
		}
	}
	rows, e := s.DB.Query(ctx, "select "+uploadCols+" from folio_uploads where state='cancelled' limit 32")
	if e != nil {
		return e
	}
	pending, e := pgx.CollectRows(rows, func(row pgx.CollectableRow) (upload, error) { var t upload; err := t.scan(row); return t, err })
	if e != nil {
		return e
	}
	for _, t := range pending {
		if e = s.cleanupUpload(ctx, t); e != nil {
			log.Printf("cleanup failed %T", e)
		}
	}
	return txDo(ctx, s.DB, func(tx pgx.Tx) error {
		rows, e := tx.Query(ctx, `select id,name,deleted_by from folio_assets where id=trash_group and trashed_at<=now()-interval '30 days'
      union all select id,name,deleted_by from folio_folders where id=trash_group and trashed_at<=now()-interval '30 days' limit 32`)
		if e != nil {
			return e
		}
		type gone struct{ id, name, uid string }
		list, e := pgx.CollectRows(rows, func(r pgx.CollectableRow) (gone, error) {
			var a gone
			err := r.Scan(&a.id, &a.name, &a.uid)
			return a, err
		})
		if e != nil {
			return e
		}
		for _, v := range list {
			if e = purge(ctx, tx, v.id); e != nil {
				return e
			}
			if e = audit(ctx, tx, v.uid, "expire", v.id, v.name, "系统到期清理"); e != nil {
				return e
			}
		}
		return nil
	})
}

type probeResult struct {
	Streams []struct {
		Width, Height, Channels int
		Side                    []struct {
			Rotation int `json:"rotation"`
		} `json:"side_data_list"`
		Tags  struct{ Rotate string } `json:"tags"`
		Codec string                  `json:"codec_name"`
		Kind  string                  `json:"codec_type"`
		Rate  string                  `json:"sample_rate"`
		Flags struct {
			Cover int `json:"attached_pic"`
		} `json:"disposition"`
	}
	Format struct{ Duration string }
}

const formats = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,aac,mp3,flac,wav,ogg,gif,apng,png_pipe,jpeg_pipe,webp_pipe,bmp_pipe,tiff_pipe,image2"

func probe(ctx context.Context, file string) (probeResult, error) {
	var res probeResult
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	data, e := exec.CommandContext(ctx, "ffprobe", "-v", "error", "-threads", "1", "-protocol_whitelist", "file", "-format_whitelist", formats, "-show_entries", "stream=width,height,codec_name,codec_type,channels,sample_rate:stream_disposition=attached_pic:stream_side_data=rotation:stream_tags=rotate:format=duration", "-of", "json", file).Output()
	if e != nil {
		return res, e
	}
	e = json.Unmarshal(data, &res)
	return res, e
}
func convert(ctx context.Context, in, out string, args ...string) error {
	flags := []string{"-nostdin", "-hide_banner", "-v", "error", "-y", "-protocol_whitelist", "file", "-format_whitelist", formats, "-threads", "1", "-filter_threads", "1", "-i", in, "-map_metadata", "-1", "-map_chapters", "-1"}
	flags = append(flags, args...)
	flags = append(flags, "-threads", "1", out)
	return exec.CommandContext(ctx, "ffmpeg", flags...).Run()
}
func makePeaks(ctx context.Context, in, dir string) error {
	raw := filepath.Join(dir, "pcm.raw")
	if e := convert(ctx, in, raw, "-vn", "-t", "14400", "-ac", "1", "-ar", "2000", "-f", "s16le"); e != nil {
		return e
	}
	f, e := os.Open(raw)
	if e != nil {
		return e
	}
	defer f.Close()
	st, e := f.Stat()
	if e != nil {
		return e
	}
	out := make([]float32, 1024)
	data := make([]byte, 32768)
	pos := int64(0)
	for {
		n, e := f.Read(data)
		for i := 0; i+1 < n; i += 2 {
			v := float32(int16(binary.LittleEndian.Uint16(data[i:]))) / 32768
			if v < 0 {
				v = -v
			}
			k := min(int64(len(out)-1), (pos+int64(i))*int64(len(out))/max(1, st.Size()))
			out[k] = max(out[k], v)
		}
		pos += int64(n)
		if e == io.EOF {
			break
		}
		if e != nil {
			return e
		}
	}
	buf, _ := json.Marshal(out)
	return os.WriteFile(filepath.Join(dir, "peaks.json"), buf, 0600)
}

type variantFile struct {
	name, key, mime string
	size            int64
}

func (s *Server) preview(ctx context.Context, digest string) error {
	var kind, key string
	var size int64
	if e := s.DB.QueryRow(ctx, "select kind,object_key,bytes from folio_blobs where digest=$1 and state='queued'", digest).Scan(&kind, &key, &size); e != nil {
		return e
	}
	if kind != "image" && kind != "audio" && kind != "video" {
		_, e := s.DB.Exec(ctx, "update folio_blobs set state='ready' where digest=$1", digest)
		return e
	}
	dir, e := os.MkdirTemp(s.C.Work, "media-")
	if e != nil {
		return e
	}
	defer os.RemoveAll(dir)
	in := filepath.Join(dir, "input")
	rd, e := s.Objects.Open(ctx, key, "")
	if e != nil {
		return e
	}
	e = writeFile(in, rd, size)
	rd.Close()
	if e != nil {
		return e
	}
	p, e := probe(ctx, in)
	if e != nil {
		return e
	}
	duration, _ := strconv.ParseFloat(p.Format.Duration, 64)
	if duration < 0 || duration > 24*3600 {
		return errors.New("duration outside preview limit")
	}
	var width, height int
	var cover bool
	details := M{}
	tracks := 0
	for _, st := range p.Streams {
		if st.Kind == "video" && (width == 0 || cover && st.Flags.Cover == 0) {
			width = st.Width
			height = st.Height
			cover = st.Flags.Cover == 1
			rotation, _ := strconv.Atoi(st.Tags.Rotate)
			for _, side := range st.Side {
				if side.Rotation != 0 {
					rotation = side.Rotation
					break
				}
			}
			if rotation%180 == 90 || rotation%180 == -90 {
				width, height = height, width
			}
			details["rotation"] = rotation
			details["video"] = st.Codec
		}
		if st.Kind == "audio" {
			tracks++
			details["codec"] = st.Codec
			details["rate"] = st.Rate
			details["channels"] = st.Channels
		}
	}
	details["tracks"] = tracks
	if width > 32000 || height > 32000 || int64(width)*int64(height) > 100000000 {
		return errors.New("pixel limit")
	}
	variants := []variantFile{}
	registered := false
	defer func() {
		if !registered && len(variants) > 0 {
			cleanup, done := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
			defer done()
			for _, v := range variants {
				_, err := s.DB.Exec(cleanup, "insert into folio_jobs(kind,target) select 'remove',$1::text where not exists(select from folio_asset_variants where object_key=$1) on conflict do nothing", v.key)
				if err != nil {
					log.Printf("variant cleanup failed %T", err)
				}
			}
		}
	}()
	put := func(filename, mime string) error {
		local := filepath.Join(dir, filename)
		st, err := os.Stat(local)
		if err != nil {
			return err
		}
		typ, _, _ := strings.Cut(filename, ".")
		prefix := "previews"
		if typ == "thumb" || typ == "medium" {
			prefix = "thumbnails"
		} else if typ == "peaks" {
			prefix = "waveforms"
		}
		k := prefix + "/" + randomID() + "/" + filename
		variants = append(variants, variantFile{typ, k, mime, st.Size()})
		return s.Objects.Put(ctx, k, local, mime)
	}
	if kind != "audio" || cover {
		for _, sz := range []struct {
			key string
			w   int
		}{{"thumb", 320}, {"medium", 640}, {"preview", 1600}} {
			if sz.key == "preview" && kind != "image" {
				continue
			}
			name := sz.key + ".jpg"
			output := filepath.Join(dir, name)
			scale := fmt.Sprintf("scale='min(%d,iw)':'min(%d,ih)':force_original_aspect_ratio=decrease", sz.w, sz.w)
			args := []string{"-map", "0:v:0", "-an", "-frames:v", "1", "-vf", scale, "-q:v", "3", "-update", "1"}
			if kind == "video" && duration > 2 {
				args = append([]string{"-ss", "1"}, args...)
			}
			var err error
			if _, err = exec.LookPath("vipsthumbnail"); kind == "image" && err == nil {
				err = exec.CommandContext(ctx, "vipsthumbnail", in, "--size", strconv.Itoa(sz.w)+"x"+strconv.Itoa(sz.w)+">", "-o", output+"[Q=86,strip]").Run()
			} else {
				err = errors.New("fallback")
			}
			if err != nil {
				err = convert(ctx, in, output, args...)
			}
			if err != nil {
				if kind == "audio" {
					break
				}
				return err
			}
			if err = put(name, "image/jpeg"); err != nil {
				return err
			}
		}
	}
	if kind == "video" {
		if e = convert(ctx, in, filepath.Join(dir, "preview.mp4"), "-map", "0:v:0", "-map", "0:a:0?", "-vf", "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "25", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-fs", "3221225472"); e != nil {
			return e
		}
		if e = put("preview.mp4", "video/mp4"); e != nil {
			return e
		}
	}
	if kind == "audio" {
		if e = convert(ctx, in, filepath.Join(dir, "preview.m4a"), "-vn", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"); e != nil {
			return e
		}
		if e = put("preview.m4a", "audio/mp4"); e != nil {
			return e
		}
		if e = makePeaks(ctx, in, dir); e == nil {
			if e = put("peaks.json", "application/json"); e != nil {
				return e
			}
		}
	}
	e = txDo(ctx, s.DB, func(tx pgx.Tx) error {
		res, e := tx.Exec(ctx, `update folio_blobs set state='ready',width=$1,height=$2,duration_ms=$3,details=$4 where digest=$5 and object_key=$6`, width, height, int64(duration*1000), details, digest, key)
		if e != nil {
			return e
		}
		if res.RowsAffected() != 1 {
			return pgx.ErrNoRows
		}
		for _, v := range variants {
			if _, e = tx.Exec(ctx, "insert into folio_asset_variants(digest,variant,object_key,mime,bytes) values($1,$2,$3,$4,$5)", digest, v.name, v.key, v.mime, v.size); e != nil {
				return e
			}
		}
		return nil
	})
	registered = e == nil
	return e
}
