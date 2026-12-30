package autorun

import (
	"os"
	"path/filepath"
	"testing"
)

func TestAdmitResamplesBeforeStartingAndReleasesRejectedSlot(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"enabled.json", "slot-0", "slot-1", "sessions", "session-gate"} {
		if err := os.WriteFile(filepath.Join(dir, name), nil, 0400); err != nil {
			t.Fatal(err)
		}
	}
	existing, err := Acquire(dir, 2)
	if err != nil {
		t.Fatal(err)
	}
	defer existing.Close()
	calls := 0
	g, err := Admit(dir, 2, "agent", func() Budget {
		calls++
		switch calls {
		case 1:
			return Budget{Limit: 2}
		case 2:
			// The host came under pressure between registration and grant.
			return Budget{Limit: 1, Reason: "memory"}
		default:
			return Budget{Limit: 2, Workers: 1, QuietWorkers: 2, Reason: "recovered"}
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	defer g.Close()
	if calls != 3 || g.Reason != "recovered" || g.Workers != 2 {
		t.Fatalf("admitted without recovery: %d samples, %+v", calls, g.Budget)
	}
	if busy, err := Busy(dir, 2); err != nil || busy != 2 {
		t.Fatalf("lost the original slot: %d busy, %v", busy, err)
	}
}
