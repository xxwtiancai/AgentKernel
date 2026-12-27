package pool

import (
	"testing"
	"time"

	"github.com/shreeve/ripsaw/internal/pressure"
)

func akSpec(project, session string) Spec {
	return Spec{Project: project, Label: project + ":work", Count: 1, Weight: 1, AKManaged: true, AKRoot: session}
}

func TestAKPairOnlyRelaxesHostIdle(t *testing.T) {
	at := time.Unix(500, 0)
	for _, tc := range []struct {
		name   string
		change func(*Pool, *Job, *Task)
	}{
		{"disabled", func(p *Pool, _ *Job, _ *Task) { p.AKBurst = false }},
		{"unmanaged owner", func(_ *Pool, _ *Job, x *Task) { x.Job.AKManaged = false }},
		{"unmanaged candidate", func(_ *Pool, j *Job, _ *Task) { j.AKManaged = false }},
		{"CPU ceiling", func(p *Pool, _ *Job, _ *Task) { p.Configure(1, 2, p.Period) }},
		{"live ceiling", func(p *Pool, _ *Job, _ *Task) { p.Configure(2, 1, p.Period) }},
		{"critical", func(p *Pool, _ *Job, _ *Task) { p.SetPressure(pressure.Critical) }},
		{"unknown pressure", func(p *Pool, _ *Job, _ *Task) { p.SetPressure(pressure.Unknown) }},
		{"lost read", func(_ *Pool, _ *Job, x *Task) { x.Misses = 1 }},
		{"memory turn", func(p *Pool, j *Job, _ *Task) { p.SetMemoryNeed(j, 2<<30, true); p.SetMemory(1<<30, true, nil) }},
		{"same lock", func(p *Pool, j *Job, _ *Task) { p.SetLabelLimit(j.Label, 1) }},
		{"lag", func(p *Pool, _ *Job, _ *Task) {
			p.RecordLatency(60 * time.Millisecond)
			p.RecordLatency(60 * time.Millisecond)
		}},
		{"stale", func(p *Pool, _ *Job, _ *Task) { p.HostSample = at.Add(-time.Second) }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := New(2, 2, 50*time.Millisecond)
			p.SetHostIdle(0, true)
			p.SetPressure(pressure.Normal)
			p.AKBurst = true
			p.HostSample = at
			p.Add(akSpec("app", "a"))
			x := nextAK(p, at)
			if x == nil {
				t.Fatal("initial grant denied")
			}
			j := p.Add(akSpec("app", "b"))
			tc.change(p, j, x)
			if nextAK(p, at) != nil || p.AKOverlaps != 0 {
				t.Fatal("safety constraint overridden")
			}
		})
	}
}

func TestAKBoundedOverlapAndRecovery(t *testing.T) {
	p := New(4, 4, 50*time.Millisecond)
	at := time.Unix(500, 0)
	p.SetHostIdle(0, true)
	p.SetPressure(pressure.Normal)
	p.AKBurst = true
	p.HostSample = at
	for _, s := range []string{"a", "b", "c"} {
		p.Add(akSpec("app", s))
	}
	a := nextAK(p, at)
	p.RecordLatency(60 * time.Millisecond)
	p.RecordLatency(60 * time.Millisecond)
	if nextAK(p, at) != nil {
		t.Fatal("stalled loop should suppress extra grants")
	}
	for i := 0; i < 3; i++ {
		p.RecordLatency(time.Millisecond)
	}
	if nextAK(p, at) != nil {
		t.Fatal("restored on a short recovery")
	}
	p.RecordLatency(time.Millisecond)
	for range 10 {
		_ = p.NextUp()
	}
	if p.AKOverlaps != 0 {
		t.Fatal("observer charged a start")
	}
	b := nextAK(p, at)
	if a == nil || b == nil || p.AKOverlaps != 1 || nextAK(p, at) != nil || p.Free() != 2 {
		t.Fatal("overlap was not bounded by two live grants")
	}
	p.Finish(a, 0, time.Millisecond)
	if nextAK(p, at) == nil || p.AKOverlaps != 2 {
		t.Fatal("no progress after release")
	}
}

func TestAKFairnessGroupsSiblingsWithinEachProject(t *testing.T) {
	p := New(2, 2, 50*time.Millisecond)
	at := time.Unix(500, 0)
	for range 10 {
		p.Add(akSpec("app", "a"))
	}
	b := p.Add(akSpec("app", "b"))
	other := p.Add(akSpec("other", "a"))
	first := nextAK(p, at)
	if first == nil || p.NextUp() != other {
		t.Fatal("root share escaped project")
	}
	second := nextAK(p, at)
	if second == nil || second.Job != other {
		t.Fatal("wrong second grant")
	}
	p.Finish(first, 0, time.Millisecond)
	p.Finish(first, 0, time.Millisecond)
	if p.NextUp() != b {
		t.Fatal("split jobs erased their root's charge")
	}
	if nextAK(p, at).Job != b {
		t.Fatal("preview differs from launch")
	}
}

