package folio

import (
	"context"
	"fmt"
	"net/http"
	"path"
	"regexp"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
)

type uploadInput struct {
	SourceEdited bool     `json:"sourceEdited"`
	Name         string   `json:"name"`
	Folder       string   `json:"folder"`
	Relative     string   `json:"relative"`
	Bytes        int64    `json:"bytes"`
	Digest       string   `json:"digest"`
	Mode         string   `json:"mode"`
	ItemKey      string   `json:"itemKey"`
	BatchKey     string   `json:"batchKey"`
	Title        string   `json:"title"`
	Source       string   `json:"source"`
	Tags         []string `json:"tags"`
	Sequence     int      `json:"sequence"`
	Naming       string   `json:"naming"`
	Version      string   `json:"version"`
	Anchor       string   `json:"anchor"`
	Pending      bool     `json:"pending"`
}
type uploadPlan struct {
	Input    uploadInput `json:"input"`
	Template string      `json:"template"`
	Status   string      `json:"status"`
}
type previewPlan struct {
	uploadPlan
	Next         string      `json:"next"`
	Missing      []string    `json:"missing"`
	Rules        uploadRules `json:"rules"`
	Hint         string      `json:"hint"`
	Conflict     string      `json:"conflict,omitempty"`
	Existing     string      `json:"existing,omitempty"`
	ExistingName string      `json:"existingName,omitempty"`
	Path         string      `json:"path,omitempty"`
}

var cameraName = regexp.MustCompile(`(?i)^(?:img|dsc|dji|vid|pxl|mvimg|mov|clip|c|mvi|gopr|wx_camera|mmexport|clipboard|screenshot|screen[_ -]?recording)?[0-9_. -]*$`)
var sourceCode = regexp.MustCompile(`(?i)HYB[-_ ]?[[:alpha:]]{0,6}[-_ ]?[0-9]{1,16}(?:[-_][0-9]{1,6})?`)
var opKey = regexp.MustCompile(`^[0-9a-f]{32}$`)

func descriptive(name string) bool {
	stem := strings.TrimSpace(strings.TrimSuffix(name, path.Ext(name)))
	return stem != "" && !cameraName.MatchString(stem) && !strings.EqualFold(stem, "untitled") && !strings.EqualFold(stem, "未命名")
}
func canonical(original, title, template string, seq int) string {
	if template == "保留原名" || title == "" {
		return original
	}
	ext := strings.ToLower(path.Ext(original))
	if ext == strings.ToLower(original) {
		ext = ""
	}
	switch template {
	case "内容描述":
		return title + ext
	case "序号_内容描述":
		return fmt.Sprintf("%03d_%s%s", seq, title, ext)
	default:
		return fmt.Sprintf("%s_%03d%s", title, seq, ext)
	}
}

// Resolve only existing ancestors. Missing descendants are created inside the
// final asset transaction, never while the client is inspecting a batch.
func plannedFolder(ctx context.Context, tx pgx.Tx, in uploadInput) (string, []string, error) {
	parent := in.Folder
	if e := activeFolder(ctx, tx, parent); e != nil {
		return "", nil, e
	}
	if in.Relative == "" {
		return parent, nil, nil
	}
	names := strings.Split(in.Relative, "/")
	if len(names) > 32 || len(in.Relative) > 2048 {
		return "", nil, bad("文件夹层级过深")
	}
	var suffix []string
	for _, name := range names {
		if !validName(name) {
			return "", nil, bad("目录名不合法")
		}
		if len(suffix) > 0 {
			suffix = append(suffix, name)
			continue
		}
		var next string
		e := tx.QueryRow(ctx, `select id from folio_folders where coalesce(parent_id,'')=$1 and lower(name)=lower($2) and trashed_at is null`, parent, name).Scan(&next)
		if e == pgx.ErrNoRows {
			suffix = append(suffix, name)
			continue
		}
		if e != nil {
			return "", nil, e
		}
		parent = next
	}
	return parent, suffix, nil
}
func sameRules(ctx context.Context, tx pgx.Tx, in uploadInput, folder string, info ruleInfo) error {
	if in.Version == info.Version && in.Anchor == folder {
		return nil
	}
	// Previous items in the same folder batch may have materialized a suffix.
	// Only accept an unmodified chain of new, inheriting directories.
	if in.Relative != "" && in.Anchor != folder {
		anchor, e := resolveRules(ctx, tx, in.Anchor)
		if e != nil {
			return e
		}
		if anchor.Version == in.Version {
			for current := folder; current != "" && current != in.Folder; {
				var parent string
				e = tx.QueryRow(ctx, "select coalesce(parent_id,'') from folio_folders where id=$1 and rules='{}'::jsonb and revision=1 and trashed_at is null", current).Scan(&parent)
				if e == pgx.ErrNoRows {
					break
				}
				if e != nil {
					return e
				}
				if parent == in.Anchor {
					return nil
				}
				current = parent
			}
		}
	}
	return problem{409, "目录或上传规则已变化，请重新整理受影响的项目"}
}

