# clever-girl Agent Guide

## Workspace overview

This repository is a Bun workspace (`bun` 1.4.2, Biome 2.6.9, TypeScript 7.0.2) with two packages:

- `packages/rex-codegen` (`@hackerpug-ai/rex-codegen`): generates deterministic Rex Lua 5.1 actions from OpenRPC 1.4.x documents, self-describing JSON-RPC CLIs (`rpc.discover`), direct typed CLIs, and external modules speaking `clever-girl-module/v1`. The generator reads OpenRPC only for modules and never reads OpenAPI or imports any module package in-process.
- `packages/action-network-client-generator` (`@hackerpug-ai/action-network-client-generator`): network client builder and external network module. Contains zero service-specific logic.

## OpenRPC contract and lint policy

- Module contracts use OpenRPC `1.4.x` (`^1\.4\.\d+$`) with JSON Schema Draft-07 schemas and `$ref` targets restricted to `#/components/{schemas|contentDescriptors|errors|tags|examples|examplePairings|links}/<name>` (RFC 6901 unescaped).
- `openrpc/rules.yml` extends `recommended` (ignoring `schema-title`, `schema-description`, `method-examples`, `method-examples-min`, `info-license`, and `param-count-limit` because `rex-method-contract` requires `paramStructure: "by-name"`, where argument order carries no positional cost), overrides `schema-type` so the empty schema `{}` passes (it means any JSON value; the network module emits it for a tRPC procedure with no `.output()`) while any other schema with no `type` or composition keyword still warns, and enforces `rex-method-contract` with RE2-safe patterns.
- `packages/rex-codegen/src/openrpc.ts` enforces strict closed-object parsing on top of the linter (rejecting `openrpc` outside `1.4.x`, unknown or `x-` keys on `components` and `ErrorObject`, `$ref` sibling keys, non-Draft-07 schema keywords, `$id`, `$schema` other than `http://json-schema.org/draft-07/schema#`, unresolved `$ref`s, non-schema `$ref` cycles, `servers[].url` userinfo, and invalid `x-rex-*` types) and re-runs checks on the resolved document.
- `packages/rex-codegen/src/module-protocol.ts` pins the `clever-girl-module/v1` request and response payloads as closed Zod schemas with `services[]` covering both 1-service unbundled and N-service bundled module outputs.

## Module CLI contract

Every external module CLI executed by generated Rex Lua actions speaks JSON-RPC 2.0 over stdin/stdout with one request per process.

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

## OpenRPC 1.4.1 extensions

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

## Generator and module boundaries

The OpenRPC loaders produce JSON-RPC actions. The `usage` and `just` loaders produce
direct argv actions. Both call their executable through `rex.exec`. Retain Lua 5.1
decimal byte escapes, pre-exec validation, verbatim result bytes, and allowlisted
error fields. The Rex transport deadline adds two seconds to the action timeout.

The closed `clever-girl-module/v1` request contains `protocol`, `mode`, `input_id`,
`config_dir`, `module_config`, and optional `release`. Run the module out of process.
Each response service gives `service_id`, `openrpc_path`, `command`, `argv_prefix`,
`env_ref_groups`, optional `method_env_ref_groups`, and `watch_paths`. Each group
is a list of alternative environment names. Include all source dependencies in
`watch_paths` and report drift in `drifted_files` without writing in check mode.
Unbundled paths use an empty argv prefix and bundled paths use the service ID
selector. An output's Lua preset is independent of the CLI packaging. Keep
`x-http` bindings in the public OpenRPC document for the network runtime.

## Security scope

Treat source contract metadata and generated contracts as public. Prohibit
credentials in titles, summaries, descriptions, defaults, examples, extensions,
and URLs. Keep resolved runtime config out of published documents and sanitize
diagnostics. Bind credentials to the configured service destination, require HTTPS
outside explicitly allowed loopback HTTP, refuse URL userinfo and redirects,
and reserve the Authorization header and module-managed credential headers.

The closed, zero-literal configuration guarantee applies to the OpenRPC generator
(`rex-cli-gen` in the plan) and the network `module-run` path. Legacy `buildClient`
and `validateConfig` retain their compatibility settings, including
`allowInlineAuthValues` and literal custom headers. Apply the new path's constraints
to new generated modules.

## Extension recipes

1. For a new interface format, register a `SpecLoader` with `createGenerator` and
   verify the normalized model and the resulting action against its real executable.
2. For a new output, register an `OutputPlugin` and select it under
   `generates.plugins`. Keep output deterministic and verify the combined Lua.
3. For a new module, implement the external protocol, publish the OpenRPC
   contract, and add the executable under `inputs` with `loader = "module"`.
   Run the [conformance checklist](docs/building-modules.md#conformance-checklist).

## Verification gates

Run from the repository root.

```sh
bun install --frozen-lockfile
bun run lint
bun run typecheck
bun run test
bash scripts/check-workflows.sh
```

The package tests cover the OpenRPC linter and emitted-CLI conformance. For the
live receipt, use the toolchain in [CONTRIBUTING.md](CONTRIBUTING.md).

```sh
REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test
```
