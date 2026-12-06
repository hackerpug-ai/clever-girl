# Configuration reference

A configuration describes one build: the interface to read, the services to generate for, and the
rules the compiled client applies when it calls a service. tRPC through its fetch adapter is the
default interface; `interface: "openapi"` selects the alternative for an app built with
`@hono/zod-openapi`.

The CLI loads a configuration module and validates it before it reads any contract. The module
default-exports the configuration object; it may also export it as `config` or `cleverGirl`.
`defineConfig()` is an optional identity helper that adds type checking:

```ts
import { defineConfig } from "@hackerpug-ai/action-network-client-generator";

export default defineConfig({
  mode: "bundled",
  url: "https://api.example.com/trpc",
  services: [
    {
      uuid: "0b7f3a52-8c1d-4f6e-9a2b-3c4d5e6f7a8b",
      name: "example",
      module: "./router.ts",
    },
  ],
});
```

A configuration that `validateConfig` refuses returns an `issues` array. Each issue has a `code`, a
`field` path such as `services[0].auth`, and a fixed `message`. A refusal never includes the
offending value.

## Top-level fields

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `mode` | `"bundled"` or `"unbundled"` | required | `bundled` writes one program that serves every service; `unbundled` writes one program per service. |
| `interface` | `"trpc"` or `"openapi"` | `"trpc"` | The interface used by services that do not set their own. `"openapi"` is the alternative. |
| `url` | string, `{ value }`, or `{ ref }` | none | The destination used by services that do not set their own `url`. |
| `allowLoopbackHttp` | boolean | `false` | Permits `http://` URLs on loopback hosts. |
| `auth` | `{ ref }`, `{ value }`, or `null` | none | Bearer credentials used by services that do not set their own `auth`. |
| `headers` | object | `{}` | Headers added to every service request. |
| `allowInlineAuthValues` | boolean | `false` | Permits literal `{ value }` auth in a build. |
| `maxResponseBytes` | integer, 1 to 67108864 | `65536` | Reply size ceiling in bytes. |
| `timeoutMs` | integer, 1 to 300000 | `10000` | Request timeout in milliseconds. |
| `userAgent` | string, 1 to 256 characters of printable ASCII or tab | `"action-network-client/0.1.0"` | `User-Agent` header sent with every request. |
| `binaryName` | filename matching `[A-Za-z0-9][A-Za-z0-9._-]{0,127}` | `"action-network-client"` | Base name of the compiled program. |
| `services` | non-empty array | required | The services to generate for. |

## Service fields

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `uuid` | canonical lowercase UUIDv4 | required | Identifies the service in the program, the Lua actions and every call. |
| `name` | lowercase slug matching `[a-z0-9][a-z0-9_-]{0,63}` | none | Names the service in its default action prefix and program name. |
| `interface` | `"trpc"` or `"openapi"` | top-level `interface` | Overrides the interface for this service. |
| `url` | string, `{ value }`, or `{ ref }` | top-level `url` | Overrides the destination for this service. |
| `allowLoopbackHttp` | boolean | top-level value | Overrides the loopback permission for this service, including when set to `false`. |
| `auth` | `{ ref }`, `{ value }`, or `null` | top-level `auth` | Overrides the credentials; `null` removes the header for this service. |
| `operationAuth` | object | none | Per-operation overrides of `auth`, keyed by operation name. |
| `headers` | object | `{}` | Service headers; a name here replaces a top-level header with the same name. |
| `maxResponseBytes` | integer, 1 to 67108864 | top-level value | Reply size ceiling for this service. |
| `timeoutMs` | integer, 1 to 300000 | top-level value | Request timeout for this service. |
| `actionPrefix` | `[a-z0-9][a-z0-9_]{0,63}` | `name`, else the first 8 characters of `uuid` | Prefix of every Rex action name for this service. The prefix is normalized with the operation segment by one rule; see [docs/interfaces.md](interfaces.md). |
| `binaryName` | filename matching `[A-Za-z0-9][A-Za-z0-9._-]{0,127}` | `<top-level binaryName>-<name>`, or `<top-level binaryName>-<first 8 uuid characters>` when `name` is unset | Program name in unbundled mode. A service's own value replaces the whole generated name. |
| `module` | non-empty string, at most 512 characters, no control characters | none | Module that exports the router or app. Required at build time. |
| `exportName` | string of 1 to 128 ASCII characters matching `[A-Za-z_$][A-Za-z0-9_$]{0,127}` | `"default"` | Named export to read. The builder reads this export (`default` when the field is unset), then tries `router`, then `app`. When the module has none of them, the build fails with `contract_read_failed`. |

