package adapter

import (
	"fmt"
	"os"
	"path/filepath"
	"syscall"
	"testing"
)

func TestCallerEnvironment(t *testing.T) {
	opts := options(t)
	for _, item := range []string{"CARGO_BUILD_JOBS=default", "CARGO_BUILD_JOBS=", "MAKEFLAGS=-j4", "MFLAGS=-kj8", "MAKEFLAGS=kj", "MAKEFLAGS=--jobs=3", "CARGO_MAKEFLAGS=-s", "MAKEFLAGS=--jobserver-auth=-1,-1", "MAKEFLAGS=--jobserver-auth=fifo:/absent"} {
		o := opts
		o.Env = append(o.Env, item)
		if Inherited(o.Env) {
			t.Errorf("spurious parent for %q", item)
		}
		if d := mustPlan(t, o, "cargo", "check"); d.Mode != "preserve" || d.Reason != "cargo_environment" {
			t.Errorf("did not preserve %q: %+v", item, d)
		}
	}
	for _, item := range []string{"AK_ACTIVE=1", "RIPSAW_ACTIVE=1"} {
		o := opts
		o.Env = append(o.Env, item)
		d := mustPlan(t, o, "playwright", "test")
		if !Inherited(o.Env) || !d.Nested || d.ParentJobserver || d.Mode != "inherit" || d.Reason != "nested" {
			t.Errorf("unexpected decision for %q: %+v", item, d)
		}
	}
	for _, item := range []string{"AK_SESSION=dev", "RIPSAW_RUN=8", "AK_ACTIVE=0", "RIPSAW_ACTIVE=0", "MAKEFLAGS=ks", "MAKEFLAGS=-j", "MAKEFLAGS=--jobserver-auth=0,1", "SOME_JOB=1"} {
		if Inherited([]string{item}) {
			t.Errorf("unexpected inheritance from %q", item)
		}
	}
	opts.Env = append(opts.Env, "MAKEFLAGS=s -- NAME=foo -j2")
	if d := mustPlan(t, opts, "cargo", "check"); d.Mode != "jobserver" {
		t.Errorf("misread make variable as a flag: %+v", d)
	}
}

func TestParentFIFO(t *testing.T) {
	opts := options(t)
	path := filepath.Join(opts.Dir, "jobserver")
	if err := syscall.Mkfifo(path, 0o600); err != nil {
		t.Fatal(err)
	}
	auth := "--jobserver-auth=fifo:" + path
	for _, key := range []string{"CARGO_MAKEFLAGS", "MAKEFLAGS", "MFLAGS"} {
		o := opts
		o.Env = append(o.Env, key+"=-j --jobserver-auth=-1,-1 "+auth+" --silent")
		d := mustPlan(t, o, "cargo", "build")
		if !Inherited(o.Env) || !d.ParentJobserver || d.Nested || d.Mode != "inherit" || d.Reason != "parent_jobserver" {
			t.Errorf("unexpected parent handling for %s: %+v", key, d)
		}
	}
	for _, item := range []string{
		"MAKEFLAGS=" + auth + " --jobserver-auth=-1,-1",
		"MAKEFLAGS=NAME=" + auth,
		"MAKEFLAGS=-- NAME=x " + auth,
		"OTHER=" + auth,
		"MAKEFLAGS=--jobserver-auth=fifo:" + opts.Dir,
	} {
		if Inherited([]string{item}) {
			t.Errorf("unexpected inheritance from %q", item)
		}
	}
}

