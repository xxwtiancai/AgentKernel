package cli

import (
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"agentkernel/packages/cli/internal/backend"
)

func TestServeRequiresDedicatedHelper(t *testing.T) {
	cleanEnv(t)
	for _, wrong := range []string{"ak-pool", "/bin/sh", filepath.Join(t.TempDir(), "missing")} {
		t.Setenv("AK_POOL", wrong)
		if _, err := poolExecutable(); err == nil {
			t.Fatalf("accepted incompatible helper %q", wrong)
		}
		if code := Main([]string{"serve"}, "test"); code != 1 {
			t.Errorf("untrusted helper %q, code %d", wrong, code)
		}
	}
}

func TestInteractiveRequiresPoolApproval(t *testing.T) {
	cleanEnv(t)
	for _, args := range [][]string{{"--direct", "--interactive"}, {"--interactive", "--lock", "x"}, {"--interactive", "--transport=cli"}, {"--transport=garbled"}} {
		var o options
		if _, err := o.parse(append(args, "--", "true")); err == nil {
			t.Fatalf("accepted invalid flags %v", args)
		}
	}
	var opt options
	if _, err := opt.parse([]string{"--interactive", "--", "true"}); err != nil {
		t.Fatal(err)
	}
	s := backend.Status{Pool: backend.Pool{ClientVersion: backend.Release, PoolVersion: backend.Release}, Running: true}
	if err := opt.preflight(s, "/"); err == nil || !strings.Contains(err.Error(), "interactive") {
		t.Fatalf("missing interactive gate: %v", err)
	}
	t.Setenv("RIPSAW_ACTIVE", "1")
	if _, err := opt.plan([]string{"true"}, "/"); err == nil {
		t.Fatal("inner priority should fail")
	}
}

func TestPoolIsNotAStockClient(t *testing.T) {
	s := backend.Status{Pool: backend.Pool{ClientVersion: backend.Release, PoolVersion: backend.PoolVersion}, Running: true}
	if err := s.Compatible(); err != nil {
		t.Fatal(err)
	}
	s.ClientVersion = backend.PoolVersion
	if err := s.Compatible(); err == nil {
		t.Fatal("accepted server as the installed stock client")
	}
}

func TestManagedEnvironmentHasNoCommand(t *testing.T) {
	cleanEnv(t)
	t.Setenv(payloadKey, "stale")
	t.Setenv(lockKey, "stale")
	t.Setenv("TOKEN", "kept")
	env, err := managedEnvironment(options{session: "child"}, "id")
	if err != nil || !slices.Contains(env, "TOKEN=kept") || !slices.Contains(env, "AK_SESSION=child") {
		t.Fatal("unexpected environment")
	}
	for _, entry := range env {
		if strings.HasPrefix(entry, payloadKey) || strings.HasPrefix(entry, lockKey) {
			t.Fatal("stale command material")
		}
	}
}
