package folio

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
)

// An absent key inherits. An explicit false, empty string or [] replaces its
// parent value. The wire representation is shared with upload planning.
type rulePatch map[string]json.RawMessage
type uploadRules struct {
	Source        string   `json:"source"`
	Template      string   `json:"template"`
	Status        string   `json:"status"`
	Tags          []string `json:"tags"`
	Suggest       []string `json:"suggest"`
	Groups        []string `json:"groups"`
	RequireTitle  bool     `json:"requireTitle"`
	RequireTags   bool     `json:"requireTags"`
	RequireSource bool     `json:"requireSource"`
}
type ruleInfo struct {
	Local         rulePatch         `json:"local"`
	Effective     uploadRules       `json:"effective"`
	Parent        uploadRules       `json:"parent"`
	Origins       map[string]string `json:"origins"`
	ParentOrigins map[string]string `json:"parentOrigins"`
	Version       string            `json:"version"`
	Affected      int               `json:"affected"`
}

func defaultRules() uploadRules {
	return uploadRules{Template: "内容描述_序号", Status: "none", Tags: []string{}, Suggest: []string{}, Groups: []string{}}
}
func uniqueIDs(ids []string, maxCount int) bool {
	if len(ids) > maxCount {
		return false
	}
	seen := map[string]bool{}
	for _, id := range ids {
		if len(id) != 32 || seen[id] {
			return false
		}
		seen[id] = true
	}
	return true
}
func mergeRules(info *ruleInfo, patch rulePatch, id string) error {
	if v, exists := patch["inherit"]; exists {
		var inherit bool
		if json.Unmarshal(v, &inherit) != nil || string(v) == "null" {
			return bad("无效的继承设置")
		}
		if !inherit {
			info.Effective = defaultRules()
			info.Origins = map[string]string{}
		}
	}
	next := rulePatch{}
	for key, raw := range patch {
		if key == "inherit" {
			continue
		}
		if string(raw) == "null" || !slices.Contains([]string{"source", "template", "tags", "suggest", "status", "requireTitle", "requireTags", "requireSource", "groups"}, key) {
			return bad("无效的规则字段")
		}
		next[key] = raw
		info.Origins[key] = id
	}
	data, e := json.Marshal(next)
	if e != nil {
		return e
	}
	// Decode into a fresh copy so the prior level remains available for resets.
	v := info.Effective
	v.Tags = slices.Clone(v.Tags)
	v.Suggest = slices.Clone(v.Suggest)
	v.Groups = slices.Clone(v.Groups)
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if dec.Decode(&v) != nil || len(v.Source) > 300 || !slices.Contains([]string{"none", "candidate"}, v.Status) ||
		!slices.Contains([]string{"内容描述_序号", "内容描述", "保留原名", "序号_内容描述"}, v.Template) ||
		!uniqueIDs(v.Tags, 64) || !uniqueIDs(v.Suggest, 64) || !uniqueIDs(v.Groups, 32) {
		return bad("请检查标签、命名模板和初始状态")
	}
	info.Effective = v
	return nil
}

type ancestor struct {
	ID       string
	Revision int64
	Rules    rulePatch
}

func resolveRules(ctx context.Context, db queryer, folder string) (ruleInfo, error) {
	info := ruleInfo{Local: rulePatch{}, Effective: defaultRules(), Parent: defaultRules(), Origins: map[string]string{}, ParentOrigins: map[string]string{}}
	var versions strings.Builder
	if folder != "" {
		rows, e := db.Query(ctx, `with recursive paths as (
   select id,parent_id,rules,revision,0 depth from folio_folders where id=$1 and trashed_at is null
   union all select f.id,f.parent_id,f.rules,f.revision,p.depth+1 from folio_folders f join paths p on f.id=p.parent_id where f.trashed_at is null
  ) select id,revision,rules from paths order by depth desc`, folder)
		if e != nil {
			return info, e
		}
		path, e := pgx.CollectRows(rows, pgx.RowToStructByPos[ancestor])
		if e != nil {
			return info, e
		}
		if len(path) == 0 {
			return info, missing
		}
		for _, node := range path {
			fmt.Fprintf(&versions, "%s:%d/", node.ID, node.Revision)
			if node.ID == folder {
				info.Parent = info.Effective
				info.Local = node.Rules
				for k, v := range info.Origins {
					info.ParentOrigins[k] = v
				}
			}
			if e = mergeRules(&info, node.Rules, node.ID); e != nil {
				return info, e
			}
		}
	}
	info.Version = sum(versions.String())
	return info, nil
}
func validateTerms(ctx context.Context, tx pgx.Tx, ids, groups []string) error {
	var valid bool
	e := tx.QueryRow(ctx, `select
 not exists(select 1 from unnest($1::text[]) k where not exists(select from folio_tags where id=k))
 and not exists(select 1 from unnest($2::text[]) k where not exists(select from folio_tag_groups where id=k))`, ids, groups).Scan(&valid)
	if e != nil {
		return e
	}
	if !valid {
		return problem{409, "标签或分组已失效，请重新选择"}
	}
	return nil
}
func (s *Server) rules(w http.ResponseWriter, r *http.Request, u user) error {
	ctx, id := r.Context(), param(r, "id")
	if r.Method == "PUT" {
		var in struct {
			Version string
			Local   rulePatch
		}
		if e := read(r, &in); e != nil {
			return e
		}
		if in.Local == nil {
			return bad("缺少规则")
		}
		e := txDo(ctx, s.DB, func(tx pgx.Tx) error {
			info, e := resolveRules(ctx, tx, id)
			if e != nil {
				return e
			}
			if in.Version != info.Version {
				return stale
			}
			info.Effective = info.Parent
			if e = mergeRules(&info, in.Local, id); e != nil {
				return e
			}
			v := info.Effective
			if e = validateTerms(ctx, tx, append(slices.Clone(v.Tags), v.Suggest...), v.Groups); e != nil {
				return e
			}
			var name string
			if e = tx.QueryRow(ctx, "update folio_folders set rules=$2 where id=$1 returning name", id, in.Local).Scan(&name); e != nil {
				return e
			}
			return audit(ctx, tx, u.ID, "rules", id, name, "上传规则")
		})
		if e != nil {
			return e
		}
	}
	info, e := resolveRules(ctx, s.DB, id)
	if e != nil {
		return e
	}
	e = s.DB.QueryRow(ctx, `with recursive affected(id) as (select $1::text union select f.id from folio_folders f join affected a on f.parent_id=a.id where f.trashed_at is null and coalesce(f.rules->>'inherit','true')<>'false') select count(*) from affected`, id).Scan(&info.Affected)
	if e != nil {
		return e
	}
	return ok(w, info)
}

