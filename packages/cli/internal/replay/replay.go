// Package replay simulates local admissions over a finite event trace.
// It neither executes commands nor contacts a live scheduler.
package replay

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	maxBytes    = 1 << 20
	maxEvents   = 1024
	maxRequests = 256
)

// Capacity uses logical CPU units and GiB. Six decimal places are supported.
type Capacity struct {
	CPU    float64 `json:"cpu"`
	MemGiB float64 `json:"mem_gib"`
}

func round(x float64) float64 { return math.Round(x*1e6) / 1e6 }

func amount(x float64) bool { return x >= 0 && x <= 1e6 && x == round(x) }

func (c Capacity) valid() bool { return amount(c.CPU) && amount(c.MemGiB) }

func (c Capacity) fits(room Capacity) bool {
	return c.CPU <= room.CPU && c.MemGiB <= room.MemGiB
}

func (c Capacity) minus(cost Capacity) Capacity {
	return Capacity{max(0, round(c.CPU-cost.CPU)), max(0, round(c.MemGiB-cost.MemGiB))}
}

// Option is one indivisible, explicitly allowed launch configuration.
type Option struct {
	Capacity
	Jobs    int `json:"jobs,omitempty"`
	Workers int `json:"workers,omitempty"`
}

// UnmarshalJSON requires an explicit memory estimate, including for the
// deliberate zero-memory requests used to test resource-specific bypasses.
func (o *Option) UnmarshalJSON(data []byte) error {
	var v struct {
		reading
		Jobs    *int `json:"jobs"`
		Workers *int `json:"workers"`
	}
	if err := decode(data, &v); err != nil {
		return err
	}
	if !v.valid() || *v.CPU == 0 {
		return errors.New("option requires positive cpu and non-negative mem_gib")
	}
	if v.Jobs != nil && v.Workers != nil {
		return errors.New("option cannot declare both jobs and workers")
	}
	for _, n := range []*int{v.Jobs, v.Workers} {
		if n != nil && (*n < 1 || *n > 1e6) {
			return errors.New("jobs and workers must be positive and at most 1000000")
		}
	}
	*o = Option{Capacity: Capacity{*v.CPU, *v.MemGiB}}
	if v.Jobs != nil {
		o.Jobs = *v.Jobs
	}
	if v.Workers != nil {
		o.Workers = *v.Workers
	}
	return nil
}

// Policy controls only the simulation. None of these flags configures the backend.
type Policy struct {
	FirstWave      bool           `json:"first_wave"`
	RootFairness   bool           `json:"root_fairness"`
	Lookahead      bool           `json:"lookahead"`
	Interactive    bool           `json:"interactive"`
	Bypass         int            `json:"bypass"`
	ProjectWeights map[string]int `json:"project_weights,omitempty"`
	RootWeights    map[string]int `json:"root_weights,omitempty"`
}

// Start identifies the selected option and one-based event number.
type Start struct {
	Step    int    `json:"step"`
	ID      string `json:"id"`
	Project string `json:"project,omitempty"`
	Root    string `json:"root,omitempty"`
	Tool    string `json:"tool,omitempty"`
	Option  Option `json:"option"`
}

// Hold explains why a request is still waiting at the end of a step.
type Hold struct {
	ID        string   `json:"id"`
	BlockedBy []string `json:"blocked_by"`
	Bypasses  int      `json:"bypasses"`
}

// Step is a detached snapshot taken after processing one input event.
type Step struct {
	Event     string   `json:"event"`
	ID        string   `json:"id,omitempty"`
	Started   []string `json:"started"`
	Waiting   []Hold   `json:"waiting"`
	Remaining Capacity `json:"remaining"`
}

// Report summarizes all starts and the live state at the end of a trace.
type Report struct {
	Mode       string   `json:"mode"`
	Policy     Policy   `json:"policy"`
	Starts     []Start  `json:"starts"`
	Steps      []Step   `json:"steps"`
	Remaining  Capacity `json:"remaining"`
	Running    []string `json:"running"`
	Cancelling []string `json:"cancelling"`
	Waiting    []Hold   `json:"waiting"`
}

type trace struct {
	Capacity Capacity          `json:"capacity"`
	Policy   Policy            `json:"policy"`
	Events   []json.RawMessage `json:"events"`
}

type request struct {
	ID          string   `json:"id"`
	Project     string   `json:"project"`
	Root        string   `json:"root"`
	Tool        string   `json:"tool"`
	Interactive bool     `json:"interactive"`
	Exclusive   []string `json:"exclusive"`
	Options     []Option `json:"options"`
}

func label(s string) bool {
	return len(s) > 0 && len(s) <= 96 && strings.IndexFunc(s, func(r rune) bool {
		return unicode.IsControl(r) || unicode.IsSpace(r)
	}) < 0
}

func (t trace) validate() error {
	if !t.Capacity.valid() || t.Capacity.CPU == 0 || t.Capacity.MemGiB == 0 {
		return errors.New("capacity requires positive cpu and mem_gib")
	}
	if len(t.Events) == 0 || len(t.Events) > maxEvents {
		return fmt.Errorf("expected 1..%d events", maxEvents)
	}
	if t.Policy.Bypass < 0 || t.Policy.Bypass > maxRequests {
		return fmt.Errorf("bypass must be in 0..%d", maxRequests)
	}
	for _, weights := range []map[string]int{t.Policy.ProjectWeights, t.Policy.RootWeights} {
		for name, weight := range weights {
			if !label(name) || weight < 1 || weight > 1000 {
				return errors.New("weights require valid labels and integer values in 1..1000")
			}
		}
	}
	return nil
}

