# TASK-02: Generate Rex Lua: the rex-lua plugin, both runners, the preflight validator and the conformance checker

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer + bun-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: feature
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-01 (needs 01's strict reader, the fixtures and the pinned contract the plugin maps from)
> Files: packages/rex-codegen/src/plugins/rex-lua/index.ts, packages/rex-codegen/src/plugins/rex-lua/escape.ts, packages/rex-codegen/src/plugins/rex-lua/preflight.ts, packages/rex-codegen/src/plugins/rex-lua/runners.ts, packages/rex-codegen/src/registry.ts, packages/rex-codegen/src/index.ts, packages/rex-codegen/src/conformance.ts, packages/rex-codegen/test/helpers.ts, packages/rex-codegen/test/fixtures/fixture-cli.ts, packages/rex-codegen/test/lua-rex.e2e.test.ts, packages/rex-codegen/test/conformance.test.ts, packages/rex-codegen/package.json, bun.lock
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
- [ ] AC-2: Request encoding. Lua writes exactly one line `{"jsonrpc":"2.0","id":1,"method":<m>,"params":<object>}` plus a newline. params is always an object ({} for zero-param methods), never an array, never omitted. Lua never writes JSON null: Rex drops null-valued args before Lua runs (verified live 2026-12-02: --args '{"x":null,"y":[]}' arrives as y = an empty table, no x), so an absent arg stays absent. Rex hands Lua one empty table for both [] and {}, so the generated code picks one from the schema, and AC-2 guarantees the pick for these shapes only. The code finds the empty table's schema by starting at the param's schema and following, one level at a time down the value: a $ref (recursive ones included), properties, additionalProperties (when the object has no patternProperties), items holding one schema for every element, a tuple's items and its additionalItems, and the oneOf or anyOf branch that the enclosing value matches by a check Lua runs, such as a const. The guarantee holds where each level names the member's schema in exactly one of these places. Where that schema's type is "array" the table is written as [], and where its type is "object" or no schema is found, as {} (rex.json.encode alone writes {}). Any other shape gets no promise here: the same lookup can reach the wrong schema or none, so an empty list can be sent as {}, and a module CLI that checks its full Draft-07 schema refuses the call with -32602 before executing anything. The task split from this one by ask-19 owns allOf, a member named both in properties, additionalProperties or items and in a sibling allOf, anyOf or oneOf, if/then/else, and schema-form dependencies. No task in this sprint owns the shapes Lua cannot decide (patternProperties, and branches told apart only by a pattern or by a recursive $ref past AC-5's first repeat) or any shape on neither list, such as not, contains, or a type naming both array and object. Integer args outside +/-(2^53-1) are refused in Lua. Generation refuses a method that has a REQUIRED param whose schema admits null, naming the method and param, because Lua cannot send null. argv is only [cli] or [cli, service_id], never an HTTP verb or path. The rex.exec timeout is x-rex-timeout-ms + 2000.
- [ ] AC-3: Response checks and mapping by code (error_code_table). A response is trusted only if stdout is exactly one line ending in a newline, the exit code is 0, jsonrpc is "2.0", exactly one of result and error is present, and id is 1, or id is null only together with error -32700 or -32600. Mapping: result -> the result bytes; 400-599 -> rpc_error with rpc_code and status; -32700, -32600, -32601, -32602 and -32603 -> rpc_error with rpc_code (not executed); -32090 -> service_unavailable retryable=true; -32091 -> invalid_response; -32092 -> config_refused; -32097 -> hook_failed retryable=false; -32098 -> unknown_outcome retryable=false; any other code -> treated as a corrupt reply. A corrupt reply, a timeout, a signal, a non-zero exit, empty stdout or a wrong id -> unknown_outcome retryable=false when x-rex-mutating is true, otherwise service_unavailable. rex.exec returning nil -> service_unavailable. fixture-cli drives each case.
- [ ] AC-4: One allowlisted error shape: {ok=false, error, reason?, rpc_code?, status?, exit_code?, retryable?, issues? (field and code only)}. error.data.body, error.message and stderr are never copied. A canary written to fixture-cli's stderr, error.message and error.data appears in 0 Lua error strings and 0 lines of the isolated Rex server log.
- [ ] AC-5: Lua 5.1 preflight refuses these before rex.exec (fixture-cli's call-count file stays at 0): missing required args, enum/const violations, additionalProperties=false, float-as-int, NaN and +/-Inf, string and number bounds, nested object/array/anyOf/oneOf violations, sparse or string-keyed arrays, NUL bytes in any string or key, and unset OR empty required env refs in single and any-of {file_env, env} groups, without reading any file. What Lua does not check is checked by the CLI, which answers -32602 with the call count still 0: ECMA-262 `pattern`, and a recursive $ref past its first repeat (Lua checks down to the first repeat). Both are shown with fixture-cli.
- [ ] AC-6: Argv runner for direct CLIs (unchanged from the Bun plan): argv table, no shell; --k=v, --k v, repeated, --no-k, count and bool-only flags; -- before positionals when the spec allows it; a '-'-leading positional refused when double_dash is off, and a '-'-leading value refused in --k v form; '=' refused in key=value keys; non-zero exit -> exit_failed with exit_code; a timeout on a state-changing command -> unknown_outcome retryable=false. fixture-cli's argv mode echoes its argv as JSON, so the exact argv is asserted. Every non-ASCII or control byte is written as \ddd, never \uXXXX. command_strategy install-prefix, path-lookup, relative-to-lua (debug.getinfo(1,'S').source with an optional leading '@' stripped) and explicit each run in Rex.
- [ ] AC-7: Conformance checker, the one command CI and module authors run: `bun packages/rex-codegen/src/conformance.ts --document <doc.json> [--calls <calls.json>] [--report <out.json>] -- <cli argv...>`. Its framing probes call only rpc.discover or method names absent from the document, so they never run a product method: discover with params omitted, [] and {} deep-equals --document; a string id and a numeric id are echoed equal; explicit id null -> -32600 with id null; id 1.5 -> -32600; a notification -> no stdout, exit 2; a batch [req] and an empty batch [] -> one -32600 object (not an array), id null; two frames -> one -32600 line; '{' and empty stdin -> -32700 with id null; jsonrpc "1.0" -> -32600; params "x" -> -32600; a frame over 1 MiB -> -32600; an absent method -> -32601; rpc.nope -> -32601; discover with params {"x":1} or [1] -> -32602. Every reply must be one newline-ended line, result XOR error, an integer code from the document or the pinned table, and exit 0. --calls runs listed product calls and validates each success as AC-8 states. The report is written before a failing exit. It passes on fixture-cli. Each FIXTURE_MISBEHAVE mode makes it exit 1 naming that probe: answers a notification, answers a batch with an array, echoes a string id as a number, writes two lines, exits 1 after a valid reply, omits jsonrpc, returns both result and error, serves a different document from discover, accepts rpc.foo.
- [ ] AC-8: Result validation for --calls is JSON Schema Draft-07, by Ajv. packages/rex-codegen/package.json dependencies gain "ajv": "8.20.0" (exact; zod stays) and bun.lock is refreshed with bun install, so `bun install --frozen-lockfile` exits 0. conformance.ts makes one `new Ajv({ strict: false, validateFormats: false, allErrors: true })` per run, from the Draft-07 class that `ajv` exports (not ajv/dist/2019 or ajv/dist/2020), and compiles each method's result schema once, as the root `{ allOf: [<result schema>], components: { schemas: <the document's components.schemas, or {}> } }`, so every `#/components/schemas/<name>` ref that T1's reader resolves reaches the same component in Ajv, RFC 6901 escapes (~0 and ~1) and recursion included. A ref is read literally, as T1's reader reads it: no percent sign is decoded. A ref holding '%' never reaches Ajv, because Ajv percent-decodes a URI fragment (RFC 6901 section 6) and would read it as a different name. If no component has the ref's literal name, T1's reader refuses the document as it loads: exit 1, a failure naming unresolved_ref and the ref, and a report with ok=false, probes [] and calls []. If a component's own name holds '%', T1's reader resolves the ref, and conformance.ts does not compile that method's result schema: before compiling, it looks for a member named "$ref" whose value is a string holding '%' anywhere in the result schema or in components.schemas (data under const, enum, default and examples included, so the check fails closed). On a match, that call's row gets ok=false, outcome "schema_error" and a detail naming the method and that ref, every probe and every other call is still recorded, the report is written and the exit is 1. This holds when another component has the decoded name, which Ajv would otherwise validate against. The refusal is not an override: Ajv never sees that schema. Three pinned overrides, and no others, change what Ajv sees: the reply is validated as a null-prototype copy of the decoded JSON; const, enum and uniqueItems are replaced through ajv.removeKeyword and ajv.addKeyword with an own-property deep equality; and a literal "__proto__" key under properties, patternProperties or dependencies, in the result schema or components.schemas, is rewritten before compiling into an equivalent form Ajv keeps (Ajv 8.20.0 drops that key). compileOpenRpcSchemaToZod, rewriteSchemaNodeForZod and escapeJsonPointerSegment are deleted, with their index.ts export. These assertions are enforced as Draft-07 defines them: dependencies (array and schema forms), if/then/else, not, a schema with no type, required naming a member absent from properties, required and dependencies counting own JSON members only (an inherited name such as toString never satisfies them), a literal "__proto__" key in properties, patternProperties and dependencies, patternProperties beside an additionalProperties schema, const, enum and uniqueItems holding objects or arrays, and pattern with the u flag. Every other keyword T1's reader admits is checked as Ajv 8.20.0 checks it with these options and overrides. multipleOf is not exact there (Ajv rejects 0.3 under multipleOf 0.1), and this criterion asserts no multipleOf outcome: the task split from this one by ask-14 owns exact multipleOf and the closed list of overrides. Annotations never change a result: default never stands in for a missing required member, and format is not asserted. A failing call's detail lists each Ajv error as its instancePath (<root> when empty) and message, and copies no value from the reply. Compilation runs inside the per-call handling: if Ajv throws, that call's row gets ok=false, outcome "schema_error" and a detail naming the method, every probe and every other call is still recorded, the report is written and the exit is 1. T1's reader refuses every schema Ajv refused to compile in the 2026-12-03 probe, so this guard needs no fixture-cli case. fixture-cli shows the rest through --calls, each case with its own --report: a health result declaring dependencies {"ok":["extra"]} fails the reply {"ok":true} with exit 1 and a detail naming dependencies; one declaring if {"required":["ok"]} then {"required":["ok"]} passes it with exit 0 and all 21 probes in the report; {"type":"object","not":{"required":["ok"]}} and {"properties":{"ok":{"type":"string"}},"required":["ok"]} each fail it with exit 1; a canary echoed back by preflight.check in a member whose schema it fails appears in 0 bytes of the report, stdout and stderr; a result {"$ref":"#/components/schemas/Health%52eply"} with only HealthReply declared exits 1 naming unresolved_ref, with probes [] and calls [] in its report; the same ref, with a component named "Health%52eply" that the reply fails ({"properties":{"ok":{"type":"string"}},"required":["ok"]}) beside "HealthReply": {}, exits 1 with 21 probes and that call's outcome "schema_error", its detail naming health and the ref, both when the result schema holds the ref and when the result is {"$ref":"#/components/schemas/Wrap"} and Wrap holds it; and the existing draft-07 tuple, integer, null-union, literal $schema/$ref member and Health~1Reply cases keep their outcomes.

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
| 8 | Result validation for --calls is JSON Schema Draft-07, by Ajv. | AC-8 | `bun test packages/rex-codegen/test/conformance.test.ts -t "AC-8"` | [ ] TRUE [ ] FALSE |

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
  },
  "draft07-gap": {
   "description": "The TASK-02 branch at e1dbe96301ed76880cf8625952144fcd40d91605, where review cycle 3 passed AC-1 to AC-6 and AC-7's framing: conformance.ts validates --calls results with z.fromJSONSchema from zod 4.6.7, and packages/rex-codegen/package.json has no ajv dependency. Reproduced by the planner on 2026-12-03 with fixture-cli serving a one-method health document through FIXTURE_DOC and the calls file {\"calls\":[{\"name\":\"health-check\",\"method\":\"health\",\"params\":{},\"expect\":\"ok\"}]}; fixture-cli's health reply is {\"ok\":true}.",
   "seed_method": "cli",
   "records": [
    "`grep -c 'z.fromJSONSchema' packages/rex-codegen/src/conformance.ts` prints 2",
    "`grep -c '\"ajv\"' packages/rex-codegen/package.json` prints 0",
    "health result {\"type\":\"object\",\"properties\":{\"ok\":{\"type\":\"boolean\"},\"extra\":{\"type\":\"integer\"}},\"dependencies\":{\"ok\":[\"extra\"]}}: conformance.ts --calls exits 0 and prints `probes=21/21 calls=1/1 undeclared=0 ok=true`",
    "health result {\"type\":\"object\",\"properties\":{\"ok\":{\"type\":\"boolean\"}},\"if\":{\"required\":[\"ok\"]},\"then\":{\"required\":[\"ok\"]}}: conformance.ts --calls exits 1, prints `Conditional schemas (if/then/else) are not supported` and writes a report with probes [] and calls []"
   ]
  },
  "percent-ref-gap": {
   "description": "The TASK-02 branch at 870fe3634fa824097bb5b9c7cc0759d90ae57a1f (the cycle-8 checkpoint). conformance.ts compiles a --calls result schema with Ajv 8.20.0, which percent-decodes a ref fragment, while T1's reader (packages/rex-codegen/src/openrpc.ts parseComponentRef) reads the ref literally. Reproduced by the planner on 2026-12-03 with fixture-cli serving a one-method health document through FIXTURE_DOC, the calls file {\"calls\":[{\"name\":\"health-pct\",\"method\":\"health\",\"params\":{},\"expect\":\"ok\"}]} and the health reply {\"ok\":true}.",
   "seed_method": "cli",
   "records": [
    "`git rev-parse HEAD` on the task branch prints 870fe3634fa824097bb5b9c7cc0759d90ae57a1f",
    "health result {\"$ref\":\"#/components/schemas/Health%52eply\"} with components.schemas {\"Health%52eply\":{\"type\":\"object\",\"properties\":{\"ok\":{\"type\":\"string\"}},\"required\":[\"ok\"]},\"HealthReply\":{}}: conformance.ts --calls exits 0 and prints `probes=21/21 calls=1/1 undeclared=0 ok=true`",
    "health result {\"$ref\":\"#/components/schemas/Wrap\"} with components.schemas {\"Wrap\":{\"$ref\":\"#/components/schemas/Health%52eply\"}} plus the same \"Health%52eply\" and \"HealthReply\":{}: conformance.ts --calls exits 0 and prints `probes=21/21 calls=1/1 undeclared=0 ok=true`",
    "health result {\"$ref\":\"#/components/schemas/Health%52eply\"} with only HealthReply declared: conformance.ts exits 1, prints `Unresolved $ref \"#/components/schemas/Health%52eply\" [unresolved_ref]` and writes a report with probes [] and calls []"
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
   "packages/rex-codegen/test/conformance.test.ts",
   "packages/rex-codegen/package.json",
   "bun.lock"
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
        "Exact request bytes through isolated Rex for empty tables: tags:[] and meta:{} by the param's own type; nested.items:[] and nested.dict:{} through properties; and choice.items and the tuple's second element sent as {} or [] by the oneOf or anyOf branch the value matches, for both branches.",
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
   "text": "Request encoding. Lua writes exactly one line `{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":<m>,\"params\":<object>}` plus a newline. params is always an object ({} for zero-param methods), never an array, never omitted. Lua never writes JSON null: Rex drops null-valued args before Lua runs (verified live 2026-12-02: --args '{\"x\":null,\"y\":[]}' arrives as y = an empty table, no x), so an absent arg stays absent. Rex hands Lua one empty table for both [] and {}, so the generated code picks one from the schema, and AC-2 guarantees the pick for these shapes only. The code finds the empty table's schema by starting at the param's schema and following, one level at a time down the value: a $ref (recursive ones included), properties, additionalProperties (when the object has no patternProperties), items holding one schema for every element, a tuple's items and its additionalItems, and the oneOf or anyOf branch that the enclosing value matches by a check Lua runs, such as a const. The guarantee holds where each level names the member's schema in exactly one of these places. Where that schema's type is \"array\" the table is written as [], and where its type is \"object\" or no schema is found, as {} (rex.json.encode alone writes {}). Any other shape gets no promise here: the same lookup can reach the wrong schema or none, so an empty list can be sent as {}, and a module CLI that checks its full Draft-07 schema refuses the call with -32602 before executing anything. The task split from this one by ask-19 owns allOf, a member named both in properties, additionalProperties or items and in a sibling allOf, anyOf or oneOf, if/then/else, and schema-form dependencies. No task in this sprint owns the shapes Lua cannot decide (patternProperties, and branches told apart only by a pattern or by a recursive $ref past AC-5's first repeat) or any shape on neither list, such as not, contains, or a type naming both array and object. Integer args outside +/-(2^53-1) are refused in Lua. Generation refuses a method that has a REQUIRED param whose schema admits null, naming the method and param, because Lua cannot send null. argv is only [cli] or [cli, service_id], never an HTTP verb or path. The rex.exec timeout is x-rex-timeout-ms + 2000."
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
   "text": "Conformance checker, the one command CI and module authors run: `bun packages/rex-codegen/src/conformance.ts --document <doc.json> [--calls <calls.json>] [--report <out.json>] -- <cli argv...>`. Its framing probes call only rpc.discover or method names absent from the document, so they never run a product method: discover with params omitted, [] and {} deep-equals --document; a string id and a numeric id are echoed equal; explicit id null -> -32600 with id null; id 1.5 -> -32600; a notification -> no stdout, exit 2; a batch [req] and an empty batch [] -> one -32600 object (not an array), id null; two frames -> one -32600 line; '{' and empty stdin -> -32700 with id null; jsonrpc \"1.0\" -> -32600; params \"x\" -> -32600; a frame over 1 MiB -> -32600; an absent method -> -32601; rpc.nope -> -32601; discover with params {\"x\":1} or [1] -> -32602. Every reply must be one newline-ended line, result XOR error, an integer code from the document or the pinned table, and exit 0. --calls runs listed product calls and validates each success as AC-8 states. The report is written before a failing exit. It passes on fixture-cli. Each FIXTURE_MISBEHAVE mode makes it exit 1 naming that probe: answers a notification, answers a batch with an array, echoes a string id as a number, writes two lines, exits 1 after a valid reply, omits jsonrpc, returns both result and error, serves a different document from discover, accepts rpc.foo."
  },
  {
   "id": "AC-8",
   "verify": "bun test packages/rex-codegen/test/conformance.test.ts -t \"AC-8\"",
   "test_tier": "integration",
   "verification_service": "fixture-cli.ts as a real child process, driven by conformance.ts --calls with Ajv 8.20.0 validating its replies",
   "scenario": {
    "id": "TASK-02.AC-8",
    "test_tier": "integration",
    "verification_service": "fixture-cli.ts as a real child process, driven by conformance.ts --calls with Ajv 8.20.0 validating its replies",
    "negative_control": {
     "would_fail_if": [
      "the result validator is reverted to z.fromJSONSchema (the dependencies reply passes with exit 0 and the conditional schema throws)",
      "the '%' ref refusal is removed from conformance.ts (the literal-'%' component case passes with exit 0 and calls=1/1 ok=true, as on 870fe36)",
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
      "start_ref": "draft07-gap",
      "action": {
       "steps": [
        "write the criterion's failing check first and run it to watch it fail for this criterion's own reason (on e1dbe96 the dependencies case exits 0 and the conditional case throws)",
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/conformance.test.ts -t \"AC-8\"` against fixture-cli.ts as a real child process, driven by conformance.ts --calls with Ajv 8.20.0 validating its replies",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "A --calls run whose health result declares dependencies {\"ok\":[\"extra\"]} exits 1 on the reply {\"ok\":true}, and that call's report row reads ok=false with a detail naming `dependencies`.",
        "A --calls run whose health result declares if {\"required\":[\"ok\"]} then {\"required\":[\"ok\"]} exits 0 on the same reply, with 21 probes and 1 passing call in its report.",
        "{\"type\":\"object\",\"not\":{\"required\":[\"ok\"]}} and {\"properties\":{\"ok\":{\"type\":\"string\"}},\"required\":[\"ok\"]} each fail the reply {\"ok\":true} with exit 1.",
        "required naming an inherited name (toString) fails the reply {\"ok\":true} with exit 1, and a literal \"__proto__\" member whose schema it fails fails its call with exit 1.",
        "A canary echoed back by preflight.check in a member whose schema it fails appears in 0 bytes of the report, stdout and stderr.",
        "packages/rex-codegen/package.json lists \"ajv\": \"8.20.0\", and `bun install --frozen-lockfile` exits 0.",
        "`bun test packages/rex-codegen/test/conformance.test.ts -t \"AC-8\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe records of fixture draft07-gap still read as listed (the dependencies reply still exits 0)",
        "a call row with ok=true for a reply that breaks a Draft-07 assertion AC-8 lists",
        "a report with probes [] and calls [] for a document T1's reader accepts (an uncaught validator exception)",
        "the string `z.fromJSONSchema` in packages/rex-codegen/src/conformance.ts",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     },
     {
      "start_ref": "percent-ref-gap",
      "action": {
       "steps": [
        "write the '%' ref checks first, under the `AC-8:` describe, and run them to watch the two literal-'%' component cases fail for this criterion's own reason (on 870fe36 both exit 0 with calls=1/1 ok=true)",
        "add the '%' ref refusal where conformance.ts builds each method's result validator, then run `bun test packages/rex-codegen/test/conformance.test.ts -t \"AC-8\"` against fixture-cli.ts as a real child process, driven by conformance.ts --calls with Ajv 8.20.0 validating its replies",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "A --calls run whose health result is {\"$ref\":\"#/components/schemas/Health%52eply\"}, with only HealthReply declared, exits 1 with a failure naming `unresolved_ref` and writes a report with ok=false, probes [] and calls [].",
        "With components.schemas {\"Health%52eply\":{\"type\":\"object\",\"properties\":{\"ok\":{\"type\":\"string\"}},\"required\":[\"ok\"]},\"HealthReply\":{}} and the result {\"$ref\":\"#/components/schemas/Health%52eply\"}, the reply {\"ok\":true} exits 1 with 21 probes in the report and the call row ok=false, outcome \"schema_error\", its detail naming `health` and `#/components/schemas/Health%52eply`.",
        "The same holds when the result is {\"$ref\":\"#/components/schemas/Wrap\"} and Wrap is {\"$ref\":\"#/components/schemas/Health%52eply\"}: exit 1, 21 probes, outcome \"schema_error\".",
        "`bun test packages/rex-codegen/test/conformance.test.ts -t \"AC-8\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe records of fixture percent-ref-gap still read as listed (a literal-'%' component case still exits 0 with calls=1/1 ok=true)",
        "a call row with ok=true whose result schema or components.schemas holds a string \"$ref\" containing '%'",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "Result validation for --calls is JSON Schema Draft-07, by Ajv. packages/rex-codegen/package.json dependencies gain \"ajv\": \"8.20.0\" (exact; zod stays) and bun.lock is refreshed with bun install, so `bun install --frozen-lockfile` exits 0. conformance.ts makes one `new Ajv({ strict: false, validateFormats: false, allErrors: true })` per run, from the Draft-07 class that `ajv` exports (not ajv/dist/2019 or ajv/dist/2020), and compiles each method's result schema once, as the root `{ allOf: [<result schema>], components: { schemas: <the document's components.schemas, or {}> } }`, so every `#/components/schemas/<name>` ref that T1's reader resolves reaches the same component in Ajv, RFC 6901 escapes (~0 and ~1) and recursion included. A ref is read literally, as T1's reader reads it: no percent sign is decoded. A ref holding '%' never reaches Ajv, because Ajv percent-decodes a URI fragment (RFC 6901 section 6) and would read it as a different name. If no component has the ref's literal name, T1's reader refuses the document as it loads: exit 1, a failure naming unresolved_ref and the ref, and a report with ok=false, probes [] and calls []. If a component's own name holds '%', T1's reader resolves the ref, and conformance.ts does not compile that method's result schema: before compiling, it looks for a member named \"$ref\" whose value is a string holding '%' anywhere in the result schema or in components.schemas (data under const, enum, default and examples included, so the check fails closed). On a match, that call's row gets ok=false, outcome \"schema_error\" and a detail naming the method and that ref, every probe and every other call is still recorded, the report is written and the exit is 1. This holds when another component has the decoded name, which Ajv would otherwise validate against. The refusal is not an override: Ajv never sees that schema. Three pinned overrides, and no others, change what Ajv sees: the reply is validated as a null-prototype copy of the decoded JSON; const, enum and uniqueItems are replaced through ajv.removeKeyword and ajv.addKeyword with an own-property deep equality; and a literal \"__proto__\" key under properties, patternProperties or dependencies, in the result schema or components.schemas, is rewritten before compiling into an equivalent form Ajv keeps (Ajv 8.20.0 drops that key). compileOpenRpcSchemaToZod, rewriteSchemaNodeForZod and escapeJsonPointerSegment are deleted, with their index.ts export. These assertions are enforced as Draft-07 defines them: dependencies (array and schema forms), if/then/else, not, a schema with no type, required naming a member absent from properties, required and dependencies counting own JSON members only (an inherited name such as toString never satisfies them), a literal \"__proto__\" key in properties, patternProperties and dependencies, patternProperties beside an additionalProperties schema, const, enum and uniqueItems holding objects or arrays, and pattern with the u flag. Every other keyword T1's reader admits is checked as Ajv 8.20.0 checks it with these options and overrides. multipleOf is not exact there (Ajv rejects 0.3 under multipleOf 0.1), and this criterion asserts no multipleOf outcome: the task split from this one by ask-14 owns exact multipleOf and the closed list of overrides. Annotations never change a result: default never stands in for a missing required member, and format is not asserted. A failing call's detail lists each Ajv error as its instancePath (<root> when empty) and message, and copies no value from the reply. Compilation runs inside the per-call handling: if Ajv throws, that call's row gets ok=false, outcome \"schema_error\" and a detail naming the method, every probe and every other call is still recorded, the report is written and the exit is 1. T1's reader refuses every schema Ajv refused to compile in the 2026-12-03 probe, so this guard needs no fixture-cli case. fixture-cli shows the rest through --calls, each case with its own --report: a health result declaring dependencies {\"ok\":[\"extra\"]} fails the reply {\"ok\":true} with exit 1 and a detail naming dependencies; one declaring if {\"required\":[\"ok\"]} then {\"required\":[\"ok\"]} passes it with exit 0 and all 21 probes in the report; {\"type\":\"object\",\"not\":{\"required\":[\"ok\"]}} and {\"properties\":{\"ok\":{\"type\":\"string\"}},\"required\":[\"ok\"]} each fail it with exit 1; a canary echoed back by preflight.check in a member whose schema it fails appears in 0 bytes of the report, stdout and stderr; a result {\"$ref\":\"#/components/schemas/Health%52eply\"} with only HealthReply declared exits 1 naming unresolved_ref, with probes [] and calls [] in its report; the same ref, with a component named \"Health%52eply\" that the reply fails ({\"properties\":{\"ok\":{\"type\":\"string\"}},\"required\":[\"ok\"]}) beside \"HealthReply\": {}, exits 1 with 21 probes and that call's outcome \"schema_error\", its detail naming health and the ref, both when the result schema holds the ref and when the result is {\"$ref\":\"#/components/schemas/Wrap\"} and Wrap holds it; and the existing draft-07 tuple, integer, null-union, literal $schema/$ref member and Health~1Reply cases keep their outcomes."
  }
 ]
}
-->

## Out of scope

- home-one commits (6 files written to a temporary copy only)
- gRPC module
- Node bridge and custom program hooks
- Rust
- Exact decimal-aware multipleOf and the closed list of Ajv overrides (the follow-up task split from this one by ask-14)
- Percent-decoding of refs (RFC 6901 section 6) in T1's reader, packages/rex-codegen/src/openrpc.ts: a roadmap note, not work for this sprint (ask-18)
- The [] or {} choice for an empty table typed through allOf, through a member named both in properties, additionalProperties or items and in a sibling allOf, anyOf or oneOf, through if/then/else, or through a schema-form dependencies entry (the follow-up task split from this one by ask-19)
- The [] or {} choice for shapes Lua cannot decide (patternProperties, and branches told apart only by a pattern or by a recursive $ref past AC-5's first repeat) and for shapes on neither AC-2 list: no task in this sprint (ask-19)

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

### 2026-12-03: --calls result validation moves from z.fromJSONSchema to Ajv (ask-12, refine)

Authorized by ask ask-12 (kind revise, split or refine), source item `attempts_due:TASK-02:2026-12-03T20:48:08.502551Z`: three attempts since the ask-7 replan did not land this task (implementer 0fe55a83-c4b0-4655-a69b-7121393424e5, then review cycles 2 and 3), and triage routed the cause to the contract, target AC-7 (`.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-02/triage-1.json`).

**Choice: refine, not split.** The attempts proved AC-1 to AC-6 and AC-7's framing, report and FIXTURE_MISBEHAVE parts: review cycle 3 passed them on e1dbe96 and killed all 7 mutation controls. What failed is the validator AC-7 itself named. A split would land a conformance gate that is known to pass invalid replies, and the remainder would only replace one validator call. So the contract changes once, here: the validator is swapped and the swap gets its own check.

**What failed.** Cycle 3 finding F-TASK-02-8: `--calls` passed a reply missing a Draft-07 `dependencies` member and threw on a document with `if`/`then`. The planner reproduced both on e1dbe96 with fixture-cli: the `dependencies` document exited 0 with `calls=1/1 ok=true`, and the `if`/`then` document exited 1 with `Conditional schemas (if/then/else) are not supported` and a report holding `probes []` and `calls []`.

**Why.** `z.fromJSONSchema` in zod 4.6.7 is not a Draft-07 validator, and its own JSDoc calls it semi-experimental. T1's reader admits every Draft-07 assertion keyword (openrpc.ts `ALLOWED_DRAFT07_SCHEMA_KEYWORDS`). The planner ran 32 Draft-07 cases through e1dbe96's `compileOpenRpcSchemaToZod`. It got 15 wrong:

- 6 false passes: `dependencies` (array and schema forms), a schema with no `type`, `default` standing in for a missing required member, `required` naming a member absent from `properties`, and `patternProperties` beside an `additionalProperties` schema.
- 4 throws: `if`/`then`/`else` and `not`.
- 5 false failures: a `\p{L}` pattern (no `u` flag), `const` and `enum` holding objects, and `format` values `uri-reference` and `email`.

Each fix cycle found the next gap, so a fourth attempt on the same contract would find another. Ajv 8.20.0 under Bun 1.4.2, configured as AC-8 states, gave the Draft-07 answer on all 32 cases with no schema rewriting, compiled all 12 result schemas in the three fixtures, and type-checked under TypeScript 7.0.2 with this package's tsconfig.

**What changed.**

- **Write scope.** `packages/rex-codegen/package.json` and `bun.lock` join `> Files:` and `write_allowed`. TASK-01 (landed) created them. No pending or in-flight task writes them.
- **AC-7.** Its `--calls` clause now reads "validates each success as AC-8 states". Its verify command, framing probes, report rule and FIXTURE_MISBEHAVE list are unchanged.
- **AC-8 (new).** The Draft-07 result validator, its verify command `bun test packages/rex-codegen/test/conformance.test.ts -t "AC-8"`, test criterion row 8, and the start-state fixture `draft07-gap`.
- **Bound text.** T2's bound sub-criterion named `z.fromJSONSchema` because zod was already a dependency. No pinned decision names the validator. The binding scope keeps the original words, and this entry records the change.

**Not changed:** the objective, AC-1 to AC-6 and their verify commands, ask-7's Rex 1.0.0-preview.1 pin, the AGENT line, the dependency on TASK-01, and the original 11 write paths.

**For the next agent.**

- Start from the task branch at e1dbe96 and keep everything else it holds. The only code that changes is the result validator in conformance.ts, its index.ts export, the --calls tests and the package files.
- Add the dependency with `bun add ajv@8.20.0 --exact` run in packages/rex-codegen. Then run `bun install --frozen-lockfile` from the repo root.
- `ConformanceCallSpecSchema` and the other zod schemas stay. Only the result-schema path moves to Ajv.
- Put every --calls result-validation test, old and new, under a `describe` whose name starts with `AC-8:`, so the verify command runs all of them. The old tests are the tuple, integer and null-union test and the F-TASK-02-6 and F-TASK-02-7 tests. Keep the AC-7 framing, misbehave and missing-executable tests where they are.
- For the canary case, call `preflight.check`: fixture-cli echoes its params back as `result.received`.
- Reading list:
  - packages/rex-codegen/src/conformance.ts: the Zod rewriter at lines 130-240 and the --calls loop at lines 670-846 on e1dbe96.
  - packages/rex-codegen/test/conformance.test.ts on e1dbe96.
  - packages/rex-codegen/src/openrpc.ts `ALLOWED_DRAFT07_SCHEMA_KEYWORDS`, and `validateDraft07Pattern`, which compiles patterns with the `u` flag.
  - Review cycle 3's draft07-control.log (`.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-02/evidence/reviewer-cycle-3-r0/`).
- Coding standards: delete the Zod rewriter rather than keeping it beside Ajv, and add no other dependency.

### 2026-12-03: AC-8 narrows to what fccceb6 proves; exact multipleOf splits out (ask-14, split)

Authorized by ask ask-14 (kind revise, split or refine), source item `attempts_due:TASK-02:2026-12-03T21:44:53.277459Z`, and by the owner's answer to q-01-06, option 1: "Allow a third rewrite of the plugin task, splitting out the number-checking fix" (answered 2026-12-03T15:56:28-07:00). Three attempts since the ask-12 replan did not land this task: implementer 0827237f-bd18-48ee-8b66-fa25a42dc272 (commit 12dd197), then review cycles 4 and 5. Triage routed the cause to the contract, target AC-8 (`.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-02/triage-2.json`).

**Choice: split, not refine.** The attempts proved a seam that can land. Review cycle 5 passed AC-1 to AC-6, all eight verify commands, all eight mutation controls and the 21 framing probes on fccceb6, and confirmed F-TASK-02-9, F-TASK-02-10 and F-TASK-02-11 fixed. Its one open finding, F-TASK-02-12, is about multipleOf, which no document in openrpc/fixtures uses. No later task writes conformance.ts or conformance.test.ts, so the fix lands as its own task without touching the files of TASK-03 to TASK-08.

**Why the loop happened.** AC-8 pinned stock Ajv 8.20.0 options and also claimed every admitted keyword behaves exactly as Draft-07 defines it. Ajv 8.20.0 differs from Draft-07 in places, so each review found the next one: inherited members (F-TASK-02-9), a dropped literal `__proto__` key (F-TASK-02-10), then multipleOf (F-TASK-02-12). The planner reproduced the last with Ajv 8.20.0 under Bun 1.4.2 on a copy of fccceb6: multipleOf 0.1 rejects 0.3 and 0.7, multipleOf 1 rejects 1e21, and multipleOf 3 accepts 1e17, which is not a multiple of 3. On the same copy, `bun test packages/rex-codegen/test/conformance.test.ts -t "AC-8"` gave 10 pass, 0 fail.

**What changed (AC-8 only).**

- **Overrides named.** The three overrides fccceb6 uses are now in the contract, and no others are allowed: the null-prototype copy of the reply, own-property const, enum and uniqueItems, and the literal `__proto__` rewrite. This replaces the ask-12 note that Ajv needed no schema rewriting.
- **Claim narrowed to the proven cases.** AC-8 lists the Draft-07 assertions it enforces exactly. Every other admitted keyword is checked as Ajv 8.20.0 checks it, and AC-8 asserts no multipleOf outcome. The scenario's false-pass guard now covers the listed assertions, and one new must-observe line records the inherited-name and literal `__proto__` cases fccceb6 already passes.
- **Ref fragments.** A percent sign in a ref is decoded, as Ajv and RFC 6901 section 6 read a URI fragment. T1's reader reads it literally. No fixture has one. (Replaced by ask-18 below: no percent sign is decoded, and a ref holding '%' is refused.)

remainder of split: exact decimal-aware multipleOf (0.3 passes and 0.31 fails under multipleOf 0.1, 1e21 passes under multipleOf 1, 1e17 fails under multipleOf 3) plus a stop rule bounding --calls result validation to Ajv 8.20.0 Draft-07 semantics and a closed list of pinned overrides (own-member JSON with own-property const, enum and uniqueItems, literal __proto__ preservation, and decimal-aware multipleOf), in packages/rex-codegen/src/conformance.ts and packages/rex-codegen/test/conformance.test.ts.

**Not changed:** the objective, AC-1 to AC-7 and every verify command, the test criteria table, both fixtures, the 13 write paths, the ask-7 Rex 1.0.0-preview.1 pin, the dependency on TASK-01, and the AGENT line.

**What the owner accepted:** until the follow-up lands, `--calls` can fail a valid multipleOf result (0.3 under 0.1, 1e21 under 1) or pass an invalid one (1e17 under 3). The owner was told about the first. The second is the same keyword and the same fix.

**For the next agent.**

- The candidate is fccceb6 on the task branch. This contract asks for no code change on it.
- Do not add a multipleOf override or a multipleOf test here. The follow-up task owns both.
- An Ajv 8.20.0 difference from Draft-07 outside the AC-8 list belongs to the follow-up task, not to this one.
- Reading list: `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-02/triage-2.json`; finding F-TASK-02-12 in `cycle-5.verdict.json` beside it; packages/rex-codegen/src/conformance.ts lines 137-350 (overrides) and 800-910 (compile and validate) at fccceb6.

### 2026-12-03: AC-8 reads refs literally, as T1's reader does, and refuses a '%' ref (ask-18)

Authorized by ask ask-18 (kind revise), source item `TASK-02:blocked:8:scope_impact:0:4e94bf987d5f69d27354f9eb5ff189d51e854d9c32ee1c57390ce77c85272e3e`: the implementer's cycle-8 blocked report on checkpoint 870fe36 (`.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-02/cycle-8.blocked.json`, sha256 4e94bf987d5f69d27354f9eb5ff189d51e854d9c32ee1c57390ce77c85272e3e) and triage-3 beside it (`triage-3.json`, sha256 4339297e24bf323f13a50b58f403c445360e01e06b57bb82031b132d90fcf8a4, route contract, target TASK-02 AC-8).

**What was wrong.** Ask-14 wrote into AC-8 that a percent sign in a ref is decoded. Every document reaches conformance.ts through T1's reader (packages/rex-codegen/src/openrpc.ts, landed with TASK-01 and outside this task's files), and that reader reads a ref literally. Review cycle 6 tested the claim (finding F-TASK-02-14) with a result `$ref` of `#/components/schemas/Health%52eply` aimed at a component named HealthReply. openrpc-linter validate accepts that document. T1's reader refuses it, exit 1, `unresolved_ref`, before any probe runs. That refusal is loud and is right for this sprint. The contract was wrong, not the code.

**The inverse case was a false pass.** Ajv decodes '%' and T1's reader does not, so the two can pick different components. The planner ran conformance.ts on 870fe36 with fixture-cli, reply {"ok":true}:

- A component named `Health%52eply` whose schema the reply fails (ok must be a string), beside `"HealthReply": {}`, with result `$ref` `#/components/schemas/Health%52eply`: exit 0, `calls=1/1 ok=true`. T1's reader resolved the ref to `Health%52eply`; Ajv validated against `HealthReply`.
- The same ref held by a component `Wrap` that the result refers to: exit 0, the same false pass.
- With no `HealthReply`, Ajv throws and the call is `schema_error`, exit 1. A ref to a component named `Health%ZZ` gives `URI contains malformed percent-encoding`, exit 1.
- The same probe with a space, `#`, `?`, `é`, `\`, `"`, `{`, `|`, `^`, a backtick, `<` or `:` in the component name, each beside `"HealthReply": {}`, failed the reply against the literal component (exit 1, `/ok: must be string`). '%' is the only character tried where Ajv and T1's reader disagree.

**What changed (AC-8 only).**

- **Ref resolution.** AC-8 no longer claims percent-decoding. A ref that T1's reader resolves reaches the same component in Ajv, and refs are read literally.
- **'%' refs.** A ref whose literal name no component has is refused by T1's reader. That behavior is unchanged and is now asserted. A ref that T1's reader resolves because a component's name holds '%' is refused by conformance.ts before compiling: the call is `schema_error` and the exit is 1. The check is any member named "$ref" whose value is a string holding '%', anywhere in the result schema or components.schemas. It fails closed: such a string inside const, enum, default or examples data is refused too.
- **Checks.** Three new fixture-cli cases under the `AC-8:` describe, the start-state fixture `percent-ref-gap`, a second scenario case, and one new negative control.
- **Out of scope** gains percent-decoding in T1's reader.

**Not changed:** the objective, AC-1 to AC-7, all eight verify commands, the test criteria table, the `reproduction` and `draft07-gap` fixtures, the 13 write paths, the three pinned Ajv overrides (the refusal is not one, because Ajv never sees that schema), ask-14's multipleOf split, the ask-7 Rex 1.0.0-preview.1 pin, the dependency on TASK-01, and the AGENT line. Ask-14's "Ref fragments" bullet is replaced by this entry.

**What this sprint gives up:** `--calls` cannot check a document whose component names hold '%', and a ref that percent-encodes a plain name (the reviewer's case) is refused by T1's reader. Neither appears in any fixture or gate step. Percent-decoding in T1's reader is a roadmap note, not TASK-02 work.

**For the next agent.**

- The candidate is 870fe36. It keeps F-TASK-02-13's fix and passes the eight verify commands. This contract asks for one more code change: the '%' refusal. On 870fe36 the two literal-'%' cases exit 0, so review fails them until the refusal lands.
- Put the refusal in conformance.ts where the per-call result validator is built (the `compiledResultValidators` block, `ajv.compile` near line 877 on 870fe36). Look for the first string `$ref` holding '%' in `methodDef.result.schema` or in the component schemas. If there is one, store `{ ok: false, detail }` instead of compiling, so the existing `schema_error` row, failure line, report and exit 1 follow. The detail names the method and the ref and copies nothing from the reply.
- A plain recursive walk over the JSON is enough. Do not decode, re-encode or rewrite any ref, and do not touch packages/rex-codegen/src/openrpc.ts.
- Add the three cases under the `AC-8:` describe in packages/rex-codegen/test/conformance.test.ts with `makeHealthDoc` and `runConformanceWithDoc`, each with its own --report. Write them first and watch the two literal-'%' cases fail (exit 0) on 870fe36.
- Reading list: `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-02/triage-3.json` and `cycle-8.blocked.json` beside it; `evidence/reviewer-cycle-6-r0/percent-ref.log` and `percent-ref.openrpc.json` in that folder; packages/rex-codegen/src/openrpc.ts `parseComponentRef` (lines 383-396) and `validateAndResolveComponentRefPointer` (lines 826-870), read only; packages/rex-codegen/src/conformance.ts lines 860-910 at 870fe36.

### 2026-12-03: AC-2's empty-table rule narrows to what ae22b86 proves; allOf and three more shapes split out (ask-19, split)

Authorized by ask ask-19 (kind revise, split or refine), source item `attempts_due:TASK-02:2026-12-03T23:57:48.326776Z`, and by the owner's answer to q-01-08, option 1: "Allow a fifth change, splitting out the remaining empty-list cases" (answered 2026-12-03T18:14:59-07:00, `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-02/owner-answer-q-01-08.json`). Three attempts since the ask-18 replan did not land this task: implementer f732cfa6-ec13-4367-9a93-00ffd6d030e1 (commit 6722c67), review cycle 7, and implementer 01a23e6a-f519-70e1-8fc7-d6317ee79842 (commit ae22b86), which review cycle 8 judged. Triage routed the cause to the contract, target TASK-02 AC-2 (`triage-4.json` beside the answer).

**Choice: split, not refine.** The owner chose it, and the attempts proved a seam that can land. Review cycle 8 passed AC-1 and AC-3 to AC-8 on ae22b86, with all eight verify commands, all eight mutation controls, the 21 framing probes and 109 tests, and confirmed F-TASK-02-15 (oneOf) fixed. Its one open finding, F-TASK-02-16, is an allOf shape that AC-2 no longer guarantees. No param schema in openrpc/fixtures uses allOf, oneOf, if/then/else, dependencies, patternProperties or an array type. No other task file names preflight.ts or lua-rex.e2e.test.ts, so the follow-up touches no file another remaining task writes.

**Why the loop happened.** Rex hands Lua one empty table for both [] and {}, so the generated code must choose from the schema. AC-2 said "[] where the schema says array" for every Draft-07 shape. Each review then found one more shape where the code chose wrong: oneOf (F-TASK-02-15), then allOf (F-TASK-02-16). Some shapes cannot be decided in Lua at all, because the Lua preflight carries no regex and stops a recursive $ref at its first repeat (AC-5). Without a closed list, the next review would find the next shape.

**What the planner checked on ae22b86.** A clean copy of ae22b86 (`git archive`, then `bun install --frozen-lockfile`) generated Lua for one method with one optional param per shape, and `rex config check` exited 0 on it. An isolated rex 1.0.0-preview.1 server (REX_AUTOSTART=0, temp HOME and socket) ran it with fixture-cli.ts as the child. Each call ran twice: once with the real schema in fixture-cli's document, to see whether the child accepts the request, and once with `{}` there, so the child echoes the exact request bytes.

| Shape | Param schema | Sent | Child, real schema |
| --- | --- | --- | --- |
| properties | `{"type":"object","properties":{"items":{"type":"array"},"dict":{"type":"object"}}}` | `{"dict":{},"items":[]}` | exit 0 |
| additionalProperties | `{"type":"object","additionalProperties":{"type":"array"}}`, then `{"type":"object"}` in place of the array | `{"x":[]}`, `{"x":{}}` | exit 0 |
| items, one schema | `{"type":"array","items":{"type":"array"}}`, then `{"type":"object"}` in place of the inner array | `[[]]`, `[{}]` | exit 0 |
| tuple items | `{"type":"array","items":[{"type":"string"},{"type":"array"},{"type":"object"}]}` | `["a",[],{}]` | exit 0 |
| additionalItems | `{"type":"array","items":[{"type":"string"}],"additionalItems":{"type":"array"}}` | `["a",[]]` | exit 0 |
| $ref | `{"$ref":"#/components/schemas/Holder"}`, Holder's items `{"$ref":"#/components/schemas/List"}`, List `{"type":"array"}`; and a param that is `{"$ref":"#/components/schemas/List"}` | `{"dict":{},"items":[]}`, `[]` | exit 0 |
| recursive $ref, 3 levels | Node `{"type":"object","properties":{"children":{"type":"array","items":{"$ref":"#/components/schemas/Node"}}}}` | `{"children":[{"children":[{"children":[]}]}]}` | exit 0 |
| allOf, array conjunct second (F-TASK-02-16) | `{"allOf":[{"type":"object","properties":{"items":{}}},{"type":"object","properties":{"items":{"type":"array"}}}]}` | `{"items":{}}` | -32602 invalid_type |
| allOf, array conjunct first | the same two conjuncts, swapped | `{"items":[]}` | exit 0 |
| properties beside anyOf | `{"type":"object","properties":{"items":{}},"anyOf":[{"properties":{"items":{"type":"array"}}}]}` | `{"items":{}}` | -32602 any_of |
| if/then | `{"type":"object","if":{"properties":{"kind":{"const":"array"}},"required":["kind"]},"then":{"properties":{"items":{"type":"array"}}}}` | `{"items":{},"kind":"array"}` | exit 0 |
| schema-form dependencies | `{"type":"object","dependencies":{"kind":{"properties":{"items":{"type":"array"}}}}}` | `{"items":{},"kind":"a"}` | exit 0 |
| patternProperties beside additionalProperties | `{"type":"object","patternProperties":{"^l":{"type":"array"}},"additionalProperties":{"type":"object"}}` | `{"l1":{}}` | exit 0 |
| patternProperties alone | `{"type":"object","patternProperties":{"^l":{"type":"array"}}}` | `{"l1":{}}` | exit 0 |

The first seven rows are the shapes AC-2 now guarantees, and ae22b86 sends the right bytes for each. The AC-2 check itself asserts a param's own type, properties, and the matched oneOf and anyOf branches. The planner's probe adds additionalProperties, items, tuple items, additionalItems and $ref. The other rows are outside AC-2.

**What changed (AC-2 only).**

- **Empty tables.** The sentence "An empty table is written as [] where the schema says array and {} where it says object" is replaced by a closed list: the lookup AC-2 guarantees, the [] and {} rule at its end, what happens for every other shape, which shapes the follow-up task owns, and which no task owns. Both copies of AC-2's text changed.
- **Scenario.** One must-observe line records the empty-table bytes the AC-2 check already asserts on ae22b86.
- **Out of scope** gains the two groups of shapes AC-2 no longer guarantees.

remainder of split: the empty-table [] or {} choice for a nested empty value whose type is reachable only through allOf (every conjunct that names the member, in either order, closing F-TASK-02-16), through a member named both in properties, additionalProperties or items and in a sibling allOf, anyOf or oneOf, through if/then/else, or through a schema-form dependencies entry, each asserted by exact request bytes through isolated rex 1.0.0-preview.1 (fixture-cli.ts accepts some wrong encodings, so its reply is not the check) while AC-2's guaranteed shapes keep their bytes, in packages/rex-codegen/src/plugins/rex-lua/preflight.ts and packages/rex-codegen/test/lua-rex.e2e.test.ts.

**Not changed:** the objective, AC-1 and AC-3 to AC-8, every other AC-2 rule (one line, params always an object, no null, safe integers, nullable required params refused at generation, argv, timeout), all eight verify commands, the test criteria table, the `reproduction`, `draft07-gap` and `percent-ref-gap` fixtures, the 13 write paths, the ask-7 Rex 1.0.0-preview.1 pin, ask-14's multipleOf split, ask-18's ref rule, the dependency on TASK-01, and the AGENT line.

**What the owner accepted.** Until the follow-up lands, an empty list whose array type is reachable only through allOf, a sibling combinator, if/then/else or a schema-form dependencies entry can be sent as {}. The owner was told the server then refuses the call loudly with -32602. That holds for a module CLI that checks its full Draft-07 schema, as the -32602 row of the module contract requires. fixture-cli.ts does not check all of it: in the table above it accepted the wrong {} under if/then, schema-form dependencies and patternProperties. patternProperties, and branches told apart only by a pattern or by a recursive $ref past its first repeat, stay unguaranteed for good.

**For the next agent.**

- The candidate is ae22b86 on the task branch. This contract asks for no code change on it.
- Reviewer: F-TASK-02-16 is outside AC-2 now, because the follow-up task owns allOf. Judge AC-2's empty-table clause by its guaranteed list. additionalProperties, items, tuple items, additionalItems and $ref are not in the AC-2 check: verify them with a probe like the planner's, through isolated Rex, using the schemas in the table above.
- Implementer, if a remediation comes back: do not add allOf, sibling-combinator, if/then/else or dependencies handling or tests here. The follow-up task owns them, in the same two files.
- Reading list:
  - `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-02/triage-4.json`, and finding F-TASK-02-16 in `cycle-8.verdict.json` beside it.
  - `evidence/reviewer-cycle-8-r0/nested-encoding.ts` and `nested-encoding.log` in that folder: the reviewer's oneOf and allOf probe, which the planner's probe extends.
  - packages/rex-codegen/src/plugins/rex-lua/preflight.ts at ae22b86: `R.choose_empty_table_kind` (lines 391-409), `R.schema_prefers_array` (986-1030), `select_encoding_branch` and `resolve_child_schema` (1032-1076), and `R.encode_json_value` (1078-1125).
  - packages/rex-codegen/test/lua-rex.e2e.test.ts at ae22b86: the AC-2 test (lines 642-850), with the choice and tuple params at lines 181-209.

## Handoff

```json
{
  "task": "TASK-02",
  "commit_sha": "89ac13301988557d68aab603267183c00af32388",
  "done": "Re-verified TASK-02 at merge commit 89ac13301988557d68aab603267183c00af32388 against the ask-19 narrowed contract with zero code changes needed (per ask-19, allOf, sibling combinators, if/then/else, and schema-form dependencies belong to the split follow-up task). All eight AC verify commands passed twice deterministically on 89ac13301988557d68aab603267183c00af32388 against real isolated rex 1.0.0-preview.1 and fixture-cli.ts child processes, and an isolated-Rex exact-bytes probe verified all 20 guaranteed AC-2 empty-table shapes (direct param, properties, additionalProperties, single-schema items, tuple items, additionalItems, $ref, 3-level recursive $ref, matched oneOf/anyOf branches, and {} fallback) with both strict and open echo schemas. All five workspace verification gates exited 0 on the clean merge commit (bun install --frozen-lockfile, Biome 2.6.9 across 53 files, TypeScript typecheck across both packages, scripts/check-workflows.sh, and REX_AUTOSTART=0 bun test with 112 pass / 0 fail across 8 files), and the trunk-to-HEAD diff matches the exact 13 write_allowed paths.",
  "deviations": [
    "Per ask-19 ('The candidate is ae22b86 on the task branch. This contract asks for no code change on it'), no source files were edited on top of merge commit 89ac13301988557d68aab603267183c00af32388; existing start-state RED logs from prior cycles (implementer-cycle-1/red/ac-{1,3,4,5,6,7}.log, implementer-cycle-10/red/ac-2.log, and implementer-cycle-9/red/ac-8.log) are retained unmodified alongside fresh cycle-11 exact-candidate GREEN receipts under implementer-cycle-11/green/.",
    "Appended a 20-case isolated-Rex exact-bytes probe covering every guaranteed AC-2 shape (including additionalProperties, single-schema items, tuple items, additionalItems, $ref, and 3-level recursive $ref beyond the lua-rex.e2e.test.ts assertions) to implementer-cycle-11/green/ac-2.log without modifying repository files."
  ],
  "concerns": [],
  "findings": [
    "All 20 guaranteed AC-2 empty-table shapes (direct array/object, properties, additionalProperties array/object, single-schema items array/object, tuple items, additionalItems array/object, $ref Holder/List/Dict, 3-level recursive Node and ArrNode $ref, oneOf ref object/array branches, anyOf tuple object/array branches, and unconstrained {} fallback) sent exact expected JSON-RPC request bytes and exited 0 under both strict and permissive fixture-cli documents through isolated rex 1.0.0-preview.1 (packages/rex-codegen/src/plugins/rex-lua/preflight.ts:391-410,986-1125).",
    "Cycle-8 finding F-TASK-02-16 (allOf conjunct empty-array encoding) is out of TASK-02 scope under ask-19 and owned by the split follow-up task; preflight.ts and lua-rex.e2e.test.ts were left untouched at 89ac13301988557d68aab603267183c00af32388.",
    "Merged trunk commit a0d02b3 (plus landed TASK-09 in packages/action-network-client-generator) merged cleanly with zero conflicts and zero edits to TASK-02's 13 write_allowed files; full workspace bun test now runs 112 passing tests across 8 files.",
    "review_rules.py list on AGENTS.md governing all 13 write_allowed paths reports status no-section and zero rules.",
    "findPercentRef in packages/rex-codegen/src/conformance.ts:315-341 fails closed before ajv.compile (:912-918) on any own string \"$ref\" member holding '%' anywhere in methodDef.result.schema or resolvedDocument.components.schemas (including const/enum/default/examples), preventing Ajv 8.20.0's RFC 6901 section 6 percent-decoding from validating a literal-'%' component against a differently named decoded component while leaving the three pinned Ajv overrides unchanged.",
    "Lua 5.1 preflight omits ECMA-262 pattern and patternProperties regexes and stops recursing into $ref past depth 2, so packages/rex-codegen/src/plugins/rex-lua/preflight.ts:166,220,391,467 uses three-valued partial evaluation (_has_pattern, _has_pattern_props, uncertain return flag) so definitely-invalid inputs still fail pre-exec while uncertain combinator branch outcomes delegate to the CLI (-32602).",
    "Ajv 8.20.0's default ownProperties:false reads inherited Object.prototype members and fast-deep-equal@3.1.3 inspects .constructor/.valueOf(), so packages/rex-codegen/src/conformance.ts:143-155 and :343-381 convert decoded replies with toNullProtoJson and replace const/enum/uniqueItems via removeKeyword/addKeyword with own-property deepEqual while preserving exact new Ajv({ strict: false, validateFormats: false, allErrors: true }).",
    "Ajv 8.20.0 drops literal \"__proto__\" keys from properties, patternProperties, and dependencies, so preserveProtoKeywordsInSchema and normalizeComponentSchemas in packages/rex-codegen/src/conformance.ts:189-307 rewrite literal \"__proto__\" entries to Ajv-safe equivalents without altering $ref, $schema, or data keywords.",
    "Ajv 8.20.0's built-in multipleOf uses floating-point division; per ask-14, exact decimal-aware multipleOf is owned by the split follow-up task and intentionally absent from packages/rex-codegen/src/conformance.ts.",
    "Installed Rex is rex 1.0.0-preview.1 (commit 011a9bdf320f, api revision 31); `rex version` prints version info while `rex --version` exits 2.",
    "In Rex's Lua 5.1 runtime, rex.json.decode converts JSON null to Lua nil and cannot distinguish absent keys from explicit null values, so R.slice_json_object_fields in packages/rex-codegen/src/plugins/rex-lua/runners.ts:208 slices top-level RFC 8259 fields directly from the raw stdout line to enforce result XOR error, id: null rules, and verbatim result bytes.",
    "Child CLI -32602 error.data.issues entries are untrusted input, so SAFE_ISSUE_CODES and sanitize_issue_field in packages/rex-codegen/src/plugins/rex-lua/runners.ts:263-544 reconstruct every output field from compile-time param_specs/defs schema keys and allowlist code.",
    "macOS enforces a 103-byte sun_path limit on Unix sockets; placing isolated Rex temp dirs under /tmp via makeShortTempDir in packages/rex-codegen/test/helpers.ts:76 avoids Rex's SSH-agent socket path length warning."
  ],
  "scope_impact": [],
  "feedback": []
}
```
