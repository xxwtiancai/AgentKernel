package cli

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"

	"agentkernel/packages/cli/internal/backend"
	"agentkernel/packages/cli/internal/identity"
)

// Capture just the public program output. Expected diagnostics remain on
// stderr so that they cannot make a malformed JSON response pass a test.
func capture(t *testing.T, command func() int) (int, string) {
	t.Helper()
	f, err := os.CreateTemp(t.TempDir(), "stdout")
	if err != nil {
		t.Fatal(err)
	}
	old := os.Stdout
	os.Stdout = f
	defer func() { os.Stdout = old }()
	code := command()
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	out, err := os.ReadFile(f.Name())
	if err != nil {
		t.Fatal(err)
	}
	return code, string(out)
}

func TestPublicCommandBoundaries(t *testing.T) {
	cleanEnv(t)
	t.Setenv("AK_RIPSAW", "unavailable")
	for _, test := range []struct {
		args     []string
		code     int
		contains string
	}{
		{nil, 0, "ak run"},
		{[]string{"--help"}, 0, "ak cancel"},
		{[]string{"version"}, 0, "test-release"},
		{[]string{"version", "extra"}, 2, ""},
		{[]string{"unexpected"}, 2, ""},
		{[]string{"status", "extra"}, 2, ""},
		{[]string{"why", "1"}, 2, ""},
		{[]string{"cancel", "--json", "1"}, 2, ""},
		{[]string{"replay"}, 2, ""},
		{[]string{"replay", "does-not-exist"}, 1, ""},
		{[]string{"replay", "../../../../examples/replay/mixed.json"}, 0, `"mode":"offline"`},
		{[]string{"doctor"}, 1, "Unavailable"},
		{[]string{"doctor", "--json"}, 1, `"ready":false`},
		{[]string{"status", "--json"}, 1, `"state":"unknown"`},
		{[]string{"_exec"}, 126, ""},
	} {
		code, body := capture(t, func() int { return Main(test.args, "test-release") })
		if code != test.code || !strings.Contains(body, test.contains) || test.contains == "" && body != "" {
			t.Errorf("ak %q returned %d %q", test.args, code, body)
		}
		if code != 2 && slices.Contains(test.args, "--json") && !json.Valid([]byte(body)) {
			t.Errorf("invalid JSON for %q", test.args)
		}
	}
}

func TestReceiptErrorsCannotClaimSuccess(t *testing.T) {
	id := identity.New("app", "", "unknown", "preserve", 0, "project").ID
	for err, want := range map[error]string{backend.ErrNotFound: "no_receipt", backend.ErrAmbiguous: "ambiguous"} {
		code, data := capture(t, func() int { return inspectionError(err, id, true) })
		var row struct {
			ID, State, Reason string
			Exit              *int `json:"exit_code"`
		}
		if code == 0 || json.Unmarshal([]byte(data), &row) != nil || row.Exit != nil ||
			row.ID != id || row.State != "unknown" || row.Reason != want {
			t.Fatalf("unsafe output %d %q", code, data)
		}
	}
}

func TestHumanDiagnosticsIncludeActionableWait(t *testing.T) {
	cleanEnv(t)
	t.Setenv("AK_TRUST_POOL", "1")
	s := backend.Status{Pool: backend.Pool{ID: "example", ClientVersion: backend.Release}}
	r := backend.Run{Tag: identity.New("repo", "root", "cargo", "jobserver", 3, "project"),
		State: "waiting", BlockedBy: "memory need", Need: 65536, Source: "pinned", QueueMS: 415, Disk: 512}
	code, out := capture(t, func() int {
		printStatus(s)
		s.Running = true
		s.PoolVersion = backend.Release
		printStatus(s)
		s.Runs = []backend.Run{r}
		printRun(r)
		return doctor(s, nil, "test", false)
	})
	if code != 0 {
		t.Fatal(out)
	}
	for _, expected := range []string{"idle", "No live", r.ID, "415ms", "memory need", "pinned", "512", "jobserver 3", "operator assertion"} {
		if !strings.Contains(out, expected) {
			t.Fatalf("missing %q in %q", expected, out)
		}
	}
}

func TestGuardFailsClosedOnBusyOrRedirectedKey(t *testing.T) {
	dir, err := os.MkdirTemp("/tmp", "ak-guard-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	t.Setenv("RIPSAW_HOME", dir)
	t.Setenv("AK_RIPSAW", "/usr/bin/false")
	key := identity.Digest("lock", "same")
	fd, err := guard(key)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := guard(key); err == nil {
		t.Error("two live holders")
	}
	if err := syscall.Close(fd); err != nil {
		t.Fatal(err)
	}
	if _, err := guard("../other"); err == nil {
		t.Error("invalid key")
	}
	other := identity.Digest("lock", "redirected")
	if err := os.Symlink("ak-"+key+".lock", filepath.Join(dir, "ak-"+other+".lock")); err != nil {
		t.Fatal(err)
	}
	if _, err := guard(other); err == nil {
		t.Error("followed symbolic link")
	}
}

func TestEnvelopeIsRemovedBeforeTheTarget(t *testing.T) {
	want := []string{"tool", "", strings.Repeat("abc", 60000), "trailing"}
	entries, err := stageEnvironment("/tool", want, options{}, "fresh")
	if err != nil {
		t.Fatal(err)
	}
	keys := []string{}
	for _, entry := range entries {
		k, v, _ := strings.Cut(entry, "=")
		if strings.HasPrefix(k, payloadKey) {
			keys = append(keys, k)
			t.Setenv(k, v)
		}
	}
	path, argv, err := readEnvelope()
	if err != nil || path != "/tool" || !slices.Equal(want, argv) || len(keys) < 2 {
		t.Fatal("chunked arguments did not round trip")
	}
	for _, k := range keys {
		if _, ok := os.LookupEnv(k); ok {
			t.Fatal("argument payload leaked")
		}
	}
	t.Setenv(payloadKey, strings.Repeat("A", chunkSize))
	if _, _, err := readEnvelope(); err == nil {
		t.Fatal("accepted an incomplete envelope")
	}
}
