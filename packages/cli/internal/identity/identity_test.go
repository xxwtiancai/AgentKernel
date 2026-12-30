package identity

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestIdentityLevels(t *testing.T) {
	a := New("myrepo", "root-A", "cargo", "jobserver", 3, "project")
	b := New("myrepo", "root-B", "cargo", "jobserver", 3, "project")
	cmd := []string{"cargo", "build"}
	if a.ID == b.ID || a.Session == b.Session || a.Project != b.Project || a.Label(cmd, "") != b.Label(cmd, "") {
		t.Fatal("labels and invocation identities conflated")
	}
	b.Project = "other"
	if a.Label(cmd, "target") != b.Label(cmd, "target") || a.Label(cmd, "") == b.Label(cmd, "") {
		t.Fatal("global resource key or project scoping incorrect")
	}
	if strings.Contains(a.Name()+a.Label(cmd, ""), "myrepo") || strings.Contains(a.Name(), "root-A") {
		t.Fatal("raw group name")
	}
}

func TestTagRoundTrip(t *testing.T) {
	for _, tag := range []Tag{
		New("a", "", "unknown", "preserve", 0, "lock"),
		New("a", "b", "playwright", "workers", 100000, "project"),
		New("a", "b", "cargo", "jobserver", 100, "lock"),
	} {
		got, ok := Parse(tag.Name())
		if got != tag || !ok || !ValidID(tag.ID) || len(tag.Name()) > 120 || !tag.Matches(tag.Label([]string{"a"}, map[string]string{"lock": "abc"}[tag.GroupBy])) {
			t.Fatalf("round trip %v failed, got %v", tag, got)
		}
		if _, ok := Parse(tag.Name() + "\n"); ok {
			t.Fatal("accepted trailing data")
		}
	}
	if _, ok := Parse(New("", "", "cargo", "workers", 4, "project").Name()); ok || ValidID("22") {
		t.Fatal("accepted inconsistent metadata or numeric ID")
	}
}

func TestProjectRoot(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "sub", "dir"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, ".git"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	want, _ := filepath.EvalSymlinks(dir)
	if got := ProjectRoot(filepath.Join(dir, "sub", "dir")); got != want {
		t.Fatalf("root %q", got)
	}
}

func TestOptionalSessionProjects(t *testing.T) {
	a := New("app", "one", "unknown", "preserve", 0, "session")
	b := New("app", "two", "unknown", "preserve", 0, "session")
	cmd := []string{"go", "test"}
	if a.Label(cmd, "") == b.Label(cmd, "") || a.Matches(b.Label(cmd, "")) {
		t.Fatal("a session must have a separate stable account in the opt-in mode")
	}
	if record, ok := Parse(a.Name()); !ok || record != a || !record.Matches(a.Label(cmd, "")) {
		t.Fatal("session metadata lost")
	}
	if _, ok := Parse(New("app", "", "cargo", "preserve", 0, "session").Name()); ok {
		t.Fatal("missing root accepted")
	}
}

func TestRequestClassRoundTrip(t *testing.T) {
	tag := New("project", "root", "playwright", "workers", 65535, "session")
	legacy := tag.Name()
	if decoded, ok := Parse(legacy + ".i"); !ok || decoded.Name() == legacy || len(decoded.Name()) > 120 {
		t.Error("bounded interactive preference missing from receipt")
	}
	if decoded, ok := Parse(legacy); !ok || decoded != tag {
		t.Error("previous requests must remain readable")
	}
}
