// AgentKernel extensions to the stock Ripsaw v0.5.7 foreground server.
package main

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/shreeve/ripsaw/internal/identity"
)

func (s *server) profileName() string {
	switch {
	case !s.cfg.hostIdle:
		return "budget"
	case !s.cfg.akBurst:
		return "strict"
	default:
		return "balanced"
	}
}

// The descriptor and resource checks in client.receive still apply. The
// executable and argv live only on the attached client, not in the request
// fields exported to observers or the persistent history.
func (c *client) parseAttached() error {
	bad := errors.New("invalid AgentKernel launch")
	spec := c.Spec
	tag, ok := identity.Parse(spec.Name)
	if !ok || !tag.Matches(spec.Label) || tag.GroupBy == "lock" || tag.Mode == "jobserver" || tag.Interactive != c.Interactive ||
		!c.Receipt || !c.Notices || c.Detach || c.Progress || c.Path != "" || c.Args != nil ||
		spec.Count != 1 || spec.Weight != 1 || spec.Retries != 0 || spec.MaxLabel != 0 || spec.Max != 0 ||
		spec.Solo || spec.After != nil || c.MemoryMax != 0 || spec.MemoryPinned != (spec.MemoryNeed != 0) ||
		c.Affinity != "" || c.Reserve != "" || c.IndexBase != 0 || c.CountTotal != 0 || c.OkExit != nil ||
		strings.IndexByte(c.Dir, 0) >= 0 || !attachedEnv(c.Env, tag.ID) {
		return bad
	}
	path, args, found := strings.Cut(string(c.Payload), "\x00")
	if !found || !filepath.IsAbs(path) || args == "" || args[0] == 0 {
		return bad
	}
	c.executable, c.argv = path, strings.Split(args, "\x00")
	c.Payload = nil
	c.Op, c.Path, c.Args = "run", "ak", []string{"ak", "_exec"}
	c.Spec.AKManaged = true
	if tag.GroupBy == "session" {
		c.Spec.AKRoot = tag.Session
	}
	return nil
}

func (s *server) prepareAK(c *client) error {
	if c.Interactive && !s.cfg.akInteractive {
		return errors.New("interactive preference not enabled by pool operator")
	}
	// Existing Cargo jobservers still need their client and any inherited
	// descriptors. Give recognized helper launches the same accounting.
	if c.argv == nil && (c.Spec.Count != 1 || c.Detach || !slices.Contains(c.Env, "AK_ACTIVE=1")) {
		return nil
	}
	tag, ok := identity.Parse(c.Spec.Name)
	if !ok || !tag.Matches(c.Spec.Label) || !slices.Contains(c.Env, "AK_REQUEST_ID="+tag.ID) {
		return nil
	}
	c.Spec.AKManaged = true
	c.Spec.AKInteractive = c.Interactive
	if tag.GroupBy == "session" {
		// Keep the stable job label. Only the service account is shared
		// at the project level, then split by root within that project.
		c.Spec.Project = "ak-" + tag.Project
		c.Spec.AKRoot = tag.Session
	}
	return nil
}

// Lightweight read for the submission preflight. Never walk the queue or
// serialize other requests in response to a new command.
func (s *server) preflight() *snapshot {
	return &snapshot{
		PoolVersion: "akpool-v1", Running: true, PID: os.Getpid(), PoolStartedMS: s.began.UnixMilli(),
		Budget: s.pool.Budget, Pressure: s.pool.Guarded(), DiskReserve: s.cfg.diskReserve,
		AKProfile: s.profileName(), AKInteractive: s.cfg.akInteractive,
	}
}

// Do not let duplicate keys change identity between validation and exec.
// Go and native process launchers handle duplicate variables differently.
func attachedEnv(env []string, id string) bool {
	active, request := false, false
	for _, v := range env {
		k, val, found := strings.Cut(v, "=")
		if !found || k == "" || strings.IndexByte(v, 0) >= 0 {
			return false
		}
		switch k {
		case "AK_ACTIVE":
			if active || val != "1" {
				return false
			}
			active = true
		case "AK_REQUEST_ID":
			if request || val != id {
				return false
			}
			request = true
		}
	}
	return active && request
}
