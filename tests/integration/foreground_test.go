//go:build integration

// Run against stock Ripsaw, or supply AK_TEST_POOL to exercise ak serve.
// The no-server cases deliberately keep the normal stock cold start.
// Every test has its own home and bounded commands, including the server.
package integration

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"
)

type run struct {
	Interactive bool `json:"interactive"`
	ID          string
	State       string
	Job         int    `json:"job_id"`
	Root        string `json:"root_session"`
	Mode        string `json:"mode"`
	Limit       int    `json:"limit"`
	Held        string `json:"blocked_by"`
	Started     int64  `json:"started_ms"`
	Exit        *int   `json:"exit_code"`
	Need        uint64 `json:"memory_need_bytes"`
	Source      string `json:"memory_need_source"`
	Disk        uint64 `json:"disk_need_bytes"`
}

type status struct {
	Nice        int  `json:"ak_nice"`
	Adjusted    int  `json:"ak_nice_starts"`
	Reserve     bool `json:"ak_reserve"`
	Native      bool `json:"ak_native"`
	PID         int
	Pool        string `json:"pool_id"`
	Version     string `json:"pool_version"`
	Profile     string `json:"ak_profile"`
	Overlaps    int    `json:"ak_overlaps"`
	Inline      int    `json:"ak_inline_starts"`
	Interactive bool   `json:"ak_interactive"`
	Runs        []run
}

type pool struct {
	t                           *testing.T
	home, ak, ripsaw, optimized string
	server                      *exec.Cmd
}

func TestForeground(t *testing.T) {
	ak := filepath.Join(t.TempDir(), "ak")
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Minute)
	defer cancel()
	if out, err := exec.CommandContext(ctx, "go", "build", "-o", ak, "../../packages/cli/cmd/ak").CombinedOutput(); err != nil {
		t.Fatalf("build ak: %v\n%s", err, out)
	}
	ripsaw := os.Getenv("AK_RIPSAW")
	if ripsaw == "" {
		ripsaw = "ripsaw"
	}
	bin, err := exec.LookPath(ripsaw)
	if err != nil {
		t.Fatalf("install Ripsaw v0.5.7 or set AK_RIPSAW: %v", err)
	}
	bin, err = filepath.Abs(bin)
	if err != nil {
		t.Fatal(err)
	}
	optimized := os.Getenv("AK_TEST_POOL")
	if optimized != "" && !filepath.IsAbs(optimized) {
		t.Fatal("AK_TEST_POOL must be an absolute path")
	}
	type testCase struct {
		name  string
		slots int
		test  func(*pool)
	}
	cases := []testCase{
		{"first-use", 0, firstUse},
		{"sibling-install", 0, siblingInstall},
		{"session-labels", 2, sessionLabels},
		{"streams-and-receipt", 2, streams},
		{"large-byte-argument", 2, byteArgument},
		{"cancel-queued", 2, cancelQueued},
		{"cancel-running", 2, cancelRunning},
		{"client-killed", 2, disconnect},
		{"pool-lost", 2, lostPool},
		{"lock-survives-pool-loss", 2, lockAfterCrash},
		{"target-signal", 2, targetSignal},
		{"reused-job-number", 2, restart},
		{"nested-max-one", 1, nested},
		{"execution-timeout", 2, timeout},
	}
	if optimized != "" {
		cases = append(cases,
			testCase{"single-pool", 2, singlePool},
			testCase{"managed-priority", 0, managedPriority},
			testCase{"required-attachment", 0, requireAttachment},
			testCase{"attached-waiter", 1, attachedWaiter},
			testCase{"disk-notice-before-receipt", 2, earlyDiskNotice},
			testCase{"session-order", 1, sessionOrder},
			testCase{"bounded-interactive", 1, interactiveOrder},
			testCase{"failed-launch-turn", 0, failedLaunchTurn},
			testCase{"passive-status", 0, passiveStatus},
			testCase{"policy-and-launch-fallback", 0, operatorProfiles},
			testCase{"transport-fallbacks", 2, transportFallbacks},
		)
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			// macOS socket paths are too short for the default Go test directory.
			dir, err := os.MkdirTemp("/tmp", "ak-e2e-")
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if err := os.RemoveAll(dir); err != nil {
					t.Error(err)
				}
			})
			p := &pool{t: t, home: dir, ak: ak, ripsaw: bin, optimized: optimized}
			if tc.slots > 0 {
				p.start(tc.slots)
			}
			tc.test(p)
		})
	}
}

