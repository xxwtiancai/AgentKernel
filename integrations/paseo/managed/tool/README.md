# Codex dynamic tool provenance

The [Actions job](../../../../.github/workflows/paseo-tool.yml) checks one
Paseo agent on an ephemeral Codex 0.180.0 thread. It does not run the
two-client B2 comparison. It uses the pinned Qwen3 4B Instruct 2507
quantization and Ollama build listed in the [baseline](../../../../docs/architecture/coordination/evidence/baselines.md).

## What counts as a result

1. Verify the package, client version, original host source and the
   input forwarding patch. Run the meter and judge corruption tests.
2. Start a daemon in a loopback-only network namespace. Two different
   accounts submit the same text and business key. Verify that the two
   native message IDs differ. Refuse a second sender's replay before
   and after native deduplication. Revoke one account. Demand exactly
   two failed turns at the denial listener. In three fresh homes also
   interrupt the process after durable enqueue and wait for the original
   queue to reach the listener without any client resubmission.
3. Verify the pinned model and layer hashes. Run the local endpoint in
   another loopback-only namespace without credentials. Only the
   standalone reporting function is available to the model. A thread
   without an affirmative isolation response cannot receive work.
4. Keep two business tasks outstanding and insert an unrelated
   conversation between their turns. Capture the host batch, actual provider process, native
   user item, request number, dynamic tool call and independent usage.
   Compare individual input, response and artifact digests. Multiple
   inputs or missing IDs cannot establish provenance.
5. Reject altered references, grants, callbacks and generations.
   Interrupt the daemon before collection. Recover the original accounts
   using their device credentials. Collect the second report and confirm
   its notification. After an authorized handoff, collect the first report
   and interrupt the daemon before notifying the new owner. Check both
   device receipts and the application database. Reload the plugin and
   verify that a new installation cannot inherit previous callbacks.
   Each trial has separate daemon data, device keys and a fresh namespace.

These are sequential provider turns on one thread. The two business
delegations are outstanding at the same time. The trials do not establish
concurrent provider turns, human approval or restoration of an ephemeral
provider thread. The application supplies the transfer authority.

Missing measurements, timeouts, tool refusal and wrong answers remain
distinct failures. The controller records only the synthetic task
identities, timing, counts and digests. The run does not authorize
ordinary shell tools or expose the observer as a production endpoint.
The [first run](https://github.com/xxwtiancai/AgentKernel/actions/runs/52802748289)
loaded the model manifest but timed out before the metering listener saw
a request. The manifest alone cannot establish inference.

The [denial control](https://github.com/xxwtiancai/AgentKernel/actions/runs/52805351502)
observed RPC error -32600 before any HTTP request. Paseo ordinarily sets
a working directory on every turn. Codex resolves it to a request for
default environments, which this thread cannot acquire. For this worker
the thread already owns the model and the entire environment selection.
Only the thread, input and client message ID travel on each turn.

The [first two responses](https://github.com/xxwtiancai/AgentKernel/actions/runs/52806255569)
included a wrong answer. Subsequent trials kept the same lists and
expected answers, labelled each list separately and clarified when to
use the tool. The [authenticated run](https://github.com/xxwtiancai/AgentKernel/actions/runs/52809585502)
correctly answered both reviews. Subsequent fault tests have separate
receipts in the [evidence log](../../../../docs/architecture/coordination/evidence/v2/README.md).
