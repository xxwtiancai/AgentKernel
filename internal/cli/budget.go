package cli

import (
	"fmt"
	"os"
	"runtime"
	"strconv"
	"strings"

	"agentkernel/internal/autorun"
)

// Host signals affect only the next launch. A missing reading never grants
// extra slots and never causes a running process to be killed.
type capacity struct {
	cpus      int
	available uint64
	memoryLow bool
	cpuBusy   bool
}

func budget(c capacity, maximum int) autorun.Budget {
	cores := max(1, c.cpus)
	n := min(cores, maximum)
	reason := "balanced"
	switch {
	case c.memoryLow || c.available > 0 && c.available < 512<<20:
		n, reason = 1, "memory"
	case c.cpuBusy || cores == 1:
		n, reason = 1, "cpu"
	}
	workers := max(1, (cores-1+n-1)/n)
	if reason != "balanced" {
		workers = 1
	}
	return autorun.Budget{Limit: n, Workers: workers, Reason: reason}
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
			case "p", "parallel", "cpu", "test.parallel", "test.cpu", "race":
				return ""
			}
		}
		return "GOMAXPROCS=" + strconv.Itoa(workers)
	case "cargo":
		for _, k := range []string{"CARGO_BUILD_JOBS", "MAKEFLAGS", "CARGO_MAKEFLAGS", "MFLAGS"} {
			if os.Getenv(k) != "" {
				return ""
			}
		}
		for _, arg := range args[1:] {
			if strings.HasPrefix(arg, "-j") || strings.HasPrefix(arg, "--jobs") {
				return ""
			}
		}
		return fmt.Sprintf("CARGO_BUILD_JOBS=%d", workers)
	}
	return ""
}
