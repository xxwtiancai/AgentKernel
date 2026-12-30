package adapter

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLocalCargoLimit(t *testing.T) {
	dir := t.TempDir()
	env := []string{"HOME=" + dir}
	args := []string{"cargo", "build"}
	if !LocalCargoLimit(args, dir, env) {
		t.Fatal("expected unmanaged Cargo to accept a local job budget")
	}
	for _, setting := range []string{"CARGO_BUILD_JOBS=8", "MAKEFLAGS=-j4", "AK_ACTIVE=1"} {
		if LocalCargoLimit(args, dir, append(env, setting)) {
			t.Fatalf("overrode %q", setting)
		}
	}
	if err := os.Mkdir(filepath.Join(dir, ".cargo"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, ".cargo", "config.toml"), []byte("[build]\njobs = 8\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if LocalCargoLimit(args, dir, env) {
		t.Fatal("overrode Cargo project configuration")
	}
}
