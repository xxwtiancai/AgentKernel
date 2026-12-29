package cli

import (
	"os"
	"path/filepath"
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
	membership, _ := os.ReadFile("/proc/self/cgroup")
	c.constrain("/sys/fs/cgroup", string(membership))
	if load := readFields("/proc/loadavg"); len(load) > 0 {
		avg, _ := strconv.ParseFloat(load[0], 64)
		c.cpuBusy = avg > 2*float64(c.cpus)
	}
	c.warning = c.warning || c.available > 0 && c.available < 1024<<20
	return c
}

// A group may be unlimited while a parent enforces a quota. Restrict
// lookups to the unified hierarchy, including in a cgroup namespace.
func (c *capacity) constrain(root, membership string) {
	path := root
	for _, line := range strings.Split(membership, "\n") {
		if group, ok := strings.CutPrefix(line, "0::/"); ok {
			path = filepath.Join(root, filepath.Clean("/"+group))
			break
		}
	}
	for {
		if v := readFields(filepath.Join(path, "cpu.max")); len(v) == 2 {
			if q, p := number(v[0]), number(v[1]); q > 0 && p > 0 {
				c.cpus = min(c.cpus, max(1, int(q/p)))
			}
		}
		if v := readFields(filepath.Join(path, "memory.max")); len(v) == 1 && number(v[0]) > 0 {
			if used := readFields(filepath.Join(path, "memory.current")); len(used) == 1 {
				total := number(v[0])
				left := total - min(total, number(used[0]))
				c.memoryLow = c.memoryLow || left < total/10 || left < 256<<20
				c.warning = c.warning || left < total/5 || left < 512<<20
			}
		}
		if path == root {
			return
		}
		path = filepath.Dir(path)
	}
}
