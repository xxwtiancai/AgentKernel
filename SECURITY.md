# Security policy

## Reporting a vulnerability

Use the [private vulnerability form](https://github.com/xxwtiancai/AgentKernel/security/advisories/new).
If the form is unavailable, ask the maintainer for a
private channel without posting exploit details. Do not attach raw commands,
environment dumps, home paths, source, or the Ripsaw journal. A synthetic
reproduction, affected versions and impact are usually sufficient.

The preview targets macOS and Linux with stock Ripsaw v0.5.7 or the
opt-in `akpool-v1` extension built against that release. There is no
supported release branch or guaranteed response time yet.

## Trust boundary

- Run as an ordinary user. A Ripsaw server starts the process. Only assert
  `--trust-pool` or set `AK_TRUST_POOL=1` when the server and every caller
  have equivalent filesystem, network, approval and sandbox rights. Matching
  Unix UIDs and pool fingerprints alone cannot establish this. Some known
  restricted environments are refused, but detection is incomplete.
- In a restricted agent, use its approved local execution path. Never route a
  restricted command through a more privileged server. `--direct` executes
  locally without scheduling or tool changes.
- Use trusted executable directories, a trusted working tree, a short private
  pool directory (0700), and a single pool for cooperating clients. Never
  install these binaries setuid or setgid. Update only when the pool is empty.
- This is cooperative scheduling. Clients can forge names, flags and environment
  markers. The admission policy cannot constrain unwrapped or hostile programs.
  A worker count, memory estimate or job label is not an isolation mechanism.

The optional server is built from an exact Go module checksum and a
local patch. Its build tag and protocol field detect compatibility only.
Trust the installation directory, `AK_POOL` and `AK_RIPSAW` as you would
the executable itself. Keep local interactive preference disabled unless
all clients can be trusted to request it only for short foreground work.
Changing priority or relaxing the host-idle gate cannot create CPU isolation.

## Automatic command routing

`ak auto install` is an opt-in change to the current user's agent settings.
Review the checkout before installing. The default mode uses local advisory
locks. It starts the original executable inside its existing caller boundary.
It never grants a command permission, evaluates the command as shell text,
or sends it to another process for execution. A script name like `test`
does not say what the script will do. Keep normal approval rules in place.

Keep the private installation directory and shell startup files under
your control. Absolute paths, a replaced PATH or an uncooperative program
can bypass the limit. Only opt into `AK_AUTO=pool` and `AK_TRUST_POOL=1`
when the trust requirements above are met. Do not set them globally.

## Data and recovery

The service receives environment variables, working directory, file descriptors
and an encoded argument vector. The attached protocol uses a private request
field. The stock-client route uses a temporary environment envelope. Both
preserve argument boundaries and leave target arguments out of the command
journal. This provides **no confidentiality** from processes that can
access the environment, service
memory or operating system process listings. The target sees its real argv.
Use the target's native secret-handling facilities.

Ripsaw can retain its own helper path, working directory, label, timestamps,
group fingerprints, outcome and learned resource estimates. Stock runs submitted
outside AgentKernel can include their original arguments. Protect the entire
pool directory. AgentKernel creates no separate execution journal. Optional
ID files and stable, empty advisory lock files require the same care.

A server crash can leave a process alive. A missing receipt is an unknown
outcome. Inspect side effects and original processes before retrying. Do not
delete guard files to free a resource. See [recovery procedures](docs/operations.md).
