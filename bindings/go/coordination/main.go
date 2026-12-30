package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"slices"
	"strconv"
)

const bridge = `import {runLines} from "agentkernel-scheduler/line"; await runLines(process);`
const task = "9007199254740993"

func check(ok bool) {
	if !ok {
		panic("unexpected coordination response")
	}
}

func call(role, want, op, request string, args ...string) []string {
	frame := []any{2, op, request, task}
	for _, arg := range args {
		frame = append(frame, arg)
	}
	var input bytes.Buffer
	encoder := json.NewEncoder(&input)
	check(encoder.Encode([]any{2, "hello"}) == nil)
	check(encoder.Encode(frame) == nil)

	child := exec.Command("node", "--input-type=module", "--eval", bridge, "--", os.Args[1], "shop", role)
	child.Stdin = &input
	output, err := child.Output()
	if err != nil {
		panic(err)
	}
	decoder := json.NewDecoder(bytes.NewReader(output))
	var welcome, result []any
	check(decoder.Decode(&welcome) == nil && slices.Equal(welcome, []any{float64(2), "ready"}))
	check(decoder.Decode(&result) == nil && len(result) >= 4 && result[0] == float64(2))
	check(result[1] == want && result[2] == request)
	if want == "error" {
		check(result[3] == "invalid")
		return nil
	}
	check(result[3] == task)
	var fields []string
	for _, field := range result[4:] {
		fields = append(fields, field.(string))
	}
	return fields
}

func main() {
	if len(os.Args) != 4 {
		panic("usage: client DATABASE QUANTITY PRICE")
	}
	call("owner", "applied", "submit", "order", os.Args[2])
	call("owner", "duplicate", "submit", "order", os.Args[2])
	first := call("worker", "ready", "read", "first")
	start := call("worker", "start", "claim", "reserve", first[0])
	call("worker", "applied", "ask", "ask", start[0], start[1], "Q", "单价🌲?")
	call("owner", "error", "future", "unsupported")
	call("owner", "error", "reply", "missing", "Q")
	wait := call("owner", "waiting", "read", "question")
	check(slices.Equal(wait, []string{"Q", "单价🌲?"}))
	call("owner", "applied", "reply", "price", wait[0], os.Args[3])
	second := call("worker", "ready", "read", "next")
	resume := call("worker", "resume", "claim", "resume", second[0])
	check(resume[0] == start[0] && resume[1] != start[1] && resume[2] == start[2] && resume[3] == wait[0])
	quantity, err := strconv.Atoi(resume[2])
	check(err == nil)
	price, err := strconv.Atoi(resume[4])
	check(err == nil)
	total := strconv.Itoa(quantity * price)
	call("worker", "applied", "commit", "total", resume[0], resume[1], total)
	call("worker", "duplicate", "commit", "total", resume[0], resume[1], total)
	result := call("owner", "succeeded", "read", "result")
	check(slices.Equal(result, []string{total}))
	fmt.Println(result[0])
}
