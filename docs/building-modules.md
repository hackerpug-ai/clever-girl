# Build a module

A module is any executable that speaks the clever-girl-module/v1 protocol over stdin and stdout. Adding one never requires changing the generator.

## Generator and module boundary

The generator starts the module as a child process. The module owns its input format,
transport, runtime, and artifact generation. Generated Lua sends JSON-RPC to the emitted
CLI with `rex.exec`. Transport bindings such as `x-http` stay in the OpenRPC document and
the network CLI interprets them. Keep service-specific logic in the service.

## The clever-girl-module/v1 protocol

Send one newline-terminated JSON object on stdin and close stdin. The request carries
`protocol`, `mode` (`generate` or `check`), `input_id`, `config_dir`, `module_config`, and
optionally `release` (default `false`). The module owns validation of `module_config`.
On success, flush one response line to stdout. Send diagnostics to stderr and exit
nonzero on a module failure.

The response has a nonempty `services[]`. Each service declares its `service_id`,
`openrpc_path`, executable `command`, `argv_prefix`, `env_ref_groups`, and `watch_paths`.
Use an empty prefix for an unbundled CLI and a unique `[service_id]` prefix when services
share a command. Every environment reference group needs at least one nonempty
variable. Optional `method_env_ref_groups` names additional groups by exact OpenRPC
method name. These are variable names. The generator resolves paths against the
configuration directory and relies on the module to report every input needed to
invalidate watch results, including the source router or document.

Generate writes the module's outputs. Check compares the expected output with disk
and returns `drifted_files`. Keep check read-only. Compilation is opt-in with
`--release` and the corresponding module configuration.

## Minimal module walkthrough

From the repository root, set `CLEVER_GIRL_ROOT` to the value of `pwd -P`, export it, and
enter a fresh temporary directory with `cd "$(mktemp -d)"` followed by `cd "$(pwd -P)"`.
Run the blocks in order in that directory with a POSIX shell. In the observed output,
`<WORK>` stands for that directory and each output block gives the command's exit status.

Copy the example and make the generator and conformance entry points available in the scratch directory.

```sh
cp "$CLEVER_GIRL_ROOT/examples/python-module/module.py" module.py
ln -s "$CLEVER_GIRL_ROOT/packages" packages
```

```text exit=0
```

Ask the module to generate the contract and executable. Set `config_dir` to the absolute project directory.

```sh
printf '{"protocol":"clever-girl-module/v1","mode":"generate","input_id":"counter","config_dir":"%s","module_config":{"auth":{"env":"COUNTER_FILE"}}}\n' "$PWD" | python3 module.py
```

```text exit=0
{"protocol":"clever-girl-module/v1","services":[{"service_id":"counter","openrpc_path":"<WORK>/counter.openrpc.json","command":"<WORK>/counter_cli.py","argv_prefix":[],"env_ref_groups":[["COUNTER_FILE"]],"watch_paths":["<WORK>/module.py","<WORK>/counter.openrpc.json","<WORK>/counter_cli.py"]}],"drifted_files":[]}
```

Send the check request. It reads the generated files and reports any drift without writing them.

```sh
printf '{"protocol":"clever-girl-module/v1","mode":"check","input_id":"counter","config_dir":"%s","module_config":{"auth":{"env":"COUNTER_FILE"}}}\n' "$PWD" | python3 module.py
```

```text exit=0
{"protocol":"clever-girl-module/v1","services":[{"service_id":"counter","openrpc_path":"<WORK>/counter.openrpc.json","command":"<WORK>/counter_cli.py","argv_prefix":[],"env_ref_groups":[["COUNTER_FILE"]],"watch_paths":["<WORK>/module.py","<WORK>/counter.openrpc.json","<WORK>/counter_cli.py"]}],"drifted_files":[]}
```

Generate the Lua actions through the same module protocol and list the resulting files.

```sh
cat > rex-codegen.toml <<'TOML'
[inputs.counter]
loader = "module"
command = ["python3", "./module.py"]
module_config.auth.env = "COUNTER_FILE"

[generates."actions.lua"]
preset = "bundle"
TOML
bun packages/rex-codegen/src/cli.ts generate >/dev/null
ls -1 "$PWD/actions.lua" "$PWD/counter.openrpc.json" "$PWD/counter_cli.py"
```

```text exit=0
<WORK>/actions.lua
<WORK>/counter.openrpc.json
<WORK>/counter_cli.py
```

Append a change to the Lua output to see the drift diagnostic. This command exits 1. The generator writes timing and process metadata to stdout, which this example discards. Run generate again to restore the Lua file.

```sh
printf '%s\n' '-- local change' >> actions.lua
bun packages/rex-codegen/src/cli.ts --check 2>&1 >/dev/null
```

