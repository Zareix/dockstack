package auth

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/danielgtaylor/huma/v2"

	coreauth "github.com/zareix/dockstack/internal/auth"
	"github.com/zareix/dockstack/internal/server/api/web"
)

type userResponse struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Email     string `json:"email"`
	Username  string `json:"username"`
	Avatar    string `json:"avatar"`
	Role      string `json:"role"`
	Disabled  bool   `json:"disabled"`
	CreatedAt int64  `json:"createdAt"`
	UpdatedAt int64  `json:"updatedAt"`
}

func toUserResponse(u *coreauth.User) userResponse {
	return userResponse{
		ID:        u.ID,
		Name:      u.Name,
		Email:     u.Email,
		Username:  u.Username,
		Avatar:    u.Avatar,
		Role:      u.Role,
		Disabled:  u.Disabled,
		CreatedAt: u.CreatedAt,
		UpdatedAt: u.UpdatedAt,
	}
}

type createUserRequest struct {
	Name     string  `json:"name,omitempty"`
	Email    string  `json:"email,omitempty"`
	Username *string `json:"username,omitempty"`
	Password string  `json:"password,omitempty"`
	Role     string  `json:"role,omitempty"`
}

type userOutput struct {
	Body userResponse
}

func (d *Deps) handleListUsers(ctx context.Context, _ *struct{}) (*web.ListOutput[userResponse], error) {
	users, err := d.Store.ListUsers(ctx)
	if err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		return nil, huma.Error500InternalServerError("failed to list users")
	}
	out := make([]userResponse, 0, len(users))
	for _, u := range users {
		out = append(out, toUserResponse(u))
	}
	return &web.ListOutput[userResponse]{Body: out}, nil
}

func (d *Deps) handleCreateUser(ctx context.Context, in *struct{ Body createUserRequest }) (*userOutput, error) {
	req := in.Body
	email := strings.TrimSpace(req.Email)
	if email == "" || !strings.Contains(email, "@") {
		return nil, huma.Error400BadRequest("invalid email")
	}
	if req.Password == "" {
		return nil, huma.Error400BadRequest("password is required")
	}
	role := strings.TrimSpace(req.Role)
	if role == "" {
		role = coreauth.RoleViewer
	}
	if !coreauth.ValidRole(role) {
		return nil, huma.Error400BadRequest("role must be admin or viewer")
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = strings.SplitN(email, "@", 2)[0]
	}
	username := ""
	if req.Username != nil {
		username = strings.TrimSpace(*req.Username)
		if username != "" {
			if len(username) < 3 || len(username) > 32 || !usernameRe.MatchString(username) {
				return nil, huma.Error400BadRequest("username must be 3-32 characters (letters, digits, - and _)")
			}
			taken, err := d.Store.UsernameTaken(ctx, username)
			if err != nil {
				web.LogError(web.RequestFrom(ctx), err)
				return nil, huma.Error500InternalServerError("failed to check username")
			}
			if taken {
				return nil, huma.Error409Conflict("username already taken")
			}
		}
	}
	existing, err := d.Store.UserByEmail(ctx, email)
	if err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		return nil, huma.Error500InternalServerError("failed to look up user")
	}
	if existing != nil {
		return nil, huma.Error409Conflict("email already in use")
	}
	user, err := d.Store.CreateUser(ctx, coreauth.NewUser{
		Name:     name,
		Email:    email,
		Username: username,
		Password: req.Password,
		Role:     role,
	})
	if err != nil {
		if isUniqueViolation(err) {
			return nil, huma.Error409Conflict("email or username already in use")
		}
		web.LogError(web.RequestFrom(ctx), err)
		return nil, huma.Error500InternalServerError("failed to create user")
	}
	d.Audit(ctx, "user.create", email, nil)
	return &userOutput{Body: toUserResponse(user)}, nil
}

type updateUserAccessRequest struct {
	Role     *string `json:"role,omitempty"`
	Disabled *bool   `json:"disabled,omitempty"`
}

