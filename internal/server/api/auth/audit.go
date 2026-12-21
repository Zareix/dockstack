package auth

import (
	"context"
	"log/slog"

	"github.com/danielgtaylor/huma/v2"

	coreauth "github.com/zareix/dockstack/internal/auth"
	"github.com/zareix/dockstack/internal/server/api/web"
)

func (d *Deps) RecordAudit(ctx context.Context, actor *coreauth.User, action, target, result, detail string) {
	if d.Store == nil {
		return
	}
	if actor == nil {
		actor = web.UserFrom(ctx)
	}
	entry := coreauth.AuditEntry{
		Action: action,
		Target: target,
		Result: result,
		Detail: detail,
	}
	if actor != nil {
		entry.UserID = actor.ID
		entry.UserName = actor.Name
		entry.UserEmail = actor.Email
	}
	if err := d.Store.RecordAudit(ctx, entry); err != nil {
		slog.Error("failed to record audit entry", "action", action, "error", err)
	}
}

func (d *Deps) Audit(ctx context.Context, action, target string, err error) {
	result := "success"
	detail := ""
	if err != nil {
		result = "failure"
		detail = err.Error()
	}
	d.RecordAudit(ctx, nil, action, target, result, detail)
}

type auditEntryResponse struct {
	ID        string `json:"id"`
	UserID    string `json:"userId"`
	UserName  string `json:"userName"`
	UserEmail string `json:"userEmail"`
	Action    string `json:"action"`
	Target    string `json:"target"`
	Result    string `json:"result"`
	Detail    string `json:"detail"`
	CreatedAt int64  `json:"createdAt"`
}

type auditListInput struct {
	Limit int `query:"limit" default:"100"`
}

func (d *Deps) handleListAudit(ctx context.Context, in *auditListInput) (*web.ListOutput[auditEntryResponse], error) {
	limit := in.Limit
	if limit <= 0 {
		limit = 100
	}
	if limit > 500 {
		limit = 500
	}
	entries, err := d.Store.ListAudit(ctx, limit)
	if err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		return nil, huma.Error500InternalServerError("failed to list audit log")
	}
	out := make([]auditEntryResponse, 0, len(entries))
	for _, e := range entries {
		out = append(out, auditEntryResponse{
			ID:        e.ID,
			UserID:    e.UserID,
			UserName:  e.UserName,
			UserEmail: e.UserEmail,
			Action:    e.Action,
			Target:    e.Target,
			Result:    e.Result,
			Detail:    e.Detail,
			CreatedAt: e.CreatedAt,
		})
	}
	return &web.ListOutput[auditEntryResponse]{Body: out}, nil
}

func (d *Deps) registerAudit(api huma.API) {
	huma.Get(api, "/api/audit-log", d.handleListAudit, d.AdminMW)
}
