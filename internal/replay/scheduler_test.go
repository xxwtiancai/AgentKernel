package replay

import (
	"fmt"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
)

// All options fit an empty pool, every launch eventually terminates, and
// no host pressure is injected. Under these conditions a finite queue must
// drain without violating the budget or double-assigning an exclusive.
func TestFiniteQueuesDrain(t *testing.T) {
	for seed := range 64 {
		rng := rand.New(rand.NewPCG(uint64(seed), 21))
		p := newPool(Capacity{4, 8}, Policy{
			FirstWave: true, RootFairness: true, Lookahead: seed%2 == 0,
			Interactive: seed%3 == 0, Bypass: seed % 5,
		})
		var requests []request
		for i := range 32 {
			minimum := Capacity{float64(1 + rng.IntN(4)), float64(rng.IntN(9))}
			r := request{
				ID: fmt.Sprint(i), Project: fmt.Sprint(rng.IntN(3)),
				Root: fmt.Sprint(rng.IntN(5)), Interactive: rng.IntN(3) == 0,
				Options: []Option{{Capacity: minimum}},
			}
			if rng.IntN(2) == 0 {
				r.Options = append([]Option{{Capacity: Capacity{4, minimum.MemGiB}}}, r.Options...)
			}
			if rng.IntN(2) == 0 {
				r.Exclusive = []string{fmt.Sprint(rng.IntN(4))}
			}
			requests = append(requests, r)
		}
		if err := p.submit(requests); err != nil {
			t.Fatal(err)
		}
		started := make(map[string]bool)
		for len(p.live)+len(p.queue) > 0 {
			for j := p.next(); j != nil; j = p.next() {
				if started[j.ID] {
					t.Fatalf("seed %d launched %s twice", seed, j.ID)
				}
				started[j.ID] = true
				used := Capacity{}
				held := map[string]bool{}
				for _, live := range p.live {
					used.CPU += live.choice.CPU
					used.MemGiB += live.choice.MemGiB
					for _, name := range live.Exclusive {
						if held[name] {
							t.Fatalf("seed %d double-assigned %q", seed, name)
						}
						held[name] = true
					}
				}
				if !used.fits(p.capacity) || p.room() != p.capacity.minus(used) {
					t.Fatalf("seed %d admitted %+v on %+v", seed, used, p.capacity)
				}
			}
			if len(p.live) == 0 {
				t.Fatalf("seed %d made no progress", seed)
			}
			if err := p.end(p.live[rng.IntN(len(p.live))].ID, false); err != nil {
				t.Fatal(err)
			}
		}
		if len(started) != len(requests) || len(p.locks) != 0 || p.room() != p.capacity {
			t.Fatalf("seed %d did not drain cleanly", seed)
		}
		for _, a := range p.accounts {
			if a.pending != 0 {
				t.Fatalf("seed %d leaked %d charges", seed, a.pending)
			}
		}
	}
}

func TestWindowAccounting(t *testing.T) {
	r := replayTrace(t, `{
		"capacity":{"cpu":8,"mem_gib":12},
		"events":[
			{"event":"submit","id":"a","options":[{"cpu":6,"mem_gib":8}]},
			{"event":"submit","id":"b","options":[{"cpu":6,"mem_gib":4}]},
			{"event":"sample","seconds":0.25,"usage":{"a":{"cpu":1,"mem_gib":3}},"headroom":{"cpu":6,"mem_gib":9}},
			{"event":"sample","seconds":0.25,"usage":{}},
			{"event":"sample","seconds":0.25,"usage":{"a":{"cpu":1,"mem_gib":3}}},
			{"event":"sample","seconds":0.25,"usage":{"a":{"cpu":1,"mem_gib":3}}},
			{"event":"sample","seconds":0.25,"usage":{"a":{"cpu":4,"mem_gib":10},"b":{"cpu":5,"mem_gib":4}}}
		]}`)
	assertOrder(t, r, "a", "b")
	if r.Starts[1].Step != 6 {
		t.Fatalf("missing sample must interrupt the ramp guard, got %+v", r.Starts[1])
	}
	for _, s := range r.Steps[2:5] {
		// Host room 6 CPU and 9 GiB already reflects measured use.
		// Only the unseen portion (5 CPU and 5 GiB) remains to deduct.
		if s.Remaining != (Capacity{1, 4}) {
			t.Fatalf("wrong outstanding claims %+v", s)
		}
	}
	if got := r.Steps[3].Waiting[0].BlockedBy; !slices.Equal(got, []string{"sample_missing"}) {
		t.Fatalf("missing sample reported as %v", got)
	}
	if r.Remaining != (Capacity{}) {
		t.Fatalf("over-budget measurements created spare room %+v", r.Remaining)
	}
}

