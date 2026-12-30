package main

/*
#include <spawn.h>
#include <stdlib.h>
#include <errno.h>
#include <signal.h>
#include <string.h>

// The packed strings live for this synchronous call only. The first two
// are the executable and working directory. No Go pointers reside in C.
static int startAttached(char *data, int ac, int ec,
                         int in, int out, int err, pid_t *pid) {
    char **args = calloc(ac + ec + 2, sizeof(char *));
    if (!args) return ENOMEM;
    char *path = data;
    char *dir = path + strlen(path) + 1;
    char *item = dir + strlen(dir) + 1;
    for (int i = 0; i < ac + ec; i++) {
        args[i + (i >= ac)] = item; // NULL between argv and envp
        item += strlen(item) + 1;
    }

    posix_spawn_file_actions_t act;
    posix_spawnattr_t attr;
    int rc = posix_spawn_file_actions_init(&act);
    if (rc != 0) goto free_args;
    rc = posix_spawnattr_init(&attr);
    if (rc != 0) goto free_actions;

    sigset_t mask;
    sigemptyset(&mask);
    rc = posix_spawnattr_setsigmask(&attr, &mask);
    if (rc != 0) goto done;
    rc = posix_spawnattr_setflags(&attr, POSIX_SPAWN_SETSID |
        POSIX_SPAWN_SETSIGMASK | POSIX_SPAWN_CLOEXEC_DEFAULT);
    if (rc != 0) goto done;
    if ((rc = posix_spawn_file_actions_adddup2(&act, in, 0))) goto done;
    if ((rc = posix_spawn_file_actions_adddup2(&act, out, 1))) goto done;
    if ((rc = posix_spawn_file_actions_adddup2(&act, err, 2))) goto done;
#if __MAC_OS_X_VERSION_MIN_REQUIRED >= 260000
    rc = posix_spawn_file_actions_addchdir(&act, dir);
#else
    // Go still supports systems predating the POSIX.1-2024 name.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    rc = posix_spawn_file_actions_addchdir_np(&act, dir);
#pragma clang diagnostic pop
#endif
    if (rc == 0) rc = posix_spawn(pid, path, &act, &attr, args, args + ac + 1);
done:
    posix_spawnattr_destroy(&attr);
free_actions:
    posix_spawn_file_actions_destroy(&act);
free_args:
    free(args);
    return rc;
}
*/
import "C"

import (
	"os"
	"os/exec"
	"runtime"
	"strings"
	"syscall"
	"unsafe"
)

// Only descriptor-based local commands use this path. The original server
// owns the wait4 call, timeout, session meter, group cleanup and watchdog.
func init() { nativeSpawn = spawnDarwin }

func spawnDarwin(cmd *exec.Cmd, files []*os.File) (int, error) {
	if len(files) != 3 || len(cmd.Args) == 0 {
		return 0, syscall.EINVAL
	}
	env := cmd.Environ()
	var data []byte
	for _, entries := range [][]string{{cmd.Path, cmd.Dir}, cmd.Args, env} {
		for _, v := range entries {
			if strings.IndexByte(v, 0) >= 0 {
				return 0, syscall.EINVAL
			}
			data = append(data, v...)
			data = append(data, 0)
		}
	}
	var pid C.pid_t
	rc := C.startAttached((*C.char)(unsafe.Pointer(&data[0])), C.int(len(cmd.Args)), C.int(len(env)),
		C.int(files[0].Fd()), C.int(files[1].Fd()), C.int(files[2].Fd()), &pid)
	runtime.KeepAlive(files)
	if rc != 0 {
		return 0, syscall.Errno(rc)
	}
	return int(pid), nil
}
