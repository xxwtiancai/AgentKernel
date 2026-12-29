package cli

import (
	"os"
	"runtime"
	"strconv"
	"strings"

	"agentkernel/internal/adapter"
	"agentkernel/internal/autorun"
)

// Host signals affect only the next launch. A missing reading never grants
// extra slots and never causes a running process to be killed.
type capacity struct {
	cpus      int
	available uint64
	memoryLow bool
	cpuBusy   bool
	warning   bool
}

func defaultSlots() int {
	if hostCapacity(runtime.NumCPU()).cpus >= 4 {
		return 3
	}
	return 2
}

func budget(c capacity, maximum int) autorun.Budget {
	cores := max(1, c.cpus)
	n := min(cores, maximum)
	reason := "balanced"
	switch {
	case c.memoryLow || c.available > 0 && c.available < 512<<20:
		n, reason = 1, "memory"
	case c.warning:
		n, reason = min(n, 2), "warning"
	case c.cpuBusy || cores == 1:
		// One-minute load can stay high after a build finishes. Do not
		// serialize two independent roots on that historical signal.
		n, reason = min(n, 2), "cpu"
	}
	// Split cores conservatively above two lanes. Round the two-lane
	// share to keep useful parallelism on small machines.
	workers := max(1, cores/n)
	if n == 2 {
		workers = (cores + 1) / 2
	}
	if reason == "cpu" {
		workers = min(workers, 2)
	} else if reason != "balanced" {
		workers = 1
	}
	b := autorun.Budget{Limit: n, Workers: workers, Reason: reason}
	if reason == "balanced" {
		// When no other command is waiting, use the remainder of
		// the split instead of rounding it away.
		b.QuietWorkers = max(workers, (cores+n-1)/n)
	}
	return b
}

func currentBudget(maximum int) autorun.Budget {
	return budget(hostCapacity(runtime.NumCPU()), maximum)
}

// Preserve explicit user settings (including composite tool flags), existing
// jobservers and test concurrency requests. Never parse a shell string.
func workerSetting(args []string, workers int) string {
	if workers < 1 || len(args) < 2 {
		return ""
	}
	switch args[0] {
	case "go":
		if os.Getenv("GOMAXPROCS") != "" || os.Getenv("GOFLAGS") != "" {
			return ""
		}
		for _, arg := range args[1:] {
			name, _, _ := strings.Cut(arg, "=")
			switch strings.TrimLeft(name, "-") {
			case "p", "parallel", "cpu", "test.parallel", "test.cpu", "race", "bench", "test.bench", "fuzz":
				return ""
			}
		}
		return "GOMAXPROCS=" + strconv.Itoa(workers)
	case "cargo":
		dir, err := os.Getwd()
		if err == nil && adapter.LocalCargoLimit(args, dir, os.Environ()) {
			return "CARGO_BUILD_JOBS=" + strconv.Itoa(workers)
		}
	}
	return ""
}
