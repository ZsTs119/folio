-- Only the isolated Folio database may be reset. No automatic downgrade on rollback.
DO $$ BEGIN IF current_schema() NOT IN ('folio_dev','folio_ci') THEN RAISE EXCEPTION 'Downgrade only in disposable schema'; END IF; END $$;
DROP TABLE folio_activity_logs,folio_jobs,folio_uploads,folio_favorites,folio_asset_tags,folio_asset_variants,folio_assets,folio_restrictions,folio_blobs,folio_tags,folio_folders,folio_sessions,folio_users;