Program names are composed and then sanitized. In unbundled mode the builder uses the service's own
`binaryName`, else `<top-level binaryName>-<name>`, else `<top-level binaryName>-<first 8 characters
of uuid>`. The top-level `binaryName` defaults to `action-network-client`. Trailing `-` characters
are removed from the top-level name and from the full name, then the full name is cut to its first
128 characters, so a long top-level name can lose part or all of the suffix. Bundled mode uses only
the top-level `binaryName`.

In unbundled mode, two services cannot have the same program name. The builder compares the final
names, after the steps above, and ignores letter case on every platform, because some disks treat
names that differ only by case as one file. It refuses the build with `duplicate_binary_name` before
it reads a module or writes a file, and it never renames a program. To fix it, give one of the
services its own different `binaryName`.

`module` is optional in the schema, but the builder cannot read a contract without it. A missing
module fails the build with `contract_read_failed`; it is not a configuration refusal. A relative
`module` path is resolved from the directory that holds the configuration file.

## Value sources

`url`, `auth`, `operationAuth` entries and header values accept a value source.

| Form | Meaning |
| --- | --- |
| `{ value: "..." }` | A literal string. |
| `{ ref: "NAME" }` | Read the environment variable `NAME` immediately before each call. |
| `{ ref: "NAME", optional: true }` | Header values only. Send nothing when `NAME` is unset or empty. |

A reference name matches `[A-Za-z_][A-Za-z0-9_]{0,127}`. A source with both `value` and `ref` is
refused with `ambiguous_value_or_ref`. Any key other than `value`, `ref` and the header-reference
`optional` is refused with `unknown_field`.

`optional` is a boolean that is allowed only on a header `ref`, and its default is `false`. A literal
header `value` with an `optional` key is refused with `unknown_field`, whatever the key's value. On a
header `ref`, an explicit `undefined` is the same as leaving `optional` out. Any other non-boolean,
such as a string or `null`, is refused with `invalid_boolean`.

The client reads references from the environment at call time, not at build time. An unset or empty
variable refuses the call with `missing_env_var`, except for a header reference marked `optional`,
which sends no header. The client sends no request when it refuses. A URL reference is validated
again when it is read, so the runtime URL must obey the same rules as a literal URL.

## URL rules

A destination URL must pass every rule:

- It is an absolute URL.
- Both the input string and its canonical form are at most 2048 bytes. The canonical form is the
  URL's origin plus its path with trailing slashes removed; normalization can lengthen the string.
- It contains no whitespace, control character, username, or password.
- It contains no query string and no fragment.
- Its path contains no `.` or `..` segment, no empty segment (`//`), no backslash, and no encoded
  null, slash or backslash (`%00`, `%2f`, `%5c`). A malformed percent escape such as `%zz` is
  refused. The decoded path is checked again for backslashes, empty segments, dot segments and
  control characters.
- It uses `https`, or it uses `http` on a loopback host and its consumer permits loopback HTTP.

The checks run in this order:

1. The value is a non-empty string of at most 2048 bytes without whitespace or control characters.
2. It parses as an absolute URL.
3. It contains no username or password.
4. It contains no query string or fragment.
5. Its scheme is `https`, or it is `http` on a loopback host. The loopback permission is not checked
   yet.
6. The raw path passes the path rules.
7. The canonical form passes the path rules again and is at most 2048 bytes.
8. Only then is the loopback permission applied: a loopback `http` URL that its consumer does not
   permit is refused with `https_required`.

