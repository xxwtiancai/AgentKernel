package cli

import (
	"errors"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"

	"agentkernel/packages/cli/internal/autorun"
)

const autoUsage = `Usage: ak auto install [--slots N] [--shell zsh|bash | --no-hooks]
       ak auto status [--json]
       ak auto uninstall

Install once from a regular terminal, then restart Codex or Claude Code.
Use --no-hooks for ak agent and ak exec without editing shell or agent settings.
Otherwise installation edits the user's shell or Codex settings and adds one
Claude Code startup hook. Supported builds keep their sandbox. No server needed.
Run ak auto status for the tool list. Ordinary terminals stay outside the queue.
Fresh installs use 3 slots on 4+ CPUs and 2 otherwise. Upgrades keep the limit.
Use AK_AUTO=fixed for the ceiling without pressure control or session turns.
Set AK_AUTO=0 to bypass, or AK_AUTO_TRACE=1 to report routing on stderr.
Use AK_AUTO=pool with AK_TRUST_POOL=1 only for identically trusted callers.
`

func auto(args []string) int {
	if len(args) == 0 || args[0] == "--help" || args[0] == "-h" {
		fmt.Print(autoUsage)
		return 0
	}
	if args[0] == "install" {
		f := flag.NewFlagSet("ak auto install", flag.ContinueOnError)
		f.Usage = func() { fmt.Fprint(f.Output(), autoUsage) }
		private := f.Bool("no-hooks", false, "install only private queue files and tool shims")
		slots := f.Int("slots", defaultSlots(), "maximum shared local command slots")
		shell := f.String("shell", filepath.Base(os.Getenv("SHELL")), "agent shell")
		if err := f.Parse(args[1:]); err != nil {
			return flagExit(err)
		}
		if f.NArg() != 0 {
			return fail(2, errors.New(autoUsage))
		}
		if root, err := autorun.Root(); err == nil {
			if err := stripShims(root); err != nil {
				return fail(1, err)
			}
		}
		install := autorun.InstallDefault
		shellSet := false
		f.Visit(func(option *flag.Flag) {
			if option.Name == "shell" {
				shellSet = true
			}
			if option.Name == "slots" {
				install = autorun.Install
			}
		})
		if *private {
			if shellSet {
				return fail(2, errors.New("choose --no-hooks or --shell"))
			}
			*shell = "none"
		}
		cfg, err := install(*shell, *slots)
		if err != nil {
			return fail(1, err)
		}
		if cfg.Shell == "none" {
			fmt.Printf("Private queue ready for ak agent and ak exec. Startup files unchanged.\nLocal slots: %d\nTools: %s\n", cfg.Slots, strings.Join(cfg.Tools, ", "))
			return 0
		}
		fmt.Printf("Installed for Codex (%s) and Claude Code. Restart both agents.\nLocal slots: %d\nTools: %s\n", cfg.Shell, cfg.Slots, strings.Join(cfg.Tools, ", "))
		return 0
	}
	asJSON := len(args) == 2 && args[0] == "status" && args[1] == "--json"
	if len(args) != 1 && !asJSON {
		return fail(2, errors.New(autoUsage))
	}
	switch args[0] {
	case "uninstall":
		if err := autorun.Uninstall(); err != nil {
			return fail(1, err)
		}
		fmt.Println("AgentKernel auto uninstalled. Restart agent shells to clear cached command paths.")
		return 0
	case "status":
		root, err := autorun.Root()
		if err != nil {
			return fail(1, err)
		}
		cfg, err := autorun.Load(root)
		if errors.Is(err, os.ErrNotExist) {
			if asJSON {
				return emit(map[string]bool{"installed": false})
			}
			fmt.Println("AgentKernel auto is not installed.")
			return 0
		}
		if err != nil {
			return fail(1, err)
		}
		busy, err := autorun.Busy(root, cfg.Slots)
		if err != nil {
			return fail(1, err)
		}
		pending, err := autorun.Waiting(root)
		legacy := errors.Is(err, os.ErrNotExist) && (cfg.Receipt == nil || !cfg.Receipt.Adaptive)
		if err != nil && !legacy {
			return fail(1, err)
		}
		links, err := autorun.Connected(root, cfg)
		if err != nil {
			return fail(1, err)
		}
		b := currentBudget(cfg.Slots)
		if asJSON {
			result := map[string]any{
				"installed": true, "shell": cfg.Shell, "tools": append([]string{}, cfg.Tools...),
				"slots": cfg.Slots, "busy": busy, "adaptive": !legacy,
			}
			result["launchers"], result["launcher_shell"] = links.Paths(root), links.Shell
			if !legacy {
				result["waiting"], result["limit"], result["policy"] = pending, b.Limit, b.Reason
				result["workers"], result["max_workers"] = b.Workers, max(b.Workers, b.QuietWorkers)
			}
			return emit(result)
		}
		if cfg.Shell == "none" {
			fmt.Println("Local queue without native agent hooks.")
		} else {
			fmt.Printf("Installed for Codex (%s) and Claude Code\n", cfg.Shell)
		}
		printLaunchers(root, links)
		fmt.Printf("Local slots: %d/%d busy\nTools: %s\n", busy, cfg.Slots, strings.Join(cfg.Tools, ", "))
		if legacy {
			fmt.Println("Legacy fixed installation. Reinstall to enable adaptive scheduling.")
			return 0
		}
		fmt.Printf("Adaptive queue: %d waiting\n", pending)
		fmt.Printf("Adaptive budget: %d slot(s), %d to %d worker(s) per eligible tool, %s\n",
			b.Limit, b.Workers, max(b.Workers, b.QuietWorkers), b.Reason)
		who, _ := agentSession()
		if who == "" && len(links.Targets) > 0 {
			fmt.Println("Use a connected launcher to route its supported tools.")
		} else if who == "" && cfg.Shell == "none" {
			fmt.Println("Use ak agent --session NAME -- agent-cli or ak exec -- command.")
		} else if who == "" {
			fmt.Println("Outside an agent shell. Run builds in a new Codex or Claude Code session to use the queue.")
		} else {
			fmt.Printf("Current agent: %s, shims on PATH: %t\n", who, slices.Contains(filepath.SplitList(os.Getenv("PATH")), filepath.Join(root, "shims")))
		}
		return 0
	default:
		return fail(2, errors.New(autoUsage))
	}
}

