import assert from "node:assert/strict";
import test from "node:test";
import { connect } from "./client.mjs";

test("The isolated test transport preserves bind parameters, SQLSTATE and transaction lifetime", async t => {
  const client = await connect();
  t.after(() => client.end());
  const body = "review ' text $2; \\ \n 暂停";
  const { rows: [record] } = await client.query("SELECT $1::text AS body, $2::int AS n, pg_backend_pid() AS pid", [body, 42]);
  assert.equal(record.body, body);
  assert.equal(record.n, 42);
  await client.query("BEGIN");
  await client.query("CREATE TEMP TABLE staged (id int)");
  await assert.rejects(client.query("SELECT 10 / $1::int", [0]), { code: "22012" });
  await client.query("ROLLBACK");
  const { rows: [after] } = await client.query("SELECT pg_backend_pid() AS pid, to_regclass('staged') AS missing");
  assert.equal(after.pid, record.pid);
  assert.equal(after.missing, null);
});
