"""Canonical JSON and strict schema-2 events shared with the JavaScript SDK."""

from __future__ import annotations

import json
import math
from decimal import Decimal, InvalidOperation
from typing import Any

_MAX = 2**53 - 1


def _quote(value: str) -> str:
    try:
        value.encode("utf-8")
    except UnicodeEncodeError as error:
        raise TypeError("Unpaired surrogate") from error
    return json.dumps(value, ensure_ascii=False)


def canonical(value: Any) -> str:
    """Return compact UTF-8-safe JSON with ECMAScript numeric and key ordering."""
    active: set[int] = set()

    def encode(item: Any) -> str:
        if type(item) is str:
            return _quote(item)
        if item is None or type(item) is bool:
            return json.dumps(item)
        if type(item) in (int, float):
            if abs(item) > _MAX or not math.isfinite(item):
                raise TypeError("Number outside the JSON wire range")
            if type(item) is int or item.is_integer():
                return str(int(item))
            mantissa, separator, exponent = repr(item).partition("e")
            if not separator:
                return mantissa
            if int(exponent) < -6:
                return mantissa + "e" + str(int(exponent))
            return format(Decimal(repr(item)), "f")
        if type(item) not in (list, dict) or id(item) in active:
            raise TypeError("Expected acyclic plain JSON data")
        active.add(id(item))
        try:
            if type(item) is list:
                return "[" + ",".join(encode(child) for child in item) + "]"
            if any(type(key) is not str for key in item):
                raise TypeError("Expected string keys")
            keys = sorted(item, key=lambda key: key.encode("utf-16-be", "surrogatepass"))
            return "{" + ",".join(_quote(key) + ":" + encode(item[key]) for key in keys) + "}"
        finally:
            active.remove(id(item))

    return encode(value)


def identifier(value: Any) -> str:
    if type(value) is not str or not value.strip(" \t\n\v\f\r\u00a0\u1680\u2000\u2001\u2002\u2003"
                                               "\u2004\u2005\u2006\u2007\u2008\u2009\u200a"
                                               "\u2028\u2029\u202f\u205f\u3000\ufeff"):
        raise TypeError("Expected a nonblank identifier")
    _quote(value)
    return value


def _text(value: Any) -> None:
    if type(value) is not str:
        raise TypeError("Expected text")


def _count(value: Any) -> None:
    if type(value) is not int or value < 0 or value > _MAX:
        raise TypeError("Expected a nonnegative safe integer")


def _shape(**fields: Any):
    required = {name for name in fields if not name.endswith("?")}
    checks = {name.rstrip("?"): check for name, check in fields.items()}

    def check(row: Any) -> None:
        if type(row) is not dict or not required <= row.keys() <= checks.keys():
            raise TypeError("Missing or unknown field")
        for name, value in row.items():
            rule = checks[name]
            if isinstance(rule, list):
                if type(value) is not list:
                    raise TypeError("Expected a list")
                for item in value:
                    rule[0](item)
            else:
                rule(value)

    return check


def _one(*choices: Any):
    def check(value: Any) -> None:
        if not any(type(value) is type(choice) and value == choice for choice in choices):
            raise TypeError("Unsupported value")
    return check


def _tagged(**variants: dict[str, Any]):
    checks = {tag: _shape(kind=identifier, **fields) for tag, fields in variants.items()}

    def check(value: Any) -> None:
        if type(value) is not dict or type(value.get("kind")) is not str or value["kind"] not in checks:
            raise TypeError("Unknown action")
        checks[value["kind"]](value)

    return check


_key = identifier
_control = dict(task=_key, epoch=_count)
_turn = dict(attempt=_key, grant=_key)
_question = {"id": _key, "to": _key, "body": _text, "followOwner?": _one(True, False)}
_address = {**_question, "from": _key, "task": _key, "attempt": _key}
_mail = _tagged(
    note={"id": _key, "from": _key, "to": _key, "body": _text},
    question=_address, answer={**_address, "replyTo": _key},
)
_job = dict(to=_key, input=_text, after=[_key])
_requirement = _shape(task=_key, condition=_one("verdict", "approved"), version=_key)
_call = _shape(task=_key, attempt=_key, grant=_key, version=_key, invocation=_key, target=_key,
               resource=_key, action=_key, paramsDigest=_key)
_fact = _tagged(
    approval=dict(command=_tagged(
        request=dict(id=_key, call=_call, to=_key, requested=_one("once", "session", "permanent"), untilMs=_count),
        allow=dict(id=_key, untilMs=_count), deny=dict(id=_key), withdraw=dict(id=_key),
        expire=dict(id=_key), consume=dict(id=_key, call=_call))),
    broadcast=dict(id=_key, body=_text, freeze=_one("submit", "delivery"), priority=_one("urgent", "high", "normal"),
                   audience=_tagged(members=dict(members=[_key]), role=dict(role=_key), team={})),
    inbox=dict(operation=_one("read", "confirm", "quarantine", "restore"), revision=_count, messages=[_key]),
    subscribe=dict(id=_key, source=_key, mode=_one("once", "continuous"),
                   outcomes=[_one("succeeded", "failed", "cancelled")], limit=_count),
    unsubscribe=dict(id=_key),
    submit={**_job, "task": _key, "lane": _key, "version?": _key, "displayParent?": _key,
            "requires?": [_requirement]},
    dependencies={**_control, "version": _key, "revision": _count, "add": [_key], "remove": [_key]},
    post=dict(mail=_mail),
    park={**_turn, "open": [_tagged(question=_question, task=dict(id=_key, **_job))],
          "waitFor": [_shape(kind=_one("question", "task"), id=_key)]},
    release=dict(grant=_key), redeliver=dict(action=_key, validUntilMs=_count),
    report={**_turn, "result": _text, "outcome": _one("succeeded", "failed")}, stopped=_turn,
    receipt={"action": _key, "evidence": _one("accepted", "rejected", "unknown", "stopped"),
             "sendGeneration?": _count, "session?": _key, "run?": _key},
    handoff=dict(to=_key, **_control), retry={**_control, "notBeforeMs?": _count}, stop=_control,
    tick={}, gate=dict(id=_key, to=_key, **_control), resolve=dict(id=_key, body=_text),
    hold=dict(id=_key, **_control), unhold=dict(id=_key, **_control),
    verdict=dict(task=_key, version=_key, decision=_one("approve", "reject"), **_turn),
)
_event = _shape(schema=_one(2), id=_key, actor=_key, scope=_key, fact=_fact)


def decode_event(value: Any) -> dict[str, Any]:
    """Validate and detach a schema-2 event without authorizing or applying it."""
    result = json.loads(canonical(value))
    _event(result)
    fact = result["fact"]
    if fact["kind"] == "dependencies":
        changed = fact["add"] + fact["remove"]
        if not changed or len(set(changed)) != len(changed):
            raise TypeError("Expected a nonempty disjoint dependency change")
    return result


def read_event(source: str | bytes) -> dict[str, Any]:
    """Reject duplicate keys and unsafe numeric tokens before event validation."""
    def pairs(entries):
        row = dict(entries)
        if len(row) != len(entries):
            raise ValueError("Duplicate JSON key")
        return row

    def number(token):
        try:
            value = Decimal(token)
        except InvalidOperation as error:
            raise ValueError("Invalid event number") from error
        if not value.is_finite() or not 0 <= value <= _MAX or value != value.to_integral_value():
            raise ValueError("Expected a nonnegative safe integer")
        return int(value)

    if isinstance(source, bytes):
        source = source.decode("utf-8")
    return decode_event(json.loads(source, object_pairs_hook=pairs, parse_float=number, parse_constant=number))
