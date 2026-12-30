package cli

import (
	"crypto/rand"
	"errors"
	"flag"
	"fmt"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"slices"

	"agentkernel/packages/cli/internal/autorun"
)

const connectUsage = `Usage: ak connect [--dry-run] [--shell zsh|bash | --no-hooks] [agent ...]
       ak disconnect [agent ...]

Detect codex, claude, gemini, opencode, copilot and cursor-agent on PATH,
or name the CLIs to add. New Bash or Zsh terminals use their usual commands.
Updates .bashrc or .zshrc and, when needed, the Zsh login profile.
--no-hooks creates only private launchers for an IDE's Command field.
Use ak auto status --json for the launcher paths. Disconnect removes
launchers, keeping the local queue. ak auto uninstall removes both.
`

func connect(action string, args []string) int {
	f := flag.NewFlagSet("ak "+action, flag.ContinueOnError)
	f.Usage = func() { fmt.Fprint(f.Output(), connectUsage) }
	var change autorun.Change
	var private, preview bool
	if action == "connect" {
		f.StringVar(&change.Shell, "shell", "", "zsh or bash")
		f.BoolVar(&private, "no-hooks", false, "only create private launchers")
		f.BoolVar(&preview, "dry-run", false, "preview discovery without writing files")
	}
	if err := f.Parse(args); err != nil {
		return flagExit(err)
	}
	if private && change.Shell != "" || change.Shell != "" && change.Shell != "bash" && change.Shell != "zsh" {
		return fail(2, errors.New(connectUsage))
	}
	if private {
		change.Shell = "none"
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
	if action == "disconnect" {
		change.Remove = f.Args()
	} else {
		names := f.Args()
		if len(names) == 0 {
			names = []string{"codex", "claude", "gemini", "opencode", "copilot", "cursor-agent"}
		}
		change.Add = make(map[string]string)
		for _, name := range names {
			if !autorun.ValidAgent(name) {
				return fail(1, fmt.Errorf("invalid or reserved agent name %q", name))
			}
			path, err := exec.LookPath(name)
			if err != nil && f.NArg() == 0 && errors.Is(err, exec.ErrNotFound) {
				continue
			}
			if err != nil {
				return fail(1, err)
			}
			if !filepath.IsAbs(path) || isLauncher(root, path) {
				return fail(1, fmt.Errorf("expected an external %s on an absolute PATH", name))
			}
			change.Add[name] = path
		}
		if len(change.Add) == 0 {
			return fail(1, errors.New("no known agent on PATH, try ak connect your-cli"))
		}
		if preview {
			for _, name := range slices.Sorted(maps.Keys(change.Add)) {
				fmt.Printf("%s -> %s\n", name, change.Add[name])
			}
			return 0
		}
	}
	cfg, err := autorun.Configure(change, defaultSlots())
	if err != nil {
		return fail(1, err)
	}
	links, err := autorun.Connected(root, cfg)
	if err != nil {
		return fail(1, err)
	}
	if len(links.Targets) == 0 {
		fmt.Println("Disconnected all launchers. Local queue retained. Use ak auto uninstall to remove it.")
	} else {
		printLaunchers(root, links)
		fmt.Println("Restart the affected terminals or use a launcher path as the agent command.")
	}
	return 0
}

func printLaunchers(root string, c autorun.Connections) {
	if len(c.Targets) == 0 {
		return
	}
	fmt.Printf("Connected agents (%s)\n", c.Shell)
	paths := c.Paths(root)
	for _, name := range slices.Sorted(maps.Keys(paths)) {
		fmt.Printf("  %s  %s\n", name, paths[name])
	}
}

// Reject aliases of private programs even if PATH contained a differently
// named symlink to the launchers directory.
func isLauncher(root, path string) bool {
	actual, err := filepath.EvalSymlinks(path)
	if err != nil {
		return true
	}
	if resolved, err := filepath.EvalSymlinks(root); err == nil {
		root = resolved
	}
	rel, err := filepath.Rel(root, actual)
	return err != nil || filepath.IsLocal(rel)
}

func launchConnected(args []string) int {
	if len(args) == 0 || !autorun.ValidAgent(args[0]) {
		return fail(2, errors.New("expected a connected agent name"))
	}
	root, err := autorun.Root()
	if err != nil {
		return fail(1, err)
	}
	cfg, err := autorun.Load(root)
	if err != nil {
		return localSetupError(err)
	}
	c, err := autorun.Connected(root, cfg)
	if err != nil {
		return fail(1, err)
	}
	target := c.Targets[args[0]]
	if target == "" || isLauncher(root, target) {
		return fail(1, fmt.Errorf("missing or recursive target, run ak connect %s", args[0]))
	}
	argv := append([]string{target}, args[1:]...)
	if os.Getenv("AK_AUTO") == "0" || os.Getenv("AK_AUTO_ACTIVE") != "" ||
		os.Getenv("AK_ACTIVE") == "1" || os.Getenv("RIPSAW_ACTIVE") == "1" {
		if err := stripDirectory(filepath.Join(root, "launchers")); err != nil {
			return fail(1, err)
		}
		return execute(argv)
	}
	session := os.Getenv("AK_AGENT_SESSION")
	if session == "" {
		session = rand.Text()
	}
	prefix := []string{"--session", session, "--"}
	return localCommand("agent", append(prefix, argv...))
}
