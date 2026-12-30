import assert from "node:assert/strict";

function key(value) {
  assert.ok(typeof value === "string" && value.trim());
  return value;
}

function fresh(keys, value) {
  assert.ok(!keys.has(key(value)), "Repeated execution identity");
  keys.add(value);
  return keys.size;
}

export function normalize(records) {
  assert.ok(Array.isArray(records) && records.length > 0);
  const actions = new Set();
  const grants = new Set();
  const attempts = new Map();
  const current = new Map();
  const sent = new Map();
  const answers = new Set();
  const results = new Set();

  function active(attempt) {
    const run = attempts.get(key(attempt));
    assert.ok(run && current.get(run.task) === attempt, "Unrelated or superseded execution");
    return run;
  }

  function observe(mail, target, route, resumed) {
    key(mail.id);
    key(mail.from);
    assert.equal(mail.to, target);
    assert.equal(mail.delivery, "pending");
    assert.equal(typeof mail.body, "string");
    const previous = sent.get(mail.id);
    if (previous) {
      const moved = mail.kind === "question" && mail.followOwner && previous.mail.to !== target;
      assert.ok(moved || (previous.route === "steer" && route === "queue"), "Duplicate message");
      assert.deepEqual(mail, { ...previous.mail, to: target });
    }
    sent.set(mail.id, { mail, route });
    if (mail.kind === "note") return mail;
    const run = active(mail.attempt);
    assert.equal(mail.task, run.task);
    const observed = { ...mail, attempt: run.index };
    if (mail.kind === "answer") {
      assert.equal(mail.attempt, resumed);
      const asked = sent.get(key(mail.replyTo))?.mail;
      assert.equal(asked?.kind, "question");
      assert.equal(asked.attempt, mail.attempt);
      assert.equal(asked.from, target);
      assert.equal(asked.to, mail.from);
      fresh(answers, mail.replyTo);
      const { artifact } = JSON.parse(run.input);
      assert.equal(JSON.parse(mail.body).artifact, key(artifact));
    } else {
      assert.ok(mail.kind === "question" || mail.kind === "result");
      assert.equal(mail.from, run.target);
      if (mail.kind === "result") observed.id = fresh(results, mail.attempt);
    }
    return observed;
  }

  return records.map(row => {
    const id = fresh(actions, row.id);
    const target = key(row.target);
    if (row.kind === "deliver") {
      assert.ok(["queue", "steer", "wake"].includes(row.route));
      assert.equal(row.message, row.mail.id);
      const mail = observe(row.mail, target, row.route);
      return { ...row, id, message: mail.id, mail };
    }
    if (row.kind === "cancel") {
      const run = active(row.attempt);
      assert.equal(run.target, target);
      return { ...row, id, attempt: run.index };
    }
    assert.ok(row.kind === "start" || row.kind === "resume");
    const task = key(row.task);
    const grant = fresh(grants, row.grant);
    assert.equal(typeof row.input, "string");
    assert.deepEqual(row.messageIds, row.messages.map(m => m.id));
    const resume = row.kind === "resume";
    const messages = row.messages.map(m => observe(m, target, row.kind, resume ? row.attempt : undefined));
    const notice = !resume && messages.length === 1 && messages[0].kind === "result";
    if (notice) {
      assert.equal(row.input, messages[0].body);
      assert.ok(!current.has(task));
    }
    if (!resume) {
      assert.ok(!attempts.has(key(row.attempt)), "An attempt cannot start twice");
      attempts.set(row.attempt, { index: attempts.size + 1, task, target, input: row.input });
      current.set(task, row.attempt);
    }
    const run = active(row.attempt);
    assert.equal(run.task, task);
    assert.equal(run.target, target);
    assert.equal(run.input, row.input);
    return { ...row, id, task: notice ? messages[0].id : task, grant, attempt: run.index,
      messages, messageIds: messages.map(m => m.id) };
  });
}
