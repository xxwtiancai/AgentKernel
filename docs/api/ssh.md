# SSH delivery to a paired inbox

The `agentkernel-scheduler/ssh` entry uses the host's OpenSSH client at `/usr/bin/ssh`. The application supplies the account, IPv4 address, pinned host file, identity file and paired [environment](placement.md). It owns both files. Keep the profile and the current authorization outside the message.

## Submit or recover

1. Record `trackRemote(operation)` before sending the payload. Verify that `selectEnvironment` selected the intended instance and pair generation.
2. Call `connectSsh(endpoint, current)`. The synchronous callback returns the authenticated `RemoteAuthority` for the current operation and connection. The client checks it before sending and after receiving.
3. Call `await client.submit(operation, input)` with at most 512 KiB of bytes. Use a versioned reference for larger inputs. The entire encoded request must fit in 1 MiB.
4. If the result is `unknown`, reconnect to the same instance. Use `await client.inspect(operation)` with the original operation. The receiver can advance the connection generation. Never resubmit solely because a response was lost.
5. Pass a returned observation to `reconcileRemote`. Only a completed report with the matching output digest carries the result. A missing task or an unconfirmed attempt provides no permission to start another worker.

The client sends only the fixed command name `agentkernel-inbox-v1`. It sends task data as canonical JSON on standard input. It uses strict host-key checking and disables forwarding and interactive authentication. The host must provide a dedicated key, a trusted known-hosts file and a non-root account. The transport timeout defaults to 30 seconds and cannot exceed it.

## Receive

Install a [forced command](https://man.openbsd.org/sshd_config#ForceCommand) under an isolated account. Require public-key authentication. Disable forwarding, startup hooks and PTY allocation. Derive the permitted operation and generation from trusted server-side policy. Open the [remote inbox](remote.md) against that authority. Call `await serveSshRequest(packet, inbox, authority, execute)` with one bounded UTF-8 request. Write the returned string to standard output. The trusted executor receives `(input, task, markStarted)` and returns the verified result bytes. Call `markStarted()` only after confirming the worker started. The host enforces its resource, filesystem and network policies separately.

If delivery stopped between durable acceptance and the first claim, an authorized retransmission of the same operation and bytes can acquire that first claim. The receiver checks the generation at acceptance, claim and inspection. An authorized inspection fences older connections even before a task exists. A previous claim blocks a second dispatch. Inspection never starts a worker.

If a newer connection inspects a live task, its original worker can still publish the verified result under the original claim. The superseded connection receives no result. Inspect on the current connection to recover the same task and bytes. Keep the original database and the independent effect log until reconciliation.

## Verification scope

The [hosted fixture](../../tests/ssh/) uses one Linux runner. It creates a private process, mount and network namespace and uses loopback only. A dedicated unprivileged account runs a fixed statement calculation inside a root-owned chroot with a private writable directory. A separate observer checks actual files, process identities, receipts and generation changes for a normal delivery and three repetitions of each interruption. These cover lost replies after commit, receiver death between acceptance and claim, and a new connection inspecting the running worker before its write. The server and its ephemeral keys disappear with the namespace. This test does not establish connectivity between two physical machines. The [hosted worker experiment](../../tests/remote/README.md) records a separate asynchronous delivery path.
