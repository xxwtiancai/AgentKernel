package autorun

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"syscall"
)

type profileOrigin struct {
	Created      bool `json:"created,omitempty"`
	AddedHooks   bool `json:"added_hooks,omitempty"`
	AddedSession bool `json:"added_session,omitempty"`
}

type receipt struct {
	Connections string                   `json:"connections,omitempty"`
	Adaptive    bool                     `json:"adaptive,omitempty"`
	Profiles    map[string]profileOrigin `json:"profiles"`
	Files       map[string]string        `json:"files"`
	Dirs        map[string]bool          `json:"dirs"`
}

func newReceipt() *receipt {
	return &receipt{
		Profiles: make(map[string]profileOrigin),
		Files:    make(map[string]string),
		Dirs:     make(map[string]bool),
	}
}

// Refuse partial ownership records instead of reporting success and
// discarding the last information needed for a subsequent cleanup.
func (c Config) validateReceipt() error {
	if c.Receipt == nil {
		return nil
	}
	files := c.Receipt.Files
	expected := []string{"ak"}
	if c.Shell == "none" {
		expected = append(expected, "no-hooks")
	} else if files["no-hooks"] != "" {
		return errors.New("conflicting hook mode in installation receipt")
	}
	if c.Receipt.Adaptive || files["sessions"] != "" || files["session-gate"] != "" {
		expected = append(expected, "sessions", "session-gate")
	}
	if c.Shell == "bash" {
		expected = append(expected, "bash-env.sh")
	}
	for i := range c.Slots {
		expected = append(expected, fmt.Sprintf("slot-%d", i))
	}
	for _, tool := range c.Tools {
		expected = append(expected, filepath.Join("shims", tool))
	}
	for _, name := range expected {
		if files[name] == "" {
			return fmt.Errorf("incomplete AgentKernel receipt for %s, leaving settings intact", name)
		}
	}
	return nil
}

// Walk only paths independently derived from HOME and validated settings.
// No path from the receipt is ever passed directly to a filesystem operation.
func directories(root string, cfg Config) []string {
	home, _ := os.UserHomeDir()
	local := filepath.Join(home, ".local")
	paths := []string{local, filepath.Join(local, "share"), filepath.Dir(root), root, filepath.Join(root, "shims")}
	for _, name := range []string{cfg.CodexConfig, cfg.ClaudeSettings} {
		if name == "" {
			continue
		}
		dir := filepath.Dir(name)
		if rel, err := filepath.Rel(home, dir); err == nil && filepath.IsLocal(rel) {
			// Support nested config roots without claiming any directory
			// above HOME, or any pre-existing directory.
			var add []string
			for dir != filepath.Clean(home) {
				add = append(add, dir)
				dir = filepath.Dir(dir)
			}
			for i := len(add) - 1; i >= 0; i-- {
				paths = append(paths, add[i])
			}
		} else {
			paths = append(paths, dir)
		}
	}
	return paths
}

// Rmdir can only remove empty directories. A user file added after install
// keeps its directory and every ancestor alive.
func prune(paths []string, owned map[string]bool) error {
	var result error
	for i := len(paths) - 1; i >= 0; i-- {
		path := paths[i]
		if owned[path] {
			err := syscall.Rmdir(path)
			if err != nil && !errors.Is(err, syscall.ENOENT) && !errors.Is(err, syscall.ENOTEMPTY) && !errors.Is(err, syscall.EEXIST) {
				result = errors.Join(result, &os.PathError{Op: "rmdir", Path: path, Err: err})
			}
		}
	}
	return result
}

func prepare(path string, private, install bool, made map[string]bool) error {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		if !install {
			return nil
		}
		if err := os.Mkdir(path, 0700); err != nil {
			return err
		}
		made[path] = true
		return nil
	}
	if err != nil {
		return err
	}
	if !info.IsDir() || private && (info.Mode().Perm()&0077 != 0 || info.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid())) {
		return fmt.Errorf("unsafe installation or settings directory %s", path)
	}
	return nil
}

