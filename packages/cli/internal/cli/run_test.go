package cli

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"agentkernel/packages/cli/internal/backend"
	"agentkernel/packages/cli/internal/identity"
)

func cleanEnv(t *testing.T) {
	t.Helper()
	for _, name := range []string{"AK_ACTIVE", "RIPSAW_ACTIVE", "AK_SESSION", "AK_PROJECT", "AK_TRUST_POOL",
		"MAKEFLAGS", "MFLAGS", "CARGO_MAKEFLAGS", "CARGO_BUILD_JOBS", "PWDEBUG", "AK_CARGO_VERSION",
		"AK_PLAYWRIGHT_VERSION", "APP_SANDBOX_CONTAINER_ID", "SANDBOX_RUNTIME", "CODEX_SANDBOX", "CODEX_SANDBOX_NETWORK_DISABLED", "FLATPAK_ID"} {
		t.Setenv(name, "")
	}
}

func TestParseSeparatesOptionsFromPayload(t *testing.T) {
	cleanEnv(t)
	t.Setenv("AK_SESSION", "inherited")
	var o options
	want := []string{"tool", "--workers", "7", "--", "$HOME", ""}
	got, err := o.parse(append([]string{"--trust-pool", "--timeout", "3s", "--memory=2GiB", "--disk", "512m", "--"}, want...))
	if err != nil || !slices.Equal(got, want) || !o.trust || o.timeout != 3*time.Second || o.memory != 2<<30 || o.disk != 512<<20 || o.session != "inherited" {
		t.Fatalf("bad options %+v, argv %q: %v", o, got, err)
	}
}

func TestRejectsAmbiguousOptions(t *testing.T) {
	for _, args := range [][]string{
		nil, {"--"}, {"cmd"}, {"--", ""}, {"--session", "--", "cmd"}, {"--workers", "0", "--", "cmd"},
		{"--timeout=-1s", "--", "cmd"}, {"--workers", "1", "--cargo-jobs", "2", "--", "cmd"},
		{"--direct", "--memory", "1", "--", "cmd"}, {"--direct", "--lock", "name", "--", "cmd"},
		{"--lock", "one", "--lock", "two", "--", "cmd"}, {"--lock", " ", "--", "cmd"},
		{"--session", strings.Repeat("a", 4097), "--", "cmd"},
	} {
		var o options
		if _, err := o.parse(args); err == nil {
			t.Errorf("accepted %q", args)
		}
	}
}

func TestResourceUnits(t *testing.T) {
	for input, want := range map[string]uint64{"10": 10, "10b": 10, "3K": 3 << 10, "3KiB": 3 << 10, "3MB": 3 << 20, "2g": 2 << 30, "1024TiB": 1 << 50} {
		var v uint64
		if err := sizeFlag(&v)(input); err != nil || v != want {
			t.Errorf("%q = %d: %v", input, v, err)
		}
	}
	for _, input := range []string{"", "0", "-2", "M", "1.5GB", "5G!", "1Gi", "1025T", "99999999999999999999T"} {
		var v uint64
		if sizeFlag(&v)(input) == nil {
			t.Errorf("accepted %q", input)
		}
	}
}

func TestNestedCannotPartiallyAcquire(t *testing.T) {
	cleanEnv(t)
	t.Setenv("RIPSAW_ACTIVE", "1")
	for _, o := range []options{
		{idFile: "receipt"}, {lock: "shared"}, {memory: 1}, {disk: 2},
		{timeout: time.Second}, {jobs: 4}, {workers: 2}, {groupBy: "session"},
	} {
		if _, err := o.plan([]string{"echo"}, "/"); err == nil {
			t.Errorf("silently dropped %+v", o)
		}
	}
	d, err := (options{}).plan([]string{"echo"}, "/")
	if err != nil || d.Mode != "inherit" {
		t.Fatalf("parent not inherited: %+v %v", d, err)
	}
}

