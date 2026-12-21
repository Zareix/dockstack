package auth

import (
	"context"
	"encoding/json"

	"github.com/danielgtaylor/huma/v2"

	"github.com/zareix/dockstack/internal/server/api/web"

	coreauth "github.com/zareix/dockstack/internal/auth"
)

const passkeyChallengeCookie = "dockstack_passkey_challenge"

func (d *Deps) setPasskeyChallengeCookieValue(id string) string {
	return d.setCookieString(passkeyChallengeCookie, id, 0)
}

func (d *Deps) clearPasskeyChallengeCookieValue() string {
	return d.setCookieString(passkeyChallengeCookie, "", -1)
}

func (d *Deps) challengeCookie(ctx context.Context) (string, error) {
	r := web.RequestFrom(ctx)
	cookie, err := r.Cookie(passkeyChallengeCookie)
	if err != nil || cookie.Value == "" {
		return "", huma.Error400BadRequest("missing challenge")
	}
	return cookie.Value, nil
}

type passkeyOptionsOutput struct {
	Body struct {
		Options     any    `json:"options"`
		ChallengeID string `json:"challengeId"`
	}
	SetCookie []string `header:"Set-Cookie"`
}

func (d *Deps) handlePasskeyRegisterBegin(ctx context.Context, _ *struct{}) (*passkeyOptionsOutput, error) {
	user := web.UserFrom(ctx)
	if user == nil {
		return nil, huma.Error401Unauthorized("Unauthorized")
	}
	options, challengeID, err := d.Store.BeginRegistration(ctx, user.ID)
	if err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		return nil, huma.Error500InternalServerError("failed to start registration")
	}
	out := &passkeyOptionsOutput{}
	out.Body.Options = options
	out.Body.ChallengeID = challengeID
	out.SetCookie = []string{d.setPasskeyChallengeCookieValue(challengeID)}
	return out, nil
}

type passkeyRegisterFinishRequest struct {
	Credential json.RawMessage `json:"credential"`
	Name       string          `json:"name,omitempty"`
}

type passkeyRegisterFinishOutput struct {
	Body struct {
		Passkey coreauth.Passkey `json:"passkey"`
	}
	SetCookie []string `header:"Set-Cookie"`
}

func (d *Deps) handlePasskeyRegisterFinish(ctx context.Context, in *struct{ Body passkeyRegisterFinishRequest }) (*passkeyRegisterFinishOutput, error) {
	user := web.UserFrom(ctx)
	if user == nil {
		return nil, huma.Error401Unauthorized("Unauthorized")
	}
	challengeID, err := d.challengeCookie(ctx)
	if err != nil {
		return nil, err
	}
	passkey, err := d.Store.FinishRegistration(ctx, user.ID, challengeID, in.Body.Credential)
	if err != nil {
		d.Audit(ctx, "auth.passkey.register", user.Email, err)
		return nil, huma.Error400BadRequest("registration failed")
	}
	d.Audit(ctx, "auth.passkey.register", passkey.Name, nil)
	out := &passkeyRegisterFinishOutput{}
	out.Body.Passkey = passkey
	out.SetCookie = []string{d.clearPasskeyChallengeCookieValue()}
	return out, nil
}

type passkeyAuthBeginOutput = passkeyOptionsOutput

func (d *Deps) handlePasskeyAuthBegin(ctx context.Context, _ *struct{}) (*passkeyAuthBeginOutput, error) {
	if err := d.limits.passkeyBegin(web.RequestFrom(ctx)); err != nil {
		return nil, err
	}
	options, challengeID, err := d.Store.BeginAuthentication(ctx)
	if err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		return nil, huma.Error500InternalServerError("failed to start authentication")
	}
	out := &passkeyAuthBeginOutput{}
	out.Body.Options = options
	out.Body.ChallengeID = challengeID
	out.SetCookie = []string{d.setPasskeyChallengeCookieValue(challengeID)}
	return out, nil
}

type passkeyAuthFinishRequest struct {
	Credential json.RawMessage `json:"credential"`
}

func (d *Deps) handlePasskeyAuthFinish(ctx context.Context, in *struct{ Body passkeyAuthFinishRequest }) (*signInOutput, error) {
	challengeID, err := d.challengeCookie(ctx)
	if err != nil {
		return nil, err
	}
	userID, err := d.Store.FinishAuthentication(ctx, challengeID, in.Body.Credential)
	if err != nil {
		return nil, huma.Error400BadRequest("authentication failed")
	}
	user, err := d.Store.GetUserByID(ctx, userID)
	if err != nil {
		return nil, huma.Error401Unauthorized("Unauthorized")
	}
	if user.Disabled {
		d.RecordAudit(ctx, nil, "auth.sign-in", user.Email, "failure", "account disabled")
		return nil, huma.Error403Forbidden("account is disabled")
	}
	cookie, err := d.createSession(ctx, user)
	if err != nil {
		return nil, err
	}
	d.RecordAudit(ctx, user, "auth.sign-in", user.Email, "success", "passkey")
	return &signInOutput{Body: userBody{User: toAuthUser(user)}, SetCookie: []string{cookie}}, nil
}

func (d *Deps) handleListPasskeys(ctx context.Context, _ *struct{}) (*web.ListOutput[coreauth.Passkey], error) {
	user := web.UserFrom(ctx)
	if user == nil {
		return nil, huma.Error401Unauthorized("Unauthorized")
	}
	passkeys, err := d.Store.ListPasskeys(ctx, user.ID)
	if err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		return nil, huma.Error500InternalServerError("failed to list passkeys")
	}
	if passkeys == nil {
		passkeys = []coreauth.Passkey{}
	}
	return &web.ListOutput[coreauth.Passkey]{Body: passkeys}, nil
}

func (d *Deps) handleDeletePasskey(ctx context.Context, in *idInput) (*web.OKResponse, error) {
	user := web.UserFrom(ctx)
	if user == nil {
		return nil, huma.Error401Unauthorized("Unauthorized")
	}
	if err := d.Store.DeletePasskey(ctx, user.ID, in.ID); err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		d.Audit(ctx, "auth.passkey.delete", in.ID, err)
		return nil, huma.Error500InternalServerError("failed to delete passkey")
	}
	d.Audit(ctx, "auth.passkey.delete", in.ID, nil)
	return web.OK(), nil
}

func (d *Deps) registerPasskeys(api huma.API) {
	huma.Post(api, "/api/auth/passkey/auth/begin", d.handlePasskeyAuthBegin)
	huma.Post(api, "/api/auth/passkey/auth/finish", d.handlePasskeyAuthFinish)

	huma.Post(api, "/api/auth/passkey/register/begin", d.handlePasskeyRegisterBegin, d.AuthMW)
	huma.Post(api, "/api/auth/passkey/register/finish", d.handlePasskeyRegisterFinish, d.AuthMW)
	huma.Get(api, "/api/auth/passkeys", d.handleListPasskeys, d.AuthMW)
	huma.Delete(api, "/api/auth/passkey/{id}", d.handleDeletePasskey, d.AuthMW)
}
