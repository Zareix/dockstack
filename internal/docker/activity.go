package docker

import (
	"context"
	"log/slog"
	"strings"
	"sync"
	"time"
	"uuid"

	"github.com/docker/docker/api/types/events"
	"github.com/docker/docker/api/types/filters"
)

const ActivityBufferSize = 500

type ActivityEvent struct {
	ID        string `json:"id"`
	Timestamp int64  `json:"timestamp"`
	Type      string `json:"type"`
	Action    string `json:"action"`
	Status    string `json:"status"`
	Stack     string `json:"stack,omitempty"`
	Service   string `json:"service,omitempty"`
	Container string `json:"container,omitempty"`
	Image     string `json:"image,omitempty"`
	Message   string `json:"message,omitempty"`
}

type ActivityFeed struct {
	mu       sync.RWMutex
	capacity int
	events   []ActivityEvent
}

func NewActivityFeed(capacity int) *ActivityFeed {
	if capacity <= 0 {
		capacity = ActivityBufferSize
	}
	return &ActivityFeed{
		capacity: capacity,
		events:   make([]ActivityEvent, 0, capacity),
	}
}

func (f *ActivityFeed) Add(event ActivityEvent) {
	if event.ID == "" {
		event.ID = uuid.New().String()
	}
	if event.Timestamp == 0 {
		event.Timestamp = time.Now().UnixMilli()
	}
	f.mu.Lock()
	if len(f.events) >= f.capacity {
		copy(f.events, f.events[1:])
		f.events = f.events[:f.capacity-1]
	}
	f.events = append(f.events, event)
	f.mu.Unlock()
}

func (f *ActivityFeed) List(limit int) []ActivityEvent {
	if limit <= 0 {
		return []ActivityEvent{}
	}
	f.mu.RLock()
	defer f.mu.RUnlock()
	if limit > len(f.events) {
		limit = len(f.events)
	}
	out := make([]ActivityEvent, 0, limit)
	for i := len(f.events) - 1; i >= len(f.events)-limit; i-- {
		out = append(out, f.events[i])
	}
	return out
}

func ActivityFromDockerEvent(msg events.Message) ActivityEvent {
	event := ActivityEvent{
		Type:   string(msg.Type),
		Action: string(msg.Action),
		Status: "info",
	}
	switch {
	case msg.TimeNano > 0:
		event.Timestamp = msg.TimeNano / int64(time.Millisecond)
	case msg.Time > 0:
		event.Timestamp = msg.Time * 1000
	}

	attrs := msg.Actor.Attributes
	event.Stack = attrs["com.docker.compose.project"]
	event.Service = attrs["com.docker.compose.service"]

	switch msg.Type {
	case events.ContainerEventType:
		event.Container = attrs["name"]
		if event.Container == "" && msg.Actor.ID != "" {
			event.Container = truncateID(msg.Actor.ID)
		}
		event.Image = formatImageTag(attrs["image"])
		switch msg.Action {
		case events.ActionDie:
			exitCode := attrs["exitCode"]
			if exitCode != "" && exitCode != "0" {
				event.Status = "failure"
			}
			if exitCode != "" {
				event.Message = "exit code " + exitCode
			} else if signal := attrs["signal"]; signal != "" {
				event.Message = "signal " + signal
			}
		case events.ActionOOM:
			event.Status = "failure"
			event.Message = "OOM killed"
		case events.ActionRestart:
			event.Status = "warning"
		}
	case events.ImageEventType:
		event.Image = attrs["name"]
		if msg.Actor.ID != "" && !strings.HasPrefix(msg.Actor.ID, "sha256:") {
			event.Image = msg.Actor.ID
		}
		if event.Image == "" {
			event.Image = formatImageTag(msg.Actor.ID)
		}
		if msg.Action == events.ActionPull {
			event.Status = "success"
		}
	}
	return event
}

func (c *Client) WatchActivity(ctx context.Context, feed *ActivityFeed) {
	for {
		err := c.watchActivity(ctx, feed)
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			slog.Warn("docker event stream disconnected", "error", err)
		}
		timer := time.NewTimer(5 * time.Second)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
	}
}

func (c *Client) watchActivity(ctx context.Context, feed *ActivityFeed) error {
	f := filters.NewArgs()
	f.Add("type", string(events.ContainerEventType))
	f.Add("type", string(events.ImageEventType))
	f.Add("event", string(events.ActionDie))
	f.Add("event", string(events.ActionOOM))
	f.Add("event", string(events.ActionRestart))
	f.Add("event", string(events.ActionPull))

	msgs, errs := c.api.Events(ctx, events.ListOptions{Filters: f})
	for {
		select {
		case msg := <-msgs:
			feed.Add(ActivityFromDockerEvent(msg))
		case err, ok := <-errs:
			if !ok {
				return nil
			}
			if err != nil && !strings.Contains(err.Error(), "context canceled") {
				return err
			}
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}
