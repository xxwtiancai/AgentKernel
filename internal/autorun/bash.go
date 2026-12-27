package autorun

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

func codexConfigPath() (string, error) {
	dir := os.Getenv("CODEX_HOME")
	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		dir = filepath.Join(home, ".codex")
	}
	if !filepath.IsAbs(dir) {
		return "", errors.New("Codex settings require an absolute CODEX_HOME")
	}
	return filepath.Join(dir, "config.toml"), nil
}

const (
	bashStart = "# >>> AgentKernel auto Bash >>>"
	bashEnd   = "# <<< AgentKernel auto Bash <<<"
	bashTable = "[shell_environment_policy.set]"
)

var errBashConfig = errors.New("unsupported Codex config.toml, use a plain [shell_environment_policy.set] table and leave BASH_ENV unset")

// BASH_ENV is sourced by non-interactive Bash. Use one exact, reversible
// splice rather than re-encoding TOML or replacing the user's startup file.
func editBashConfig(before []byte, install bool) ([]byte, error) {
	root, err := Root()
	if err != nil {
		return nil, err
	}
	path := filepath.Join(root, "bash-env.sh")
	// Bash expands the value of BASH_ENV before opening it.
	if !utf8.ValidString(path) || strings.ContainsAny(path, "$`\\") || strings.IndexFunc(path, unicode.IsControl) >= 0 {
		return nil, errors.New("cannot safely use this home directory in BASH_ENV")
	}
	if inherited := os.Getenv("BASH_ENV"); install && inherited != "" && inherited != path {
		return nil, errors.New("BASH_ENV is already set, refusing to override it in Codex")
	}

	text := string(before)
	start := "\n" + bashStart + "\n"
	end := "BASH_ENV = " + strconv.Quote(path) + "\n" + bashEnd + "\n"
	table := start + bashTable + "\n" + end
	key := start + end
	clean := text
	if left, right, ok := strings.Cut(text, table); ok {
		// Keep the table if the user added settings under it after install.
		for line := range strings.SplitSeq(right, "\n") {
			line = strings.TrimSpace(line)
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			if !strings.HasPrefix(line, "[") {
				left += "\n" + bashTable + "\n"
			}
			break
		}
		clean = joinLines(left, right)
	} else if left, right, ok := strings.Cut(text, key); ok {
		clean = joinLines(left, right)
	}
	if strings.Contains(clean, bashStart) || strings.Contains(clean, bashEnd) {
		return nil, errors.New("edited or duplicate AgentKernel Bash block in Codex config.toml, leaving it intact")
	}
	if !install {
		if text == clean {
			return before, nil
		}
		return []byte(clean), nil
	}

	at, err := bashTableOffset(clean)
	if err != nil {
		return nil, err
	}
	if clean != text {
		return before, nil
	}
	if at < 0 {
		return []byte(clean + table), nil
	}
	return []byte(clean[:at] + key + clean[at:]), nil
}

// Ignore delimiters inside ordinary strings and end-of-line comments.
var tomlLiterals = regexp.MustCompile(`"(?:[^"\\]|\\.)*"|'[^']*'|#.*`)

// Only handle unambiguous line-oriented tables. In particular, skipping over
// multiline TOML strings as if they were comments could edit example text.
func bashTableOffset(text string) (int, error) {
	if !utf8.ValidString(text) || strings.ContainsRune(text, 0) {
		return 0, errBashConfig
	}
	at, offset := -1, 0
	section := ""
	depth := 0
	for raw := range strings.SplitAfterSeq(text, "\n") {
		offset += len(raw)
		line := strings.TrimSpace(raw)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if strings.Contains(line, "\"\"\"") || strings.Contains(line, "'''") {
			return 0, errBashConfig
		}
		if depth == 0 && strings.HasPrefix(line, "[") {
			header, _, _ := strings.Cut(line, "#")
			section = strings.TrimSpace(header)
			if !strings.HasSuffix(section, "]") || strings.Contains(section, "\\") {
				return 0, errBashConfig
			}
			switch section {
			case bashTable:
				if at >= 0 {
					return 0, errBashConfig
				}
				at = offset
			case "[shell_environment_policy]", "[shell_environment_policy.filters]":
			default:
				if strings.Contains(section, "shell_environment_policy") {
					return 0, errBashConfig
				}
			}
			continue
		}
		// Arrays of arguments and permissions often span multiple lines.
		// Their continuation lines cannot introduce a new config section.
		syntax := tomlLiterals.ReplaceAllString(line, "")
		continued := depth > 0
		depth += strings.Count(syntax, "[") - strings.Count(syntax, "]")
		if depth < 0 || strings.ContainsAny(syntax, "'\"") {
			return 0, errBashConfig
		}
		if continued {
			continue
		}
		key, value, ok := strings.Cut(line, "=")
		key = strings.Trim(strings.TrimSpace(key), "'\"")
		value = strings.TrimSpace(value)
		if !ok || key == "" || value == "" || strings.HasPrefix(value, "#") ||
			strings.Contains(key, "\\") || strings.HasPrefix(key, "shell_environment_policy") ||
			(section == "[shell_environment_policy]" && strings.HasPrefix(key, "set")) {
			return 0, errBashConfig
		}
		if section == bashTable && strings.EqualFold(key, "BASH_ENV") {
			return 0, errors.New("Codex already sets BASH_ENV, refusing to replace it")
		}
	}
	if depth != 0 {
		return 0, errBashConfig
	}
	return at, nil
}
