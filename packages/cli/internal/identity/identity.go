// Package identity keeps per-attempt IDs separate from stable scheduling keys.
// Fingerprints group work without writing raw session or repository names.
package identity

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

type Tag struct {
	ID          string `json:"id"`
	Project     string `json:"project"`
	Session     string `json:"root_session,omitempty"`
	Tool        string `json:"tool"`
	Mode        string `json:"mode"`
	Limit       int    `json:"limit,omitempty"`
	GroupBy     string `json:"group_by"`
	Interactive bool   `json:"interactive,omitempty"`
}

func Digest(kind, value string) string {
	sum := sha256.Sum256([]byte(kind + "\x00" + value))
	return hex.EncodeToString(sum[:8])
}

// ProjectRoot does not execute git or load repository configuration.
func ProjectRoot(dir string) string {
	if path, err := filepath.EvalSymlinks(dir); err == nil {
		dir = path
	}
	for d := dir; ; d = filepath.Dir(d) {
		if _, err := os.Lstat(filepath.Join(d, ".git")); err == nil {
			return d
		}
		if d == filepath.Dir(d) {
			return dir
		}
	}
}

func New(project, session, tool, mode string, limit int, groupBy string) Tag {
	var nonce [16]byte
	rand.Read(nonce[:])
	tag := Tag{ID: "ak_" + hex.EncodeToString(nonce[:]), Project: Digest("project", project),
		Tool: tool, Mode: mode, Limit: limit, GroupBy: groupBy}
	if session != "" {
		tag.Session = Digest("session", session)
	}
	return tag
}

var idPattern = regexp.MustCompile(`^ak_[0-9a-f]{32}$`)

func ValidID(s string) bool { return idPattern.MatchString(s) }

// Name fits Ripsaw's 120-byte limit. This is correlation data, not a
// capability or a backend idempotency key.
func (t Tag) Name() string {
	name := fmt.Sprintf("v1.%s.%s.%s.%s.%s.%d.%s", t.ID, t.Project, t.Session, t.Tool, t.Mode, t.Limit, t.GroupBy)
	if t.Interactive {
		name += ".i"
	}
	return name
}

var namePattern = regexp.MustCompile(`^v1\.(ak_[0-9a-f]{32})\.([0-9a-f]{16})\.([0-9a-f]{16}|)\.(cargo|playwright|unknown)\.(jobserver|preserve|workers)\.([0-9]{1,6})\.(project|session|lock)(\.i)?$`)

func Parse(s string) (Tag, bool) {
	m := namePattern.FindStringSubmatch(s)
	if m == nil {
		return Tag{}, false
	}
	n, _ := strconv.Atoi(m[6])
	t := Tag{ID: m[1], Project: m[2], Session: m[3], Tool: m[4], Mode: m[5], Limit: n, GroupBy: m[7], Interactive: m[8] != ""}
	return t, (!t.Interactive || t.GroupBy != "lock" && t.Mode != "jobserver") && t.Name() == s && (t.GroupBy != "session" || t.Session != "") && (t.Mode == "preserve" && n == 0 ||
		t.Mode == "workers" && n > 0 && t.Tool == "playwright" ||
		t.Mode == "jobserver" && n > 0 && t.Tool == "cargo")
}

// Label is shared by repeat invocations. A named resource deliberately
// spans projects, so requests for it compete in one backend job.
func (t Tag) Label(argv []string, lock string) string {
	if lock != "" {
		return "ak-lock:" + Digest("lock", lock)
	}
	job := t.Tool
	if job == "unknown" {
		job = Digest("command", filepath.Base(argv[0]))
	} else if len(argv) > 1 {
		switch argv[1] {
		case "build", "check", "test":
			job += "-" + argv[1]
		}
	}
	return t.prefix() + job
}

func (t Tag) prefix() string {
	switch t.GroupBy {
	case "lock":
		return "ak-lock:"
	case "session":
		return "ak-" + t.Project + "-" + t.Session + ":"
	default:
		return "ak-" + t.Project + ":"
	}
}

func (t Tag) Matches(label string) bool {
	suffix, ok := strings.CutPrefix(label, t.prefix())
	if !ok || suffix == "" {
		return false
	}
	if t.GroupBy == "lock" || t.Tool == "unknown" {
		_, err := hex.DecodeString(suffix)
		return len(suffix) == 16 && err == nil
	}
	return suffix == t.Tool || suffix == t.Tool+"-build" || suffix == t.Tool+"-test" || suffix == t.Tool+"-check"
}
