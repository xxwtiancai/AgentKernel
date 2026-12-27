package autorun

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"unicode/utf8"
)

// SessionStart only sets PATH for subsequent tool calls. It never returns an
// approval decision or interprets the agent's command as shell source.
const claudeCommand = `if [ -n "${CLAUDE_ENV_FILE:-}" ]; then printf '%s\n' '` +
	`if [ "${AK_AUTO:-1}" != 0 ] && [ -z "${AK_AUTO_ACTIVE:-}${AK_ACTIVE:-}${RIPSAW_ACTIVE:-}" ] && ` +
	`[ -f "$HOME/.local/share/agentkernel/auto/enabled.json" ]; then ` +
	`case "$PATH" in "$HOME/.local/share/agentkernel/auto/shims:"*) ;; ` +
	`*) export PATH="$HOME/.local/share/agentkernel/auto/shims:$PATH" ;; esac; fi` +
	`' >> "$CLAUDE_ENV_FILE"; fi`

func claudeSettingsPath() (string, error) {
	dir := os.Getenv("CLAUDE_CONFIG_DIR")
	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		dir = filepath.Join(home, ".claude")
	}
	if !filepath.IsAbs(dir) {
		return "", errors.New("Claude settings require an absolute configuration directory")
	}
	return filepath.Join(dir, "settings.json"), nil
}

var errClaude = errors.New("invalid Claude settings or SessionStart hooks, leaving settings intact")

// Splice only our array element. Re-encoding the whole settings file would
// disturb unrelated hooks, user formatting and potentially large numbers.
func editClaudeSettings(before []byte, install bool) ([]byte, error) {
	if before == nil {
		if !install {
			return nil, nil
		}
		before = []byte("{}\n")
	}
	if !utf8.Valid(before) || !json.Valid(before) {
		return nil, errClaude
	}
	entry, err := json.Marshal(map[string]any{
		"hooks": []map[string]string{{"type": "command", "command": claudeCommand}},
	})
	if err != nil {
		return nil, err
	}
	base := 0
	dec := json.NewDecoder(bytes.NewReader(before))
	for _, field := range []string{"hooks", "SessionStart"} {
		tok, err := dec.Token()
		if err != nil || tok != json.Delim('{') {
			return nil, errClaude
		}
		last := base + int(dec.InputOffset())
		var start int
		comma := ""
		for dec.More() {
			key, err := dec.Token()
			var raw json.RawMessage
			if err != nil || dec.Decode(&raw) != nil {
				return nil, errClaude
			}
			last = base + int(dec.InputOffset())
			comma = ","
			if key == field {
				if start != 0 {
					return nil, errClaude
				}
				start = last - len(raw)
			}
		}
		if start == 0 {
			if !install {
				return before, nil
			}
			value := `"SessionStart":[` + string(entry) + `]`
			if field == "hooks" {
				value = `"hooks":{` + value + `}`
			}
			return bytes.Join([][]byte{before[:last], []byte(comma + value), before[last:]}, nil), nil
		}
		base = start
		dec = json.NewDecoder(bytes.NewReader(before[base:]))
	}

	dec.UseNumber()
	tok, err := dec.Token()
	if err != nil || tok != json.Delim('[') {
		return nil, errClaude
	}
	last := base + int(dec.InputOffset())
	comma := ""
	var from, to int
	for dec.More() {
		var group map[string]any
		if dec.Decode(&group) != nil {
			return nil, errClaude
		}
		hooks, ok := group["hooks"].([]any)
		if !ok {
			return nil, errClaude
		}
		for _, h := range hooks {
			handler, _ := h.(map[string]any)
			if kind, _ := handler["type"].(string); kind == "" {
				return nil, errClaude
			}
		}
		end := base + int(dec.InputOffset())
		canonical, _ := json.Marshal(group)
		if bytes.Equal(canonical, entry) {
			if from != 0 {
				return nil, errClaude
			}
			from, to = last, end
			if comma == "" && dec.More() {
				to += bytes.IndexByte(before[end:], ',') + 1
			}
		}
		last, comma = end, ","
	}
	if (from != 0) == install {
		return before, nil
	}
	if install {
		return bytes.Join([][]byte{before[:last], []byte(comma), entry, before[last:]}, nil), nil
	}
	return bytes.Join([][]byte{before[:from], before[to:]}, nil), nil
}
