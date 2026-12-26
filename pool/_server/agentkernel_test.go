package main

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/shreeve/ripsaw/internal/cgroup"
	"github.com/shreeve/ripsaw/internal/identity"
	"github.com/shreeve/ripsaw/internal/pool"
	"github.com/shreeve/ripsaw/internal/pressure"
)

func akRequest(t *testing.T) *client {
	t.Helper()
	tag := identity.New("dir", "root", "unknown", "preserve", 0, "session")
	label := tag.Label([]string{"tool"}, "")
	project, _, _ := strings.Cut(label, ":")
	return &client{request: request{
		Op: "ak-run-v1", Spec: pool.Spec{Name: tag.Name(), Project: project, Label: label, Count: 1, Weight: 1},
		Payload: []byte("/bin/echo\x00echo\x00ab\xff\x00\x00secret"), Dir: "/tmp", Receipt: true, Notices: true,
		Env: []string{"AK_ACTIVE=1", "AK_REQUEST_ID=" + tag.ID, "AK_SESSION=root", "AK_PROJECT=dir"},
	}}
}

func TestAKDecodeAndRedaction(t *testing.T) {
	c := akRequest(t)
	if err := c.parseAttached(); err != nil {
		t.Fatal(err)
	}
	if !c.Spec.AKManaged || len(c.argv) != 4 || c.argv[1] != "ab\xff" || c.argv[2] != "" || c.executable != "/bin/echo" || c.Payload != nil {
		t.Fatal("bad launch")
	}
	if err := validate(c.request); err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(c.Args)
	if strings.Contains(string(data), "secret") || c.Spec.AKRoot == "" {
		t.Fatal("leaked command or missing root")
	}
}

func TestAKMalformed(t *testing.T) {
	for i, change := range []func(*client){
		func(c *client) { c.Payload = []byte("bad") },
		func(c *client) { c.Payload = []byte("/bin/echo\x00") },
		func(c *client) { c.Detach = true },
		func(c *client) { c.Spec.Name = "unknown" },
		func(c *client) { c.Spec.Count = 2 },
		func(c *client) { c.Spec.Solo = true },
		func(c *client) { c.Spec.Retries = 1 },
		func(c *client) { c.Spec.MaxLabel = 1 },
		func(c *client) { c.Spec.Label = "other:name" },
		func(c *client) { c.Spec.After = []int{1} },
		func(c *client) { c.Receipt = false },
		func(c *client) { c.Path = "/somewhere" },
		func(c *client) { c.Env = nil },
		func(c *client) { c.Env = append(c.Env, "AK_ACTIVE=0") },
		func(c *client) { c.Env = append(c.Env, "AK_REQUEST_ID=other") },
		func(c *client) { c.Env = append(c.Env, "K=v\x00w") },
		func(c *client) { c.Dir = "/tmp/path\x00" },
	} {
		c := akRequest(t)
		change(c)
		if c.parseAttached() == nil {
			t.Errorf("accepted bad request %d", i)
		}
	}
}

func TestAKPreflightDoesNotCopyPrivateState(t *testing.T) {
	s := server{pool: pool.New(2, 2, 50*time.Millisecond), began: time.Unix(500, 0), cfg: config{hostIdle: true, akBurst: true, akInteractive: true}}
	s.pool.SetPressure(pressure.Critical)
	s.pool.Add(pool.Spec{Label: "private:job", Count: 1})
	status := s.preflight()
	if status.PoolVersion != "akpool-v1" || status.PID <= 0 || status.Budget != 2 || len(status.Jobs) != 0 ||
		len(status.Tasks) != 0 || status.AKProfile != "balanced" || !status.AKInteractive || !status.Pressure {
		t.Fatalf("bad launch handshake: %+v", status)
	}
}

func TestAKRejectsHiddenPreference(t *testing.T) {
	c := akRequest(t)
	c.Interactive = true
	if c.parseAttached() == nil {
		t.Fatal("request with priority absent from the public receipt was accepted")
	}
}

func TestAKDefaultBudgetTracksQuota(t *testing.T) {
	c := defaults()
	c.akAuto = true
	s := server{pool: pool.New(2, 2, 100*time.Millisecond), cfg: c}
	for _, tt := range []struct{ quota, want int }{{10, 2}, {1, 1}, {3, 2}} {
		s.applyCapacity(cgroup.Capacity{Automatic: tt.quota})
		if s.pool.Budget != tt.want {
			t.Fatalf("quota %d, got %d", tt.quota, s.pool.Budget)
		}
	}
	next, err := s.cfg.apply(changes{AutoCPUs: true}, 0)
	if err != nil || next.akAuto {
		t.Fatal("explicit upstream auto budget lost")
	}
}

func TestAKPriorityNeedsOperatorOptIn(t *testing.T) {
	c := akRequest(t)
	c.Interactive = true
	c.Spec.Name += ".i"
	if err := c.parseAttached(); err != nil {
		t.Fatal(err)
	}
	s := server{}
	if err := s.prepareAK(c); err == nil {
		t.Fatal("accepted without explicit operator consent")
	}
	s.cfg.akInteractive = true
	if err := s.prepareAK(c); err != nil || !c.Spec.AKInteractive || c.Spec.Project != "ak-"+identity.Digest("project", "dir") {
		t.Fatalf("authorized priority or grouped project lost: %v", err)
	}
	if lowerPriority(0, 8) || lowerPriority(1, 0) {
		t.Fatal("adjusted unrelated process")
	}
}