func (p *pool) command(name string, args ...string) *exec.Cmd {
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	p.t.Cleanup(cancel)
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.WaitDelay = 2 * time.Second
	cmd.Dir = p.home
	cmd.Env = []string{"HOME=" + p.home, "TMPDIR=" + p.home, "PATH=/usr/bin:/bin",
		"RIPSAW_HOME=" + p.home, "AK_RIPSAW=" + p.ripsaw, "SAMPLE=private-env"}
	if p.optimized != "" {
		cmd.Env = append(cmd.Env, "AK_POOL="+p.optimized)
	}
	return cmd
}

func (p *pool) start(maxLive int, extra ...string) {
	p.t.Helper()
	p.startProfile("balanced", maxLive, extra...)
}

func (p *pool) startProfile(profile string, maxLive int, extra ...string) {
	p.t.Helper()
	bin := p.ripsaw
	args := []string{"serve", "--cpus=2", "--max=" + strconv.Itoa(maxLive),
		"--sample=50ms", "--disk=observe", "--cgroup=off", "--idle=0"}
	if p.optimized != "" {
		bin = p.ak
	} else {
		args = append(args, "--host-idle=false")
	}
	p.server = p.command(bin, append(args, extra...)...)
	p.server.Stderr = os.Stderr
	if err := p.server.Start(); err != nil {
		p.t.Fatal(err)
	}
	p.t.Cleanup(p.stop)
	p.until("private server ready", func() bool { return p.status().PID == p.server.Process.Pid })
	if s := p.status(); p.optimized != "" && (s.Version != "akpool-v1" || s.Profile != profile) {
		p.t.Fatalf("expected an AgentKernel pool with profile %q, got %+v", profile, s)
	}
}

func (p *pool) stop() {
	p.t.Helper()
	if p.server == nil || p.server.Process == nil {
		return
	}
	if err := p.command(p.ripsaw, "stop").Run(); err != nil {
		p.t.Errorf("private pool did not drain: %v", err)
		p.server.Process.Kill()
	}
	if err := p.server.Wait(); err != nil {
		p.t.Error(err)
	}
	p.server = nil
}

func (p *pool) crash() {
	p.t.Helper()
	if err := p.server.Process.Kill(); err != nil {
		p.t.Fatal(err)
	}
	p.wait(p.server, -1)
	p.server = nil
}

