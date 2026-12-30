package replay

import "slices"

type group struct {
	project, root string
	session       bool
}

type account struct {
	seconds float64
	pending int
	weight  int
}

func (a *account) score() float64 {
	return (a.seconds + float64(a.pending)) / float64(a.weight)
}

type job struct {
	request
	project, root *account
	choice        Option
	measured      Capacity
	streak        int
	bypasses      int
	running       bool
	cancelling    bool
	protected     bool
	pending       bool
	missed        bool
}

// Reconcile the provisional fairness charge exactly once, independently
// of the two-sample guard on the pool's CPU budget.
func (j *job) settle() {
	if j.pending {
		j.pending = false
		j.project.pending--
		j.root.pending--
	}
}

type pool struct {
	policy   Policy
	capacity Capacity
	ceiling  Capacity
	accounts map[group]*account
	byID     map[string]*job
	locks    map[string]bool
	queue    []*job
	live     []*job
	critical bool
	boosted  bool
}

func newPool(capacity Capacity, policy Policy) *pool {
	return &pool{
		policy: policy, capacity: capacity, ceiling: capacity,
		accounts: make(map[group]*account), byID: make(map[string]*job), locks: make(map[string]bool),
	}
}

func (p *pool) account(g group, weight int) *account {
	if p.accounts[g] == nil {
		p.accounts[g] = &account{weight: max(1, weight)}
	}
	return p.accounts[g]
}

func (p *pool) room() Capacity {
	room := p.ceiling
	for _, j := range p.live {
		cpu := j.measured.CPU
		if p.policy.FirstWave && j.streak < 2 {
			cpu = max(cpu, j.choice.CPU)
		} else if j.pending {
			// A deliberately simple control for unsampled launches.
			cpu = min(1, j.choice.CPU)
		}
		room = room.minus(Capacity{cpu, max(j.choice.MemGiB, j.measured.MemGiB)})
	}
	return room
}

func (p *pool) gate() string {
	if p.critical {
		return "critical"
	}
	for _, j := range p.live {
		if j.missed {
			return "sample_missing"
		}
	}
	return ""
}

// A barrier only protects the oldest request blocked by other managed
// work. It never freezes a queue for external pressure or a held lock.
type barrier struct {
	owner       *job
	cpu, memory bool
	full        bool
}

func (b barrier) competes(c Capacity) bool {
	return b.cpu && c.CPU > 0 || b.memory && c.MemGiB > 0
}

type candidate struct {
	*job
	index int
	after barrier
}

func (c candidate) best(room Capacity) (Option, bool) {
	for _, o := range c.Options {
		if o.fits(room) && !(c.after.full && c.after.competes(o.Capacity)) {
			return o, true
		}
	}
	return Option{}, false
}

// scan is read-only. Status observations and actual admissions see the
// same eligibility rules; repeated observations cannot consume a bypass.
func (p *pool) scan(room Capacity) ([]candidate, []Hold, barrier) {
	var ready []candidate
	waiting := []Hold{}
	var first barrier
	gate := p.gate()
	for i, j := range p.queue {
		var reasons []string
		m := j.minimum()
		switch {
		case gate != "":
			reasons = append(reasons, gate)
		case slices.ContainsFunc(j.Exclusive, func(name string) bool { return p.locks[name] }):
			reasons = append(reasons, "exclusive")
		case !m.fits(p.ceiling):
			reasons = append(reasons, "host_headroom")
		case !m.fits(room):
			cpu, mem := m.CPU > room.CPU, m.MemGiB > room.MemGiB
			if cpu {
				reasons = append(reasons, "cpu")
			}
			if mem {
				reasons = append(reasons, "memory")
			}
			if first.owner == nil {
				first = barrier{j, cpu, mem, j.bypasses >= p.policy.Bypass}
			}
		case first.full && first.competes(m):
			reasons = append(reasons, "reserved")
		default:
			ready = append(ready, candidate{j, i, first})
			continue
		}
		waiting = append(waiting, Hold{j.ID, reasons, j.bypasses})
	}
	return ready, waiting, first
}

func (p *pool) holds(room Capacity) []Hold {
	_, waiting, _ := p.scan(room)
	return waiting
}

func (p *pool) less(a, b candidate) bool {
	if a.project != b.project {
		return a.project.score() < b.project.score()
	}
	return p.policy.RootFairness && a.root.score() < b.root.score()
}

func (p *pool) pick(ready []candidate) (candidate, bool) {
	best := ready[0]
	var interactive candidate
	background := false
	for _, c := range ready {
		if c.protected {
			return c, false
		}
		if p.less(c, best) {
			best = c
		}
		if !c.Interactive {
			background = true
		} else if interactive.job == nil || p.less(c, interactive) {
			interactive = c
		}
	}
	if p.policy.Interactive && !p.boosted && background && interactive.job != nil {
		return interactive, true
	}
	return best, false
}

func (p *pool) choose(c candidate, ready []candidate, room Capacity) Option {
	if p.policy.Lookahead && len(c.Options) > 1 {
		for _, other := range ready {
			if c.root == other.root || slices.ContainsFunc(c.Exclusive, func(name string) bool {
				return slices.Contains(other.Exclusive, name)
			}) {
				continue
			}
			if o, ok := c.best(room.minus(other.minimum())); ok {
				return o
			}
			break // Even the two smallest options cannot coexist.
		}
	}
	o, _ := c.best(room) // scan checked the smallest legal option
	return o
}

// next is the only admission commit point. Recompute the room after each
// grant, even when several requests arrived before the first sample.
func (p *pool) next() *job {
	room := p.room()
	ready, _, first := p.scan(room)
	if first.full {
		first.owner.protected = true
	}
	if len(ready) == 0 {
		return nil
	}
	c, boost := p.pick(ready)
	o := p.choose(c, ready, room)
	if c.after.competes(o.Capacity) {
		owner := c.after.owner
		owner.bypasses++
		owner.protected = owner.bypasses >= p.policy.Bypass
	}
	p.queue = slices.Delete(p.queue, c.index, c.index+1)
	p.live = append(p.live, c.job)
	p.boosted = boost
	c.choice = o
	c.running = true
	c.pending = true
	c.project.pending++
	c.root.pending++
	for _, name := range c.Exclusive {
		p.locks[name] = true
	}
	return c.job
}
