const calls = [];
let failure;

export function takeCalls() {
  failure = undefined;
  return calls.splice(0);
}

export function originalFailure() {
  return failure;
}

export async function implement(input) {
  calls.push(["implement", input]);
  try {
    return JSON.stringify(JSON.parse(input));
  } catch (error) {
    failure = error;
    throw error;
  }
}

export async function review(change) {
  calls.push(["review", change]);
  const { title } = JSON.parse(change);
  if (typeof title !== "string" || !title.trim()) {
    failure = new TypeError("The document needs a title");
    throw failure;
  }
  return title.trim();
}
