// Package autorun selects build and test invocations from agent shells.
package autorun

import (
	"strconv"
	"strings"
)

// Tools lists the executable names for which the installer creates shims.
func Tools() []string {
	return []string{
		"bun", "cargo", "cmake", "ctest", "gmake", "go", "make",
		"ninja", "npm", "npx", "playwright", "pnpm", "pytest", "yarn",
	}
}

// Match inspects already separated arguments, excluding argv[0]. A match
// selects scheduling only. Script names and build targets cannot prove what
// a project does and must never be used to grant permissions.
func Match(tool string, args []string) bool {
	for _, arg := range args {
		flag, _, _ := strings.Cut(arg, "=")
		if strings.HasPrefix(flag, "--help-") {
			return false
		}
		switch flag {
		case "-h", "-help", "--help", "--version", "--dry-run", "--collect-only",
			"--fixtures", "--fixtures-per-test", "--markers",
			"-list", "-test.list", "--list", "--list-only", "--listTests", "--show-only",
			"--watch", "--watchAll", "--watch-all", "--interactive", "--pdb",
			"--debug", "--ui", "--ui-host", "--ui-port":
			return false
		case "-V":
			if tool != "ctest" { // ctest -V runs tests with verbose output.
				return false
			}
		case "-n":
			if tool == "go" {
				return false
			}
		case "--trace":
			if tool == "pytest" { // Start the debugger before each test.
				return false
			}
		}
	}

	switch tool {
	case "go":
		if len(args) >= 2 && args[0] == "-C" {
			args = args[2:]
		}
		return len(args) > 0 && (args[0] == "build" || args[0] == "test")
	case "cargo":
		if len(args) > 0 && strings.HasPrefix(args[0], "+") {
			args = args[1:]
		}
		return len(args) > 0 && (args[0] == "build" || args[0] == "check" || args[0] == "test")
	case "make", "gmake", "ninja":
		return buildTargets(args)
	case "cmake":
		if len(args) < 2 || args[0] != "--build" {
			return false
		}
		for _, arg := range args[2:] {
			switch strings.TrimPrefix(arg, "--target=") {
			case "clean", "install", "publish", "deploy", "dev", "serve", "watch", "help":
				return false
			}
		}
		return true
	case "ctest":
		for _, arg := range args {
			switch arg {
			case "-N", "-S", "-SP", "--script", "--script-new-process":
				return false
			}
		}
		return true
	case "pytest":
		return true
	case "npm", "pnpm", "yarn", "bun":
		if len(args) > 0 && (args[0] == "run" || args[0] == "run-script") {
			args = args[1:]
		} else if tool == "npm" {
			return len(args) > 0 && (args[0] == "test" || args[0] == "t")
		}
		if len(args) > 0 {
			switch args[0] {
			case "build", "test", "test:unit", "test:integration", "test:e2e", "test:ci":
				return true
			}
		}
	case "playwright":
		return len(args) > 0 && args[0] == "test"
	case "npx":
		if len(args) > 0 && args[0] == "--no-install" {
			args = args[1:]
		}
		return len(args) >= 2 && args[0] == "playwright" && args[1] == "test"
	}
	return false
}

// Bare make and ninja run the default build. If callers name goals, require
// every goal to match. Unknown options can consume a goal, so leave them alone.
func buildTargets(args []string) bool {
	for i := 0; i < len(args); i++ {
		switch arg := args[i]; arg {
		case "all", "build", "test", "tests", "check", "ci", "verify", "-s", "--silent":
		case "-C", "-f", "--directory", "--file", "--makefile":
			i++
			if i == len(args) {
				return false
			}
		case "-j", "--jobs":
			if i+1 < len(args) {
				if _, err := strconv.ParseUint(args[i+1], 10, 32); err == nil {
					i++
				}
			}
		default:
			if !strings.HasPrefix(arg, "-") && strings.Contains(arg, "=") {
				continue // Make variable assignment.
			}
			count, ok := strings.CutPrefix(arg, "-j")
			if !ok {
				count, ok = strings.CutPrefix(arg, "--jobs=")
			}
			if _, err := strconv.ParseUint(count, 10, 32); !ok || err != nil {
				return false
			}
		}
	}
	return true
}
