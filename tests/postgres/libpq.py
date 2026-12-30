"""Test transport only. One process holds one PostgreSQL connection until EOF."""
import ctypes as c
import ctypes.util
import json
import os
import sys

if os.environ.get("GITHUB_ACTIONS") != "true" or not os.environ["PGHOST"].startswith("/"):
    raise RuntimeError("Use the isolated Actions server socket")

lib = c.CDLL(ctypes.util.find_library("pq"))
ptr, text, num = c.c_void_p, c.c_char_p, c.c_int


def bind(name, result, *args):
    function = getattr(lib, "PQ" + name)
    function.argtypes = list(args)
    function.restype = result
    return function


connect = bind("connectdb", ptr, text)
status = bind("status", num, ptr)
query = bind("execParams", ptr, ptr, text, num, ptr, c.POINTER(text), ptr, ptr, num)
result_status = bind("resultStatus", num, ptr)
field = bind("resultErrorField", text, ptr, num)
columns = bind("nfields", num, ptr)
count = bind("ntuples", num, ptr)
name = bind("fname", text, ptr, num)
oid = bind("ftype", c.c_uint, ptr, num)
is_null = bind("getisnull", num, ptr, num, num)
get = bind("getvalue", text, ptr, num, num)
clear = bind("clear", None, ptr)
finish = bind("finish", None, ptr)


def value(row, i, j):
    if is_null(row, i, j):
        return None
    raw = get(row, i, j).decode()
    kind = oid(row, j)
    if kind == 16:
        return raw == "t"
    if kind in (21, 23):
        return int(raw)
    if kind in (114, 3802):
        return json.loads(raw)
    return raw


def run(conn, sql, params):
    args = (text * len(params))(*(None if v is None else str(v).encode() for v in params))
    result = query(conn, sql.encode(), len(args), None, args, None, None, 0)
    if not result:
        raise RuntimeError("PostgreSQL connection lost")
    try:
        if result_status(result) not in (1, 2):
            return {"error": (field(result, ord("C")) or b"unknown").decode(),
                    "message": (field(result, ord("M")) or b"statement failed").decode()}
        fields = [name(result, j).decode() for j in range(columns(result))]
        return {"rows": [{key: value(result, i, j) for j, key in enumerate(fields)}
                         for i in range(count(result))]}
    finally:
        clear(result)


db = connect(b"connect_timeout=5 options='-c statement_timeout=10000 -c lock_timeout=5000'")
try:
    if not db or status(db):
        raise RuntimeError("PostgreSQL connection failed")
    for line in sys.stdin:
        print(json.dumps(run(db, **json.loads(line))), flush=True)
finally:
    if db:
        finish(db)