func TestFirstWaveControl(t *testing.T) {
	const src = `{
		"capacity":{"cpu":8,"mem_gib":12},
		"events":[
			{"event":"submit","id":"a","options":[{"cpu":6,"mem_gib":2}]},
			{"event":"submit","id":"b","options":[{"cpu":6,"mem_gib":2}]}
		]}`
	assertOrder(t, replayTrace(t, src), "a")
	control := strings.Replace(src, `"capacity"`, `"policy":{"first_wave":false},"capacity"`, 1)
	assertOrder(t, replayTrace(t, control), "a", "b")
}

func TestCriticalPressureAndExternalHeadroom(t *testing.T) {
	r := replayTrace(t, `{
		"capacity":{"cpu":8,"mem_gib":12},
		"policy":{"bypass":0},
		"events":[
			{"event":"sample","seconds":1,"critical":true},
			{"event":"submit","id":"large","options":[{"cpu":6,"mem_gib":8}]},
			{"event":"sample","seconds":1,"headroom":{"cpu":3,"mem_gib":6}},
			{"event":"sample","seconds":1,"critical":false},
			{"event":"submit","id":"small","options":[{"cpu":1,"mem_gib":1}]},
			{"event":"sample","seconds":1,"usage":{"small":{"cpu":1,"mem_gib":1}},"headroom":{"cpu":7,"mem_gib":11}}
		]}`)
	assertOrder(t, r, "small", "large")
	if r.Steps[2].Waiting[0].BlockedBy[0] != "critical" || r.Steps[4].Waiting[0].BlockedBy[0] != "host_headroom" || r.Steps[4].Waiting[0].Bypasses != 0 {
		t.Fatalf("wrong pressure gates %+v", r.Steps)
	}
}

func TestLocksAndConfirmedRelease(t *testing.T) {
	r := replayTrace(t, `{
		"capacity":{"cpu":4,"mem_gib":8},
		"events":[
			{"event":"submit","id":"a","exclusive":["x"],"options":[{"cpu":1,"mem_gib":1}]},
			{"event":"submit","id":"b","exclusive":["x","y"],"options":[{"cpu":1,"mem_gib":1}]},
			{"event":"submit","id":"c","exclusive":["y"],"options":[{"cpu":1,"mem_gib":1}]},
			{"event":"cancel","id":"a"},
			{"event":"cancel","id":"a"},
			{"event":"submit","id":"d","exclusive":["x"],"options":[{"cpu":1,"mem_gib":1}]},
			{"event":"finish","id":"a"},
			{"event":"finish","id":"a"},
			{"event":"cancel","id":"d"}
		]}`)
	assertOrder(t, r, "a", "c", "d")
	if r.Starts[2].Step != 7 || r.Steps[5].Remaining != (Capacity{2, 6}) {
		t.Fatalf("released before confirmation %+v", r)
	}
	if !slices.Equal(r.Cancelling, []string{"d"}) || !slices.Equal(r.Running, []string{"c"}) ||
		len(r.Waiting) != 1 || r.Waiting[0].ID != "b" || r.Waiting[0].BlockedBy[0] != "exclusive" {
		t.Fatalf("wrong final state %+v", r)
	}
}

