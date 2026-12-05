#!/usr/bin/env python3
"""Generate an OpenRPC contract and a stdlib-only counter CLI."""

import json
import os
from pathlib import Path
import stat
import sys
import tempfile


PROTOCOL = "clever-girl-module/v1"
FRAME_LIMIT = 1024 * 1024


def method(name, summary, description, mutating, params):
    return {
        "name": name,
        "summary": summary,
        "description": description,
        "paramStructure": "by-name",
        "params": params,
        "errors": [
            {"code": -32092, "message": "Configuration refused"},
        ],
        "result": {
            "name": "count",
            "description": "The current counter value.",
            "schema": {"type": "integer", "minimum": 0},
        },
        "x-rex-mutating": mutating,
    }


DOCUMENT = {
    "openrpc": "1.4.1",
    "info": {
        "title": "Counter",
        "version": "1.0.0",
        "description": "Read and increment a counter stored on disk.",
    },
    "methods": [
        method("counter_get", "Get the counter", "Read the current count.", False, []),
        method(
            "counter_add",
            "Increment the counter",
            "Add a positive integer and return the new count.",
            True,
            [{
                "name": "by",
                "description": "The amount to add.",
                "required": True,
                "schema": {"type": "integer", "minimum": 1, "maximum": 1000},
            }],
        ),
    ],
}

CLI = r'''#!/usr/bin/env python3
"""Read one JSON-RPC request from stdin and return one response."""

import fcntl
import json
import os
from pathlib import Path
import sys
import tempfile


MAX_FRAME = 1024 * 1024
MAX_INTEGER = 2 ** 53 - 1
MAX_INTEGER_DIGITS = len(str(MAX_INTEGER))
DOCUMENT = Path(__file__).with_name("counter.openrpc.json")


def emit(request_id, **payload):
    print(json.dumps({"jsonrpc": "2.0", "id": request_id, **payload}, separators=(",", ":"), ensure_ascii=True), flush=True)
    return 0


def fail(request_id, code, message, **data):
    error = {"code": code, "message": message}
    if data:
        error["data"] = data
    return emit(request_id, error=error)


def integer(value):
    if type(value) is int:
        return -MAX_INTEGER <= value <= MAX_INTEGER
    return type(value) is float and value.is_integer() and -MAX_INTEGER <= value <= MAX_INTEGER


def parse_integer(token):
    # Long integer tokens are valid JSON. Keep an out-of-range value so the
    # request or parameter validator can reject it without converting it.
    if len(token.removeprefix("-")) > MAX_INTEGER_DIGITS:
        return MAX_INTEGER + 1
    return int(token)


def reject_constant(_):
    raise ValueError("invalid JSON number")


def read_count(path):
    try:
        with path.open("rb") as source:
            contents = source.read(32)
    except FileNotFoundError:
        return 0
    value = int(contents)
    if len(contents) >= 32 or not 0 <= value <= MAX_INTEGER:
        raise ValueError("invalid counter state")
    return value


def add(path, by):
    # The lock has a stable inode. Each replacement publishes a whole count.
    with path.with_name(path.name + ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        total = read_count(path) + by
        if total > MAX_INTEGER:
            raise ValueError("counter overflow")
        with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as output:
            temporary = Path(output.name)
            try:
                print(total, file=output)
                output.flush()
                os.fsync(output.fileno())
                output.close()
                os.replace(temporary, path)
            finally:
                temporary.unlink(missing_ok=True)
        return total


def param_issue(field, code):
    return {"field": field, "code": code}


def param_issues(method, params):
    if method == "counter_add":
        if not isinstance(params, dict):
            return [param_issue("by", "by_name_required")]
        unknown = [param_issue(name, "unknown") for name in sorted(params) if name != "by"]
        if "by" not in params:
            return unknown + [param_issue("by", "required")]
        if not integer(params["by"]) or not 1 <= params["by"] <= 1000:
            return unknown + [param_issue("by", "range_or_type")]
        return unknown
    if isinstance(params, dict):
        return [param_issue(name, "unknown") for name in sorted(params)]
    return [param_issue("params", "by_name_required")] if params else []


def main():
    raw = sys.stdin.buffer.read(MAX_FRAME + 1)
    frame = raw.removesuffix(b"\n")
    if len(raw) > MAX_FRAME or b"\n" in frame or b"\r" in frame:
        return fail(None, -32600, "Invalid request")
    try:
        request = json.loads(
            frame.decode("utf-8"), parse_int=parse_integer, parse_constant=reject_constant
        )
    except (UnicodeError, ValueError, RecursionError):
        return fail(None, -32700, "Parse error")
    if (
        not isinstance(request, dict)
        or request.get("jsonrpc") != "2.0"
        or not isinstance(request.get("method"), str)
        or ("params" in request and not isinstance(request["params"], (dict, list)))
    ):
        return fail(None, -32600, "Invalid request")
    if "id" not in request:
        return 2
    request_id = request["id"]
    if not isinstance(request_id, str) and not integer(request_id):
        return fail(None, -32600, "Invalid request")
    if len(sys.argv) != 1:
        return fail(request_id, -32601, "Method not found", reason="bad_selector")
    method = request["method"]
    if method not in {"rpc.discover", "counter_get", "counter_add"}:
        return fail(request_id, -32601, "Method not found")
    params = request.get("params", {})
    issues = param_issues(method, params)
    if issues:
        return fail(request_id, -32602, "Invalid params", issues=issues)
    try:
        if method == "rpc.discover":
            return emit(request_id, result=json.loads(DOCUMENT.read_text(encoding="utf-8")))
        location = os.environ.get("COUNTER_FILE")
        if not location:
            return fail(request_id, -32092, "Configuration refused", reason="missing_env")
        path = Path(location)
        count = add(path, int(params["by"])) if method == "counter_add" else read_count(path)
    except (OSError, ValueError):
        return fail(request_id, -32603, "Internal error")
    return emit(request_id, result=count)


if __name__ == "__main__":
    sys.exit(main())
'''


