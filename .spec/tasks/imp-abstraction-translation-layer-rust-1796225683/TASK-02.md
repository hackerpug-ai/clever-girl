# TASK-02: Generate Rex Lua: the rex-lua plugin, both runners, the preflight validator and the conformance checker

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer + bun-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: feature
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-01 (needs 01's strict reader, the fixtures and the pinned contract the plugin maps from)
> Files: packages/rex-codegen/src/plugins/rex-lua/index.ts, packages/rex-codegen/src/plugins/rex-lua/escape.ts, packages/rex-codegen/src/plugins/rex-lua/preflight.ts, packages/rex-codegen/src/plugins/rex-lua/runners.ts, packages/rex-codegen/src/registry.ts, packages/rex-codegen/src/index.ts, packages/rex-codegen/src/conformance.ts, packages/rex-codegen/test/helpers.ts, packages/rex-codegen/test/fixtures/fixture-cli.ts, packages/rex-codegen/test/lua-rex.e2e.test.ts, packages/rex-codegen/test/conformance.test.ts
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts, chunk T2)

## Context

This task makes the generator emit Rex Lua: the rex-lua output plugin, the argv runner for direct CLIs, the Lua 5.1 preflight validator, and the one conformance command that CI, module authors and later tasks all run. Every mapping rule (action names, request encoding, response-to-outcome mapping by the pinned error table, the canary rule) comes from the binding scope's T2, with the live 2026-12-02 Rex probes (null args dropped, [] vs {}) baked into the rules.

Root cause summary: Lua generation is coupled inside clever-girl's Bun network-client builder (src/builder.ts:340 -> src/lua-generator.ts) with no OpenRPC-only Rust generator framework (dual OpenRPC + direct argv CLI readers, unified config, dual near-source/bundle presets), no generic x-http JSON-RPC pass-through CLI supporting bundled/unbundled packaging with file_env/hooks, no OpenRPC 1.4.1 lint gate, and no docs/how-it-works.md, docs/building-modules.md, updated CONTRIBUTING.md, or root AGENTS.md.

The owner asked for an abstraction of the translation layer: one tool that reads any command-line program with a strongly typed interface and writes Rex Lua actions that match that interface and run the program through rex.exec. Today that logic is coupled inside clever-girl's network-client builder (src/builder.ts -> src/lua-generator.ts), with no OpenRPC contract, no generic JSON-RPC module runtime, no lint gate and no docs. The owner's pinned decisions D1-D19 rebuild it in TypeScript on Bun, OpenRPC as the only generator input contract, modules translate their own source contracts.

Task order follows the binding scope's depends_on.

