package folio

import (
	"github.com/ZsTs119/patchx-note-matter/migrations"
	"github.com/jackc/pgx/v5"
	"testing"
)

// Exercise the deployed V1.0 column layout without copying any team data.
// The rollback transaction and optional down rehearsal only touch this
// test's individually-created, loopback-only database.
func TestLibraryIntegrationUpgrade(t *testing.T) {
	c := isolatedConfig(t)
	ctx := t.Context()
	cfg, e := poolConfig(c)
	if e != nil {
		t.Fatal(e)
	}
	conn, e := pgx.ConnectConfig(ctx, cfg.ConnConfig)
	if e != nil {
		t.Fatal(e)
	}
	defer conn.Close(ctx)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, e := conn.Exec(ctx, sql, args...); e != nil {
			t.Fatal(e)
		}
	}
	sql := func(file string) string {
		b, e := migrations.Files.ReadFile(file)
		if e != nil {
			t.Fatal(e)
		}
		return string(b)
	}
	exec("create schema folio_ci")
	exec(sql("000001_folio.up.sql"))
	exec("create table folio_schema_migrations(version bigint primary key,dirty boolean not null);insert into folio_schema_migrations values(1,false)")
	owner := randomID()
	folder := randomID()
	old, newer, trash := randomID(), randomID(), randomID()
	digest := sum("old")
	tag := randomID()
	exec("insert into folio_users(id,account,name,password_hash,role,must_change) values($1,'fixture','旧样本',$2,'admin',false)", owner, randomID())
	exec("insert into folio_users(id,account,name,password_hash,disabled) values($1,'disabled','停用样本',$2,true)", randomID(), randomID())
	exec("insert into folio_folders(id,owner_id,name) values($1,$2,'旧目录')", folder, owner)
	exec("insert into folio_folders(id,owner_id,name,parent_id) values($1,$2,'下级',$3)", randomID(), owner, folder)
	exec("insert into folio_tags(id,name,color) values($1,'标签','#ffffff')", tag)
	exec("insert into folio_blobs(digest,object_key,bytes,mime,kind) values($1,'synthetic',3,'text/plain','text')", digest)
	exec("insert into folio_restrictions(digest,reason,user_id) values($1,'限制样本',$2)", digest, owner)
	exec(`insert into folio_assets(id,folder_id,name,digest,owner_id,note,status)
 values($1,$2,'HYB-0123.txt',$3,$4,E'  原文\n第二行  ','approved'),($5,null,'同摘要.txt',$3,$4,'','candidate'),($6,$2,'回收样本.txt',$3,$4,'','none')`, old, folder, digest, owner, newer, trash)
	exec("update folio_assets set trashed_at=now(),trash_group=id,deleted_by=$2 where id=$1", trash, owner)
	exec("insert into folio_asset_tags values($1,$2)", old, tag)
	exec("insert into folio_favorites values($1,$2)", owner, old)
	exec("insert into folio_asset_variants values($1,'thumb','synthetic-thumb','image/jpeg',1)", digest)
	exec("insert into folio_uploads(id,user_id,name,folder_id,bytes,digest,object_key,part_size,mode) values($1,$2,'进行中.txt',$3,3,$4,'old-upload',1024,'')", randomID(), owner, folder, sum("new"))
	// Hash every existing record with a stable projection. Keep values out of logs.
	const snapshot = `select md5(string_agg(data,'|' order by data)) from (
 select jsonb_build_array('user',id,account,role,disabled,must_change,preferences,password_hash)::text data from folio_users
 union all select jsonb_build_array('folder',id,name,parent_id,owner_id,trashed_at)::text from folio_folders
 union all select jsonb_build_array('asset',id,folder_id,name,digest,owner_id,note,status,created_at,updated_at,trashed_at,trash_group)::text from folio_assets
 union all select jsonb_build_array('tag',id,name,color)::text from folio_tags
 union all select jsonb_build_array('upload',id,user_id,name,folder_id,bytes,digest,object_key,part_size,mode,state,touched_at)::text from folio_uploads
 union all select row_to_json(t)::text from folio_asset_tags t
 union all select row_to_json(t)::text from folio_restrictions t
 union all select row_to_json(t)::text from folio_blobs t
 union all select row_to_json(t)::text from folio_asset_variants t
 union all select row_to_json(t)::text from folio_favorites t
 ) legacy`
	fingerprint := func() string {
		var value string
		if e := conn.QueryRow(ctx, snapshot).Scan(&value); e != nil {
			t.Fatal(e)
		}
		return value
	}
	before := fingerprint()
	if db, e := Database(ctx, c); e == nil {
		db.Close()
		t.Fatal("started before migration")
	}
	// Rehearse an interrupted upgrade at the DDL boundary, before the migration
	// runner is invoked. PostgreSQL must roll back all of the statements.
	tx, e := conn.Begin(ctx)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = tx.Exec(ctx, sql("000002_workspace.up.sql")); e != nil {
		t.Fatal(e)
	}
	if _, e = tx.Exec(ctx, "select 1/0"); e == nil {
		t.Fatal("expected failure")
	}
	if e = tx.Rollback(ctx); e != nil {
		t.Fatal(e)
	}
	if fingerprint() != before {
		t.Fatal("failed upgrade changed old records")
	}
	for i := 0; i < 2; i++ {
		if e = Migrate(c); e != nil {
			t.Fatal(e)
		}
		if fingerprint() != before {
			t.Fatal("upgrade changed old records")
		}
	}
	var version int
	if e = conn.QueryRow(ctx, "select version from folio_schema_migrations where not dirty").Scan(&version); e != nil || version != 2 {
		t.Fatal("version", e)
	}
	db, e := Database(ctx, c)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	s, e := New(c, db)
	if e != nil {
		t.Fatal(e)
	}
	record, e := s.Q.AssetObject(ctx, old)
	if e != nil || !record.Blocked || record.Bytes != 3 || record.Digest != digest {
		t.Fatal("restriction lost")
	}
	// The old INSERT and UPDATE forms still work on the upgraded schema.
	tx, e = conn.Begin(ctx)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = tx.Exec(ctx, `insert into folio_assets(id,folder_id,name,digest,owner_id) values($1,$2,'旧客户端.txt',$3,$4)`, randomID(), folder, digest, owner); e != nil {
		t.Fatal(e)
	}
	if _, e = tx.Exec(ctx, "update folio_assets set note=$1,updated_at=now() where id=$2", "sample", old); e != nil {
		t.Fatal(e)
	}
	if e = tx.Rollback(ctx); e != nil {
		t.Fatal(e)
	}
	exec("update folio_schema_migrations set dirty=true")
	if dirty, e := Database(ctx, c); e == nil {
		dirty.Close()
		t.Fatal("dirty database accepted")
	}
	exec("update folio_schema_migrations set dirty=false")
	// No data created using the new schema is present in this rehearsal.
	exec(sql("000002_workspace.down.sql"))
	exec("update folio_schema_migrations set version=1")
	if fingerprint() != before {
		t.Fatal("isolated down rehearsal changed legacy data")
	}
	if e = Migrate(c); e != nil || fingerprint() != before {
		t.Fatal("could not roll forward", e)
	}
}
