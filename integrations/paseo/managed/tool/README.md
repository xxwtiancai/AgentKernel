# Codex dynamic tool provenance

The [Actions job](../../../../.github/workflows/paseo-tool.yml) checks one
Paseo agent on an ephemeral Codex 0.180.0 thread. It does not run the
two-client B2 comparison. It uses the pinned Qwen3 4B Instruct 2507
quantization and Ollama build listed in the [baseline](../../../../docs/architecture/coordination/evidence/baselines.md).

## What counts as a result

1. Verify the package, client version, original host source and the
   input forwarding patch. Run the meter and judge corruption tests.
2. Start the daemon in a loopback-only network namespace. First send
   one input to an HTTP listener that refuses every request. Demand
   an isolated thread, the original input ID and a failed turn.
   This control does not invoke a model.
3. Verify the pinned model and layer hashes. Run the local endpoint in
   another loopback-only namespace without credentials. Only the
   standalone reporting function is available to the model. A thread
   without an affirmative isolation response cannot receive work.
4. Keep two business tasks outstanding. Send one input per turn on the
   same thread. Capture the host batch, actual provider process, native
   user item, request number, dynamic tool call and independent usage.
   Compare individual input, response and artifact digests. Multiple
   inputs or missing IDs cannot establish provenance.
5. Reopen the application database before settlement. Reject swapping
   the two reports and check that replay does not settle twice. The
   controller settles the second task first. This does not establish
   concurrent provider turns, independent human approval or durable
   restoration of an ephemeral provider thread.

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