func TestBoundedOvertaking(t *testing.T) {
	const trace = `{
		"capacity":{"cpu":10,"mem_gib":12},
		"policy":{"bypass":%d,"interactive":true},
		"events":[
			{"event":"submit","id":"host","root":"bulk","options":[{"cpu":1,"mem_gib":8}]},
			{"event":"submit","id":"large","root":"bulk","options":[{"cpu":1,"mem_gib":10}]},
			{"event":"submit","id":"first","root":"other","options":[{"cpu":1,"mem_gib":1}]},
			{"event":"submit","id":"second","root":"other","interactive":true,"options":[{"cpu":1,"mem_gib":1}]},
			{"event":"submit","id":"unrelated","root":"other","options":[{"cpu":1,"mem_gib":0}]},
			{"event":"finish","id":"host"}
		]}`
	for k := 0; k <= 2; k++ {
		t.Run(fmt.Sprint(k), func(t *testing.T) {
			r := replayTrace(t, fmt.Sprintf(trace, k))
			if r.Steps[4].Waiting[0].Bypasses != k || !slices.Equal(r.Steps[4].Started, []string{"unrelated"}) {
				t.Fatalf("memory-free work should not count against bypasses %+v", r.Steps[4])
			}
			if k < 2 && r.Steps[4].Waiting[1].BlockedBy[0] != "reserved" {
				t.Fatalf("reservation did not hold %+v", r.Steps[4])
			}
			if r.Steps[5].Started[0] != "large" {
				t.Fatalf("reservation lost to a newer request %+v", r.Steps[5])
			}
		})
	}
}

func TestTwoLevelFairness(t *testing.T) {
	const ready = `{
		"capacity":{"cpu":4,"mem_gib":10},
		"policy":%s,
		"events":[{"event":"batch","requests":[
			{"id":"a1","project":"p","root":"a","options":[{"cpu":1,"mem_gib":1}]},
			{"id":"a2","project":"p","root":"a","options":[{"cpu":1,"mem_gib":1}]},
			{"id":"b1","project":"p","root":"b","options":[{"cpu":1,"mem_gib":1}]},
			{"id":"c1","project":"q","root":"a","options":[{"cpu":1,"mem_gib":1}]},
			{"id":"c2","project":"q","root":"a","options":[{"cpu":1,"mem_gib":1}]},
			{"id":"c3","project":"q","root":"a","options":[{"cpu":1,"mem_gib":1}]}
		]}]}`
	assertOrder(t, replayTrace(t, fmt.Sprintf(ready, "{}")), "a1", "c1", "b1", "c2")
	assertOrder(t, replayTrace(t, fmt.Sprintf(ready, `{"project_weights":{"q":3}}`)), "a1", "c1", "c2", "c3")
	assertOrder(t, replayTrace(t, fmt.Sprintf(ready, `{"root_fairness":false}`)), "a1", "c1", "a2", "c2")
}

func TestMeasuredServiceAndWeights(t *testing.T) {
	const src = `{
		"capacity":{"cpu":2,"mem_gib":10},
		"policy":%s,
		"events":[
			{"event":"batch","requests":[
				{"id":"a1","root":"a","options":[{"cpu":1,"mem_gib":1}]},
				{"id":"b1","root":"b","options":[{"cpu":1,"mem_gib":1}]},
				{"id":"a2","root":"a","options":[{"cpu":1,"mem_gib":1}]},
				{"id":"b2","root":"b","options":[{"cpu":1,"mem_gib":1}]}
			]},
			{"event":"sample","seconds":1,"usage":{"a1":{"cpu":1,"mem_gib":1},"b1":{"cpu":0.6,"mem_gib":1}}},
			{"event":"finish","id":"b1"}
		]}`
	assertOrder(t, replayTrace(t, fmt.Sprintf(src, "{}")), "a1", "b1", "b2")
	assertOrder(t, replayTrace(t, fmt.Sprintf(src, `{"root_weights":{"a":2}}`)), "a1", "b1", "a2")
}

