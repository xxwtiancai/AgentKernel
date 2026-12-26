// AgentKernel extension to github.com/shreeve/ripsaw/internal/pool v0.5.7.
// State belongs to the upstream event loop. No goroutine can issue a grant.
package pool

import (
	"time"

	"github.com/shreeve/ripsaw/internal/pressure"
)

type rootKey struct{ project, root string }
type rootAccount struct {
	refs    int
	service float64
}

type akPolicy struct {
	AKReserve       bool
	busyStarts      uint8 // saturates at two, reset when the queue drains
	AKBurst         bool
	AKOverlaps      uint64
	HostSample      time.Time
	AKProtecting    bool
	slow, healthy   int
	roots           map[rootKey]*rootAccount
	lastInteractive bool
}

func (p *Pool) attachRoot(j *Job) {
	if !j.AKManaged {
		return
	}
	if p.roots == nil {
		p.roots = make(map[rootKey]*rootAccount)
	}
	k := rootKey{j.Project, j.AKRoot}
	if p.roots[k] == nil {
		p.roots[k] = new(rootAccount)
	}
	j.root = p.roots[k]
	j.root.refs++
}

func (p *Pool) decayRoots(factor float64) {
	for k, r := range p.roots {
		r.service *= factor
		if r.refs == 0 && r.service < 1e-6 {
			delete(p.roots, k)
		}
	}
}

func (j *Job) fairService() float64 {
	if j.root != nil {
		return j.root.service
	}
	return j.service
}

// A preference applies only after all regular eligibility filters. Do not
// reorder a solo turn or a reserved capacity grant. Inspection is read-only.
func (p *Pool) preferred(best, interactive, ordinary *Job) *Job {
	if interactive == nil || ordinary == nil || p.solo != nil || len(p.turn) != 0 ||
		p.firstHeld != nil || len(p.spaceFirst) != 0 {
		return best
	}
	if p.lastInteractive {
		return ordinary
	}
	return interactive
}

// RecordLatency observes the event loop's own wake-up delay. This is a
// congestion signal, not an estimate of an editor's response time.
func (p *Pool) RecordLatency(delay time.Duration) {
	if delay >= 20*time.Millisecond {
		p.healthy = 0
		p.slow = min(2, p.slow+1)
		if p.slow == 2 {
			p.AKProtecting = true
		}
	} else {
		p.slow = 0
		p.healthy = min(4, p.healthy+1)
		if p.healthy == 4 {
			p.AKProtecting = false
		}
	}
}

// High host utilization need not mean the managed budget is exhausted.
// At most one additional attached command may overlap an existing one.
// An override never relaxes pool CPU, memory, disk or an exclusive hold.
func (p *Pool) canOverlap(now time.Time) bool {
	if !p.AKBurst || p.AKProtecting || p.solo != nil || len(p.turn) != 0 ||
		p.Budget < 2 || p.MaxLive < 2 || len(p.Live) != 1 ||
		p.guarded || p.memory == pressure.Unknown || p.memory == "" ||
		p.HostSample.IsZero() || now.Sub(p.HostSample) > max(3*p.Period, 250*time.Millisecond) ||
		p.CPULimit() != "host idle" {
		return false
	}
	for t := range p.Live {
		if !t.Job.AKManaged || t.Job.Cancelled || t.Misses > 0 {
			return false
		}
	}
	return true
}

// A long queue from one session must not consume a just-borrowed host
// slot before another root can arrive. Only the first grant of a busy
// interval can trigger grace. Wait for its first usable CPU measurement,
// not a host tick that may arrive a millisecond after the start. A
// different root and ordinary unborrowed capacity are always eligible.
func (p *Pool) managedHold(j *Job) string {
	if !j.AKManaged {
		return ""
	}
	if p.guarded {
		return "memory pressure"
	}
	if !p.AKBurst || len(p.Live) != 1 || p.solo != nil || p.CPULimit() != "host idle" {
		return ""
	}
	if j.StartCharge(p.Budget) > p.Free() {
		return "measuring launch"
	}
	if p.AKReserve && p.busyStarts == 1 && !j.AKInteractive && j.AKRoot != "" {
		for x := range p.Live {
			if x.Pending && x.Job.root == j.root {
				return "session turn"
			}
		}
	}
	return ""
}

// ConfirmStart is called by the owning loop exactly once, immediately after
// a successful process launch. Next already charged the regular reservation.
// A failed exec must not spend grace, an interactive turn or an overlap.
func (p *Pool) ConfirmStart(x *Task) {
	if x.akBorrowed {
		p.AKOverlaps++
	}
	p.busyStarts = min(p.busyStarts+1, 2)
	p.lastInteractive = x.Job.AKInteractive
}