```text exit=1
Lua drift: <WORK>/actions.lua
```

Discover the committed contract without setting `COUNTER_FILE`.

```sh
printf '{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}\n' | python3 counter_cli.py
```

```text exit=0
{"jsonrpc":"2.0","id":1,"result":{"openrpc":"1.4.1","info":{"title":"Counter","version":"1.0.0","description":"Read and increment a counter stored on disk."},"methods":[{"name":"counter_get","summary":"Get the counter","description":"Read the current count.","paramStructure":"by-name","params":[],"errors":[{"code":-32092,"message":"Configuration refused"}],"result":{"name":"count","description":"The current counter value.","schema":{"type":"integer","minimum":0}},"x-rex-mutating":false},{"name":"counter_add","summary":"Increment the counter","description":"Add a positive integer and return the new count.","paramStructure":"by-name","params":[{"name":"by","description":"The amount to add.","required":true,"schema":{"type":"integer","minimum":1,"maximum":1000}}],"errors":[{"code":-32092,"message":"Configuration refused"}],"result":{"name":"count","description":"The current counter value.","schema":{"type":"integer","minimum":0}},"x-rex-mutating":true}]}}
```

Add three to the counter and read the persisted value.

```sh
printf '{"jsonrpc":"2.0","id":2,"method":"counter_add","params":{"by":3}}\n' | COUNTER_FILE="$PWD/count" python3 counter_cli.py
cat count
```

```text exit=0
{"jsonrpc":"2.0","id":2,"result":3}
3
```

Send the same write as a notification. It exits 2 and emits zero bytes.

```sh
printf '{"jsonrpc":"2.0","method":"counter_add","params":{"by":3}}\n' | COUNTER_FILE="$PWD/count" python3 counter_cli.py
```

```text exit=2
```

Send an empty batch. Invalid requests return a JSON-RPC error and exit 0.

```sh
printf '[]\n' | COUNTER_FILE="$PWD/count" python3 counter_cli.py
```

```text exit=0
{"jsonrpc":"2.0","id":null,"error":{"code":-32600,"message":"Invalid request"}}
```

Send two frames in one invocation.

```sh
printf '%s\n' '{"jsonrpc":"2.0","id":3,"method":"counter_add","params":{"by":3}}' '{"jsonrpc":"2.0","id":4,"method":"counter_add","params":{"by":3}}' | COUNTER_FILE="$PWD/count" python3 counter_cli.py
```

```text exit=0
{"jsonrpc":"2.0","id":null,"error":{"code":-32600,"message":"Invalid request"}}
```

Send an increment outside the declared range.

```sh
printf '{"jsonrpc":"2.0","id":5,"method":"counter_add","params":{"by":0}}\n' | COUNTER_FILE="$PWD/count" python3 counter_cli.py
```

```text exit=0
{"jsonrpc":"2.0","id":5,"error":{"code":-32602,"message":"Invalid params","data":{"issues":[{"field":"by","code":"range_or_type"}]}}}
```

Omit the required environment variable and read the counter again. The refused calls left it at three.

```sh
printf '{"jsonrpc":"2.0","id":6,"method":"counter_add","params":{"by":3}}\n' | env -u COUNTER_FILE python3 counter_cli.py
cat count
```

```text exit=0
{"jsonrpc":"2.0","id":6,"error":{"code":-32092,"message":"Configuration refused","data":{"reason":"missing_env"}}}
3
```

Run the generator package's conformance tool against the actual emitted Python CLI.

```sh
bun packages/rex-codegen/src/conformance.ts --document counter.openrpc.json -- python3 counter_cli.py
```

```text exit=0
CONFORMANCE document=counter.openrpc.json cli=["python3","counter_cli.py"] probes=21/21 calls=0/0 undeclared=0 ok=true
```

## Complete Python module

```python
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
```

## Module CLI contract

An emitted CLI accepts a separate JSON-RPC 2.0 call after generation.

### Framing rules