func (p *pool) until(what string, check func() bool) {
	p.t.Helper()
	for end := time.Now().Add(6 * time.Second); time.Now().Before(end); {
		if check() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	p.t.Fatalf("timed out waiting for %s", what)
}

func (p *pool) query(v any, args ...string) {
	p.t.Helper()
	data, err := p.command(p.ak, args...).Output()
	if err != nil {
		var exit *exec.ExitError
		if errors.As(err, &exit) {
			p.t.Fatalf("ak %v: %v: %s", args, err, exit.Stderr)
		}
		p.t.Fatal(err)
	}
	if err := json.Unmarshal(data, v); err != nil {
		p.t.Fatalf("ak %v: %v: %q", args, err, data)
	}
}

func (p *pool) status() status {
	var s status
	p.query(&s, "status", "--json")
	return s
}

func (p *pool) receipt(id string) run {
	p.t.Helper()
	// Ripsaw's history writer is asynchronous.
	var r run
	p.until("terminal receipt for "+id, func() bool {
		data, err := p.command(p.ak, "why", "--json", id).Output()
		return err == nil && json.Unmarshal(data, &r) == nil && r.ID == id && r.Exit != nil
	})
	return r
}

func (p *pool) launch(key string, args ...string) (*exec.Cmd, string) {
	p.t.Helper()
	path := filepath.Join(p.home, key+".id")
	opts := []string{"run", "--trust-pool", "--session", key, "--id-file", path}
	cmd := p.command(p.ak, append(opts, args...)...)
	if err := cmd.Start(); err != nil {
		p.t.Fatal(err)
	}
	p.t.Cleanup(func() {
		if cmd.ProcessState == nil {
			cmd.Process.Kill()
			cmd.Wait()
		}
	})
	id := p.read(key + ".id")
	if !strings.HasPrefix(id, "ak_") {
		p.t.Fatal("missing request ID")
	}
	return cmd, id
}

func (p *pool) read(name string) string {
	p.t.Helper()
	var s string
	p.until(name, func() bool {
		b, err := os.ReadFile(filepath.Join(p.home, name))
		s = strings.TrimSpace(string(b))
		return err == nil && strings.HasSuffix(string(b), "\n")
	})
	return s
}

func (p *pool) wait(cmd *exec.Cmd, code int) {
	p.t.Helper()
	err := cmd.Wait()
	if cmd.ProcessState == nil || cmd.ProcessState.ExitCode() != code {
		p.t.Fatalf("wanted exit %d, got %v (%v)", code, cmd.ProcessState, err)
	}
}

func (p *pool) cancel(id string) run {
	p.t.Helper()
	var receipt run
	p.query(&receipt, "cancel", id, "--json")
	if receipt.ID != id || receipt.State != "cancelled" || receipt.Exit == nil || *receipt.Exit != 130 {
		p.t.Fatalf("unconfirmed cancellation: %+v", receipt)
	}
	return receipt
}

func firstUse(p *pool) {
	var doctor struct {
		Ready bool
		Pool  status
	}
	p.query(&doctor, "doctor", "--json")
	if !doctor.Ready || doctor.Pool.Pool == "" || doctor.Pool.PID != 0 || p.status().PID != 0 {
		p.t.Fatalf("inspection must leave the pool idle: %+v", doctor)
	}
	strict := p.command(p.ak, "run", "--trust-pool", "--transport=attached", "--", "/usr/bin/true")
	if err := strict.Run(); err == nil || strict.ProcessState == nil || strict.ProcessState.ExitCode() != 1 || p.status().PID != 0 {
		p.t.Fatal("an explicit attached request must not autostart a fallback pool")
	}
	p.t.Cleanup(func() {
		if err := p.command(p.ripsaw, "stop").Run(); err != nil {
			p.t.Errorf("stop autostarted private pool: %v", err)
			return
		}
		// The backend acknowledges stop before flushing state and unlinking
		// its socket. Never remove its private directory during that window.
		p.until("autostarted pool shutdown", func() bool {
			_, err := os.Lstat(filepath.Join(p.home, "pool.sock"))
			return os.IsNotExist(err)
		})
	})
	client, id := p.launch("first", "--", "/usr/bin/true")
	p.wait(client, 0)
	if s := p.status(); s.PID == 0 || s.Pool != doctor.Pool.Pool || len(s.Runs) != 0 || s.Version == "akpool-v1" {
		p.t.Fatalf("first request did not use the expected pool: %+v", s)
	}
	if r := p.receipt(id); r.State != "succeeded" || *r.Exit != 0 {
		p.t.Fatalf("missing success: %+v", r)
	}
}

func streams(p *pool) {
	const secret = "sensitive ' $() ; * --flag"
	cmd := p.command(p.ak, "run", "--trust-pool", "--project", "private-project", "--session", "private-session",
		"--id-file", "stdio.id", "--", "/bin/sh", "-c",
		`IFS= read -r line; printf '%s\n' "$line" "$PWD" "$#" "$@" "$SAMPLE" "${_AK_ARGV_V1+leaked}"; printf error >&2; exit 37`,
		"test", secret, "", "two\nlines", "--")
	cmd.Stdin = strings.NewReader("hello\\world\n")
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	dir, _ := filepath.EvalSymlinks(p.home)
	want := "hello\\world\n" + dir + "\n4\n" + secret + "\n\ntwo\nlines\n--\nprivate-env\n\n"
	if cmd.ProcessState == nil || cmd.ProcessState.ExitCode() != 37 || string(out) != want || stderr.String() != "error" {
		p.t.Fatalf("output %q, stderr %q: %v, want stdout %q", out, stderr.String(), err, want)
	}
	if p.optimized != "" && p.status().Inline != 1 {
		p.t.Fatal("ordinary foreground invocation did not use the attached path")
	}
	r := p.receipt(p.read("stdio.id"))
	if r.State != "failed" || *r.Exit != 37 {
		p.t.Fatalf("wrong receipt: %+v", r)
	}
	history, err := p.command(p.ripsaw, "history", "--json").Output()
	if err != nil || !bytes.Contains(history, []byte(r.ID)) {
		p.t.Fatalf("missing raw history: %v", err)
	}
	for _, s := range []string{"sensitive", "private-env", "private-project", "private-session", "two\\nlines"} {
		if bytes.Contains(history, []byte(s)) {
			p.t.Error("raw command or environment leaked into history")
		}
	}
}

func byteArgument(p *pool) {
	// A single base64 environment entry for this argument would exceed
	// the typical 128 KiB Linux exec limit, even though the argument fits.
	value := strings.Repeat("abcdefghij", 10000) + "\xff"
	cmd := p.command(p.ak, "run", "--trust-pool", "--", "/bin/sh", "-c",
		`printf '%s' "$1" "${_AK_ARGV_V1_1+leaked}" "${_AK_ARGV_V1_2+leaked}"`, "test", value)
	out, err := cmd.Output()
	if err != nil || string(out) != value {
		p.t.Fatalf("wanted %d raw bytes, received %d: %v", len(value), len(out), err)
	}
}

func cancelQueued(p *pool) {
	a, idA := p.launch("holder", "--project", "a", "--lock", "shared", "--memory", "32MiB", "--disk", "1KiB", "--", "/bin/sh", "-c", "echo ready > ready; exec sleep 30")
	p.read("ready")
	b, idB := p.launch("waiter", "--project", "b", "--lock", "shared", "--", "/bin/sh", "-c", "echo unexpected > started")
	p.until("both clients in one pool", func() bool {
		s := p.status()
		return s.PID == p.server.Process.Pid && s.Pool != "" && len(s.Runs) == 2
	})
	var holder, waiter run
	p.query(&holder, "why", idA, "--json")
	p.query(&waiter, "why", idB, "--json")
	if holder.State != "running" || holder.Root == waiter.Root || waiter.State != "waiting" || waiter.Held != "label limit" {
		p.t.Fatalf("holder %+v, waiter %+v", holder, waiter)
	}
	if holder.Need != 32<<20 || holder.Source != "pinned" || holder.Disk != 1024 {
		p.t.Fatalf("resource declarations not in force: %+v", holder)
	}
	if p.cancel(idB).Started != 0 {
		p.t.Fatal("queued request started")
	}
	p.wait(b, 130)
	if s := p.status(); len(s.Runs) != 1 || s.Runs[0].ID != idA || s.Runs[0].State != "running" {
		p.t.Fatalf("holder affected: %+v", s)
	}
	p.cancel(idA)
	p.wait(a, 130)
	reuse, _ := p.launch("reuse", "--lock", "shared", "--", "/usr/bin/true")
	p.wait(reuse, 0)
	if _, err := os.Stat(filepath.Join(p.home, "started")); !os.IsNotExist(err) {
		p.t.Fatal("cancelled command wrote a file")
	}
}

func cancelRunning(p *pool) {
	client, id := p.launch("tree", "--", "/bin/sh", "-c", `sleep 30 & child=$!; echo "$child" > child.pid; wait "$child"`)
	child, err := strconv.Atoi(p.read("child.pid"))
	if err != nil || child <= 1 || syscall.Kill(child, 0) != nil {
		p.t.Fatalf("child did not start: %d", child)
	}
	if p.cancel(id).Started == 0 {
		p.t.Fatal("no start in receipt")
	}
	p.wait(client, 130)
	p.waitForExit(child)
}

func (p *pool) waitForExit(child int) {
	p.t.Helper()
	p.until("child exit", func() bool {
		// A container's PID 1 may retain orphan zombies.
		data, _ := os.ReadFile(fmt.Sprintf("/proc/%d/stat", child))
		return syscall.Kill(child, 0) == syscall.ESRCH || bytes.Contains(data, []byte(") Z "))
	})
}

func disconnect(p *pool) {
	client, id := p.launch("disconnect", "--", "/bin/sh", "-c", "echo once >> calls; exec sleep 30")
	p.read("calls")
	if err := client.Process.Kill(); err != nil {
		p.t.Fatal(err)
	}
	p.wait(client, -1)
	if r := p.receipt(id); r.State != "cancelled" || *r.Exit != 130 || p.read("calls") != "once" {
		p.t.Fatalf("disconnect was not a single cancelled attempt: %+v", r)
	}
}

// Stop only this test's private server, after a visible side effect. The
// target may outlive it. EOF on the test-owned pipe releases the target.
func lostPool(p *pool) {
	client := p.command(p.ak, "run", "--trust-pool", "--id-file", "lost.id", "--", "/bin/sh", "-c",
		`echo once >> calls; read line; echo released > released`)
	input, err := client.StdinPipe()
	if err != nil {
		p.t.Fatal(err)
	}
	defer input.Close()
	if err := client.Start(); err != nil {
		p.t.Fatal(err)
	}
	defer func() {
		if client.ProcessState == nil {
			client.Process.Kill()
			client.Wait()
		}
	}()
	p.read("calls")
	p.crash()
	p.wait(client, 1)
	p.read("released")
	if p.read("calls") != "once" || p.status().PID != 0 {
		p.t.Fatal("resubmitted after pool loss")
	}
	id := p.read("lost.id")
	out, err := p.command(p.ak, "why", "--json", id).Output()
	var unknown run
	if err == nil || json.Unmarshal(out, &unknown) != nil || unknown.ID != id || unknown.State != "unknown" || unknown.Exit != nil {
		p.t.Fatalf("expected a nonzero exit with explicit unknown outcome, got %v %s", err, out)
	}
}

// A server crash can orphan the actual writer. An empty replacement pool
// cannot infer that the previous holder has released the named resource.
func lockAfterCrash(p *pool) {
	owner, _ := p.launch("owner", "--lock", "shared", "--", "/bin/sh", "-c", `
		echo "$$" > owner.pid
		i=0
		while [ ! -e release ] && [ "$i" -lt 400 ]; do
			sleep 0.05
			i=$((i+1))
		done
	`)
	pid, err := strconv.Atoi(p.read("owner.pid"))
	if err != nil || pid <= 1 {
		p.t.Fatal("missing holder PID")
	}
	release := sync.OnceFunc(func() {
		if err := os.WriteFile(filepath.Join(p.home, "release"), nil, 0600); err != nil {
			p.t.Fatal(err)
		}
		p.waitForExit(pid)
	})
	p.t.Cleanup(release)
	p.crash()
	p.wait(owner, 1)
	p.start(2)
	rejected, _ := p.launch("rejected", "--lock", "shared", "--", "/bin/sh", "-c", "echo overlap > overlap")
	p.wait(rejected, 125)
	if _, err := os.Stat(filepath.Join(p.home, "overlap")); !os.IsNotExist(err) {
		p.t.Fatal("concurrent writer reached user code")
	}
	other, _ := p.launch("unrelated", "--lock", "different", "--", "/usr/bin/true")
	p.wait(other, 0)
	if syscall.Kill(pid, 0) != nil {
		p.t.Fatal("old writer exited before the lock check")
	}
	release()
	next, _ := p.launch("next", "--lock", "shared", "--", "/bin/sh", "-c", "echo done > next")
	p.wait(next, 0)
	p.read("next")
}

func targetSignal(p *pool) {
	client, id := p.launch("signal", "--", "/bin/sh", "-c", "kill -TERM $$")
	p.wait(client, 143)
	if r := p.receipt(id); r.State != "failed" || *r.Exit != 143 {
		p.t.Fatalf("lost signal status: %+v", r)
	}
}

func restart(p *pool) {
	old, oldID := p.launch("before", "--lock", "same", "--", "/usr/bin/true")
	p.wait(old, 0)
	job := p.receipt(oldID).Job
	p.stop()
	p.start(2)
	current, newID := p.launch("after", "--lock", "same", "--", "/bin/sh", "-c", "echo ready > ready; exec sleep 30")
	p.read("ready")
	for _, id := range []string{oldID, strconv.Itoa(job)} {
		if err := p.command(p.ak, "cancel", id).Run(); err == nil {
			p.t.Fatalf("accepted unsafe ID %q", id)
		}
	}
	s := p.status()
	if job == 0 || len(s.Runs) != 1 || s.Runs[0].ID != newID || s.Runs[0].Job != job || s.Runs[0].State != "running" {
		p.t.Fatalf("new use of job %d not intact: %+v", job, s)
	}
	p.cancel(newID)
	p.wait(current, 130)
}

func nested(p *pool) {
	client, id := p.launch("outer", "--timeout", "5s", "--", p.ak, "run", "--", "/bin/sh", "-c", `echo "$AK_REQUEST_ID $AK_SESSION" > inherited`)
	p.wait(client, 0)
	if got := p.read("inherited"); got != id+" outer" {
		p.t.Fatalf("lost inherited grant: %q", got)
	}
}

func timeout(p *pool) {
	client, id := p.launch("timed", "--timeout", "300ms", "--", "/bin/sleep", "30")
	p.wait(client, 124)
	if r := p.receipt(id); r.State != "failed" || *r.Exit != 124 {
		p.t.Fatalf("bad timeout: %+v", r)
	}
}

// The self-contained bin directory from make setup needs no global PATH edits.
func siblingInstall(p *pool) {
	for _, name := range []string{"ak", "ripsaw"} {
		src := p.ak
		if name == "ripsaw" {
			src = p.ripsaw
		}
		data, err := os.ReadFile(src)
		if err != nil {
			p.t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(p.home, name), data, 0700); err != nil {
			p.t.Fatal(err)
		}
	}
	cmd := p.command(filepath.Join(p.home, "ak"), "doctor", "--json")
	cmd.Env = []string{"PATH=/usr/bin:/bin", "HOME=" + p.home, "RIPSAW_HOME=" + p.home}
	data, err := cmd.Output()
	if err != nil || !bytes.Contains(data, []byte(`"ready":true`)) {
		p.t.Fatalf("sibling backend not usable: %v %s", err, data)
	}
}

func sessionLabels(p *pool) {
	for i, root := range []string{"one", "one", "two"} {
		key := fmt.Sprintf("job-%d", i)
		cmd, id := p.launch(key, "--project", "sample", "--group-by=session", "--session", root, "--", "/usr/bin/true")
		p.wait(cmd, 0)
		p.receipt(id)
	}
	data, err := p.command(p.ripsaw, "history", "--json").Output()
	if err != nil {
		p.t.Fatal(err)
	}
	counts := map[string]int{}
	for _, b := range bytes.Split(bytes.TrimSpace(data), []byte("\n")) {
		var row struct{ Label string }
		if json.Unmarshal(b, &row) != nil {
			p.t.Fatal("bad receipt")
		}
		counts[row.Label]++
	}
	if len(counts) != 2 {
		p.t.Fatalf("expected two stable backend labels, got %d", len(counts))
	}
}
