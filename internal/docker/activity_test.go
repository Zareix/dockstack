package docker

import (
	"testing"

	"github.com/docker/docker/api/types/events"
)

func TestActivityFeedBoundedAndNewestFirst(t *testing.T) {
	feed := NewActivityFeed(3)
	for i := range 5 {
		feed.Add(ActivityEvent{Action: "action", Message: string(rune('a' + i))})
	}
	got := feed.List(10)
	if len(got) != 3 {
		t.Fatalf("got %d events, want 3", len(got))
	}
	if got[0].Message != "e" || got[1].Message != "d" || got[2].Message != "c" {
		t.Fatalf("unexpected order: %+v", got)
	}
	for _, e := range got {
		if e.ID == "" || e.Timestamp == 0 {
			t.Fatalf("expected id and timestamp to be set: %+v", e)
		}
	}
	if limited := feed.List(1); len(limited) != 1 || limited[0].Message != "e" {
		t.Fatalf("unexpected limited list: %+v", limited)
	}
	if empty := feed.List(0); len(empty) != 0 {
		t.Fatalf("expected empty list, got %+v", empty)
	}
}

func TestActivityFromDockerEvent(t *testing.T) {
	attrs := map[string]string{
		"name":                       "demo_app_1",
		"image":                      "nginx:latest",
		"exitCode":                   "137",
		"com.docker.compose.project": "demo",
		"com.docker.compose.service": "app",
	}
	die := ActivityFromDockerEvent(events.Message{
		Type:   events.ContainerEventType,
		Action: events.ActionDie,
		Actor:  events.Actor{ID: "abcdef0123456789", Attributes: attrs},
		Time:   1700000000,
	})
	if die.Timestamp != 1700000000000 || die.Stack != "demo" || die.Service != "app" ||
		die.Container != "demo_app_1" || die.Image != "nginx:latest" ||
		die.Status != "failure" || die.Message != "exit code 137" {
		t.Fatalf("unexpected die event: %+v", die)
	}

	clean := ActivityFromDockerEvent(events.Message{
		Type:   events.ContainerEventType,
		Action: events.ActionDie,
		Actor:  events.Actor{Attributes: map[string]string{"exitCode": "0"}},
	})
	if clean.Status != "info" || clean.Message != "exit code 0" {
		t.Fatalf("unexpected clean exit event: %+v", clean)
	}

	oom := ActivityFromDockerEvent(events.Message{
		Type:   events.ContainerEventType,
		Action: events.ActionOOM,
		Actor:  events.Actor{Attributes: map[string]string{"name": "app"}},
	})
	if oom.Status != "failure" || oom.Message != "OOM killed" {
		t.Fatalf("unexpected oom event: %+v", oom)
	}

	restart := ActivityFromDockerEvent(events.Message{
		Type:   events.ContainerEventType,
		Action: events.ActionRestart,
	})
	if restart.Status != "warning" {
		t.Fatalf("unexpected restart event: %+v", restart)
	}

	pull := ActivityFromDockerEvent(events.Message{
		Type:   events.ImageEventType,
		Action: events.ActionPull,
		Actor:  events.Actor{ID: "alpine:latest", Attributes: map[string]string{"name": "alpine"}},
	})
	if pull.Image != "alpine:latest" || pull.Status != "success" {
		t.Fatalf("unexpected pull event: %+v", pull)
	}
}
