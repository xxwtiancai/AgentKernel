package cli

import (
	"context"
	"debug/buildinfo"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"syscall"

	"agentkernel/packages/cli/internal/backend"
)

// serve never adjusts a running user's pool or chooses a second socket. The
// backend's listener lock arbitrates races with another server starting up.
func serve(args []string) int {
	if len(args) == 1 && (args[0] == "-h" || args[0] == "--help") {
		fmt.Print(`Usage: ak serve [Ripsaw serve options]
  --cpus N --max N --sample 100ms   CPU budget, process limit, sample interval
  --ak-reserve=false               disable initial CPU measurement grace
  --ak-burst=false                 keep the strict stock host-idle gate
  --ak-nice N                       lower background child priority by N (0..19)
  --ak-interactive=true            authorize bounded interactive preference
  --ak-spawn=false                 use the normal launcher on macOS
  --idle 0                         foreground, until stopped
Defaults: up to 2 CPU units, 2 live slots, 100ms samples, adaptive second start.
Requires the ak-pool and ripsaw executables. Stop an idle pool with ripsaw stop.
`)
		return 0
	}
	if err := boundary(); err != nil {
		return fail(1, err)
	}
	if os.Getenv("AK_ACTIVE") == "1" || os.Getenv("RIPSAW_ACTIVE") == "1" {
		return fail(1, errors.New("cannot serve from inside a managed command"))
	}
	client, err := backend.Find()
	if err != nil {
		return fail(1, err)
	}
	s, err := client.Status(context.Background())
	if err != nil {
		return fail(1, err)
	}
	if s.Running {
		return fail(1, errors.New("pool already running, drain and stop it before switching"))
	}
	path, err := poolExecutable()
	if err != nil {
		return fail(1, err)
	}
	command := []string{path, "serve", "--ak-api=1", "--max=2", "--sample=100ms", "--idle=0"}
	return fail(126, syscall.Exec(path, append(command, args...), os.Environ()))
}

func poolExecutable() (string, error) {
	path := os.Getenv("AK_POOL")
	if path == "" {
		self, err := os.Executable()
		if err != nil {
			return "", err
		}
		path = filepath.Join(filepath.Dir(self), "ak-pool")
	}
	if !isPool(path) {
		return "", errors.New("install the pinned ak-pool beside ak with make pool or set AK_POOL to its absolute path")
	}
	return path, nil
}

func isPool(path string) bool {
	fi, err := os.Lstat(path)
	if !filepath.IsAbs(path) || err != nil || !fi.Mode().IsRegular() || fi.Mode()&0111 == 0 || fi.Mode()&0022 != 0 {
		return false
	}
	info, err := buildinfo.ReadFile(path)
	if err != nil || info.Path != "github.com/shreeve/ripsaw/cmd/ripsaw" {
		return false
	}
	for _, s := range info.Settings {
		if s.Key == "-tags" && s.Value == "akpool" {
			return true
		}
	}
	return false
}