func (r request) validate(limit Capacity) error {
	if !label(r.ID) || r.Root != "" && !label(r.Root) || r.Project != "" && !label(r.Project) || r.Tool != "" && !label(r.Tool) {
		return errors.New("invalid id, root, project or tool")
	}
	if len(r.Exclusive) > 16 || len(r.Options) == 0 || len(r.Options) > 16 {
		return errors.New("expected 1..16 options and 0..16 exclusive resources")
	}
	seen := make(map[string]bool)
	for _, name := range r.Exclusive {
		if !label(name) || seen[name] {
			return errors.New("invalid or repeated exclusive resource")
		}
		seen[name] = true
	}
	for i := 1; i < len(r.Options); i++ {
		prev, opt := r.Options[i-1], r.Options[i]
		if !opt.fits(prev.Capacity) || opt.Jobs > prev.Jobs || opt.Workers > prev.Workers ||
			(opt.Jobs == 0) != (prev.Jobs == 0) || (opt.Workers == 0) != (prev.Workers == 0) {
			return errors.New("options must use the same knob and descend by resources and concurrency")
		}
	}
	if !r.minimum().fits(limit) {
		return fmt.Errorf("request %q cannot fit capacity", r.ID)
	}
	return nil
}

func (r request) minimum() Capacity { return r.Options[len(r.Options)-1].Capacity }

func decode(data []byte, dest any) error {
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	return d.Decode(dest)
}

// Reject ambiguous traces before decoding into structs. encoding/json
// otherwise silently accepts repeated keys and null scalar values.
func checkValue(d *json.Decoder, depth int, labels bool) error {
	token, err := d.Token()
	if err != nil {
		return err
	}
	if token == nil || depth > 12 {
		return errors.New("null or excessive nesting in trace")
	}
	switch token {
	case json.Delim('{'):
		keys := make(map[string]bool)
		for d.More() {
			k, err := d.Token()
			if err != nil {
				return err
			}
			key, ok := k.(string)
			// encoding/json folds some non-ASCII letters into ASCII schema
			// keys. Labels belong to callers and retain their full alphabet.
			if !ok || keys[key] || !labels && strings.IndexFunc(key, func(r rune) bool {
				return r != '_' && (r < 'a' || r > 'z')
			}) >= 0 {
				return errors.New("duplicate or invalid field name")
			}
			keys[key] = true
			names := !labels && (key == "usage" || key == "project_weights" || key == "root_weights")
			if err := checkValue(d, depth+1, names); err != nil {
				return err
			}
		}
	case json.Delim('['):
		for d.More() {
			if err := checkValue(d, depth+1, false); err != nil {
				return err
			}
		}
	default:
		return nil
	}
	_, err = d.Token()
	return err
}

// Run validates one bounded JSON trace and returns a deterministic report.
// Invalid traces return an error, never a partial report.
func Run(r io.Reader) (Report, error) {
	raw, err := io.ReadAll(io.LimitReader(r, maxBytes+1))
	if err != nil {
		return Report{}, err
	}
	if len(raw) > maxBytes {
		return Report{}, fmt.Errorf("trace exceeds %d bytes", maxBytes)
	}
	if !utf8.Valid(raw) || !json.Valid(raw) {
		return Report{}, errors.New("expected one valid JSON object")
	}
	if err := checkValue(json.NewDecoder(bytes.NewReader(raw)), 0, false); err != nil {
		return Report{}, err
	}
	t := trace{Policy: Policy{FirstWave: true, RootFairness: true, Lookahead: true, Bypass: 1}}
	if err := decode(raw, &t); err != nil {
		return Report{}, err
	}
	if err := t.validate(); err != nil {
		return Report{}, err
	}
	p := newPool(t.Capacity, t.Policy)
	out := Report{Mode: "offline", Policy: t.Policy, Starts: []Start{}, Running: []string{}, Cancelling: []string{}}
	for i, data := range t.Events {
		step, err := p.apply(data)
		if err != nil {
			return Report{}, fmt.Errorf("event %d: %w", i+1, err)
		}
		step.Started = []string{}
		if step.Event != "observe" {
			for {
				winner := p.next()
				if winner == nil {
					break
				}
				step.Started = append(step.Started, winner.ID)
				out.Starts = append(out.Starts, Start{i + 1, winner.ID, winner.Project, winner.Root, winner.Tool, winner.choice})
			}
		}
		step.Remaining = p.room()
		step.Waiting = p.holds(step.Remaining)
		out.Steps = append(out.Steps, step)
	}
	out.Remaining = p.room()
	out.Waiting = p.holds(out.Remaining)
	for _, j := range p.live {
		if j.cancelling {
			out.Cancelling = append(out.Cancelling, j.ID)
		} else {
			out.Running = append(out.Running, j.ID)
		}
	}
	return out, nil
}
