package autorun

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestClaudeSettingsPath(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	for override, want := range map[string]string{
		"":         filepath.Join(home, ".claude/settings.json"),
		home:       filepath.Join(home, "settings.json"),
		"relative": "",
	} {
		t.Setenv("CLAUDE_CONFIG_DIR", override)
		if got, err := claudeSettingsPath(); got != want || (err != nil) != (want == "") {
			t.Errorf("override %q got %q, %v", override, got, err)
		}
	}
}

func TestClaudeSettingsPreserveAndRemove(t *testing.T) {
	const other = `{"hooks":[{"type":"command", "command":"echo untouched"}]}`
	before := []byte("{\n" + `  "env": {"SessionStart":[]}, "sandbox": {"enabled":true},
  "hooks": { "PreToolUse": [], "SessionStart": [ ` + other + ` ], "Stop":[] },
  "other": 1234567891234567890123456 }` + "\n")
	installed, err := editClaudeSettings(before, true)
	if err != nil || !json.Valid(installed) || !bytes.Contains(installed, []byte(other)) {
		t.Fatalf("install: %v %s", err, installed)
	}
	again, err := editClaudeSettings(installed, true)
	if err != nil || !bytes.Equal(again, installed) {
		t.Fatalf("idempotent install: %v %s", err, again)
	}
	removed, err := editClaudeSettings(installed, false)
	if err != nil || !bytes.Equal(before, removed) {
		t.Fatalf("round trip: %v %s", err, removed)
	}
	// Another hook may be registered after ours.
	installed, err = editClaudeSettings([]byte(`{"hooks":{"SessionStart":[]}}`), true)
	if err != nil {
		t.Fatal(err)
	}
	appended := bytes.Replace(installed, []byte("]}}"), []byte(","+other+"]}}"), 1)
	removed, err = editClaudeSettings(appended, false)
	if err != nil || string(removed) != `{"hooks":{"SessionStart":[`+other+`]}}` {
		t.Fatalf("remove before another hook: %v %s", err, removed)
	}
}

func TestClaudeSettingsMissingOrInvalid(t *testing.T) {
	for _, orig := range [][]byte{nil, []byte("{}"), []byte(`{"env":{"key":"value"}}`), []byte(`{"hooks":{"Stop":[]}}`)} {
		noop, err := editClaudeSettings(orig, false)
		if err != nil || !bytes.Equal(noop, orig) {
			t.Fatal("uninstall changed unrelated settings")
		}
		got, err := editClaudeSettings(orig, true)
		if err != nil || !json.Valid(got) || bytes.Count(got, []byte("CLAUDE_ENV_FILE")) != 2 {
			t.Fatalf("install into %q: %v %s", orig, err, got)
		}
	}
	for _, bad := range []string{"", "[1]", "null", "{", "{}{}", `{"hooks":[]}`, `{"hooks":{},"hooks":{}}`,
		`{"hooks":{"SessionStart":null}}`, `{"hooks":{"SessionStart":[{}]}}`,
		`{"hooks":{"SessionStart":[{"hooks":[null]}]}}`} {
		if _, err := editClaudeSettings([]byte(bad), true); err == nil {
			t.Errorf("accepted invalid %q", bad)
		}
	}
}

func TestClaudeSessionStart(t *testing.T) {
	home := filepath.Join(t.TempDir(), "home with space")
	dir := filepath.Join(home, ".local/share/agentkernel/auto")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "enabled.json"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	envFile := filepath.Join(home, "env file")
	run := func(command string, overrides ...string) string {
		t.Helper()
		cmd := exec.Command("/bin/sh", "-c", command)
		cmd.Env = append([]string{"HOME=" + home, "PATH=/usr/bin:/bin", "CLAUDE_ENV_FILE=" + envFile}, overrides...)
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("hook: %v %s", err, out)
		}
		return string(out)
	}
	if out := run(claudeCommand); out != "" {
		t.Fatalf("unexpected output %q", out)
	}
	const read = `. "$CLAUDE_ENV_FILE" && . "$CLAUDE_ENV_FILE" && printf '%s' "$PATH"`
	if got := run(read); got != filepath.Join(dir, "shims")+":/usr/bin:/bin" {
		t.Fatalf("PATH %s", got)
	}
	for _, skip := range []string{"AK_AUTO=0", "AK_AUTO_ACTIVE=1", "AK_ACTIVE=1", "RIPSAW_ACTIVE=1"} {
		if got := run(read, skip); got != "/usr/bin:/bin" {
			t.Errorf("%s changed PATH to %s", skip, got)
		}
	}
}

func TestPruneOnlyCreatedEmptyClaudeContainers(t *testing.T) {
	for _, tc := range []struct{ initial, changed, want string }{
		{`{}`, `{"hooks":{"Stop":[],"SessionStart":[ENTRY]}}`, `{"hooks":{"Stop":[]}}`},
		{`{}`, `{"hooks":{"SessionStart":[ENTRY]},"theme":"light"}`, `{"theme":"light"}`},
		{`{"hooks":{}}`, `{"hooks":{"SessionStart":[ENTRY],"Stop":[]}}`, `{"hooks":{"Stop":[]}}`},
		{`{"hooks":{"SessionStart":[]}}`, `{"hooks":{"SessionStart":[ENTRY]}}`, `{"hooks":{"SessionStart":[]}}`},
	} {
		var origin profileOrigin
		installed, err := patchClaude([]byte(tc.initial), true, &origin)
		if err != nil {
			t.Fatal(err)
		}
		var cfg struct {
			Hooks map[string][]json.RawMessage `json:"hooks"`
		}
		if err := json.Unmarshal(installed, &cfg); err != nil {
			t.Fatal(err)
		}
		modified := bytes.Replace([]byte(tc.changed), []byte("ENTRY"), cfg.Hooks["SessionStart"][0], 1)
		got, err := patchClaude(modified, false, &origin)
		if err != nil || string(got) != tc.want {
			t.Fatalf("after user edits got %s, want %s: %v", got, tc.want, err)
		}
	}
}
