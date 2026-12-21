package auth

import (
	"context"
	"fmt"
	"time"
	"uuid"

	"github.com/zareix/dockstack/internal/db/store"
)

type NewUser struct {
	Name     string
	Email    string
	Username string
	Password string
	Role     string
}

func (s *Store) CreateUser(ctx context.Context, in NewUser) (*User, error) {
	hash, err := HashPassword(in.Password)
	if err != nil {
		return nil, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	q := store.New(tx)
	now := time.Now().UnixMilli()
	id := uuid.New().String()
	var username *string
	if in.Username != "" {
		username = &in.Username
	}
	err = q.CreateUser(ctx, store.CreateUserParams{
		ID:            id,
		Name:          in.Name,
		Email:         in.Email,
		EmailVerified: true,
		Username:      username,
		Role:          in.Role,
		CreatedAt:     now,
		UpdatedAt:     now,
	})
	if err != nil {
		return nil, err
	}
	err = q.UpsertCredential(ctx, store.UpsertCredentialParams{
		UserID:       id,
		PasswordHash: hash,
		UpdatedAt:    now,
	})
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, fmt.Errorf("commit create user: %w", err)
	}
	return s.GetUserByID(ctx, id)
}

func (s *Store) ListUsers(ctx context.Context) ([]*User, error) {
	rows, err := s.q.ListUsers(ctx)
	if err != nil {
		return nil, err
	}
	users := make([]*User, 0, len(rows))
	for _, r := range rows {
		users = append(users, userFromRow(r))
	}
	return users, nil
}

func (s *Store) SetUserRole(ctx context.Context, id, role string) error {
	return s.q.SetUserRole(ctx, store.SetUserRoleParams{
		Role:      role,
		UpdatedAt: time.Now().UnixMilli(),
		ID:        id,
	})
}

func (s *Store) SetUserDisabled(ctx context.Context, id string, disabled bool) error {
	now := time.Now().UnixMilli()
	var disabledAt *int64
	if disabled {
		disabledAt = &now
	}
	return s.q.SetUserDisabled(ctx, store.SetUserDisabledParams{
		DisabledAt: disabledAt,
		UpdatedAt:  now,
		ID:         id,
	})
}
