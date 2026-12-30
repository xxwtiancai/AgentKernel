// Package cli implements the public ak interface. Only run submits to a pool.
package cli

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"runtime"
	"text/tabwriter"
	"time"

	"agentkernel/packages/cli/internal/autorun"
	"agentkernel/packages/cli/internal/backend"
	"agentkernel/packages/cli/internal/identity"
	"agentkernel/packages/cli/internal/replay"
)

const usage = `AgentKernel • share local capacity across agents and commands

Connect several agents in one step
  ak connect [agent ...]                create launchers for detected or named agent CLIs
  ak disconnect [agent ...]             remove selected launchers or all of them

Local scheduling (no server or pool required)
  ak auto install --no-hooks            prepare a private queue without changing startup files
  ak agent [--session KEY] -- agent-cli route supported tools launched by this agent
  ak exec [--session KEY] -- cmd [args] schedule one command, including custom tools

Automatic mode for Codex and Claude Code
  ak auto install                       update your startup settings once, then restart agents
  ak auto status [--json]               show tools, waiting commands and resource budget
  ak auto uninstall                     remove the integration after work finishes

Optional Ripsaw pool (session scheduling, priority and locks)
  ak doctor [--json]                    inspect the client, endpoint and safety boundary
  ak serve [options]                    start the optimized foreground pool on this endpoint
  ak run [options] -- command [args]    submit once and wait for the original exit code
  ak status [--json]                    list live AgentKernel requests in this pool
  ak why [--json] ID                    explain a live request or look up its receipt
  ak cancel [--json] ID                 cancel one exact live request and verify its end

Other commands
  ak replay FILE|-                      simulate a JSON trace offline, never execute it
  ak version                            print the CLI and required backend versions

Use ak auto --help for local setup. Only pool execution requires Ripsaw v0.5.7
and explicit trust that the service has the same permissions as the caller.`

func Main(args []string, version string) int {
	if os.Geteuid() != os.Getuid() || os.Getegid() != os.Getgid() {
		return fail(1, errors.New("refusing to run with changed user or group privileges"))
	}
	if len(args) == 0 {
		fmt.Println(usage)
		return 0
	}
	switch args[0] {
	case "-h", "--help", "help":
		fmt.Println(usage)
		return 0
	case "version", "--version":
		if len(args) != 1 {
			return fail(2, errors.New("usage: ak version"))
		}
		fmt.Printf("ak %s (%s/%s), Ripsaw %s\n", version, runtime.GOOS, runtime.GOARCH, backend.Release)
		return 0
	case "auto":
		return auto(args[1:])
	case "connect", "disconnect":
		return connect(args[0], args[1:])
	case "_launch":
		return launchConnected(args[1:])
	case "agent", "exec":
		return localCommand(args[0], args[1:])
	case "_auto":
		return dispatch(args[1:])
	case "_exec":
		return stage(args[1:])
	case "serve":
		return serve(args[1:])
	case "run":
		// Explicit runs, including --direct, must not re-enter automatic admission.
		if root, err := autorun.Root(); err == nil {
			if err := stripShims(root); err != nil {
				return fail(1, err)
			}
		}
		return run(args[1:])
	case "replay":
		if len(args) != 2 {
			return fail(2, errors.New("usage: ak replay FILE|-"))
		}
		return play(args[1])
	case "doctor", "status", "why", "cancel":
		return inspect(args[0], args[1:], version)
	default:
		return fail(2, errors.New("unknown command, see ak --help"))
	}
}

func play(path string) int {
	var input io.Reader = os.Stdin
	if path != "-" {
		file, err := os.Open(path)
		if err != nil {
			return fail(1, err)
		}
		defer file.Close()
		input = file
	}
	report, err := replay.Run(input)
	if err != nil {
		return fail(2, err)
	}
	return emit(report)
}

func inspect(op string, args []string, version string) int {
	flags := flag.NewFlagSet("ak "+op, flag.ContinueOnError)
	asJSON := flags.Bool("json", false, "emit machine-readable JSON")
	withID := op == "why" || op == "cancel"
	if withID && len(args) == 2 && args[1] == "--json" {
		args = []string{"--json", args[0]}
	}
	if err := flags.Parse(args); err != nil {
		return flagExit(err)
	}
	if withID {
		if flags.NArg() != 1 || !identity.ValidID(flags.Arg(0)) {
			return fail(2, errors.New("expected one ak_… request ID from ak status"))
		}
	} else if flags.NArg() != 0 {
		return fail(2, errors.New("unexpected arguments"))
	}
	ctx := context.Background()
	client, err := backend.Find()
	var status backend.Status
	if err == nil && op != "cancel" {
		status, err = client.Status(ctx)
	}
	if op == "doctor" {
		return doctor(status, err, version, *asJSON)
	}
	if err != nil {
		return inspectionError(err, flags.Arg(0), *asJSON)
	}
	if op == "status" {
		if *asJSON {
			return emit(status)
		}
		printStatus(status)
		return 0
	}
	id := flags.Arg(0)
	var r backend.Run
	if op == "why" {
		r, err = status.Lookup(id)
		if errors.Is(err, backend.ErrNotFound) {
			r, err = client.History(ctx, id)
		}
	} else {
		r, err = client.Cancel(ctx, id)
	}
	if err != nil {
		return inspectionError(err, id, *asJSON)
	}
	if *asJSON {
		return emit(r)
	}
	printRun(r)
	return 0
}

