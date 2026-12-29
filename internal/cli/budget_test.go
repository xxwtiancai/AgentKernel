package cli

import "testing"

func TestAdmissionRespondsToHeadroom(t *testing.T) {
	for _, tc := range []struct {
		c     capacity
		slots int
		want  int
	}{
		{capacity{cpus: 8}, 2, 2},
		{capacity{cpus: 1}, 2, 1},
		{capacity{cpus: 8, available: 64 << 20}, 2, 1},
		{capacity{cpus: 8, memoryLow: true}, 2, 1},
		{capacity{cpus: 8, cpuBusy: true}, 2, 2},
		{capacity{cpus: 8, cpuBusy: true}, 6, 2},
		{capacity{cpus: 8, warning: true}, 6, 2},
		{capacity{cpus: 8}, 1, 1},
	} {
		b := budget(tc.c, tc.slots)
		if b.Limit != tc.want || b.Workers < 1 {
			t.Fatalf("budget(%+v) = %+v", tc, b)
		}
	}
}

func TestWorkerBudgets(t *testing.T) {
	if b := budget(capacity{cpus: 4}, 3); b.QuietWorkers != 2 {
		t.Fatalf("lost spare worker: %+v", b)
	}
	for _, tc := range []struct {
		host           capacity
		slots, workers int
	}{
		{capacity{cpus: 8}, 3, 2},
		{capacity{cpus: 4}, 3, 1},
		{capacity{cpus: 3}, 2, 2},
		{capacity{cpus: 12, cpuBusy: true}, 3, 2},
		{capacity{cpus: 12, warning: true}, 3, 1},
		{capacity{cpus: 8, memoryLow: true}, 3, 1},
	} {
		if got := budget(tc.host, tc.slots); got.Workers != tc.workers {
			t.Fatalf("budget(%+v) = %+v, want %d workers", tc.host, got, tc.workers)
		}
	}
}

func TestCompileShareRespectsPressure(t *testing.T) {
	b := budget(capacity{cpus: 4}, 3)
	if launchWorkers([]string{"go", "build"}, b) != 2 ||
		launchWorkers([]string{"go", "-C", "src", "build"}, b) != 2 ||
		launchWorkers([]string{"go", "test"}, b) != 1 ||
		launchWorkers([]string{"cargo", "build"}, b) != 1 {
		t.Fatal("unexpected worker split")
	}
	b = budget(capacity{cpus: 4, warning: true}, 3)
	if launchWorkers([]string{"go", "build"}, b) != 1 {
		t.Fatal("compilation bypassed memory warning")
	}
}

func TestWorkerPolicyPreservesExplicitControls(t *testing.T) {
	for _, key := range []string{"GOMAXPROCS", "GOFLAGS", "CARGO_BUILD_JOBS", "CARGO_MAKEFLAGS", "MAKEFLAGS", "MFLAGS"} {
		t.Setenv(key, "")
	}
	if workerSetting([]string{"go", "test"}, 2) != "GOMAXPROCS=2" {
		t.Fatal("missing adaptive worker setting")
	}
	for _, args := range [][]string{
		{"go", "build", "-p", "3"}, {"go", "test", "-parallel=4"}, {"go", "test", "-bench=."},
		{"cargo", "test", "--jobs=4"}, {"cargo", "build", "-j2"}, {"npm", "test"},
	} {
		if got := workerSetting(args, 2); got != "" {
			t.Errorf("%v unexpectedly got %s", args, got)
		}
	}
	t.Setenv("GOMAXPROCS", "8")
	t.Setenv("MAKEFLAGS", "--jobserver-auth=3,4")
	if workerSetting([]string{"go", "test"}, 2) != "" || workerSetting([]string{"cargo", "build"}, 2) != "" {
		t.Fatal("overrode explicit concurrency")
	}
}
