package docker

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"unicode/utf8"
)

const (
	maxEditableFileBytes = 1 << 20 // 1 MiB
	binarySniffBytes     = 8192
	maxListedStackFiles  = 1000
)

var (
	ErrStackNotFound     = errors.New("stack not found")
	ErrInvalidPath       = errors.New("invalid file path")
	ErrSymlinkNotAllowed = errors.New("symlinks are not allowed")
	ErrIsDirectory       = errors.New("path is a directory")
	ErrBinaryFile        = errors.New("binary files cannot be edited")
	ErrFileTooLarge      = errors.New("file is too large to edit")
	ErrFileExists        = errors.New("file already exists")
)

func safeStackFilePath(relPath string) (string, error) {
	if relPath == "" || strings.ContainsAny(relPath, "\\\x00") {
		return "", ErrInvalidPath
	}
	if strings.HasPrefix(relPath, "/") || strings.HasSuffix(relPath, "/") {
		return "", ErrInvalidPath
	}
	for _, part := range strings.Split(relPath, "/") {
		if part == "" || part == "." || part == ".." {
			return "", ErrInvalidPath
		}
	}
	clean := path.Clean(relPath)
	if clean != relPath || path.IsAbs(clean) || clean == "." || clean == ".." || strings.HasPrefix(clean, "../") {
		return "", ErrInvalidPath
	}
	return clean, nil
}

func (s *Stacks) openStackRoot(stackName string) (*os.Root, error) {
	stacksRoot, err := os.OpenRoot(s.stacksDir)
	if err != nil {
		return nil, err
	}
	defer func() { _ = stacksRoot.Close() }()

	fi, err := stacksRoot.Lstat(stackName)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, ErrStackNotFound
		}
		return nil, err
	}
	if fi.Mode()&os.ModeSymlink != 0 {
		return nil, ErrSymlinkNotAllowed
	}
	if !fi.IsDir() {
		return nil, ErrStackNotFound
	}
	return stacksRoot.OpenRoot(stackName)
}

func checkRootPathComponents(root *os.Root, cleanRel string, allowMissing bool) (os.FileInfo, error) {
	parts := strings.Split(cleanRel, "/")
	for i := range parts {
		cur := strings.Join(parts[:i+1], "/")
		isTarget := i == len(parts)-1
		fi, err := root.Lstat(cur)
		if err != nil {
			if os.IsNotExist(err) {
				if allowMissing {
					return nil, nil
				}
				return nil, os.ErrNotExist
			}
			return nil, err
		}
		if fi.Mode()&os.ModeSymlink != 0 {
			return nil, ErrSymlinkNotAllowed
		}
		if !isTarget {
			if !fi.IsDir() {
				return nil, ErrInvalidPath
			}
			continue
		}
		if fi.IsDir() {
			return nil, ErrIsDirectory
		}
		if !fi.Mode().IsRegular() {
			return nil, ErrInvalidPath
		}
		return fi, nil
	}
	return nil, ErrInvalidPath
}

func isBinarySample(data []byte, truncated bool) bool {
	if bytes.IndexByte(data, 0) >= 0 {
		return true
	}
	if truncated {
		for range 3 {
			if len(data) == 0 || utf8.Valid(data) {
				return false
			}
			data = data[:len(data)-1]
		}
	}
	return !utf8.Valid(data)
}

func isBinaryFileInRoot(root *os.Root, cleanRel string, size int64) (bool, error) {
	f, err := root.Open(cleanRel)
	if err != nil {
		return false, err
	}
	defer func() { _ = f.Close() }()

	buf := make([]byte, binarySniffBytes)
	n, err := io.ReadFull(f, buf)
	if err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
		return false, err
	}
	return isBinarySample(buf[:n], size > int64(n)), nil
}

