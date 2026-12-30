package backend

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"time"

	"agentkernel/packages/cli/internal/identity"
)

// Cancel holds a connection to one server process *before* resolving the ID.
// Calling "ripsaw cancel N LABEL" after a separate status lookup would let
// a restarted pool reuse both N and LABEL. Never reconnect or retry a write.
func (c Client) Cancel(ctx context.Context, id string) (Run, error) {
	if !identity.ValidID(id) {
		return Run{}, errors.New("expected an ak request ID from status")
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	conn, err := c.dial(ctx)
	if err != nil {
		return Run{}, errors.New("no reachable pool, no cancellation sent")
	}
	defer conn.Close()
	pid, err := connectedPID(conn)
	if err != nil {
		return Run{}, errors.New("cannot establish server identity, no cancellation sent")
	}
	status, err := c.Status(ctx)
	if err != nil {
		return Run{}, err
	}
	run, err := cancelTarget(status, pid, id)
	if err != nil {
		return Run{}, err
	}
	if err := conn.SetDeadline(time.Now().Add(2 * time.Second)); err != nil {
		return Run{}, err
	}
	if err := sendCancel(conn, run); err != nil {
		return Run{}, fmt.Errorf("cancel not confirmed, check ak why %s: %w", id, err)
	}

	// Acceptance is not termination. The journal is asynchronous and can drop
	// records. Never turn a missing receipt into a successful cancellation.
	tick := time.NewTicker(60 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return Run{}, fmt.Errorf("cancel requested, terminal receipt unavailable, check ak why %s", id)
		case <-tick.C:
			receipt, err := c.History(ctx, id)
			if errors.Is(err, ErrNotFound) {
				continue
			}
			if err != nil {
				return Run{}, err
			}
			if receipt.JobID != run.JobID || receipt.Submitted != run.Submitted || receipt.Tag != run.Tag || receipt.label != run.label {
				return Run{}, ErrAmbiguous
			}
			if receipt.State != "cancelled" || *receipt.ExitCode != 130 {
				return Run{}, fmt.Errorf("terminal state %s, cancellation not confirmed", receipt.State)
			}
			return receipt, nil
		}
	}
}

// The kernel identifies the process on the connected socket, even if the
// filesystem endpoint is replaced between inspection and a state change.
func connectedPID(conn *net.UnixConn) (int, error) {
	raw, err := conn.SyscallConn()
	if err != nil {
		return 0, err
	}
	var pid int
	var peerErr error
	if err := raw.Control(func(fd uintptr) { pid, peerErr = peerPID(int(fd)) }); err != nil {
		return 0, err
	}
	if peerErr != nil || pid <= 0 {
		return 0, errors.New("cannot establish pool identity")
	}
	return pid, nil
}

func cancelTarget(status Status, peer int, id string) (Run, error) {
	if err := status.checkBuilds(); err != nil {
		return Run{}, err
	}
	if !status.Running || peer <= 0 || status.PID != peer || status.PoolStartedMS <= 0 {
		return Run{}, errors.New("pool changed, no cancellation sent")
	}
	run, err := status.Lookup(id)
	if errors.Is(err, ErrNotFound) {
		return Run{}, errors.New("request is not live in this pool, no cancellation sent")
	}
	return run, err
}

// Pinned to the private Ripsaw v0.5.7 protocol. See
// cmd/ripsaw/wire.go (protocol 1) and server.go (case "cancel"). The server
// still verifies the stable label in the same event as the cancellation.
func sendCancel(conn io.ReadWriter, run Run) error {
	req := struct {
		Op   string
		ID   int
		Spec struct{ Label string }
	}{Op: "cancel", ID: run.JobID}
	req.Spec.Label = run.label
	if _, err := conn.Write([]byte(wireHeader)); err != nil {
		return err
	}
	if err := json.NewEncoder(conn).Encode(req); err != nil {
		return err
	}
	var reply *struct {
		Error string
		Code  int
		Retry bool
	}
	dec := json.NewDecoder(io.LimitReader(conn, 4096))
	dec.DisallowUnknownFields()
	// Null and unrelated frames must not decode as an empty acknowledgement.
	// Decoder errors may contain arbitrary peer-supplied field names.
	if err := dec.Decode(&reply); err != nil || reply == nil || reply.Error != "" || reply.Code != 0 || reply.Retry {
		return errors.New("pinned backend did not accept cancellation")
	}
	return nil
}
