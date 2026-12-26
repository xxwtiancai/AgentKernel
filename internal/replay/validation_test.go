package replay

import (
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"testing/iotest"
)

const validSubmit = `{"event":"submit","id":"A","options":[{"cpu":1,"mem_gib":2}]}`

func wrap(events string) string {
	return `{"capacity":{"cpu":2,"mem_gib":4},"events":[` + events + `]}`
}

func TestInvalidInput(t *testing.T) {
	cases := map[string]string{
		"empty":                  "",
		"trailing":               wrap(validSubmit) + "{}",
		"malformed":              wrap(validSubmit) + "{",
		"unknown field":          wrap(`{"event":"observe","argv":["true"]}`),
		"duplicate key":          wrap(`{"event":"observe","event":"observe"}`),
		"case alias":             wrap(`{"event":"observe","Event":"observe"}`),
		"null":                   wrap(`{"event":"observe","id":null}`),
		"nested":                 strings.Repeat("[", 30) + strings.Repeat("]", 30),
		"oversize":               strings.Repeat(" ", maxBytes) + wrap(validSubmit),
		"no capacity":            `{"events":[{"event":"observe"}]}`,
		"negative":               `{"capacity":{"cpu":-1,"mem_gib":1},"events":[{"event":"observe"}]}`,
		"zero capacity":          `{"capacity":{"cpu":0,"mem_gib":1},"events":[{"event":"observe"}]}`,
		"no events":              wrap(""),
		"too many events":        wrap(strings.Repeat(`{"event":"observe"},`, maxEvents) + validSubmit),
		"unknown event":          wrap(`{"event":"run"}`),
		"empty batch":            wrap(`{"event":"batch","requests":[]}`),
		"invalid batch":          wrap(`{"event":"batch","requests":[{"event":"submit"}]}`),
		"invalid id":             wrap(`{"event":"submit","id":"bad ref","options":[{"cpu":1,"mem_gib":1}]}`),
		"no options":             wrap(`{"event":"submit","id":"a"}`),
		"invalid exclusive":      wrap(`{"event":"submit","id":"a","exclusive":["lock","lock"],"options":[{"cpu":1,"mem_gib":1}]}`),
		"duplicate id":           wrap(validSubmit + "," + validSubmit),
		"terminal id reuse":      wrap(validSubmit + `,{"event":"finish","id":"A"},` + validSubmit),
		"finish waiting":         wrap(validSubmit + `,{"event":"submit","id":"b","options":[{"cpu":2,"mem_gib":4}]},{"event":"finish","id":"b"}`),
		"cancel unknown":         wrap(`{"event":"cancel","id":"unknown"}`),
		"wrong event payload":    wrap(validSubmit + `,{"event":"cancel","id":"A","seconds":1}`),
		"sample invalid window":  wrap(`{"event":"sample","seconds":0}`),
		"sample no id":           wrap(`{"event":"sample","seconds":1,"usage":{"A":{"cpu":0,"mem_gib":0}}}`),
		"sample missing cpu":     wrap(validSubmit + `,{"event":"sample","seconds":1,"usage":{"A":{"mem_gib":0}}}`),
		"sample missing memory":  wrap(validSubmit + `,{"event":"sample","seconds":1,"usage":{"A":{"cpu":0}}}`),
		"sample invalid reading": wrap(validSubmit + `,{"event":"sample","seconds":1,"headroom":{"cpu":-1,"mem_gib":2}}`),
		"sample unknown field":   wrap(`{"event":"sample","seconds":1,"read":{}}`),
	}
	for name, value := range map[string]string{
		"zero cpu":          `{"cpu":0,"mem_gib":1}`,
		"negative memory":   `{"cpu":1,"mem_gib":-1}`,
		"no memory":         `{"cpu":1}`,
		"excess precision":  `{"cpu":1.0000001,"mem_gib":2}`,
		"impossible":        `{"cpu":3,"mem_gib":1}`,
		"zero workers":      `{"cpu":1,"mem_gib":1,"workers":0}`,
		"negative jobs":     `{"cpu":1,"mem_gib":1,"jobs":-1}`,
		"conflicting knobs": `{"cpu":1,"mem_gib":1,"workers":1,"jobs":2}`,
		"unknown option":    `{"cpu":1,"mem_gib":1,"argv":["hello"]}`,
		"deceptive options": `{"cpu":1,"mem_gib":2},{"cpu":2,"mem_gib":1}`,
		"mixed options":     `{"cpu":2,"mem_gib":2,"jobs":2},{"cpu":1,"mem_gib":1,"workers":1}`,
	} {
		cases[name] = wrap(`{"event":"submit","id":"A","options":[` + value + `]}`)
	}
	for name, value := range map[string]string{
		"unicode field alias": `{"first_wave":true,"firſt_wave":false}`,
		"negative bypass":     `{"bypass":-1}`,
		"bad weight":          `{"project_weights":{"P":0}}`,
		"invalid key":         `{"root_weights":{"":1}}`,
	} {
		cases[name] = fmt.Sprintf(`{"policy":%s,`+wrap(validSubmit)[1:], value)
	}
	for name, src := range cases {
		t.Run(name, func(t *testing.T) {
			r, err := Run(strings.NewReader(src))
			if err == nil || !reflect.DeepEqual(r, Report{}) {
				t.Fatalf("expected an error without partial admissions, got %+v, %v", r, err)
			}
		})
	}
}

func TestReadError(t *testing.T) {
	failure := errors.New("read failed")
	if _, err := Run(iotest.ErrReader(failure)); !errors.Is(err, failure) {
		t.Fatalf("unexpected read error %v", err)
	}
}

func TestLabelsAreCaseSensitive(t *testing.T) {
	src := wrap(validSubmit + `,{"event":"submit","id":"a","options":[{"cpu":1,"mem_gib":1}]},
		{"event":"sample","seconds":1,"usage":{"A":{"cpu":0,"mem_gib":0},"a":{"cpu":0,"mem_gib":0}}}`)
	assertOrder(t, replayTrace(t, src), "A", "a")
}
