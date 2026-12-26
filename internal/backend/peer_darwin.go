package backend

import "syscall"

func peerPID(fd int) (int, error) {
	// Darwin <sys/un.h>: SOL_LOCAL, LOCAL_PEERPID.
	return syscall.GetsockoptInt(fd, 0, 2)
}
