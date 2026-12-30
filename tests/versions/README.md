# Two installed SQLite host stores

The [version job](../../.github/workflows/versions.yml) installs the private Node package from [810b835](https://github.com/xxwtiancai/AgentKernel/tree/810b835e5de3c00b555e66cdce1ff56e5c55d2c2) and the candidate in separate, empty consumer directories. The pinned package must match the G5.15 archive digest. Each process verifies the resolved SDK path. The two SDKs only share a host database and the order receiver's records.

Run the workflow on the development branch. Review `controls.tap` before `roundtrip.tap`. The first test rejects damaged observations. The next four trials include a normal handback and three independent process deaths at **each** conversion. Faults trigger on the database row update before commit. Each marker records the actual revision and the killed process ID. A new committed read must match the entire prior backup before retrying.

The previous consumer opens an invoice and asks for a currency. The candidate takes responsibility for the pending question, records the reply and schedules continuation. Rollback returns that updated state to the previous package. The first process remains open to test stale-handle rejection. A fresh process completes the invoice using the original task and answer. The candidate reads back the final state independently.

The test supervisor serializes writer authority and waits for every receiver process to exit before converting. In each trial, compare `calls.jsonl` with `confirmed.jsonl`, both mailbox messages, the invoice file, process versions and the database. A missing observation fails the trial.

This covers the SQLite host-domain portion of F10 and M20.5 with synthetic order data, a large string ID and a Unicode question ID. Both readers support the schema-2 event format. The job does not exercise live platform handback, pooled resources, other stores, a released binary, real accounts, human approval or model inference.