func TestParentPipe(t *testing.T) {
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	defer w.Close()
	if Inherited([]string{fmt.Sprintf("MFLAGS=--jobserver-auth=%d,%d", r.Fd(), w.Fd())}) {
		t.Error("close-on-exec pipe must not be inherited")
	}
	// Go sets CLOEXEC on new files. Model the open descriptors received
	// from a parent make process by duplicating them without CLOEXEC.
	read, err := syscall.Dup(int(r.Fd()))
	if err != nil {
		t.Fatal(err)
	}
	defer syscall.Close(read)
	write, err := syscall.Dup(int(w.Fd()))
	if err != nil {
		t.Fatal(err)
	}
	writer := os.NewFile(uintptr(write), "jobserver-writer")
	defer writer.Close()
	if Inherited([]string{fmt.Sprintf("MFLAGS=--jobserver-auth=%d,%d", write, read)}) {
		t.Error("reversed descriptors must not be inherited")
	}
	fds := fmt.Sprintf("%d,%d", read, write)
	for _, arg := range []string{"--jobserver-fds=", "--jobserver-auth="} {
		if !Inherited([]string{"MAKEFLAGS=-j " + arg + fds}) {
			t.Errorf("missing inherited pipe for %s", arg)
		}
	}
	if _, err := w.Write([]byte{'+'}); err != nil {
		t.Fatal(err)
	}
	d := mustPlan(t, Options{Env: []string{"MFLAGS=--jobserver-fds=" + fds}}, "wrapper")
	if d.Mode != "inherit" || !d.ParentJobserver {
		t.Errorf("wrapper lost the inherited pipe: %+v", d)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	if Inherited([]string{"MAKEFLAGS=--jobserver-auth=" + fds}) {
		t.Error("stale file descriptor pair passed validation")
	}
	buf := []byte{0}
	if _, err := r.Read(buf); err != nil || buf[0] != '+' {
		t.Errorf("parent token changed: %q, err %v", buf, err)
	}
}

func TestCargoConfigDiscovery(t *testing.T) {
	for _, variant := range []string{"ancestor", "local", "home", "custom", "relative", "symlink", "symlink_home", "fifo", "missing_directory", "relative_directory", "no_home"} {
		t.Run(variant, func(t *testing.T) {
			o := options(t)
			top := o.Dir
			o.Dir = filepath.Join(top, "project", "child")
			if err := os.MkdirAll(o.Dir, 0o700); err != nil {
				t.Fatal(err)
			}
			var config string
			switch variant {
			case "ancestor":
				config = filepath.Join(top, ".cargo", "config.toml")
			case "local", "symlink", "fifo":
				config = filepath.Join(o.Dir, ".cargo", "config")
			case "home":
				config = filepath.Join(environment(o.Env)["HOME"], ".cargo", "config.toml")
			case "custom":
				o.Env = append(o.Env, "CARGO_HOME="+top)
				config = filepath.Join(top, "config")
			case "relative":
				o.Env = append(o.Env, "CARGO_HOME=../custom")
				config = filepath.Join(top, "project", "custom", "config.toml")
			case "symlink_home":
				child := filepath.Join(top, "real", "child")
				if err := os.MkdirAll(child, 0o700); err != nil {
					t.Fatal(err)
				}
				if err := os.Symlink(child, filepath.Join(o.Dir, "link")); err != nil {
					t.Fatal(err)
				}
				o.Env = append(o.Env, "CARGO_HOME=link/..")
				config = filepath.Join(top, "real", "config.toml")
			case "missing_directory":
				o.Dir = filepath.Join(top, "missing")
			case "relative_directory":
				o.Dir = "."
			case "no_home":
				o.Env = nil
			}
			if config != "" {
				if err := os.MkdirAll(filepath.Dir(config), 0o700); err != nil {
					t.Fatal(err)
				}
				var err error
				switch variant {
				case "symlink":
					err = os.Symlink("missing", config)
				case "fifo":
					err = syscall.Mkfifo(config, 0o600)
				default:
					err = os.WriteFile(config, []byte("[build]\njobs = 1\n"), 0o600)
				}
				if err != nil {
					t.Fatal(err)
				}
			}
			d := mustPlan(t, o, "cargo", "build")
			if d.Mode != "preserve" || d.Reason != "cargo_config" {
				t.Errorf("ignored possible project configuration: %+v", d)
			}
		})
	}
}
