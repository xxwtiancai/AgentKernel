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
	Receipt        *receipt `json:"receipt,omitempty"`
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
	return decodeConfig(b)
}

func decodeConfig(b []byte) (Config, error) {
	var cfg Config
	if json.Unmarshal(b, &cfg) != nil || cfg.Slots < 1 || cfg.Slots > 32 ||
		(cfg.Shell != "zsh" && cfg.Shell != "bash" && cfg.Shell != "none") {
		return Config{}, errors.New("invalid AgentKernel auto configuration")
	}
	return cfg, nil
}

// Managed blocks own the separator before them. Keep one newline if
// removing it would join an unterminated original line to a later edit.
func joinLines(left, right string) string {
	if left != "" && right != "" && !strings.HasSuffix(left, "\n") && !strings.HasPrefix(right, "\n") {
		return left + "\n" + right
	}
	return left + right
}

func editZshProfile(before []byte, install bool) ([]byte, error) {
	clean := before
	if left, right, found := strings.Cut(string(before), activation); found {
		clean = []byte(joinLines(left, right))
	}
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

// Never trust paths read from a previous installation as write targets.
// Require the same configuration roots before changing or removing hooks.
func (c *Config) locations() error {
	if c.Shell == "none" {
		if c.ClaudeSettings != "" || c.CodexConfig != "" || c.Receipt != nil && len(c.Receipt.Profiles) > 0 {
			return errors.New("unexpected startup settings in a hook-free installation")
		}
		return nil
	}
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
		origin, managed := cfg.Receipt.Profiles[path]
		if !install && !managed {
			return nil
		}
		e, err := snapshot(path)
		if err != nil {
			return err
		}
		// If a user has replaced the original file and we need to add our
		// entry again, record the new file's provenance. A no-op reinstall
		// keeps the original record below by returning before assignment.
		if install {
			origin = profileOrigin{Created: e.before == nil}
		}
		if path == cfg.ClaudeSettings {
			e.after, err = patchClaude(e.before, install, &origin)
		} else {
			e.after, err = patch(e.before, install)
		}
		if err != nil {
			return fmt.Errorf("%s: %w", path, err)
		}
		if bytes.Equal(e.before, e.after) {
			return nil
		}
		if install {
			cfg.Receipt.Profiles[path] = origin
		} else if origin.Created && (len(e.after) == 0 ||
			(path == cfg.ClaudeSettings && bytes.Equal(e.after, []byte("{}\n")))) {
			e.after = nil
		} else if e.after == nil {
			e.after = []byte{}
		}
		edits = append(edits, e)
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
	if err := plan(cfg.ClaudeSettings, nil); err != nil {
		return nil, err
	}
	return edits, nil
}

// Install keeps the first install's ownership information across upgrades.
// The receipt contains no copies of user settings.
func Install(shell string, slots int) (Config, error) {
	return install(shell, slots, false)
}

// InstallDefault applies the suggested ceiling to a fresh install only.
func InstallDefault(shell string, slots int) (Config, error) {
	return install(shell, slots, true)
}

func install(shell string, slots int, preserve bool) (Config, error) {
	cfg := Config{Shell: shell, Slots: slots}
	if slots < 1 || slots > 32 {
		return cfg, errors.New("use 1 to 32 slots")
	}
	if shell != "zsh" && shell != "bash" && shell != "none" {
		return cfg, errors.New("use --shell zsh or --shell bash")
	}
	if err := cfg.locations(); err != nil {
		return cfg, err
	}
	cfg.Tools = availableTools()
	if len(cfg.Tools) == 0 && shell != "none" {
		return cfg, errors.New("no supported build or test tools found on PATH")
	}
	return update(cfg, true, preserve, nil)
}

func availableTools() []string {
	var tools []string
	for _, tool := range Tools() {
		if _, err := exec.LookPath(tool); err == nil {
			tools = append(tools, tool)
		}
	}
	return tools
}

func Uninstall() error {
	_, err := update(Config{}, false, false, nil)
	return err
}
