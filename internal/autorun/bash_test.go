package autorun

import (
	"bytes"
	"path/filepath"
	"strings"
	"testing"
)

func TestCodexConfigPath(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	for override, want := range map[string]string{"": filepath.Join(home, ".codex"), "/custom": "/custom"} {
		t.Setenv("CODEX_HOME", override)
		if got, err := codexConfigPath(); err != nil || got != filepath.Join(want, "config.toml") {
			t.Fatalf("CODEX_HOME=%q path=%q err=%v", override, got, err)
		}
	}
	t.Setenv("CODEX_HOME", "relative")
	if _, err := codexConfigPath(); err == nil {
		t.Fatal("accepted relative CODEX_HOME")
	}
}

func TestBashConfigRoundTrip(t *testing.T) {
	t.Setenv("HOME", filepath.Join(t.TempDir(), "an agent's home"))
	t.Setenv("BASH_ENV", "")
	root, _ := Root()
	for _, before := range [][]byte{
		nil, {}, []byte("# notes without newline"), []byte("[shell_environment_policy]\ninherit = 'core'\n"),
		[]byte("[shell_environment_policy.set]"),
		[]byte("args = [\n  '[]', # ]\n  \"other\"\n]\n" + bashTable + "\nKEEP = '# [ ]'\n"),
		[]byte("model = 'example'\r\n[shell_environment_policy.set] # user\r\nKEEP = '你好'\r\n[features]\r\nhooks = true\r\n"),
		[]byte("[unrelated]\nBASH_ENV = 'retained'\n[projects.\"/tmp/test\"]\ntrust_level = 'trusted'\n"),
	} {
		after, err := editBashConfig(before, true)
		if err != nil {
			t.Fatal(err)
		}
		want := "BASH_ENV = \"" + filepath.Join(root, "bash-env.sh") + "\""
		if !bytes.Contains(after, []byte(want)) || bytes.Count(after, []byte(bashTable)) != 1 {
			t.Fatalf("incorrect managed table in %q", after)
		}
		if bytes.Contains(before, []byte("[features]")) && bytes.Index(after, []byte(want)) > bytes.Index(after, []byte("[features]")) {
			t.Fatalf("BASH_ENV was inserted into the wrong table in %q", after)
		}
		if twice, err := editBashConfig(after, true); err != nil || !bytes.Equal(twice, after) {
			t.Fatalf("reinstall changed %q to %q (%v)", after, twice, err)
		}
		if restored, err := editBashConfig(after, false); err != nil || !bytes.Equal(before, restored) {
			t.Fatalf("uninstall changed %q to %q (%v)", before, restored, err)
		}
	}
}

func TestBashConfigRefusesConflicts(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	t.Setenv("BASH_ENV", "")
	for _, bad := range []string{
		"[shell_environment_policy.set]\nBASH_ENV = 'user.sh'",
		"[shell_environment_policy.set]\n\"BASH_ENV\" = 'user.sh'",
		"[shell_environment_policy]\nset = { BASH_ENV = 'user.sh' }",
		"shell_environment_policy.set.BASH_ENV = 'user.sh'",
		"[shell_environment_policy . set]", bashTable + "\n" + bashTable,
		"note = \"\"\"\n" + bashTable + "\n\"\"\"", "a = ['argument'", "model = 'unfinished", "[broken", "invalid", "\xff",
	} {
		if _, err := editBashConfig([]byte(bad), true); err == nil {
			t.Fatalf("accepted %q", bad)
		}
	}
	config, err := editBashConfig(nil, true)
	if err != nil {
		t.Fatal(err)
	}
	for _, changed := range []string{
		string(config) + string(config), strings.Replace(string(config), "bash-env.sh", "user.sh", 1),
	} {
		if _, err := editBashConfig([]byte(changed), false); err == nil {
			t.Fatal("uninstalled a modified or duplicate managed block")
		}
	}
	t.Setenv("BASH_ENV", "/user.sh")
	if _, err := editBashConfig(nil, true); err == nil {
		t.Fatal("overrode inherited BASH_ENV")
	}
	extra := "# user edit\n[features]\nhooks = true\n"
	restored, err := editBashConfig(append(config, extra...), false)
	if err != nil || string(restored) != extra {
		t.Fatalf("kept an empty installer table or changed an unrelated section: %q, %v", restored, err)
	}
	got, err := editBashConfig(append(config, "KEEP = 'new'\n"...), false)
	if err != nil || strings.TrimSpace(string(got)) != bashTable+"\nKEEP = 'new'" {
		t.Fatalf("lost new user settings %q (%v)", got, err)
	}
}
