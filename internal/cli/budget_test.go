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

func TestWorkerPolicyPreservesExplicitControls(t *testing.T) {
	for _, key := range []string{"GOMAXPROCS", "GOFLAGS", "CARGO_BUILD_JOBS", "CARGO_MAKEFLAGS", "MAKEFLAGS", "MFLAGS"} {
		t.Setenv(key, "")
	}
	if workerSetting([]string{"go", "test"}, 2) != "GOMAXPROCS=2" {
		t.Fatal("missing adaptive worker setting")
	}
	for _, args := range [][]string{
		{"go", "build", "-p", "3"}, {"go", "test", "-parallel=4"},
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