def request():
    raw = sys.stdin.buffer.read(FRAME_LIMIT + 1)
    frame = raw.removesuffix(b"\n")
    if len(raw) > FRAME_LIMIT or b"\n" in frame or b"\r" in frame:
        raise ValueError("expected one bounded request frame")
    value = json.loads(frame.decode("utf-8"))
    required = {"protocol", "mode", "input_id", "config_dir", "module_config"}
    if not isinstance(value, dict) or not required <= set(value) <= required | {"release"}:
        raise ValueError("invalid module request")
    if (
        value["protocol"] != PROTOCOL
        or value["mode"] not in ("generate", "check")
        or not isinstance(value["input_id"], str)
        or not value["input_id"]
        or type(value.get("release", False)) is not bool
        or not isinstance(value["config_dir"], str)
        or not Path(value["config_dir"]).is_absolute()
    ):
        raise ValueError("invalid module request")
    return value


def write_output(path, contents, mode):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as output:
        temporary = Path(output.name)
        try:
            os.fchmod(output.fileno(), mode)
            output.write(contents)
            output.flush()
            output.close()
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


def matches(path, contents, mode):
    try:
        current = path.lstat()
        return (
            stat.S_ISREG(current.st_mode)
            and stat.S_IMODE(current.st_mode) == mode
            and current.st_size == len(contents)
            and path.read_bytes() == contents
        )
    except FileNotFoundError:
        return False


def main():
    value = request()
    config = value["module_config"]
    if not isinstance(config, dict) or set(config) - {"target", "auth"}:
        raise ValueError("expected module_config.target and/or module_config.auth")
    if config.get("auth", {"env": "COUNTER_FILE"}) != {"env": "COUNTER_FILE"}:
        raise ValueError("expected module_config.auth.env to name COUNTER_FILE")
    base = Path(value["config_dir"])
    target = config.get("target", ".")
    if not isinstance(target, str) or not target or any(c in target for c in "\0\r\n"):
        raise ValueError("invalid module_config.target")
    destination = Path(os.path.abspath(base / target))
    document = destination / "counter.openrpc.json"
    executable = destination / "counter_cli.py"
    outputs = (
        (document, (json.dumps(DOCUMENT, indent=2) + "\n").encode(), 0o644),
        (executable, CLI.encode(), 0o755),
    )
    drift = []
    for path, contents, mode in outputs:
        if matches(path, contents, mode):
            continue
        if value["mode"] == "check":
            drift.append(str(path))
        else:
            destination.mkdir(parents=True, exist_ok=True)
            write_output(path, contents, mode)
    response = {
        "protocol": PROTOCOL,
        "services": [{
            "service_id": "counter",
            "openrpc_path": str(document),
            "command": str(executable),
            "argv_prefix": [],
            "env_ref_groups": [["COUNTER_FILE"]] if "auth" in config else [],
            "watch_paths": [str(Path(__file__).resolve()), str(document), str(executable)],
        }],
        "drifted_files": drift,
    }
    print(json.dumps(response, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RecursionError) as error:
        print(f"Module failed: {error}", file=sys.stderr)
        sys.exit(1)
