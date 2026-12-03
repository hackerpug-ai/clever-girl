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
| `-32700` | `parse_error` | stdin is empty, is not UTF-8, or is not one JSON value. Reply `id` is `null`. | no | `rpc_error` |
| `-32600` | `invalid_request` | Batch (any JSON array, including `[]`), second frame, frame over 1 MiB, `jsonrpc` not `"2.0"`, explicit `id: null`, `id` neither string nor safe integer, `params` neither object nor array, or `method` not a string. Reply `id` is `null`. | no | `rpc_error` |
| `-32601` | `method_not_found` | Method not in the selected service's document; any `rpc.*` except `rpc.discover`; `argv` other than `[]` (unbundled) or `[service_id]` (bundled) with `data.reason = "bad_selector"`. | no | `rpc_error` |
| `-32602` | `invalid_params` | Non-empty array; `[]` for a method with params; unknown param name; value failing its Draft-07 schema (including `pattern`); `null` where the schema forbids it; integer outside `+/-(2^53-1)`; params on `rpc.discover` other than omitted, `[]`, or `{}`. `data.issues = [{field, code}]`, no values echoed. | no | `rpc_error` |
| `-32603` | `internal_error` | CLI fault detected before anything was sent. Never emitted after send (becomes `-32098` for state-changing or `-32090` for read-only). | no | `rpc_error` |
| `-32090` | `unavailable` | No answer from the service. State-changing methods: only before send (connection refused, DNS failure). Read-only methods: also a stall or dropped connection after send. | state-changing: no; read-only: unknown | `service_unavailable` (`retryable=true`) |
| `-32091` | `invalid_response` | Read-only methods only: 2xx whose body is not JSON, not the expected envelope (tRPC `{result:{data}}` or `{result:{}}`), an `{error}` envelope, or fails the result schema; or any 3xx (redirects are never followed). State-changing methods report these as `-32098`. | yes (read-only) | `invalid_response` |
| `-32092` | `config_refused` | Always before send: required env ref unset or empty; credential file not a regular `0600` file owned by euid, symlink, FIFO, > 8192 bytes, or contains NUL/CRLF; bad non-optional hook target; plain HTTP to a non-loopback host; `NODE_TLS_REJECT_UNAUTHORIZED=0`. `data.reason` only, no path or value. | no | `config_refused` |
| `-32097` | `hook_failed` | Call succeeded (2xx), so the remote change happened, but an `after_success` hook could not write or remove its file. `data: {reason, retryable: false}`, no path or secret. | yes | `hook_failed` (`retryable=false`) |
| `-32098` | `unknown_outcome` | State-changing methods only: request may have been processed and no trustworthy answer came back (stall or dropped connection after send, final status 502 or 504, 3xx, or 2xx with bad body). `data: {reason, status?, retryable: false}`. | unknown | `unknown_outcome` (`retryable=false`) |
| `400-599` | `http_status` | HTTP status of the reply for REST and tRPC alike, except 502/504 on state-changing methods (`-32098`). tRPC numeric codes never pass through; `data.trpcCode` holds the tRPC code name when the body is a tRPC envelope. Undeclared statuses still pass through. | yes | `rpc_error` (`rpc_code`, `status`) |

## Verification gates

Run from the repository root:

```bash
bun install --frozen-lockfile
bun run lint
bun run typecheck
bun test
bash scripts/check-workflows.sh
```
