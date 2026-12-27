package autorun

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"syscall"
)

// A nil slice means the path is absent. A non-nil zero-length slice
// represents an existing empty file, which must survive uninstall.
type edit struct {
	path          string
	before, after []byte
	mode          os.FileMode
}

func snapshot(path string) (edit, error) {
	e := edit{path: path, mode: 0600}
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return e, nil
	}
	if err != nil {
		return e, err
	}
	st := info.Sys().(*syscall.Stat_t)
	if !info.Mode().IsRegular() || st.Uid != uint32(os.Geteuid()) || st.Nlink != 1 {
		return e, fmt.Errorf("refusing to replace unowned, linked or nonregular file %s", path)
	}
	f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return e, err
	}
	defer f.Close()
	current, err := f.Stat()
	if err != nil || !os.SameFile(info, current) {
		return e, fmt.Errorf("%s changed while opening it", path)
	}
	e.mode = current.Mode().Perm()
	e.before, err = io.ReadAll(f)
	return e, err
}

func atomicWrite(path string, content []byte, mode os.FileMode) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".agentkernel-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(content)
	if err = errors.Join(err, f.Chmod(mode), f.Close()); err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

func (e edit) replace(expected, next []byte) error {
	now, err := snapshot(e.path)
	if err != nil {
		return err
	}
	if (expected == nil) != (now.before == nil) || !bytes.Equal(expected, now.before) ||
		(expected != nil && e.mode != now.mode) {
		return fmt.Errorf("%s changed during update, preserving it", e.path)
	}
	if next == nil {
		return os.Remove(e.path)
	}
	return atomicWrite(e.path, next, e.mode)
}

// All changes, including the removal of generated files, are planned before
// the first write. Rollback never overwrites a later edit to a profile.
func apply(edits []edit) error {
	for i, e := range edits {
		if err := e.replace(e.before, e.after); err != nil {
			for j := i - 1; j >= 0; j-- {
				prior := edits[j]
				err = errors.Join(err, prior.replace(prior.after, prior.before))
			}
			return err
		}
	}
	return nil
}
