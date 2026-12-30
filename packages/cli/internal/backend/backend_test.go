package backend

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"agentkernel/packages/cli/internal/identity"
)

func fixture(t *testing.T) (Status, string, string) {
	t.Helper()
	tag := identity.New("test", "agent", "playwright", "workers", 3, "project")
	label := tag.Label([]string{"playwright", "test"}, "")
	data := fmt.Sprintf(`{"running":true,"pid":10,"pool_started_ms":1500,"now_ms":1950,"client_version":%q,"pool_version":%q,
		"jobs":[{"id":1,"name":%q,"label":%q,"submitted_ms":1550,"total":1,"running":1,"first_start_ms":1600,"command":["sensitive"]},
		{"name":"other","dir":"/sensitive","id":2}],
		"tasks":[{"job":1,"cpus":1.7,"pending":false}]}`, Release, Revision, tag.Name(), label)
	var raw snapshot
	if err := json.Unmarshal([]byte(data), &raw); err != nil {
		t.Fatal(err)
	}
	line := fmt.Sprintf(`{"id":1,"name":%q,"label":%q,"argv":["sensitive"],"count":1,"submitted":"1970-01-01T00:00:01.550Z","ended":"1970-01-01T00:00:01.800Z","outcome":"cancelled","exit_code":130}`, tag.Name(), label)
	return raw.public("local"), tag.ID, line
}

func TestProjection(t *testing.T) {
	s, id, line := fixture(t)
	if len(s.Runs) != 1 || s.Other != 1 {
		t.Fatalf("wrong projection %+v", s)
	}
	r, err := s.Lookup(id)
	if err != nil || r.State != "running" || r.QueueMS != 50 || r.Usage == nil || r.Usage.CPU != 1.7 {
		t.Fatalf("bad active state %+v: %v", r, err)
	}
	h, err := history(strings.NewReader(line), id)
	if err != nil || h.State != "cancelled" || h.Started != 0 || h.QueueMS != 250 || *h.ExitCode != 130 {
		t.Fatalf("bad terminal record %+v: %v", h, err)
	}
	out, _ := json.Marshal([]any{s, h})
	if strings.Contains(string(out), "sensitive") || strings.Contains(string(out), r.label) {
		t.Fatal("private fields leaked")
	}
	for _, test := range []struct {
		in   string
		want error
	}{{"", ErrNotFound}, {line + "\n" + line, ErrAmbiguous}} {
		if _, err := history(strings.NewReader(test.in), id); !errors.Is(err, test.want) {
			t.Fatalf("got %v, want %v", err, test.want)
		}
	}
}

func TestCancelRejectsAmbiguity(t *testing.T) {
	s, id, _ := fixture(t)
	if _, err := cancelTarget(s, 10, id); err != nil {
		t.Fatal(err)
	}
	if _, err := cancelTarget(s, 11, id); err == nil {
		t.Fatal("stale peer accepted")
	}
	if _, err := cancelTarget(s, 10, "1"); err == nil {
		t.Fatal("raw ID accepted")
	}
	s.PoolVersion = "unknown"
	if _, err := cancelTarget(s, 10, id); err == nil {
		t.Fatal("unknown backend accepted")
	}
	s.PoolVersion = Release
	s.Runs = append(s.Runs, s.Runs[0])
	if _, err := cancelTarget(s, 10, id); !errors.Is(err, ErrAmbiguous) {
		t.Fatal("ambiguous job accepted")
	}
}

func TestCancelWire(t *testing.T) {
	s, _, _ := fixture(t)
	for _, reply := range []string{
		`{}`, `{"retry":true}`, `{"code":1}`, `{"error":"private"}`, "",
		`null`, `{"reload":true}`, `{"more":true}`, `{"private":1}`,
	} {
		client, server := net.Pipe()
		go func() {
			defer server.Close()
			var head [1]byte
			var body struct {
				ID   int
				Op   string
				Spec struct{ Label string }
			}
			if _, err := io.ReadFull(server, head[:]); err != nil || head[0] != 1 {
				return
			}
			if json.NewDecoder(server).Decode(&body) != nil || body.Op != "cancel" || body.ID != 1 || body.Spec.Label != s.Runs[0].label {
				return
			}
			io.WriteString(server, reply)
		}()
		err := sendCancel(client, s.Runs[0])
		client.Close()
		if (err == nil) != (reply == "{}") || err != nil && strings.Contains(err.Error(), "private") {
			t.Errorf("reply %q: unexpected %v", reply, err)
		}
	}
}

