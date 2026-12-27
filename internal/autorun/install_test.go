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

func TestPreservePreexistingFilesAndClaudeContainers(t *testing.T) {
	for _, initial := range []string{
		"{}\n", "{   }\n", "{\"theme\": \"dark\" }\n",
		"{ \"hooks\": {} }", "{\"hooks\":{\"Stop\":[]}}",
		"{\"hooks\":{\"SessionStart\":[]},\"big\":12345678901234567890}",
	} {
		t.Run(initial, func(t *testing.T) {
			home := testHome(t)
			claudeDir := filepath.Join(home, ".claude")
			if err := os.Mkdir(claudeDir, 0700); err != nil {
				t.Fatal(err)
			}
			settings := filepath.Join(claudeDir, "settings.json")
			empty := filepath.Join(home, ".zshenv")
			for file, content := range map[string]string{empty: "", settings: initial} {
				if err := os.WriteFile(file, []byte(content), 0600); err != nil {
					t.Fatal(err)
				}
			}
			for _, n := range []int{3, 1} {
				if _, err := Install("zsh", n); err != nil {
					t.Fatal(err)
				}
			}
			if err := Uninstall(); err != nil {
				t.Fatal(err)
			}
			for file, want := range map[string]string{empty: "", settings: initial} {
				if got, err := os.ReadFile(file); err != nil || string(got) != want {
					t.Fatalf("did not restore original %s: %q %v", file, got, err)
				}
			}
			for _, name := range []string{".zprofile", ".local"} {
				if _, err := os.Lstat(filepath.Join(home, name)); !os.IsNotExist(err) {
					t.Fatalf("unexpected leftover %s: %v", name, err)
				}
			}
		})
	}
}

func TestLegacySlotBlocksCleanup(t *testing.T) {
	testHome(t)
	if _, err := Install("bash", 2); err != nil {
		t.Fatal(err)
	}
	root, _ := Root()
	slot, err := Acquire(root, 2)
	if err != nil {
		t.Fatal(err)
	}
	err = Uninstall()
	slot.Close()
	if err == nil {
		t.Fatal("removed a legacy holder's slot")
	}
	if err := Uninstall(); err != nil {
		t.Fatal(err)
	}
}

func TestUninstallDoesNotOverwriteConcurrentEdits(t *testing.T) {
	home := testHome(t)
	first, second := filepath.Join(home, "first"), filepath.Join(home, "second")
	if err := os.WriteFile(first, []byte("owned"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(second, []byte("later user edit"), 0600); err != nil {
		t.Fatal(err)
	}
	err := apply([]edit{
		{first, []byte("owned"), nil, 0600},
		{second, []byte("old content"), nil, 0600},
	})
	if err == nil {
		t.Fatal("accepted changed file")
	}
	for path, want := range map[string]string{first: "owned", second: "later user edit"} {
		if got, err := os.ReadFile(path); err != nil || string(got) != want {
			t.Fatalf("rollback changed %s: %q %v", path, got, err)
		}
	}
}

func TestNestedConfigRootsAndSubsequentUserEdits(t *testing.T) {
	home := testHome(t)
	base := filepath.Join(home, "my agents")
	t.Setenv("CODEX_HOME", filepath.Join(base, "codex"))
	t.Setenv("CLAUDE_CONFIG_DIR", filepath.Join(base, "claude"))
	cfg, err := Install("bash", 1)
	if err != nil {
		t.Fatal(err)
	}
	content, err := os.ReadFile(cfg.ClaudeSettings)
	if err != nil {
		t.Fatal(err)
	}
	content = bytes.Replace(content, []byte("{"), []byte(`{"theme":"light",`), 1)
	if err := os.WriteFile(cfg.ClaudeSettings, content, 0600); err != nil {
		t.Fatal(err)
	}
	if err := Uninstall(); err != nil {
		t.Fatal(err)
	}
	if got, err := os.ReadFile(cfg.ClaudeSettings); err != nil || string(got) != "{\"theme\":\"light\"}\n" {
		t.Fatalf("lost Claude edit: %s, %v", got, err)
	}
	if _, err := os.Stat(filepath.Dir(cfg.CodexConfig)); !os.IsNotExist(err) {
		t.Fatalf("left generated Codex directory: %v", err)
	}
}

func TestUnterminatedOriginalLineAndLaterEdit(t *testing.T) {
	testHome(t)
	cases := []struct {
		patch  func([]byte, bool) ([]byte, error)
		before string
		later  string
	}{
		{editZshProfile, "export EXISTING=1", "export LATER=1\n"},
		{editBashConfig, "model = \"example\"", "[features]\nhooks = true\n"},
	}
	for _, tc := range cases {
		added, err := tc.patch([]byte(tc.before), true)
		if err != nil {
			t.Fatal(err)
		}
		got, err := tc.patch(append(added, tc.later...), false)
		if err != nil || string(got) != tc.before+"\n"+tc.later {
			t.Fatalf("merged or lost settings: %q, %v", got, err)
		}
	}
}
