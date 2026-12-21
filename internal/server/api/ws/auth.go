package ws

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/coder/websocket"
	"github.com/go-chi/chi/v5"

	"github.com/zareix/dockstack/internal/auth"
	dockerapi "github.com/zareix/dockstack/internal/docker"
	"github.com/zareix/dockstack/internal/server/api/web"
)

type Deps struct {
	Store  *auth.Store
	Docker *dockerapi.Client
	Stacks *dockerapi.Stacks
}

func Mount(router chi.Router, d *Deps) {
	router.HandleFunc("/api/ws/exec", d.handleWSAuth(true, d.handleExecWS))
	router.HandleFunc("/api/ws/logs", d.handleWSAuth(false, d.handleLogsWS))
}

func (d *Deps) handleWSAuth(adminOnly bool, inner http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var user *auth.User
		var sess *auth.Session
		if cookie, err := r.Cookie(auth.CookieName); err == nil {
			if s, u, err := d.Store.SessionUserFromCookie(r.Context(), cookie.Value); err == nil {
				user, sess = u, s
			}
		}
		if user == nil {
			if token := r.URL.Query().Get("token"); token != "" {
				if key, err := d.Store.VerifyKey(r.Context(), token); err == nil {
					if u, err := d.Store.GetUserByID(r.Context(), key.UserID); err == nil && !u.Disabled {
						user = u
					}
				}
			}
		}
		if user == nil {
			web.WriteError(w, http.StatusUnauthorized, "Unauthorized")
			return
		}
		if adminOnly && !user.IsAdmin() {
			_ = d.Store.RecordAudit(r.Context(), auth.AuditEntry{
				UserID:    user.ID,
				UserName:  user.Name,
				UserEmail: user.Email,
				Action:    "access.denied",
				Target:    "WS " + r.URL.Path,
				Result:    "failure",
				Detail:    "admin role required",
			})
			web.WriteError(w, http.StatusForbidden, "Forbidden")
			return
		}
		ctx := web.WithUser(r.Context(), user, sess)
		inner(w, r.WithContext(ctx))
	}
}

func acceptWS(w http.ResponseWriter, r *http.Request) (*websocket.Conn, error) {
	return websocket.Accept(w, r, &websocket.AcceptOptions{
		OriginPatterns: []string{"*"},
	})
}

func sendWSJSON(conn *websocket.Conn, v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return conn.Write(context.Background(), websocket.MessageText, data)
}
