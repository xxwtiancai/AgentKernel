GO ?= go
PYTHON ?= python3
RIPSAW_VERSION := v0.5.7
VERSION ?= dev

.PHONY: all build setup backend install fmt lint test race check integration verify release

all: build

build:
	$(GO) build -trimpath -buildvcs=false -ldflags "-X main.version=$(VERSION)" -o bin/ak ./cmd/ak

# Only this target downloads the separate, pinned execution backend.
backend:
	mkdir -p bin
	GOBIN="$(CURDIR)/bin" $(GO) install -trimpath github.com/shreeve/ripsaw/cmd/ripsaw@$(RIPSAW_VERSION)

setup: build backend
	AK_RIPSAW="$(CURDIR)/bin/ripsaw" ./bin/ak doctor

install:
	$(GO) install -trimpath -buildvcs=false -ldflags "-X main.version=$(VERSION)" ./cmd/ak

fmt:
	gofmt -w cmd internal integration

lint:
	@files="$$(gofmt -l cmd internal integration)" && test -z "$$files" || { echo "Run make fmt"; echo "$$files"; exit 1; }
	$(GO) vet -tags=integration ./...
	$(GO) mod verify

test:
	$(GO) test -count=1 -shuffle=on ./...
	$(PYTHON) -m unittest discover -s bench
	$(PYTHON) -m unittest discover -s scripts

race:
	$(GO) test -count=1 -race -shuffle=on ./...

check: lint test build
	@for trace in examples/replay/*.json; do ./bin/ak replay "$$trace" >/dev/null || exit 1; done

integration:
	PATH="$(CURDIR)/bin:$$PATH" $(GO) test -count=1 -tags=integration -timeout 3m ./integration

verify: check race integration

release:
	$(PYTHON) scripts/package.py "$(VERSION)"