func TestAKBackloggedRootsShareMeasuredServiceAcrossManyTurns(t *testing.T) {
	// All three roots remain runnable for the full experiment. Keep ten
	// submissions queued for one of them and only one for each competitor.
	const interval = 50 * time.Millisecond
	p := New(1, 1, interval)
	for range 10 {
		p.Add(akSpec("app", "flood"))
	}
	p.Add(akSpec("app", "peer"))
	p.Add(akSpec("other", "solo-root"))

	counts := make(map[string]int)
	now := time.Unix(1000, 0)
	for i := range 200 {
		preview := p.NextUp()
		x := nextAK(p, now)
		if x == nil || x.Job != preview {
			t.Fatalf("preview and actual start differ on turn %d", i)
		}
		counts[x.Job.AKRoot]++
		// Resubmitting a fresh job must keep both service histories.
		p.Add(akSpec(x.Job.Project, x.Job.AKRoot))
		now = now.Add(interval)
		p.Sample(now, map[*Task]time.Duration{x: interval})
		p.Finish(x, 0, interval)
	}
	// Equal project weights give each project 100 turns. The ten-way
	// fanout cannot manufacture more than half of its own project's share.
	if counts["solo-root"] != 100 || counts["flood"] != 50 || counts["peer"] != 50 {
		t.Fatalf("unequal CPU service over 200 turns: %v", counts)
	}
}

func TestAKInteractiveQueueCannotStarveBackgroundWork(t *testing.T) {
	p := New(1, 1, tick)
	for _, urgent := range []bool{false, true} {
		spec := akSpec("app", "background")
		if urgent {
			spec.AKRoot = "foreground"
			spec.AKInteractive = true
		}
		p.Add(spec)
	}
	for i := range 100 {
		x := nextAK(p, start.Add(time.Duration(i)*tick))
		if x == nil || x.Job.AKInteractive != (i%2 == 0) {
			t.Fatalf("interactive and background grants stopped alternating at %d", i)
		}
		spec := akSpec("app", x.Job.AKRoot)
		spec.AKInteractive = x.Job.AKInteractive
		p.Add(spec)
		p.Finish(x, 0, tick)
	}
}

func TestAKInteractivePreferenceIsBounded(t *testing.T) {
	at := time.Unix(500, 0)
	p := New(2, 2, 50*time.Millisecond)
	plain := p.Add(akSpec("app", "a"))
	s := akSpec("app", "b")
	s.AKInteractive = true
	fg := p.Add(s)
	p.Add(s)
	for range 10 {
		if p.NextUp() != fg {
			t.Fatal("no foreground preference")
		}
	}
	if nextAK(p, at).Job != fg || p.NextUp() != plain || nextAK(p, at).Job != plain {
		t.Fatal("foreground preference starved ordinary work")
	}
}

func TestAKHostOverlapNeverPassesDiskPacing(t *testing.T) {
	p := New(2, 2, 100*time.Millisecond)
	p.SetHostIdle(0, true)
	p.SetPressure(pressure.Normal)
	p.AKBurst = true
	at := time.Unix(200, 0)
	p.HostSample = at
	p.Add(akSpec("app", "a"))
	owner := nextAK(p, at)
	next := p.Add(akSpec("app", "b"))
	writing := map[*Task]string{owner: "write"}
	p.ObserveIO(at, writing)
	p.ObserveIO(at.Add(time.Millisecond), writing)
	if nextAK(p, at.Add(time.Millisecond)) != nil {
		t.Fatal("host idle override skipped disk I/O gate")
	}
	p.HostSample = at.Add(DiskTrial + time.Millisecond)
	if x := nextAK(p, p.HostSample); x == nil || x.Job != next {
		t.Fatal("job did not recover at disk trial time")
	}
}

func TestAKLearnedChargeFitsBeforeOverlap(t *testing.T) {
	p := New(2, 2, tick)
	teach := p.Add(Spec{Project: "app", Label: "app:work", Count: 5})
	teachCPU(t, p, teach, 5, 2)
	p.SetPressure(pressure.Normal)
	p.SetHostIdle(0, true)
	p.AKBurst = true
	p.HostSample = start
	p.Add(akSpec("other", "one"))
	owner := nextAK(p, start)
	j := p.Add(akSpec("app", "two"))
	if j.StartCharge(2) != 2 || nextAK(p, start) != nil || p.Free() != 1 {
		t.Fatal("overdraft during overlap")
	}
	p.Finish(owner, 0, time.Millisecond)
	if x := nextAK(p, start); x == nil || x.Job != j || p.Free() != 0 {
		t.Fatal("learned request did not recover")
	}
}

