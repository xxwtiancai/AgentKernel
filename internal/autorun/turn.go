package autorun

import (
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
	"syscall"
)

// Each local wrapper owns one shared byte-range lock, never file contents.
// Offset = state | virtual round | fingerprint. Running tickets set bit 61:
// they count toward the next sibling's round but do not block other grants.
// Session IDs, commands and process IDs are never written to the file.
const (
	running = int64(1 << 61)
	stride  = int64(1 << 32)
)

type turn struct {
	book, mutex *os.File
	key         int64
}

func (t *turn) close() {
	t.book.Close()
	t.mutex.Close()
}

// POSIX record locks are owned by the process. Use a dedicated file, opened
// exactly once by this wrapper, and never pass the descriptor to a child.
func record(file *os.File, op int, lock *syscall.Flock_t) error {
	for {
		err := syscall.FcntlFlock(file.Fd(), op, lock)
		if err != syscall.EINTR {
			return err
		}
	}
}

func (t *turn) mark(key int64, kind int16) error {
	return record(t.book, syscall.F_SETLK, &syscall.Flock_t{Type: kind, Start: key, Len: 1})
}

// A write-lock query finds a conflicting read lock without requesting write
// access. F_GETLK can return any conflict, not necessarily the lowest one.
func (t *turn) find(lo, hi int64) (int64, bool, error) {
	if lo >= hi {
		return 0, false, nil
	}
	lock := syscall.Flock_t{Type: syscall.F_WRLCK, Start: lo, Len: hi - lo}
	if err := record(t.book, syscall.F_GETLK, &lock); err != nil {
		return 0, false, err
	}
	if lock.Type == syscall.F_UNLCK {
		return 0, false, nil
	}
	if lock.Type != syscall.F_RDLCK || lock.Len != 1 || lock.Start < lo || lock.Start >= hi {
		return 0, false, errors.New("unexpected session lock")
	}
	return lock.Start, true, nil
}

func register(dir, session string, maximum int) (*turn, error) {
	book, err := openRegular(filepath.Join(dir, "sessions"))
	if err != nil {
		return nil, err
	}
	mutex, err := openRegular(filepath.Join(dir, "session-gate"))
	if err != nil {
		book.Close()
		return nil, err
	}
	t := &turn{book: book, mutex: mutex}
	if err := t.join(session, maximum); err != nil {
		t.close()
		return nil, err
	}
	return t, nil
}

// Waiting reports pending adaptive commands. Only call it from a separate
// status process: closing this descriptor releases this process's locks.
func Waiting(dir string) (int, error) {
	book, err := openRegular(filepath.Join(dir, "sessions"))
	if err != nil {
		return 0, err
	}
	defer book.Close()
	t := turn{book: book}
	count := 0
	err = t.scan(running, func(int64) { count++ })
	return count, err
}

func (t *turn) scan(end int64, visit func(int64)) error {
	type span struct{ lo, hi int64 }
	stack := []span{{0, end}}
	for count := 0; len(stack) > 0; count++ {
		if count > 4096 {
			return errors.New("local session table too large")
		}
		s := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		key, found, err := t.find(s.lo, s.hi)
		if err != nil {
			return err
		}
		if !found {
			continue
		}
		visit(key)
		stack = append(stack, span{s.lo, key}, span{key + 1, s.hi})
	}
	return nil
}

func (t *turn) join(session string, maximum int) error {
	if _, err := take(t.mutex, syscall.LOCK_EX); err != nil {
		return err
	}
	defer syscall.Flock(int(t.mutex.Fd()), syscall.LOCK_UN)
	hash := sha256.Sum256([]byte(session))
	family := int64(binary.BigEndian.Uint32(hash[:4]))
	floor, sibling, waiting := int64(-1), int64(-1), int64(-1)
	active := 0
	err := t.scan(2*running, func(key int64) {
		round := (key &^ running) / stride
		if key&running != 0 {
			active++
			floor = max(floor, round)
		} else if waiting == -1 || round < waiting {
			waiting = round
		}
		if key%stride == family {
			sibling = max(sibling, round)
		}
	})
	if err != nil {
		return err
	}
	// A new session joins the latest round in service, so a straggler
	// cannot reset the queue. Preserve the lead of an older pending round,
	// especially in the gap between a release and its handoff.
	if waiting >= 0 && (active < maximum || waiting < floor) {
		floor = waiting
	}
	round := max(floor, sibling+1)
	if round >= running/stride {
		return errors.New("local session round overflow")
	}
	t.key = round*stride + family
	return t.mark(t.key, syscall.F_RDLCK)
}

func (t *turn) earlier() (bool, error) {
	_, found, err := t.find(0, t.key/stride*stride)
	return found, err
}

// Check again at the instant of admission, including after a blocking wait.
// Completing the transition under the registration mutex prevents a sibling
// from losing sight of its running predecessor.
func (t *turn) promote(aged bool) (bool, error) {
	if _, err := take(t.mutex, syscall.LOCK_EX); err != nil {
		return false, err
	}
	defer syscall.Flock(int(t.mutex.Fd()), syscall.LOCK_UN)
	if prior, err := t.earlier(); err != nil || prior && !aged {
		return false, err
	}
	if err := t.mark(t.key|running, syscall.F_RDLCK); err != nil {
		return false, err
	}
	return true, t.mark(t.key, syscall.F_UNLCK)
}