func (s *Server) planOne(ctx context.Context, tx pgx.Tx, in uploadInput, check bool, reserved map[string]bool) (previewPlan, error) {
	p := previewPlan{Missing: []string{}}
	if in.Mode != "" && in.Mode != "keep" && in.Mode != "number" || in.ItemKey != "" && !opKey.MatchString(in.ItemKey) || in.BatchKey != "" && !opKey.MatchString(in.BatchKey) ||
		in.Naming != "" && in.Naming != "original" && in.Naming != "auto" || in.Sequence < 0 || in.Sequence > 1000000 {
		return p, bad("无效的上传或命名方式")
	}
	if !shaRX.MatchString(in.Digest) || in.Bytes < 1 || in.Bytes > s.C.MaxBytes || !validName(in.Name) {
		return p, bad("请检查文件名、大小和校验值")
	}
	folder, suffix, e := plannedFolder(ctx, tx, in)
	if e != nil {
		return p, e
	}
	info, e := resolveRules(ctx, tx, folder)
	if e != nil {
		return p, e
	}
	if check && (in.Version != "" || in.ItemKey != "") {
		if e = sameRules(ctx, tx, in, folder, info); e != nil {
			return p, e
		}
	}
	in.Version = info.Version
	in.Anchor = folder
	rules := info.Effective
	p.Rules = rules
	pending := folder == "" && in.Pending
	if folder != "" {
		if e = tx.QueryRow(ctx, "select description,id in ("+inboxTree+") from folio_folders where id=$1", folder).Scan(&p.Hint, &pending); e != nil {
			return p, e
		}
	}
	// A directory dropped into the inbox keeps its relative path. Never
	// turn a pre-existing product folder into an inbox as a side effect.
	if in.Folder == "" && in.Pending && !pending && folder != "" {
		p.Missing = append(p.Missing, "根目录已有同名文件夹，请明确选择目标")
	}
	if !pending && len(suffix) > 0 {
		if e = tx.QueryRow(ctx, "select exists(select from unnest($1::text[]) name where name ~ $2)", suffix, inboxPattern).Scan(&pending); e != nil {
			return p, e
		}
	}
	if in.Folder == "" && !in.Pending {
		p.Missing = append(p.Missing, "选择位置或确认待整理")
	}
	if in.Tags == nil {
		in.Tags = slices.Clone(rules.Tags)
		if in.Tags == nil {
			in.Tags = []string{}
		}
	}
	p.Input = in
	if !uniqueIDs(in.Tags, 128) {
		return p, bad("请检查标签")
	}
	if e = validateTerms(ctx, tx, in.Tags, rules.Groups); e != nil {
		return p, e
	}
	in.Title = strings.TrimSpace(in.Title)
	in.Source = strings.TrimSpace(in.Source)
	if in.Source == "" && !in.SourceEdited {
		in.Source = rules.Source
	}
	if len(in.Title) > 400 || len(in.Source) > 300 {
		return p, bad("请缩短描述或来源")
	}
	if in.Title == "" && (rules.RequireTitle || pending || !descriptive(in.Name)) {
		p.Missing = append(p.Missing, "内容描述")
	}
	if (rules.RequireSource || pending) && strings.TrimSpace(in.Source) == "" {
		p.Missing = append(p.Missing, "来源")
	}
	if rules.RequireTags && len(in.Tags) == 0 {
		p.Missing = append(p.Missing, "内容标签")
	}
	if len(rules.Groups) > 0 {
		rows, e := tx.Query(ctx, `select name from folio_tag_groups g where g.id=any($1::text[]) and not exists(select from folio_tags t where t.group_id=g.id and t.id=any($2::text[])) order by position,name`, rules.Groups, in.Tags)
		if e != nil {
			return p, e
		}
		missing, e := pgx.CollectRows(rows, pgx.RowTo[string])
		if e != nil {
			return p, e
		}
		for _, name := range missing {
			p.Missing = append(p.Missing, "标签 · "+name)
		}
	}
	p.Template = rules.Template
	if in.Naming == "original" {
		p.Template = "保留原名"
	} else if in.Naming == "auto" && p.Template == "保留原名" {
		p.Template = "内容描述_序号"
	}
	if p.Template == "保留原名" && !descriptive(in.Name) {
		p.Missing = append(p.Missing, "原名缺少描述，请改用自动命名")
	}
	if in.Sequence == 0 {
		in.Sequence = 1
	}
	p.Status = rules.Status
	p.Input = in
	next := canonical(in.Name, in.Title, p.Template, in.Sequence)
	if !validName(next) {
		p.Missing = append(p.Missing, "文件名过长或含非法字符")
		return p, nil
	}
	var existingFolder string
	e = tx.QueryRow(ctx, `select id,name,coalesce(folder_id,'') from folio_assets where digest=$1 and trashed_at is null order by (coalesce(folder_id,'')=$2) desc,created_at,id limit 1`, in.Digest, folder).Scan(&p.Existing, &p.ExistingName, &existingFolder)
	if e != nil && e != pgx.ErrNoRows {
		return p, e
	}
	if p.Existing != "" {
		p.Conflict = "same"
		if p.Path, e = trail(ctx, tx, existingFolder); e != nil {
			return p, e
		}
	}
	key := func(name string) string { return in.Folder + "/" + strings.ToLower(in.Relative+"/"+name) }
	p.Next = next
	for n := 1; n <= 10000; n++ {
		used := reserved[key(p.Next)]
		if len(suffix) == 0 && !used {
			if e = tx.QueryRow(ctx, "select exists(select from folio_assets where coalesce(folder_id,'')=$1 and lower(name)=lower($2) and trashed_at is null)", folder, p.Next).Scan(&used); e != nil {
				return p, e
			}
		}
		if !used {
			if reserved != nil {
				reserved[key(p.Next)] = true
			}
			return p, nil
		}
		if p.Conflict == "" {
			p.Conflict = "name"
		}
		if strings.Contains(p.Template, "序号") && in.Title != "" {
			p.Next = canonical(in.Name, in.Title, p.Template, in.Sequence+n)
		} else {
			ext := path.Ext(next)
			if ext == next {
				ext = ""
			}
			p.Next = fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(next, ext), n+1, ext)
		}
		if !validName(p.Next) {
			return p, bad("请缩短文件名")
		}
	}
	return p, bad("同名项目过多，请更换描述")
}

