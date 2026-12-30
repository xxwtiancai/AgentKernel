package backend

import (
	"context"
	"encoding/json"
	"errors"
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

func attachedFixture(t *testing.T) (Client, Status, Submission, *net.UnixListener) {
	t.Helper()
	home, err := os.MkdirTemp("/tmp", "ak-submit-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(home) })
	addr := &net.UnixAddr{Name: filepath.Join(home, "pool.sock"), Net: "unix"}
	l, err := net.ListenUnix("unix", addr)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	if err := l.SetDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatal(err)
	}
	tag := identity.New("test", "root", "unknown", "preserve", 0, "session")
	tag.Interactive = true
	req := Submission{Tag: tag, Label: tag.Label([]string{"target"}, ""), Dir: home,
		Payload: []byte("/bin/target\x00target\x00\xff\x00secret\x00"), Env: []string{"TOKEN=secret"},
		Memory: 128 << 20, Disk: 4096, Timeout: 5 * time.Second, Interactive: true}
	status := Status{Pool: Pool{PID: os.Getpid(), PoolVersion: "akpool-v1", PoolStartedMS: 100, ClientVersion: Release}, Running: true}
	return Client{Home: home}, status, req, l
}

type submitResult struct {
	code int
	err  error
}

func submitOnce(ctx context.Context, c Client, s Status, sub Submission) <-chan submitResult {
	done := make(chan submitResult, 1)
	go func() {
		code, err := c.Submit(ctx, s, sub)
		done <- submitResult{code, err}
	}()
	return done
}

func acceptClient(t *testing.T, l *net.UnixListener) *net.UnixConn {
	t.Helper()
	conn, err := l.AcceptUnix()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	if err := conn.SetDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatal(err)
	}
	return conn
}

// Consume real SCM_RIGHTS and the JSON request as separate stream records,
// matching Ripsaw v0.5.7. Do not write to the received descriptors.
func receiveSubmission(t *testing.T, conn *net.UnixConn) map[string]any {
	t.Helper()
	var head [1]byte
	oob := make([]byte, syscall.CmsgSpace(3*4))
	n, k, flags, _, err := conn.ReadMsgUnix(head[:], oob)
	if err != nil || n != 1 || head[0] != 1 || flags&syscall.MSG_CTRUNC != 0 {
		t.Fatalf("invalid protocol header %v: %v", head, err)
	}
	control, err := syscall.ParseSocketControlMessage(oob[:k])
	if err != nil || len(control) != 1 {
		t.Fatalf("rights: %v %v", control, err)
	}
	fds, err := syscall.ParseUnixRights(&control[0])
	for _, fd := range fds {
		defer syscall.Close(fd)
	}
	if err != nil || len(fds) != 3 {
		t.Fatalf("stdio fds %v: %v", fds, err)
	}
	for src, fd := range fds {
		var want, got syscall.Stat_t
		if syscall.Fstat(src, &want) != nil || syscall.Fstat(fd, &got) != nil || want.Dev != got.Dev || want.Ino != got.Ino {
			t.Errorf("descriptor %d does not match original", src)
		}
	}
	var req map[string]any
	if err := json.NewDecoder(conn).Decode(&req); err != nil {
		t.Fatal(err)
	}
	return req
}

func TestSubmitAttached(t *testing.T) {
	c, status, sub, l := attachedFixture(t)
	ctx, cancel := context.WithTimeout(t.Context(), 7*time.Second)
	defer cancel()
	done := submitOnce(ctx, c, status, sub)
	conn := acceptClient(t, l)
	got := receiveSubmission(t, conn)
	project, _, _ := strings.Cut(sub.Label, ":")
	want := map[string]any{
		"Op": "ak-run-v1", "Dir": sub.Dir, "Env": sub.Env, "Timeout": sub.Timeout, "Interactive": true,
		"Payload": sub.Payload, "Receipt": true, "Notices": true,
		"Spec": map[string]any{"Project": project, "Label": sub.Label, "Name": sub.Tag.Name(), "Count": 1,
			"Weight": 1, "MemoryNeed": sub.Memory, "MemoryPinned": true, "DiskNeed": sub.Disk},
	}
	a, _ := json.Marshal(got)
	b, _ := json.Marshal(want)
	if string(a) != string(b) {
		t.Fatal("wire request differs from the extension protocol")
	}
	io.WriteString(conn, `{"accepted":8,"more":true}{"notice":"secret","more":true}{"code":37,"memory_need_bytes":134217728}`)
	if r := <-done; r.code != 37 || r.err != nil {
		t.Fatalf("lost target's exit: %+v", r)
	}
}

func TestSubmitPeerMismatchSendsNothing(t *testing.T) {
	c, status, sub, l := attachedFixture(t)
	status.PID++
	ctx, cancel := context.WithTimeout(t.Context(), 7*time.Second)
	defer cancel()
	done := submitOnce(ctx, c, status, sub)
	conn := acceptClient(t, l)
	if n, err := conn.Read(make([]byte, 1)); n != 0 || !errors.Is(err, io.EOF) {
		t.Fatalf("stale peer got request: n=%d err=%v", n, err)
	}
	if r := <-done; r.code == 0 || r.err == nil {
		t.Fatal("accepted stale peer")
	}
}

