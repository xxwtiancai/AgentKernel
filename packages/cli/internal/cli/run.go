package cli

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"agentkernel/packages/cli/internal/adapter"
	"agentkernel/packages/cli/internal/backend"
	"agentkernel/packages/cli/internal/identity"
)

type options struct {
	project, session, lock, idFile, version, groupBy, transport string
	memory, disk                                                uint64
	timeout                                                     time.Duration
	jobs, workers                                               int
	trust, direct, dryRun, interactive                          bool
}

func (o *options) parse(args []string) ([]string, error) {
	f := flag.NewFlagSet("ak run", flag.ContinueOnError)
	f.Usage = func() {
		fmt.Fprintln(f.Output(), "Usage: ak run [options] -- command [args...]")
		f.PrintDefaults()
	}
	f.BoolVar(&o.interactive, "interactive", false, "request bounded priority on an operator-enabled AgentKernel pool")
	f.StringVar(&o.transport, "transport", "auto", "auto, attached (requires ak serve), or cli (compatibility path)")
	f.BoolVar(&o.trust, "trust-pool", os.Getenv("AK_TRUST_POOL") == "1", "assert caller and pool share permissions (or AK_TRUST_POOL=1)")
	f.BoolVar(&o.direct, "direct", false, "explicitly bypass scheduling and all adaptation")
	f.BoolVar(&o.dryRun, "dry-run", false, "show a sanitized JSON plan without invoking the backend or command")
	f.StringVar(&o.project, "project", "", "stable project key (default AK_PROJECT or local repository root)")
	f.StringVar(&o.session, "session", "", "root session key (default AK_SESSION, otherwise project only)")
	// Keep the values out of PrintDefaults even on malformed invocations.
	o.project, o.session = os.Getenv("AK_PROJECT"), os.Getenv("AK_SESSION")
	f.StringVar(&o.groupBy, "group-by", "project", "map a project or session to each Ripsaw fairness account")
	f.StringVar(&o.idFile, "id-file", "", "create a new private file containing the request ID before submission")
	f.DurationVar(&o.timeout, "timeout", 0, "limit execution time after launch, e.g. 30s")
	var lockCount int
	f.Func("lock", "one shared exclusive resource key, including across projects", func(v string) error {
		lockCount++
		o.lock = v
		return nil
	})
	f.Func("memory", "pinned peak memory estimate, e.g. 2GiB (never a hard limit)", sizeFlag(&o.memory))
	f.Func("disk", "estimated space on the working volume, e.g. 512M", sizeFlag(&o.disk))
	f.Func("cargo-jobs", "authorize a Cargo jobserver cap, including the implicit slot", countFlag(&o.jobs))
	f.Func("workers", "authorize a Playwright worker setting, including over project config", countFlag(&o.workers))
	f.StringVar(&o.version, "tool-version", "", "declared version of the direct tool for opt-in adaptation")
	// Parse only the prefix. Otherwise a string-valued option could consume
	// the separator as its value and turn the next positional into a command.
	prefix, argv := args, []string(nil)
	if i := slices.Index(args, "--"); i >= 0 {
		prefix, argv = args[:i], args[i+1:]
	}
	if err := f.Parse(prefix); err != nil {
		return nil, err
	}
	if f.NArg() != 0 || len(argv) == 0 || argv[0] == "" {
		return nil, failUsage("expected -- followed by a command")
	}
	if lockCount > 1 || lockCount > 0 && strings.TrimSpace(o.lock) == "" {
		return nil, failUsage("supply exactly one nonempty resource key")
	}
	switch o.groupBy {
	case "session":
		if strings.TrimSpace(o.session) == "" || o.lock != "" || o.direct {
			return nil, failUsage("session grouping needs a root session and cannot combine with --lock or --direct")
		}
	case "project":
		if o.lock != "" {
			o.groupBy = "lock"
		}
	default:
		return nil, failUsage("--group-by must be project or session")
	}
	if o.transport != "auto" && o.transport != "cli" && o.transport != "attached" {
		return nil, failUsage("invalid --transport")
	}
	if o.interactive && (o.lock != "" || o.transport == "cli") || o.transport == "attached" && o.lock != "" {
		return nil, failUsage("interactive and attached requests require an unlocked attached command")
	}
	if o.timeout < 0 || o.jobs != 0 && o.workers != 0 {
		return nil, failUsage("invalid timeout or conflicting concurrency options")
	}
	for _, v := range []string{o.project, o.session, o.lock} {
		if len(v) > 4096 || !utf8.ValidString(v) {
			return nil, failUsage("group keys must be UTF-8, up to 4096 bytes")
		}
	}
	if o.direct && (o.needsPool() || o.version != "") {
		return nil, failUsage("--direct cannot apply scheduling options")
	}
	return argv, nil
}

