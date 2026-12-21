package auth

import (
	"database/sql"

	"context"
	"errors"

	"github.com/danielgtaylor/huma/v2"

	"log/slog"
	"net"
	"net/http"
	"regexp"
	"strings"
	"time"

	coreauth "github.com/zareix/dockstack/internal/auth"
	"github.com/zareix/dockstack/internal/config"
	"github.com/zareix/dockstack/internal/server/api/web"
)

type Deps struct {
	Cfg   *config.Config
	Store *coreauth.Store

	guard  signInGuard
	limits requestGuard
}

type authUserResponse struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Email         string `json:"email"`
	EmailVerified bool   `json:"emailVerified"`
	Username      string `json:"username"`
	Avatar        string `json:"avatar"`
	Role          string `json:"role"`
	CreatedAt     int64  `json:"createdAt"`
}

type authSessionResponse struct {
	ID        string `json:"id"`
	ExpiresAt int64  `json:"expiresAt"`
	UserAgent string `json:"userAgent"`
	IPAddress string `json:"ipAddress"`
	CreatedAt int64  `json:"createdAt"`
	IsCurrent bool   `json:"isCurrent"`
}

func toAuthUser(u *coreauth.User) authUserResponse {
	return authUserResponse{
		ID:            u.ID,
		Name:          u.Name,
		Email:         u.Email,
		EmailVerified: u.EmailVerified,
		Username:      u.Username,
		Avatar:        u.Avatar,
		Role:          u.Role,
		CreatedAt:     u.CreatedAt,
	}
}

func (d *Deps) setCookieString(name, value string, maxAge int) string {
	return (&http.Cookie{
		Name:     name,
		Value:    value,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   d.Store.Secure(),
		MaxAge:   maxAge,
	}).String()
}

func (d *Deps) createSession(ctx context.Context, user *coreauth.User) (string, error) {
	r := web.RequestFrom(ctx)
	if user == nil {
		return "", huma.Error401Unauthorized("Invalid credentials")
	}
	signed, _, err := d.Store.CreateSession(ctx, user.ID, clientIP(r), r.UserAgent())
	if err != nil {
		web.LogError(r, err)
		return "", huma.Error500InternalServerError("failed to create session")
	}
	return d.setCookieString(coreauth.CookieName, signed, int(coreauth.SessionTTL.Seconds())), nil
}

func clientIP(r *http.Request) string {
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		return strings.TrimSpace(strings.Split(xff, ",")[0])
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

type signInRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type userBody struct {
	User authUserResponse `json:"user"`
}

type signInOutput struct {
	Body      userBody
	SetCookie []string `header:"Set-Cookie"`
}

func (d *Deps) handleSignInEmail(ctx context.Context, in *struct{ Body signInRequest }) (*signInOutput, error) {
	return d.signInWithPassword(ctx, in.Body.Email, in.Body.Password, "email and password are required", d.Store.UserByEmail)
}

func (d *Deps) handleSignInUsername(ctx context.Context, in *struct{ Body signInUsernameRequest }) (*signInOutput, error) {
	return d.signInWithPassword(ctx, in.Body.Username, in.Body.Password, "username and password are required", d.Store.UserByUsername)
}

func (d *Deps) signInWithPassword(ctx context.Context, identifier, password, missingMsg string, lookup func(context.Context, string) (*coreauth.User, error)) (*signInOutput, error) {
	if identifier == "" || password == "" {
		return nil, huma.Error400BadRequest(missingMsg)
	}
	ipKey := signInLimitKey("ip", clientIP(web.RequestFrom(ctx)))
	idKey := signInLimitKey("id", identifier)
	if err := d.guard.check(ipKey, idKey); err != nil {
		return nil, err
	}
	user, err := lookup(ctx, identifier)
	if err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		return nil, huma.Error500InternalServerError("failed to look up user")
	}
	if user == nil {
		coreauth.VerifyDummyPassword(password)
		d.guard.recordFailure(ipKey, idKey)
		d.RecordAudit(ctx, nil, "auth.sign-in", identifier, "failure", "invalid credentials")
		return nil, huma.Error401Unauthorized("Invalid credentials")
	}
	ok, err := d.Store.VerifyPassword(ctx, user.ID, password)
	if err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		return nil, huma.Error500InternalServerError("failed to verify password")
	}
	if !ok {
		d.guard.recordFailure(ipKey, idKey)
		d.RecordAudit(ctx, nil, "auth.sign-in", identifier, "failure", "invalid credentials")
		return nil, huma.Error401Unauthorized("Invalid credentials")
	}
	if user.Disabled {
		d.guard.recordFailure(ipKey, idKey)
		d.RecordAudit(ctx, nil, "auth.sign-in", user.Email, "failure", "account disabled")
		return nil, huma.Error403Forbidden("account is disabled")
	}
	d.guard.clear(ipKey, idKey)
	cookie, err := d.createSession(ctx, user)
	if err != nil {
		return nil, err
	}
	d.RecordAudit(ctx, user, "auth.sign-in", user.Email, "success", "")
	return &signInOutput{Body: userBody{User: toAuthUser(user)}, SetCookie: []string{cookie}}, nil
}

type signInUsernameRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type usernameAvailableRequest struct {
	Username string `json:"username,omitempty"`
}

type usernameAvailableOutput struct {
	Body struct {
		Available bool `json:"available"`
	}
}

func (d *Deps) handleUsernameAvailable(ctx context.Context, in *struct{ Body usernameAvailableRequest }) (*usernameAvailableOutput, error) {
	taken, err := d.Store.UsernameTaken(ctx, in.Body.Username)
	if err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		return nil, huma.Error500InternalServerError("failed to check username")
	}
	out := &usernameAvailableOutput{}
	out.Body.Available = !taken
	return out, nil
}

type signOutOutput struct {
	Body      map[string]bool
	SetCookie []string `header:"Set-Cookie"`
}

func (d *Deps) handleSignOut(ctx context.Context, _ *struct{}) (*signOutOutput, error) {
	r := web.RequestFrom(ctx)
	user := web.UserFrom(ctx)
	if sess := web.SessionFrom(ctx); sess != nil {
		_ = d.Store.RevokeSession(ctx, sess.UserID, sess.ID)
	} else if cookie, err := r.Cookie(coreauth.CookieName); err == nil {
		if token, ok := d.Store.VerifySignature(cookie.Value); ok {
			_ = d.Store.DeleteSessionByToken(ctx, token)
		}
	}
	if user != nil {
		d.RecordAudit(ctx, user, "auth.sign-out", user.Email, "success", "")
	}
	return &signOutOutput{
		Body:      map[string]bool{"success": true},
		SetCookie: []string{d.setCookieString(coreauth.CookieName, "", -1)},
	}, nil
}

type getSessionResponse struct {
	Body struct {
		Session authSessionResponse `json:"session"`
		User    authUserResponse    `json:"user"`
	}
}

func (d *Deps) handleGetSession(ctx context.Context, _ *struct{}) (*getSessionResponse, error) {
	user, sess := sessionAndUserFromContext(ctx)
	if user == nil {
		return nil, huma.Error401Unauthorized("Unauthorized")
	}
	resp := &getSessionResponse{}
	resp.Body.Session = authSessionResponse{
		ID:        sess.ID,
		ExpiresAt: sess.ExpiresAt,
		UserAgent: sess.UserAgent,
		IPAddress: sess.IPAddress,
		CreatedAt: sess.CreatedAt,
		IsCurrent: true,
	}
	resp.Body.User = toAuthUser(user)
	return resp, nil
}

func sessionAndUserFromContext(ctx context.Context) (*coreauth.User, *coreauth.Session) {
	return web.UserFrom(ctx), web.SessionFrom(ctx)
}

func (d *Deps) handleListSessions(ctx context.Context, _ *struct{}) (*web.ListOutput[authSessionResponse], error) {
	user, current := sessionAndUserFromContext(ctx)
	if user == nil {
		return nil, huma.Error401Unauthorized("Unauthorized")
	}
	sessions, err := d.Store.ListSessions(ctx, user.ID)
	if err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		return nil, huma.Error500InternalServerError("failed to list sessions")
	}
	out := make([]authSessionResponse, 0, len(sessions))
	for _, sess := range sessions {
		out = append(out, authSessionResponse{
			ID:        sess.ID,
			ExpiresAt: sess.ExpiresAt,
			UserAgent: sess.UserAgent,
			IPAddress: sess.IPAddress,
			CreatedAt: sess.CreatedAt,
			IsCurrent: current != nil && current.ID == sess.ID,
		})
	}
	return &web.ListOutput[authSessionResponse]{Body: out}, nil
}

type sessionIDInput struct {
	ID string `path:"id"`
}

func (d *Deps) handleRevokeSession(ctx context.Context, in *sessionIDInput) (*web.OKResponse, error) {
	user, _ := sessionAndUserFromContext(ctx)
	if user == nil {
		return nil, huma.Error401Unauthorized("Unauthorized")
	}
	if err := d.Store.RevokeSession(ctx, user.ID, in.ID); err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		d.Audit(ctx, "auth.session.revoke", in.ID, err)
		return nil, huma.Error500InternalServerError("failed to revoke session")
	}
	d.Audit(ctx, "auth.session.revoke", in.ID, nil)
	return web.OK(), nil
}

