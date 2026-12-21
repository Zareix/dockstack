-- name: InsertAuditLog :exec
INSERT INTO audit_log (id, user_id, user_name, user_email, action, target, result, detail, created_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: ListAuditLog :many
SELECT * FROM audit_log ORDER BY created_at DESC, id DESC LIMIT ?;
