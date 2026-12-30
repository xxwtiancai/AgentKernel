package cli

import (
	"crypto/rand"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"syscall"

	"agentkernel/packages/cli/internal/adapter"
	"agentkernel/packages/cli/internal/autorun"
)

// agent gives a launcher a scoped PATH. exec admits the actual foreground
// command. Neither route submits commands to a more privileged process.
func localCommand(action string, args []string) int {
	f := flag.NewFlagSet("ak "+action, flag.ContinueOnError)
	f.Usage = func() {
		fmt.Fprintf(f.Output(), "Usage: ak %s [--session KEY] [--background] -- program [args...]\n", action)
		fmt.Fprintln(f.Output(), "Use ak auto install --no-hooks for a private local queue.")
		fmt.Fprintln(f.Output(), "ak agent creates a session key unless --session or AK_SESSION is set. Only supported children queue.")
		fmt.Fprintln(f.Output(), "ak exec queues the command itself. Nested tasks reuse their parent's slot.")
	}
	background := f.Bool("background", os.Getenv("AK_LOCAL_BACKGROUND") == "1", "lower priority of scheduled children")
	session := f.String("session", "", "stable session key")
	*session = os.Getenv("AK_SESSION")
	prefix, argv := args, []string(nil)
	if i := slices.Index(args, "--"); i >= 0 {
		prefix, argv = args[:i], args[i+1:]
	}
	if err := f.Parse(prefix); err != nil {
		return flagExit(err)
	}
	if f.NArg() != 0 || len(argv) == 0 || argv[0] == "" {
		return fail(2, errors.New("expected -- followed by a program"))
	}
	who, id := agentSession()
	explicit := false
	f.Visit(func(option *flag.Flag) {
		if option.Name == "session" {
			explicit = true
		}
	})
	if action == "agent" && !explicit && *session == "" {
		*session = rand.Text()
	}
	if *session != "" || explicit {
		if strings.TrimSpace(*session) == "" {
			return fail(2, errors.New("a session key must be nonempty"))
		}
		who, id = "custom", *session
	} else if who == "" {
		who = "manual"
	}

	root, err := autorun.Root()
	if err != nil {
		return fail(1, err)
	}
	if err := stripShims(root); err != nil {
		return fail(1, err)
	}
	if err := stripDirectory(filepath.Join(root, "launchers")); err != nil {
		return fail(1, err)
	}
	if os.Getenv("AK_AUTO_ACTIVE") != "" || adapter.Inherited(os.Environ()) {
		if action == "agent" {
			return fail(1, errors.New("start an agent outside a managed job"))
		}
		return execute(argv)
	}

	lease, err := autorun.Hold(root)
	if err != nil {
		return localSetupError(err)
	}
	defer lease.Close()
	cfg, err := autorun.Load(root)
	if err != nil {
		return localSetupError(err)
	}
	if cfg.Receipt == nil || !cfg.Receipt.Adaptive {
		return fail(1, errors.New("reinstall with the current client to enable session scheduling"))
	}
	path, err := resolve(argv[0])
	if err != nil {
		return lookupError(err)
	}
	if action == "exec" {
		return scheduleLocal(root, cfg.Slots, who, id, path, argv, false, *background)
	}
	if mode := os.Getenv("AK_AUTO"); mode == "pool" || mode == "0" {
		return fail(1, errors.New("unset AK_AUTO to start a locally scheduled agent"))
	}
	if len(cfg.Tools) == 0 {
		return fail(1, errors.New("no tools detected at install time, use ak exec or reinstall with tools on PATH"))
	}
	search := filepath.Join(root, "shims")
	if original := os.Getenv("PATH"); original != "" {
		search += string(os.PathListSeparator) + original
	}
	if err := os.Setenv("PATH", search); err != nil {
		return fail(1, err)
	}
	if *background {
		err = os.Setenv("AK_LOCAL_BACKGROUND", "1")
	} else {
		err = os.Unsetenv("AK_LOCAL_BACKGROUND")
	}
	if err != nil {
		return fail(1, err)
	}
	// Non-interactive Bash reads BASH_ENV after its login profile. A
	// literal HOME reference avoids interpreting characters in the path.
	if _, set := os.LookupEnv("BASH_ENV"); !set && cfg.Receipt.Files["agent-env.sh"] != "" {
		if err := os.Setenv("BASH_ENV", "$HOME/.local/share/agentkernel/auto/agent-env.sh"); err != nil {
			return fail(1, err)
		}
	}
	if err := os.Setenv("AK_SESSION", id); err != nil {
		return fail(1, err)
	}
	if err := os.Setenv("AK_AGENT_SESSION", id); err != nil {
		return fail(1, err)
	}
	// The close-on-exec lease covers setup only. An idle agent must not
	// hold a slot or prevent uninstall. Each child takes its own lease.
	return fail(126, syscall.Exec(path, argv, os.Environ()))
}

// Only lower priority. The child is still our unreaped process, so its
// PID cannot be reused by an unrelated job. The OS may deny this hint.
func backgroundPriority(pid int) error {
	current, err := syscall.Getpriority(syscall.PRIO_PROCESS, pid)
	if err != nil {
		return err
	}
	if runtime.GOOS == "linux" {
		// Linux's raw syscall encodes nice as 20 minus the value.
		current = 20 - current
	}
	if current >= 8 {
		return nil
	}
	return syscall.Setpriority(syscall.PRIO_PROCESS, pid, 8)
}

func localSetupError(err error) int {
	if errors.Is(err, os.ErrNotExist) {
		err = errors.New("no local queue, run ak auto install --no-hooks first")
	}
	return fail(1, err)
}
