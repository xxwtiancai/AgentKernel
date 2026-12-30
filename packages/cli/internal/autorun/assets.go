package autorun

import (
	"bytes"
	"crypto/sha256"
	"debug/buildinfo"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

func shim(tool string) []byte {
	return []byte("#!/bin/sh\nexec \"${0%/*}/../ak\" _auto " + tool + " \"$@\"\n")
}

func digest(content []byte) string {
	return fmt.Sprintf("%x", sha256.Sum256(content))
}

// Use a closed set of names, even for old installations and corrupt receipts.
func assetNames() map[string][]byte {
	names := map[string][]byte{"ak": nil, "bash-env.sh": []byte(activation)}
	names["sessions"], names["session-gate"] = []byte{}, []byte{}
	names["agent-env.sh"] = []byte(agentEnv)
	names["no-hooks"] = []byte("AgentKernel private queue v1\n")
	for _, tool := range Tools() {
		names[filepath.Join("shims", tool)] = shim(tool)
	}
	for i := range 32 {
		names[fmt.Sprintf("slot-%d", i)] = []byte{}
	}
	return names
}

// The old installer did not record which profiles or JSON containers it
// created. Only splice its exact entries, never delete those user files.
func recoverLegacy(root string, cfg *Config) error {
	r := cfg.Receipt
	for name, expected := range assetNames() {
		e, err := snapshot(filepath.Join(root, name))
		if err != nil {
			return err
		}
		if e.before == nil {
			continue
		}
		if name == "ak" {
			info, err := buildinfo.ReadFile(e.path)
			// An existing installation may predate the move into packages/cli.
			if err != nil || (info.Path != "agentkernel/cmd/ak" && info.Path != "agentkernel/packages/cli/cmd/ak") {
				return fmt.Errorf("cannot identify legacy client %s, leaving files intact", e.path)
			}
		} else if !bytes.Equal(e.before, expected) {
			return fmt.Errorf("modified legacy file %s, leaving it intact", e.path)
		}
		r.Files[name] = digest(e.before)
	}
	if cfg.Shell == "" && r.Files["ak"] == "" {
		if len(r.Files) != 0 {
			return errors.New("cannot identify legacy installation without its manifest or client")
		}
		return nil
	}
	// An interrupted teardown may have lost the manifest before the
	// managed entries were removed. Only recover after identifying ak.
	if r.Files["no-hooks"] != "" {
		if cfg.Shell != "" && cfg.Shell != "none" || r.Files["bash-env.sh"] != "" {
			return errors.New("conflicting startup settings in private queue")
		}
		cfg.Shell = "none"
	}
	if cfg.Shell == "" {
		cfg.Shell = "zsh"
		if r.Files["bash-env.sh"] != "" {
			cfg.Shell = "bash"
		}
		if err := cfg.locations(); err != nil {
			return err
		}
	}
	for _, path := range []string{filepath.Dir(root), root, filepath.Join(root, "shims")} {
		r.Dirs[path] = true
	}
	if cfg.Shell == "none" {
		return nil
	}
	r.Profiles[cfg.ClaudeSettings] = profileOrigin{}
	if cfg.Shell == "bash" {
		r.Profiles[cfg.CodexConfig] = profileOrigin{}
	} else {
		home, _ := os.UserHomeDir()
		for _, name := range []string{".zshenv", ".zprofile"} {
			r.Profiles[filepath.Join(home, name)] = profileOrigin{}
		}
	}
	return nil
}

// Build the full list before touching a profile. Reinstallation also
// retires obsolete slots and shims from a previous PATH or slot count.
func planAssets(root string, cfg Config, install bool) ([]edit, error) {
	names := assetNames()
	owned := cfg.Receipt.Files
	for name := range owned {
		if _, ok := names[name]; !ok {
			return nil, fmt.Errorf("unknown file in AgentKernel receipt: %q", name)
		}
	}
	wanted := make(map[string][]byte)
	if install {
		self, err := os.Executable()
		if err != nil {
			return nil, err
		}
		wanted["sessions"], wanted["session-gate"] = []byte{}, []byte{}
		wanted["agent-env.sh"] = names["agent-env.sh"]
		wanted["ak"], err = os.ReadFile(self)
		if err != nil {
			return nil, err
		}
		if cfg.Shell == "none" {
			wanted["no-hooks"] = names["no-hooks"]
		}
		if cfg.Shell == "bash" {
			wanted["bash-env.sh"] = names["bash-env.sh"]
		}
		for _, tool := range cfg.Tools {
			name := filepath.Join("shims", tool)
			wanted[name] = names[name]
		}
		for i := range cfg.Slots {
			wanted[fmt.Sprintf("slot-%d", i)] = []byte{}
		}
	}

	var edits []edit
	for name := range names {
		hash, known := owned[name]
		after, keep := wanted[name]
		if !known && !keep {
			continue
		}
		e, err := snapshot(filepath.Join(root, name))
		if err != nil {
			return nil, err
		}
		if e.before != nil {
			if !known || digest(e.before) != hash {
				return nil, fmt.Errorf("unmanaged or modified file %s, leaving installation intact", e.path)
			}
			if strings.HasPrefix(name, "slot-") {
				// Older clients hold just the file lock, not the directory.
				var index int
				if _, err := fmt.Sscanf(name, "slot-%d", &index); err != nil {
					return nil, err
				}
				slot, err := trySlot(root, index)
				if err != nil {
					return nil, err
				}
				if slot == nil {
					return nil, errors.New("AgentKernel slot is busy, wait for running commands to finish")
				}
				slot.Close()
			}
		}
		if !keep {
			delete(owned, name)
			if e.before != nil {
				edits = append(edits, e)
			}
			continue
		}
		owned[name] = digest(after)
		if e.before != nil && bytes.Equal(e.before, after) {
			continue
		}
		if e.before == nil && (name == "ak" || strings.HasPrefix(name, "shims/")) {
			e.mode = 0700
		}
		e.after = after
		edits = append(edits, e)
	}
	return edits, nil
}
