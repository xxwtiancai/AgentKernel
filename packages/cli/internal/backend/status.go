package backend

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"time"

	"agentkernel/packages/cli/internal/identity"
)

// Pool contains only explicitly selected fields from the stock JSON interface.
type Pool struct {
	Reserve          bool     `json:"ak_reserve,omitempty"`
	Native           bool     `json:"ak_native,omitempty"`
	Nice             int      `json:"ak_nice,omitempty"`
	NiceStarts       uint64   `json:"ak_nice_starts,omitempty"`
	Profile          string   `json:"ak_profile,omitempty"`
	AllowInteractive bool     `json:"ak_interactive,omitempty"`
	Overlaps         uint64   `json:"ak_overlaps,omitempty"`
	Protecting       bool     `json:"ak_protecting,omitempty"`
	InlineStarts     uint64   `json:"ak_inline_starts,omitempty"`
	ID               string   `json:"pool_id"`
	PID              int      `json:"pid,omitempty"`
	PoolStartedMS    int64    `json:"pool_started_ms,omitempty"`
	ClientVersion    string   `json:"client_version"`
	PoolVersion      string   `json:"pool_version,omitempty"`
	Draining         bool     `json:"update_draining,omitempty"`
	Budget           int      `json:"budget"`
	Available        float64  `json:"available"`
	HostIdle         *float64 `json:"host_idle,omitempty"`
	MaxLive          int      `json:"max_live,omitempty"`
	SampleMS         int      `json:"sample_ms,omitempty"`
	Accounting       string   `json:"accounting,omitempty"`
	Pressure         bool     `json:"memory_pressure"`
	Free             *uint64  `json:"memory_free_bytes,omitempty"`
	Reserved         uint64   `json:"memory_reserved_bytes"`
	DiskReserve      uint64   `json:"disk_reserve_bytes,omitempty"`
}

type snapshot struct {
	Pool
	Running        *bool  `json:"running"`
	PendingRelease string `json:"pending_release"`
	NowMS          int64  `json:"now_ms"`
	Disk           struct {
		Mode  string `json:"mode"`
		State string `json:"state"`
	} `json:"disk"`
	Memory struct {
		State string `json:"state"`
	} `json:"memory"`
	Jobs []struct {
		ID        int    `json:"id"`
		Label     string `json:"label"`
		Name      string `json:"name"`
		Total     int    `json:"total"`
		Running   int    `json:"running"`
		Waiting   int    `json:"waiting"`
		Held      string `json:"held"`
		Submitted int64  `json:"submitted_ms"`
		Started   int64  `json:"first_start_ms"`
		Need      uint64 `json:"memory_need_bytes"`
		Source    string `json:"memory_need_source"`
		Disk      uint64 `json:"disk_need_bytes"`
	} `json:"jobs"`
	Tasks []struct {
		ID int `json:"job"`
		Usage
	} `json:"tasks"`
}

// Usage is a sample of the supervised task. Pending means it is too early
// to interpret zero CPU as observed idle time.
type Usage struct {
	Pending bool    `json:"pending"`
	CPU     float64 `json:"cpus"`
	Memory  uint64  `json:"memory_bytes"`
	Missed  int     `json:"missed_samples,omitempty"`
}

type Status struct {
	Pool
	Running     bool   `json:"running"`
	DiskMode    string `json:"disk_mode,omitempty"`
	DiskState   string `json:"disk_state,omitempty"`
	MemoryState string `json:"memory_state,omitempty"`
	Other       int    `json:"other_runs"`
	Runs        []Run  `json:"runs"`
}

type Run struct {
	identity.Tag
	JobID      int              `json:"job_id"`
	State      string           `json:"state"`
	BlockedBy  string           `json:"blocked_by,omitempty"`
	Submitted  int64            `json:"submitted_ms"`
	Started    int64            `json:"started_ms,omitempty"`
	Ended      int64            `json:"ended_ms,omitempty"`
	QueueMS    int64            `json:"queue_ms"`
	Need       uint64           `json:"memory_need_bytes,omitempty"`
	Source     string           `json:"memory_need_source,omitempty"`
	Disk       uint64           `json:"disk_need_bytes,omitempty"`
	Usage      *Usage           `json:"usage,omitempty"`
	ExitCode   *int             `json:"exit_code,omitempty"`
	MemoryPeak uint64           `json:"memory_peak_bytes,omitempty"`
	WaitsMS    map[string]int64 `json:"waits_ms,omitempty"`
	label      string
}