func (p previewPlan) conflictInfo() M {
	return M{"conflict": p.Conflict, "existing": p.Existing, "existingName": p.ExistingName, "path": p.Path, "next": p.Next, "folder": p.Input.Folder}
}

func (s *Server) planUploads(w http.ResponseWriter, r *http.Request, u user) error {
	var in struct{ Items []uploadInput }
	if e := read(r, &in); e != nil {
		return e
	}
	if len(in.Items) < 1 || len(in.Items) > 300 {
		return bad("每次预检 1 到 300 项")
	}
	out := []previewPlan{}
	ctx := r.Context()
	e := pgx.BeginTxFunc(ctx, s.DB, pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) error {
		reserved := map[string]bool{}
		seen := map[string]string{}
		for _, v := range in.Items {
			p, e := s.planOne(ctx, tx, v, false, reserved)
			if e != nil {
				if x, ok := e.(problem); ok {
					p.Missing = []string{x.msg}
				} else if e == pgx.ErrNoRows {
					p.Missing = []string{missing.msg}
				} else {
					return e
				}
			}
			if prev := seen[v.Digest]; prev != "" && p.Existing == "" {
				p.Conflict = "same"
				p.Path = "本批次"
				p.ExistingName = prev
			}
			if len(p.Missing) == 0 {
				seen[v.Digest] = p.Next
			}
			out = append(out, p)
		}
		return nil
	})
	if e != nil {
		return e
	}
	return ok(w, M{"items": out})
}
