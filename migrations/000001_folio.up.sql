DO $$ BEGIN
 IF current_schema() NOT IN ('folio_test','folio_dev','folio_prod','folio_ci','folio_selfhost') OR current_schema() IS NULL THEN RAISE EXCEPTION 'Missing Folio schema'; END IF;
END $$;

CREATE TABLE folio_users (
 id text PRIMARY KEY, account text NOT NULL UNIQUE, name text NOT NULL,
 password_hash text NOT NULL, role text NOT NULL DEFAULT 'member' CHECK (role IN ('member','admin')),
 disabled boolean NOT NULL DEFAULT false, must_change boolean NOT NULL DEFAULT true,
 color smallint NOT NULL DEFAULT 0 CHECK(color BETWEEN 0 AND 5), avatar text NOT NULL DEFAULT '',
 preferences jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE folio_sessions (
 token_hash text PRIMARY KEY, user_id text NOT NULL REFERENCES folio_users(id) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX folio_sessions_user ON folio_sessions(user_id);
CREATE TABLE folio_folders (
 id text PRIMARY KEY, parent_id text REFERENCES folio_folders(id) ON DELETE SET NULL,
 name text NOT NULL, owner_id text NOT NULL REFERENCES folio_users(id), created_at timestamptz NOT NULL DEFAULT now(),
 trashed_at timestamptz, trash_group text, deleted_by text REFERENCES folio_users(id), original_path text NOT NULL DEFAULT '',
 CHECK (parent_id <> id)
);
CREATE UNIQUE INDEX folio_folder_name ON folio_folders(COALESCE(parent_id,''),lower(name)) WHERE trashed_at IS NULL;
CREATE TABLE folio_tags (
 id text PRIMARY KEY, name text NOT NULL, color text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX folio_tag_name ON folio_tags(lower(name));
CREATE TABLE folio_blobs (
 digest text PRIMARY KEY CHECK (digest ~ '^[0-9a-f]{64}$'),
 object_key text NOT NULL UNIQUE, bytes bigint NOT NULL CHECK(bytes>0),
 mime text NOT NULL, kind text NOT NULL, state text NOT NULL DEFAULT 'queued',
 width int NOT NULL DEFAULT 0, height int NOT NULL DEFAULT 0, duration_ms bigint NOT NULL DEFAULT 0,
 details jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
-- Retain the moderation decision even after the last file is purged.
CREATE TABLE folio_restrictions (
 digest text PRIMARY KEY, reason text NOT NULL, user_id text NOT NULL REFERENCES folio_users(id),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE folio_assets (
 id text PRIMARY KEY, folder_id text REFERENCES folio_folders(id) ON DELETE SET NULL,
 name text NOT NULL, digest text NOT NULL REFERENCES folio_blobs(digest),
 owner_id text NOT NULL REFERENCES folio_users(id), note text NOT NULL DEFAULT '',
 status text NOT NULL DEFAULT 'none' CHECK (status IN ('none','candidate','approved','retired')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 trashed_at timestamptz, trash_group text, deleted_by text REFERENCES folio_users(id), original_path text NOT NULL DEFAULT ''
);
CREATE INDEX folio_assets_time ON folio_assets(created_at DESC,id);
CREATE INDEX folio_assets_digest ON folio_assets(digest);
CREATE INDEX folio_assets_trash ON folio_assets(trash_group) WHERE trashed_at IS NOT NULL;
CREATE UNIQUE INDEX folio_asset_name ON folio_assets(COALESCE(folder_id,''),lower(name)) WHERE trashed_at IS NULL;
CREATE TABLE folio_asset_variants (
 digest text NOT NULL REFERENCES folio_blobs(digest) ON DELETE CASCADE,
 variant text NOT NULL, object_key text NOT NULL UNIQUE, mime text NOT NULL, bytes bigint NOT NULL, PRIMARY KEY (digest,variant)
);
CREATE TABLE folio_asset_tags (
 asset_id text REFERENCES folio_assets(id) ON DELETE CASCADE, tag_id text REFERENCES folio_tags(id) ON DELETE CASCADE,
 PRIMARY KEY (asset_id,tag_id)
);
CREATE INDEX folio_tag_asset ON folio_asset_tags(tag_id,asset_id);
CREATE TABLE folio_favorites (
 user_id text REFERENCES folio_users(id), asset_id text REFERENCES folio_assets(id) ON DELETE CASCADE, PRIMARY KEY(user_id,asset_id)
);
CREATE TABLE folio_uploads (
 id text PRIMARY KEY, user_id text NOT NULL REFERENCES folio_users(id), name text NOT NULL, folder_id text NOT NULL,
 bytes bigint NOT NULL CHECK(bytes>0), digest text NOT NULL, object_key text NOT NULL UNIQUE,
 multipart_id text NOT NULL DEFAULT '', part_size int NOT NULL, mode text NOT NULL,
 state text NOT NULL DEFAULT 'open', asset_id text, created_at timestamptz NOT NULL DEFAULT now(), touched_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX folio_upload_user ON folio_uploads(user_id,digest,state);
CREATE TABLE folio_jobs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, kind text NOT NULL, target text NOT NULL,
 attempts integer NOT NULL DEFAULT 0, run_at timestamptz NOT NULL DEFAULT now(), UNIQUE(kind,target)
);
CREATE TABLE folio_activity_logs (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id text NOT NULL REFERENCES folio_users(id),
 action text NOT NULL, object_id text NOT NULL, name text NOT NULL, detail text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX folio_logs_time ON folio_activity_logs(created_at DESC);
