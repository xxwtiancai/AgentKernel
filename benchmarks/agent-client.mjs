// Only the local command runner is loaded. No chat session or provider is used.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [name, source, role] = process.argv.slice(2);
if (!['pi', 'qwen'].includes(name) || !['holder', 'waiter'].includes(role)) {
  throw new Error('Unexpected test role');
}
const runner = await import(pathToFileURL(source));
async function invoke(command) {
  const signal = AbortSignal.timeout(20000);
  if (name === 'pi') {
    const chunks = [];
    const local = runner.createLocalBashOperations();
    const result = await local.exec(command, process.cwd(), {
      onData: b => chunks.push(b), timeout: 20, signal,
    });
    return { code: result.exitCode, output: Buffer.concat(chunks).toString() };
  }
  const task = await runner.ShellExecutionService.execute(
    command, process.cwd(), () => {}, signal, false, {},
  );
  const result = await task.result;
  if (result.error || result.aborted || result.promoted) throw new Error('Unexpected shell result');
  return { code: result.exitCode, output: result.output };
}

const doctor = await invoke('ak doctor --json');
if (doctor.code !== 0) throw new Error('Client preflight failed');
const check = JSON.parse(doctor.output);
writeFileSync(role + '.pool', JSON.stringify([check.pool.pool_id, check.pool.pid, check.pool.pool_started_ms]));

// The waiter runs this while another client is holding an unrelated lock.
if (check.pool.pool_version === 'akpool-v1') {
  const command = `ak run --trust-pool --project sample --session ${name} --group-by=session --interactive --transport=attached -- /bin/echo ${name}`;
  const response = await invoke(command);
  if (response.code !== 0 || response.output.trim() !== name) {
    throw new Error('Attached session did not return its expected output');
  }
}

const payload = role === 'holder'
  ? 'echo ready > ready && while [ ! -f release ]; do sleep 0.05; done && echo completed'
  : 'echo unexpected > overlap';
// All interpolated tokens are from the two fixed enumerations above.
const request = `ak run --trust-pool --session ${name} --project sample --lock shared --id-file ${role}.id --timeout 15s -- /bin/sh -c '${payload}'`;
const result = await invoke(request);
const expected = role === 'holder' ? 0 : 130;
if (result.code !== expected || (role === 'holder' && result.output.trim() !== 'completed')) {
  throw new Error(`Unexpected ${name} ${role} exit ${result.code}`);
}
console.log(JSON.stringify({ name, role, code: result.code }));
