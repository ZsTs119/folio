-- Destructive. For disposable upgrade rehearsals only. Roll back shared application code separately.
DO $$ BEGIN
 IF current_schema() NOT IN ('folio_dev','folio_ci') OR current_schema() IS NULL THEN RAISE EXCEPTION 'Requires isolated Folio schema'; END IF;
END $$;
DROP TABLE folio_collection_items, folio_collection_members, folio_collections;
DROP TRIGGER folio_asset_revision ON folio_assets;
DROP TRIGGER folio_folder_revision ON folio_folders;
DROP TRIGGER folio_tag_revision ON folio_tags;
DROP INDEX folio_upload_item;
ALTER TABLE folio_uploads DROP COLUMN item_key, DROP COLUMN plan;
DROP INDEX folio_active_folder;
ALTER TABLE folio_assets DROP COLUMN title, DROP COLUMN original_name, DROP COLUMN code, DROP COLUMN source,
 DROP COLUMN purpose, DROP COLUMN sound, DROP COLUMN limits, DROP COLUMN clips, DROP COLUMN revision;
DROP SEQUENCE folio_asset_number;
ALTER TABLE folio_tags DROP COLUMN group_id, DROP COLUMN position, DROP COLUMN revision;
DROP TABLE folio_tag_groups;
DROP INDEX folio_folder_parent;
ALTER TABLE folio_folders DROP COLUMN description, DROP COLUMN cover_id, DROP COLUMN inbox, DROP COLUMN rules, DROP COLUMN revision;
DROP FUNCTION folio_next_revision();