func (s *Server) group(w http.ResponseWriter, r *http.Request, u user) error {
	ctx, id := r.Context(), param(r, "id")
	var in struct {
		Name     string
		Position int32
		Revision int64
	}
	if e := read(r, &in); e != nil {
		return e
	}
	if r.Method != "DELETE" && (!validName(in.Name) || len([]rune(in.Name)) > 32) {
		return bad("请检查分组名称")
	}
	e := txDo(ctx, s.DB, func(tx pgx.Tx) error {
		if r.Method == "POST" {
			id = randomID()
			if _, e := tx.Exec(ctx, "insert into folio_tag_groups(id,name,position) values($1,$2,$3)", id, in.Name, in.Position); e != nil {
				return e
			}
		} else {
			var rev int64
			var name string
			if e := tx.QueryRow(ctx, "select name,revision from folio_tag_groups where id=$1", id).Scan(&name, &rev); e != nil {
				return e
			}
			if in.Revision != rev {
				return stale
			}
			if r.Method == "DELETE" {
				if e := unusedTerm(ctx, tx, id); e != nil {
					return e
				}
				in.Name = name
				if _, e := tx.Exec(ctx, "delete from folio_tag_groups where id=$1", id); e != nil {
					return e
				}
			} else if _, e := tx.Exec(ctx, "update folio_tag_groups set name=$2,position=$3 where id=$1", id, in.Name, in.Position); e != nil {
				return e
			}
		}
		return audit(ctx, tx, u.ID, "group", id, in.Name, r.Method)
	})
	if e != nil {
		return e
	}
	return ok(w, M{"id": id})
}
func unusedTerm(ctx context.Context, tx pgx.Tx, id string) error {
	var inUse bool
	if e := tx.QueryRow(ctx, `select exists(select from folio_folders where (rules->'tags') ? $1 or (rules->'suggest') ? $1 or (rules->'groups') ? $1)`, id).Scan(&inUse); e != nil {
		return e
	}
	if inUse {
		return problem{409, "仍有目录规则引用此项，请先调整规则"}
	}
	return nil
}

func (s *Server) groupTags(w http.ResponseWriter, r *http.Request, u user) error {
	var in struct {
		Group     string
		IDs       []string
		Revisions map[string]int64
	}
	if e := read(r, &in); e != nil {
		return e
	}
	if len(in.IDs) == 0 || !uniqueIDs(in.IDs, 300) {
		return bad("一次可维护 1 到 300 个标签")
	}
	ctx := r.Context()
	e := txDo(ctx, s.DB, func(tx pgx.Tx) error {
		if in.Group != "" {
			if e := validateTerms(ctx, tx, nil, []string{in.Group}); e != nil {
				return e
			}
		}
		var last int64
		if e := tx.QueryRow(ctx, "select coalesce(max(position),0) from folio_tags where coalesce(group_id,'')=$1", in.Group).Scan(&last); e != nil {
			return e
		}
		if last+int64(len(in.IDs)) > 2147483647 {
			return bad("请先调整分组内的排序值")
		}
		for i, id := range in.IDs {
			var name string
			e := tx.QueryRow(ctx, "update folio_tags set group_id=nullif($1,''),position=$2 where id=$3 and revision=$4 returning name", in.Group, last+int64(i)+1, id, in.Revisions[id]).Scan(&name)
			if e == pgx.ErrNoRows {
				return stale
			}
			if e != nil {
				return e
			}
			if e = audit(ctx, tx, u.ID, "tag", id, name, "调整分组和排序"); e != nil {
				return e
			}
		}
		return nil
	})
	if e != nil {
		return e
	}
	return ok(w, nil)
}
