package cli

import "syscall"

func physicalMemory() uint64 {
	var info syscall.Sysinfo_t
	if syscall.Sysinfo(&info) != nil {
		return 0
	}
	return uint64(info.Totalram) * uint64(info.Unit)
}

// Linux stall and cgroup conditions come from the backend, when observable.
func criticalMemory() bool { return false }
