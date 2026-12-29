package autorun

import (
	"errors"
	"os"
	"time"
)

// Budget can shrink admission for new jobs. It never revokes existing work.
type Budget struct {
	Limit        int
	Workers      int
	QuietWorkers int
	Reason       string
}

type Grant struct {
	Budget
	slot   *os.File
	turn   *turn
	sample func() Budget
	Yields int
	aged   bool
}

func (g *Grant) Close() {
	g.turn.close()
	g.slot.Close()
}

var errYield = errors.New("another round has priority")
var errPressure = errors.New("waiting for host capacity")

func (g *Grant) confirm(dir string, maximum int) error {
	g.Budget = g.sample()
	if g.Limit < maximum {
		// Include the slot just locked. Never wait for headroom with a
		// slot reserved, and always make progress on an otherwise idle host.
		busy, err := Busy(dir, maximum)
		if err != nil {
			return err
		}
		if busy > max(1, g.Limit) {
			return errPressure
		}
	}
	// Spare CPU can help an isolated build or the tail of a batch.
	// F_GETLK excludes our own ticket. This is a hint only, never an
	// additional command slot. Do not close or reopen the session file.
	if g.QuietWorkers > g.Workers {
		_, waiting, err := g.turn.find(0, running)
		if err != nil {
			return err
		}
		if !waiting {
			g.Workers = g.QuietWorkers
		}
	}
	ok, err := g.turn.promote(g.aged)
	if err != nil {
		return err
	}
	if !ok {
		return errYield
	}
	return nil
}

// Admit runs entirely in the caller. The physical slots are still the hard
// bound, even if another participant is a fixed-mode client.
func Admit(dir string, maximum int, session string, sample func() Budget) (*Grant, error) {
	t, err := register(dir, session, sample().Limit)
	if err != nil {
		return nil, err
	}
	g := &Grant{turn: t, sample: sample}
	delay := time.Millisecond
	check := time.Now().Add(time.Second)
	idle := 0
	for {
		var prior bool
		prior, err = t.earlier()
		if err != nil {
			break
		}
		if prior && !g.aged {
			// Don't turn a long build into a reason to skip another
			// session. Age only after two idle checks or two handoffs
			// where this waiter actually stepped aside.
			if time.Now().After(check) {
				var busy int
				busy, err = Busy(dir, maximum)
				if err != nil {
					break
				}
				if busy < sample().Limit {
					idle++
				} else {
					idle = 0
				}
				g.aged = idle >= 2
				check = time.Now().Add(time.Second)
			}
			time.Sleep(delay)
			delay = min(2*delay, 5*time.Millisecond)
			continue
		}
		g.slot, err = acquire(dir, maximum, g)
		if err == nil {
			return g, nil
		}
		if err == errPressure {
			time.Sleep(50 * time.Millisecond)
			continue
		}
		if err != errYield {
			break
		}
		g.Yields++
		g.aged = g.Yields >= 2
	}
	t.close()
	return nil, err
}