func (d *Deps) handleRevokeOthers(ctx context.Context, _ *struct{}) (*web.OKResponse, error) {
	user, current := sessionAndUserFromContext(ctx)
	if user == nil || current == nil {
		return nil, huma.Error401Unauthorized("Unauthorized")
	}
	if err := d.Store.RevokeOtherSessions(ctx, user.ID, current.ID); err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		d.Audit(ctx, "auth.sessions.revoke-others", user.Email, err)
		return nil, huma.Error500InternalServerError("failed to revoke sessions")
	}
	d.Audit(ctx, "auth.sessions.revoke-others", user.Email, nil)
	return web.OK(), nil
}

type changePasswordRequest struct {
	CurrentPassword string `json:"currentPassword,omitempty"`
	NewPassword     string `json:"newPassword"`
}

func (d *Deps) handleChangePassword(ctx context.Context, in *struct{ Body changePasswordRequest }) (*web.OKResponse, error) {
	user, _ := sessionAndUserFromContext(ctx)
	if user == nil {
		return nil, huma.Error401Unauthorized("Unauthorized")
	}
	if in.Body.NewPassword == "" {
		return nil, huma.Error400BadRequest("new password is required")
	}
	valid, err := d.Store.VerifyPassword(ctx, user.ID, in.Body.CurrentPassword)
	if err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		return nil, huma.Error500InternalServerError("failed to verify password")
	}
	if !valid {
		err := huma.Error400BadRequest("current password is incorrect")
		d.Audit(ctx, "auth.password.change", user.Email, err)
		return nil, err
	}
	if err := d.Store.SetPassword(ctx, user.ID, in.Body.NewPassword); err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		d.Audit(ctx, "auth.password.change", user.Email, err)
		return nil, huma.Error500InternalServerError("failed to change password")
	}
	d.Audit(ctx, "auth.password.change", user.Email, nil)
	return web.OK(), nil
}

type changeEmailRequest struct {
	Email string `json:"email,omitempty"`
}

func (d *Deps) handleChangeEmail(ctx context.Context, in *struct{ Body changeEmailRequest }) (*web.OKResponse, error) {
	user, _ := sessionAndUserFromContext(ctx)
	if user == nil {
		return nil, huma.Error401Unauthorized("Unauthorized")
	}
	if in.Body.Email == "" || !strings.Contains(in.Body.Email, "@") {
		return nil, huma.Error400BadRequest("invalid email")
	}
	if err := d.Store.ChangeEmail(ctx, user.ID, in.Body.Email); err != nil {
		if isUniqueViolation(err) {
			err := huma.Error409Conflict("email already in use")
			d.Audit(ctx, "auth.email.change", in.Body.Email, err)
			return nil, err
		}
		web.LogError(web.RequestFrom(ctx), err)
		d.Audit(ctx, "auth.email.change", in.Body.Email, err)
		return nil, huma.Error500InternalServerError("failed to change email")
	}
	d.Audit(ctx, "auth.email.change", in.Body.Email, nil)
	return web.OK(), nil
}

type updateUserRequest struct {
	Name     string  `json:"name,omitempty"`
	Avatar   string  `json:"avatar,omitempty"`
	Username *string `json:"username,omitempty"`
}

func (d *Deps) handleUpdateUser(ctx context.Context, in *struct{ Body updateUserRequest }) (*signInOutput, error) {
	user, _ := sessionAndUserFromContext(ctx)
	if user == nil {
		return nil, huma.Error401Unauthorized("Unauthorized")
	}
	if in.Body.Username != nil {
		username := strings.TrimSpace(*in.Body.Username)
		if username == "" {
			in.Body.Username = nil
		} else {
			if len(username) < 3 || len(username) > 32 || !usernameRe.MatchString(username) {
				return nil, huma.Error400BadRequest("username must be 3-32 characters (letters, digits, - and _)")
			}
			taken, err := d.Store.UsernameTaken(ctx, username)
			if err != nil {
				web.LogError(web.RequestFrom(ctx), err)
				return nil, huma.Error500InternalServerError("failed to check username")
			}
			if taken && username != user.Username {
				return nil, huma.Error409Conflict("username already taken")
			}
			in.Body.Username = &username
		}
	}
	if err := d.Store.UpdateUser(ctx, user.ID, in.Body.Name, in.Body.Avatar, in.Body.Username); err != nil {
		if isUniqueViolation(err) {
			err := huma.Error409Conflict("username already taken")
			d.Audit(ctx, "auth.user.update", user.Email, err)
			return nil, err
		}
		web.LogError(web.RequestFrom(ctx), err)
		d.Audit(ctx, "auth.user.update", user.Email, err)
		return nil, huma.Error500InternalServerError("failed to update user")
	}
	updated, err := d.Store.GetUserByID(ctx, user.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to reload user")
	}
	d.Audit(ctx, "auth.user.update", user.Email, nil)
	return &signInOutput{Body: userBody{User: toAuthUser(updated)}}, nil
}