func TestInteractiveBoost(t *testing.T) {
	const src = `{
		"capacity":{"cpu":4,"mem_gib":10},
		"policy":{"interactive":%t},
		"events":[{"event":"batch","requests":[
			{"id":"a","options":[{"cpu":1,"mem_gib":1}]},
			{"id":"b","options":[{"cpu":1,"mem_gib":1}]},
			{"id":"i","interactive":true,"options":[{"cpu":1,"mem_gib":1}]},
			{"id":"j","interactive":true,"options":[{"cpu":1,"mem_gib":1}]}
		]}]}`
	assertOrder(t, replayTrace(t, fmt.Sprintf(src, false)), "a", "b", "i", "j")
	assertOrder(t, replayTrace(t, fmt.Sprintf(src, true)), "i", "a", "j", "b")
}

func TestLookaheadCannotDeadlockOrReserveForConflictingPeer(t *testing.T) {
	for _, mod := range []struct{ before, after string }{
		{`"mem_gib": 24`, `"mem_gib": 16`},
		{`"tool"`, `"exclusive":["same"],"tool"`},
		{`"dev2"`, `"dev1"`},
	} {
		src := strings.ReplaceAll(example(t, "lookahead"), mod.before, mod.after)
		r := replayTrace(t, src)
		assertOrder(t, r, "a")
		if r.Starts[0].Option.Jobs != 8 {
			t.Fatalf("unexpected downgrade %+v", r.Starts)
		}
	}
}

func TestFractionalClaims(t *testing.T) {
	r := replayTrace(t, `{
		"capacity":{"cpu":0.3,"mem_gib":0.3},
		"events":[
			{"event":"submit","id":"a","options":[{"cpu":0.1,"mem_gib":0.2}]},
			{"event":"submit","id":"b","options":[{"cpu":0.2,"mem_gib":0.1}]}
		]}`)
	assertOrder(t, r, "a", "b")
	if r.Remaining != (Capacity{}) {
		t.Fatalf("fractional claims yielded %+v", r.Remaining)
	}
}

func TestPartialReadCannotCreatePhantomExternalLoad(t *testing.T) {
	r := replayTrace(t, `{"capacity":{"cpu":8,"mem_gib":8},"events":[
        {"event":"submit","id":"a","options":[{"cpu":4,"mem_gib":4}]},
        {"event":"sample","seconds":1,"usage":{"a":{"cpu":4,"mem_gib":4}},"headroom":{"cpu":4,"mem_gib":4}},
        {"event":"sample","seconds":1,"headroom":{"cpu":4,"mem_gib":4}},
        {"event":"sample","seconds":1,"usage":{"a":{"cpu":4,"mem_gib":4}}},
        {"event":"finish","id":"a"},
        {"event":"submit","id":"b","options":[{"cpu":8,"mem_gib":8}]}
    ]}`)
	assertOrder(t, r, "a", "b")
}

func TestSplittingEqualCPUDoesNotBreakArrivalTie(t *testing.T) {
	r := replayTrace(t, `{"capacity":{"cpu":3,"mem_gib":3},"events":[
        {"event":"batch","requests":[
          {"id":"a1","root":"a","options":[{"cpu":1,"mem_gib":1}]},
          {"id":"a2","root":"a","options":[{"cpu":1,"mem_gib":1}]},
          {"id":"b1","root":"b","options":[{"cpu":1,"mem_gib":1}]}]},
        {"event":"sample","seconds":1,"usage":{"a1":{"cpu":0.1,"mem_gib":1},"a2":{"cpu":0.2,"mem_gib":1},"b1":{"cpu":0.3,"mem_gib":1}}},
        {"event":"submit","id":"a3","root":"a","options":[{"cpu":1,"mem_gib":1}]},
        {"event":"submit","id":"b2","root":"b","options":[{"cpu":1,"mem_gib":1}]},
        {"event":"finish","id":"a1"}
    ]}`)
	assertOrder(t, r, "a1", "b1", "a2", "a3")
}
