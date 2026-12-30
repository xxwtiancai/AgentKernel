package cli

import (
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"unicode/utf8"

	"agentkernel/packages/cli/internal/identity"
)

// Ripsaw journals argv and cwd but not environment values. Submit only
// "ak _exec" as argv. Preserve empty and non-UTF-8 arguments in the envelope.
// Like the rest of the environment, this requires a trusted pool.
const (
	payloadKey = "_AK_ARGV_V1"
	lockKey    = "_AK_LOCK_V1"
	chunkSize  = 64 << 10 // leave room below Linux's per-string exec limit
)

func chunkKey(i int) string {
	if i == 0 {
		return payloadKey
	}
	return payloadKey + "_" + strconv.Itoa(i)
}

func managedEnvironment(opt options, id string) ([]string, error) {
	env := os.Environ()
	keep := env[:0]
	for _, entry := range env {
		key, _, _ := strings.Cut(entry, "=")
		switch key {
		case payloadKey, lockKey, "AK_PROJECT", "AK_SESSION", "AK_REQUEST_ID", "AK_ACTIVE":
			continue
		}
		if strings.HasPrefix(key, payloadKey+"_") {
			continue
		}
		if !utf8.ValidString(entry) {
			return nil, errors.New("backend cannot preserve non-UTF-8 environment values")
		}
		keep = append(keep, entry)
	}
	return append(keep, "AK_SESSION="+opt.session, "AK_PROJECT="+opt.project, "AK_REQUEST_ID="+id, "AK_ACTIVE=1"), nil
}

func payload(path string, argv []string) []byte {
	return []byte(path + "\x00" + strings.Join(argv, "\x00"))
}

func stageEnvironment(path string, argv []string, opt options, id string) ([]string, error) {
	keep, err := managedEnvironment(opt, id)
	if err != nil {
		return nil, err
	}
	if opt.lock != "" {
		keep = append(keep, lockKey+"="+identity.Digest("lock", opt.lock))
	}
	data := base64.RawStdEncoding.EncodeToString(payload(path, argv))
	for i := 0; ; i++ {
		keep = append(keep, chunkKey(i)+"="+data[:min(chunkSize, len(data))])
		if len(data) < chunkSize {
			break
		}
		data = data[chunkSize:]
	}
	return keep, nil
}

func readEnvelope() (string, []string, error) {
	var data strings.Builder
	for i := 0; ; i++ {
		key := chunkKey(i)
		chunk, ok := os.LookupEnv(key)
		if !ok || len(chunk) > chunkSize {
			return "", nil, errors.New("truncated or oversized command envelope")
		}
		if err := os.Unsetenv(key); err != nil {
			return "", nil, err
		}
		data.WriteString(chunk)
		if len(chunk) < chunkSize {
			break
		}
	}
	return unpack(data.String())
}

func unpack(data string) (string, []string, error) {
	raw, err := base64.RawStdEncoding.DecodeString(data)
	path, rest, ok := strings.Cut(string(raw), "\x00")
	argv := strings.Split(rest, "\x00")
	if err != nil || !ok || !filepath.IsAbs(path) || argv[0] == "" {
		return "", nil, errors.New("invalid command envelope")
	}
	return path, argv, nil
}

func stage(args []string) int {
	if len(args) != 0 || os.Getenv("RIPSAW_ACTIVE") != "1" || os.Getenv("AK_ACTIVE") != "1" || !identity.ValidID(os.Getenv("AK_REQUEST_ID")) {
		return fail(126, errors.New("internal launch requires a managed foreground request"))
	}
	path, argv, err := readEnvelope()
	if err != nil {
		return fail(126, err)
	}
	// Recheck at launch: the request may have waited across a pressure spike.
	if criticalMemory() {
		return fail(125, errors.New("critical memory pressure at launch, command not started"))
	}
	if key, ok := os.LookupEnv(lockKey); ok {
		if err := os.Unsetenv(lockKey); err != nil {
			return fail(126, err)
		}
		fd, err := guard(key)
		if err != nil {
			return fail(125, err)
		}
		defer syscall.Close(fd) // only reached on exec failure
	}
	return fail(126, syscall.Exec(path, argv, os.Environ()))
}

func execute(argv []string) int {
	path, err := resolve(argv[0])
	if err != nil {
		return lookupError(err)
	}
	return fail(126, syscall.Exec(path, argv, os.Environ()))
}
