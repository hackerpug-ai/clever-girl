# TASK-06: Network module: generic JSON-RPC CLI runtime, module-run, packaging, env refs and hooks

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer + security-reviewer (AC-7)
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: feature
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-01 (framing and the error table are pinned by 01's AGENTS.md contract), TASK-02 (the emitted CLI is proven by 02's conformance command), TASK-05 (the runtime serves 05's translated documents)
> Files: packages/action-network-client-generator/src/jsonrpc-cli.ts, packages/action-network-client-generator/src/network-module.ts, packages/action-network-client-generator/src/builder.ts, packages/action-network-client-generator/src/cli.ts, packages/action-network-client-generator/src/index.ts, packages/action-network-client-generator/src/lua-generator.ts, packages/action-network-client-generator/test/network-module.test.ts, packages/action-network-client-generator/README.md
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts, chunk T6)

## Context

This task is the network module's runtime half: the generic JSON-RPC CLI the module emits (framing, param validation, tRPC re-coding by HTTP status, outcomes by send phase), module-run and packaging, credential file_env checks and the after-success hooks. Error codes are re-pinned to -32090/-32091/-32092/-32097/-32098 because tRPC 11.35.1 owns -32002/-32003 (the scope's verified collision).

Root cause summary: Lua generation is coupled inside clever-girl's Bun network-client builder (src/builder.ts:340 -> src/lua-generator.ts) with no OpenRPC-only Rust generator framework (dual OpenRPC + direct argv CLI readers, unified config, dual near-source/bundle presets), no generic x-http JSON-RPC pass-through CLI supporting bundled/unbundled packaging with file_env/hooks, no OpenRPC 1.4.1 lint gate, and no docs/how-it-works.md, docs/building-modules.md, updated CONTRIBUTING.md, or root AGENTS.md.

The owner asked for an abstraction of the translation layer: one tool that reads any command-line program with a strongly typed interface and writes Rex Lua actions that match that interface and run the program through rex.exec. Today that logic is coupled inside clever-girl's network-client builder (src/builder.ts -> src/lua-generator.ts), with no OpenRPC contract, no generic JSON-RPC module runtime, no lint gate and no docs. The owner's pinned decisions D1-D19 rebuild it in TypeScript on Bun, OpenRPC as the only generator input contract, modules translate their own source contracts.

Task order follows the binding scope's depends_on.

