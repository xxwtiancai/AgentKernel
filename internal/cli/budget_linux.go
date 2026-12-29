package cli

import (
	"os"
	"strconv"
	"strings"
)

func readFields(path string) []string {
	data, _ := os.ReadFile(path)
	return strings.Fields(string(data))
}

func number(s string) uint64 {
	n, _ := strconv.ParseUint(s, 10, 64)
	return n
}

func hostCapacity(cpus int) capacity {
	c := capacity{cpus: cpus}
	mem := readFields("/proc/meminfo")
	for i := 1; i < len(mem); i++ {
		if mem[i-1] == "MemAvailable:" {
			c.available = number(mem[i]) << 10
			break
		}
	}
	const group = "/sys/fs/cgroup/"
	if v := readFields(group + "cpu.max"); len(v) == 2 {
		if q, p := number(v[0]), number(v[1]); q > 0 && p > 0 {
			c.cpus = min(c.cpus, max(1, int(q/p)))
		}
	}
	if v := readFields(group + "memory.max"); len(v) == 1 && number(v[0]) > 0 {
		if used := readFields(group + "memory.current"); len(used) == 1 {
			total := number(v[0])
			left := total - min(total, number(used[0]))
			c.memoryLow = left < total/10 || left < 256<<20
		}
	}
	if load := readFields("/proc/loadavg"); len(load) > 0 {
		avg, _ := strconv.ParseFloat(load[0], 64)
		c.cpuBusy = avg > 2*float64(cpus)
	}
	c.warning = c.available > 0 && c.available < 1024<<20
	return c
}