For full reproduction evidence, considered alternatives, challenger notes and the pinned decisions D1-D19, READ the binding scope named on the `> Scope:` line above (durable ScopeState JSON per brain/docs/SCOPESTATE-CONTRACT.md). That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: OpenRPC-to-action mapping, from fixture-cli's rpc.discover document read by T1's reader. Action name: the input's prefix, '_', then the method name lowercased with every character outside [a-z0-9_] turned into '_'; a duplicate is a generation error naming both methods. title = summary; description = description; keywords = x-rex-keywords joined with single spaces (Rex refuses a table: 'field "keywords" must be a string'), else the method name's words; category = the method's x-rex-category, else the root's, else the input id. Output passes `rex config check --json` with 0 errors and 0 warnings. `rex do` returns the result bytes verbatim: null, [], {}, any top-level key order, and `null` for a 204-style result. Two generations are byte-identical.
- [ ] AC-2: Request encoding. Lua writes exactly one line `{"jsonrpc":"2.0","id":1,"method":<m>,"params":<object>}` plus a newline. params is always an object ({} for zero-param methods), never an array, never omitted. Lua never writes JSON null: Rex drops null-valued args before Lua runs (verified live 2026-12-02: --args '{"x":null,"y":[]}' arrives as y = an empty table, no x), so an absent arg stays absent. An empty table is written as [] where the schema says array and {} where it says object (rex.json.encode alone writes {}). Integer args outside +/-(2^53-1) are refused in Lua. Generation refuses a method that has a REQUIRED param whose schema admits null, naming the method and param, because Lua cannot send null. argv is only [cli] or [cli, service_id], never an HTTP verb or path. The rex.exec timeout is x-rex-timeout-ms + 2000.
- [ ] AC-3: Response checks and mapping by code (error_code_table). A response is trusted only if stdout is exactly one line ending in a newline, the exit code is 0, jsonrpc is "2.0", exactly one of result and error is present, and id is 1, or id is null only together with error -32700 or -32600. Mapping: result -> the result bytes; 400-599 -> rpc_error with rpc_code and status; -32700, -32600, -32601, -32602 and -32603 -> rpc_error with rpc_code (not executed); -32090 -> service_unavailable retryable=true; -32091 -> invalid_response; -32092 -> config_refused; -32097 -> hook_failed retryable=false; -32098 -> unknown_outcome retryable=false; any other code -> treated as a corrupt reply. A corrupt reply, a timeout, a signal, a non-zero exit, empty stdout or a wrong id -> unknown_outcome retryable=false when x-rex-mutating is true, otherwise service_unavailable. rex.exec returning nil -> service_unavailable. fixture-cli drives each case.
- [ ] AC-4: One allowlisted error shape: {ok=false, error, reason?, rpc_code?, status?, exit_code?, retryable?, issues? (field and code only)}. error.data.body, error.message and stderr are never copied. A canary written to fixture-cli's stderr, error.message and error.data appears in 0 Lua error strings and 0 lines of the isolated Rex server log.
- [ ] AC-5: Lua 5.1 preflight refuses these before rex.exec (fixture-cli's call-count file stays at 0): missing required args, enum/const violations, additionalProperties=false, float-as-int, NaN and +/-Inf, string and number bounds, nested object/array/anyOf/oneOf violations, sparse or string-keyed arrays, NUL bytes in any string or key, and unset OR empty required env refs in single and any-of {file_env, env} groups, without reading any file. What Lua does not check is checked by the CLI, which answers -32602 with the call count still 0: ECMA-262 `pattern`, and a recursive $ref past its first repeat (Lua checks down to the first repeat). Both are shown with fixture-cli.
- [ ] AC-6: Argv runner for direct CLIs (unchanged from the Bun plan): argv table, no shell; --k=v, --k v, repeated, --no-k, count and bool-only flags; -- before positionals when the spec allows it; a '-'-leading positional refused when double_dash is off, and a '-'-leading value refused in --k v form; '=' refused in key=value keys; non-zero exit -> exit_failed with exit_code; a timeout on a state-changing command -> unknown_outcome retryable=false. fixture-cli's argv mode echoes its argv as JSON, so the exact argv is asserted. Every non-ASCII or control byte is written as \ddd, never \uXXXX. command_strategy install-prefix, path-lookup, relative-to-lua (debug.getinfo(1,'S').source with an optional leading '@' stripped) and explicit each run in Rex.
- [ ] AC-7: Conformance checker, the one command CI and module authors run: `bun packages/rex-codegen/src/conformance.ts --document <doc.json> [--calls <calls.json>] [--report <out.json>] -- <cli argv...>`. Its framing probes call only rpc.discover or method names absent from the document, so they never run a product method: discover with params omitted, [] and {} deep-equals --document; a string id and a numeric id are echoed equal; explicit id null -> -32600 with id null; id 1.5 -> -32600; a notification -> no stdout, exit 2; a batch [req] and an empty batch [] -> one -32600 object (not an array), id null; two frames -> one -32600 line; '{' and empty stdin -> -32700 with id null; jsonrpc "1.0" -> -32600; params "x" -> -32600; a frame over 1 MiB -> -32600; an absent method -> -32601; rpc.nope -> -32601; discover with params {"x":1} or [1] -> -32602. Every reply must be one newline-ended line, result XOR error, an integer code from the document or the pinned table, and exit 0. --calls runs listed product calls and validates successes with z.fromJSONSchema (zod is already a dependency; verified on 4.6.7 for draft-07 tuples, integers and null unions). The report is written before a failing exit. It passes on fixture-cli. Each FIXTURE_MISBEHAVE mode makes it exit 1 naming that probe: answers a notification, answers a batch with an array, echoes a string id as a number, writes two lines, exits 1 after a valid reply, omits jsonrpc, returns both result and error, serves a different document from discover, accepts rpc.foo.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | OpenRPC-to-action mapping, from fixture-cli's rpc.discover document read by T1's reader. | AC-1 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t "AC-1"` | [ ] TRUE [ ] FALSE |
| 2 | Request encoding. | AC-2 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t "AC-2"` | [ ] TRUE [ ] FALSE |
| 3 | Response checks and mapping by code (error_code_table). | AC-3 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t "AC-3"` | [ ] TRUE [ ] FALSE |
| 4 | One allowlisted error shape: {ok=false, error, reason?, rpc_code?, status?, exit_code?, retryable?, issues? (field and code only)}. | AC-4 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t "AC-4"` | [ ] TRUE [ ] FALSE |
| 5 | Lua 5.1 preflight refuses these before rex.exec (fixture-cli's call-count file stays at 0): missing required args, enum/const violations, additionalProperties=false, float-as-int, NaN and +/-Inf, string and number bounds, nested object/arra… | AC-5 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t "AC-5"` | [ ] TRUE [ ] FALSE |
| 6 | Argv runner for direct CLIs (unchanged from the Bun plan): argv table, no shell; --k=v, --k v, repeated, --no-k, count and bool-only flags; -- before positionals when the spec allows it; a '-'-leading positional refused when double_dash is … | AC-6 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t "AC-6"` | [ ] TRUE [ ] FALSE |
| 7 | Conformance checker, the one command CI and module authors run: `bun packages/rex-codegen/src/conformance.ts --document <doc.json> [--calls <calls.json>] [--report <out.json>] -- <cli argv...>`. | AC-7 | `bun packages/rex-codegen/src/conformance.ts --document openrpc/fixtures/identity.openrpc.json -- bun packages/rex-codegen/test/fixtures/fixture-cli.ts` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-02",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "After T1: the strict reader (src/openrpc.ts), module-protocol.ts, openrpc/rules.yml and the three fixtures exist; packages/rex-codegen has no rex-lua plugin, no runners, no conformance.ts. fixture-cli.ts does not exist yet. An isolated rex 1.0.0-preview.1 server is reachable with REX_AUTOSTART=0, a temp HOME and socket, ~/.config/rex untouched.",
   "seed_method": "cli",
   "records": [
    "`test -f packages/rex-codegen/src/openrpc.ts` exits 0",
    "`test -f packages/rex-codegen/src/plugins/rex-lua/index.ts` exits 1",
    "`test -f packages/rex-codegen/src/conformance.ts` exits 1",
    "`openrpc-linter lint openrpc/fixtures/identity.openrpc.json -r openrpc/rules.yml --format json` exits 0",
    "`rex version` prints rex 1.0.0-preview.1 as its first line"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/rex-codegen/src/plugins/rex-lua/index.ts",
   "packages/rex-codegen/src/plugins/rex-lua/escape.ts",
   "packages/rex-codegen/src/plugins/rex-lua/preflight.ts",
   "packages/rex-codegen/src/plugins/rex-lua/runners.ts",
   "packages/rex-codegen/src/registry.ts",
   "packages/rex-codegen/src/index.ts",
   "packages/rex-codegen/src/conformance.ts",
   "packages/rex-codegen/test/helpers.ts",
   "packages/rex-codegen/test/fixtures/fixture-cli.ts",
   "packages/rex-codegen/test/lua-rex.e2e.test.ts",
   "packages/rex-codegen/test/conformance.test.ts"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-1\"",
   "test_tier": "e2e",
   "verification_service": "rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts as a real child process",
   "scenario": {
    "id": "TASK-02.AC-1",
    "test_tier": "e2e",
    "verification_service": "rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts as a real child process",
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
        "implement the criterion in the task's named files, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-1\"` against rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts as a real child process",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "OpenRPC-to-action mapping, from fixture-cli's rpc.discover document read by T1's reader.",
        "Action name: the input's prefix, '_', then the method name lowercased with every character outside [a-z0-9_] turned into '_'; a duplicate is a generation error naming both methods.",
        "title = summary; description = description; keywords = x-rex-keywords joined with single spaces (Rex refuses a table: 'field \"keywords\" must be a string'), else the method name's words; category = the method's x-rex-cate",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-1\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)"
       ]
      }
     }
    ]
   },
   "text": "OpenRPC-to-action mapping, from fixture-cli's rpc.discover document read by T1's reader. Action name: the input's prefix, '_', then the method name lowercased with every character outside [a-z0-9_] turned into '_'; a duplicate is a generation error naming both methods. title = summary; description = description; keywords = x-rex-keywords joined with single spaces (Rex refuses a table: 'field \"keywords\" must be a string'), else the method name's words; category = the method's x-rex-category, else the root's, else the input id. Output passes `rex config check --json` with 0 errors and 0 warnings. `rex do` returns the result bytes verbatim: null, [], {}, any top-level key order, and `null` for a 204-style result. Two generations are byte-identical."
  },
  {
   "id": "AC-2",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-2\"",
   "test_tier": "e2e",
   "verification_service": "rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts echoing the exact stdin bytes it received",
   "scenario": {
    "id": "TASK-02.AC-2",
    "test_tier": "e2e",
    "verification_service": "rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts echoing the exact stdin bytes it received",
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
        "implement the criterion in the task's named files, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-2\"` against rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts echoing the exact stdin bytes it received",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Lua writes exactly one line `{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":<m>,\"params\":<object>}` plus a newline.",
        "Lua never writes JSON null: Rex drops null-valued args before Lua runs (verified live 2026-12-02: --args '{\"x\":null,\"y\":[]}' arrives as y = an empty table, no x), so an absent arg stays absent.",
        "Integer args outside +/-(2^53-1) are refused in Lua.",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-2\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)"
       ]
      }
     }
    ]
   },
   "text": "Request encoding. Lua writes exactly one line `{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":<m>,\"params\":<object>}` plus a newline. params is always an object ({} for zero-param methods), never an array, never omitted. Lua never writes JSON null: Rex drops null-valued args before Lua runs (verified live 2026-12-02: --args '{\"x\":null,\"y\":[]}' arrives as y = an empty table, no x), so an absent arg stays absent. An empty table is written as [] where the schema says array and {} where it says object (rex.json.encode alone writes {}). Integer args outside +/-(2^53-1) are refused in Lua. Generation refuses a method that has a REQUIRED param whose schema admits null, naming the method and param, because Lua cannot send null. argv is only [cli] or [cli, service_id], never an HTTP verb or path. The rex.exec timeout is x-rex-timeout-ms + 2000."
  },
  {
   "id": "AC-3",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-3\"",
   "test_tier": "e2e",
   "verification_service": "rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts",
   "scenario": {
    "id": "TASK-02.AC-3",
    "test_tier": "e2e",
    "verification_service": "rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts",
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
        "implement the criterion in the task's named files, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-3\"` against rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "A response is trusted only if stdout is exactly one line ending in a newline, the exit code is 0, jsonrpc is \"2.0\", exactly one of result and error is present, and id is 1, or id is null only together with error -32700 o",
        "Mapping: result -> the result bytes; 400-599 -> rpc_error with rpc_code and status; -32700, -32600, -32601, -32602 and -32603 -> rpc_error with rpc_code (not executed); -32090 -> service_unavailable retryable=true; -3209",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-3\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)"
       ]
      }
     }
    ]
   },
   "text": "Response checks and mapping by code (error_code_table). A response is trusted only if stdout is exactly one line ending in a newline, the exit code is 0, jsonrpc is \"2.0\", exactly one of result and error is present, and id is 1, or id is null only together with error -32700 or -32600. Mapping: result -> the result bytes; 400-599 -> rpc_error with rpc_code and status; -32700, -32600, -32601, -32602 and -32603 -> rpc_error with rpc_code (not executed); -32090 -> service_unavailable retryable=true; -32091 -> invalid_response; -32092 -> config_refused; -32097 -> hook_failed retryable=false; -32098 -> unknown_outcome retryable=false; any other code -> treated as a corrupt reply. A corrupt reply, a timeout, a signal, a non-zero exit, empty stdout or a wrong id -> unknown_outcome retryable=false when x-rex-mutating is true, otherwise service_unavailable. rex.exec returning nil -> service_unavailable. fixture-cli drives each case."
  },
  {
   "id": "AC-4",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-4\"",
   "test_tier": "e2e",
   "verification_service": "rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) log capture + fixture-cli.ts",
   "scenario": {
    "id": "TASK-02.AC-4",
    "test_tier": "e2e",
    "verification_service": "rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) log capture + fixture-cli.ts",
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
        "implement the criterion in the task's named files, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-4\"` against rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) log capture + fixture-cli.ts",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "A canary written to fixture-cli's stderr, error.message and error.data appears in 0 Lua error strings and 0 lines of the isolated Rex server log.",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-4\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)"
       ]
      }
     }
    ]
   },
   "text": "One allowlisted error shape: {ok=false, error, reason?, rpc_code?, status?, exit_code?, retryable?, issues? (field and code only)}. error.data.body, error.message and stderr are never copied. A canary written to fixture-cli's stderr, error.message and error.data appears in 0 Lua error strings and 0 lines of the isolated Rex server log."
  },
  {
   "id": "AC-5",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-5\"",
   "test_tier": "e2e",
   "verification_service": "rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts",
   "scenario": {
    "id": "TASK-02.AC-5",
    "test_tier": "e2e",
    "verification_service": "rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts",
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
        "implement the criterion in the task's named files, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-5\"` against rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Lua 5.1 preflight refuses these before rex.exec (fixture-cli's call-count file stays at 0): missing required args, enum/const violations, additionalProperties=false, float-as-int, NaN and +/-Inf, string and number bounds",
        "What Lua does not check is checked by the CLI, which answers -32602 with the call count still 0: ECMA-262 `pattern`, and a recursive $ref past its first repeat (Lua checks down to the first repeat).",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-5\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)"
       ]
      }
     }
    ]
   },
   "text": "Lua 5.1 preflight refuses these before rex.exec (fixture-cli's call-count file stays at 0): missing required args, enum/const violations, additionalProperties=false, float-as-int, NaN and +/-Inf, string and number bounds, nested object/array/anyOf/oneOf violations, sparse or string-keyed arrays, NUL bytes in any string or key, and unset OR empty required env refs in single and any-of {file_env, env} groups, without reading any file. What Lua does not check is checked by the CLI, which answers -32602 with the call count still 0: ECMA-262 `pattern`, and a recursive $ref past its first repeat (Lua checks down to the first repeat). Both are shown with fixture-cli."
  },
  {
   "id": "AC-6",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-6\"",
   "test_tier": "e2e",
   "verification_service": "rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts argv mode",
   "scenario": {
    "id": "TASK-02.AC-6",
    "test_tier": "e2e",
    "verification_service": "rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts argv mode",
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
        "implement the criterion in the task's named files, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-6\"` against rex 1.0.0-preview.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts argv mode",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Argv runner for direct CLIs (unchanged from the Bun plan): argv table, no shell; --k=v, --k v, repeated, --no-k, count and bool-only flags; -- before positionals when the spec allows it; a '-'-leading positional refused ",
        "command_strategy install-prefix, path-lookup, relative-to-lua (debug.getinfo(1,'S').source with an optional leading '@' stripped) and explicit each run in Rex.",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-6\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)"
       ]
      }
     }
    ]
   },
   "text": "Argv runner for direct CLIs (unchanged from the Bun plan): argv table, no shell; --k=v, --k v, repeated, --no-k, count and bool-only flags; -- before positionals when the spec allows it; a '-'-leading positional refused when double_dash is off, and a '-'-leading value refused in --k v form; '=' refused in key=value keys; non-zero exit -> exit_failed with exit_code; a timeout on a state-changing command -> unknown_outcome retryable=false. fixture-cli's argv mode echoes its argv as JSON, so the exact argv is asserted. Every non-ASCII or control byte is written as \\ddd, never \\uXXXX. command_strategy install-prefix, path-lookup, relative-to-lua (debug.getinfo(1,'S').source with an optional leading '@' stripped) and explicit each run in Rex."
  },
  {
   "id": "AC-7",
   "verify": "bun packages/rex-codegen/src/conformance.ts --document openrpc/fixtures/identity.openrpc.json -- bun packages/rex-codegen/test/fixtures/fixture-cli.ts",
   "test_tier": "integration",
   "verification_service": "fixture-cli.ts as a real child process, in both its correct and misbehaving modes",
   "scenario": {
    "id": "TASK-02.AC-7",
    "test_tier": "integration",
    "verification_service": "fixture-cli.ts as a real child process, in both its correct and misbehaving modes",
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
        "implement the criterion in the task's named files, then run `bun packages/rex-codegen/src/conformance.ts --document openrpc/fixtures/identity.openrpc.json -- bun packages/rex-codegen/test/fixtures/fixture-cli.ts` against fixture-cli.ts as a real child process, in both its correct and misbehaving modes",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Conformance checker, the one command CI and module authors run: `bun packages/rex-codegen/src/conformance.ts --document <doc.json> [--calls <calls.json>] [--report <out.json>] -- <cli argv...>`.",
        "Its framing probes call only rpc.discover or method names absent from the document, so they never run a product method: discover with params omitted, [] and {} deep-equals --document; a string id and a numeric id are ech",
        "Every reply must be one newline-ended line, result XOR error, an integer code from the document or the pinned table, and exit 0.",
        "`bun packages/rex-codegen/src/conformance.ts --document openrpc/fixtures/identity.openrpc.json -- bun packages/rex-codegen/test/fixtures/fixture-cli.ts` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)"
       ]
      }
     }
    ]
   },
   "text": "Conformance checker, the one command CI and module authors run: `bun packages/rex-codegen/src/conformance.ts --document <doc.json> [--calls <calls.json>] [--report <out.json>] -- <cli argv...>`. Its framing probes call only rpc.discover or method names absent from the document, so they never run a product method: discover with params omitted, [] and {} deep-equals --document; a string id and a numeric id are echoed equal; explicit id null -> -32600 with id null; id 1.5 -> -32600; a notification -> no stdout, exit 2; a batch [req] and an empty batch [] -> one -32600 object (not an array), id null; two frames -> one -32600 line; '{' and empty stdin -> -32700 with id null; jsonrpc \"1.0\" -> -32600; params \"x\" -> -32600; a frame over 1 MiB -> -32600; an absent method -> -32601; rpc.nope -> -32601; discover with params {\"x\":1} or [1] -> -32602. Every reply must be one newline-ended line, result XOR error, an integer code from the document or the pinned table, and exit 0. --calls runs listed product calls and validates successes with z.fromJSONSchema (zod is already a dependency; verified on 4.6.7 for draft-07 tuples, integers and null unions). The report is written before a failing exit. It passes on fixture-cli. Each FIXTURE_MISBEHAVE mode makes it exit 1 naming that probe: answers a notification, answers a batch with an array, echoes a string id as a number, writes two lines, exits 1 after a valid reply, omits jsonrpc, returns both result and error, serves a different document from discover, accepts rpc.foo."
  }
 ]
}
-->

