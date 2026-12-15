package folio

import (
	"context"
	"net/http"
	"path"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5"
)

type bundleRequest struct {
	IDs        []string `json:"ids"`
	Folder     string   `json:"folder"`
	Collection string   `json:"collection"`
}
type packageFile struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	Path       string `json:"path"`
	Kind       string `json:"kind"`
	Bytes      int64  `json:"bytes"`
	Restricted bool   `json:"restricted"`
	Retired    bool   `json:"retired"`
	Width      int    `json:"width"`
	Height     int    `json:"height"`
	Part       string `json:"part,omitempty"`
	Skip       string `json:"skip,omitempty"`
}
type packagePart struct {
	IDs   []string `json:"ids"`
	Bytes int64    `json:"bytes"`
}
type packagePlan struct {
	Selected   int           `json:"selected"`
	Available  int           `json:"available"`
	Restricted int           `json:"restricted"`
	Skipped    int           `json:"skipped"`
	Retired    int           `json:"retired"`
	Files      []packageFile `json:"files"`
	Packs      []packagePart `json:"packs"`
}

const packLimit int64 = 10 << 30

// Resolve relative names and membership from the live tree. Never trust a
// browser-supplied archive path or a plan's previous access decision.
func (s *Server) packageFiles(ctx context.Context, u user, req bundleRequest) ([]packageFile, error) {
	if req.Collection != "" && req.Folder != "" || len(req.IDs) == 0 && req.Collection == "" && req.Folder == "" || !uniqueIDs(req.IDs, 25000) {
		return nil, bad("请选择有效的下载范围")
	}
	if req.Collection != "" {
		if _, e := collectionAccess(ctx, s.DB, u, req.Collection); e != nil {
			return nil, e
		}
	}
	if req.Folder != "" {
		var live bool
		if e := s.DB.QueryRow(ctx, "select exists(select from folio_folders where id=$1 and trashed_at is null)", req.Folder).Scan(&live); e != nil {
			return nil, e
		}
		if !live {
			return nil, missing
		}
	}
	rows, e := s.DB.Query(ctx, `with recursive tree(id,location) as (
   select id,name from folio_folders where trashed_at is null and (($3='' and parent_id is null) or id=$3)
   union all select f.id,t.location||'/'||f.name from folio_folders f join tree t on t.id=f.parent_id where f.trashed_at is null
  ), selection as (select * from unnest($5::text[]) with ordinality input(k,ord))
  select a.id,a.name,coalesce(t.location,''),b.kind,b.bytes, (r.digest is not null and not $2::boolean),
  a.status='retired',b.width,b.height
  from folio_assets a join folio_blobs b on a.digest=b.digest
   left join folio_restrictions r on r.digest=a.digest
   left join tree t on t.id=a.folder_id
   left join folio_collection_items i on i.asset_id=a.id and i.collection_id=$4
   left join folio_collections c on c.id=i.collection_id
   left join selection on selection.k=a.id
  where a.trashed_at is null and ($3='' or t.id is not null)
   and ($4='' or `+collectionVisibility+`)
   and (coalesce(cardinality($5::text[]),0)=0 or selection.k is not null)
  order by selection.ord,i.position,t.location,lower(a.name),a.id`, u.ID, u.Role == "admin", req.Folder, req.Collection, req.IDs)
	if e != nil {
		return nil, e
	}
	list, e := pgx.CollectRows(rows, func(row pgx.CollectableRow) (packageFile, error) {
		var f packageFile
		err := row.Scan(&f.ID, &f.Name, &f.Path, &f.Kind, &f.Bytes, &f.Restricted, &f.Retired, &f.Width, &f.Height)
		f.Part = releasePart(f)
		return f, err
	})
	return list, e
}
func releasePart(f packageFile) string {
	name := strings.ToLower(f.Name)
	switch f.Kind {
	case "video":
		return "video"
	case "text":
		switch path.Ext(name) {
		case ".txt", ".md":
			if strings.Contains(name, "文案") || strings.Contains(name, "caption") || strings.Contains(name, "copy") {
				return "copy"
			}
			return "text"
		}
	case "image":
		if !strings.Contains(name, "封面") && !strings.Contains(name, "cover") {
			return "image"
		}
		if f.Width > f.Height && f.Height > 0 {
			return "landscape"
		}
		if f.Height > f.Width && f.Width > 0 {
			return "portrait"
		}
		horizontal := strings.Contains(name, "横") || strings.Contains(name, "landscape")
		vertical := strings.Contains(name, "竖") || strings.Contains(name, "portrait")
		if horizontal != vertical {
			if horizontal {
				return "landscape"
			}
			return "portrait"
		}
		return "image"
	}
	return "extra"
}
func partition(files []packageFile, selected int) packagePlan {
	p := packagePlan{Files: files, Selected: max(len(files), selected), Packs: []packagePart{}}
	if p.Files == nil {
		p.Files = []packageFile{}
	}
	p.Skipped = p.Selected - len(files)
	for i, f := range files {
		if f.Restricted {
			p.Restricted++
			p.Files[i].Skip = "禁止下载"
			continue
		}
		if f.Bytes > packLimit {
			p.Skipped++
			p.Files[i].Skip = "超过 10 GiB，请单独下载"
			continue
		}
		if f.Retired {
			p.Retired++
		}
		p.Available++
		last := len(p.Packs) - 1
		if last < 0 || len(p.Packs[last].IDs) >= 100 || p.Packs[last].Bytes+f.Bytes > packLimit {
			p.Packs = append(p.Packs, packagePart{})
			last++
		}
		p.Packs[last].IDs = append(p.Packs[last].IDs, f.ID)
		p.Packs[last].Bytes += f.Bytes
	}
	return p
}
func (s *Server) planBundle(w http.ResponseWriter, r *http.Request, u user) error {
	var in bundleRequest
	if e := read(r, &in); e != nil {
		return e
	}
	list, e := s.packageFiles(r.Context(), u, in)
	if e != nil {
		return e
	}
	return ok(w, partition(list, len(in.IDs)))
}

var deviceName = regexp.MustCompile(`(?i)^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)`)

func archiveSegment(name string) string {
	name = strings.Map(func(r rune) rune {
		if r < 32 || strings.ContainsRune("<>:\"/\\|?*", r) {
			return '_'
		}
		return r
	}, name)
	name = strings.TrimRight(name, " .")
	if name == "" {
		return "_"
	}
	if deviceName.MatchString(name) {
		return "_" + name
	}
	return name
}
func archiveName(f packageFile) string {
	parts := []string{}
	if f.Path != "" {
		for _, v := range strings.Split(f.Path, "/") {
			parts = append(parts, archiveSegment(v))
		}
	}
	return strings.Join(append(parts, archiveSegment(f.Name)), "/")
}
