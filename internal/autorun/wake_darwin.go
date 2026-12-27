package autorun

import (
	"os"
	"syscall"
	"time"
)

// NOTE_FUNLOCK is defined by Darwin's <sys/event.h> but absent from Go's
// frozen syscall package. No write permission is required on the slot.
const noteFunlock = 0x100

type unlockQueue int

func init() { watchReleases = darwinWatch }

func darwinWatch(slots []*os.File) slotEvents {
	fd, err := syscall.Kqueue()
	if err != nil {
		return nil
	}
	syscall.CloseOnExec(fd)
	changes := make([]syscall.Kevent_t, len(slots))
	for i, slot := range slots {
		changes[i] = syscall.Kevent_t{
			Ident:  uint64(slot.Fd()),
			Filter: syscall.EVFILT_VNODE,
			Flags:  syscall.EV_ADD | syscall.EV_CLEAR,
			Fflags: noteFunlock,
		}
	}
	if _, err := syscall.Kevent(fd, changes, nil, nil); err != nil {
		syscall.Close(fd)
		return nil
	}
	return unlockQueue(fd)
}

func (q unlockQueue) wait(delay time.Duration) (bool, error) {
	var event [1]syscall.Kevent_t
	timeout := syscall.NsecToTimespec(delay.Nanoseconds())
	n, err := syscall.Kevent(int(q), nil, event[:], &timeout)
	if err != nil || n == 0 {
		return false, err
	}
	if event[0].Flags&syscall.EV_ERROR != 0 {
		return false, syscall.EIO
	}
	return event[0].Fflags&noteFunlock != 0, nil
}

func (q unlockQueue) close() { syscall.Close(int(q)) }
