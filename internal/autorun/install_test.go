package autorun

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func testHome(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	for _, name := range []string{"BASH_ENV", "ZDOTDIR", "CLAUDE_CONFIG_DIR", "CODEX_HOME"} {
		t.Setenv(name, "")
	}
	tools := filepath.Join(home, "tools")
	if err := os.Mkdir(tools, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(tools, "make"), []byte("#!/bin/sh\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", tools)
	return home
}

func TestAutomaticInstallAndRemove(t *testing.T) {
	for _, shell := range []string{"zsh", "bash"} {
		t.Run(shell, func(t *testing.T) {
			home := testHome(t)
			root, _ := Root()
			for _, n := range []int{0, -1, 33} {
				if _, err := Install(shell, n); err == nil {
					t.Fatalf("accepted slot count %d", n)
				}
			}
			want := map[string]string{
				".zshenv":               "# keep\n",
				".zprofile":             "# no final newline",
				".claude/settings.json": "{\"hooks\":{\"SessionStart\":[]},\"sandbox\":{\"enabled\":true}}",
				".codex/config.toml":    "[shell_environment_policy.set]\nKEEP = \"yes\"\n",
			}
			for name, s := range want {
				p := filepath.Join(home, name)
				if err := os.MkdirAll(filepath.Dir(p), 0700); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(p, []byte(s), 0640); err != nil {
					t.Fatal(err)
				}
			}
			for _, n := range []int{1, 1, 2} {
				if _, err := Install(shell, n); err != nil {
					t.Fatal(err)
				}
				cfg, err := Load(root)
				if err != nil || cfg.Shell != shell || cfg.Slots != n || len(cfg.Tools) != 1 || cfg.Tools[0] != "make" {
					t.Fatalf("%+v %v", cfg, err)
				}
				if edits, err := planProfiles(cfg, true); err != nil || len(edits) != 0 {
					t.Errorf("not idempotent %v", err)
				}
			}
			t.Setenv("CLAUDE_CONFIG_DIR", filepath.Join(home, "alt"))
			if err := Uninstall(); err == nil {
				t.Fatal("accepted a different settings directory")
			}
			t.Setenv("CLAUDE_CONFIG_DIR", "")
			if err := Uninstall(); err != nil {
				t.Fatal(err)
			}
			if err := Uninstall(); err != nil {
				t.Fatal(err)
			}
			for name, s := range want {
				path := filepath.Join(home, name)
				got, err := os.ReadFile(path)
				if err != nil || !bytes.Equal(got, []byte(s)) {
					t.Errorf("did not restore %s: %v", name, err)
				}
				if st, err := os.Stat(path); err != nil || st.Mode().Perm() != 0640 {
					t.Errorf("changed mode for %s", name)
				}
			}
		})
	}
}

func TestRefuseConflictingProfileBeforeChangingAnything(t *testing.T) {
	home := testHome(t)
	profile := filepath.Join(home, ".zprofile")
	if err := os.Symlink(filepath.Join(home, "other"), profile); err != nil {
		t.Fatal(err)
	}
	if _, err := Install("zsh", 2); err == nil {
		t.Fatal("followed symlink")
	}
	if err := os.Remove(profile); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(profile, []byte(marker+"\nuser edit\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := Install("zsh", 2); err == nil {
		t.Fatal("ignored edited block")
	}
	if _, err := os.Stat(filepath.Join(home, ".zshenv")); !os.IsNotExist(err) {
		t.Fatal("partially installed integration")
	}
}

func TestChangedInputRollsBackEarlierEdit(t *testing.T) {
	dir := t.TempDir()
	first, second := filepath.Join(dir, "first"), filepath.Join(dir, "second")
	if err := os.WriteFile(second, []byte("concurrent"), 0600); err != nil {
		t.Fatal(err)
	}
	err := apply([]edit{
		{first, nil, []byte("installed"), 0600},
		{second, []byte("different"), []byte("installed"), 0600},
	})
	if err == nil {
		t.Fatal("overwrote concurrent changes")
	}
	if _, err := os.Stat(first); !os.IsNotExist(err) {
		t.Fatal("expected rollback")
	}
	if got, err := os.ReadFile(second); err != nil || string(got) != "concurrent" {
		t.Fatal("lost existing file")
	}
}
