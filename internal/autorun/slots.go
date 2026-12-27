package autorun

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"syscall"
	"time"
)

var errNoSlots = errors.New("slot limit must be positive")

// Acquire holds one pre-installed slot until the caller closes the returned
// file. The wrapper stays in the caller's sandbox and keeps the lock itself.
func Acquire(dir string, limit int) (*os.File, error) {
	if limit < 1 {
		return nil, errNoSlots
	}
	for {
		for i := range limit {
			f, err := trySlot(dir, i)
			if err != nil || f != nil {
				return f, err
			}
		}
		// Waiting on any single descriptor could strand a free slot.
		time.Sleep(25 * time.Millisecond)
	}
}

// Busy samples occupancy without waiting for or releasing another job's slot.
func Busy(dir string, limit int) (int, error) {
	if limit < 1 {
		return 0, errNoSlots
	}
	count := 0
	for i := range limit {
		f, err := trySlot(dir, i)
		if err != nil {
			return 0, err
		}
		if f == nil {
			count++
		} else {
			f.Close()
		}
	}
	return count, nil
}

// A nil file without an error means another process holds this slot.
func trySlot(dir string, i int) (*os.File, error) {
	path := filepath.Join(dir, fmt.Sprintf("slot-%d", i))
	// OpenFile sets close-on-exec. Never create or replace a slot here:
	// a second inode would let two callers hold the same slot.
	f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, err
	}
	var st syscall.Stat_t
	fd := int(f.Fd())
	if err = syscall.Fstat(fd, &st); err != nil {
		f.Close()
		return nil, &os.PathError{Op: "fstat", Path: path, Err: err}
	}
	if st.Mode&syscall.S_IFMT != syscall.S_IFREG || st.Nlink != 1 {
		f.Close()
		return nil, fmt.Errorf("%s must be a regular slot file without hard links", path)
	}
	for {
		err = syscall.Flock(fd, syscall.LOCK_EX|syscall.LOCK_NB)
		if err != syscall.EINTR {
			break
		}
	}
	if err == nil {
		return f, nil
	}
	f.Close()
	if err == syscall.EWOULDBLOCK {
		return nil, nil
	}
	return nil, &os.PathError{Op: "flock", Path: path, Err: err}
}

// Hold pins the installation while a local command is queued or running.
// The directory is common to all client versions and needs no lock file
// of its own. A supervisor holds the shared lock, never its build daemon.
func Hold(root string) (*os.File, error) {
	return lockDirectory(root, syscall.LOCK_SH)
}

func lockDirectory(root string, kind int) (*os.File, error) {
	dir, err := os.OpenFile(root, os.O_RDONLY|syscall.O_DIRECTORY|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return nil, err
	}
	if err := syscall.Flock(int(dir.Fd()), kind|syscall.LOCK_NB); err != nil {
		dir.Close()
		if errors.Is(err, syscall.EWOULDBLOCK) {
			return nil, errors.New("AgentKernel auto is busy, wait for queued and active commands to finish")
		}
		return nil, err
	}
	info, err := dir.Stat()
	current, lookup := os.Lstat(root)
	if err != nil || lookup != nil || !os.SameFile(info, current) {
		dir.Close()
		return nil, errors.New("installation directory changed, retry")
	}
	return dir, nil
}
