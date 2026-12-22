package api

import (
	"context"

	"github.com/danielgtaylor/huma/v2"

	dockerapi "github.com/zareix/dockstack/internal/docker"
	"github.com/zareix/dockstack/internal/server/api/web"
)

type activityListInput struct {
	Limit int `query:"limit" default:"100" doc:"Maximum number of events to return (max 500)"`
}

func (d *Deps) handleActivityList(ctx context.Context, in *activityListInput) (*web.ListOutput[dockerapi.ActivityEvent], error) {
	limit := in.Limit
	if limit <= 0 {
		limit = 100
	}
	if limit > dockerapi.ActivityBufferSize {
		limit = dockerapi.ActivityBufferSize
	}
	events := []dockerapi.ActivityEvent{}
	if d.Activity != nil {
		events = d.Activity.List(limit)
	}
	return &web.ListOutput[dockerapi.ActivityEvent]{Body: events}, nil
}

func (d *Deps) recordStackActivity(stackName, action string, err error) {
	if d.Activity == nil {
		return
	}
	event := dockerapi.ActivityEvent{
		Type:   "stack",
		Action: action,
		Status: "success",
		Stack:  stackName,
	}
	if err != nil {
		event.Status = "failure"
		event.Message = err.Error()
	}
	d.Activity.Add(event)
}

func (d *Deps) registerActivity(api huma.API) {
	huma.Get(api, "/api/activity", d.handleActivityList, d.AuthMW)
}
