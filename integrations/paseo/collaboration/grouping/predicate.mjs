const prompts = ["/compact", " /review tests", "What changed?", "/tmp/build.log", "/", "see /compact"];
const agent = { kind: "agent-message", agentId: "sender" };
const change = { provider: "next" };
const cells = [
  [null, undefined, "110000", "110000"],
  [null, change,    "111111", "111111"],
  [undefined, undefined, "110000", "110000"],
  [undefined, change,    "111111", "111111"],
  [agent, undefined, "000000", "110000"],
  [agent, change,    "111111", "111111"],
].flatMap(([source, providerSwitch, old, fixed]) => prompts.map((prompt, i) => ({
  entry: { source, providerSwitch, prompt }, before: old[i] === "1", after: fixed[i] === "1",
})));

function command(text) {
  const [name] = text.trim().split(/\s/u, 1);
  return name.startsWith("/") && name.length > 1 && !name.slice(1).includes("/");
}

function unwrap(raw, kind) {
  if (typeof raw !== "string" || raw.length > 4096) throw new TypeError("Invalid response");
  const text = raw.trim();
  const block = /^\x60{3}([a-z]*)[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}$/i.exec(text);
  if (!block) return text;
  if (block[1] && !(kind === "review" ? /^json$/i : /^(?:ts|typescript|js|javascript)$/i).test(block[1])) {
    throw new TypeError("Invalid language");
  }
  return block[2].trim();
}

export function proposal(raw) {
  const line = unwrap(raw, "patch");
  const body = /^return\b[ \t]*(.+?);?$/u.exec(line)?.[1];
  if (!body || body.length > 300) throw new TypeError("Expected one return statement");
  const tokens = body.match(/entry\.(?:source|providerSwitch)\b|isCommand\s*\(\s*entry\.prompt\s*\)|Boolean\b|&&|\|\||\S/gu);
  let cursor = 0;
  function atom() {
    const token = tokens[cursor++];
    if (token === "entry.source") return entry => entry.source;
    if (token === "entry.providerSwitch") return entry => entry.providerSwitch;
    if (token?.startsWith("isCommand")) return entry => command(entry.prompt);
    if (token === "!") {
      const operand = atom();
      return entry => !operand(entry);
    }
    if (token === "(" || (token === "Boolean" && tokens[cursor++] === "(")) {
      const operand = or();
      if (tokens[cursor++] !== ")") throw new TypeError("Missing closing parenthesis");
      return token === "(" ? operand : entry => Boolean(operand(entry));
    }
    throw new TypeError("Invalid operand");
  }
  function and() {
    let expression = atom();
    while (tokens[cursor] === "&&") {
      cursor++;
      const left = expression, right = atom();
      expression = entry => left(entry) && right(entry);
    }
    return expression;
  }
  function or() {
    let expression = and();
    while (tokens[cursor] === "||") {
      cursor++;
      const left = expression, right = and();
      expression = entry => left(entry) || right(entry);
    }
    return expression;
  }
  const separate = or();
  if (cursor !== tokens.length) throw new TypeError("Unexpected token");
  return { line, separate };
}

function regression(raw) {
  const text = unwrap(raw, "review");
  const item = JSON.parse(text);
  const keys = [...text.matchAll(/"(?:[^"\\]|\\.)*"\s*(:?)/gu)].filter(match => match[1]);
  if (keys.length !== 3 || Object.keys(item).length !== 3 || item.sender !== "agent" ||
      item.groups !== 2 || !Array.isArray(item.messages) || item.messages.length !== 2 ||
      !item.messages.every(body => typeof body === "string" && body.trim() && body.length <= 256) ||
      !command(item.messages[0]) || command(item.messages[1])) throw new TypeError("Invalid pair");
  return item.messages.map(prompt => ({ source: agent, providerSwitch: undefined, prompt }));
}

export function assess(original) {
  const baseline = proposal(original).separate;
  if (!cells.every(({ entry, before }) => baseline(entry) === before)) {
    throw new Error("Wrong Paseo baseline");
  }
  return (patchText, reviewText) => {
    const result = { passed: false, checks: cells.length, correct: 0, patchPassed: false, reviewPassed: false };
    let separate;
    try {
      ({ separate } = proposal(patchText));
      for (const { entry, after } of cells) {
        const value = separate(entry);
        if (typeof value !== "boolean") throw new TypeError("Non-boolean decision");
        if (value === after) result.correct++;
      }
      result.patchPassed = result.correct === result.checks;
    } catch {
      return { ...result, error: "invalid_return" };
    }
    try {
      const pair = regression(reviewText);
      result.originalGroups = pair.some(baseline) ? 2 : 1;
      result.proposedGroups = pair.some(separate) ? 2 : 1;
      result.reviewPassed = result.originalGroups === 1 && result.proposedGroups === 2;
    } catch {
      return { ...result, error: "invalid_regression" };
    }
    result.passed = result.patchPassed && result.reviewPassed;
    return result;
  };
}
