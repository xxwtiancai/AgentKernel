package adapter

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"
)

func options(t *testing.T) Options {
	t.Helper()
	return Options{
		Env:               []string{"HOME=" + t.TempDir()},
		Dir:               t.TempDir(),
		CargoJobs:         6,
		PlaywrightWorkers: 3,
		CargoVersion:      "cargo 1.90.0 (840b83a10 2025-07-30)\n",
		PlaywrightVersion: "Version 1.56.0\n",
		Jobserver:         true,
	}
}

func mustPlan(t *testing.T, opts Options, argv ...string) Decision {
	t.Helper()
	before := slices.Clone(argv)
	d, err := Plan(argv, opts)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(before, argv) {
		t.Fatalf("Plan modified the original command %q", before)
	}
	if d.Mode != "workers" && !slices.Equal(d.Argv, before) {
		t.Fatalf("unexpected argv change in mode %s", d.Mode)
	}
	if d.Mode != "jobserver" && (d.Jobs != 0 || len(d.BackendArgs()) != 0) {
		t.Fatalf("unexpected jobserver in mode %s", d.Mode)
	}
	if d.Mode != "workers" && d.Workers != 0 {
		t.Fatalf("unexpected worker control in mode %s", d.Mode)
	}
	return d
}

func TestCargoJobserver(t *testing.T) {
	opts := options(t)
	for _, argv := range [][]string{
		{"cargo", "build", "--release", "-pmyjob"},
		{"/opt/bin/cargo", "check", "-Fmy_json", "--all-targets"},
		{"./cargo", "test", "--offline", "--", "--test-threads=2", "-j", "3"},
	} {
		d := mustPlan(t, opts, argv...)
		if d.Tool != "cargo" || d.Mode != "jobserver" || d.Reason != "cargo_jobserver" || d.Jobs != 6 ||
			!slices.Equal(d.BackendArgs(), []string{"--jobserver", "--jobserver-max", "6"}) {
			t.Errorf("got %+v for %q", d, argv)
		}
	}
	opts.CargoJobs = 1
	opts.CargoVersion = "1.100.0"
	opts.Env = append(opts.Env, "MAKEFLAGS=kw --silent")
	if d := mustPlan(t, opts, "cargo", "build"); d.Jobs != 1 {
		t.Errorf("single implicit slot lost: %+v", d)
	}
}

func TestPlaywrightWorkers(t *testing.T) {
	opts := options(t)
	argv := []string{"./node_modules/.bin/playwright", "test", "--config=dynamic.ts", "-gjob.*", "two words", "", "--", "--workers=5"}
	d := mustPlan(t, opts, argv...)
	want := []string{argv[0], "test", "--workers=3", "--config=dynamic.ts", "-gjob.*", "two words", "", "--", "--workers=5"}
	if d.Tool != "playwright" || d.Mode != "workers" || d.Reason != "playwright_workers" || d.Workers != 3 || !slices.Equal(d.Argv, want) {
		t.Fatalf("got %+v, want argv %q", d, want)
	}
	opts.PlaywrightVersion = "1.62.1"
	opts.Env = append(opts.Env, "PWDEBUG=0")
	if got := mustPlan(t, opts, "playwright", "test").Workers; got != 3 {
		t.Errorf("got %d workers, want 3", got)
	}
}