func TestSubmitDisconnectDoesNotRetry(t *testing.T) {
	c, status, sub, l := attachedFixture(t)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	done := submitOnce(ctx, c, status, sub)
	conn := acceptClient(t, l)
	receiveSubmission(t, conn)
	conn.Close() // Could have run even if the receipt never arrived.
	r := <-done
	if r.code == 0 || r.err == nil || !strings.Contains(r.err.Error(), sub.Tag.ID) || strings.Contains(r.err.Error(), "secret") {
		t.Fatalf("lost submission not marked unknown: %+v", r)
	}
	l.SetDeadline(time.Now().Add(30 * time.Millisecond))
	if duplicate, err := l.AcceptUnix(); err == nil {
		duplicate.Close()
		t.Fatal("client retried after submission")
	}
}

func TestSubmitContextClosesAttachment(t *testing.T) {
	c, status, sub, l := attachedFixture(t)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := submitOnce(ctx, c, status, sub)
	conn := acceptClient(t, l)
	receiveSubmission(t, conn)
	io.WriteString(conn, `{"accepted":2,"more":true}`)
	cancel()
	if _, err := conn.Read(make([]byte, 1)); !errors.Is(err, io.EOF) && !errors.Is(err, syscall.ECONNRESET) {
		t.Fatalf("client did not detach on cancellation: %v", err)
	}
	r := <-done
	if r.code == 0 || !errors.Is(r.err, context.Canceled) {
		t.Fatalf("missing cancellation status: %+v", r)
	}
}

func TestSubmitRejectsInvalidDescriptor(t *testing.T) {
	c, _, _, l := attachedFixture(t)
	raw, err := c.dial(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	peer := acceptClient(t, l)
	if err := writeSubmission(raw, []byte("{}"), [3]int{0, -1, 2}); err == nil {
		t.Fatal("invalid FD accepted")
	}
	raw.Close()
	if n, err := peer.Read(make([]byte, 1)); n != 0 || !errors.Is(err, io.EOF) {
		t.Fatalf("sent malformed frame: %d %v", n, err)
	}
}

func TestSubmitRejectsInvalidRoute(t *testing.T) {
	c, s, req, _ := attachedFixture(t)
	for _, modify := range []func(*Status, *Submission){
		func(s *Status, _ *Submission) { s.PoolVersion = Release },
		func(s *Status, _ *Submission) { s.Draining = true },
		func(s *Status, _ *Submission) { s.PID = 0 },
		func(s *Status, _ *Submission) { s.Running = false },
		func(_ *Status, r *Submission) { r.Tag.GroupBy = "lock" },
		func(_ *Status, r *Submission) { r.Tag.Mode = "jobserver" },
		func(_ *Status, r *Submission) { r.Label = "some:other" },
		func(_ *Status, r *Submission) { r.Dir = "relative" },
		func(_ *Status, r *Submission) { r.Payload = []byte("target\x00x") },
		func(_ *Status, r *Submission) { r.Env = []string{"A=\xff"} },
	} {
		st, sub := s, req
		modify(&st, &sub)
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		code, err := c.Submit(ctx, st, sub)
		cancel()
		if code == 0 || err == nil || errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("bad request reached pool: %d %v", code, err)
		}
	}
}

func TestSubmitReplies(t *testing.T) {
	const ack = `{"accepted":7,"more":true}`
	const disk = `{"more":true,"notice":"disk space at secret"}`
	for _, tc := range []struct {
		wire   string
		code   int
		failed bool
	}{
		{ack + `{}`, 0, false},
		{disk + ack + `{}`, 0, false},
		{disk + ack + disk + `{"code":37}`, 37, false},
		{disk + `{}`, 1, true},
		{disk, 1, true},
		{`{"accepted":7,"more":true,"cancelled":1}` + `{}`, 1, true},
		{`{"accepted":7,"more":true,"unstarted":1}` + `{}`, 1, true},
		{`{"accepted":7,"more":true,"memory_need_bytes":1}` + `{}`, 1, true},
		{`{"more":true,"notice":"secret","accepted":7}` + `{}`, 1, true},
		{`{"more":true,"notice":"secret","cancelled":1}` + ack + `{}`, 1, true},
		{ack + `{"code":143}`, 143, false},
		{ack + `{"code":130,"error":"secret","job":7,"unstarted":1,"cancelled":1}`, 130, true},
		{`{"code":2,"error":"secret"}`, 2, true},
		{`{}`, 1, true},
		{`{"retry":true}`, 1, true},
		{ack + `{"reload":true}`, 1, true},
		{ack + `{"unknown":true}`, 1, true},
		{ack + `{"more":true}`, 1, true},
		{ack + `{"code":256}`, 1, true},
		{ack + `{"notice":"secret"}`, 1, true},
		{ack + `{"pending":true}`, 1, true},
		{ack + `{"error":"secret"}`, 1, true},
		{ack + `{"job":8,"code":37}`, 1, true},
		{ack + `null`, 1, true},
		{ack + ack, 1, true},
		{ack, 1, true},
	} {
		c, status, sub, l := attachedFixture(t)
		ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
		done := submitOnce(ctx, c, status, sub)
		conn := acceptClient(t, l)
		receiveSubmission(t, conn)
		io.WriteString(conn, tc.wire)
		conn.Close()
		r := <-done
		cancel()
		if r.code != tc.code || (r.err != nil) != tc.failed || r.err != nil && strings.Contains(r.err.Error(), "secret") {
			t.Errorf("response %q: %+v", tc.wire, r)
		}
	}
}

func TestSubmitPrecancelled(t *testing.T) {
	c, s, sub, _ := attachedFixture(t)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	code, err := c.Submit(ctx, s, sub)
	if code == 0 || !errors.Is(err, context.Canceled) {
		t.Fatalf("pre-cancelled caller not respected: %v %v", code, err)
	}
}