func (s *Stacks) ListStackFiles(stackName string) ([]StackFileEntry, error) {
	root, err := s.openStackRoot(stackName)
	if err != nil {
		return nil, err
	}
	defer func() { _ = root.Close() }()

	entries := make([]StackFileEntry, 0)
	err = fs.WalkDir(root.FS(), ".", func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if p == "." {
			return nil
		}
		if d.IsDir() {
			if d.Name() == ".git" {
				return fs.SkipDir
			}
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 || !d.Type().IsRegular() {
			return nil
		}
		if len(entries) >= maxListedStackFiles {
			return fs.SkipAll
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		binary, _ := isBinaryFileInRoot(root, p, info.Size())
		entries = append(entries, StackFileEntry{
			Path:   p,
			Size:   info.Size(),
			Binary: binary,
		})
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.Slice(entries, func(i, j int) bool {
		return entries[i].Path < entries[j].Path
	})
	return entries, nil
}

func (s *Stacks) ReadStackFile(stackName, relPath string) (string, error) {
	cleanRel, err := safeStackFilePath(relPath)
	if err != nil {
		return "", err
	}
	stackDir := s.stackDir(stackName)
	if !isWithinDir(stackDir, filepath.Join(stackDir, filepath.FromSlash(cleanRel))) {
		return "", ErrInvalidPath
	}
	root, err := s.openStackRoot(stackName)
	if err != nil {
		return "", err
	}
	defer func() { _ = root.Close() }()

	fi, err := checkRootPathComponents(root, cleanRel, false)
	if err != nil {
		return "", err
	}
	if fi.Size() > maxEditableFileBytes {
		return "", fmt.Errorf("%w (max %d MB)", ErrFileTooLarge, maxEditableFileBytes>>20)
	}

	f, err := root.Open(cleanRel)
	if err != nil {
		return "", err
	}
	defer func() { _ = f.Close() }()

	data, err := io.ReadAll(io.LimitReader(f, maxEditableFileBytes+1))
	if err != nil {
		return "", err
	}
	if len(data) > maxEditableFileBytes {
		return "", fmt.Errorf("%w (max %d MB)", ErrFileTooLarge, maxEditableFileBytes>>20)
	}
	if isBinarySample(data, false) {
		return "", ErrBinaryFile
	}
	return string(data), nil
}

func (s *Stacks) WriteStackFile(stackName, relPath, content string, createOnly bool) (string, error) {
	cleanRel, err := safeStackFilePath(relPath)
	if err != nil {
		return "", err
	}
	stackDir := s.stackDir(stackName)
	if !isWithinDir(stackDir, filepath.Join(stackDir, filepath.FromSlash(cleanRel))) {
		return "", ErrInvalidPath
	}
	data := []byte(content)
	if len(data) > maxEditableFileBytes {
		return "", fmt.Errorf("%w (max %d MB)", ErrFileTooLarge, maxEditableFileBytes>>20)
	}
	if isBinarySample(data, false) {
		return "", ErrBinaryFile
	}

	root, err := s.openStackRoot(stackName)
	if err != nil {
		return "", err
	}
	defer func() { _ = root.Close() }()

	existing, err := checkRootPathComponents(root, cleanRel, true)
	if err != nil {
		return "", err
	}
	if existing != nil {
		if createOnly {
			return "", ErrFileExists
		}
		binary, err := isBinaryFileInRoot(root, cleanRel, existing.Size())
		if err != nil {
			return "", err
		}
		if binary {
			return "", ErrBinaryFile
		}
	}

	if dir := path.Dir(cleanRel); dir != "." {
		if err := root.MkdirAll(dir, 0o755); err != nil {
			return "", err
		}
	}

	flags := os.O_CREATE | os.O_WRONLY | os.O_TRUNC
	if createOnly {
		flags = os.O_CREATE | os.O_EXCL | os.O_WRONLY
	}
	f, err := root.OpenFile(cleanRel, flags, 0o644)
	if err != nil {
		if os.IsExist(err) {
			return "", ErrFileExists
		}
		return "", err
	}
	_, writeErr := f.Write(data)
	closeErr := f.Close()
	if writeErr != nil {
		return "", writeErr
	}
	if closeErr != nil {
		return "", closeErr
	}
	return cleanRel, nil
}
