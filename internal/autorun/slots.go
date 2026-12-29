package autorun

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"syscall"
	"time"
)

var errNoSlots = errors.New("slot limit must be between 1 and 32")

// A notification is only a hint to retry flock. The timer also covers
// unavailable watches, coalesced events and filesystems without notifications.
type slotEvents interface {
	wait(time.Duration) (bool, error)
	close()
}

var watchReleases func([]*os.File) slotEvents

// Acquire takes a fixed slot without a session or pressure policy.
func Acquire(dir string, limit int) (*os.File, error) {
	return acquire(dir, limit, nil)
}

// Each admission attempt is serialized. The lifecycle lease held by
// dispatch pins enabled.json until the child exits. Its independent lock
// protects the current waiter against races with peers in the same round.
// A less-served session can still precede a backlogged sibling.
func acquire(dir string, limit int, grant *Grant) (*os.File, error) {
	if limit < 1 || limit > 32 {
		return nil, errNoSlots
	}
	gate, err := openRegular(filepath.Join(dir, "enabled.json"))
	if err != nil {
		return nil, err
	}
	defer gate.Close()
	if _, err := take(gate, syscall.LOCK_EX); err != nil {
		return nil, err
	}

	// Blocking on a particular slot is safe only when there is just one.
	// Otherwise keep the validated descriptors open and check every slot.
	// Only the gate holder wakes up. No writable state or daemon is needed.
	var slots [32]*os.File
	defer func() {
		for _, f := range slots[:limit] {
			if f != nil {
				f.Close()
			}
		}
	}()
	flags := syscall.LOCK_EX | syscall.LOCK_NB
	if limit == 1 {
		flags = syscall.LOCK_EX
	}
	delay := time.Millisecond
	subscribe := watchReleases
	var events slotEvents
	for {
		for i := range limit {
			if slots[i] == nil {
				slots[i], err = openRegular(slotPath(dir, i))
				if err != nil {
					return nil, err
				}
			}
			ok, err := take(slots[i], flags)
			if err != nil {
				return nil, err
			}
			if ok {
				if grant != nil {
					if err := grant.confirm(dir, limit); err != nil {
						return nil, err
					}
				}
				winner := slots[i]
				slots[i] = nil
				return winner, nil
			}
		}
		if subscribe != nil {
			events = subscribe(slots[:limit])
			subscribe = nil
			if events != nil {
				defer events.close()
				// A slot could have been released between the first scan
				// and registration. Check again before going to sleep.
				continue
			}
		}
		if events != nil {
			if _, err := events.wait(delay); err != nil {
				events = nil
			}
		}
		if events == nil {
			time.Sleep(delay)
		}
		delay = min(2*delay, 4*time.Millisecond)
	}
}

// Busy samples occupancy without waiting for or releasing another job's slot.
func Busy(dir string, limit int) (int, error) {
	if limit < 1 || limit > 32 {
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
	f, err := openRegular(slotPath(dir, i))
	if err != nil {
		return nil, err
	}
	ok, err := take(f, syscall.LOCK_EX|syscall.LOCK_NB)
	if !ok {
		f.Close()
		return nil, err
	}
	return f, nil
}

func slotPath(dir string, i int) string {
	return filepath.Join(dir, fmt.Sprintf("slot-%d", i))
}

func openRegular(path string) (*os.File, error) {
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
		return nil, fmt.Errorf("%s must be a regular file without hard links", path)
	}
	return f, nil
}

func take(f *os.File, flags int) (bool, error) {
	for {
		err := syscall.Flock(int(f.Fd()), flags)
		switch {
		case err == nil:
			return true, nil
		case err == syscall.EINTR:
			continue
		case err == syscall.EWOULDBLOCK && flags&syscall.LOCK_NB != 0:
			return false, nil
		default:
			return false, &os.PathError{Op: "flock", Path: f.Name(), Err: err}
		}
	}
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
