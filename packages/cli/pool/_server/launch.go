package main

import (
	"os"
	"os/exec"
	"runtime"
	"syscall"

	"github.com/shreeve/ripsaw/internal/cgroup"
	"github.com/shreeve/ripsaw/internal/meter"
	"github.com/shreeve/ripsaw/internal/pool"
	"github.com/shreeve/ripsaw/internal/pressure"
)

// Linux uses the original cgroup-aware launcher. Never fall back after a
// native spawn attempt: its success must never lead to a duplicate exec.
var nativeSpawn func(*exec.Cmd, []*os.File) (int, error)

func (s *server) launch(c *client, cmd *exec.Cmd, t *pool.Task, hardMax int64) (*cgroup.Attempt, int, error) {
	if c.argv != nil && s.cfg.akSpawn && nativeSpawn != nil && !s.groups.Enabled() && hardMax == 0 && !t.Away {
		pid, err := nativeSpawn(cmd, c.files)
		return nil, pid, err
	}
	group, err := s.groups.Start(cmd, t.Job.Project, t.Job.Weight, hardMax)
	if err != nil {
		return nil, 0, err
	}
	pid := cmd.Process.Pid
	// As in upstream, the owner's wait4 loop is the sole reaper.
	cmd.Process.Release()
	return group, pid, nil
}

func launchCritical(c *client) bool {
	return c.argv != nil && runtime.GOOS == "darwin" && meter.ReadPressure().State == pressure.Critical
}

// The server has not reaped this PID yet. Only lower the scheduling priority
// of a new managed child, never change a parent or a running unrelated process.
func lowerPriority(pid, delta int) bool {
	if delta <= 0 || pid <= 0 {
		return false
	}
	n, err := syscall.Getpriority(syscall.PRIO_PROCESS, pid)
	if err != nil {
		return false
	}
	if runtime.GOOS == "linux" {
		// The kernel returns 20 - nice through the raw Linux syscall.
		n = 20 - n
	}
	if n < -20 || n >= 19 {
		return false
	}
	return syscall.Setpriority(syscall.PRIO_PROCESS, pid, min(n+delta, 19)) == nil
}
