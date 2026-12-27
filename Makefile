GO ?= go
PYTHON ?= python3
RIPSAW_VERSION := v0.5.7
VERSION ?= dev
FUZZTIME ?= 5s
BLOCKS ?= 3
MEASUREMENTS ?= measurements

.PHONY: all build setup backend pool install fmt lint test race check integration verify
.PHONY: fuzz evidence perf release release-check smoke bundle

all: build

build:
	CGO_ENABLED=0 $(GO) build -trimpath -buildvcs=false -ldflags "-s -w -X main.version=$(VERSION)" -o bin/ak ./cmd/ak

# Keep stock Ripsaw available for compatibility and paired comparisons.
backend:
	mkdir -p bin
	GOBIN="$(CURDIR)/bin" $(GO) install -trimpath -ldflags="-s -w" github.com/shreeve/ripsaw/cmd/ripsaw@$(RIPSAW_VERSION)

pool:
	mkdir -p bin
	GO="$(GO)" $(PYTHON) pool/build.py --out "$(CURDIR)/bin/ak-pool" --test $(POOL_TEST_FLAGS)

setup: build backend pool
	AK_RIPSAW="$(CURDIR)/bin/ripsaw" ./bin/ak doctor

install:
	CGO_ENABLED=0 $(GO) install -trimpath -buildvcs=false -ldflags "-s -w -X main.version=$(VERSION)" ./cmd/ak

fmt:
	gofmt -w cmd internal integration pool

lint:
	@files="$$(gofmt -l cmd internal integration pool)" && test -z "$$files" || { echo "Run make fmt"; echo "$$files"; exit 1; }
	$(GO) mod tidy -diff
	$(GO) vet -tags=integration ./...
	$(GO) mod verify

test:
	$(GO) test -count=1 -shuffle=on $(GO_TEST_FLAGS) ./...
	$(PYTHON) -m unittest discover -s bench
	$(PYTHON) -m unittest discover -s scripts

race:
	$(GO) test -count=1 -race -shuffle=on ./...

fuzz:
	$(GO) test -run='^$$' -parallel=2 -fuzz='^FuzzPlaywrightArgumentBoundaries$$' -fuzztime=$(FUZZTIME) -timeout=2m ./internal/adapter
	$(GO) test -run='^$$' -parallel=2 -fuzz='^FuzzUnpack$$' -fuzztime=$(FUZZTIME) -timeout=2m ./internal/cli
	$(GO) test -run='^$$' -parallel=2 -fuzz='^FuzzRun$$' -fuzztime=$(FUZZTIME) -timeout=2m ./internal/replay

evidence:
	$(PYTHON) bench/evidence.py

perf:
	PYTHON="$(PYTHON)" GO="$(GO)" sh bench/run.sh "$(BLOCKS)" "$(MEASUREMENTS)"

check: lint test build
	@for trace in examples/replay/*.json; do ./bin/ak replay "$$trace" >/dev/null || exit 1; done

integration:
	PATH="$(CURDIR)/bin:$$PATH" $(GO) test -count=1 -tags=integration -timeout 3m ./integration

verify: check race
	$(MAKE) integration AK_TEST_POOL=
	@if test -x bin/ak-pool; then $(MAKE) integration AK_TEST_POOL="$(CURDIR)/bin/ak-pool"; \
	else echo "Only stock integration ran. Use make pool for the optimized backend."; fi

release:
	$(PYTHON) scripts/package.py "$(VERSION)"

release-check:
	$(PYTHON) scripts/package.py --repeat "$(VERSION)"

smoke:
	$(PYTHON) scripts/smoke.py "$(VERSION)"

bundle:
	$(PYTHON) scripts/smoke.py --bundle "$(VERSION)"