- One request per process: `stdin` is read to EOF up to 1 MiB (Rex's request limit); one trailing newline is removed; the remainder must be a single JSON value with no embedded newline.
- The CLI writes exactly one newline-ended JSON-RPC 2.0 response line to `stdout` and exits `0` only after flushing it; it writes nothing else to `stdout`.
- A valid request object with no `id` member is a notification: write nothing to `stdout`, exit `2`, and send/execute nothing.
- An explicit `id: null`, an `id` that is neither a string nor a safe integer, `jsonrpc` other than `"2.0"`, `params` that are neither an object nor an array, any JSON array (batch, including `[]`), a second frame, or an oversize frame (> 1 MiB) returns a single `-32600` error object with `id: null` and exits `0` (nothing sent/executed).
- Malformed JSON, invalid UTF-8, or empty `stdin` returns a single `-32700` error object with `id: null` and exits `0` (nothing sent/executed).
- A valid `id` is echoed equal in type and value (string ids stay strings; safe integer ids stay numbers).
- `argv` must be exactly `[]` (unbundled) or `[service_id]` (bundled); any other `argv` returns `-32601` with `data.reason = "bad_selector"` and executes nothing.
- `rpc.discover` is built in, is not listed in `methods[]`, accepts `params` omitted, `[]`, or `{}` (anything else returns `-32602`), requires no credential environment variables, and returns the selected service's committed OpenRPC document.
- Any other `rpc.*` method returns `-32601` and executes nothing.

### Pinned error code table

Executed column: no = nothing was sent; yes = the service received the request and answered; unknown = it may have been received and no trustworthy answer came back.

| code | name | when | executed | Lua error |
| --- | --- | --- | --- | --- |
| `-32700` | `parse_error` | stdin is empty, is not UTF-8, or is not one JSON value. Reply id is null. | no | `rpc_error` |
| `-32600` | `invalid_request` | Batch (any JSON array, including []), second frame, frame over 1 MiB, jsonrpc not "2.0", explicit id: null, id neither string nor safe integer, params neither object nor array, or method not a string. Reply id is null. | no | `rpc_error` |
| `-32601` | `method_not_found` | Method not in the selected service document; any rpc.* except rpc.discover; argv other than [] (unbundled) or [service_id] (bundled) with data.reason "bad_selector". | no | `rpc_error` |
| `-32602` | `invalid_params` | Non-empty array; [] for a method with params; unknown param name; value failing its Draft-07 schema (including pattern); null where the schema forbids it; integer outside +/-(2^53-1); params on rpc.discover other than omitted, [] or {}. data.issues = [{field, code}], no values echoed. | no | `rpc_error` |
| `-32603` | `internal_error` | CLI fault detected before anything was sent. Never emitted after send (becomes -32098 for state-changing or -32090 for read-only). | no | `rpc_error` |
| `-32090` | `unavailable` | No answer from the service. State-changing methods: only before send (connection refused, DNS failure). Read-only methods: also a stall or dropped connection after send. | state-changing: no; read-only: unknown | `service_unavailable` (`retryable=true`) |
| `-32091` | `invalid_response` | Read-only methods only: 2xx whose body is not JSON, not the expected envelope (tRPC {result:{data}} or {result:{}}), an {error} envelope, or fails the result schema; or any 3xx (redirects are never followed). State-changing methods report these as -32098. | yes (read-only) | `invalid_response` |
| `-32092` | `config_refused` | Always before send: required env ref unset or empty; credential file not a regular 0600 file owned by euid, symlink, FIFO, > 8192 bytes, or contains NUL/CRLF; bad non-optional hook target; plain HTTP to a non-loopback host; NODE_TLS_REJECT_UNAUTHORIZED=0. data.reason only, no path or value. | no | `config_refused` |
| `-32097` | `hook_failed` | Call succeeded (2xx), so the remote change happened, but an after_success hook could not write or remove its file. data {reason, retryable: false}, no path or secret. | yes | `hook_failed` (`retryable=false`) |
| `-32098` | `unknown_outcome` | State-changing methods only: request may have been processed and no trustworthy answer came back (stall or dropped connection after send, final status 502 or 504, 3xx, or 2xx with bad body). data {reason, status?, retryable: false}. | unknown | `unknown_outcome` (`retryable=false`) |
| `400-599` | `http_status` | HTTP status of the reply for REST and tRPC alike, except 502/504 on state-changing methods (-32098). tRPC numeric codes never pass through; data.trpcCode holds the tRPC code name when the body is a tRPC envelope. Undeclared statuses still pass through. | yes | `rpc_error` (`rpc_code`, `status`) |

### OpenRPC 1.4.1 extensions

| field | where | type | default | read by |
| --- | --- | --- | --- | --- |
| `x-rex-mutating` | method | boolean | Required | Rex generator |
| `x-rex-keywords` | method | string[] | Words from method name | Rex generator |
| `x-rex-category` | document or method | non-empty string | Document category, then input ID | Rex generator |
| `x-rex-timeout-ms` | document or method | positive integer | Document timeout, then configured default or 30000 ms | Rex generator |
| `x-rex-auth` | method | string[] | Omitted | OpenRPC reader |
| `x-http` | method | `{method, path, protocol: rest\|trpc}` | Required for network runtime | Network module |
| `x-http-in` | parameter | `path\|query\|header\|body` | Omitted | Network module |

Set `paramStructure: "by-name"` and provide each parameter's name, description, and schema.
The OpenRPC linter ignores `param-count-limit` because named arguments carry no ordering
cost. For example, Identity bind takes seven named parameters.

Publish OpenRPC 1.4.1 and make `rpc.discover` return the same document, independent of
the deployment or credential environment. The reader accepts OpenRPC 1.4.x. Treat
descriptions, summaries, examples, defaults, extensions, and URLs as public contract
fields. Keep credentials and other secrets out of all of them.

### Schema keywords

Accepted keywords are `$schema`, `$comment`, `title`, `description`, `default`, `readOnly`,
`writeOnly`, `examples`, `multipleOf`, `maximum`, `exclusiveMaximum`, `minimum`,
`exclusiveMinimum`, `maxLength`, `minLength`, `pattern`, `items`, `additionalItems`, `maxItems`,
`minItems`, `uniqueItems`, `contains`, `maxProperties`, `minProperties`, `required`,
`properties`, `patternProperties`, `additionalProperties`, `dependencies`, `propertyNames`,
`const`, `enum`, `type`, `format`, `contentMediaType`, `contentEncoding`, `if`, `then`, `else`,
`allOf`, `anyOf`, `oneOf`, `not`.

The only reference form is `#/components/<kind>/<name>` using JSON Pointer escapes.
Allowed kinds are `schemas`, `contentDescriptors`, `errors`, `tags`, `examples`,
`examplePairings`, and `links`. A reference object contains only `$ref`. Hoist local
`definitions` and `$defs` to `components.schemas` before embedding a schema. The network
module names them `<method>__<name>` with dots in the method replaced by underscores,
rewrites references, and rejects collisions between different schemas. Use the
Draft-07 URI for `$schema`. The empty schema `{}` accepts any JSON value.

Generated Lua never sends null. Optional omitted values stay absent, and empty arrays
use `[]` where the schema calls for an array. Generation refuses a required parameter
that admits null. An HTTP 204 or a void tRPC result uses a present `"result":null`.

The network CLI returns `-32092` before send for a bad required hook target. A hook
failure after a successful remote call yields `-32097` with `retryable: false`.
For tRPC errors it uses the HTTP status as the JSON-RPC error code, subject to the
state-changing 502/504 rule in the table, and puts the tRPC code name in `data.trpcCode`.

## Network credentials and call lifecycle

Use an `env` reference for a credential value or a `file_env` reference for the path
to a credential file. If both are configured, a nonempty file path takes precedence.
An invalid configured file fails closed. An unset or empty file variable allows the
`env` reference to supply the credential. The runtime opens with `O_NOFOLLOW` and
`O_NONBLOCK`, checks the opened descriptor for a regular owner-only `0600` file
owned by the effective user, and bounds the read to 8192 bytes. It refuses symlinks,
FIFOs, and credentials containing NUL, carriage returns, or line feeds.

Use `after_success` hooks for file lifecycle work after a successful reply.
`write_file_from_field` copies a named result field to a file named by `to_file_env`.
`remove_file` uses `file_env` and can accept a missing file with `ignore_missing`.
The runtime checks required targets before sending anything. Writes create a sibling
`0600` temporary file with `O_NOFOLLOW`, publish by atomic rename, and clean up the
temporary file on failure. Keep hook inputs and credential values out of logs.

## Reference network module

Run the action network client generator's `module-run` subcommand as an external
module. For each service, set `source.kind` to `openapi` with an OpenAPI 3.0/3.1 document
or producer, or to `trpc` with the path and export of a tRPC v11 router.
For an OpenAPI document produced by `@trpc/openapi`, set `source.trpc_openapi = true` so the
generated bindings use the tRPC wire protocol. Each OpenRPC document keeps its
service's `x-http` method/path/protocol and its parameters' `x-http-in` locations.
Set the service URL in module configuration so the document stays portable.

Choose `packaging = "unbundled"` for one executable per service, or
`packaging = "bundled"` for one executable with service selectors. The default
`runtime_import = "inline"` embeds the runtime in the emitted CLI.
`runtime_import = "package"` imports the published network runtime and requires
it to resolve from the generated CLI. Development output runs through Bun.
To compile for release, set `compile = true` and request generator `--release`.

## Conformance checklist

1. Validate and lint each emitted OpenRPC document with the repository rules.
2. Compare `rpc.discover` against the committed document for each service selector.
3. Run the conformance tool for the emitted executable with its actual selector. Add
   representative call vectors and a loopback service to verify real success and error replies.
4. Confirm that refused frames, selectors, and parameters never reach the service.
5. Run generate twice and confirm identical artifact bytes. Run check with a changed
   artifact and confirm it reports drift without rewriting the file.
6. Register every source dependency in `watch_paths`. Run the generated Lua in an isolated Rex
   server and check credentials, result bytes, and the reported failure outcomes.