func agentSession() (string, string) {
	if id := os.Getenv("AK_AGENT_SESSION"); id != "" {
		return "custom", id
	}
	if id := os.Getenv("CLAUDE_CODE_SESSION_ID"); id != "" || os.Getenv("CLAUDECODE") != "" {
		return "claude", id
	}
	for _, key := range []string{"CODEX_THREAD_ID", "CODEX_SESSION_ID"} {
		if id := os.Getenv(key); id != "" {
			return "codex", id
		}
	}
	return "", ""
}

// Remove all copies of this directory before PATH lookup. A login shell and
// a session hook may both have added it. Never run a shell to interpret argv.
func stripShims(root string) error {
	return stripDirectory(filepath.Join(root, "shims"))
}

func stripDirectory(dir string) error {
	parts := filepath.SplitList(os.Getenv("PATH"))
	left := slices.DeleteFunc(parts, func(p string) bool {
		if filepath.Clean(p) == dir {
			return true
		}
		if filepath.Base(p) != filepath.Base(dir) {
			return false
		}
		info, err := os.Stat(p)
		if err != nil {
			return false
		}
		orig, err := os.Stat(dir)
		return err == nil && os.SameFile(info, orig)
	})
	if len(left) == len(parts) {
		return nil
	}
	return os.Setenv("PATH", strings.Join(left, string(os.PathListSeparator)))
}