## Out of scope

- home-one commits (6 files written to a temporary copy only)
- gRPC module
- Node bridge and custom program hooks
- Rust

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

## Amendments

### 2026-12-03: Rex pin moved to the installed 1.0.0-preview.1 (ask-7)

Authorized by ask ask-7 (kind revise), source item `amendment:2acaa675f0411269744cd8f49d015714bb74fe5a9e30dc15fd3655041d30bfc2:items:0`: the owner's answer to q-01-03, "Use installed 1.0.0-preview.1 (Recommended)", given 2026-12-03T20:41:40Z (`.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/owner-answers/toolu_015QQGXN7kBUP9UiY9y9q2vR-q0.json`, sha256 2acaa675f0411269744cd8f49d015714bb74fe5a9e30dc15fd3655041d30bfc2). It answers the blocker in this task's cycle-2 blocked report (checkpoint commit e8a9bf6, scope_impact 0) and review finding F-TASK-02-1: the contract pinned rex 0.1.0-preview.27, and that version is not on this Mac.

What changed:

- **Reproduction fixture.** The isolated server is rex 1.0.0-preview.1. The version record now reads `rex version` prints rex 1.0.0-preview.1 as its first line. `rex --version` is not a valid flag: it exits 2.
- **AC-1 to AC-6.** Both copies of each verification_service, and the step that names it, say rex 1.0.0-preview.1. The isolation is unchanged: REX_AUTOSTART=0, a temporary HOME and socket, and ~/.config/rex untouched.

Checked 2026-12-03 on this Mac. `/opt/homebrew/bin/rex` links into /Applications/Rex.app. `rex version` exits 0 and prints rex 1.0.0-preview.1 (commit 011a9bdf320f, built 2026-12-02T21:29:59Z, api revision 31). On a clean copy of e8a9bf6 after `bun install --frozen-lockfile`, each of the AC-1 to AC-6 verify commands exited 0 against this Rex, with 1 pass, 0 fail and 0 skip each. The code at e8a9bf6 names no Rex version, so the pin needs no code change.

Not changed: the objective, the text of AC-1 to AC-7, every verify command, the 11 write paths, the AGENT line, the dependency on TASK-01, and AC-7, which runs no Rex.

What the owner accepted: no check in this sprint proves the generated actions on 0.1.0-preview.27. The pin can move back, but proving on .27 would need that build from the owner.

For the next agent: each AC-1 to AC-6 receipt names rex 1.0.0-preview.1 as its service and records the first line of `rex version`. Do not install, replace or reconfigure the installed Rex.