func TestBackendReceivesEstimatesAndNeverUserArguments(t *testing.T) {
	cleanEnv(t)
	o := options{workers: 2, version: "1.62.1", lock: "private resource", memory: 4096, disk: 512, timeout: 2 * time.Second}
	d, err := o.plan([]string{"playwright", "test", "sensitive.test.ts"}, "/")
	if err != nil {
		t.Fatal(err)
	}
	tag := identity.New("secret-project", "secret-session", d.Tool, d.Mode, d.Workers, "lock")
	got := o.backendArgs("/ripsaw", "/ak", d, tag)
	want := []string{"/ripsaw", "run", "-j", tag.Label(d.Argv, o.lock), "--name", tag.Name(), "--max-job", "1",
		"--memory-need", "4096!", "--disk-need", "512", "-t", "2s", "--", "/ak", "_exec"}
	if !slices.Equal(got, want) {
		t.Fatal(got)
	}
	for _, s := range []string{"secret", "sensitive", "private", "--memory-max"} {
		if strings.Contains(strings.Join(got, " "), s) {
			t.Fatalf("unexpected %q", s)
		}
	}
	if !slices.Contains(d.Argv, "--workers=2") {
		t.Fatal("no planned worker setting")
	}
}

func TestEnvelopeRoundTrip(t *testing.T) {
	cleanEnv(t)
	t.Setenv(payloadKey, "old")
	t.Setenv("AK_REQUEST_ID", "old")
	t.Setenv("KEEP_ME", "a=b c")
	argv := []string{"argv0", "\xff", "💻", "", "a b\n'\t", "--", "$(touch file)", ""}
	env, err := stageEnvironment("/bin/tool", argv, options{session: "session"}, "fresh")
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(env, "KEEP_ME=a=b c") || !slices.Contains(env, "AK_REQUEST_ID=fresh") ||
		slices.Contains(env, "AK_REQUEST_ID=old") || slices.Contains(env, payloadKey+"=old") {
		t.Fatal("bad environment merge")
	}
	for _, entry := range env {
		if value, ok := strings.CutPrefix(entry, payloadKey+"="); ok {
			path, got, err := unpack(value)
			if err != nil || path != "/bin/tool" || !reflect.DeepEqual(got, argv) {
				t.Fatalf("envelope corrupted: %q %q %v", path, got, err)
			}
			return
		}
	}
	t.Fatal("missing envelope")
}

func TestIDFileExclusive(t *testing.T) {
	file := filepath.Join(t.TempDir(), "receipt")
	if err := writeID(file, "first"); err != nil {
		t.Fatal(err)
	}
	if err := writeID(file, "second"); !errors.Is(err, os.ErrExist) {
		t.Fatal(err)
	}
	stat, err := os.Stat(file)
	if err != nil || stat.Mode().Perm()&0077 != 0 {
		t.Fatalf("insecure file: %v", err)
	}
	if data, err := os.ReadFile(file); err != nil || string(data) != "first\n" {
		t.Fatalf("file overwritten %q", data)
	}
}

func TestPreflightRejectsImpossibleNeeds(t *testing.T) {
	for _, o := range []options{{memory: 1 << 50}, {disk: 1 << 50}} {
		if err := o.preflight(backend.Status{}, t.TempDir()); err == nil {
			t.Errorf("accepted impossible %+v", o)
		}
	}
	if err := (options{}).preflight(backend.Status{Pool: backend.Pool{Pressure: true}}, "/"); err == nil {
		t.Fatal("ignored pressure")
	}
}

func TestNoUnprotectedFallback(t *testing.T) {
	cleanEnv(t)
	t.Setenv("AK_RIPSAW", "relative")
	if code := run([]string{"--", "missing"}); code != 2 {
		t.Fatalf("no trust: %d", code)
	}
	if code := run([]string{"--trust-pool", "--", "missing"}); code != 1 {
		t.Fatalf("missing backend: %d", code)
	}
	t.Setenv("CODEX_SANDBOX", "seatbelt")
	if boundary() == nil || run([]string{"--trust-pool", "--", "missing"}) != 1 {
		t.Fatal("restricted delegation")
	}
	if stage(nil) != 126 {
		t.Fatal("unguarded internal launch")
	}
}

func TestDryRunIsPassive(t *testing.T) {
	cleanEnv(t)
	t.Setenv("AK_RIPSAW", "does-not-exist")
	out := filepath.Join(t.TempDir(), "out")
	file, err := os.Create(out)
	if err != nil {
		t.Fatal(err)
	}
	old := os.Stdout
	os.Stdout = file
	defer func() { os.Stdout = old }()
	code := Main([]string{"run", "--dry-run", "--workers", "2", "--tool-version=1.62.1", "--", "playwright", "test", "private-value"}, "v1")
	if err = file.Close(); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(out)
	if code != 0 || err != nil || !json.Valid(data) || bytes.Contains(data, []byte("private-value")) || !bytes.Contains(data, []byte(`"workers":2`)) {
		t.Fatalf("dry-run %d %q: %v", code, data, err)
	}
}

