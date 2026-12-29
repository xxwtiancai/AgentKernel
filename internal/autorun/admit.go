package autorun

import (
	"errors"
	"os"
	"time"
)

// Budget can shrink admission for new jobs. It never revokes existing work.
type Budget struct {
	Limit   int
	Workers int
	Reason  string
}

type Grant struct {
	Budget
	slot   *os.File
	turn   *turn
	sample func() Budget
	Yields int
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
	ok, err := g.turn.promote()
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
	t, err := register(dir, session, maximum)
	if err != nil {
		return nil, err
	}
	g := &Grant{turn: t, sample: sample}
	delay := time.Millisecond
	for {
		var prior bool
		prior, err = t.earlier()
		if err != nil {
			break
		}
		if prior {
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
	}
	t.close()
	return nil, err
}