func (d *Deps) otherActiveAdmins(ctx context.Context, excludeID string) (int, error) {
	users, err := d.Store.ListUsers(ctx)
	if err != nil {
		return 0, err
	}
	count := 0
	for _, u := range users {
		if u.ID != excludeID && u.IsAdmin() && !u.Disabled {
			count++
		}
	}
	return count, nil
}

func (d *Deps) handleUpdateUserAccess(ctx context.Context, in *struct {
	ID   string `path:"id"`
	Body updateUserAccessRequest
}) (*userOutput, error) {
	current := web.UserFrom(ctx)
	if current == nil {
		return nil, huma.Error401Unauthorized("Unauthorized")
	}
	target, err := d.Store.GetUserByID(ctx, in.ID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, huma.Error404NotFound("user not found")
		}
		web.LogError(web.RequestFrom(ctx), err)
		return nil, huma.Error500InternalServerError("failed to load user")
	}
	var changes []string
	if in.Body.Role != nil {
		role := strings.TrimSpace(*in.Body.Role)
		if !coreauth.ValidRole(role) {
			return nil, huma.Error400BadRequest("role must be admin or viewer")
		}
		if role != target.Role {
			if target.IsAdmin() && !target.Disabled {
				others, err := d.otherActiveAdmins(ctx, target.ID)
				if err != nil {
					web.LogError(web.RequestFrom(ctx), err)
					return nil, huma.Error500InternalServerError("failed to check admins")
				}
				if others == 0 {
					d.Audit(ctx, "user.update", target.Email, errors.New("cannot demote the last admin"))
					return nil, huma.Error409Conflict("cannot demote the last admin")
				}
			}
			if err := d.Store.SetUserRole(ctx, target.ID, role); err != nil {
				web.LogError(web.RequestFrom(ctx), err)
				d.Audit(ctx, "user.update", target.Email, err)
				return nil, huma.Error500InternalServerError("failed to update user role")
			}
			changes = append(changes, "role="+role)
		}
	}
	if in.Body.Disabled != nil {
		disabled := *in.Body.Disabled
		if disabled && target.ID == current.ID {
			return nil, huma.Error400BadRequest("cannot disable your own account")
		}
		if disabled != target.Disabled {
			if disabled && target.IsAdmin() && !target.Disabled {
				others, err := d.otherActiveAdmins(ctx, target.ID)
				if err != nil {
					web.LogError(web.RequestFrom(ctx), err)
					return nil, huma.Error500InternalServerError("failed to check admins")
				}
				if others == 0 {
					d.Audit(ctx, "user.update", target.Email, errors.New("cannot disable the last admin"))
					return nil, huma.Error409Conflict("cannot disable the last admin")
				}
			}
			if err := d.Store.SetUserDisabled(ctx, target.ID, disabled); err != nil {
				web.LogError(web.RequestFrom(ctx), err)
				d.Audit(ctx, "user.update", target.Email, err)
				return nil, huma.Error500InternalServerError("failed to update user")
			}
			if disabled {
				if err := d.Store.RevokeAllSessions(ctx, target.ID); err != nil {
					web.LogError(web.RequestFrom(ctx), err)
				}
			}
			changes = append(changes, fmt.Sprintf("disabled=%t", disabled))
		}
	}
	updated, err := d.Store.GetUserByID(ctx, target.ID)
	if err != nil {
		web.LogError(web.RequestFrom(ctx), err)
		return nil, huma.Error500InternalServerError("failed to reload user")
	}
	d.RecordAudit(ctx, current, "user.update", target.Email, "success", strings.Join(changes, " "))
	return &userOutput{Body: toUserResponse(updated)}, nil
}

func (d *Deps) registerUsers(api huma.API) {
	huma.Get(api, "/api/users", d.handleListUsers, d.AdminMW)
	huma.Post(api, "/api/users", d.handleCreateUser, d.AdminMW)
	huma.Patch(api, "/api/users/{id}", d.handleUpdateUserAccess, d.AdminMW)
}