func FuzzUnpack(f *testing.F) {
	for _, s := range []string{"", "invalid", "LwBhAA", "L2Jpbi9zaABzaA"} {
		f.Add(s)
	}
	f.Fuzz(func(t *testing.T, raw string) {
		path, argv, err := unpack(raw)
		if err == nil && (!filepath.IsAbs(path) || len(argv) == 0 || argv[0] == "") {
			t.Fatal("unsafe launch")
		}
	})
}

func TestResolvePreservesSymlinkDotDot(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "real", "leaf"), 0700); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(dir, "link")
	if err := os.Symlink(filepath.Join(dir, "real", "leaf"), link); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "real", "tool"), []byte("#!/bin/sh\n"), 0700); err != nil {
		t.Fatal(err)
	}
	for _, input := range []string{link + "/../tool", "./link/../tool"} {
		t.Chdir(dir)
		path, err := resolve(input)
		if err != nil {
			t.Fatal(err)
		}
		actual, err := os.Stat(path)
		want, _ := os.Stat(input)
		if err != nil || !os.SameFile(actual, want) {
			t.Errorf("changed executable selected for %q: %s", input, path)
		}
	}
}

func TestDirectLookupExitCodes(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "not-executable")
	if err := os.WriteFile(file, nil, 0600); err != nil {
		t.Fatal(err)
	}
	for path, want := range map[string]int{dir: 126, file: 126, file + "-missing": 127} {
		if code := execute([]string{path}); code != want {
			t.Errorf("got %d want %d", code, want)
		}
	}
}

func TestRunHelpExcludesEnvironmentValues(t *testing.T) {
	t.Setenv("AK_SESSION", "SECRET-SESSION")
	t.Setenv("AK_PROJECT", "SECRET-PROJECT")
	out := filepath.Join(t.TempDir(), "help")
	f, err := os.Create(out)
	if err != nil {
		t.Fatal(err)
	}
	old := os.Stderr
	os.Stderr = f
	defer func() { os.Stderr = old }()
	code := run([]string{"--help"})
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(out)
	if err != nil || code != 0 || len(data) < 20 || bytes.Contains(data, []byte("SECRET")) {
		t.Fatal("help disclosed environment or failed")
	}
}

func TestImpossibleExplicitDiskReserve(t *testing.T) {
	o := options{disk: 4096}
	if err := o.preflight(backend.Status{Pool: backend.Pool{DiskReserve: 1 << 50}}, t.TempDir()); err == nil {
		t.Error("impossible explicit disk reserve left to block forever")
	}
}

func TestLargeCommandFramesAreBounded(t *testing.T) {
	argv := []string{"tool", strings.Repeat("xyz", 44000), "tail"}
	env, err := stageEnvironment("/tool", argv, options{}, "test")
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range env {
		if len(entry) >= 128<<10 && strings.HasPrefix(entry, payloadKey) {
			t.Fatal("one environment entry exceeds common Linux per-string ARG_MAX")
		}
	}
}

func TestSessionGroupingIsAnExplicitChoice(t *testing.T) {
	cleanEnv(t)
	for _, prefix := range [][]string{
		{"--group-by", "session"},
		{"--group-by", "agent", "--session", "A"},
		{"--group-by", "session", "--session", "A", "--lock", "disk"},
		{"--group-by", "session", "--session", "A", "--direct"},
	} {
		var o options
		if _, err := o.parse(append(prefix, "--", "true")); err == nil {
			t.Errorf("accepted %v", prefix)
		}
	}
	var opt options
	if _, err := opt.parse([]string{"--group-by", "session", "--session", "root-A", "--", "true"}); err != nil {
		t.Fatalf("cannot request an upstream project per session: %v", err)
	}
}

func TestPreflightRejectsLossyWorkingDirectory(t *testing.T) {
	if err := (options{}).preflight(backend.Status{}, "/work/\xff"); err == nil {
		t.Fatal("non-UTF-8 working directory can change in backend JSON")
	}
}
