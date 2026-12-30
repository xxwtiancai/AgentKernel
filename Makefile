AK_CALLER_PATH := $(PATH)

# A developer can keep a complete Go distribution under this ignored
# checkout-local path. An existing toolchain on PATH always takes precedence.
ifeq ($(shell command -v go 2>/dev/null),)
ifneq ($(wildcard .local/go/bin/go),)
GO ?= $(realpath .local/go/bin/go)
GOFMT ?= $(realpath .local/go/bin/gofmt)
export PATH := $(realpath .local/go/bin):$(PATH)
endif
endif

GO ?= go
GOFMT ?= gofmt
PYTHON ?= python3
RIPSAW_VERSION := v0.5.7
VERSION ?= dev
FUZZTIME ?= 5s
BLOCKS ?= 3
MEASUREMENTS ?= measurements
DIST ?= dist

.PHONY: all help build demo connect auto-install auto-uninstall setup backend pool install fmt lint test race check integration verify
.PHONY: fuzz evidence charts perf release release-check smoke bundle check-tools ci

all: build

help:
	@echo "First time here? Run these from the AgentKernel directory."
	@echo "  make demo              Try three tasks in a temporary home (no setup)"
	@echo "  make connect           Connect detected agent CLIs in Bash or Zsh"
	@echo "  make auto-install      Configure native Codex and Claude Code startup"
	@echo "  make -C examples check   Verify from a new Codex or Claude Code session"
	@echo "  make auto-uninstall    Remove the queue and its startup entries"
	@echo "Use make setup only for the optional Ripsaw pool."

# Discover the user's tools, not a checkout-only toolchain used to build ak.
connect auto-install: export PATH := $(AK_CALLER_PATH)
connect:
	@$(MAKE) -s build
	@./bin/ak connect

auto-install:
	@$(MAKE) -s build
	@./bin/ak auto install
	@echo "Open this folder in a new agent session and run make -C examples check"

auto-uninstall:
	@if [ ! -x ./bin/ak ]; then $(MAKE) -s build; fi
	@./bin/ak auto uninstall

build:
	CGO_ENABLED=0 $(GO) build -trimpath -buildvcs=false -ldflags "-s -w -X main.version=$(VERSION)" -o bin/ak ./packages/cli/cmd/ak

# Exercise local routing without installing into the caller's home.
demo:
	@echo "Building AgentKernel for a temporary demo..."
	@$(MAKE) -s build
	@$(PYTHON) -I examples/queue_demo.py

# Keep stock Ripsaw available for compatibility and paired comparisons.
backend:
	mkdir -p bin
	GOBIN="$(CURDIR)/bin" $(GO) install -trimpath -ldflags="-s -w" github.com/shreeve/ripsaw/cmd/ripsaw@$(RIPSAW_VERSION)

pool:
	mkdir -p bin
	GO="$(GO)" $(PYTHON) packages/cli/pool/build.py --out "$(CURDIR)/bin/ak-pool" --test $(POOL_TEST_FLAGS)

setup: build backend pool
	AK_RIPSAW="$(CURDIR)/bin/ripsaw" ./bin/ak doctor

install:
	CGO_ENABLED=0 $(GO) install -trimpath -buildvcs=false -ldflags "-s -w -X main.version=$(VERSION)" ./packages/cli/cmd/ak

fmt:
	$(GOFMT) -w packages/cli tests/integration

lint:
	@files="$$($(GOFMT) -l packages/cli tests/integration)" && test -z "$$files" || { echo "Run make fmt"; $(GOFMT) -d packages/cli tests/integration; exit 1; }
	$(GO) mod tidy -diff
	$(GO) vet -tags=integration ./...
	$(GO) mod verify
	sh -n benchmarks/run.sh
	$(PYTHON) -m compileall -q benchmarks scripts packages/cli/pool

test:
	$(GO) test -count=1 -shuffle=on $(GO_TEST_FLAGS) ./...
	$(PYTHON) -m unittest discover -s benchmarks
	$(PYTHON) -m unittest discover -s scripts

race:
	$(GO) test -count=1 -race -shuffle=on ./...

fuzz:
	$(GO) test -run='^$$' -parallel=2 -fuzz='^FuzzPlaywrightArgumentBoundaries$$' -fuzztime=$(FUZZTIME) -timeout=2m ./packages/cli/internal/adapter
	$(GO) test -run='^$$' -parallel=2 -fuzz='^FuzzUnpack$$' -fuzztime=$(FUZZTIME) -timeout=2m ./packages/cli/internal/cli
	$(GO) test -run='^$$' -parallel=2 -fuzz='^FuzzRun$$' -fuzztime=$(FUZZTIME) -timeout=2m ./packages/cli/internal/replay

evidence:
	$(PYTHON) benchmarks/evidence.py

charts:
	$(PYTHON) benchmarks/evidence.py --charts

perf:
	PYTHON="$(PYTHON)" GO="$(GO)" sh benchmarks/run.sh "$(BLOCKS)" "$(MEASUREMENTS)"

check: lint test build
	@for trace in examples/replay/*.json; do ./bin/ak replay "$$trace" >/dev/null || exit 1; done

integration:
	PATH="$(CURDIR)/bin:$$PATH" $(GO) test -count=1 -tags=integration -timeout 3m ./tests/integration

verify: POOL_TEST_FLAGS := --race
verify: check race backend pool
	$(MAKE) integration AK_RIPSAW="$(CURDIR)/bin/ripsaw" AK_TEST_POOL=
	$(MAKE) integration AK_RIPSAW="$(CURDIR)/bin/ripsaw" AK_TEST_POOL="$(CURDIR)/bin/ak-pool"

check-tools: build
	$(PYTHON) -m unittest discover -s tests/integration -p 'test_auto*.py' -v
	$(PYTHON) -m unittest discover -s tests/integration -p test_lock_demo.py
	$(PYTHON) -m unittest discover -s tests/integration -p test_queue_demo.py
	$(PYTHON) -m unittest discover -s tests/integration -p test_onboarding.py -v
	@set -eu; dir="$$(mktemp -d)"; \
	trap 'rm -f "$$dir/raw.jsonl" "$$dir/result" "$$dir/check"; rmdir "$$dir"' EXIT; \
	nice -n 8 $(PYTHON) benchmarks/tools/checks.py --tuned-sample-ms 500 --blocks 1 --output "$$dir/raw.jsonl" > "$$dir/result"; \
	$(PYTHON) benchmarks/tools/checks.py --report "$$dir/raw.jsonl" > "$$dir/check"; \
	cmp "$$dir/result" "$$dir/check"; echo "Git and gofmt outputs and paired report verified"

# Keep CI artifacts separate from a maintainer's candidate release.
ci: VERSION := $(if $(filter dev,$(VERSION)),v0.0.0-ci.0,$(VERSION))
ci: verify
	$(MAKE) check-tools
	$(MAKE) fuzz
	$(MAKE) evidence
	$(MAKE) release-check DIST="$(DIST)/ci" VERSION="$(VERSION)"
	$(MAKE) bundle DIST="$(DIST)/ci" VERSION="$(VERSION)"

release:
	$(PYTHON) scripts/package.py --directory "$(DIST)" "$(VERSION)"

release-check:
	$(PYTHON) scripts/package.py --directory "$(DIST)" --repeat "$(VERSION)"

smoke:
	$(PYTHON) scripts/smoke.py --directory "$(DIST)" "$(VERSION)"

bundle:
	$(PYTHON) scripts/smoke.py --directory "$(DIST)" --bundle "$(VERSION)"
