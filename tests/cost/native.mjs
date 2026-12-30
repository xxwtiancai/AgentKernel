import { implement, review } from "./business.mjs";

export async function run(input) {
  return review(await implement(input));
}