func update(cfg Config, install, preserve bool, change *Change) (Config, error) {
	root, err := Root()
	if err != nil {
		return cfg, err
	}
	if change != nil && change.Add != nil {
		// A writable ancestor would let another user replace an entire
		// directory that we are about to advertise on PATH.
		home, _ := os.UserHomeDir()
		for path := filepath.Dir(root); path != filepath.Clean(home); path = filepath.Dir(path) {
			info, err := os.Lstat(path)
			if errors.Is(err, os.ErrNotExist) {
				continue
			}
			if err != nil {
				return cfg, err
			}
			if !info.IsDir() || info.Mode().Perm()&0022 != 0 || info.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
				return cfg, fmt.Errorf("unsafe launcher parent %s", path)
			}
		}
	}
	if change != nil && change.Add == nil {
		if _, err := os.Lstat(filepath.Join(root, "agents.json")); errors.Is(err, os.ErrNotExist) {
			return cfg, errors.New("no agents connected")
		}
	}
	paths := directories(root, cfg)
	made := make(map[string]bool)
	committed := false
	defer func() {
		if !committed {
			_ = prune(paths, made)
		}
	}()
	for _, path := range paths {
		if err := prepare(path, path == root || path == filepath.Join(root, "shims"), install, made); err != nil {
			return cfg, err
		}
	}
	lock, err := lockDirectory(root, syscall.LOCK_EX)
	if !install && errors.Is(err, os.ErrNotExist) {
		return cfg, nil
	}
	if err != nil {
		return cfg, err
	}
	defer lock.Close()

	manifest, err := snapshot(filepath.Join(root, "enabled.json"))
	if err != nil {
		return cfg, err
	}
	var old Config
	if manifest.before != nil {
		old, err = decodeConfig(manifest.before)
		if err != nil {
			return cfg, err
		}
		if err := old.validateReceipt(); err != nil {
			return cfg, err
		}
		if err := old.locations(); err != nil {
			return cfg, err
		}
		if change != nil {
			if old.Receipt == nil || !old.Receipt.Adaptive {
				return cfg, errors.New("upgrade the existing installation before connecting agents")
			}
			tools := cfg.Tools
			cfg = old
			if change.Add != nil {
				cfg.Tools = tools
			}
		}
		if install && preserve {
			cfg.Slots = old.Slots
		}
		if install && old.Shell != cfg.Shell {
			return cfg, errors.New("uninstall the current integration before changing its shell or hook mode")
		}
	}
	if !install {
		cfg = old
	}
	if change != nil && change.Add == nil && manifest.before == nil {
		return cfg, errors.New("missing installation manifest, use ak auto uninstall for recovery")
	}
	cfg.Receipt = old.Receipt
	if cfg.Receipt == nil {
		cfg.Receipt = newReceipt()
	}
	if cfg.Receipt.Profiles == nil || cfg.Receipt.Files == nil || cfg.Receipt.Dirs == nil {
		return cfg, errors.New("incomplete AgentKernel installation receipt")
	}
	for path := range made {
		cfg.Receipt.Dirs[path] = true
	}

	// Older releases have no receipt. Their uninstall removed just the
	// manifest, so a second uninstall can still find the private client.
	legacy := old.Receipt == nil && (manifest.before != nil || !install)
	if legacy {
		if err := recoverLegacy(root, &cfg); err != nil {
			return cfg, err
		}
	}
	if !install {
		paths = directories(root, cfg)
		for _, path := range paths {
			if err := prepare(path, false, false, nil); err != nil {
				return cfg, err
			}
		}
	}
	var edits []edit
	if change == nil && cfg.Shell != "" && cfg.Shell != "none" {
		edits, err = planProfiles(cfg, install)
		if err != nil {
			return cfg, err
		}
	}
	if change != nil || !install {
		dir := filepath.Join(root, "launchers")
		paths = append(paths, dir)
		if err := prepare(dir, true, change != nil && change.Add != nil, made); err != nil {
			return cfg, err
		}
		if made[dir] {
			cfg.Receipt.Dirs[dir] = true
		}
		links, err := planConnections(root, cfg.Receipt, change, install, legacy)
		if err != nil {
			return cfg, err
		}
		edits = append(edits, links...)
	}
	assets, err := planAssets(root, cfg, install)
	if err != nil {
		return cfg, err
	}
	if install {
		cfg.Receipt.Adaptive = true
		data, err := json.Marshal(cfg)
		if err != nil {
			return cfg, err
		}
		manifest.after = append(data, '\n')
		edits = append(assets, edits...)
	} else {
		edits = append(edits, assets...)
	}
	if install || manifest.before != nil {
		edits = append(edits, manifest)
	}
	if err := apply(edits); err != nil {
		return cfg, err
	}
	committed = true
	if !install {
		return cfg, prune(paths, cfg.Receipt.Dirs)
	}
	return cfg, nil
}
