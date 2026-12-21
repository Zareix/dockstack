package auth

import (
	"context"
	"time"
	"uuid"

	"github.com/zareix/dockstack/internal/db/store"
)

type AuditEntry struct {
	ID        string
	UserID    string
	UserName  string
	UserEmail string
	Action    string
	Target    string
	Result    string
	Detail    string
	CreatedAt int64
}

func (s *Store) RecordAudit(ctx context.Context, entry AuditEntry) error {
	if entry.ID == "" {
		entry.ID = uuid.New().String()
	}
	if entry.CreatedAt == 0 {
		entry.CreatedAt = time.Now().UnixMilli()
	}
	return s.q.InsertAuditLog(ctx, store.InsertAuditLogParams{
		ID:        entry.ID,
		UserID:    entry.UserID,
		UserName:  entry.UserName,
		UserEmail: entry.UserEmail,
		Action:    entry.Action,
		Target:    entry.Target,
		Result:    entry.Result,
		Detail:    entry.Detail,
		CreatedAt: entry.CreatedAt,
	})
}

func (s *Store) ListAudit(ctx context.Context, limit int) ([]AuditEntry, error) {
	rows, err := s.q.ListAuditLog(ctx, int64(limit))
	if err != nil {
		return nil, err
	}
	entries := make([]AuditEntry, 0, len(rows))
	for _, r := range rows {
		entries = append(entries, AuditEntry{
			ID:        r.ID,
			UserID:    r.UserID,
			UserName:  r.UserName,
			UserEmail: r.UserEmail,
			Action:    r.Action,
			Target:    r.Target,
			Result:    r.Result,
			Detail:    r.Detail,
			CreatedAt: r.CreatedAt,
		})
	}
	return entries, nil
}
