package cli

import (
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"syscall"

	"agentkernel/packages/cli/internal/backend"
)

// Ripsaw's max-job=1 owns normal admission and ordering. After a pool crash
// the previous foreground process might still be writing. Refuse to start
// a replacement if its predecessor still holds the lock. Never wait here
// while occupying a grant. Do not unlink: two inodes would split the lock.
func guard(key string) (int, error) {
	if b, err := hex.DecodeString(key); err != nil || len(b) != 8 {
		return -1, errors.New("invalid resource identifier")
	}
	client, err := backend.Find()
	if err != nil {
		return -1, err
	}
	path := filepath.Join(client.Home, "ak-"+key+".lock")
	// Deliberately inherited across exec. Unlike a supervising wrapper this
	// preserves signals and any jobserver descriptors. A tool that closes
	// inherited descriptors relinquishes this extra crash safeguard.
	fd, err := syscall.Open(path, syscall.O_CREAT|syscall.O_RDWR|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0600)
	if err != nil {
		return -1, err
	}
	var st syscall.Stat_t
	if syscall.Fstat(fd, &st) != nil || st.Mode&syscall.S_IFMT != syscall.S_IFREG ||
		st.Uid != uint32(os.Geteuid()) || st.Mode&0077 != 0 || syscall.Flock(fd, syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		syscall.Close(fd)
		return -1, errors.New("exclusive resource unavailable, check for a surviving process from an earlier pool")
	}
	return fd, nil
}
