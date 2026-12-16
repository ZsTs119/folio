DO $$ BEGIN
 IF current_schema() NOT IN ('folio_test','folio_dev','folio_prod','folio_ci','folio_selfhost') OR current_schema() IS NULL THEN RAISE EXCEPTION 'Missing Folio schema'; END IF;
END $$;

ALTER TABLE folio_folders
 ADD COLUMN description text NOT NULL DEFAULT '',
 ADD COLUMN cover_id text REFERENCES folio_assets(id) ON DELETE SET NULL,
 ADD COLUMN inbox boolean,
 ADD COLUMN rules jsonb NOT NULL DEFAULT '{}',
 ADD COLUMN revision bigint NOT NULL DEFAULT 1;
CREATE INDEX folio_folder_parent ON folio_folders(parent_id) WHERE trashed_at IS NULL;

CREATE TABLE folio_tag_groups (
 id text PRIMARY KEY, name text NOT NULL, position integer NOT NULL DEFAULT 0,
 revision bigint NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX folio_tag_group_name ON folio_tag_groups(lower(name));
ALTER TABLE folio_tags
 ADD COLUMN group_id text REFERENCES folio_tag_groups(id) ON DELETE SET NULL,
 ADD COLUMN position integer NOT NULL DEFAULT 0,
 ADD COLUMN revision bigint NOT NULL DEFAULT 1;

CREATE SEQUENCE folio_asset_number;
ALTER TABLE folio_assets
 ADD COLUMN title text NOT NULL DEFAULT '',
 ADD COLUMN original_name text NOT NULL DEFAULT '',
 ADD COLUMN code text NOT NULL DEFAULT '',
 ADD COLUMN source text NOT NULL DEFAULT '',
 ADD COLUMN purpose text NOT NULL DEFAULT '',
 ADD COLUMN sound text NOT NULL DEFAULT '',
 ADD COLUMN limits text NOT NULL DEFAULT '',
 ADD COLUMN clips jsonb NOT NULL DEFAULT '[]',
 ADD COLUMN revision bigint NOT NULL DEFAULT 1;
CREATE INDEX folio_active_folder ON folio_assets(folder_id,created_at,id) WHERE trashed_at IS NULL;
ALTER TABLE folio_uploads
 ADD COLUMN item_key text NOT NULL DEFAULT '',
 ADD COLUMN plan jsonb NOT NULL DEFAULT '{}';
CREATE UNIQUE INDEX folio_upload_item ON folio_uploads(user_id,item_key) WHERE item_key<>'';

CREATE TABLE folio_collections (
 id text PRIMARY KEY, owner_id text NOT NULL REFERENCES folio_users(id),
 name text NOT NULL, description text NOT NULL DEFAULT '',
 team boolean NOT NULL DEFAULT false, editable boolean NOT NULL DEFAULT false,
 cover_id text REFERENCES folio_assets(id) ON DELETE SET NULL,
 revision bigint NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(team OR NOT editable)
);
CREATE TABLE folio_collection_members (
 collection_id text NOT NULL REFERENCES folio_collections(id) ON DELETE CASCADE,
 user_id text NOT NULL REFERENCES folio_users(id) ON DELETE CASCADE,
 PRIMARY KEY(collection_id,user_id)
);
CREATE TABLE folio_collection_items (
 collection_id text NOT NULL REFERENCES folio_collections(id) ON DELETE CASCADE,
 asset_id text NOT NULL REFERENCES folio_assets(id) ON DELETE CASCADE,
 position bigint NOT NULL,
 PRIMARY KEY(collection_id,asset_id)
);
CREATE INDEX folio_collection_order ON folio_collection_items(collection_id,position,asset_id);
CREATE INDEX folio_collection_asset ON folio_collection_items(asset_id);

-- Also detect changes from older application builds during a rolling upgrade.
CREATE FUNCTION folio_next_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.revision := OLD.revision + 1;
 RETURN NEW;
END $$;
CREATE TRIGGER folio_asset_revision BEFORE UPDATE ON folio_assets FOR EACH ROW EXECUTE FUNCTION folio_next_revision();
CREATE TRIGGER folio_folder_revision BEFORE UPDATE ON folio_folders FOR EACH ROW EXECUTE FUNCTION folio_next_revision();
CREATE TRIGGER folio_group_revision BEFORE UPDATE ON folio_tag_groups FOR EACH ROW EXECUTE FUNCTION folio_next_revision();
CREATE TRIGGER folio_tag_revision BEFORE UPDATE ON folio_tags FOR EACH ROW EXECUTE FUNCTION folio_next_revision();
CREATE TRIGGER folio_collection_revision BEFORE UPDATE ON folio_collections FOR EACH ROW EXECUTE FUNCTION folio_next_revision();