For full reproduction evidence, considered alternatives, challenger notes and the pinned decisions D1-D19, READ the binding scope named on the `> Scope:` line above (durable ScopeState JSON per brain/docs/SCOPESTATE-CONTRACT.md). That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: module-run (unchanged from the Bun plan): reads one clever-girl-module/v1 request and answers one closed response whose services[] gives service_id, openrpc_path, command, argv_prefix ([] unbundled, [service_id] bundled), env_ref_groups and watch_paths. Its private closed module_config schema refuses inline literals, an Authorization header, case-insensitive duplicate header or binary names, credential URLs, modes other than 0600, __proto__/constructor/prototype field segments, and hooks on operations the contract lacks. bun build --compile (with --no-compile-autoload-dotenv --no-compile-autoload-bunfig) runs only when release=true and compile=true. Check mode writes nothing and reports drift by a closed comparison: it creates, writes, chmods, touches and compiles nothing, and its drifted_files is sorted and holds exactly the planned paths that fail one of these three comparisons, and no other path. (a) Each service's OpenRPC document at openrpc_path and (b) each emitted CLI script (cli/index.ts, or cli/<binary>.ts per service of a multi-service unbundled input) drift when the file is missing or its text, as Bun.file().text() reads it, differs from the text generate would write. (c) Only when release=true and compile=true, each compiled binary in dist_dir drifts when its own script or any of its services' documents drifted under (a) or (b), or when lstat finds it missing, not a regular file (a symlink drifts), 0 bytes long, with no execute bit, or with an mtime older than its script's or any of its documents' mtime; command names that binary whether or not it drifted. With release or compile false, no binary is read and command names the script. Stop rule: check mode compares nothing else. It promises nothing about a script's or a document's mode, owner, file type or symlink target, about byte differences that read as the same text, or about the bytes of a binary that is a non-empty executable regular file no older than its sources. A finding about any of these is not a finding against this task: the follow-up task split from this one by ask-23 owns a script's 0755 mode and a binary's bytes (F-TASK-06-3).
- [ ] AC-2: Emitted CLIs are self-contained (unchanged): cli/index.ts inlines jsonrpc-cli.ts (imports only node:*, no npm package in inline mode, no worktree-absolute path), starts with #!/usr/bin/env bun, is 0755 and passes Biome 2.6.9 check. Copied to an empty temp dir with no node_modules, it answers rpc.discover, and bun build --compile on it succeeds.
- [ ] AC-3: Framing, one request per process, as AGENTS.md states it. stdin is read to EOF, up to 1 MiB (Rex's own request limit); one trailing newline is removed; the rest must be one JSON value with no newline. The CLI writes exactly one newline-ended line to stdout and exits 0 only after flushing it; it writes nothing else to stdout. A valid request object with NO id member is a notification: no stdout, exit 2, nothing sent. An explicit id null, an id that is neither a string nor a safe integer, jsonrpc other than "2.0", params that are neither object nor array, any JSON array (batch, including []), a second frame and an oversize frame -> one -32600 with id null; malformed or empty input -> -32700 with id null. A valid id is echoed equal (string ids stay strings). argv must be exactly [] (unbundled) or [service_id] (bundled), else -32601 with data.reason "bad_selector". rpc.discover is built in, is not listed in methods[], accepts params omitted, [] or {} (anything else -> -32602), needs no credential env var, and returns the selected service's committed document. Any other rpc.* -> -32601. `bun packages/rex-codegen/src/conformance.ts` passes on the emitted CLI in both packagings, for every bundled service. Against a loopback server that counts requests: a notification, a second frame, a batch, an id null, an unknown method, rpc.foo, a bad selector and invalid params each leave the count at 0.
- [ ] AC-4: Error codes and tRPC re-coding. A test imports TRPC_ERROR_CODES_BY_KEY from the installed @trpc/server (11.35.1 per bun.lock) and asserts that -32090, -32091, -32092, -32097 and -32098 are not in it and not in 400..599, and that the AGENTS.md table equals the runtime's constants. The CLI never emits a tRPC numeric code. Precedence, verified on 11.35.1 (for a single call the HTTP status always equals error.data.httpStatus: NOT_FOUND 404, UNAUTHORIZED 401, BAD_REQUEST 400, METHOD_NOT_SUPPORTED 405, BAD_GATEWAY 502): the HTTP status decides; error.data.httpStatus is never read. 2xx tRPC: {result:{data:X}} -> X; {result:{}} (a void procedure) -> result null; anything else, including an {error} envelope -> -32091 (read-only) or -32098 (state-changing). 400-599 -> code = the status, with data.trpcCode = error.data.code only when the body is a tRPC envelope and that string is a key of TRPC_ERROR_CODES_BY_KEY; the Worker's plain 401 (no envelope) -> 401 with no trpcCode; 502 or 504 on a state-changing method -> -32098 with data.status.
- [ ] AC-5: Outcomes against loopback servers. Success returns the body verbatim ([] and null preserved); 204 -> result null; 404 -> error.code 404 with data {status}. Redirects are never followed (redirect:'manual'); a 3xx -> -32091 (read-only) or -32098 (state-changing). Before send: connection refused or DNS failure -> -32090 on any method. After send, on a state-changing method: a stall past x-rex-timeout-ms, a dropped connection, a 2xx whose body fails JSON parsing, unwrapping or the result schema -> -32098 retryable=false; the same on a read-only method -> -32090 for a stall or drop and -32091 for a bad body. -32603 is only ever emitted before send. HTTPS is required except allowLoopbackHttp; NODE_TLS_REJECT_UNAUTHORIZED=0 -> -32092 before send. Reserved headers are stripped in any letter case, even when injected through params on stdin. operation_auth[op]=null sends no auth. An unset optional header is omitted.
- [ ] AC-6: Params. Validated against the method's Draft-07 param schemas with the CLI's inline pure-TS validator (validateDraft07Value in jsonrpc-cli.ts: node:* imports only, no npm package), including ECMA-262 pattern (JS RegExp with the u flag). The validator asserts exactly 32 Draft-07 keywords plus $ref and the boolean schemas true and false, and no other keyword: type, const, enum, minLength, maxLength, pattern, minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf, minItems, maxItems, uniqueItems, items, additionalItems, contains, minProperties, maxProperties, required, propertyNames, properties, patternProperties, additionalProperties, dependencies, allOf, anyOf, oneOf, not, if, then and else. format and every other keyword is an annotation and refuses nothing. pattern and patternProperties compile with the u flag; minLength and maxLength count code points; const, enum and uniqueItems compare JSON values by own members in any member order; $ref resolves only #/components/schemas/<name>, read literally with ~1 and ~0 unescaped and nothing percent-decoded, and the keywords beside a $ref are ignored. The +/-(2^53-1) bound belongs to type integer only: a value satisfies type "integer" only when Number.isSafeInteger holds, so 9007199254740991 is sent, while 9007199254740992, -9007199254740992 and 1e21 under type "integer" (alone, or in a type array without "number") -> -32602 with issue code integer_out_of_range. Type "number" accepts every finite number, so 9007199254740992 and 1e21 under type "number" are valid and sent, as TASK-02's Lua preflight decides (R.matches_type: integer is a safe integer, number is any finite number). An unknown param name, a missing required param, a non-empty array, [] for a method that has params, a value under type "integer" outside +/-(2^53-1), or any other value the validator refuses -> -32602 with data.issues [{field, code}] and no value echoed; 0 HTTP requests. An absent param is left out of the HTTP request. An explicit null (only possible on direct stdin, never from Lua) is sent as JSON null when the schema allows null, else -32602. Guarantee and stop rule: the Draft-07 outcomes this task promises are the cases AC-6's check asserts and the rows of the keyword table in the ask-23 amendment, each refusal with 0 HTTP requests and each success with exactly 1. multipleOf is in the list, but this task promises no multipleOf outcome: the follow-up task split from this one by ask-23 owns exact decimal multipleOf (F-TASK-06-4). Any other difference between the validator's answer and Draft-07, including a schema member or component named "__proto__" (the emitted CLI embeds its document as a JS object literal), a pattern T1's reader refuses, a schema nested past 128 levels, and number text a double cannot hold exactly (the validator sees the number JSON.parse returns), is this sprint's accepted behavior and not a finding against this task; changing it needs a new owner-authorized task.
- [ ] AC-7: Credentials and hooks (Bun AC5, codes re-pinned). {file_env} files are opened O_RDONLY|O_NOFOLLOW|O_NONBLOCK and checked with fstat: a regular file, owned by euid, mode 0600, <= 8192 bytes, no NUL/CRLF. With file_env set, a bad, missing, symlinked or FIFO file -> -32092 immediately, never falling back to env; with file_env unset, env is used. Non-optional hook target env vars and paths are checked before sending (set, non-empty, no NUL/CRLF, not a symlink, parent dir exists) -> -32092 with 0 HTTP requests. write_file_from_field writes atomically: a random temp file in the same dir via O_CREAT|O_EXCL|O_NOFOLLOW 0600, fchmod, fsync, rename, temp unlinked on error. A bad field after a 2xx -> -32097 retryable=false (the remote change happened). remove_file checks a regular file owned by euid. -32092 and -32097 carry only data.reason, never a secret or a path (canary scan of stdout and stderr).
- [ ] AC-8: Legacy keeps working (unchanged): buildClient (writeLua defaults to true), runtime-cli and lua-generator (now @deprecated) pass all existing tests including config-security.test.ts; src/*.ts has no service-specific strings; the package README gains a short 'Use as a rex-codegen module' section.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | module-run (unchanged from the Bun plan): reads one clever-girl-module/v1 request and answers one closed response whose services[] gives service_id, openrpc_path, command, argv_prefix ([] unbundled, [service_id] bundled), env_ref_groups and… | AC-1 | `bun test packages/action-network-client-generator/test/network-module.test.ts -t "AC-1"` | [ ] TRUE [ ] FALSE |
| 2 | Emitted CLIs are self-contained (unchanged): cli/index.ts inlines jsonrpc-cli.ts (imports only node:*, no npm package in inline mode, no worktree-absolute path), starts with #!/usr/bin/env bun, is 0755 and passes Biome 2.6.9 check. | AC-2 | `bun test packages/action-network-client-generator/test/network-module.test.ts -t "AC-2"` | [ ] TRUE [ ] FALSE |
| 3 | Framing, one request per process, as AGENTS.md states it. | AC-3 | `bun packages/rex-codegen/src/conformance.ts --document openrpc/fixtures/hono.openrpc.json -- <emitted unbundled CLI>` | [ ] TRUE [ ] FALSE |
| 4 | Error codes and tRPC re-coding. | AC-4 | `bun test packages/action-network-client-generator/test/network-module.test.ts -t "AC-4"` | [ ] TRUE [ ] FALSE |
| 5 | Outcomes against loopback servers. | AC-5 | `bun test packages/action-network-client-generator/test/network-module.test.ts -t "AC-5"` | [ ] TRUE [ ] FALSE |
| 6 | Params. | AC-6 | `bun test packages/action-network-client-generator/test/network-module.test.ts -t "AC-6"` | [ ] TRUE [ ] FALSE |
| 7 | Credentials and hooks (Bun AC5, codes re-pinned). | AC-7 | `bun test packages/action-network-client-generator/test/network-module.test.ts -t "AC-7"` | [ ] TRUE [ ] FALSE |
| 8 | Legacy keeps working (unchanged): buildClient (writeLua defaults to true), runtime-cli and lua-generator (now @deprecated) pass all existing tests including config-security.test.ts; src/*.ts has no service-specific strings; the package READ… | AC-8 | `bun test packages/action-network-client-generator/test/network-module.test.ts -t "AC-8"` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-06",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "After T5: the emitter writes the three goldens; the network module runtime (jsonrpc-cli.ts, network-module.ts, module-run, emitted CLIs) does not exist; src/builder.ts, src/cli.ts, src/index.ts and src/lua-generator.ts still hold only the legacy client.",
   "seed_method": "cli",
   "records": [
    "`test -f packages/action-network-client-generator/src/jsonrpc-cli.ts` exits 1",
    "`test -f packages/action-network-client-generator/src/network-module.ts` exits 1",
    "`test -f openrpc/fixtures/hono.openrpc.json` exits 0 and passes openrpc-linter validate",
    "loopback-services.ts Hono and tRPC servers count requests behind Bun.serve"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/action-network-client-generator/src/jsonrpc-cli.ts",
   "packages/action-network-client-generator/src/network-module.ts",
   "packages/action-network-client-generator/src/builder.ts",
   "packages/action-network-client-generator/src/cli.ts",
   "packages/action-network-client-generator/src/index.ts",
   "packages/action-network-client-generator/src/lua-generator.ts",
   "packages/action-network-client-generator/test/network-module.test.ts",
   "packages/action-network-client-generator/README.md"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-1\"",
   "test_tier": "integration",
   "verification_service": "real module-run child process + filesystem + bun build in the release case",
   "scenario": {
    "id": "TASK-06.AC-1",
    "test_tier": "integration",
    "verification_service": "real module-run child process + filesystem + bun build in the release case",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)",
      "release check mode stops comparing the compiled binary: a deleted, backdated or 0644 binary is reported as clean"
     ]
    },
    "evidence": {
     "forms": [
      "stdout",
      "file_artifact"
     ]
    },
    "cases": [
     {
      "start_ref": "reproduction",
      "action": {
       "steps": [
        "write the criterion's failing check first and run it to watch it fail for this criterion's own reason",
        "implement the criterion in the task's named files, then run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-1\"` against real module-run child process + filesystem + bun build in the release case",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "module-run (unchanged from the Bun plan): reads one clever-girl-module/v1 request and answers one closed response whose services[] gives service_id, openrpc_path, command, argv_prefix ([] unbundled, [service_id] bundled)",
        "Its private closed module_config schema refuses inline literals, an Authorization header, case-insensitive duplicate header or binary names, credential URLs, modes other than 0600, __proto__/constructor/prototype field s",
        "release check mode (release=true, compile=true) reports exactly [<binary>] for a deleted binary, a binary older than cli/index.ts and a 0644 binary, and both cli/index.ts and the binary for edited script text; a clean check reports [] with command naming the binary, and no check rebuilds, chmods or rewrites a file",
        "`bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-1\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "module-run (unchanged from the Bun plan): reads one clever-girl-module/v1 request and answers one closed response whose services[] gives service_id, openrpc_path, command, argv_prefix ([] unbundled, [service_id] bundled), env_ref_groups and watch_paths. Its private closed module_config schema refuses inline literals, an Authorization header, case-insensitive duplicate header or binary names, credential URLs, modes other than 0600, __proto__/constructor/prototype field segments, and hooks on operations the contract lacks. bun build --compile (with --no-compile-autoload-dotenv --no-compile-autoload-bunfig) runs only when release=true and compile=true. Check mode writes nothing and reports drift by a closed comparison: it creates, writes, chmods, touches and compiles nothing, and its drifted_files is sorted and holds exactly the planned paths that fail one of these three comparisons, and no other path. (a) Each service's OpenRPC document at openrpc_path and (b) each emitted CLI script (cli/index.ts, or cli/<binary>.ts per service of a multi-service unbundled input) drift when the file is missing or its text, as Bun.file().text() reads it, differs from the text generate would write. (c) Only when release=true and compile=true, each compiled binary in dist_dir drifts when its own script or any of its services' documents drifted under (a) or (b), or when lstat finds it missing, not a regular file (a symlink drifts), 0 bytes long, with no execute bit, or with an mtime older than its script's or any of its documents' mtime; command names that binary whether or not it drifted. With release or compile false, no binary is read and command names the script. Stop rule: check mode compares nothing else. It promises nothing about a script's or a document's mode, owner, file type or symlink target, about byte differences that read as the same text, or about the bytes of a binary that is a non-empty executable regular file no older than its sources. A finding about any of these is not a finding against this task: the follow-up task split from this one by ask-23 owns a script's 0755 mode and a binary's bytes (F-TASK-06-3)."
  },
  {
   "id": "AC-2",
   "verify": "bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-2\"",
   "test_tier": "integration",
   "verification_service": "Bun 1.4.2 + Biome 2.6.9 + an isolated temp dir",
   "scenario": {
    "id": "TASK-06.AC-2",
    "test_tier": "integration",
    "verification_service": "Bun 1.4.2 + Biome 2.6.9 + an isolated temp dir",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)"
     ]
    },
    "evidence": {
     "forms": [
      "stdout",
      "file_artifact"
     ]
    },
    "cases": [
     {
      "start_ref": "reproduction",
      "action": {
       "steps": [
        "write the criterion's failing check first and run it to watch it fail for this criterion's own reason",
        "implement the criterion in the task's named files, then run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-2\"` against Bun 1.4.2 + Biome 2.6.9 + an isolated temp dir",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Emitted CLIs are self-contained (unchanged): cli/index.ts inlines jsonrpc-cli.ts (imports only node:*, no npm package in inline mode, no worktree-absolute path), starts with #!/usr/bin/env bun, is 0755 and passes Biome 2",
        "`bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-2\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "Emitted CLIs are self-contained (unchanged): cli/index.ts inlines jsonrpc-cli.ts (imports only node:*, no npm package in inline mode, no worktree-absolute path), starts with #!/usr/bin/env bun, is 0755 and passes Biome 2.6.9 check. Copied to an empty temp dir with no node_modules, it answers rpc.discover, and bun build --compile on it succeeds."
  },
  {
   "id": "AC-3",
   "verify": "bun packages/rex-codegen/src/conformance.ts --document openrpc/fixtures/hono.openrpc.json -- <emitted unbundled CLI>",
   "test_tier": "integration",
   "verification_service": "emitted CLI as a real process + loopback Hono and tRPC servers (Bun.serve) counting requests + T2 conformance command",
   "scenario": {
    "id": "TASK-06.AC-3",
    "test_tier": "integration",
    "verification_service": "emitted CLI as a real process + loopback Hono and tRPC servers (Bun.serve) counting requests + T2 conformance command",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)"
     ]
    },
    "evidence": {
     "forms": [
      "stdout",
      "file_artifact"
     ]
    },
    "cases": [
     {
      "start_ref": "reproduction",
      "action": {
       "steps": [
        "write the criterion's failing check first and run it to watch it fail for this criterion's own reason",
        "implement the criterion in the task's named files, then run `bun packages/rex-codegen/src/conformance.ts --document openrpc/fixtures/hono.openrpc.json -- <emitted unbundled CLI>` against emitted CLI as a real process + loopback Hono and tRPC servers (Bun.serve) counting requests + T2 conformance command",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "stdin is read to EOF, up to 1 MiB (Rex's own request limit); one trailing newline is removed; the rest must be one JSON value with no newline.",
        "The CLI writes exactly one newline-ended line to stdout and exits 0 only after flushing it; it writes nothing else to stdout.",
        "A valid request object with NO id member is a notification: no stdout, exit 2, nothing sent.",
        "`bun packages/rex-codegen/src/conformance.ts --document openrpc/fixtures/hono.openrpc.json -- <emitted unbundled CLI>` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "Framing, one request per process, as AGENTS.md states it. stdin is read to EOF, up to 1 MiB (Rex's own request limit); one trailing newline is removed; the rest must be one JSON value with no newline. The CLI writes exactly one newline-ended line to stdout and exits 0 only after flushing it; it writes nothing else to stdout. A valid request object with NO id member is a notification: no stdout, exit 2, nothing sent. An explicit id null, an id that is neither a string nor a safe integer, jsonrpc other than \"2.0\", params that are neither object nor array, any JSON array (batch, including []), a second frame and an oversize frame -> one -32600 with id null; malformed or empty input -> -32700 with id null. A valid id is echoed equal (string ids stay strings). argv must be exactly [] (unbundled) or [service_id] (bundled), else -32601 with data.reason \"bad_selector\". rpc.discover is built in, is not listed in methods[], accepts params omitted, [] or {} (anything else -> -32602), needs no credential env var, and returns the selected service's committed document. Any other rpc.* -> -32601. `bun packages/rex-codegen/src/conformance.ts` passes on the emitted CLI in both packagings, for every bundled service. Against a loopback server that counts requests: a notification, a second frame, a batch, an id null, an unknown method, rpc.foo, a bad selector and invalid params each leave the count at 0."
  },
  {
   "id": "AC-4",
   "verify": "bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-4\"",
   "test_tier": "integration",
   "verification_service": "installed @trpc/server 11.35.1 + loopback tRPC fetch-adapter server + the emitted CLI process",
   "scenario": {
    "id": "TASK-06.AC-4",
    "test_tier": "integration",
    "verification_service": "installed @trpc/server 11.35.1 + loopback tRPC fetch-adapter server + the emitted CLI process",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)"
     ]
    },
    "evidence": {
     "forms": [
      "stdout",
      "file_artifact"
     ]
    },
    "cases": [
     {
      "start_ref": "reproduction",
      "action": {
       "steps": [
        "write the criterion's failing check first and run it to watch it fail for this criterion's own reason",
        "implement the criterion in the task's named files, then run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-4\"` against installed @trpc/server 11.35.1 + loopback tRPC fetch-adapter server + the emitted CLI process",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "A test imports TRPC_ERROR_CODES_BY_KEY from the installed @trpc/server (11.35.1 per bun.lock) and asserts that -32090, -32091, -32092, -32097 and -32098 are not in it and not in 400..599, and that the AGENTS.md table equ",
        "Precedence, verified on 11.35.1 (for a single call the HTTP status always equals error.data.httpStatus: NOT_FOUND 404, UNAUTHORIZED 401, BAD_REQUEST 400, METHOD_NOT_SUPPORTED 405, BAD_GATEWAY 502): the HTTP status decide",
        "2xx tRPC: {result:{data:X}} -> X; {result:{}} (a void procedure) -> result null; anything else, including an {error} envelope -> -32091 (read-only) or -32098 (state-changing).",
        "`bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-4\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "Error codes and tRPC re-coding. A test imports TRPC_ERROR_CODES_BY_KEY from the installed @trpc/server (11.35.1 per bun.lock) and asserts that -32090, -32091, -32092, -32097 and -32098 are not in it and not in 400..599, and that the AGENTS.md table equals the runtime's constants. The CLI never emits a tRPC numeric code. Precedence, verified on 11.35.1 (for a single call the HTTP status always equals error.data.httpStatus: NOT_FOUND 404, UNAUTHORIZED 401, BAD_REQUEST 400, METHOD_NOT_SUPPORTED 405, BAD_GATEWAY 502): the HTTP status decides; error.data.httpStatus is never read. 2xx tRPC: {result:{data:X}} -> X; {result:{}} (a void procedure) -> result null; anything else, including an {error} envelope -> -32091 (read-only) or -32098 (state-changing). 400-599 -> code = the status, with data.trpcCode = error.data.code only when the body is a tRPC envelope and that string is a key of TRPC_ERROR_CODES_BY_KEY; the Worker's plain 401 (no envelope) -> 401 with no trpcCode; 502 or 504 on a state-changing method -> -32098 with data.status."
  },
  {
   "id": "AC-5",
   "verify": "bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-5\"",
   "test_tier": "integration",
   "verification_service": "loopback Hono and tRPC servers + the emitted CLI process",
   "scenario": {
    "id": "TASK-06.AC-5",
    "test_tier": "integration",
    "verification_service": "loopback Hono and tRPC servers + the emitted CLI process",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)"
     ]
    },
    "evidence": {
     "forms": [
      "stdout",
      "file_artifact"
     ]
    },
    "cases": [
     {
      "start_ref": "reproduction",
      "action": {
       "steps": [
        "write the criterion's failing check first and run it to watch it fail for this criterion's own reason",
        "implement the criterion in the task's named files, then run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-5\"` against loopback Hono and tRPC servers + the emitted CLI process",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Success returns the body verbatim ([] and null preserved); 204 -> result null; 404 -> error.code 404 with data {status}.",
        "Redirects are never followed (redirect:'manual'); a 3xx -> -32091 (read-only) or -32098 (state-changing).",
        "Before send: connection refused or DNS failure -> -32090 on any method.",
        "`bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-5\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "Outcomes against loopback servers. Success returns the body verbatim ([] and null preserved); 204 -> result null; 404 -> error.code 404 with data {status}. Redirects are never followed (redirect:'manual'); a 3xx -> -32091 (read-only) or -32098 (state-changing). Before send: connection refused or DNS failure -> -32090 on any method. After send, on a state-changing method: a stall past x-rex-timeout-ms, a dropped connection, a 2xx whose body fails JSON parsing, unwrapping or the result schema -> -32098 retryable=false; the same on a read-only method -> -32090 for a stall or drop and -32091 for a bad body. -32603 is only ever emitted before send. HTTPS is required except allowLoopbackHttp; NODE_TLS_REJECT_UNAUTHORIZED=0 -> -32092 before send. Reserved headers are stripped in any letter case, even when injected through params on stdin. operation_auth[op]=null sends no auth. An unset optional header is omitted."
  },
  {
   "id": "AC-6",
   "verify": "bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-6\"",
   "test_tier": "integration",
   "verification_service": "loopback servers counting requests + the emitted CLI process",
   "scenario": {
    "id": "TASK-06.AC-6",
    "test_tier": "integration",
    "verification_service": "loopback servers counting requests + the emitted CLI process",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)",
      "the +/-(2^53-1) bound is dropped from type integer: 9007199254740992 under type \"integer\" is sent"
     ]
    },
    "evidence": {
     "forms": [
      "stdout",
      "file_artifact"
     ]
    },
    "cases": [
     {
      "start_ref": "reproduction",
      "action": {
       "steps": [
        "write the criterion's failing check first and run it to watch it fail for this criterion's own reason",
        "implement the criterion in the task's named files, then run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-6\"` against loopback servers counting requests + the emitted CLI process",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Validated against the method's Draft-07 param schemas with the CLI's inline pure-TS validator, including ECMA-262 pattern (JS RegExp with the u flag).",
        "An unknown param name, a non-empty array, [] for a method that has params, or a value under type \"integer\" outside +/-(2^53-1) -> -32602 with data.issues [{field, code}] and no value echoed; 0 HTTP requests.",
        "An explicit null (only possible on direct stdin, never from Lua) is sent as JSON null when the schema allows null, else -32602.",
        "under type \"integer\", 9007199254740991 is sent while 9007199254740992 and -9007199254740992 are each refused with issue {field, code: \"integer_out_of_range\"}, and the loopback server counts 0 requests across every refusal",
        "`bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-6\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "Params. Validated against the method's Draft-07 param schemas with the CLI's inline pure-TS validator (validateDraft07Value in jsonrpc-cli.ts: node:* imports only, no npm package), including ECMA-262 pattern (JS RegExp with the u flag). The validator asserts exactly 32 Draft-07 keywords plus $ref and the boolean schemas true and false, and no other keyword: type, const, enum, minLength, maxLength, pattern, minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf, minItems, maxItems, uniqueItems, items, additionalItems, contains, minProperties, maxProperties, required, propertyNames, properties, patternProperties, additionalProperties, dependencies, allOf, anyOf, oneOf, not, if, then and else. format and every other keyword is an annotation and refuses nothing. pattern and patternProperties compile with the u flag; minLength and maxLength count code points; const, enum and uniqueItems compare JSON values by own members in any member order; $ref resolves only #/components/schemas/<name>, read literally with ~1 and ~0 unescaped and nothing percent-decoded, and the keywords beside a $ref are ignored. The +/-(2^53-1) bound belongs to type integer only: a value satisfies type \"integer\" only when Number.isSafeInteger holds, so 9007199254740991 is sent, while 9007199254740992, -9007199254740992 and 1e21 under type \"integer\" (alone, or in a type array without \"number\") -> -32602 with issue code integer_out_of_range. Type \"number\" accepts every finite number, so 9007199254740992 and 1e21 under type \"number\" are valid and sent, as TASK-02's Lua preflight decides (R.matches_type: integer is a safe integer, number is any finite number). An unknown param name, a missing required param, a non-empty array, [] for a method that has params, a value under type \"integer\" outside +/-(2^53-1), or any other value the validator refuses -> -32602 with data.issues [{field, code}] and no value echoed; 0 HTTP requests. An absent param is left out of the HTTP request. An explicit null (only possible on direct stdin, never from Lua) is sent as JSON null when the schema allows null, else -32602. Guarantee and stop rule: the Draft-07 outcomes this task promises are the cases AC-6's check asserts and the rows of the keyword table in the ask-23 amendment, each refusal with 0 HTTP requests and each success with exactly 1. multipleOf is in the list, but this task promises no multipleOf outcome: the follow-up task split from this one by ask-23 owns exact decimal multipleOf (F-TASK-06-4). Any other difference between the validator's answer and Draft-07, including a schema member or component named \"__proto__\" (the emitted CLI embeds its document as a JS object literal), a pattern T1's reader refuses, a schema nested past 128 levels, and number text a double cannot hold exactly (the validator sees the number JSON.parse returns), is this sprint's accepted behavior and not a finding against this task; changing it needs a new owner-authorized task."
  },
  {
   "id": "AC-7",
   "verify": "bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-7\"",
   "test_tier": "integration",
   "verification_service": "loopback servers + real filesystem (FIFO, symlink, mode checks)",
   "scenario": {
    "id": "TASK-06.AC-7",
    "test_tier": "integration",
    "verification_service": "loopback servers + real filesystem (FIFO, symlink, mode checks)",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)"
     ]
    },
    "evidence": {
     "forms": [
      "stdout",
      "file_artifact"
     ]
    },
    "cases": [
     {
      "start_ref": "reproduction",
      "action": {
       "steps": [
        "write the criterion's failing check first and run it to watch it fail for this criterion's own reason",
        "implement the criterion in the task's named files, then run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-7\"` against loopback servers + real filesystem (FIFO, symlink, mode checks)",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Credentials and hooks (Bun AC5, codes re-pinned).",
        "O_NONBLOCK and checked with fstat: a regular file, owned by euid, mode 0600, <= 8192 bytes, no NUL/CRLF.",
        "With file_env set, a bad, missing, symlinked or FIFO file -> -32092 immediately, never falling back to env; with file_env unset, env is used.",
        "`bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-7\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "Credentials and hooks (Bun AC5, codes re-pinned). {file_env} files are opened O_RDONLY|O_NOFOLLOW|O_NONBLOCK and checked with fstat: a regular file, owned by euid, mode 0600, <= 8192 bytes, no NUL/CRLF. With file_env set, a bad, missing, symlinked or FIFO file -> -32092 immediately, never falling back to env; with file_env unset, env is used. Non-optional hook target env vars and paths are checked before sending (set, non-empty, no NUL/CRLF, not a symlink, parent dir exists) -> -32092 with 0 HTTP requests. write_file_from_field writes atomically: a random temp file in the same dir via O_CREAT|O_EXCL|O_NOFOLLOW 0600, fchmod, fsync, rename, temp unlinked on error. A bad field after a 2xx -> -32097 retryable=false (the remote change happened). remove_file checks a regular file owned by euid. -32092 and -32097 carry only data.reason, never a secret or a path (canary scan of stdout and stderr)."
  },
  {
   "id": "AC-8",
   "verify": "bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-8\"",
   "test_tier": "integration",
   "verification_service": "existing bun test suite",
   "scenario": {
    "id": "TASK-06.AC-8",
    "test_tier": "integration",
    "verification_service": "existing bun test suite",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)"
     ]
    },
    "evidence": {
     "forms": [
      "stdout",
      "file_artifact"
     ]
    },
    "cases": [
     {
      "start_ref": "reproduction",
      "action": {
       "steps": [
        "write the criterion's failing check first and run it to watch it fail for this criterion's own reason",
        "implement the criterion in the task's named files, then run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-8\"` against existing bun test suite",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Legacy keeps working (unchanged): buildClient (writeLua defaults to true), runtime-cli and lua-generator (now @deprecated) pass all existing tests including config-security.test.ts; src/*.ts has no service-specific strin",
        "`bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-8\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "Legacy keeps working (unchanged): buildClient (writeLua defaults to true), runtime-cli and lua-generator (now @deprecated) pass all existing tests including config-security.test.ts; src/*.ts has no service-specific strings; the package README gains a short 'Use as a rex-codegen module' section."
  }
 ]
}
-->

## Out of scope

- home-one commits (6 files written to a temporary copy only)
- gRPC module
- Node bridge and custom program hooks
- Rust
- Check mode comparing an emitted script's mode or a compiled binary's bytes (F-TASK-06-3), and exact decimal multipleOf in the CLI's validator (F-TASK-06-4). The follow-up task split from this one by ask-23 owns both, in network-module.ts, jsonrpc-cli.ts and network-module.test.ts.
- The Draft-07 corners AC-6's stop rule names: a schema member or component named "__proto__", a pattern T1's reader refuses, a schema nested past 128 levels, and number text a double cannot hold exactly. No task in this sprint owns them.

## Risks

- Error-code collision in option 1 (verified): @trpc/server 11.35.1's TRPC_ERROR_CODES_BY_KEY uses -32002 PAYMENT_REQUIRED and -32003 FORBIDDEN, the very numbers option 1 pinned for invalid_response and config_refused (it had already moved unknown_outcome off tRPC's -32001). This plan re-pins the CLI-owned codes to -32090/-32091/-32092/-32097/-32098; tRPC maps a code to an HTTP status by its last two digits, and 490-498 are not registered statuses. The OpenRPC planner should confirm the block.
- home-one main has moved from 15c1580f8 to b51d7803a. `git diff 15c1580f8 main` over apps/identity/src and apps/agent-content/worker/src is empty today, so the T7 test clones main and fails closed, naming the files, if Identity's contracts.ts or http.ts drift from 15c1580f8.
- The OpenRPC agents (open-rpc-planner, -implementer, -reviewer) are not in brain's agents folder (300 entries checked); T1 names open-rpc-implementer, so the run must supply them per run again until follow-up 3 lands.
- Dev-mode CLIs run as `#!/usr/bin/env bun` scripts, so the Rex server's PATH must contain bun. A Rex server started by launchd may not have it, and the action then fails as service_unavailable. Release builds (compiled binaries plus install-prefix or explicit command_strategy) avoid it; the docs must say so.
- Closed schemas over usage 7.5.0 and just 1.59.0 JSON break loudly on a tool upgrade that adds a field, by design (the serde-style rule); the loader checks the version first so the message is clear.
- CI runs no Rex, mise, just, wrangler or home-one, and option 1 forbids editing ci.yml, so in CI those e2e parts skip through the existing luaToolSkip rule (CI=true and tool missing, unless REQUIRE_REX=1). The real proof is the local receipt run with REQUIRE_REX=1 REQUIRE_HOME_ONE=1; CI proves install, lint, types, the linter gate, the Python module protocol and the network runtime against loopback servers.
- T7 is heavy: a shared clone plus bun install of home-one, three wrangler dev processes (Agent Content, Identity, enroll-worker) with local R2 and D1, and port collisions. Expect minutes per run and port flakiness; probe for free ports and kill process groups on exit.
- --watch knows a module's inputs only through the watch_paths the module returns (plus [watch] extras). A module that under-reports misses changes; the network module must list the router or document file, and the guide must say so.
- Emitted CLI and JSON must be Biome-clean under both clever-girl's Biome 2.6.9 and home-one's 2.6.8. Round 4 showed 2.6.8 passing on equivalent files; T6 checks 2.6.9 and T7 checks 2.6.8.

## Verification posture

Per the Supreme Rule: this task is complete only when every AC is verified against the REAL service its row names — real child processes, a real isolated Rex server, real loopback servers, real linter binaries, real filesystem checks. A criterion whose proof is a stub, a skip, or a mocked service is not met. Attach one proof row per AC (command verbatim, exit code, RED and GREEN artifact paths, the line showing the real service was hit).

## Agent instructions

1. The candidate is 9adaa26 on the TASK-06 branch. After ask-23 this contract asks for no code change on it. Every criterion it passed at review cycle 2 keeps its text, and AC-1 and AC-6 now promise only what 9adaa26 does (see `## Amendments`).
2. Implementer, if this task comes back to you:
   - Do not add multipleOf, script-mode or binary-integrity code or tests here. The follow-up task split from this one by ask-23 owns them, in the same three files.
   - Fresh GREEN logs run on the clean commit under review, each verify twice. The RED logs of cycles 1 and 2 stay valid: no criterion gained a check.
   - Run the five gates in AGENTS.md on that commit (`bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck`, `bun test`, `bash scripts/check-workflows.sh`). Every gate exits 0 and `bun test` reports `0 fail`. Do not pin a test count.
   - Do not edit any task file, SPRINT.md, or any file outside `> Files:`.
3. Reviewer:
   - Judge AC-1's check mode by its three comparisons and its stop rule. F-TASK-06-3's two shapes (a script chmod 0644, and a binary replaced by a newer 0755 script) are outside AC-1 now. Comparison (c)'s document-mtime, symlink and empty-file cases are not in AC-1's check: verify them with real `module-run` child processes, as the planner's check-mode probe in `## Amendments` does.
   - Judge AC-6 by its keyword list, the integer pin and the keyword table in `## Amendments`. AC-6's check asserts only type, pattern and the param-level rules. Verify the other rows with a probe like the planner's: one hand-built CLI made the way AC-5's header probe makes it (network-module.test.ts at 9adaa26, from line 2121: jsonrpc-cli.ts with `export ` removed, plus a CLI_SPEC), one optional body param per row, a loopback Bun.serve that counts requests, and one child process per call.
   - F-TASK-06-4 (multipleOf) is outside AC-6 now. F-TASK-06-5 is settled by the integer pin: 9007199254740992 under type "number" is valid and is sent.
   - A difference from Draft-07 outside AC-6's promises is not a finding against this task (AC-6's stop rule).

## Reading list

1. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-06/triage-1.json`, findings F-TASK-06-3, F-TASK-06-4 and F-TASK-06-5 in `cycle-2.verdict.json` beside it, and the reviewer's reproduction in `TASK-06/evidence/reviewer-cycle-2-r0/live-probes-async.log`.
2. packages/action-network-client-generator/src/network-module.ts at 9adaa26: `fileMatchesContent` (line 1066), `isCompiledBinaryFresh` (lines 1072-1109) and the check-mode branch of `runNetworkModule` (lines 1305-1338).
3. packages/action-network-client-generator/src/jsonrpc-cli.ts at 9adaa26: `deepEqual` (line 309), `resolveSchemaRef` (line 335), `matchesSchemaType` (lines 385-409), `validateDraft07Value` (lines 411-814) and `validateMethodParams` (lines 816-866). `isMultipleOf` (lines 361-383) belongs to the follow-up.
4. packages/action-network-client-generator/test/network-module.test.ts at 9adaa26: the AC-1 tests (lines 269-770), the AC-6 test (lines 2276-2462) and AC-5's inline header-probe CLI (from line 2121).
5. packages/rex-codegen/src/plugins/rex-lua/preflight.ts, `R.matches_type` (line 442): TASK-02's landed Lua rule that the integer pin matches. Read only.
6. AGENTS.md (root): `## Module CLI contract` (the -32602 row) and `## Verification gates`.

## Coding standards

- Tests drive real `module-run` and emitted CLI child processes against loopback servers that count requests. No mocked validator, filesystem or HTTP.
- The emitted CLI stays node:*-only in inline mode. No new dependency.
- Keep the diff minimal. Biome 2.6.9 clean.

## Amendments

### 2026-12-03: AC-1 and AC-6 narrow to what 9adaa26 proves; drift integrity and exact multipleOf split out (ask-23, split)

Authorized by ask ask-23 (kind revise, split or refine), source item `attempts_due:TASK-06:start`. Three attempts since this task was planned did not land it: implementer 186d2f53-74ea-442c-9947-0069b1fe1ef4 (commit 7693aba, then remediation 9adaa26), then review cycles 1 and 2 (`.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-06/cycle-1.verdict.json` and `cycle-2.verdict.json`). Triage routed the cause to the contract, target TASK-06 AC-1 and AC-6 (`triage-1.json` beside them).

**Choice: split, not refine.** The attempts proved a seam that can land. Review cycle 2 passed AC-2 to AC-5, AC-7 and AC-8 on 9adaa26. It ran all eight verify commands, killed all eight mutation controls, saw 21/21 framing probes and one live Hono call, ran 123 workspace tests with 0 fail, and confirmed F-TASK-06-1 and F-TASK-06-2 fixed. Its three open findings need two different answers:

- F-TASK-06-3 (check mode misses a script's lost execute bit and a replaced binary) and F-TASK-06-4 (multipleOf falls back to a tolerance) are real defects that need code.
- F-TASK-06-5 needs no code. It comes from the open wording "an integer outside +/-(2^53-1)", and 9adaa26 already does what this amendment pins.

The code for both defects lives in network-module.ts, jsonrpc-cli.ts and network-module.test.ts. No other task file names those files. No check of TASK-07 or TASK-08 depends on them. No positive document in openrpc/fixtures/, no loopback fixture, and neither live home-one contract TASK-07 calls has a multipleOf or a type "number" param (every number there is an integer), and TASK-07 runs check mode only on clean output. A refine would send all eight criteria through another implementation and review for a small change, while TASK-07 and TASK-08 keep waiting on this task.

**Why the loop happened.** AC-1 said "Check mode writes nothing and reports drift" without saying which file properties count as drift, so each review found one more: a deleted binary (F-TASK-06-1), then a script's mode and a replaced binary (F-TASK-06-3). AC-6 said "Validated against the method's Draft-07 param schemas" with no list of keywords and no stop rule, and it did not say which schemas the 2^53 bound covers. The reviewer applied it to every number (F-TASK-06-5). That reading refuses every number of magnitude 2^53 or more under type "number", because every such double is a whole number. It would refuse 1e21, which Draft-07 accepts, TASK-02's Lua preflight accepts, and TASK-10's conformance check passes.

**What the planner checked on 9adaa26.** On a clean copy (`git archive 9adaa26`, then `bun install --frozen-lockfile`, Bun 1.4.2), the AC-1 verify exited 0 with 3 pass and 0 fail, and the AC-6 verify exited 0 with 1 pass and 0 fail.

Check mode, through real `module-run` child processes on the AC-1 regression's Identity config (unbundled, release=true, compile=true). No check rebuilt, rewrote or chmodded a file: the backdated binary kept its mtime, the symlink stayed a symlink, and the empty file stayed empty.

| State before `--check` | drifted_files | command |
| --- | --- | --- |
| clean release output | `[]` | `dist-rel/id-cli` |
| an OpenRPC document newer than the binary | `["dist-rel/id-cli"]` | `dist-rel/id-cli` |
| the binary is a symlink to the real binary | `["dist-rel/id-cli"]` | `dist-rel/id-cli` |
| the binary is an empty 0755 file | `["dist-rel/id-cli"]` | `dist-rel/id-cli` |
| clean output, release=false | `[]` | `out-rel/cli/index.ts` |
| F-TASK-06-3: the script chmod 0644, release=false | `[]` (outside AC-1 now) | `out-rel/cli/index.ts` |
| F-TASK-06-3: the binary replaced by a newer 0755 `exit 7` script | `[]` (outside AC-1 now) | `dist-rel/id-cli` |

AC-1's own check already covers a deleted binary, a binary older than cli/index.ts, a 0644 binary, edited script text and edited document text.

The validator, through one hand-built CLI made the way AC-5's header probe makes it, with one optional body param per row and a loopback server that counts requests. 109 cases ran as real child processes. All 102 that assert an outcome gave the Draft-07 answer: each refusal was -32602 with the issue code shown and 0 requests, and each success sent exactly 1 request. This table is the keyword guarantee AC-6 names:

| Keyword | Schema | Sent | Refused: value, issue code |
| --- | --- | --- | --- |
| type | `"string"` | `"a"` | `1` and `null`: invalid_type |
| type | `"boolean"`, `"object"`, `"array"` | | `"true"`, `[]`, `{}`: invalid_type |
| type | `"null"`, `["string","null"]` | `null` | |
| type | `"integer"` | `3`, `1.0`, `9007199254740991`, `-9007199254740991` | `3.5`: invalid_type; `9007199254740992`, `-9007199254740992`, `1e21`: integer_out_of_range |
| type | `["integer","null"]` | | `9007199254740992`: integer_out_of_range |
| type | `"number"` | `2.5`, `9007199254740992`, `1e21` | `"1"`: invalid_type |
| type | `["number","integer"]` | `9007199254740992` | |
| const | `{"k":"v","n":[1,2]}`; `1` | `{"n":[1,2],"k":"v"}`; `1.0` | `{"k":"w"}` under `{"k":"v"}`: const_mismatch |
| enum | `["a",1,{"x":1}]` | `{"x":1}` | `"b"` under `["a",1]`: enum_mismatch |
| minLength | `2` | `"😀a"` | `"a"`: min_length |
| maxLength | `1` | `"😀"` | `"ab"`: max_length |
| pattern | `"^\\p{Lu}+$"`; `"b"` | `"ÄB"`; `"abc"` | `"ab"`: pattern_mismatch |
| minimum, maximum | `1`, `5` | `1`, `5`, and `"x"` (a non-number) | `0.5`: minimum; `6`: maximum |
| exclusiveMinimum, exclusiveMaximum | `0`, `10` | `0.1` | `0`: exclusive_minimum; `10`: exclusive_maximum |
| minItems, maxItems | `1`, `2` | | `[]`: min_items; `[1,2,3]`: max_items |
| uniqueItems | `true` | `[1,2]` | `[{"a":1,"b":2},{"b":2,"a":1}]` and `[1,1.0]`: unique_items |
| items | `{"type":"integer"}` | `[1,2]` | `[1,"x"]`: invalid_type at `[1]` |
| items (tuple), additionalItems | `[{"type":"string"},{"type":"integer"}]` with additionalItems `false`; `[{"type":"string"}]` with additionalItems `{"type":"boolean"}`; additionalItems `false` beside a single items schema | `["a",1]`, `["a"]`; `["a",true]`; `["a","b"]` (ignored without a tuple) | `["a","b"]` under the two-item tuple: invalid_type; `["a",1]` past a one-item tuple with additionalItems `false`: forbidden_value; `["a","x"]`: invalid_type |
| contains | `{"type":"string"}` | `[1,"a"]` | `[1,2]` and `[]`: contains |
| minProperties, maxProperties | `1`, `1` | | `{}`: min_properties; `{"a":1,"b":2}`: max_properties |
| required | `["a"]`; `["constructor"]` | `{"a":1}` | `{}`: missing_required, for both |
| propertyNames | `{"pattern":"^[a-z]+$"}` | `{"ab":1}` | `{"A":1}`: property_names |
| properties | `{"a":{"type":"integer"}}` | `{"a":1,"z":"free"}` | `{"a":"x"}`: invalid_type |
| patternProperties | `{"^x_":{"type":"string"}}` | `{"x_1":"s"}` | `{"x_1":1}`: invalid_type |
| additionalProperties | `false` beside properties `a` and patternProperties `^p`; `{"type":"string"}` | `{"a":1,"p1":2}`; `{"b":"s"}` | `{"b":1}`: additional_property; `{"b":1}`: invalid_type |
| dependencies | `{"a":["b"]}`; `{"a":{"required":["c"]}}` | `{"a":1,"b":2}`, `{"z":1}`; `{"a":1,"c":1}` | `{"a":1}`: dependencies; `{"a":1}`: missing_required |
| allOf | `[{"minimum":1},{"maximum":3}]` | `2` | `4`: maximum |
| anyOf | `[{"type":"string"},{"type":"integer"}]` | `1` | `true`: any_of |
| oneOf | `[{"type":"integer"},{"minimum":0}]` | `-1` | `1` (both match) and `-0.5` (neither): one_of |
| not | `{"type":"string"}` | `1` | `"a"`: not |
| if, then, else | if `{"type":"string"}`, then `{"minLength":2}`, else `{"minimum":0}`; then `{"minimum":5}` with no if | `"ab"`, `1`; `1` (then without if is ignored) | `"a"`: min_length; `-1`: minimum |
| $ref | `#/components/schemas/Pos` (integer, minimum 1); a recursive Node (`c` is an array of Node); Pos beside `"maximum":0` | `1`; Node three levels deep; `3` (the sibling is ignored) | `0`: minimum; a `1` three levels down in Node: invalid_type |
| boolean schemas | `true`; `false`; a property schema `false` | any value under `true` | `1` under `false` and `{"a":1}` under the property: forbidden_value |
| format | `{"type":"string","format":"email"}` | `"not-an-email"` | |
| param level | a required string param | | missing: missing_required; `null`: invalid_type |

multipleOf, recorded and not promised: 0.3 under 0.1, 1e21 under 1, 1.15 under 0.01 and 3e-7 under 1e-7 were sent, and 0.31 under 0.1 and 1e17 under 3 were refused. Those six match Draft-07. 1e-13 under 1 was sent, which Draft-07 refuses. That is F-TASK-06-4, and the follow-up owns it.

**What changed.**

- **AC-1 (both copies).** "Check mode writes nothing and reports drift" now names its three comparisons: document text, script text, and for release=true with compile=true, the binary's lstat type, size, execute bit and mtime against its sources. A stop rule says what check mode does not compare. The AC-1 scenario gains one must-observe line for the release regression 9adaa26 already passes, and one negative control.
- **AC-6 (both copies).** The validator's closed list of 32 keywords plus $ref and boolean schemas, how pattern, length, equality and $ref are read, the integer pin, the guarantee (AC-6's check plus the table above) and a stop rule. "An integer outside +/-(2^53-1)" now reads "a value under type "integer" outside +/-(2^53-1)" in the text and its must-observe line. The AC-6 scenario gains one must-observe line for the integer cases 9adaa26 already passes, and one negative control.
- **Out of scope** gains the split-out work and the Draft-07 corners no task owns.
- **Agent instructions, Reading list and Coding standards** are new.

remainder of split: check mode also compares each emitted CLI script's mode (drift unless exactly 0755) and each release binary's bytes against a SHA-256 recorded when generate compiles it, without rebuilding or running the binary (closing F-TASK-06-3: a script chmod 0644 and a binary replaced by a newer 0755 script that exits 7 are each reported as drift), and the inline validator decides multipleOf exactly on the decimal digits Number.prototype.toString prints, in BigInt with no tolerance and no npm package, as TASK-10's isDecimalMultipleOf in packages/rex-codegen/src/conformance.ts does (closing F-TASK-06-4: 1e-13 refused and 1e21 sent under 1, 0.3 sent and 0.31 refused under 0.1, 1e17 refused under 3, each refusal with 0 HTTP requests), in packages/action-network-client-generator/src/network-module.ts, src/jsonrpc-cli.ts and test/network-module.test.ts.

**Not changed:** the objective, the text of AC-2 to AC-5, AC-7 and AC-8, all eight verify commands, the Test Criteria table, the `reproduction` fixture, the 8 write paths, the dependencies on TASK-01, TASK-02 and TASK-05, and the AGENT line.

**What this sprint accepts until the follow-up lands.** A param with more than 12 decimal places can pass multipleOf when Draft-07 refuses it, so 1e-13 under multipleOf 1 is sent to the service. `--check` reports clean output for an emitted script that lost its execute bit, which Rex then cannot start, and for a compiled binary replaced by a newer non-empty executable. No fixture, gate step, or check in TASK-07 or TASK-08 runs into any of these.

## Handoff

```json
{
  "task": "TASK-06",
  "commit_sha": "737b4a600b7c950ea7de2302be37942efa837c41",
  "done": "Re-verified clean branch tip 737b4a600b7c950ea7de2302be37942efa837c41 (the clean ask-23 trunk merge onto cycle-2 candidate 9adaa26767de2e54485412cfbc17979e58c3fdab with zero diff in packages/action-network-client-generator) against the narrowed TASK-06 contract with zero repository modifications. All eight AC verification commands passed twice deterministically on 737b4a600b7c950ea7de2302be37942efa837c41 (AC-1, AC-3 including T2 conformance against updated packages/rex-codegen/src/conformance.ts, AC-4, and AC-8 in implementer-cycle-3/green/ac-{1,3,4,8}.log; AC-2, AC-5, AC-6, and AC-7 in implementer-cycle-3/green/ac-{2,5,6,7}-run2.log beside the retained earlier host-load timeout logs), narrow real-process probes verified AC-1's extra comparison (c) cases and AC-6's integer-vs-number pin (implementer-cycle-3/diag-execve-latency.log), and all five AGENTS.md gates exited 0 on clean 737b4a600b7c950ea7de2302be37942efa837c41 (bun install --frozen-lockfile, Biome 2.6.9 lint, TypeScript typecheck across both packages, full workspace bun test reporting 0 fail, and bash scripts/check-workflows.sh in implementer-cycle-3/green/gates.log).",
  "deviations": [
    "Per TASK-06.md Agent instructions #1-#2, made zero code or test edits on clean branch tip 737b4a600b7c950ea7de2302be37942efa837c41; cycle-1 and cycle-2 RED logs remain intact under implementer-cycle-1/red/ and implementer-cycle-2/red/, and fresh cycle-3 deterministic GREEN receipts for AC-2, AC-5, AC-6, and AC-7 are written with a -run2.log suffix beside the retained earlier host-load timeout logs under implementer-cycle-3/green/."
  ],
  "concerns": [
    "Emitted CLI TypeScript files are formatted by formatTsLiteral in packages/action-network-client-generator/src/network-module.ts and pass clever-girl's Biome 2.6.9; TASK-07 should also verify them against home-one's Biome 2.6.8.",
    "Until the ask-23 follow-up task lands, check mode does not report permission-only script drift or replaced release-binary bytes (packages/action-network-client-generator/src/network-module.ts:1066-1109,1305-1338), and isMultipleOf (packages/action-network-client-generator/src/jsonrpc-cli.ts:361-383) retains its tolerance fallback for sub-1e-12 remainders.",
    "Under heavy concurrent macOS host load, first-execve() provenance scanning on freshly written 0755 scripts and compiled binaries can take 3-5s before JS starts, which can occasionally trip packages/action-network-client-generator/test/network-module.test.ts:2643-2657 (unwarmed 3000ms/<2500ms check on badFileCases[0]) and default 5000ms per-test timeouts at :270, :781, :1612, and :2277.",
    "Pre-send vs post-send transport error classification in packages/action-network-client-generator/src/jsonrpc-cli.ts relies on Bun 1.4.2 fetch() error codes and should be re-verified when upgrading Bun."
  ],
  "findings": [
    "Clean branch tip 737b4a600b7c950ea7de2302be37942efa837c41 is byte-identical to 9adaa26767de2e54485412cfbc17979e58c3fdab across all 8 write_allowed files in packages/action-network-client-generator/ (`git diff --stat 9adaa26767de2e54485412cfbc17979e58c3fdab HEAD -- packages/action-network-client-generator` is empty) and the merge-base-to-HEAD diff touches exactly those 8 files.",
    "review_rules.py list against all 8 write_allowed paths returned root AGENTS.md with status no-section and zero rules.",
    "Narrow real-process probes on 737b4a600b7c950ea7de2302be37942efa837c41 (implementer-cycle-3/diag-execve-latency.log) verified AC-1 comparison (c) extra cases (OpenRPC document newer than binary, symlink binary, empty 0755 binary each reported as drift without writing/modifying; clean release=false returned []) and AC-6's integer-vs-number pin (type 'integer' sent 9007199254740991 and refused 9007199254740992, -9007199254740992, and 1e21 with integer_out_of_range and 0 requests; type 'number' and ['number','integer'] sent 9007199254740992 and 1e21 with 1 request each).",
    "Earlier cycle-3 timing failures under concurrent macOS host load (retained in implementer-cycle-3/recovery-note.md and driver-cycle-3/recovery-note.md) were traced via timestamped probes to pre-JS macOS first-execve() scanning (3189ms-5280ms pre-JS vs 0-1ms JS runtime and 8-15ms warm execve()); after load settled, AC-2, AC-5, AC-6, and AC-7 each passed twice deterministically in implementer-cycle-3/green/ac-{2,5,6,7}-run2.log.",
    "All five AGENTS.md gates exited 0 on clean 737b4a600b7c950ea7de2302be37942efa837c41 in implementer-cycle-3/green/gates.log: bun install --frozen-lockfile (no changes), bun run lint (Biome 2.6.9 Checked 56 files, 0 fixes), bun run typecheck (exit 0 across both workspaces), full workspace bun test (0 fail), and bash scripts/check-workflows.sh (exit 0).",
    "Installed @trpc/server 11.35.1 exports TRPC_ERROR_CODES_BY_KEY from @trpc/server/rpc with 21 keys, none colliding with -32090, -32091, -32092, -32097, -32098, or 400..599."
  ],
  "scope_impact": [],
  "feedback": []
}
```
