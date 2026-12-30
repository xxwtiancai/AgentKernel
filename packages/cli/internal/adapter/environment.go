package adapter

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
)

// Inherited reports when submitting a new top-level request could self-block
// or lose a parent's jobserver. A session name alone grants no resources.
func Inherited(env []string) bool {
	nested, parent := inherited(environment(env))
	return nested || parent
}

func environment(entries []string) map[string]string {
	env := make(map[string]string)
	for _, entry := range entries {
		key, value, ok := strings.Cut(entry, "=")
		if ok {
			env[key] = value
		}
	}
	return env
}

var makeKeys = [...]string{"CARGO_MAKEFLAGS", "MAKEFLAGS", "MFLAGS"}

func inherited(env map[string]string) (nested, parent bool) {
	nested = env["AK_ACTIVE"] == "1" || env["RIPSAW_ACTIVE"] == "1"
	for _, key := range makeKeys {
		if validJobserver(jobserverAuth(env[key])) {
			return nested, true
		}
	}
	return nested, false
}

// The last --jobserver-auth wins. Older versions use --jobserver-fds.
// Do not interpret a make variable assignment as an option.
func jobserverAuth(flags string) string {
	var auth, fds string
	var found bool
	for _, word := range strings.Fields(flags) {
		if word == "--" {
			break
		}
		if v, ok := strings.CutPrefix(word, "--jobserver-auth="); ok {
			auth, found = v, true
		} else if v, ok := strings.CutPrefix(word, "--jobserver-fds="); ok {
			fds = v
		}
	}
	if found {
		return auth
	}
	return fds
}

// Validate the transport without opening FIFOs or consuming a token.
// An open pipe cannot prove that the other end is still being serviced.
func validJobserver(auth string) bool {
	if path, ok := strings.CutPrefix(auth, "fifo:"); ok {
		fi, err := os.Stat(path)
		return err == nil && fi.Mode()&os.ModeNamedPipe != 0
	}
	r, w, ok := strings.Cut(auth, ",")
	if !ok {
		return false
	}
	return pipeFD(r, syscall.O_RDONLY) && pipeFD(w, syscall.O_WRONLY)
}

func pipeFD(value string, access uintptr) bool {
	fd, err := strconv.ParseUint(value, 10, 31)
	var st syscall.Stat_t
	if err != nil || fd < 3 || syscall.Fstat(int(fd), &st) != nil || st.Mode&syscall.S_IFMT != syscall.S_IFIFO {
		return false
	}
	// A stale marker can name a new, unrelated pipe created by the runtime.
	// Never rely on an FD that will disappear when the caller does exec.
	flags, _, errno := syscall.Syscall(syscall.SYS_FCNTL, uintptr(fd), syscall.F_GETFD, 0)
	if errno != 0 || flags&syscall.FD_CLOEXEC != 0 {
		return false
	}
	mode, _, errno := syscall.Syscall(syscall.SYS_FCNTL, uintptr(fd), syscall.F_GETFL, 0)
	return errno == 0 && mode&syscall.O_ACCMODE == access
}

// Ripsaw replaces CARGO_MAKEFLAGS and strips job counts from MAKEFLAGS.
// Avoid clobbering user choices, including stale or disabled jobservers.
func makeOverrides(env map[string]string) bool {
	if env["CARGO_MAKEFLAGS"] != "" {
		return true
	}
	for _, key := range makeKeys {
		for i, word := range strings.Fields(env[key]) {
			if word == "--" {
				break
			}
			if strings.HasPrefix(word, "--jobserver-") || longFlag(word, "--jobs") || shortFlag(word, 'j') {
				return true
			}
			if i == 0 && !strings.ContainsAny(word, "-=") && strings.Contains(word, "j") {
				return true
			}
		}
	}
	return false
}

// Cargo merges configuration from every ancestor of its invocation directory
// and from Cargo home. Any file could supply build.jobs, even via an include.
// Avoid opening files, evaluating TOML or assuming an unreadable path is safe.
func cargoConfigured(dir string, env map[string]string) bool {
	if !filepath.IsAbs(dir) {
		return true
	}
	cwd, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return true
	}
	for parent := cwd; ; parent = filepath.Dir(parent) {
		if hasConfig(filepath.Join(parent, ".cargo")) {
			return true
		}
		if filepath.Dir(parent) == parent {
			break
		}
	}
	home := env["CARGO_HOME"]
	if home == "" {
		if !filepath.IsAbs(env["HOME"]) {
			return true
		}
		home = env["HOME"] + "/.cargo"
	}
	if !filepath.IsAbs(home) {
		home = cwd + "/" + home
	}
	return hasConfig(home)
}

func hasConfig(dir string) bool {
	for _, name := range []string{"config", "config.toml"} {
		// Keep path/../ intact. Path cleaning would give a different result
		// when a component of CARGO_HOME is a symlink.
		if _, err := os.Lstat(dir + "/" + name); !os.IsNotExist(err) {
			return true
		}
	}
	return false
}
