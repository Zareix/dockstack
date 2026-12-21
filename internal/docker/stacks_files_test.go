package docker

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func newFileTestStacks(t *testing.T) (*Stacks, string) {
	t.Helper()
	root := t.TempDir()
	stacksDir := filepath.Join(root, "stacks")
	stackDir := filepath.Join(stacksDir, "app")
	if err := os.MkdirAll(stackDir, 0o755); err != nil {
		t.Fatal(err)
	}
	return &Stacks{stacksDir: stacksDir}, stackDir
}

func TestListStackFiles(t *testing.T) {
	s, stackDir := newFileTestStacks(t)
	outside := filepath.Join(filepath.Dir(s.stacksDir), "outside.txt")
	if err := os.WriteFile(outside, []byte("secret"), 0o644); err != nil {
		t.Fatal(err)
	}
	outsideDir := filepath.Join(filepath.Dir(s.stacksDir), "outside-dir")
	if err := os.MkdirAll(outsideDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(outsideDir, "leak.txt"), []byte("leak"), 0o644); err != nil {
		t.Fatal(err)
	}

	if err := os.MkdirAll(filepath.Join(stackDir, "config"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(stackDir, ".git", "objects"), 0o755); err != nil {
		t.Fatal(err)
	}
	// Multi-byte UTF-8 content larger than binarySniffBytes to verify truncation boundary handling.
	largeUTF8 := strings.Repeat("é", binarySniffBytes)
	files := map[string][]byte{
		"compose.yaml":          []byte("services:\n  app:\n    image: alpine\n"),
		".env":                  []byte("FOO=bar\n"),
		"config/nginx.conf":     []byte("server {}\n"),
		"config/utf8.txt":       []byte(largeUTF8),
		"empty.txt":             {},
		"logo.bin":              {0x89, 'P', 'N', 'G', 0x00, 0x01},
		".git/HEAD":             []byte("ref: refs/heads/main\n"),
		".git/objects/deadbeef": []byte("obj"),
	}
	for rel, data := range files {
		if err := os.WriteFile(filepath.Join(stackDir, rel), data, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(outside, filepath.Join(stackDir, "escape.txt")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outsideDir, filepath.Join(stackDir, "escape-dir")); err != nil {
		t.Fatal(err)
	}

	got, err := s.ListStackFiles("app")
	if err != nil {
		t.Fatal(err)
	}
	byPath := make(map[string]StackFileEntry, len(got))
	for _, e := range got {
		byPath[e.Path] = e
	}
	wantText := []string{".env", "compose.yaml", "config/nginx.conf", "config/utf8.txt", "empty.txt"}
	for _, p := range wantText {
		e, ok := byPath[p]
		if !ok {
			t.Fatalf("missing expected file %q in %#v", p, got)
		}
		if e.Binary {
			t.Errorf("%q unexpectedly marked binary", p)
		}
	}
	binEntry, ok := byPath["logo.bin"]
	if !ok || !binEntry.Binary {
		t.Fatalf("logo.bin should be listed as binary, got %#v", binEntry)
	}
	for _, hidden := range []string{".git/HEAD", ".git/objects/deadbeef", "escape.txt", "escape-dir/leak.txt"} {
		if _, exists := byPath[hidden]; exists {
			t.Errorf("%q should not be listed", hidden)
		}
	}
}

func TestReadAndWriteStackFile(t *testing.T) {
	s, stackDir := newFileTestStacks(t)

	clean, err := s.WriteStackFile("app", "config/sub/app.conf", "port=8080\n", true)
	if err != nil {
		t.Fatalf("create nested file: %v", err)
	}
	if clean != "config/sub/app.conf" {
		t.Fatalf("got clean path %q", clean)
	}

	if _, err := s.WriteStackFile("app", "config/sub/app.conf", "dup", true); !errors.Is(err, ErrFileExists) {
		t.Fatalf("create existing: got %v, want ErrFileExists", err)
	}

	got, err := s.ReadStackFile("app", "config/sub/app.conf")
	if err != nil || got != "port=8080\n" {
		t.Fatalf("read nested file: %q, err=%v", got, err)
	}

	// Preserve existing mode on update.
	scriptPath := filepath.Join(stackDir, "run.sh")
	if err := os.WriteFile(scriptPath, []byte("#!/bin/sh\necho hi\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := s.WriteStackFile("app", "run.sh", "#!/bin/sh\necho bye\n", false); err != nil {
		t.Fatalf("update script: %v", err)
	}
	fi, err := os.Stat(scriptPath)
	if err != nil {
		t.Fatal(err)
	}
	if fi.Mode().Perm()&0o111 == 0 {
		t.Errorf("expected executable bit preserved, got mode %o", fi.Mode().Perm())
	}
}

func TestStackFileRejectsTraversalAndSymlinks(t *testing.T) {
	s, stackDir := newFileTestStacks(t)
	outsideFile := filepath.Join(filepath.Dir(s.stacksDir), "secret.txt")
	if err := os.WriteFile(outsideFile, []byte("top-secret"), 0o644); err != nil {
		t.Fatal(err)
	}
	outsideDir := filepath.Join(filepath.Dir(s.stacksDir), "outside-dir")
	if err := os.MkdirAll(outsideDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(outsideDir, "a.txt"), []byte("nope"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(stackDir, "real.txt"), []byte("ok"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outsideFile, filepath.Join(stackDir, "link-out.txt")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outsideDir, filepath.Join(stackDir, "link-dir")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("real.txt", filepath.Join(stackDir, "link-in.txt")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outsideDir, filepath.Join(s.stacksDir, "symlink-stack")); err != nil {
		t.Fatal(err)
	}

	badPaths := []string{
		"",
		".",
		"..",
		"../secret.txt",
		"sub/../../secret.txt",
		"/etc/passwd",
		"a//b.txt",
		"a/b/",
		"./real.txt",
		`a\b.txt`,
		"bad\x00name.txt",
		"real.txt/child",
	}
	for _, p := range badPaths {
		if _, err := s.ReadStackFile("app", p); !errors.Is(err, ErrInvalidPath) {
			t.Errorf("ReadStackFile(%q): got %v, want ErrInvalidPath", p, err)
		}
		if _, err := s.WriteStackFile("app", p, "x", false); !errors.Is(err, ErrInvalidPath) {
			t.Errorf("WriteStackFile(%q): got %v, want ErrInvalidPath", p, err)
		}
	}

	symlinkPaths := []string{
		"link-out.txt",
		"link-in.txt",
		"link-dir/a.txt",
		"link-dir/nested/new.txt",
	}
	for _, p := range symlinkPaths {
		if _, err := s.ReadStackFile("app", p); !errors.Is(err, ErrSymlinkNotAllowed) {
			t.Errorf("ReadStackFile symlink(%q): got %v, want ErrSymlinkNotAllowed", p, err)
		}
		if _, err := s.WriteStackFile("app", p, "pwned", false); !errors.Is(err, ErrSymlinkNotAllowed) {
			t.Errorf("WriteStackFile symlink(%q): got %v, want ErrSymlinkNotAllowed", p, err)
		}
	}

	if _, err := s.ListStackFiles("symlink-stack"); !errors.Is(err, ErrSymlinkNotAllowed) {
		t.Errorf("ListStackFiles symlink stack: got %v, want ErrSymlinkNotAllowed", err)
	}
	if _, err := s.ReadStackFile("symlink-stack", "a.txt"); !errors.Is(err, ErrSymlinkNotAllowed) {
		t.Errorf("ReadStackFile symlink stack: got %v, want ErrSymlinkNotAllowed", err)
	}

	// Ensure outside file was never modified.
	data, err := os.ReadFile(outsideFile)
	if err != nil || string(data) != "top-secret" {
		t.Fatalf("outside file modified: %q, err=%v", data, err)
	}
}

func TestStackFileRejectsBinaryAndOversized(t *testing.T) {
	s, stackDir := newFileTestStacks(t)
	if err := os.WriteFile(filepath.Join(stackDir, "bin.dat"), []byte{0x00, 0x01, 0x02}, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(stackDir, "big.txt"), make([]byte, maxEditableFileBytes+1), 0o644); err != nil {
		t.Fatal(err)
	}

	if _, err := s.ReadStackFile("app", "bin.dat"); !errors.Is(err, ErrBinaryFile) {
		t.Errorf("read binary: got %v, want ErrBinaryFile", err)
	}
	if _, err := s.WriteStackFile("app", "bin.dat", "text", false); !errors.Is(err, ErrBinaryFile) {
		t.Errorf("overwrite binary: got %v, want ErrBinaryFile", err)
	}
	if _, err := s.WriteStackFile("app", "new.txt", "a\x00b", true); !errors.Is(err, ErrBinaryFile) {
		t.Errorf("write binary content: got %v, want ErrBinaryFile", err)
	}
	if _, err := s.ReadStackFile("app", "big.txt"); !errors.Is(err, ErrFileTooLarge) {
		t.Errorf("read big: got %v, want ErrFileTooLarge", err)
	}
	if _, err := s.WriteStackFile("app", "huge.txt", strings.Repeat("a", maxEditableFileBytes+1), true); !errors.Is(err, ErrFileTooLarge) {
		t.Errorf("write big: got %v, want ErrFileTooLarge", err)
	}
}