func failUsage(msg string) error {
	err := errors.New(msg)
	fail(2, err)
	return err
}

func (o options) needsPool() bool {
	return o.interactive || (o.transport != "" && o.transport != "auto") || o.groupBy == "session" || o.lock != "" || o.memory > 0 || o.disk > 0 ||
		o.timeout != 0 || o.idFile != "" || o.jobs > 0 || o.workers > 0
}

func countFlag(dest *int) func(string) error {
	return func(raw string) error {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > 65535 {
			return errors.New("expected an integer in 1..65535")
		}
		*dest = n
		return nil
	}
}

func sizeFlag(dest *uint64) func(string) error {
	return func(raw string) error {
		end := 0
		for end < len(raw) && raw[end] >= '0' && raw[end] <= '9' {
			end++
		}
		n, err := strconv.ParseUint(raw[:end], 10, 64)
		shift, ok := map[string]uint{
			"": 0, "B": 0, "K": 10, "KB": 10, "KIB": 10, "M": 20, "MB": 20, "MIB": 20,
			"G": 30, "GB": 30, "GIB": 30, "T": 40, "TB": 40, "TIB": 40,
		}[strings.ToUpper(raw[end:])]
		if !ok || err != nil || n == 0 || n > (1<<50)>>shift {
			return errors.New("expected 1 byte to 1 PiB, with optional binary K/M/G/T suffix")
		}
		*dest = n << shift
		return nil
	}
}

func (o options) plan(argv []string, dir string) (adapter.Decision, error) {
	if o.direct {
		return adapter.Decision{Argv: argv, Tool: "unknown", Mode: "direct", Reason: "explicit_direct"}, nil
	}
	opts := adapter.Options{Env: os.Environ(), Dir: dir, CargoJobs: o.jobs, PlaywrightWorkers: o.workers, Jobserver: true,
		CargoVersion: os.Getenv("AK_CARGO_VERSION"), PlaywrightVersion: os.Getenv("AK_PLAYWRIGHT_VERSION")}
	if o.version != "" {
		opts.CargoVersion, opts.PlaywrightVersion = o.version, o.version
	}
	d, err := adapter.Plan(argv, opts)
	if err == nil && d.Mode == "inherit" && o.needsPool() {
		return d, errors.New("a parent already holds the grant, place resource options on the outermost run")
	}
	if err == nil && d.Mode == "jobserver" && (o.interactive || o.transport == "attached") {
		return d, errors.New("a Cargo jobserver requires the stock client transport")
	}
	return d, err
}

// boundary rejects positive evidence of a restricted caller. No environment
// variable or uid alone proves equivalent sandbox rights. Trust is opt-in.
func boundary() error {
	if os.Getenv("APP_SANDBOX_CONTAINER_ID") != "" || os.Getenv("FLATPAK_ID") != "" ||
		os.Getenv("SANDBOX_RUNTIME") != "" || os.Getenv("CODEX_SANDBOX") != "" || os.Getenv("CODEX_SANDBOX_NETWORK_DISABLED") == "1" {
		return errors.New("restricted caller detected, cannot delegate to a pool outside the sandbox")
	}
	return nil
}