func (s snapshot) preflight() Status {
	out := Status{Pool: s.Pool, Running: *s.Running}
	out.Draining = s.Draining || s.PendingRelease != ""
	return out
}

func (s snapshot) public(poolID string) Status {
	out := s.preflight()
	out.ID, out.Runs = poolID, []Run{}
	out.DiskMode, out.DiskState, out.MemoryState = s.Disk.Mode, s.Disk.State, s.Memory.State
	usage := make(map[int]*Usage, len(s.Tasks))
	for i := range s.Tasks {
		usage[s.Tasks[i].ID] = &s.Tasks[i].Usage
	}
	for _, job := range s.Jobs {
		tag, ok := identity.Parse(job.Name)
		if !ok || !tag.Matches(job.Label) || job.Total != 1 || job.ID <= 0 || job.Submitted <= 0 {
			out.Other++
			continue
		}
		r := Run{Tag: tag, JobID: job.ID, State: "waiting", BlockedBy: job.Held, Submitted: job.Submitted, Started: job.Started,
			Need: job.Need, Source: job.Source, Disk: job.Disk, Usage: usage[job.ID], label: job.Label}
		until := s.NowMS
		if r.Started > 0 {
			until = r.Started
		}
		if job.Running > 0 {
			r.State = "running"
		} else if job.Waiting == 0 {
			r.State = "finishing"
		}
		r.QueueMS = max(0, until-r.Submitted)
		out.Runs = append(out.Runs, r)
	}
	return out
}

func supported(v string) bool { return v == Revision || v == Release }

func (s Status) checkBuilds() error {
	if !supported(s.ClientVersion) || s.Running && !supported(s.PoolVersion) && s.PoolVersion != PoolVersion {
		return fmt.Errorf("unsupported backend, need Ripsaw %s (%s) and a matching stock or %s pool", Release, Revision[:12], PoolVersion)
	}
	return nil
}

func (s Status) Compatible() error {
	if err := s.checkBuilds(); err != nil {
		return err
	}
	if s.Draining {
		return errors.New("pool is draining for an update")
	}
	return nil
}

func (s Status) Lookup(id string) (Run, error) {
	var match Run
	for _, r := range s.Runs {
		if r.ID == id {
			if match.ID != "" {
				return Run{}, ErrAmbiguous
			}
			match = r
		}
	}
	if match.ID == "" {
		return Run{}, ErrNotFound
	}
	return match, nil
}

func history(reader io.Reader, id string) (Run, error) {
	var match Run
	dec := json.NewDecoder(reader)
	for {
		var row struct {
			ID        int              `json:"id"`
			Label     string           `json:"label"`
			Name      string           `json:"name"`
			Count     int              `json:"count"`
			Submitted time.Time        `json:"submitted"`
			Started   *time.Time       `json:"started"`
			Ended     time.Time        `json:"ended"`
			Outcome   string           `json:"outcome"`
			Code      *int             `json:"exit_code"`
			Peak      uint64           `json:"memory_peak"`
			Waits     map[string]int64 `json:"waits_ms"`
		}
		err := dec.Decode(&row)
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return Run{}, errors.New("invalid Ripsaw history JSON")
		}
		tag, ok := identity.Parse(row.Name)
		if !ok || tag.ID != id || !tag.Matches(row.Label) {
			continue
		}
		if match.ID != "" {
			return Run{}, ErrAmbiguous
		}
		if row.Count != 1 || row.ID <= 0 || row.Code == nil || row.Submitted.IsZero() || row.Ended.IsZero() ||
			(row.Outcome != "succeeded" && row.Outcome != "failed" && row.Outcome != "cancelled") {
			return Run{}, errors.New("incomplete terminal receipt")
		}
		match = Run{Tag: tag, JobID: row.ID, State: row.Outcome, Submitted: row.Submitted.UnixMilli(),
			Ended: row.Ended.UnixMilli(), ExitCode: row.Code, MemoryPeak: row.Peak, WaitsMS: row.Waits, label: row.Label}
		until := match.Ended
		if row.Started != nil {
			match.Started = row.Started.UnixMilli()
			until = match.Started
		}
		match.QueueMS = max(0, until-match.Submitted)
	}
	if match.ID == "" {
		return Run{}, ErrNotFound
	}
	return match, nil
}
