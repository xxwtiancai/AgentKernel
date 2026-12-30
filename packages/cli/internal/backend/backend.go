// Package backend is the boundary with the pinned stock Ripsaw executable.
// Only the fields needed by AgentKernel are decoded. In particular we never
// forward raw status, history, commands, directories or environment strings.
package backend

import (
	"bytes"
	"context"
	"debug/buildinfo"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"syscall"
	"time"

	"agentkernel/packages/cli/internal/identity"
)

const (
	Release     = "v0.5.7"
	Revision    = "c0cacf92e9b8cca47098b88aabc1c2e9d7bbf2c6"
	PoolVersion = "akpool-v1"

	wireHeader   = "\x01" // Ripsaw local protocol 1.
	maxWireBytes = 16 << 20
)

type Client struct {
	Path string
	Home string
}

// Find resolves the same endpoint as Ripsaw. Do not manufacture an isolated
// pool on a permission error or a per-client temporary directory.
func Find() (Client, error) {
	home := os.Getenv("RIPSAW_HOME")
	if home == "" {
		base, err := os.UserCacheDir()
		if err != nil {
			return Client{}, err
		}
		home = filepath.Join(base, "ripsaw")
	}
	if !filepath.IsAbs(home) {
		return Client{}, errors.New("RIPSAW_HOME must be an absolute path shared by all clients")
	}
	home = filepath.Clean(home)
	if len(filepath.Join(home, "pool.sock")) >= len(syscall.RawSockaddrUnix{}.Path) {
		return Client{}, errors.New("pool socket path too long, choose a shorter shared RIPSAW_HOME")
	}
	info, err := os.Lstat(home)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return Client{}, fmt.Errorf("pool directory unavailable: %w", err)
	}
	if err == nil && (!info.IsDir() || info.Mode().Perm()&0077 != 0 ||
		info.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid())) {
		return Client{}, errors.New("pool directory must be a private directory owned by you (0700), not a symlink")
	}
	socket, err := os.Lstat(filepath.Join(home, "pool.sock"))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return Client{}, errors.New("cannot inspect pool endpoint")
	}
	if err == nil && (socket.Mode()&os.ModeSocket == 0 || socket.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid())) {
		return Client{}, errors.New("pool endpoint must be a local socket owned by you")
	}
	path := os.Getenv("AK_RIPSAW")
	if path == "" {
		// make setup places both binaries together. This lookup uses the
		// installed executable's directory, never the caller's project.
		if self, e := os.Executable(); e == nil {
			sibling := filepath.Join(filepath.Dir(self), "ripsaw")
			if info, e := os.Lstat(sibling); e == nil && info.Mode().IsRegular() &&
				info.Mode().Perm()&0022 == 0 && info.Mode().Perm()&0111 != 0 {
				path = sibling
			}
		}
	}
	if path == "" {
		path, err = exec.LookPath("ripsaw")
		if err != nil {
			return Client{}, fmt.Errorf("Ripsaw %s required, install github.com/shreeve/ripsaw/cmd/ripsaw@%s or set AK_RIPSAW", Release, Release)
		}
	} else if !filepath.IsAbs(path) {
		return Client{}, errors.New("AK_RIPSAW must be an absolute executable path")
	}
	executable, statErr := os.Stat(path)
	if _, err := exec.LookPath(path); err != nil || statErr != nil || !executable.Mode().IsRegular() {
		return Client{}, errors.New("Ripsaw client is not an executable file")
	}
	return Client{path, home}, nil
}

func (c Client) PoolID() string {
	// The socket directory may not exist yet. Resolve its nearest existing
	// ancestor so /tmp on macOS has the same identity before first use.
	path, suffix := c.Home, ""
	for {
		if resolved, err := filepath.EvalSymlinks(path); err == nil {
			path = filepath.Join(resolved, suffix)
			break
		}
		if path == filepath.Dir(path) {
			path = c.Home
			break
		}
		suffix = filepath.Join(filepath.Base(path), suffix)
		path = filepath.Dir(path)
	}
	return identity.Digest("pool", strconv.Itoa(os.Geteuid())+":"+path)
}

// query is deliberately bounded even if a backend is wedged or misconfigured.
func (c Client) query(ctx context.Context, args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, c.Path, args...)
	cmd.WaitDelay = time.Second
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("start Ripsaw: %w", err)
	}
	// An inherited write end can outlive the process. WaitDelay alone cannot
	// interrupt our ReadAll, since it runs before Wait.
	stop := context.AfterFunc(ctx, func() { out.Close() })
	defer stop()
	const maxBytes = 16 << 20
	data, readErr := io.ReadAll(io.LimitReader(out, maxBytes+1))
	if len(data) > maxBytes || readErr != nil {
		cancel()
	}
	err = cmd.Wait()
	if len(data) > maxBytes {
		return nil, errors.New("backend response exceeds 16 MiB")
	}
	if ctx.Err() != nil {
		return nil, fmt.Errorf("Ripsaw %s: %w", args[0], ctx.Err())
	}
	if readErr != nil {
		return nil, readErr
	}
	if err != nil {
		return nil, fmt.Errorf("Ripsaw %s failed: %w", args[0], err)
	}
	return data, nil
}