type forgotPasswordRequest struct {
	Email string `json:"email,omitempty"`
}

func (d *Deps) handleForgotPassword(ctx context.Context, in *struct{ Body forgotPasswordRequest }) (*web.OKResponse, error) {
	if err := d.limits.forgotPassword(web.RequestFrom(ctx)); err != nil {
		return nil, err
	}
	user, err := d.Store.UserByEmail(ctx, in.Body.Email)
	if err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		return nil, huma.Error500InternalServerError("failed to look up user")
	}

	if user != nil {
		token, err := coreauth.GenerateResetToken()
		if err != nil {
			web.LogError(web.RequestFrom(ctx), err)
			return nil, huma.Error500InternalServerError("failed to generate token")
		}
		if err := d.Store.CreateResetToken(ctx, user.ID, coreauth.HashToken(token),
			time.Now().Add(time.Hour).UnixMilli()); err != nil {
			web.LogError(web.RequestFrom(ctx), err)
			return nil, huma.Error500InternalServerError("failed to create reset token")
		}
		slog.Warn("password reset token generated (no SMTP configured)", "email", user.Email, "token", token)
	}
	return web.OK(), nil
}

type resetPasswordRequest struct {
	Token       string `json:"token"`
	NewPassword string `json:"newPassword"`
}

func (d *Deps) handleResetPassword(ctx context.Context, in *struct{ Body resetPasswordRequest }) (*web.OKResponse, error) {
	if in.Body.Token == "" || in.Body.NewPassword == "" {
		return nil, huma.Error400BadRequest("token and new password are required")
	}
	userID, err := d.Store.ActiveResetTokenUser(ctx, coreauth.HashToken(in.Body.Token))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, huma.Error400BadRequest("invalid or expired token")
		}
		web.LogError(web.RequestFrom(ctx), err)
		return nil, huma.Error500InternalServerError("failed to look up token")
	}
	if err := d.Store.SetPassword(ctx, userID, in.Body.NewPassword); err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		return nil, huma.Error500InternalServerError("failed to reset password")
	}
	if err := d.Store.DeleteResetTokensByUser(ctx, userID); err != nil {
		web.LogError(web.RequestFrom(ctx), err)
	}
	d.RecordAudit(ctx, nil, "auth.password.reset", userID, "success", "")
	return web.OK(), nil
}

func isUniqueViolation(err error) bool {
	return err != nil && strings.Contains(strings.ToLower(err.Error()), "unique")
}

var usernameRe = regexp.MustCompile(`^[a-zA-Z0-9_-]+$`)

func (d *Deps) registerAuth(api huma.API) {
	huma.Post(api, "/api/auth/sign-in/email", d.handleSignInEmail)
	huma.Post(api, "/api/auth/sign-in/username", d.handleSignInUsername)
	huma.Post(api, "/api/auth/is-username-available", d.handleUsernameAvailable)
	huma.Post(api, "/api/auth/sign-out", d.handleSignOut)
	huma.Post(api, "/api/auth/forgot-password", d.handleForgotPassword)
	huma.Post(api, "/api/auth/reset-password", d.handleResetPassword)

	huma.Get(api, "/api/auth/session", d.handleGetSession, d.AuthMW)
	huma.Get(api, "/api/auth/sessions", d.handleListSessions, d.AuthMW)
	huma.Post(api, "/api/auth/sessions/{id}/revoke", d.handleRevokeSession, d.AuthMW)
	huma.Post(api, "/api/auth/sessions/revoke-others", d.handleRevokeOthers, d.AuthMW)
	huma.Post(api, "/api/auth/change-password", d.handleChangePassword, d.AuthMW)
	huma.Post(api, "/api/auth/change-email", d.handleChangeEmail, d.AuthMW)
	huma.Patch(api, "/api/auth/user", d.handleUpdateUser, d.AuthMW)
}
