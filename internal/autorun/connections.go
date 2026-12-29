package autorun

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// Login shells can reorder PATH after the launcher set it. Reassert
// only the scoped agent's build shims, never in an ordinary terminal.
const agentEnv = `if [ -n "${AK_AGENT_SESSION:-}" ] && [ "${AK_AUTO:-1}" != 0 ] &&
   [ -z "${AK_AUTO_ACTIVE:-}${AK_ACTIVE:-}${RIPSAW_ACTIVE:-}" ] &&
   [ -f "$HOME/.local/share/agentkernel/auto/enabled.json" ]; then
    case "$PATH" in
        "$HOME/.local/share/agentkernel/auto/shims:"*) ;;
        *) export PATH="$HOME/.local/share/agentkernel/auto/shims:$PATH" ;;
    esac
fi
`

// Agent launchers and build shims live in different directories. Only
// launchers belong on an interactive user's PATH.
const launchBlock = `
# >>> AgentKernel launchers >>>
if [ -z "${AK_AGENT_SESSION:-}" ] && [ -f "$HOME/.local/share/agentkernel/auto/agents.json" ]; then
    case ":${PATH:-}:" in
        *":$HOME/.local/share/agentkernel/auto/launchers:"*) ;;
        *) export PATH="$HOME/.local/share/agentkernel/auto/launchers${PATH:+:$PATH}" ;;
    esac
fi
# <<< AgentKernel launchers <<<
`

const loginBlock = `
# >>> AgentKernel login >>>
` + agentEnv + `# <<< AgentKernel login <<<
`

type Connections struct {
	Shell        string            `json:"shell"`
	Created      bool              `json:"created,omitempty"`
	LoginCreated bool              `json:"login_created,omitempty"`
	Targets      map[string]string `json:"targets"`
}

type Change struct {
	Add    map[string]string
	Remove []string
	Shell  string
}

