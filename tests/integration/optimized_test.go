//go:build integration

package integration

import (
	"bytes"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"syscall"
	"time"
)

// An unobserved server can expire independently of the caller. Frequent
// status and preflight reads must preserve that behavior.
func passiveStatus(p *pool) {
	p.start(2, "--idle=750ms")
	cmd := p.server
	p.server = nil // this test owns the wait, including on error
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	defer cmd.Process.Kill()
	tick := time.NewTicker(25 * time.Millisecond)
	defer tick.Stop()
	deadline := time.After(5 * time.Second)
	var replies int
	for {
		select {
		case err := <-done:
			if err != nil || replies < 2 {
				p.t.Fatalf("idle shutdown after %d observations: %v", replies, err)
			}
			return
		case <-deadline:
			p.t.Fatal("read-only status traffic kept the pool alive")
		case <-tick.C:
			c, err := net.DialTimeout("unix", filepath.Join(p.home, "pool.sock"), time.Second)
			if err != nil {
				continue // the listener may have just closed
			}
			c.SetDeadline(time.Now().Add(time.Second))
			req := "\x01{\"Op\":\"status\"}\n"
			if replies%2 != 0 {
				req = "\x01{\"Op\":\"status\",\"AKProbe\":true}\n"
			}
			io.WriteString(c, req)
			b, _ := io.ReadAll(io.LimitReader(c, 1<<20))
			c.Close()
			if bytes.Contains(b, []byte(`"running":true`)) {
				replies++
			}
		}
	}
}

func singlePool(p *pool) {
	before := p.status()
	cmd := p.command(p.ak, "serve", "--cpus=1", "--idle=1s")
	if out, err := cmd.CombinedOutput(); err == nil || !bytes.Contains(out, []byte("already running")) {
		p.t.Fatalf("expected explicit refusal to replace a running pool: %v %s", err, out)
	}
	if after := p.status(); after.PID != before.PID || before.Pool != after.Pool {
		p.t.Fatal("existing pool replaced")
	}
}

// Fill exactly one slot until the test explicitly releases the holder. Use
// status barriers to prove queue order without making timing assumptions.
func (p *pool) holdSlot() *exec.Cmd {
	p.t.Helper()
	cmd, _ := p.launch("held", "--project=sample", "--session=a", "--group-by=session",
		"--transport=attached", "--", "/bin/sh", "-c", "echo ready > ready; while [ ! -f release ]; do sleep 0.05; done")
	p.read("ready")
	return cmd
}

func (p *pool) enqueue(key, project, session string, options ...string) (*exec.Cmd, string) {
	p.t.Helper()
	args := []string{"--transport=attached", "--project", project, "--session", session, "--group-by=session"}
	args = append(args, options...)
	cmd, id := p.launch(key, append(args, "--", "/bin/sh", "-c", `echo "$1" >> order`, "test", key)...)
	p.until("confirmed queue entry for "+key, func() bool {
		for _, r := range p.status().Runs {
			if r.ID == id && r.State == "waiting" {
				return true
			}
		}
		return false
	})
	return cmd, id
}

func (p *pool) releaseAndCheck(want string, commands ...*exec.Cmd) {
	p.t.Helper()
	if err := os.WriteFile(filepath.Join(p.home, "release"), nil, 0600); err != nil {
		p.t.Fatal(err)
	}
	for _, cmd := range commands {
		p.wait(cmd, 0)
	}
	if got := p.read("order"); got != want {
		p.t.Fatalf("execution order %q, expected %q", got, want)
	}
	if s := p.status(); len(s.Runs) != 0 || s.Inline != len(commands) {
		p.t.Fatalf("unexpected attached starts or undrained queue: %+v", s)
	}
}

func attachedWaiter(p *pool) {
	holder := p.holdSlot()
	waiter, id := p.enqueue("sensitive-waiter", "sample", "a", "--memory=16MiB", "--disk=1KiB")
	var r run
	p.query(&r, "why", id, "--json")
	if r.Need != 16<<20 || r.Source != "pinned" || r.Disk != 1024 {
		p.t.Fatalf("lost resource claims: %+v", r)
	}
	data, err := p.command(p.ripsaw, "status", "--json").Output()
	if err != nil || !bytes.Contains(data, []byte(id)) || bytes.Contains(data, []byte("sensitive-waiter")) {
		p.t.Fatalf("unredacted or missing live request: %v", err)
	}
	other, _ := p.enqueue("other", "sample", "b")
	if p.cancel(id).Started != 0 {
		p.t.Fatal("cancelled request reached execution")
	}
	p.wait(waiter, 130)
	p.releaseAndCheck("other", holder, other)
}

