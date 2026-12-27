// Package autorun provides opt-in, agent-scoped command interception.
// It never changes system tools or the agents' permission settings.
package autorun

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

const marker = "# >>> AgentKernel auto >>>"
const activation = `
# >>> AgentKernel auto >>>
if [ -n "${CODEX_THREAD_ID:-}${CODEX_SESSION_ID:-}" ] &&
   [ "${AK_AUTO:-1}" != 0 ] && [ -z "${AK_AUTO_ACTIVE:-}${AK_ACTIVE:-}${RIPSAW_ACTIVE:-}" ] &&
   [ -f "$HOME/.local/share/agentkernel/auto/enabled.json" ]; then
    case "$PATH" in
        "$HOME/.local/share/agentkernel/auto/shims:"*) ;;
        *) export PATH="$HOME/.local/share/agentkernel/auto/shims:$PATH" ;;
    esac
fi
# <<< AgentKernel auto <<<
`

type Config struct {
	Shell          string   `json:"shell"`
	Slots          int      `json:"slots"`
	Tools          []string `json:"tools"`
	ClaudeSettings string   `json:"claude_settings"`
	CodexConfig    string   `json:"codex_config,omitempty"`
}

func Root() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil || !filepath.IsAbs(home) || strings.ContainsAny(home, ":\r\n") {
		return "", errors.New("auto needs an absolute home directory without colons or newlines")
	}
	return filepath.Join(home, ".local/share/agentkernel/auto"), nil
}

func Load(root string) (Config, error) {
	var cfg Config
	b, err := os.ReadFile(filepath.Join(root, "enabled.json"))
	if err != nil {
		return cfg, err
	}
	if json.Unmarshal(b, &cfg) != nil || cfg.Slots < 1 || cfg.Slots > 32 ||
		(cfg.Shell != "zsh" && cfg.Shell != "bash") {
		return Config{}, errors.New("invalid AgentKernel auto configuration")
	}
	return cfg, nil
}

func editZshProfile(before []byte, install bool) ([]byte, error) {
	clean := bytes.Replace(before, []byte(activation), nil, 1)
	if bytes.Contains(clean, []byte(marker)) || bytes.Contains(clean, []byte("# <<< AgentKernel auto <<<")) {
		return nil, errors.New("edited or duplicate AgentKernel block, leaving it intact")
	}
	if !install {
		return clean, nil
	}
	if !bytes.Equal(before, clean) {
		return before, nil
	}
	return append(clean, activation...), nil
}

func atomicWrite(path string, content []byte, mode os.FileMode) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".agentkernel-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(content)
	if err = errors.Join(err, f.Chmod(mode), f.Close()); err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

type edit struct {
	path          string
	before, after []byte
	mode          os.FileMode
}

// Never trust paths read from a previous installation as write targets.
// Require the same configuration roots before changing or removing hooks.
func (c *Config) locations() error {
	claude, err := claudeSettingsPath()
	if err != nil {
		return err
	}
	var codex string
	if c.Shell == "bash" {
		codex, err = codexConfigPath()
		if err != nil {
			return err
		}
	}
	if c.ClaudeSettings != "" && (c.ClaudeSettings != claude || c.CodexConfig != codex) {
		return errors.New("use the same CLAUDE_CONFIG_DIR and CODEX_HOME as the original installation")
	}
	c.ClaudeSettings, c.CodexConfig = claude, codex
	return nil
}

func planProfiles(cfg Config, install bool) ([]edit, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	var edits []edit
	plan := func(path string, patch func([]byte, bool) ([]byte, error)) error {
		mode := os.FileMode(0600)
		var before []byte
		info, err := os.Lstat(path)
		if err == nil {
			if !info.Mode().IsRegular() || info.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
				return fmt.Errorf("refusing to replace unowned or linked profile %s", path)
			}
			mode = info.Mode().Perm()
			before, err = os.ReadFile(path)
		}
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		after, err := patch(before, install)
		if err != nil {
			return fmt.Errorf("%s: %w", path, err)
		}
		if !bytes.Equal(before, after) {
			edits = append(edits, edit{path, before, after, mode})
		}
		return nil
	}
	switch cfg.Shell {
	case "zsh":
		if dot := os.Getenv("ZDOTDIR"); dot != "" && filepath.Clean(dot) != filepath.Clean(home) {
			return nil, errors.New("custom ZDOTDIR detected, cannot safely select zsh profiles")
		}
		for _, name := range []string{".zshenv", ".zprofile"} {
			if err := plan(filepath.Join(home, name), editZshProfile); err != nil {
				return nil, err
			}
		}
	case "bash":
		if err := plan(cfg.CodexConfig, editBashConfig); err != nil {
			return nil, err
		}
	default:
		return nil, errors.New("use --shell zsh or --shell bash")
	}
	if err := plan(cfg.ClaudeSettings, editClaudeSettings); err != nil {
		return nil, err
	}
	return edits, nil
}

