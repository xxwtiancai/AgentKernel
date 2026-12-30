package backend

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"agentkernel/packages/cli/internal/identity"
)

// Submission is one attached command. Payload is the absolute executable
// path followed by the original argv, separated by NULs. Its byte encoding
// also preserves non-UTF-8 arguments. Keep both Payload and Env out of logs.
type Submission struct {
	Tag         identity.Tag
	Label       string
	Dir         string
	Env         []string
	Payload     []byte
	Memory      uint64
	Disk        uint64
	Timeout     time.Duration
	Interactive bool
}

type runSpec struct {
	Project, Label, Name string
	Count, Weight        int
	MemoryNeed           uint64
	MemoryPinned         bool
	DiskNeed             uint64
}

func (s Submission) marshal() ([]byte, error) {
	path, argv, ok := bytes.Cut(s.Payload, []byte{0})
	if !ok || !filepath.IsAbs(string(path)) || len(argv) == 0 || argv[0] == 0 ||
		!filepath.IsAbs(s.Dir) || !utf8.ValidString(s.Dir) || s.Timeout < 0 {
		return nil, errors.New("invalid attached command")
	}
	name := s.Tag.Name()
	if _, ok := identity.Parse(name); !ok || !s.Tag.Matches(s.Label) || s.Tag.GroupBy == "lock" || s.Tag.Mode == "jobserver" || s.Tag.Interactive != s.Interactive {
		return nil, errors.New("incompatible attached request")
	}
	for _, v := range s.Env {
		if !utf8.ValidString(v) || strings.ContainsRune(v, 0) {
			return nil, errors.New("backend cannot preserve environment values")
		}
	}
	project, _, _ := strings.Cut(s.Label, ":")
	req := struct {
		Op                            string
		Spec                          runSpec
		Dir                           string
		Env                           []string
		Payload                       []byte
		Timeout                       time.Duration
		Notices, Receipt, Interactive bool
	}{
		Op: "ak-run-v1",
		Spec: runSpec{Project: project, Label: s.Label, Name: name, Count: 1, Weight: 1,
			MemoryNeed: s.Memory, MemoryPinned: s.Memory > 0, DiskNeed: s.Disk},
		Dir: s.Dir, Env: s.Env, Payload: s.Payload, Timeout: s.Timeout,
		Notices: true, Receipt: true, Interactive: s.Interactive,
	}
	data, err := json.Marshal(req)
	if err != nil || len(data) >= maxWireBytes {
		return nil, errors.New("request cannot fit in the backend's 16 MiB envelope")
	}
	return append(data, '\n'), nil
}

// Submit retains the caller's socket until a terminal reply. Default signal
// handling closes it on process death, which cancels attached work in Ripsaw.
// No send, handover or receipt failure is safe to transparently retry here.
func (c Client) Submit(ctx context.Context, s Status, sub Submission) (int, error) {
	if !s.Running || s.PID <= 0 || s.Draining || s.PoolVersion != PoolVersion {
		return 1, errors.New("active AgentKernel pool required for attached submission")
	}
	if err := ctx.Err(); err != nil {
		return 1, err
	}
	frame, err := sub.marshal()
	if err != nil {
		return 2, err
	}
	conn, err := c.dial(ctx)
	if err != nil {
		return 1, errors.New("pool unavailable, no request submitted")
	}
	defer conn.Close()
	pid, err := connectedPID(conn)
	if err != nil || pid != s.PID {
		return 1, errors.New("pool changed, no request submitted")
	}
	if err := ctx.Err(); err != nil {
		return 1, err
	}
	if ctx.Done() != nil {
		stop := context.AfterFunc(ctx, func() { conn.Close() })
		defer stop()
	}
	if err := conn.SetDeadline(time.Now().Add(5 * time.Second)); err != nil {
		return 1, err
	}
	if err := writeSubmission(conn, frame, [3]int{0, 1, 2}); err != nil {
		return lostSubmission(ctx, sub.Tag.ID)
	}
	return readResult(ctx, conn, sub.Tag.ID)
}

func lostSubmission(ctx context.Context, id string) (int, error) {
	err := fmt.Errorf("submission outcome unknown, check ak why %s before retrying", id)
	return 1, errors.Join(err, ctx.Err())
}

// Only the protocol byte carries ancillary data. The JSON body can be much
// larger than the socket send buffer, so write it separately.
func writeSubmission(conn *net.UnixConn, frame []byte, fds [3]int) error {
	rights := syscall.UnixRights(fds[:]...)
	n, m, err := conn.WriteMsgUnix([]byte(wireHeader), rights, nil)
	if err != nil || n != len(wireHeader) || m != len(rights) {
		return errors.New("could not transfer command descriptors")
	}
	if n, err := conn.Write(frame); err != nil || n != len(frame) {
		return errors.New("could not send command")
	}
	return nil
}

// Ripsaw omits zero fields. An empty object only means success after an
// admission receipt. Reject unexpected frames, including upgrade requests.
func readResult(ctx context.Context, conn net.Conn, id string) (int, error) {
	d := json.NewDecoder(io.LimitReader(conn, maxWireBytes))
	d.DisallowUnknownFields()
	var accepted int
	for {
		var r *struct {
			Code, Accepted, Job, Unstarted, Cancelled int
			More                                      bool
			Notice, Error                             string
			Max                                       int
			MaxLabel                                  int    `json:"max_label"`
			MemoryNeed                                uint64 `json:"memory_need_bytes"`
		}
		if err := d.Decode(&r); err != nil || r == nil || r.Code < 0 || r.Code > 255 || r.Job != 0 && r.Job != accepted {
			return lostSubmission(ctx, id)
		}
		// Only a terminal reply can carry results or final resource limits.
		interim := r.More && r.Code == 0 && r.Error == "" && r.Job == 0 && r.Unstarted == 0 &&
			r.Cancelled == 0 && r.Max == 0 && r.MaxLabel == 0 && r.MemoryNeed == 0
		switch {
		case interim && accepted == 0 && r.Accepted > 0 && r.Notice == "":
			accepted = r.Accepted
			// The command may wait in the queue indefinitely. Its execution
			// deadline, if any, is enforced by the pool after admission.
			if err := conn.SetDeadline(time.Time{}); err != nil {
				return lostSubmission(ctx, id)
			}
		case interim && r.Accepted == 0 && r.Notice != "":
			// A space measurement can emit a notice before the receipt.
			// Consume it privately without accepting the job or extending
			// the handshake deadline. Success still needs a real receipt.
			continue
		case r.More || r.Accepted != 0 || r.Notice != "":
			return lostSubmission(ctx, id)
		case r.Error != "" && r.Code != 0:
			return r.Code, fmt.Errorf("pool reported exit %d, check ak why %s", r.Code, id)
		case accepted == 0 || r.Error != "" || r.Unstarted != 0 || r.Cancelled != 0:
			return lostSubmission(ctx, id)
		default:
			return r.Code, nil
		}
	}
}