func TestAKAnonymousCommandsShareOneRoot(t *testing.T) {
	p := New(1, 1, tick)
	p.Add(akSpec("app", ""))
	x := nextAK(p, start)
	authenticated := p.Add(akSpec("app", "b"))
	anonymous := p.Add(akSpec("app", ""))
	p.Finish(x, 0, time.Second)
	y := nextAK(p, start)
	if y.Job != authenticated {
		t.Fatal("new anonymous request reset its own share")
	}
	p.Add(akSpec("app", ""))
	b := p.Add(akSpec("app", "b"))
	p.Finish(y, 0, time.Millisecond)
	if p.NextUp() != b || p.NextUp() == anonymous {
		t.Fatal("split ungrouped jobs bypassed the charged root")
	}
}

func TestAKReserveOneSampleForAnotherSession(t *testing.T) {
	p := New(2, 2, 100*time.Millisecond)
	p.SetPressure(pressure.Normal)
	p.SetHostIdle(0, true)
	p.AKBurst = true
	p.AKReserve = true
	p.HostSample = start
	p.Add(akSpec("app", "a"))
	x := nextAK(p, start)
	sibling := p.Add(akSpec("app", "a"))
	if nextAK(p, start.Add(time.Millisecond)) != nil {
		t.Fatal("spent the second slot before a different root could arrive")
	}
	peer := p.Add(akSpec("app", "b"))
	if y := nextAK(p, start.Add(2*time.Millisecond)); y == nil || y.Job != peer {
		t.Fatal("peer not scheduled during grace")
	}
	p.Finish(x, 0, time.Millisecond)
	if next := nextAK(p, start.Add(3*time.Millisecond)); next == nil || next.Job != sibling {
		t.Fatal("grace interfered after second launch")
	}
}

func TestAKGraceDoesNotRepeatForABusyRoot(t *testing.T) {
	p := New(2, 2, 100*time.Millisecond)
	p.SetPressure(pressure.Normal)
	p.SetHostIdle(0, true)
	p.AKBurst = true
	p.AKReserve = true
	p.HostSample = start
	for range 4 {
		p.Add(akSpec("app", "a"))
	}
	x := nextAK(p, start)
	if nextAK(p, start) != nil {
		t.Fatal("no initial grace")
	}
	// A ticker already in flight can arrive immediately after launch.
	// Upstream won't take a CPU reading across such a short interval.
	p.HostSample = start.Add(2 * time.Millisecond)
	p.Sample(p.HostSample, map[*Task]time.Duration{x: time.Millisecond})
	if !x.Pending || nextAK(p, p.HostSample) != nil {
		t.Fatal("an early timer event spent the unmeasured root's grace")
	}
	p.HostSample = start.Add(p.Period)
	p.Sample(p.HostSample, map[*Task]time.Duration{x: 25 * time.Millisecond})
	if nextAK(p, p.HostSample) == nil {
		t.Fatal("waiting for a nonexistent peer")
	}
	p.Finish(x, 0, time.Millisecond)
	if nextAK(p, p.HostSample) == nil {
		t.Fatal("repeated grace on an active queue")
	}
}

func TestAKReservationNeverTakesNativeCapacity(t *testing.T) {
	for _, tc := range []struct {
		idle    float64
		reserve bool
		root    string
	}{
		{4, true, "a"},
		{0, false, "a"},
		{0, true, ""},
	} {
		p := New(2, 2, 100*time.Millisecond)
		p.SetPressure(pressure.Normal)
		p.SetHostIdle(tc.idle, true)
		p.AKBurst, p.AKReserve, p.HostSample = true, tc.reserve, start
		for range 2 {
			p.Add(akSpec("app", tc.root))
			if nextAK(p, start) == nil {
				t.Fatalf("unexpected hold for %+v", tc)
			}
		}
	}
}

func nextAK(p *Pool, at time.Time) *Task {
	x := p.Next(at)
	if x != nil {
		p.ConfirmStart(x)
	}
	return x
}

func TestAKFailedAttemptCannotConsumePreferenceOrGrace(t *testing.T) {
	p := New(2, 2, tick)
	p.SetPressure(pressure.Normal)
	p.SetHostIdle(0, true)
	p.AKBurst, p.AKReserve = true, true
	p.HostSample = start
	p.Add(akSpec("app", "a"))
	nextAK(p, start)
	p.Add(akSpec("app", "a"))
	b := akSpec("app", "b")
	b.AKInteractive = true
	failed := p.Add(b)
	x := p.Next(start)
	if x == nil || x.Job != failed {
		t.Fatal("expected to try the interactive launch")
	}
	// No ConfirmStart. The server's launch path failed before a child ran.
	p.Cancel(failed)
	p.Finish(x, 126, 0)
	if p.AKOverlaps != 0 || p.lastInteractive || p.Next(start) != nil {
		t.Fatal("failed launch altered the successful-start policy")
	}
	p.Add(b)
	if nextAK(p, start) == nil || p.AKOverlaps != 1 || !p.lastInteractive {
		t.Fatal("successful second start was not counted")
	}
}