// A declared need for the whole filesystem cannot fit alongside a live
// holder and the upstream free-space margin. No file is allocated. The
// initial space warning precedes the run receipt on the attached socket.
func earlyDiskNotice(p *pool) {
	var fs syscall.Statfs_t
	if err := syscall.Statfs(p.home, &fs); err != nil {
		p.t.Fatal(err)
	}
	need := uint64(fs.Blocks) * uint64(fs.Bsize)
	if need == 0 || need > 1<<50 {
		p.t.Skip("filesystem outside the representable disk estimate range")
	}
	holder := p.holdSlot()
	waiter, id := p.enqueue("space", "sample", "b", "--disk="+strconv.FormatUint(need, 10))
	var job run
	p.query(&job, "why", id, "--json")
	if job.Held != "disk space" || job.Started != 0 || job.Disk != need {
		p.t.Fatalf("lost initial disk hold: %+v", job)
	}
	if r := p.cancel(id); r.Started != 0 {
		p.t.Fatal("disk waiter unexpectedly ran")
	}
	p.wait(waiter, 130)
	if err := os.WriteFile(filepath.Join(p.home, "release"), nil, 0600); err != nil {
		p.t.Fatal(err)
	}
	p.wait(holder, 0)
	if s := p.status(); len(s.Runs) != 0 || s.Inline != 1 {
		p.t.Fatalf("extra command or leaked reservation: %+v", s)
	}
}

func sessionOrder(p *pool) {
	holder := p.holdSlot()
	sibling, _ := p.enqueue("sibling", "sample", "a")
	peer, _ := p.enqueue("peer", "sample", "b")
	second, _ := p.enqueue("second-project", "elsewhere", "a")
	// The second project has no service at all, and the fresh root within
	// the first project must then beat the holder's older queued sibling.
	p.releaseAndCheck("second-project\npeer\nsibling", holder, sibling, peer, second)
}

func interactiveOrder(p *pool) {
	refused := p.command(p.ak, "run", "--trust-pool", "--interactive", "--", "/usr/bin/true")
	if out, err := refused.CombinedOutput(); err == nil || !bytes.Contains(out, []byte("interactive")) || p.status().Inline != 0 {
		p.t.Fatal("granted unauthorized priority")
	}
	p.stop()
	p.start(1, "--ak-interactive=true")
	if !p.status().Interactive {
		p.t.Fatal("interactive policy not advertised")
	}
	holder := p.holdSlot()
	ordinary, _ := p.enqueue("ordinary", "sample", "a")
	first, _ := p.enqueue("first", "sample", "a", "--interactive")
	second, _ := p.enqueue("second", "sample", "a", "--interactive")
	p.releaseAndCheck("first\nordinary\nsecond", holder, ordinary, first, second)
}

func failedLaunchTurn(p *pool) {
	p.start(1, "--ak-interactive=true")
	holder := p.holdSlot()
	ordinary, _ := p.enqueue("ordinary", "sample", "a")
	// LookPath succeeds. The kernel will reject this interpreter only after
	// admission, when another real interactive request is also waiting.
	path := filepath.Join(p.home, "broken")
	if err := os.WriteFile(path, []byte("#!"+p.home+"/absent\n"), 0700); err != nil {
		p.t.Fatal(err)
	}
	broken, id := p.launch("bad", "--transport=attached", "--interactive", "--project=sample",
		"--session=a", "--group-by=session", "--", path)
	p.until("missing interpreter queued", func() bool {
		for _, job := range p.status().Runs {
			if job.ID == id && job.State == "waiting" {
				return true
			}
		}
		return false
	})
	interactive, _ := p.enqueue("check", "sample", "a", "--interactive")
	p.releaseAndCheck("check\nordinary", holder, ordinary, interactive)
	p.wait(broken, 126)
}