// clientVersion reads Go build metadata without running the client. Do not spawn
// a preflight child immediately before exec: its SIGCHLD can race an image
// transition on Darwin. This is a compatibility check, not authentication.
func (c Client) clientVersion() (string, error) {
	const module = "github.com/shreeve/ripsaw"
	info, err := buildinfo.ReadFile(c.Path)
	if err != nil || info.Path != module+"/cmd/ripsaw" || info.Main.Path != module || info.Main.Replace != nil {
		return "", errors.New("unrecognized Ripsaw executable, install the pinned Go binary")
	}
	v := info.Main.Version
	for _, setting := range info.Settings {
		switch setting.Key {
		case "vcs.revision":
			v = setting.Value
		case "vcs.modified":
			if setting.Value == "true" {
				return "", errors.New("modified Ripsaw build is unsupported")
			}
		}
	}
	if !supported(v) {
		return "", fmt.Errorf("unsupported Ripsaw client, require %s (%s)", Release, Revision[:12])
	}
	return v, nil
}

func (c Client) dial(ctx context.Context) (*net.UnixConn, error) {
	conn, err := (&net.Dialer{Timeout: time.Second}).DialContext(ctx, "unix", filepath.Join(c.Home, "pool.sock"))
	if err != nil {
		return nil, err
	}
	// The fixed "unix" network yields *net.UnixConn for peer and descriptor operations.
	return conn.(*net.UnixConn), nil
}

// Status issues a single read-only, descriptor-free v0.5.7 request. It never
// starts a pool or a subprocess. Only an absent or refused socket means idle.
func (c Client) Status(ctx context.Context) (Status, error) {
	return c.readStatus(ctx, false)
}

// Preflight retains the same version and pool checks as Status. Stock servers
// ignore AKProbe and return their usual snapshot. The optimized backend avoids
// copying every live command and resource reading for each new submission.
func (c Client) Preflight(ctx context.Context) (Status, error) {
	return c.readStatus(ctx, true)
}

func (c Client) readStatus(ctx context.Context, compact bool) (Status, error) {
	version, err := c.clientVersion()
	if err != nil {
		return Status{}, err
	}
	conn, err := c.dial(ctx)
	if errors.Is(err, syscall.ENOENT) || errors.Is(err, syscall.ECONNREFUSED) {
		return Status{Pool: Pool{ID: c.PoolID(), ClientVersion: version}, Runs: []Run{}}, nil
	}
	if err != nil {
		return Status{}, fmt.Errorf("connect to pool: %w", err)
	}
	defer conn.Close()
	deadline := time.Now().Add(3 * time.Second)
	if d, ok := ctx.Deadline(); ok && d.Before(deadline) {
		deadline = d
	}
	if err := conn.SetDeadline(deadline); err != nil {
		return Status{}, err
	}
	body := `{"Op":"status"}`
	if compact {
		body = `{"Op":"status","AKProbe":true}`
	}
	if _, err := io.WriteString(conn, wireHeader+body+"\n"); err != nil {
		return Status{}, err
	}
	var reply struct{ Status *snapshot }
	if err := json.NewDecoder(io.LimitReader(conn, maxWireBytes)).Decode(&reply); err != nil {
		return Status{}, errors.New("invalid or missing Ripsaw status reply")
	}
	s := reply.Status
	if s == nil || s.Running == nil || !*s.Running || s.Budget < 1 || s.PID <= 0 || s.PoolStartedMS <= 0 || s.PoolVersion == "" {
		return Status{}, errors.New("incomplete Ripsaw status, cannot identify the pool")
	}
	s.ClientVersion = version
	if compact {
		return s.preflight(), nil
	}
	return s.public(c.PoolID()), nil
}

var (
	ErrNotFound  = errors.New("no matching receipt, outcome unknown, do not resubmit automatically")
	ErrAmbiguous = errors.New("ambiguous request identity, refusing to act")
)

// History is a best-effort receipt, never a source of admission decisions.
// Ripsaw rotates two 4 MiB logs. Request all retained rows, since its default
// limit of 20 could omit a recent request on a busy host.
func (c Client) History(ctx context.Context, id string) (Run, error) {
	data, err := c.query(ctx, "history", "--json", "-n", "100000")
	if err != nil {
		return Run{}, err
	}
	return history(bytes.NewReader(data), id)
}
