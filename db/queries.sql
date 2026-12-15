-- name: AccountByName :one
SELECT id, password_hash, disabled FROM folio_users WHERE account=lower($1);

-- name: Session :one
SELECT u.id,u.account,u.name,u.role,u.must_change,u.color,u.avatar,u.preferences
FROM folio_sessions s JOIN folio_users u ON s.user_id=u.id
WHERE s.token_hash=$1 AND NOT u.disabled AND s.expires_at>now();

-- name: RemoveSession :exec
DELETE FROM folio_sessions WHERE token_hash=$1;

-- name: AssetObject :one
SELECT a.id,a.name,b.digest,b.object_key,b.bytes,b.mime,b.kind,b.state,
       (r.digest IS NOT NULL)::boolean as blocked,
       (a.trashed_at IS NOT NULL)::boolean AS deleted
FROM folio_assets a JOIN folio_blobs b ON b.digest=a.digest
LEFT JOIN folio_restrictions r ON r.digest=a.digest WHERE a.id=$1;

-- name: Variant :one
SELECT object_key,mime,bytes FROM folio_asset_variants WHERE digest=$1 AND variant=$2;

-- name: ListTags :many
SELECT id,name,color,coalesce(group_id,'')::text AS "group",position,revision
FROM folio_tags ORDER BY position,created_at,id;

-- name: ClaimJob :one
UPDATE folio_jobs SET run_at=now()+interval '45 minutes', attempts=attempts+1
WHERE id=(SELECT j.id FROM folio_jobs j WHERE j.run_at<=now() ORDER BY j.run_at,j.id LIMIT 1 FOR UPDATE SKIP LOCKED)
RETURNING id,kind,target,attempts;

-- name: Audit :exec
INSERT INTO folio_activity_logs(user_id,action,object_id,name,detail) VALUES($1,$2,$3,$4,$5);
