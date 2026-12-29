package cli

import (
	"os"
	"path/filepath"
	"testing"
)

func TestNestedQuotaAndHeadroom(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "parent", "child"), 0700); err != nil {
		t.Fatal(err)
	}
	for name, value := range map[string]string{
		"cpu.max":                 "max 100000",
		"parent/cpu.max":          "200000 100000",
		"parent/child/cpu.max":    "400000 100000",
		"parent/memory.max":       "1073741824",
		"parent/memory.current":   "1000000000",
		"parent/child/memory.max": "max",
	} {
		if err := os.WriteFile(filepath.Join(root, name), []byte(value), 0600); err != nil {
			t.Fatal(err)
		}
	}
	c := capacity{cpus: 8}
	c.constrain(root, "0::/parent/child\n")
	if c.cpus != 2 || !c.memoryLow || budget(c, 3).Limit != 1 {
		t.Fatalf("missed an ancestor constraint: %+v", c)
	}
}
