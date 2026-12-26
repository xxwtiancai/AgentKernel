package replay

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
)

type header struct {
	Event string `json:"event"`
}

// Distinguish a valid zero reading from an omitted field.
type reading struct {
	CPU    *float64 `json:"cpu"`
	MemGiB *float64 `json:"mem_gib"`
}

func (r reading) valid() bool {
	return r.CPU != nil && r.MemGiB != nil && amount(*r.CPU) && amount(*r.MemGiB)
}

type sample struct {
	header
	Seconds  float64            `json:"seconds"`
	Usage    map[string]reading `json:"usage"`
	Headroom *reading           `json:"headroom"`
	Critical *bool              `json:"critical"`
}

func (p *pool) apply(data []byte) (Step, error) {
	var h header
	if err := json.Unmarshal(data, &h); err != nil {
		return Step{}, err
	}
	s := Step{Event: h.Event}
	switch h.Event {
	case "submit":
		var e struct {
			header
			request
		}
		if err := decode(data, &e); err != nil {
			return s, err
		}
		s.ID = e.ID
		return s, p.submit([]request{e.request})
	case "batch":
		var e struct {
			header
			Requests []request `json:"requests"`
		}
		if err := decode(data, &e); err != nil {
			return s, err
		}
		return s, p.submit(e.Requests)
	case "finish", "cancel":
		var e struct {
			header
			ID string `json:"id"`
		}
		if err := decode(data, &e); err != nil {
			return s, err
		}
		s.ID = e.ID
		return s, p.end(e.ID, h.Event == "cancel")
	case "sample":
		var e sample
		if err := decode(data, &e); err != nil {
			return s, err
		}
		return s, p.sample(e)
	case "observe":
		return s, decode(data, &h)
	default:
		return s, fmt.Errorf("unknown event %q", h.Event)
	}
}

func (p *pool) submit(requests []request) error {
	if len(requests) == 0 || len(p.byID)+len(requests) > maxRequests {
		return fmt.Errorf("expected a nonempty submission and at most %d total requests", maxRequests)
	}
	names := make(map[string]bool)
	for _, r := range requests {
		if err := r.validate(p.capacity); err != nil {
			return err
		}
		if _, exists := p.byID[r.ID]; exists || names[r.ID] {
			return fmt.Errorf("repeated request id %q", r.ID)
		}
		names[r.ID] = true
	}
	for _, r := range requests {
		j := &job{request: r}
		j.project = p.account(group{project: r.Project}, p.policy.ProjectWeights[r.Project])
		j.root = p.account(group{project: r.Project, root: r.Root, session: true}, p.policy.RootWeights[r.Root])
		p.byID[r.ID] = j
		p.queue = append(p.queue, j)
	}
	return nil
}

func (p *pool) end(id string, cancel bool) error {
	j, known := p.byID[id]
	switch {
	case !known:
		return fmt.Errorf("unknown request %q", id)
	case j == nil:
		return nil // Duplicate terminal event. The ID cannot be reused.
	case !j.running && !cancel:
		return fmt.Errorf("cannot finish waiting request %q", id)
	case j.running && cancel:
		j.cancelling = true // Keep all claims until a confirmed finish.
		return nil
	case j.running:
		j.settle()
		i := slices.Index(p.live, j)
		p.live = slices.Delete(p.live, i, i+1)
		for _, name := range j.Exclusive {
			delete(p.locks, name)
		}
	default:
		i := slices.Index(p.queue, j)
		p.queue = slices.Delete(p.queue, i, i+1)
	}
	p.byID[id] = nil
	return nil
}

func (p *pool) sample(e sample) error {
	if !amount(e.Seconds) || e.Seconds == 0 || e.Headroom != nil && !e.Headroom.valid() {
		return errors.New("sample requires positive seconds and valid headroom if provided")
	}
	for id, r := range e.Usage {
		if j := p.byID[id]; j == nil || !j.running || !r.valid() {
			return errors.New("usage requires running ids and explicit non-negative cpu and mem_gib readings")
		}
	}
	if e.Critical != nil {
		p.critical = *e.Critical
	}
	// Only measured CPU seconds decay. Temporary charges survive a missed read.
	decay := math.Exp2(-e.Seconds / 2)
	for _, a := range p.accounts {
		a.seconds *= decay
	}
	var used Capacity
	// Input rates have six decimal places. Aggregate before multiplying by
	// the interval so splitting 0.3 into 0.1 + 0.2 cannot break a fair tie.
	rates := make(map[*account]int64, len(p.accounts))
	for _, j := range p.live {
		r, ok := e.Usage[j.ID]
		j.missed = !ok
		if !ok {
			j.streak = 0
			continue
		}
		j.settle()
		j.streak++
		j.measured = Capacity{*r.CPU, *r.MemGiB}
		micros := int64(math.Round(j.measured.CPU * 1e6))
		rates[j.project] += micros
		rates[j.root] += micros
		used.CPU += j.measured.CPU
		used.MemGiB += j.measured.MemGiB
	}
	for a, rate := range rates {
		a.seconds += float64(rate) / 1e6 * e.Seconds
	}
	// Add measured use back once to convert post-reserve host headroom to
	// a ceiling for all managed work. room() then subtracts the full ledger.
	// A partial reading cannot separate managed use from external load.
	// Keep the last complete ceiling and let gate() hold new admissions.
	if h := e.Headroom; h != nil && len(e.Usage) == len(p.live) {
		p.ceiling = Capacity{
			min(p.capacity.CPU, round(*h.CPU+used.CPU)),
			min(p.capacity.MemGiB, round(*h.MemGiB+used.MemGiB)),
		}
	}
	return nil
}
