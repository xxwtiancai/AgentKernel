package cli

import (
	"encoding/binary"
	"syscall"
)

func hostCapacity(cpus int) capacity {
	c := capacity{cpus: cpus}
	if level, err := syscall.SysctlUint32("kern.memorystatus_vm_pressure_level"); err == nil {
		c.memoryLow = level >= 4
		c.warning = level == 2
	}
	// Darwin loadavg contains three 32-bit fixed-point samples and a
	// naturally aligned long scale. Sysctl can strip a trailing zero.
	if raw, err := syscall.Sysctl("vm.loadavg"); err == nil && (len(raw) == 23 || len(raw) == 24) {
		var buf [24]byte
		copy(buf[:], raw)
		scale := binary.NativeEndian.Uint64(buf[16:])
		load := binary.NativeEndian.Uint32(buf[:4])
		c.cpuBusy = scale > 0 && float64(load)/float64(scale) > 2*float64(cpus)
	}
	return c
}