func inspectionError(err error, id string, asJSON bool) int {
	if asJSON {
		reason := "backend_unavailable"
		switch {
		case errors.Is(err, backend.ErrNotFound):
			reason = "no_receipt"
		case errors.Is(err, backend.ErrAmbiguous):
			reason = "ambiguous"
		}
		emit(struct {
			ID     string `json:"id,omitempty"`
			State  string `json:"state"`
			Reason string `json:"reason"`
		}{id, "unknown", reason})
	}
	return fail(1, err)
}

func doctor(s backend.Status, err error, version string, asJSON bool) int {
	if err == nil {
		err = s.Compatible()
	}
	if err == nil {
		err = boundary()
	}
	_, poolErr := poolExecutable()
	report := struct {
		OptimizedInstalled bool           `json:"optimized_server_installed"`
		Version            string         `json:"version"`
		Platform           string         `json:"platform"`
		Host               string         `json:"host_id"`
		CPUs               int            `json:"logical_cpus"`
		RAM                uint64         `json:"physical_memory_bytes,omitempty"`
		Backend            string         `json:"required_backend"`
		Ready              bool           `json:"ready"`
		Trusted            bool           `json:"trust_env"`
		Problem            string         `json:"problem,omitempty"`
		MemoryPolicy       string         `json:"memory_policy"`
		History            string         `json:"history"`
		Pool               backend.Status `json:"pool"`
	}{
		Version: version, Platform: runtime.GOOS + "/" + runtime.GOARCH, Host: "local",
		OptimizedInstalled: poolErr == nil,
		CPUs:               runtime.NumCPU(), RAM: physicalMemory(), Backend: backend.Release,
		Ready: err == nil, Trusted: os.Getenv("AK_TRUST_POOL") == "1",
		MemoryPolicy: "admission estimate only, no ak hard limit",
		History:      "Ripsaw retains helper path, working directory and group fingerprints, learning is backend-managed",
		Pool:         s,
	}
	if runtime.GOOS == "darwin" {
		report.MemoryPolicy += ", Ripsaw's macOS watchdog can kill a task above physical RAM"
	}
	code := 0
	if err != nil {
		report.Problem = err.Error()
		code = 1
	}
	if asJSON {
		if out := emit(report); out != 0 {
			return out
		}
		return code
	}
	fmt.Printf("ak %s   %s   %d logical CPUs   Ripsaw %s\n", version, report.Platform, report.CPUs, report.Backend)
	if err != nil {
		fmt.Printf("Unavailable   %s\n", err)
	} else {
		fmt.Printf("Client   %s\n", s.ClientVersion)
		printStatus(s)
		if !s.Running && report.OptimizedInstalled {
			fmt.Println("Optional start   ak serve   (optimized foreground server)")
		}
	}
	fmt.Printf("Memory   %s\nHistory  %s\n", report.MemoryPolicy, report.History)
	if report.Trusted {
		fmt.Println("Trust    AK_TRUST_POOL=1 (operator assertion)")
	} else {
		fmt.Println("Trust    use --trust-pool only within the same permission boundary")
	}
	return code
}

func printStatus(s backend.Status) {
	if !s.Running {
		fmt.Printf("Pool %s   idle   ordinary managed runs auto-start stock Ripsaw\n", s.ID)
		return
	}
	fmt.Printf("Pool %s   pid %d   CPU %.2f/%d available   memory %s   disk %s   %d other runs\n", s.ID, s.PID, s.Available, s.Budget, s.MemoryState, s.DiskMode, s.Other)
	if s.Profile != "" {
		fmt.Printf("Policy %s   overlaps %d   guarded %t   attached starts %d   interactive %t\n", s.Profile, s.Overlaps, s.Protecting, s.InlineStarts, s.AllowInteractive)
	}
	if len(s.Runs) == 0 {
		fmt.Println("No live AgentKernel requests.")
		return
	}
	w := tabwriter.NewWriter(os.Stdout, 0, 0, 2, ' ', 0)
	fmt.Fprintln(w, "REQUEST\tSTATE\tTOOL\tROOT\tQUEUED\tHELD")
	for _, r := range s.Runs {
		fmt.Fprintf(w, "%s\t%s\t%s\t%s\t%dms\t%s\n", r.ID, r.State, r.Tool, r.Session, r.QueueMS, r.BlockedBy)
	}
	w.Flush()
}

func printRun(r backend.Run) {
	fmt.Printf("%s   %s   %s   %s", r.ID, r.State, r.Tool, r.Mode)
	if r.Limit > 0 {
		fmt.Printf(" %d", r.Limit)
	}
	if r.Interactive {
		fmt.Print("   interactive")
	}
	fmt.Printf("   queued %s\n", time.Duration(r.QueueMS)*time.Millisecond)
	if r.BlockedBy != "" {
		fmt.Printf("Waiting for %s\n", r.BlockedBy)
	}
	if r.Need > 0 {
		fmt.Printf("Memory need %d bytes (%s)\n", r.Need, r.Source)
	}
	if r.Disk > 0 {
		fmt.Printf("Disk need %d bytes\n", r.Disk)
	}
	if r.ExitCode != nil {
		fmt.Printf("Exit %d   peak memory %d bytes\n", *r.ExitCode, r.MemoryPeak)
	}
	if len(r.WaitsMS) > 0 {
		fmt.Printf("Sampled waits (ms) %v\n", r.WaitsMS)
	}
}

func emit(v any) int {
	if err := json.NewEncoder(os.Stdout).Encode(v); err != nil {
		return fail(1, err)
	}
	return 0
}

func fail(code int, err error) int {
	fmt.Fprintln(os.Stderr, "ak:", err)
	return code
}

func flagExit(err error) int {
	if errors.Is(err, flag.ErrHelp) {
		return 0
	}
	return 2
}
