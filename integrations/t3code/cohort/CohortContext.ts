import * as Context from "effect/Context";
import type { Stamp } from "./ak-consumer/adapter.mjs";

export const CurrentQuestion = Context.Reference<{ command: string; stamp: Stamp } | undefined>(
  "ak/t3/delegated-question",
  { defaultValue: () => undefined },
);
