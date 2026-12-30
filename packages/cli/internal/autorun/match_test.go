package autorun

import (
	"slices"
	"strings"
	"testing"
)

func TestCommonBuildsAndTests(t *testing.T) {
	var tools []string
	for _, command := range []string{
		"go build ./packages/cli/cmd/ak", "go test -v -race ./...", "go -C project test ./...",
		"cargo build --release", "cargo +stable check -q", "cargo test -- --nocapture",
		"make", "make -j4", "make -s --jobs=4 test", "make -C src -j 4 build test", "make check FLAGS=-v",
		"gmake -f Makefile ci", "ninja -C out", "ninja all",
		"cmake --build build --parallel 2", "cmake --build . --target tests",
		"ctest", "ctest -V --test-dir build", "pytest", "pytest -n auto tests",
		"npm test", "npm run build", "npm run test:unit -- --runInBand",
		"pnpm build", "pnpm run test", "yarn test", "yarn run build",
		"bun build app.ts", "bun run test", "bun test",
		"playwright test --workers=4 --trace on", "npx playwright test", "npx --no-install playwright test",
	} {
		argv := strings.Fields(command)
		if !Match(argv[0], argv[1:]) {
			t.Errorf("missed %q", command)
		}
		tools = append(tools, argv[0])
	}
	slices.Sort(tools)
	want := slices.Compact(tools)
	got := Tools()
	if !slices.Equal(got, want) {
		t.Fatalf("Tools() = %q, want %q", got, want)
	}
	got[0] = "unexpected"
	if !slices.Equal(Tools(), want) {
		t.Fatal("Tools() returned shared storage")
	}
}

func TestOtherInvocationsPassThrough(t *testing.T) {
	for _, command := range []string{
		"sh -c make", "python -m pytest", "git test", "/usr/bin/make", "ak run -- make",
		"go", "go version", "go env", "go mod tidy", "go run main.go", "go -C",
		"go test -list=.", "go test -n ./...", "go test -h", "go test --help",
		"cargo", "cargo run", "cargo install foo", "cargo test -- --list", "cargo +nightly",
		"make clean", "make install", "make -C test deploy", "make test publish",
		"make -n test", "make --dry-run", "make --help", "make -f", "make -jwatch",
		"ninja clean", "ninja -t targets", "ninja -n", "cmake -S . -B build",
		"cmake --build", "cmake --install build", "cmake --build . --target install",
		"cmake --build build --target=watch", "cmake --help-command-list",
		"ctest -N", "ctest --show-only=json-v1", "pytest --collect-only", "pytest --pdb",
		"pytest --trace", "pytest --fixtures", "pytest -V", "make --jobs=no",
		"npm", "npm install", "npm run", "npm start", "npm run dev", "npm run test:watch",
		"npm run test -- --watchAll", "pnpm publish", "yarn build --watch=true", "bun dev",
		"npx any-package test", "npx playwright", "npx playwright install", "npx playwright test --ui",
		"playwright test --ui-port=1234", "playwright test --debug", "playwright test --list",
	} {
		argv := strings.Fields(command)
		if Match(argv[0], argv[1:]) {
			t.Errorf("unexpectedly selected %q", command)
		}
	}
	if Match("npm", []string{"run", "test --watch"}) || Match("go", []string{"test ./..."}) {
		t.Fatal("interpreted shell text inside an argument")
	}
}