func apply(edits []edit) error {
	for i, e := range edits {
		err := os.MkdirAll(filepath.Dir(e.path), 0700)
		if err == nil {
			var latest []byte
			latest, err = os.ReadFile(e.path)
			if e.before == nil && errors.Is(err, os.ErrNotExist) {
				err = nil
			}
			if err == nil && !bytes.Equal(latest, e.before) {
				err = fmt.Errorf("%s changed during installation", e.path)
			}
		}
		if err == nil {
			err = atomicWrite(e.path, e.after, e.mode)
		}
		if err != nil {
			for _, prior := range edits[:i] {
				latest, readErr := os.ReadFile(prior.path)
				if readErr != nil || !bytes.Equal(latest, prior.after) {
					err = errors.Join(err, fmt.Errorf("preserving later edits to %s", prior.path))
					continue
				}
				if prior.before == nil {
					err = errors.Join(err, os.Remove(prior.path))
				} else {
					err = errors.Join(err, atomicWrite(prior.path, prior.before, prior.mode))
				}
			}
			return err
		}
	}
	return nil
}

func privateDir(path string) error {
	if err := os.MkdirAll(path, 0700); err != nil {
		return err
	}
	info, err := os.Lstat(path)
	if err != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 || info.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
		return fmt.Errorf("expected a private directory owned by you at %s", path)
	}
	return nil
}

// Copy the client out of the checkout. Switching branches or running an
// untrusted repository's build must never change what the shell executes.
func Install(shell string, slots int) (Config, error) {
	cfg := Config{Shell: shell, Slots: slots}
	if slots < 1 || slots > 32 {
		return cfg, errors.New("use 1 to 32 slots")
	}
	root, err := Root()
	if err != nil {
		return cfg, err
	}
	if err := cfg.locations(); err != nil {
		return cfg, err
	}
	edits, err := planProfiles(cfg, true)
	if err != nil {
		return cfg, err
	}
	if old, err := Load(root); err == nil {
		if old.Shell != shell {
			return cfg, errors.New("uninstall the current shell integration before changing shells")
		}
		if err := old.locations(); err != nil {
			return cfg, err
		}
	} else if err != nil && !errors.Is(err, os.ErrNotExist) {
		return cfg, err
	}
	dir := filepath.Join(root, "shims")
	for _, path := range []string{root, dir} {
		if err := privateDir(path); err != nil {
			return cfg, err
		}
	}
	if shell == "bash" {
		if err := atomicWrite(filepath.Join(root, "bash-env.sh"), []byte(activation), 0600); err != nil {
			return cfg, err
		}
	}
	self, err := os.Executable()
	if err != nil {
		return cfg, err
	}
	b, err := os.ReadFile(self)
	if err != nil {
		return cfg, err
	}
	if err = atomicWrite(filepath.Join(root, "ak"), b, 0700); err != nil {
		return cfg, err
	}
	for i := range slots {
		f, err := os.OpenFile(filepath.Join(root, fmt.Sprintf("slot-%d", i)), os.O_CREATE|os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0600)
		if err != nil {
			return cfg, err
		}
		if err = f.Close(); err != nil {
			return cfg, err
		}
	}
	if _, err := Busy(root, slots); err != nil {
		return cfg, err
	}
	for _, tool := range Tools() {
		path := filepath.Join(dir, tool)
		if _, err := exec.LookPath(tool); err != nil {
			continue
		}
		// Resolve the real executable at invocation time, so switching a
		// language toolchain doesn't pin the previous tool's absolute path.
		shim := "#!/bin/sh\nexec \"${0%/*}/../ak\" _auto " + tool + " \"$@\"\n"
		if err = atomicWrite(path, []byte(shim), 0700); err != nil {
			return cfg, err
		}
		cfg.Tools = append(cfg.Tools, tool)
	}
	if len(cfg.Tools) == 0 {
		return cfg, errors.New("no supported build or test tools found on PATH")
	}
	data, err := json.Marshal(cfg)
	if err != nil {
		return cfg, err
	}
	path := filepath.Join(root, "enabled.json")
	before, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return cfg, err
	}
	return cfg, apply(append(edits, edit{path, before, append(data, '\n'), 0600}))
}

func Uninstall() error {
	root, err := Root()
	if err != nil {
		return err
	}
	cfg, err := Load(root)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if err := cfg.locations(); err != nil {
		return err
	}
	edits, err := planProfiles(cfg, false)
	if err != nil {
		return err
	}
	if err = apply(edits); err != nil {
		return err
	}
	// Keep slot inodes stable for jobs still running at uninstall. Existing
	// shell command caches must also be able to reach the original tools.
	return os.Remove(filepath.Join(root, "enabled.json"))
}