var agentName = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.+-]{0,95}$`)

func ValidAgent(name string) bool {
	switch name {
	case "sh", "bash", "zsh", "fish", "env", "ak", "ripsaw", "ak-pool":
		return false
	}
	return agentName.MatchString(name) && !slices.Contains(Tools(), name)
}

func launcher(name string) []byte {
	return []byte("#!/bin/sh\nexec \"${0%/*}/../ak\" _launch " + name + " \"$@\"\n")
}

func readConnections(root string, receipt *receipt, recovery bool) (Connections, edit, error) {
	var c Connections
	e, err := snapshot(filepath.Join(root, "agents.json"))
	if err != nil {
		return c, e, err
	}
	var recorded string
	if receipt != nil {
		recorded = receipt.Connections
	}
	if e.before == nil && recorded == "" {
		return c, e, nil
	}
	if !recovery && recorded != digest(e.before) {
		return c, e, errors.New("agent registry is missing, modified or unmanaged")
	}
	if json.Unmarshal(e.before, &c) != nil || len(c.Targets) == 0 ||
		(c.Shell != "none" && c.Shell != "zsh" && c.Shell != "bash") {
		return c, e, errors.New("invalid agent registry")
	}
	for name, path := range c.Targets {
		if !ValidAgent(name) || !filepath.IsAbs(path) {
			return c, e, errors.New("invalid agent entry")
		}
	}
	return c, e, nil
}

func Connected(root string, cfg Config) (Connections, error) {
	c, _, err := readConnections(root, cfg.Receipt, false)
	return c, err
}

func (c Connections) Paths(root string) map[string]string {
	paths := make(map[string]string, len(c.Targets))
	for name := range c.Targets {
		paths[name] = filepath.Join(root, "launchers", name)
	}
	return paths
}

// A first connection creates an ordinary private queue. An existing
// installation keeps its ceiling and native profiles under the same lock.
func Configure(change Change, slots int) (Config, error) {
	cfg := Config{Shell: "none", Slots: slots, Tools: availableTools()}
	if change.Add != nil && len(cfg.Tools) == 0 {
		return cfg, errors.New("no supported build tools on PATH")
	}
	return update(cfg, true, true, &change)
}

func profileEdit(c *Connections, enable, owned, login bool) (edit, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return edit{}, err
	}
	if dot := os.Getenv("ZDOTDIR"); enable && c.Shell == "zsh" && dot != "" && filepath.Clean(dot) != filepath.Clean(home) {
		return edit{}, errors.New("custom ZDOTDIR, use connect --no-hooks")
	}
	path := filepath.Join(home, "."+c.Shell+"rc")
	block, label, created := launchBlock, "launchers", &c.Created
	if login {
		path = filepath.Join(home, ".zprofile")
		block, label, created = loginBlock, "login", &c.LoginCreated
	}
	e, err := snapshot(path)
	if err != nil {
		return e, err
	}
	left, right, found := strings.Cut(string(e.before), block)
	if found && !owned {
		return e, fmt.Errorf("unowned launcher block in %s", path)
	}
	clean := joinLines(left, right)
	if strings.Contains(clean, "# >>> AgentKernel "+label+" >>>") || strings.Contains(clean, "# <<< AgentKernel "+label+" <<<") {
		return e, fmt.Errorf("edited or duplicate launcher block in %s", path)
	}
	switch {
	case enable && !found:
		*created = e.before == nil
		e.after = append(bytes.Clone(e.before), block...)
	case !enable && found:
		if clean != "" || !*created {
			e.after = []byte(clean)
		}
	default:
		e.after = e.before
	}
	return e, nil
}

// Plan every change together with the client and lock files. Only a validated
// basename may select a launcher. A saved target is never a write path.
func planConnections(root string, r *receipt, change *Change, install, recovery bool) ([]edit, error) {
	c, registry, err := readConnections(root, r, recovery)
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(root, "launchers")
	if recovery && len(c.Targets) > 0 {
		if r.Files["ak"] == "" {
			return nil, errors.New("cannot recover agent registry without an identified private client")
		}
		r.Dirs[dir] = true
	}
	if change != nil && change.Add != nil {
		// A directory added to PATH must not contain unrelated commands.
		items, err := os.ReadDir(dir)
		if err != nil {
			return nil, err
		}
		for _, item := range items {
			if c.Targets[item.Name()] == "" {
				return nil, fmt.Errorf("unmanaged file in launcher directory: %s", item.Name())
			}
		}
	}
	old := maps.Clone(c.Targets)
	if !install {
		c.Targets = nil
	} else if change.Add != nil {
		if c.Shell == "" {
			c.Shell = change.Shell
			if c.Shell == "" {
				c.Shell = filepath.Base(os.Getenv("SHELL"))
			}
		} else if change.Shell != "" && change.Shell != c.Shell {
			return nil, errors.New("disconnect current launchers before changing shell mode")
		}
		if c.Shell != "zsh" && c.Shell != "bash" && c.Shell != "none" {
			return nil, errors.New("choose --shell zsh, --shell bash or --no-hooks")
		}
		if c.Targets == nil {
			c.Targets = make(map[string]string)
		}
		for name, target := range change.Add {
			if !ValidAgent(name) || !filepath.IsAbs(target) {
				return nil, errors.New("invalid agent entry")
			}
			c.Targets[name] = target
		}
	} else if len(change.Remove) == 0 {
		c.Targets = nil
	} else {
		for _, name := range change.Remove {
			if _, ok := c.Targets[name]; !ok {
				return nil, fmt.Errorf("agent %q is not connected", name)
			}
			delete(c.Targets, name)
		}
	}

	var edits []edit
	all := make(map[string]string)
	maps.Copy(all, old)
	maps.Copy(all, c.Targets)
	for name := range all {
		e, err := snapshot(filepath.Join(root, "launchers", name))
		if err != nil {
			return nil, err
		}
		body := launcher(name)
		if recovery && e.before == nil {
			return nil, fmt.Errorf("missing launcher %s, cannot recover its ownership", name)
		}
		if e.before != nil && (old[name] == "" || !bytes.Equal(e.before, body)) {
			return nil, fmt.Errorf("modified or unmanaged launcher %s", name)
		}
		if c.Targets[name] != "" {
			e.after = body
			if e.before == nil {
				e.mode = 0700
			}
		}
		if !bytes.Equal(e.before, e.after) {
			edits = append(edits, e)
		}
	}
	home, _ := os.UserHomeDir()
	_, nativeZsh := r.Profiles[filepath.Join(home, ".zprofile")]
	for _, login := range []bool{false, true} {
		if c.Shell == "none" || c.Shell == "" || login && (c.Shell != "zsh" || nativeZsh) {
			continue
		}
		e, err := profileEdit(&c, len(c.Targets) > 0, len(old) != 0, login)
		if err != nil {
			return nil, err
		}
		if !bytes.Equal(e.before, e.after) || (e.before == nil) != (e.after == nil) {
			edits = append(edits, e)
		}
	}
	r.Connections = ""
	if len(c.Targets) > 0 {
		registry.after, err = json.Marshal(c)
		if err != nil {
			return nil, err
		}
		r.Connections = digest(registry.after)
	}
	if !bytes.Equal(registry.before, registry.after) {
		edits = append(edits, registry)
	}
	return edits, nil
}
