package autorun

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

func TestSlotsShareLimitAndReleaseOnClose(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"enabled.json", "slot-0", "slot-1"} {
		if err := os.WriteFile(filepath.Join(dir, name), nil, 0400); err != nil {
			t.Fatal(err)
		}
	}
	check := func(want int) {
		t.Helper()
		if n, err := Busy(dir, 2); err != nil || n != want {
			t.Fatalf("Busy = %d, %v, want %d", n, err, want)
		}
	}
	check(0)
	first, err := Acquire(dir, 2)
	if err != nil {
		t.Fatal(err)
	}
	flags, _, errno := syscall.Syscall(syscall.SYS_FCNTL, first.Fd(), syscall.F_GETFD, 0)
	if errno != 0 || flags&syscall.FD_CLOEXEC == 0 {
		t.Fatalf("missing close-on-exec: flags=%d, errno=%v", flags, errno)
	}
	check(1)
	second, err := Acquire(dir, 2)
	if err != nil {
		t.Fatal(err)
	}
	check(2)
	type result struct {
		f   *os.File
		err error
	}
	done := make(chan result, 1)
	go func() {
		f, err := Acquire(dir, 2)
		done <- result{f, err}
	}()
	select {
	case r := <-done:
		t.Fatalf("acquired while full: %+v", r)
	case <-time.After(75 * time.Millisecond):
	}
	check(2)
	second.Close()
	select {
	case r := <-done:
		if r.err != nil {
			t.Fatal(r.err)
		}
		check(2)
		r.f.Close()
	case <-time.After(2 * time.Second):
		t.Fatal("waiter did not acquire the second slot")
	}
	check(1)
	first.Close()
	check(0)
}

func TestSlotsRejectInvalidInputs(t *testing.T) {
	dir := t.TempDir()
	for _, limit := range []int{-1, 0, 1, 33} {
		if _, err := Acquire(dir, limit); err == nil {
			t.Fatalf("accepted invalid limit or missing slot for limit %d", limit)
		}
		if _, err := Busy(dir, limit); err == nil {
			t.Fatalf("reported occupancy with limit %d and no files", limit)
		}
	}
	target := filepath.Join(dir, "target")
	if err := os.WriteFile(target, nil, 0400); err != nil {
		t.Fatal(err)
	}
	for name, create := range map[string]func(string) error{
		"symlink":   func(path string) error { return os.Symlink(target, path) },
		"hardlink":  func(path string) error { return os.Link(target, path) },
		"directory": func(path string) error { return os.Mkdir(path, 0700) },
		"fifo":      func(path string) error { return syscall.Mkfifo(path, 0600) },
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			if err := os.WriteFile(filepath.Join(dir, "enabled.json"), nil, 0400); err != nil {
				t.Fatal(err)
			}
			if err := create(filepath.Join(dir, "slot-0")); err != nil {
				t.Fatal(err)
			}
			if _, err := Acquire(dir, 1); err == nil {
				t.Fatal("acquired an invalid slot")
			}
			if _, err := Busy(dir, 1); err == nil {
				t.Fatal("counted an invalid slot")
			}
		})
	}
}