func dispatch(args []string) int {
	if len(args) == 0 || !slices.Contains(autorun.Tools(), args[0]) {
		return fail(2, errors.New("expected an installed build tool"))
	}
	self, err := os.Executable()
	if err != nil {
		return fail(1, err)
	}
	root := filepath.Dir(self)
	if err := stripShims(root); err != nil {
		return fail(1, err)
	}
	who, id := agentSession()
	mode := os.Getenv("AK_AUTO")
	path, err := resolve(args[0])
	if err != nil {
		return lookupError(err)
	}
	// Also reject paths that lead back through an alias of a shim.
	if target, err := os.Stat(path); err == nil {
		if shim, err := os.Stat(filepath.Join(root, "shims", args[0])); err == nil && os.SameFile(target, shim) {
			return fail(126, errors.New("recursive AgentKernel shim on PATH"))
		}
	}
	if mode == "0" || who == "" || os.Getenv("AK_AUTO_ACTIVE") != "" || os.Getenv("AK_ACTIVE") == "1" ||
		os.Getenv("RIPSAW_ACTIVE") == "1" || !autorun.Match(args[0], args[1:]) {
		return execute(args)
	}
	lease, err := autorun.Hold(root)
	if errors.Is(err, os.ErrNotExist) {
		return execute(args)
	}
	if err != nil {
		return fail(1, err)
	}
	defer lease.Close()
	cfg, err := autorun.Load(root)
	if errors.Is(err, os.ErrNotExist) {
		return execute(args)
	}
	if err != nil {
		return fail(1, err)
	}
	trace := os.Getenv("AK_AUTO_TRACE") == "1"
	// An old shell can retain the shim directory across uninstall and
	// reinstall. A private queue must not reactivate that shell.
	if cfg.Shell == "none" && who != "custom" || !slices.Contains(cfg.Tools, args[0]) {
		return execute(args)
	}
	if mode == "pool" {
		if os.Getenv("AK_TRUST_POOL") != "1" || boundary() != nil {
			return fail(1, errors.New("auto pool requires equivalent permissions and AK_TRUST_POOL=1 outside a restricted shell, unset AK_AUTO for local slots"))
		}
		prefix := []string{}
		if id != "" {
			prefix = []string{"--session", who + "-" + id, "--group-by", "session"}
		}
		if trace {
			fmt.Fprintf(os.Stderr, "ak auto: agent=%s tool=%s mode=pool\n", who, args[0])
		}
		return run(append(append(prefix, "--"), args...))
	}
	return scheduleLocal(root, cfg.Slots, who, id, path, args, mode == "fixed", os.Getenv("AK_LOCAL_BACKGROUND") == "1")
}

// Both shims and explicit commands enter this path under the same installation lease.
func scheduleLocal(root string, slots int, who, id, path string, args []string, fixed, background bool) int {
	start := time.Now()
	policy, setting := "fixed", ""
	limit, yields := slots, 0
	if fixed {
		slot, err := autorun.Acquire(root, slots)
		if err != nil {
			return fail(1, err)
		}
		defer slot.Close()
	} else {
		grant, err := autorun.Admit(root, slots, who+"\x00"+id, func() autorun.Budget {
			return currentBudget(slots)
		})
		if err != nil {
			return fail(1, err)
		}
		defer grant.Close()
		limit, policy, yields = grant.Limit, grant.Reason, grant.Yields
		if autorun.Match(args[0], args[1:]) {
			setting = workerSetting(args, launchWorkers(args, grant.Budget))
		}
	}
	if os.Getenv("AK_AUTO_TRACE") == "1" {
		tool := args[0]
		if !slices.Contains(autorun.Tools(), tool) {
			tool = "external"
		}
		fmt.Fprintf(os.Stderr, "ak auto: agent=%s tool=%s mode=local waited_ms=%d policy=%s limit=%d yields=%d %s\n",
			who, tool, time.Since(start).Milliseconds(), policy, limit, yields, setting)
	}
	return runLocal(path, args, setting, background)
}

// Hold the lease only in the parent. A build daemon must not retain a slot
// after its launcher exits. The child shares the original process group.
func runLocal(path string, args []string, setting string, background bool) int {
	cmd := exec.Command(path)
	cmd.Args = args
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	cmd.Env = append(os.Environ(), "AK_AUTO_ACTIVE=1")
	if setting != "" {
		cmd.Env = append(cmd.Env, setting)
	}
	signals := make(chan os.Signal, 4)
	signal.Notify(signals, syscall.SIGINT, syscall.SIGTERM, syscall.SIGHUP, syscall.SIGQUIT)
	defer signal.Stop(signals)
	if err := cmd.Start(); err != nil {
		return lookupError(err)
	}
	if background {
		err := backgroundPriority(cmd.Process.Pid)
		if os.Getenv("AK_AUTO_TRACE") == "1" {
			fmt.Fprintf(os.Stderr, "ak priority: background=%t\n", err == nil)
		}
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	for {
		select {
		case s := <-signals:
			_ = cmd.Process.Signal(s)
		case err := <-done:
			if err == nil {
				return 0
			}
			var exit *exec.ExitError
			if !errors.As(err, &exit) {
				return fail(1, err)
			}
			if status, ok := exit.Sys().(syscall.WaitStatus); ok && status.Signaled() {
				return 128 + int(status.Signal())
			}
			return exit.ExitCode()
		}
	}
}