func transportFallbacks(p *pool) {
	// A stand-in tests transport selection and environment propagation only.
	// The real build-script overlap fixture lives in benchmarks/tools.
	cargo := filepath.Join(p.home, "cargo")
	if err := os.WriteFile(cargo, []byte(`#!/bin/sh
case "$CARGO_MAKEFLAGS" in *--jobserver-auth=*) exit 0 ;; *) exit 33 ;; esac
`), 0700); err != nil {
		p.t.Fatal(err)
	}
	build, id := p.launch("build", "--cargo-jobs=2", "--tool-version=1.101.0", "--", cargo, "build")
	p.wait(build, 0)
	if r := p.receipt(id); r.Mode != "jobserver" || r.Limit != 2 {
		p.t.Fatalf("missing Cargo jobserver: %+v", r)
	}
	locked, _ := p.launch("locked", "--lock=fixture", "--", "/usr/bin/true")
	p.wait(locked, 0)
	legacy, _ := p.launch("legacy", "--transport=cli", "--", "/usr/bin/true")
	p.wait(legacy, 0)
	if s := p.status(); s.Inline != 0 || len(s.Runs) != 0 {
		p.t.Fatalf("helper paths incorrectly counted as inline: %+v", s)
	}
}

func requireAttachment(p *pool) {
	cmd := p.command(p.ak, "run", "--trust-pool", "--transport=attached", "--", "/bin/sh", "-c", "echo wrong > ran")
	if out, err := cmd.CombinedOutput(); err == nil || !bytes.Contains(out, []byte("requires a live")) {
		p.t.Fatalf("wrong failure: %v %q", err, out)
	}
	if _, err := os.Stat(filepath.Join(p.home, "ran")); !os.IsNotExist(err) || p.status().PID != 0 {
		p.t.Fatal("auto-started or executed without compatible server")
	}
}

func operatorProfiles(p *pool) {
	for _, tc := range []struct{ name, flag string }{
		{"strict", "--ak-burst=false"},
		{"budget", "--host-idle=false"},
	} {
		p.startProfile(tc.name, 2, tc.flag, "--ak-reserve=false", "--ak-spawn=false")
		cmd, id := p.launch(tc.name, "--transport=attached", "--", "/bin/sh", "-c",
			`printf '%s\n' "$AK_SESSION" > "$AK_SESSION.out"; exit 37`)
		p.wait(cmd, 37)
		if s := p.status(); s.Native || s.Reserve || s.Overlaps != 0 || s.Inline != 1 {
			p.t.Fatalf("fallback route or accounting mismatch: %+v", s)
		}
		if got := p.read(tc.name + ".out"); got != tc.name {
			p.t.Fatalf("lost session using regular launcher: %q", got)
		}
		if r := p.receipt(id); r.Exit == nil || *r.Exit != 37 {
			p.t.Fatalf("fallback lost exit code: %+v", r)
		}
		p.stop()
	}
}

func managedPriority(p *pool) {
	p.start(2, "--ak-nice=3", "--ak-interactive=true")
	priority := func(pid int) int {
		v, err := syscall.Getpriority(syscall.PRIO_PROCESS, pid)
		if err != nil {
			p.t.Fatal(err)
		}
		if runtime.GOOS == "linux" {
			return 20 - v
		}
		return v
	}
	parent := priority(p.server.Process.Pid)
	for _, foreground := range []bool{false, true} {
		name := "normal"
		args := []string{"--transport=attached"}
		if foreground {
			name = "foreground"
			args = append(args, "--interactive")
		}
		cmd, id := p.launch(name, append(args, "--", "/bin/sh", "-c", `echo "$$" > "$AK_SESSION"; exec sleep 20`)...)
		pid, err := strconv.Atoi(p.read(name))
		if err != nil || pid < 1 {
			p.t.Fatal("no supervised child")
		}
		s := p.status()
		if s.Nice != 3 || !s.Reserve || (runtime.GOOS == "darwin") != s.Native || len(s.Runs) != 1 || s.Runs[0].Interactive != foreground {
			p.t.Fatalf("wrong guarded status: %+v", s)
		}
		current := priority(pid)
		if current < parent || foreground && current != parent || !foreground && s.Adjusted > 0 && current != min(19, parent+3) {
			p.t.Fatalf("parent %d child %d foreground=%t", parent, current, foreground)
		}
		if r := p.cancel(id); r.Interactive != foreground {
			p.t.Fatalf("priority missing from receipt %+v", r)
		}
		p.wait(cmd, 130)
		if priority(p.server.Process.Pid) != parent {
			p.t.Fatal("changed the pool priority")
		}
	}
}