A URL that parses but uses another scheme, such as `ftp://example.com/trpc`, is refused with
`https_required`, not `invalid_url`. Because the credential and query checks run first,
`ftp://user@example.com/trpc` is refused with `url_credentials_forbidden` and
`ftp://example.com/trpc?x=1` with `url_query_or_hash_forbidden`. Because the path checks run before
the loopback permission, `http://127.0.0.1:3210/%zz` without `allowLoopbackHttp: true` is refused
with `url_path_traversal_forbidden`, not `https_required`. A raw URL of 1020 bytes whose canonical
form is 3020 bytes is refused with `invalid_url`.

The stored form is the URL's origin plus its path with trailing slashes removed. A top-level loopback
`http` URL is admitted when the top-level `allowLoopbackHttp` is `true`, or when at least one service
that declares no `url` sets its own `allowLoopbackHttp: true`. Otherwise it is refused with
`https_required` at `url`. Once it is admitted, each service that inherits it is checked with its own
`allowLoopbackHttp`, or with the top-level value when it sets none, and is refused with
`https_required` at `services[i].url` when that value is not `true`. A service that declares its own
`url` never admits the shared one.

## Credentials

`auth` configures one bearer header. The client sends `Authorization: Bearer <value>`; it uses no
other credential header.

- A literal `{ value }` is refused for a build with `inline_auth_forbidden` unless
  `allowInlineAuthValues` is `true`. The guard exists because the generator writes a literal into
  the generated entry file and the compiled program: a committed configuration or a shared build
  artifact would carry the credential. A `{ ref }` records only the variable name and resolves it
  when a call starts. Prefer `{ ref: "SERVICE_TOKEN" }`.
- A token must be 1 to 4096 bytes, printable ASCII, with no whitespace and no control character.
  A carriage return or line feed is refused with `auth_crlf_forbidden`.
- `operationAuth` maps an operation's own name to an override. The operation name is the tRPC
  procedure name, or the OpenAPI operation name: `operationId`, or the generated name when it is
  absent or blank, which is the lowercase method, `_`, and the path's non-empty segments with braces
  removed joined by `_`, or `<method>_root` for a path with no segments. `null` removes the header
  for that operation; an override applies only to that name.
- `Authorization` is reserved. Writing it under `headers`, in any spelling, is refused with
  `authorization_header_forbidden`. Configure the header through `auth` or `operationAuth` instead.

## Headers

Headers are a record of header name to value source.

- A name must be an HTTP token of 1 to 128 characters. Duplicate names that differ only in case are
  refused within one record. The exact names `__proto__`, `constructor` and `prototype` are refused.
- A literal value must be 1 to 8192 printable ASCII characters. A tab is allowed; other control
  characters and carriage returns or line feeds are refused.
- A reference value is checked with the same rules when it is read at call time.
- Per-service headers replace top-level headers with the same name, compared without case.
- A configured `User-Agent` is never sent: the client always sends its own, which `userAgent` sets. A
  configured `Content-Type` is replaced by `application/json` on a request with a JSON body, and is
  sent on any other request. Both rules apply however the name is capitalized.
- In the OpenAPI interface, the service's own configured header names are reserved. A route header
  parameter with one of those names cannot be supplied by action input. `Authorization` is always
  reserved.

## Command line

