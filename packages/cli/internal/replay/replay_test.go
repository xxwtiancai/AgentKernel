package replay

import (
	"bytes"
	"encoding/json"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
)

func replayTrace(t *testing.T, trace string) Report {
	t.Helper()
	r, err := Run(strings.NewReader(trace))
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func example(t *testing.T, name string) string {
	t.Helper()
	v, err := os.ReadFile("../../../../examples/replay/" + name + ".json")
	if err != nil {
		t.Fatal(err)
	}
	return string(v)
}

func assertOrder(t *testing.T, r Report, want ...string) {
	t.Helper()
	var got []string
	for _, start := range r.Starts {
		got = append(got, start.ID)
	}
	if !slices.Equal(got, want) {
		t.Fatalf("starts %v, want %v", got, want)
	}
}

func TestMixed(t *testing.T) {
	input := example(t, "mixed")
	r := replayTrace(t, input)
	assertOrder(t, r, "a", "b", "d", "c")
	if r.Mode != "offline" || r.Starts[1].Option.Workers != 3 || r.Starts[1].Option.MemGiB != 12 {
		t.Fatalf("unexpected result %+v", r)
	}
	want := []Capacity{{4, 16}, {1, 4}, {1, 4}, {0, 3}, {1, 4}, {3, 2}}
	for i, s := range r.Steps {
		if s.Remaining != want[i] {
			t.Fatalf("step %d remaining %+v, want %+v", i+1, s.Remaining, want[i])
		}
	}
	if r.Remaining != want[5] || !slices.Equal(r.Running, []string{"b", "c"}) || len(r.Waiting) != 0 {
		t.Fatalf("unexpected final state %+v", r)
	}
	if h := r.Steps[2].Waiting; len(h) != 1 || !slices.Equal(h[0].BlockedBy, []string{"cpu", "memory"}) || h[0].Bypasses != 0 {
		t.Fatalf("invalid observation %+v", h)
	}
	if h := r.Steps[4].Waiting; len(h) != 1 || h[0].Bypasses != 1 {
		t.Fatalf("invalid bypass count %+v", h)
	}

	t.Run("fixed option", func(t *testing.T) {
		onlySix := strings.Replace(input, `,{"cpu":3,"mem_gib":12,"workers":3}`, "", 1)
		onlySix = strings.Split(onlySix, `{"event":"submit","id":"c"`)[0] + `{"event":"finish","id":"a"}]}`
		fixed := replayTrace(t, onlySix)
		assertOrder(t, fixed, "a", "b")
		if len(fixed.Steps[1].Started) != 0 || fixed.Steps[1].Waiting[0].ID != "b" {
			t.Fatal("fixed worker count must wait")
		}
		for _, s := range fixed.Starts {
			if s.ID == "b" && s.Option.Workers != 6 {
				t.Fatalf("changed user constraint %+v", s)
			}
		}
	})

	t.Run("duplicate terminal", func(t *testing.T) {
		duplicate := strings.Replace(input, `{"event":"finish","id":"d"},`, `{"event":"finish","id":"d"},{"event":"finish","id":"d"},`, 1)
		d := replayTrace(t, duplicate)
		assertOrder(t, d, "a", "b", "d", "c")
		if !reflect.DeepEqual(d.Steps[4], d.Steps[5]) || d.Remaining != r.Remaining {
			t.Fatal("repeated finish changed the state")
		}
	})

	t.Run("waiting cancellation", func(t *testing.T) {
		cancel := strings.Replace(input, `{"event":"finish","id":"a"}`, `{"event":"cancel","id":"c"},{"event":"finish","id":"a"}`, 1)
		d := replayTrace(t, cancel)
		assertOrder(t, d, "a", "b", "d")
		if len(d.Waiting) != 0 {
			t.Fatalf("unexpected queue %+v", d.Waiting)
		}
	})
}

func TestExamples(t *testing.T) {
	fanout := example(t, "fanout")
	assertOrder(t, replayTrace(t, fanout), "build-01", "build-02", "check", "build-03")
	projectOnly := strings.Replace(fanout, `"capacity"`, `"policy":{"root_fairness":false},"capacity"`, 1)
	assertOrder(t, replayTrace(t, projectOnly), "build-01", "build-02", "build-03", "build-04")

	low := replayTrace(t, example(t, "low-pressure"))
	assertOrder(t, low, "wait", "compile")
	if low.Starts[1].Step != 4 || low.Steps[3].Remaining != (Capacity{0.9, 2}) {
		t.Fatalf("unexpected low-pressure admissions %+v", low)
	}

	ready := example(t, "lookahead")
	both := replayTrace(t, ready)
	assertOrder(t, both, "a", "b")
	if both.Starts[0].Option.Jobs != 4 || both.Starts[1].Option.Workers != 4 {
		t.Fatalf("did not choose 4+4 %+v", both)
	}
	without := strings.Replace(ready, `"capacity"`, `"policy":{"lookahead":false},"capacity"`, 1)
	alone := replayTrace(t, without)
	assertOrder(t, alone, "a")
	if alone.Starts[0].Option.Jobs != 8 {
		t.Fatalf("unexpected single start %+v", alone)
	}
}

func TestObservationsAreSnapshots(t *testing.T) {
	src := example(t, "mixed")
	queried := strings.Replace(src, `{"event":"submit","id":"d"`, strings.Repeat(`{"event":"observe"},`, 10)+`{"event":"submit","id":"d"`, 1)
	r := replayTrace(t, queried)
	assertOrder(t, r, "a", "b", "d", "c")
	for _, s := range r.Steps[3:13] {
		if len(s.Started) != 0 || !reflect.DeepEqual(s.Waiting, r.Steps[2].Waiting) || s.Remaining != r.Steps[2].Remaining {
			t.Fatalf("observe changed state %+v", s)
		}
	}
	r.Steps[2].Waiting[0].BlockedBy[0] = "edited"
	if r.Steps[3].Waiting[0].BlockedBy[0] != "cpu" {
		t.Fatal("snapshots share mutable state")
	}
}

func FuzzRun(f *testing.F) {
	f.Add([]byte(`{"capacity":{"cpu":1,"mem_gib":4},"events":[{"event":"submit","id":"x","options":[{"cpu":1,"mem_gib":0}]}]}`))
	f.Add([]byte(`{"events":[]}`))
	f.Fuzz(func(t *testing.T, data []byte) {
		r, err := Run(bytes.NewReader(data))
		if err != nil {
			return
		}
		b, err := json.Marshal(r)
		if err != nil {
			t.Fatal(err)
		}
		again, err := Run(bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		b2, err := json.Marshal(again)
		if err != nil || !bytes.Equal(b, b2) {
			t.Fatal("nondeterministic replay")
		}
		seen := map[string]bool{}
		for _, s := range r.Starts {
			if seen[s.ID] {
				t.Fatalf("repeated start of %q", s.ID)
			}
			seen[s.ID] = true
		}
		for _, s := range r.Steps {
			if s.Remaining.CPU < 0 || s.Remaining.MemGiB < 0 {
				t.Fatalf("negative budget %+v", s)
			}
		}
	})
}
