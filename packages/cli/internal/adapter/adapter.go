// Package adapter plans opt-in concurrency controls for direct tool invocations.
// It never executes a command, interprets a shell string or loads project code.
package adapter

import (
	"errors"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Options describes the caller's actual environment, trusted version information
// and authorized limits. Zero limits disable adaptation. Jobserver means the
// selected backend supports Ripsaw's attached jobserver protocol.
type Options struct {
	Env               []string `json:"-"`
	Dir               string   `json:"-"`
	CargoJobs         int
	PlaywrightWorkers int
	CargoVersion      string
	PlaywrightVersion string
	Jobserver         bool
}

// Decision describes a proposed control, never an observation of actual usage.
// Argv belongs to the caller and must stay out of status and diagnostics.
type Decision struct {
	Argv            []string `json:"-"`
	Tool            string   `json:"tool"`
	Mode            string   `json:"mode"`
	Reason          string   `json:"reason"`
	Jobs            int      `json:"jobs,omitempty"`
	Workers         int      `json:"workers,omitempty"`
	Nested          bool     `json:"nested,omitempty"`
	ParentJobserver bool     `json:"parent_jobserver,omitempty"`
}

// BackendArgs returns flags for the backend, before its argument separator.
func (d Decision) BackendArgs() []string {
	if d.Mode == "jobserver" {
		return []string{"--jobserver", "--jobserver-max", strconv.Itoa(d.Jobs)}
	}
	return nil
}

// Plan keeps the original command intact unless a compatible direct invocation
// has an authorized limit. The inherit mode requires execution in the calling
// process context so inherited descriptors and the parent's grant survive.
func Plan(argv []string, opts Options) (Decision, error) {
	if len(argv) == 0 || argv[0] == "" {
		return Decision{}, errors.New("missing executable")
	}
	for _, arg := range argv {
		if strings.IndexByte(arg, 0) >= 0 {
			return Decision{}, errors.New("NUL in command argument")
		}
	}
	if opts.CargoJobs < 0 || opts.PlaywrightWorkers < 0 {
		return Decision{}, errors.New("concurrency cannot be negative")
	}

	d := Decision{Argv: slices.Clone(argv), Tool: "unknown", Mode: "preserve", Reason: "unsupported_command"}
	switch _, name := filepath.Split(argv[0]); name {
	case "cargo", "playwright":
		d.Tool = name
	}
	env := environment(opts.Env)
	d.Nested, d.ParentJobserver = inherited(env)
	if d.Nested {
		d.Mode, d.Reason = "inherit", "nested"
	} else if d.ParentJobserver {
		d.Mode, d.Reason = "inherit", "parent_jobserver"
	} else if len(argv) >= 2 {
		args := argv[2:]
		if i := slices.Index(args, "--"); i != -1 {
			// Playwright's argument parser can consume "--" as an option
			// value, e.g. --grep -- --workers=1. Avoid guessing whether
			// the following arguments are worker flags or file filters.
			if d.Tool == "playwright" && i > 0 && strings.HasPrefix(args[i-1], "-") && !strings.Contains(args[i-1], "=") {
				d.Reason = "ambiguous_separator"
				return d, nil
			}
			args = args[:i]
		}
		switch {
		case d.Tool == "cargo" && (argv[1] == "build" || argv[1] == "check" || argv[1] == "test"):
			d.planCargo(args, env, opts)
		case d.Tool == "playwright" && argv[1] == "test":
			d.planPlaywright(args, env, opts)
		}
	}
	return d, nil
}

// LocalCargoLimit uses Cargo's native environment setting rather than a
// jobserver. Reuse the conservative CLI and project-configuration checks.
func LocalCargoLimit(argv []string, dir string, entries []string) bool {
	if len(argv) < 2 || argv[0] != "cargo" {
		return false
	}
	switch argv[1] {
	case "build", "check", "test":
	default:
		return false
	}
	env := environment(entries)
	if nested, parent := inherited(env); nested || parent {
		return false
	}
	d := Decision{}
	d.planCargo(argv[2:], env, Options{})
	return d.Reason == "no_limit" && !cargoConfigured(dir, env)
}

func (d *Decision) planCargo(args []string, env map[string]string, opts Options) {
	for _, arg := range args {
		switch {
		case longFlag(arg, "--jobs") || shortFlag(arg, 'j'):
			d.Reason = "explicit_jobs"
			return
		case longFlag(arg, "--config") || shortFlag(arg, 'C') || shortFlag(arg, 'Z'):
			d.Reason = "cargo_config"
			return
		case arg == "--help" || shortFlag(arg, 'h'):
			d.Reason = "informational"
			return
		}
	}
	_, jobsSet := env["CARGO_BUILD_JOBS"]
	switch {
	case jobsSet || makeOverrides(env):
		d.Reason = "cargo_environment"
	case opts.CargoJobs == 0:
		d.Reason = "no_limit"
	case !opts.Jobserver:
		d.Reason = "jobserver_unavailable"
	case !supported(opts.CargoVersion, "cargo ", 90):
		d.Reason = "unsupported_version"
	case cargoConfigured(opts.Dir, env):
		d.Reason = "cargo_config"
	default:
		d.Mode, d.Reason, d.Jobs = "jobserver", "cargo_jobserver", opts.CargoJobs
	}
}

func (d *Decision) planPlaywright(args []string, env map[string]string, opts Options) {
	for _, arg := range args {
		switch {
		case longFlag(arg, "--workers") || shortFlag(arg, 'j'):
			d.Reason = "explicit_workers"
			return
		case longFlag(arg, "--debug") || arg == "--ui" || longFlag(arg, "--ui-host") || longFlag(arg, "--ui-port"):
			d.Reason = "interactive"
			return
		case arg == "--help" || arg == "--list" || shortFlag(arg, 'h'):
			d.Reason = "informational"
			return
		}
	}
	switch {
	case env["PWDEBUG"] != "" && env["PWDEBUG"] != "0":
		d.Reason = "interactive"
	case opts.PlaywrightWorkers == 0:
		d.Reason = "no_limit"
	case !supported(opts.PlaywrightVersion, "Version ", 56):
		d.Reason = "unsupported_version"
	default:
		d.Mode, d.Reason, d.Workers = "workers", "playwright_workers", opts.PlaywrightWorkers
		// Insert immediately after "test". A trailing option may require a
		// value, or a literal "--" may have ended option parsing.
		d.Argv = slices.Insert(d.Argv, 2, "--workers="+strconv.Itoa(d.Workers))
	}
}

func longFlag(arg, name string) bool {
	return arg == name || strings.HasPrefix(arg, name+"=")
}

// Include packed forms such as -qj2 and -xj2. Stop scanning at the first
// value-taking option to avoid treating -pmyjob or -gmatch as flags.
func shortFlag(arg string, flag byte) bool {
	if len(arg) < 2 || arg[0] != '-' || arg[1] == '-' {
		return false
	}
	for i := 1; i < len(arg); i++ {
		if arg[i] == flag {
			return true
		}
		switch arg[i] {
		case 'j', 'p', 'F', 'Z', 'C', 'g', 'G', 'c', 'u', '=':
			return false
		}
	}
	return false
}

var stableVersion = regexp.MustCompile(`^1\.([1-9][0-9]*)\.(0|[1-9][0-9]*)$`)

func supported(version, prefix string, minimum int) bool {
	v := strings.TrimSpace(version)
	if strings.HasPrefix(v, prefix) {
		v = strings.TrimPrefix(v, prefix)
		if prefix == "cargo " && strings.HasSuffix(v, ")") {
			v, _, _ = strings.Cut(v, " (")
		}
	}
	m := stableVersion.FindStringSubmatch(v)
	if m == nil {
		return false
	}
	minor, err := strconv.Atoi(m[1])
	return err == nil && minor >= minimum
}