func TestExplicitArgumentsAndUnsupportedForms(t *testing.T) {
	opts := options(t)
	for _, tc := range []struct {
		reason string
		args   []string
	}{
		{"explicit_jobs", []string{"cargo", "test", "-j", "1"}},
		{"explicit_jobs", []string{"cargo", "build", "-j4"}},
		{"explicit_jobs", []string{"cargo", "check", "-qj=3"}},
		{"explicit_jobs", []string{"cargo", "build", "--jobs=default"}},
		{"explicit_jobs", []string{"cargo", "test", "--jobs", "-1"}},
		{"explicit_jobs", []string{"cargo", "build", "--jobs"}},
		{"cargo_config", []string{"cargo", "check", "--config", "build.jobs=2"}},
		{"cargo_config", []string{"cargo", "build", "--config=override.toml"}},
		{"cargo_config", []string{"cargo", "build", "-Zunstable-options", "-C", "subdir"}},
		{"informational", []string{"cargo", "test", "-h"}},
		{"explicit_workers", []string{"playwright", "test", "--workers", "50%"}},
		{"explicit_workers", []string{"playwright", "test", "--workers=1"}},
		{"explicit_workers", []string{"playwright", "test", "-j", "2"}},
		{"explicit_workers", []string{"playwright", "test", "-j4"}},
		{"explicit_workers", []string{"playwright", "test", "-xj2"}},
		{"ambiguous_separator", []string{"playwright", "test", "--grep", "--", "--workers=1"}},
		{"interactive", []string{"playwright", "test", "--debug"}},
		{"interactive", []string{"playwright", "test", "--debug=cli"}},
		{"interactive", []string{"playwright", "test", "--ui"}},
		{"interactive", []string{"playwright", "test", "--ui-port=1234"}},
		{"informational", []string{"playwright", "test", "--list"}},
		{"informational", []string{"playwright", "test", "--help"}},
		{"unsupported_command", []string{"cargo", "+nightly", "build"}},
		{"unsupported_command", []string{"cargo", "--config", "build.jobs=1", "build"}},
		{"unsupported_command", []string{"cargo", "custom"}},
		{"unsupported_command", []string{"playwright", "install"}},
		{"unsupported_command", []string{"playwright/", "test"}},
		{"unsupported_command", []string{"npx", "playwright", "test"}},
		{"unsupported_command", []string{"npm", "exec", "--", "playwright", "test"}},
		{"unsupported_command", []string{"sh", "-c", "cargo build"}},
		{"unsupported_command", []string{"app"}},
	} {
		d := mustPlan(t, opts, tc.args...)
		if d.Mode != "preserve" || d.Reason != tc.reason {
			t.Errorf("got %+v, want preserve/%s", d, tc.reason)
		}
	}
}

func TestOptInCapabilityAndVersions(t *testing.T) {
	opts := options(t)
	check := func(tool, subcommand, reason string, o Options) {
		t.Helper()
		d := mustPlan(t, o, tool, subcommand)
		if d.Mode != "preserve" || d.Reason != reason {
			t.Errorf("got %+v, want preserve/%s", d, reason)
		}
	}
	check("cargo", "build", "no_limit", Options{})
	check("playwright", "test", "no_limit", Options{})
	opts.Jobserver = false
	check("cargo", "build", "jobserver_unavailable", opts)
	opts.Jobserver = true
	for _, v := range []string{"", "1.55.0", "Version 1.90.0", "cargo 1.89.9", "1.98", "2.0.0", "cargo 1.100.0-nightly"} {
		opts.CargoVersion = v
		check("cargo", "build", "unsupported_version", opts)
	}
	for _, v := range []string{"", "1.55.9", "cargo 1.95.0", "Version 1.63.0-alpha", "2.0.0", "untrusted 1.60.0"} {
		opts.PlaywrightVersion = v
		check("playwright", "test", "unsupported_version", opts)
	}
	opts.Env = append(opts.Env, "PWDEBUG=1")
	check("playwright", "test", "interactive", opts)
}

func TestInvalidInputs(t *testing.T) {
	for _, tc := range []struct {
		argv []string
		opts Options
	}{
		{nil, Options{}},
		{[]string{""}, Options{}},
		{[]string{"cargo", "build", "bad\x00argument"}, Options{}},
		{[]string{"cargo", "build"}, Options{CargoJobs: -1}},
		{[]string{"playwright", "test"}, Options{PlaywrightWorkers: -1}},
	} {
		if _, err := Plan(tc.argv, tc.opts); err == nil {
			t.Errorf("expected error for %+v", tc)
		}
	}
}

func TestDecisionPrivacyAndOwnership(t *testing.T) {
	opts := options(t)
	opts.Env = append(opts.Env, "TOKEN=secret-env")
	args := []string{"/secret-path/my-wrapper", "secret-argument"}
	d := mustPlan(t, opts, args...)
	b, err := json.Marshal(d)
	if err != nil || strings.Contains(string(b), "secret") {
		t.Fatalf("diagnostic leaked context: %s, err %v", b, err)
	}
	d.Argv[1] = "changed"
	if args[1] != "secret-argument" {
		t.Error("Decision shares mutable argument storage")
	}
}

func FuzzPlaywrightArgumentBoundaries(f *testing.F) {
	for _, s := range []string{"", "--", "-j2", "--workers=3", "--debug", "x y", "雪", "'$(echo x)'", "\n"} {
		f.Add(s)
	}
	f.Fuzz(func(t *testing.T, arg string) {
		if strings.IndexByte(arg, 0) >= 0 {
			t.Skip()
		}
		opts := Options{PlaywrightVersion: "1.62.0", PlaywrightWorkers: 2}
		d := mustPlan(t, opts, "playwright", "test", "--", arg)
		if !slices.Equal(d.Argv, []string{"playwright", "test", "--workers=2", "--", arg}) {
			t.Fatalf("lost a positional argument in %q", d.Argv)
		}
	})
}