func run(args []string) int {
	var opt options
	argv, err := opt.parse(args)
	if err != nil {
		return flagExit(err)
	}
	dir, err := os.Getwd()
	if err != nil {
		return fail(1, err)
	}
	d, err := opt.plan(argv, dir)
	if err != nil {
		return fail(2, err)
	}
	if opt.dryRun {
		return emit(struct {
			adapter.Decision
			Managed     bool   `json:"managed"`
			Memory      uint64 `json:"memory_need_bytes,omitempty"`
			Disk        uint64 `json:"disk_need_bytes,omitempty"`
			GroupBy     string `json:"group_by"`
			Timeout     string `json:"timeout,omitempty"`
			Transport   string `json:"transport"`
			Interactive bool   `json:"interactive,omitempty"`
		}{d, !opt.direct && d.Mode != "inherit", opt.memory, opt.disk, opt.groupBy, opt.timeout.String(), opt.transport, opt.interactive})
	}
	if opt.direct || d.Mode == "inherit" {
		return execute(argv)
	}
	if !opt.trust {
		return fail(2, errors.New("managed execution needs --trust-pool or AK_TRUST_POOL=1 within the same permission boundary, use --direct to opt out"))
	}
	if err := boundary(); err != nil {
		return fail(1, err)
	}
	client, err := backend.Find()
	if err != nil {
		return fail(1, err)
	}
	status, err := client.Preflight(context.Background())
	if err != nil {
		return fail(1, err)
	}
	if err = status.Compatible(); err != nil {
		return fail(1, err)
	}
	if err = opt.preflight(status, dir); err != nil {
		return fail(1, err)
	}
	if d.Reason == "unsupported_version" {
		fmt.Fprintln(os.Stderr, "ak: tool version absent or unsupported, preserving arguments (see --tool-version)")
	}
	if opt.project == "" {
		opt.project = identity.ProjectRoot(dir)
	}
	tag := identity.New(opt.project, opt.session, d.Tool, d.Mode, max(d.Workers, d.Jobs), opt.groupBy)
	tag.Interactive = opt.interactive
	path, err := resolve(d.Argv[0])
	if err != nil {
		return lookupError(err)
	}
	if opt.idFile != "" {
		if err := writeID(opt.idFile, tag.ID); err != nil {
			return fail(1, err)
		}
	}
	if status.PoolVersion == backend.PoolVersion && opt.transport != "cli" && opt.lock == "" && d.Mode != "jobserver" {
		env, err := managedEnvironment(opt, tag.ID)
		if err != nil {
			return fail(1, err)
		}
		code, err := client.Submit(context.Background(), status, backend.Submission{
			Tag: tag, Label: tag.Label(d.Argv, ""), Dir: dir, Env: env, Payload: payload(path, d.Argv),
			Memory: opt.memory, Disk: opt.disk, Timeout: opt.timeout, Interactive: opt.interactive,
		})
		if err != nil {
			return fail(code, err)
		}
		return code
	}
	self, err := os.Executable()
	if err != nil {
		return fail(1, err)
	}
	if !utf8.ValidString(self) {
		return fail(1, errors.New("the backend requires a UTF-8 helper path"))
	}
	env, err := stageEnvironment(path, d.Argv, opt, tag.ID)
	if err != nil {
		return fail(1, err)
	}
	// Replace the client instead of spawning a second process. Ripsaw now
	// owns the original PID, signals, stdio and disconnect-on-death behavior.
	return fail(126, syscall.Exec(client.Path, opt.backendArgs(client.Path, self, d, tag), env))
}

func (o options) preflight(s backend.Status, dir string) error {
	if o.interactive && (!s.Running || s.PoolVersion != backend.PoolVersion || !s.AllowInteractive) {
		return errors.New("--interactive needs a live ak serve --ak-interactive=true pool")
	}
	if o.transport == "attached" && (!s.Running || s.PoolVersion != backend.PoolVersion) {
		return errors.New("--transport=attached requires a live ak serve pool")
	}
	if !utf8.ValidString(dir) {
		return errors.New("the backend requires a UTF-8 working directory")
	}
	if criticalMemory() || s.Pressure {
		return errors.New("critical memory pressure, no request submitted")
	}
	if o.memory > 0 {
		if ram := physicalMemory(); ram > 0 && o.memory > ram {
			return errors.New("memory estimate exceeds physical memory")
		}
	}
	if o.disk > 0 {
		var fs syscall.Statfs_t
		if err := syscall.Statfs(dir, &fs); err != nil {
			return err
		}
		capacity := uint64(fs.Blocks) * uint64(fs.Bsize)
		if s.DiskReserve > capacity || o.disk > capacity-s.DiskReserve {
			return errors.New("disk estimate plus the explicit reserve exceeds filesystem capacity")
		}
	}
	return nil
}

func (o options) backendArgs(client, self string, d adapter.Decision, tag identity.Tag) []string {
	a := []string{client, "run", "-j", tag.Label(d.Argv, o.lock), "--name", tag.Name()}
	if o.lock != "" {
		a = append(a, "--max-job", "1")
	}
	if o.memory > 0 {
		a = append(a, "--memory-need", strconv.FormatUint(o.memory, 10)+"!")
	}
	if o.disk > 0 {
		a = append(a, "--disk-need", strconv.FormatUint(o.disk, 10))
	}
	if o.timeout > 0 {
		a = append(a, "-t", o.timeout.String())
	}
	a = append(a, d.BackendArgs()...)
	return append(a, "--", self, "_exec")
}

func resolve(name string) (string, error) {
	path, err := exec.LookPath(name)
	if err != nil {
		return "", err
	}
	// Cleaning a symlink followed by ".." can change the executable.
	if filepath.IsAbs(path) {
		return path, nil
	}
	wd, err := os.Getwd()
	if err != nil {
		return "", err
	}
	return wd + "/" + path, nil
}

func lookupError(err error) int {
	if errors.Is(err, exec.ErrNotFound) || errors.Is(err, os.ErrNotExist) || errors.Is(err, syscall.ENOTDIR) {
		return fail(127, err)
	}
	return fail(126, err)
}

func writeID(path, id string) error {
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return fmt.Errorf("create request ID file: %w", err)
	}
	_, err = fmt.Fprintln(f, id)
	return errors.Join(err, f.Close())
}