The example below uses the `greet` router and `.quickstart/config.ts` that the package README's
[Quickstart](../README.md#quickstart) creates. Complete that Quickstart first, then run this command
from `packages/action-network-client-generator` in the checkout:

```sh
bun src/cli.ts generate --config .quickstart/config.ts --out-dir .quickstart/dist
```

From that directory the example exits `0` after the Quickstart and rewrites the same
`.quickstart/dist` paths the Quickstart used.

| Flag | Default | Meaning |
| --- | --- | --- |
| `--config` | required | Path to the configuration module. |
| `--out-dir` | `dist` | Directory for the programs, the Lua file and the generated entry files. |
| `--target` | Bun's host target | Passed to `bun build --compile` as its cross-compilation target, for example `bun-linux-x64`. |
| `--check` | off | Compiles nothing and writes no Lua file. It writes the generated entry files under `<out-dir>/.entries/`, creates `<out-dir>/bin`, and compares the generated Lua with the existing file at `--lua` or `<out-dir>/lua/actions.lua`. |
| `--lua` | `<out-dir>/lua/actions.lua` | A normal run still writes `<out-dir>/lua/actions.lua` and also writes a copy at this path; the printed `lua[].path` reports this path. With `--check`, the file to compare. |
| `--command` | `<out-dir>/bin/<program>` | Program path recorded in the Lua actions. |

A normal run prints one JSON object on stdout:

```json
{"ok":true,"binaries":[{"name":"action-network-client","path":"dist/bin/action-network-client","serviceUuids":["0b7f3a52-8c1d-4f6e-9a2b-3c4d5e6f7a8b"]}],"lua":[{"path":"dist/lua/actions.lua","sha256":"..."}]}
```

It writes `<out-dir>/bin/<program>`, `<out-dir>/lua/actions.lua` and the generated entry files under
`<out-dir>/.entries/`. With `--check`, it still creates `<out-dir>/bin` and writes the entry files
under `<out-dir>/.entries/`, but it compiles no program and writes no Lua file.

`--check` prints `{"ok":true,"checked":"<path>"}` and exits `0` when the file matches; when it
differs, it prints `generated Lua drift detected: <path>` on stderr and exits `1`.

A normal run prints one JSON object on stderr and exits `1` only when `buildClient` returns the
failure. `invalid_config` carries an `issues` array; `contract_read_failed`, `generation_failed` and
`compile_failed` carry only the code:

```json
{"ok":false,"error":"invalid_config","issues":[{"code":"invalid_mode","field":"mode","message":"..."}]}
```

```json
{"ok":false,"error":"contract_read_failed"}
```

`--check` prints a failure that `buildClient` returns as plain text on stderr and exits `1`; a refused
configuration prints exactly `Configuration was refused`, without the `issues` array. A Lua file that
is missing or different prints `generated Lua drift detected: <path>`.

Errors raised outside `buildClient` print plain text on stderr and exit `1`, with or without
`--check`: a missing or unknown command, an unknown flag, a flag with no value, a missing
`--config`, a configuration module that cannot be imported, a module that exports none of `default`,
`config` and `cleverGirl`, and a normal run that cannot write its `--lua` copy.

### Generating a Rex module

The `module` command builds one Kamino Rex module folder from one or more service configuration
files:

```sh
bun src/cli.ts module --name <name> --config <file> [--config <file> ...] --out-dir <dir> \
  [--bun <absolute path>] [--exclude <action> ...] [--reserve <action> ...] \
  [--forward-env <NAME> ...] [--check]
```

Each `--config` module is validated with `validateConfig`, and modules always refuse literal
`{ value }` bearer credentials even when a config sets `allowInlineAuthValues: true`. Each config's
services resolve their relative `module` paths against that config file's own directory. A config's
`mode`, `binaryName` and `userAgent` do not apply to a module: the bundled client sends
`DEFAULT_USER_AGENT` (`action-network-client/0.1.0`), while each service keeps its resolved
`timeoutMs` and `maxResponseBytes`.

| Flag | Default | Meaning |
| --- | --- | --- |
| `--name` | required | Module name matching `^[a-z0-9_][a-z0-9_-]{0,31}$`. Names `<name>.lua`, `<name>.js`, and the `--version` reply. |
| `--config` | required (repeatable) | Path to a configuration module. Pass one or more `--config` flags; services are included in flag order. |
| `--out-dir` | required | Target module directory for `manifest.json`, `<name>.lua`, and `<name>.js`. |
| `--bun` | `/usr/local/libexec/kamino-bun/bun` | Absolute path to the Bun executable recorded in `<name>.lua`. |
| `--exclude` | none (repeatable) | Generated Rex action name to omit from `manifest.json`, `<name>.lua`, and the bundled program. Every excluded name must match an action produced by a configured service. |
| `--reserve` | none (repeatable) | Base-folder Rex action name the module must not define; any collision with a kept action is refused. |
| `--forward-env` | none (repeatable) | Rex environment variable name (`^[A-Z][A-Z0-9_]*$`) that a target's helper may read when that target's own configuration references it. See [Forwarding environment variables](#forwarding-environment-variables). |
| `--check` | off | Builds all three files in memory, writes nothing, and compares the module directory byte for byte. Exits `1` and prints `generated module drift detected: <path>` for every file that differs, is missing, or is an extra `.lua`, `.js`, `.mjs` or `.json` file. |

A normal build constructs all three files in memory before writing anything:

- `manifest.json`: `{"version": 1, "entry": "<name>.lua", "actions": [...]}` (with a trailing
  newline), listing `1` to `128` sorted action names matching `^[a-z0-9_]{1,64}$`.
- `<name>.lua`: starts on line 1 with `local MODULE_DIR = ...`, refuses to load on line 2 if
  `MODULE_DIR` is not a non-empty string, and invokes `rex.exec` inside `run_action` with
  `{ <bun>, "--no-install", MODULE_DIR .. "/<name>.js", "call", <uuid>, <operation> }` and
  `{ stdin = ..., timeout = ..., cwd = "/", clear_env = true, env = { BUN_RUNTIME_TRANSPILER_CACHE_PATH = "0" } }`.
  With `--forward-env`, each target's `env` is a call-time function that adds the forwarded
  variables (see below); the rest of the helper is unchanged.
- `<name>.js`: one self-contained minified Bun bundle with no external package imports and no
  build-only service paths (`module`, `exportName`, `binaryName` omitted). It answers `--version`
  and `-v` with `{"name":"<name>","schemaVersion":1}` without reading stdin, the environment or the
  network.

### Forwarding environment variables

A Rex action's helper starts with an empty environment (`clear_env = true`). A config that reads a
credential from an environment variable therefore answers `config_refused` inside Rex, even when
Rex's own environment holds the variable. Pass `--forward-env <NAME>` to forward that variable:

- Each listed name goes only to the targets whose own configuration references it: a service's
  `url`, `auth`, or `headers` entry, or an `operationAuth` entry for an operation the module keeps.
  An excluded operation's `operationAuth` entry does not count.
- The value is read with `os.getenv` each time an action runs, never at config load. An unset
  variable is left out of the helper's environment, so the action answers `config_refused`
  exactly as it does without the flag.
- Without `--forward-env`, the generated module is byte-identical to a build that never had the
  option.

**Security.** A forwarded value reaches every action process of that target, whichever caller
runs the action. Forward only values shared by the whole server, such as a service token. Never
forward a per-agent value (a badge such as `AGENT_TOKEN` or `IDENTITY_REFRESH_TOKEN`) from a
shared server environment: one agent's badge would then be readable by every other agent's
actions on that server.

Files Kamino ignores (such as `README.md`) may live in `--out-dir` and are left untouched.

On success (normal build or clean `--check`), stdout prints one JSON line:

```json
{"ok":true,"module":"my-actions","actions":8,"files":[{"path":"...","sha256":"...","bytes":123}]}
```

On refusal, stderr prints one JSON line naming the offending action, file, flag or field (never a
credential), exits `1`, and writes nothing:

```json
{"ok":false,"error":"reserved_action_conflict","message":"..."}
```

| Code | Refused when |
| --- | --- |
| `invalid_arguments` | A required flag (`--name`, `--config`, `--out-dir`) or flag value is missing, or an unknown flag is passed. |
| `config_load_failed` | A `--config` module cannot be imported or exports none of `default`, `config` and `cleverGirl`. |
| `invalid_module_name` | `--name` does not match `^[a-z0-9_][a-z0-9_-]{0,31}$`. |
| `invalid_bun_path` | `--bun` is not an absolute path or contains control characters. |
| `empty_sources` | `buildRexModule` is called with an empty `sources` list. |
| `invalid_out_dir` | `outDir` is empty. |
| `invalid_config` | Any source configuration is refused by `validateConfig`, or carries a literal `{ value }` bearer credential (refused even with `allowInlineAuthValues: true`). The JSON error also carries `issues`. |
| `duplicate_service_uuid` | Two configurations declare the same service UUID. |
| `contract_read_failed` | A service has no `module`, or its router/OpenAPI contract cannot be read. |
| `duplicate_action_name` | Two operations across the configured services produce the same Rex action name. |
| `unknown_excluded_action` | An `--exclude` name is not generated by any configured service. |
| `reserved_action_conflict` | A generated action matches a `--reserve` name (checked before `--exclude`). |
| `invalid_action_name` | A generated action name does not match `^[a-z0-9_]{1,64}$` or exceeds `64` characters (checked before `--exclude`). |
| `invalid_forward_env` | A `--forward-env` name does not match `^[A-Z][A-Z0-9_]*$`, is listed twice, is reserved (`PATH`, `HOME`, `TMPDIR`, `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`, `SSL_CERT_FILE`, `SSL_CERT_DIR`, or a `BUN_`, `NODE_`, `LD_` or `DYLD_` prefix), or no generated action's `url`, `headers` or `auth` reads it (checked after the actions are generated). The message identifies the entry by its position, such as `--forward-env[2]`, and never echoes the value. |
| `empty_actions` | `0` actions remain after exclusions. |
| `too_many_actions` | More than `128` actions remain after exclusions. |
| `bundle_failed` | `Bun.build` fails, emits a file count other than `1`, or leaves an external package import in `<name>.js`. |
| `file_too_large` | Any generated file exceeds `524288` bytes. |
| `module_too_large` | All three generated files together exceed `786432` bytes. |
| `unexpected_module_files` | `--out-dir` already contains another `.lua`, `.js`, `.mjs` or `.json` file outside the three expected files (normal write mode). |
| `generation_failed` | Lua generation or filesystem inspection/writing fails unexpectedly. |
| `check_failed` | `--out-dir` exists as a non-directory or cannot be scanned during `--check`. |

## Refusals

Every configuration refusal that `validateConfig` or `buildClient` returns carries one of these
codes, the field path that caused it, and a fixed `message`. A normal generate run prints those issues inside its
`invalid_config` JSON error, so `message` is present there, as the example above shows. The compiled
program's runtime refusal prints `config_refused` with the same `code` and `field` values on each
issue but omits `message`:

```json
{"ok":false,"error":"config_refused","issues":[{"code":"missing_env_var","field":"auth"}]}
```

Input validation at call time is a separate error: the compiled program prints `invalid_input` with
a `validationIssues` array whose entries carry `path` and `message`.

| Code | Refused when |
| --- | --- |
| `invalid_config` | The configuration is not a plain object, a `services` entry is not an object, or `headers` or `operationAuth` is not an object. |
| `unknown_field` | An unrecognized key appears at the top level, in a service, in a value source, or in a validated service at call time. |
| `invalid_mode` | `mode` is not `"bundled"` or `"unbundled"`. |
| `invalid_interface` | `interface` is not `"trpc"` or `"openapi"`. |
| `empty_services` | `services` is missing, not an array, or empty. |
| `invalid_service_uuid` | `uuid` is not a canonical lowercase UUIDv4. |
| `duplicate_service_uuid` | Two services declare the same `uuid`. |
| `invalid_service_name` | `name` does not match `[a-z0-9][a-z0-9_-]{0,63}`. |
| `duplicate_service_name` | Two services declare the same `name`. |
| `invalid_action_prefix` | `actionPrefix` does not match `[a-z0-9][a-z0-9_]{0,63}`. |
| `invalid_binary_name` | `binaryName` is not a plain filename matching `[A-Za-z0-9][A-Za-z0-9._-]{0,127}`. |
| `duplicate_binary_name` | Two services have the same program name, ignoring letter case. Unbundled mode only. `buildClient` and the command return this refusal; `validateConfig` does not. |
| `invalid_module_path` | `module` is empty, longer than 512 characters, or contains a control character. |
| `invalid_export_name` | `exportName` does not match `[A-Za-z_$][A-Za-z0-9_$]{0,127}`. |
| `missing_service_url` | A service has no `url` and there is no top-level `url`. |
| `invalid_url` | A URL is not an absolute URL, exceeds 2048 bytes, contains whitespace or a control character, or a URL read from the environment at call time is not a string. |
| `https_required` | A URL uses a scheme other than `http` or `https`, uses `http` on a non-loopback host, or uses loopback `http` without an effective `allowLoopbackHttp: true`. |
| `url_credentials_forbidden` | A URL contains a username or password. |
| `url_query_or_hash_forbidden` | A URL contains a query string or fragment. |
| `url_path_traversal_forbidden` | A URL path contains a dot segment, an empty segment, a backslash, an encoded null, slash or backslash, a malformed percent escape such as `%zz`, or a control character after decoding. |
| `invalid_value_or_ref` | A value source is not an object, has neither `value` nor `ref`, or has a value of the wrong type. |
| `ambiguous_value_or_ref` | A value source contains both `value` and `ref`. |
| `invalid_env_var_name` | A `ref` name does not match `[A-Za-z_][A-Za-z0-9_]{0,127}`. |
| `invalid_auth_value` | A bearer token is empty, longer than 4096 bytes, or contains whitespace, a control character or non-ASCII text. |
| `auth_crlf_forbidden` | A bearer token contains a carriage return or line feed. |
| `inline_auth_forbidden` | A build configuration contains a literal `{ value }` auth and does not set `allowInlineAuthValues: true`. |
| `authorization_header_forbidden` | `headers` contains `authorization` in any spelling. |
| `invalid_header_name` | A header name is not an HTTP token of 1 to 128 characters, or is a forbidden record key. |
| `duplicate_header_name` | Two header names in one record differ only in case. |
| `header_crlf_forbidden` | A header value contains a carriage return or line feed. |
| `invalid_header_value` | A header value is empty, longer than 8192 bytes, or not printable ASCII with tabs allowed. |
| `invalid_operation_name` | An `operationAuth` key does not match `[A-Za-z0-9_.-]{1,128}` or is a forbidden record key. |
| `invalid_boolean` | A boolean field is not a boolean. |
| `invalid_max_response_bytes` | `maxResponseBytes` is not an integer from 1 to 67108864. |
| `invalid_timeout_ms` | `timeoutMs` is not an integer from 1 to 300000. |
| `invalid_user_agent` | `userAgent` is empty, longer than 256 characters, or contains a character other than printable ASCII or a tab, including a carriage return or line feed. |
| `missing_env_var` | A referenced environment variable is unset or empty when a call starts. The field names the URL, auth or header that needed it. |
| `tls_verification_disabled` | A call starts while `NODE_TLS_REJECT_UNAUTHORIZED` is `"0"`. |

## Response and timeout limits

`maxResponseBytes` is enforced while the reply is read, and limits a compressed reply's decoded
size. A reply that exceeds the ceiling is
cancelled and refused with `response_too_large`, whose `reason` is also `response_too_large` and
whose `status` is the HTTP status; it is never truncated silently. `response_too_large` means only
that the reply was over the ceiling. The service may have applied a state-changing call whose reply
was too large.

`timeoutMs` is applied to each request, including reading the reply. A reply can be lost before its
headers arrive or while its body is being read. Both give the same result, which has no `status`:

| Call | `timeoutMs` ran out | Any other failure, such as a dropped connection or a compressed reply that cannot be decoded |
| --- | --- | --- |
| Query: a tRPC query or an OpenAPI `GET` | `service_unavailable`, reason `timeout` | `service_unavailable`, reason `network_error` |
| State-changing call: a tRPC mutation or any other OpenAPI method | `unknown_outcome`, reason `timeout_after_send` | `unknown_outcome`, reason `connection_lost_after_send` |

`unknown_outcome` means that the service may have applied the change. The client never sends a call
again. A refused redirect is not a lost reply: it returns `request_failed` with the reason
`redirect_refused`.
