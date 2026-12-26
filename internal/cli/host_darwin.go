package cli

import (
	"encoding/binary"
	"syscall"
)

func physicalMemory() uint64 {
	raw, err := syscall.Sysctl("hw.memsize")
	if err != nil || (len(raw) != 7 && len(raw) != 8) {
		return 0
	}
	// Sysctl strips one trailing zero byte even on binary values.
	var buf [8]byte
	copy(buf[:], raw)
	return binary.NativeEndian.Uint64(buf[:])
}

func criticalMemory() bool {
	level, err := syscall.SysctlUint32("kern.memorystatus_vm_pressure_level")
	return err == nil && level >= 4
}