func TestDiscoverRefusesUnsafeDirectories(t *testing.T) {
	dir, err := os.MkdirTemp("/tmp", "ak-test-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	t.Setenv("AK_RIPSAW", "/usr/bin/false")
	t.Setenv("RIPSAW_HOME", dir)
	if _, err := Find(); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(dir, filepath.Join(dir, "link")); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{filepath.Join(dir, "link"), "relative", dir + strings.Repeat("a", 120)} {
		t.Setenv("RIPSAW_HOME", bad)
		if _, err := Find(); err == nil {
			t.Errorf("unsafe %s", bad)
		}
	}
	if err := os.Chmod(dir, 0755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("RIPSAW_HOME", dir)
	if _, err := Find(); err == nil {
		t.Fatal("nonprivate directory accepted")
	}
}

func TestQueryStopsDespiteInheritedPipe(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 80*time.Millisecond)
	defer cancel()
	start := time.Now()
	_, err := (Client{Path: "/bin/sh"}).query(ctx, "-c", "sleep 2 &")
	if err == nil || time.Since(start) > 1500*time.Millisecond {
		t.Fatalf("query was not bounded: %v, elapsed %s", err, time.Since(start))
	}
}

func TestStatusDoesNotExecuteClient(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)
	script := filepath.Join(dir, "ripsaw")
	if err := os.WriteFile(script, []byte("#!/bin/sh\necho ran > invoked\n"), 0700); err != nil {
		t.Fatal(err)
	}
	_, err := (Client{Home: dir, Path: script}).Status(t.Context())
	if err == nil {
		t.Fatal("unknown client accepted")
	}
	if _, err := os.Stat("invoked"); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("preflight launched a subprocess before exec")
	}
}

func TestCancellationSurvivesDrain(t *testing.T) {
	s, id, _ := fixture(t)
	s.Draining = true
	if s.Compatible() == nil {
		t.Fatal("new submission allowed across update")
	}
	if _, err := cancelTarget(s, s.PID, id); err != nil {
		t.Fatalf("cannot cancel an existing request: %v", err)
	}
}

func TestRefusesPipeAsBackendExecutable(t *testing.T) {
	dir, err := os.MkdirTemp("/tmp", "ak-fifo-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	path := filepath.Join(dir, "ripsaw")
	if err := syscall.Mkfifo(path, 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("AK_RIPSAW", path)
	t.Setenv("RIPSAW_HOME", dir)
	if _, err := Find(); err == nil {
		t.Error("executable FIFO would hang metadata inspection")
	}
}

func TestPoolIDBeforeFirstUse(t *testing.T) {
	root := t.TempDir()
	base := filepath.Join(root, "alias")
	if err := os.Symlink(root, base); err != nil {
		t.Fatal(err)
	}
	home := filepath.Join(base, "new")
	c := Client{Home: home}
	before := c.PoolID()
	if err := os.Mkdir(home, 0700); err != nil {
		t.Fatal(err)
	}
	if c.PoolID() != before {
		t.Fatal("pool ID changed after first launch")
	}
}

func TestRefusesMisdirectedEndpoint(t *testing.T) {
	dir, err := os.MkdirTemp("/tmp", "ak-endpoint-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	t.Setenv("RIPSAW_HOME", dir)
	t.Setenv("AK_RIPSAW", "/usr/bin/false")
	path := filepath.Join(dir, "pool.sock")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := Find(); err == nil {
		t.Error("ordinary file treated as idle server")
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("other-pool.sock", path); err != nil {
		t.Fatal(err)
	}
	if _, err := Find(); err == nil {
		t.Error("redirected pool uses unrelated crash guard")
	}
}

func TestLaunchPreflightHonorsPendingRelease(t *testing.T) {
	var s snapshot
	if err := json.Unmarshal([]byte(`{"pid":11,"pool_started_ms":5,"running":true,"budget":2,"pool_version":"v0.5.7","pending_release":"next"}`), &s); err != nil {
		t.Fatal(err)
	}
	s.ClientVersion = Release
	if !s.preflight().Draining || s.preflight().Compatible() == nil {
		t.Fatal("lightweight launch missed the stock update marker")
	}
}
