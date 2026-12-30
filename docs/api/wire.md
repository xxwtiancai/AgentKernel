# Coordination event format v2

`agentkernel-scheduler/v2` exports `canonical(value)` and `decodeEvent(value)`.
The event version is independent of the database format and npm version.
Hosts must agree on schema 2 before sending managed events. The v1
`agentkernel-scheduler/coordination` entry retains its own contract.

## Canonical JSON

`canonical` returns a compact JSON string. Encode that string as UTF-8
without a byte order mark for transport. Compare complete canonical payloads
inside the authenticated operation's scope. Equal text alone cannot identify an operation.

- Sort object keys recursively by UTF-16 code unit. Numeric-looking keys are strings.
  Preserve array order, explicit `null`, and Unicode spelling. Reject unpaired surrogates.
- Use ECMAScript JSON spelling for strings and finite binary64 numbers.
  Both signs of zero encode as `0`. Integers must be in the range
  `-9007199254740991` through `9007199254740991`. Use strings for identifiers.
- Use dense arrays and plain objects with enumerable string data keys.
  The encoder rejects cycles, getters, extra array properties, symbols,
  `undefined`, `bigint`, functions, and class instances with a `TypeError`.

For example, `canonical({ z: null, a: ["🌲", 3] })` returns
`{"a":["🌲",3],"z":null}`.

## Managed events

`decodeEvent` validates a parsed data object and returns a detached copy.
Transport readers must reject duplicate JSON keys and out-of-range numeric
tokens before parsing could discard them. The decoder cannot recover lost input.

The required fields are `schema` with numeric value `2`, nonblank string
fields `scope`, `id`, and `actor`, and the tagged `fact` object.
The host authenticates the actor and verifies authority independently.
All time values ending in `Ms` use nonnegative integer milliseconds since
the Unix epoch. The driver supplies `nowMs` separately.

```json
{"actor":"@host","fact":{"kind":"tick"},"id":"9007199254740993","schema":2,"scope":"工作区🌲"}
```

This sample tests encoding. Only the authenticated host may drive a tick.
The [event type](../../packages/agentkernel/domain.d.ts) defines each fact.
A managed report requires both an attempt and a grant. Host admission with
`admit` belongs to v1. Unknown fields, versions, tags, and missing required
values raise `TypeError`. Reject the write and retain pending work for a compatible reader.

The [wire examples](../../tests/sdk/v2-wire.test.mjs) contain the G1
positive and rejection cases. Other language bindings require their own
installation and replay checks.
