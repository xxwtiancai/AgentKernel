package autorun

import (
	"os"
	"testing"
	"time"
)

func TestDarwinSlotCloseWakesWaiter(t *testing.T) {
	dir := t.TempDir()
	var watching []*os.File
	for i := range 2 {
		path := slotPath(dir, i)
		if err := os.WriteFile(path, nil, 0400); err != nil {
			t.Fatal(err)
		}
		f, err := openRegular(path)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		watching = append(watching, f)
	}
	holder, err := trySlot(dir, 1)
	if err != nil || holder == nil {
		t.Fatalf("acquire: %v", err)
	}
	events := darwinWatch(watching)
	if events == nil {
		holder.Close()
		t.Fatal("could not register local slot notifications")
	}
	defer events.close()
	if err := holder.Close(); err != nil {
		t.Fatal(err)
	}
	if woke, err := events.wait(time.Second); err != nil || !woke {
		t.Fatalf("slot release did not post NOTE_FUNLOCK: %v", err)
	}
}
