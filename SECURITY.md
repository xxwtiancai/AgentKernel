# Security policy

## Reporting a vulnerability

Use the repository's private **Security → Report a vulnerability** form when
available. If private reporting is not enabled, ask the maintainer for a
private channel without posting exploit details. Do not attach raw commands,
environment dumps, home paths, source, or the Ripsaw journal. A synthetic
reproduction, affected versions and impact are usually sufficient.

The initial development line targets macOS and Linux with stock Ripsaw
v0.5.7. There is no supported release branch or guaranteed response time yet.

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
  install either binary setuid or setgid. Update only when the pool is empty.
- This is cooperative scheduling. Clients can forge names, flags and environment
  markers. The admission policy cannot constrain unwrapped or hostile programs.
  A worker count, memory estimate or job label is not an isolation mechanism.

## Data and recovery

The service receives environment variables, working directory, file descriptors
and an encoded argument vector. Encoding preserves argument boundaries and
keeps target arguments out of the stock command journal. It provides **no
confidentiality** from processes that can access the environment, service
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
