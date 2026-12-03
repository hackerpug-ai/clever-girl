# TASK-05: Network module: translate OpenAPI and tRPC to OpenRPC

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: feature
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-01 (every emitted golden must pass 01's reader and its linter rules)
> Files: packages/action-network-client-generator/src/trpc-openapi.ts, packages/action-network-client-generator/src/openrpc-emitter.ts, packages/action-network-client-generator/src/cli.ts, packages/action-network-client-generator/src/index.ts, packages/action-network-client-generator/test/openrpc-emitter.test.ts, packages/action-network-client-generator/test/fixtures/loopback-services.ts, packages/action-network-client-generator/test/fixtures/identity.openapi.json, packages/action-network-client-generator/test/fixtures/trpc-openapi-3.1.1.json, openrpc/fixtures/identity.openrpc.json, openrpc/fixtures/hono.openrpc.json, openrpc/fixtures/trpc-router.openrpc.json, openrpc/rules.yml, packages/rex-codegen/test/openrpc-contract.test.ts, AGENTS.md
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts, chunk T5)

## Context

This task is the network module's translation half: OpenAPI and tRPC sources become OpenRPC documents (the goldens this repo pins under openrpc/fixtures/), per decision D3/D4 — a module translates its own source contract; the generator reads OpenRPC only. The hoisting, nullable, body-flattening and error rules come from the binding scope's T5 with the round-5 probes (Zod emits #/definitions/__schema0; @trpc/openapi drops .meta() and bounds) baked in.

Root cause summary: Lua generation is coupled inside clever-girl's Bun network-client builder (src/builder.ts:340 -> src/lua-generator.ts) with no OpenRPC-only Rust generator framework (dual OpenRPC + direct argv CLI readers, unified config, dual near-source/bundle presets), no generic x-http JSON-RPC pass-through CLI supporting bundled/unbundled packaging with file_env/hooks, no OpenRPC 1.4.1 lint gate, and no docs/how-it-works.md, docs/building-modules.md, updated CONTRIBUTING.md, or root AGENTS.md.

The owner asked for an abstraction of the translation layer: one tool that reads any command-line program with a strongly typed interface and writes Rex Lua actions that match that interface and run the program through rex.exec. Today that logic is coupled inside clever-girl's network-client builder (src/builder.ts -> src/lua-generator.ts), with no OpenRPC contract, no generic JSON-RPC module runtime, no lint gate and no docs. The owner's pinned decisions D1-D19 rebuild it in TypeScript on Bun, OpenRPC as the only generator input contract, modules translate their own source contracts.

Task order follows the binding scope's depends_on.

For full reproduction evidence, considered alternatives, challenger notes and the pinned decisions D1-D19, READ the binding scope named on the `> Scope:` line above (durable ScopeState JSON per brain/docs/SCOPESTATE-CONTRACT.md). That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: Translation goldens. `emit-openrpc` and emitOpenRpc() turn identity.openapi.json, the Hono app and the tRPC router in loopback-services.ts into documents that equal openrpc/fixtures/{identity,hono,trpc-router}.openrpc.json byte for byte on two runs, and T1's reader and negative cases still pass on the regenerated goldens. openrpc-emitter.test.ts also pins one small golden or one refusal per rule in AC2-AC4: a 204, a 3.0 nullable, a 2020-12 tuple, a recursive Zod type, a schema shared by two methods, a body with minProperties, a path/query clash, a body-property clash, a cookie param, a text/plain body, an `rpc.`-prefixed operationId, an @trpc/openapi operation with no summary, and an unevaluatedProperties schema.
- [ ] AC-2: Document shape. openrpc "1.4.1"; methods sorted by name; NO servers[] (the URL lives in module config, so one document serves every environment and rpc.discover equality holds everywhere); paramStructure by-name; params ordered path, query, header, body; result.description always set; x-http {method, path, protocol: rest|trpc} on methods and x-http-in path|query|header|body on params (both pass validate: verified); protocol is trpc for every method of a tRPC router and of an OpenAPI source translated with the tRPC option (AC-5), and rest for every method of any other OpenAPI source, whatever its shape; x-rex-auth holds scheme names only. Methods: one per GET/POST/PUT/PATCH/DELETE operation (HEAD/OPTIONS/TRACE skipped) and one per tRPC query or mutation (subscriptions skipped). Name = operationId matching ^[A-Za-z][A-Za-z0-9_]*$ or the tRPC path. A name starting with `rpc.` fails translation. x-rex-mutating: false for GET and tRPC queries, true for POST/PUT/PATCH/DELETE and mutations; an OpenAPI operation's own boolean x-rex-mutating overrides; a non-boolean one fails translation.
- [ ] AC-3: Draft-07 and $ref scope. Schemas come from z.toJSONSchema target draft-07 or from OpenAPI conversion. Every definitions/$defs entry is hoisted into components.schemas as `<method with '.' as '_'>__<name>` (must match ^[A-Za-z0-9_]+$), and every ref is rewritten to `#/components/schemas/<that name>`. A hoisted name already holding a different schema fails translation, naming both. No `#/definitions` or `#/$defs` ref survives: Zod emits `#/definitions/__schema0` for recursive and shared types (verified), which would resolve against the closed OpenRPC root, and the linter does not flag that. OpenAPI #/components/schemas/X refs keep their pointer with X copied in converted form. prefixItems -> items[] + additionalItems; 3.0 nullable:true -> type [T,"null"] (anyOf [S, {type:"null"}] when S has no type, or has enum or $ref); boolean exclusiveMinimum/Maximum -> numeric; $schema, discriminator, xml, externalDocs and example are stripped; unevaluatedProperties, $dynamicRef, $anchor and $id fail translation. Result object schemas are opened (additionalProperties:false removed at every level) so a field the server adds is not an error.
- [ ] AC-4: Params, results and errors. A JSON body becomes one param per property only when its schema uses no object-level keyword other than type, properties, required, additionalProperties:false, title and description. Otherwise it becomes one `body` param keeping the whole schema, so object-level constraints such as minProperties, dependencies and patternProperties survive. A path/query/header name clash fails translation, naming both locations. A body property that clashes with another param keeps the body whole as `body`. Authorization, Accept, Content-Type and module-managed headers (the caller's reservedHeaderNames) are stripped in any letter case before reading schemas, with or without the tRPC option (AC-5), when a parameter list (a path item's or an operation's) declares each of them at most once, letter case ignored; an operation's declaration replaces the path item's. A parameter list that declares one of these headers more than once, in the same or another letter case, is outside this criterion: the task split off by ask-13 owns stripping such repeats before the same-scope duplicate check (see Amendments). Cookie params and non-JSON media fail translation. Results: 2xx responses in ascending order; 204 or no content -> {type:"null"}; several distinct schemas -> anyOf; tRPC .output() -> result; no .output() -> {}, the empty schema (any JSON value), and that document lints with zero diagnostics because openrpc/rules.yml admits {} (AC-7). Errors: one closed ErrorObject {code: status, message: response description} per explicit 4xx/5xx; default, 4XX and 5XX give none (those statuses still pass through at runtime and conformance reports them as undeclared). tRPC methods always list 400, 404 and 500, list 401 when the service has auth, and add meta.errors code names as their statuses. The source's rejected excerpts are sanitized.
- [ ] AC-5: Metadata. summary <- OpenAPI summary / tRPC meta.title; description <- description / meta.description; x-rex-keywords <- operation x-rex-keywords / meta.keywords split on whitespace. trpc mode keeps every .meta() field and every Zod bound (integer, minLength, minimum, maximum) on the Agent-Content-shaped router. An OpenAPI document is read as @trpc/openapi 3.1.1 output only when the caller says so: the option `trpcOpenApi: true` of emitOpenRpc() and emitOpenRpcFromFile(), or `emit-openrpc --kind openapi --trpc-openapi`. Without the option every OpenAPI operation is REST: nothing is unwrapped and every method's x-http.protocol is rest, whatever the document's version, response or error shapes, response descriptions, component names or x- extensions; no code infers tRPC from a document. With the option every operation is tRPC: x-http.protocol is trpc; each 2xx JSON schema {result:{data:S}} becomes S and {result:{}} becomes {type:"null"}; a GET's `input` query parameter becomes its object's properties, one query param each, when that object is plain under AC-4's flattening rule, else it stays one `input` param. Under the option a PUT, PATCH or DELETE operation fails translation with code trpc_openapi_verb, and a 2xx response with no JSON media entry, or with a JSON schema that is not one of those two envelopes, fails with trpc_openapi_envelope; both name the operation. The option applies to OpenAPI sources only: with a tRPC router it fails translation with invalid_option, and `emit-openrpc` refuses `--trpc-openapi` unless the kind is openapi, given or inferred from a .json/.yaml/.yml input (exit 1, nothing written). An operation with no summary or description fails translation, naming the operation; nothing is invented, because @trpc/openapi drops .meta() and Zod bounds (round-5 probe).
- [ ] AC-6: identity.openapi.json matches home-one 15c1580f8 apps/identity/src/contracts.ts and src/http.ts: health (GET), bind (POST, BindOutputSchema.instanceId required, jobKey in the contract), refresh, close (DELETE /bind -> 204 -> result {type:"null"}), errors 400/401/404/409/429/500. Proven live against local Identity in T7. Because jobKey is in the contract, bind in openrpc/fixtures/identity.openrpc.json has 7 params: role, roleVersion, harness, parent, project, repo, jobKey. TASK-01 pinned its placeholder's 6 at four lines in two files, and each of those lines moves to 7 and changes in no other way: the param-count-limit reason comment in openrpc/rules.yml (`Identity's bind has 7.`), and in packages/rex-codegen/test/openrpc-contract.test.ts the rules-text regex (`Identity's bind has 7`), the comment above the count, and the count (`.toBe(7)`). openrpc-contract.test.ts changes nowhere else; openrpc/rules.yml changes only there and in AC-7's schema-type block.
- [ ] AC-7: Every emitted document passes openrpc-linter validate and T1's reader, and lint -r openrpc/rules.yml reports no error-severity diagnostic. Zero diagnostics of any severity (lint prints null) is required of the three committed goldens and of the well-typed contracts this task pins: identity.openapi.json, the Hono app and the tRPC router in loopback-services.ts, trpc-openapi-3.1.1.json translated with the tRPC option, and every inline source the AC-1 to AC-6 tests translate (the untyped tRPC procedure whose result is {} included, AC-4); the tests check each with toEqual([]). For any other source a warn-severity diagnostic is the linter's to report, not an emitter defect: the emitter writes the source's schemas as AC-3 converts them, adds no type the source did not declare, and is not required to refuse or rewrite a source to avoid a warning. The AC-7 test translates one such source, F-TASK-05-7's input (an OpenAPI 3.1.1 GET whose 200 schema is {minLength: 1}), and sees validate exit 0, T1's reader accept it, result.schema equal {minLength: 1}, and lint report exactly [["schema-type", "warn"]]. openrpc/rules.yml overrides recommended's schema-type rule (given $..schema) so the empty schema {} passes, because AC-4 emits {} (any JSON value) for a tRPC procedure with no .output(); every other schema with none of type, oneOf, anyOf, allOf, enum, const or $ref still gets a schema-type warn, and the AC-7 test lints one document whose result schema is non-empty and untyped and sees exactly that one warn. schema-type is never set to ignore, and no test filters a diagnostic: every lint check compares the complete list of [ruleId, severity] pairs. AGENTS.md's lint-policy bullet names the override. The linter runs as ./node_modules/.bin/openrpc-linter: it is a root devDependency and is not on PATH. All existing action-network-client-generator tests pass unchanged; outside this package, the only existing test that changes is TASK-01's Identity bind count (AC-6). index.ts exports only grow. src/*.ts contains no 'home-one', 'identity', 'badge' or 'refresh' string in code, and the four src files this task writes (trpc-openapi.ts, openrpc-emitter.ts, cli.ts, index.ts) contain none anywhere, comments included. Two older JSDoc comments outside this task's files (src/config.ts:1164, src/trpc.ts:34) use the word identity and stay as they are.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | Translation goldens. | AC-1 | `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t "AC-1"` | [ ] TRUE [ ] FALSE |
| 2 | Document shape. | AC-2 | `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t "AC-2"` | [ ] TRUE [ ] FALSE |
| 3 | Draft-07 and $ref scope. | AC-3 | `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t "AC-3"` | [ ] TRUE [ ] FALSE |
| 4 | Params, results and errors. | AC-4 | `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t "AC-4"` | [ ] TRUE [ ] FALSE |
| 5 | Metadata; OpenAPI input is unwrapped as tRPC only under the caller's explicit option, and is REST otherwise. | AC-5 | `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t "AC-5"` | [ ] TRUE [ ] FALSE |
| 6 | identity.openapi.json matches home-one 15c1580f8 Identity, bind has 7 params with jobKey, and TASK-01's count pins read 7. | AC-6 | `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t "AC-6" && bun test packages/rex-codegen/test/openrpc-contract.test.ts -t "AC-2"` | [ ] TRUE [ ] FALSE |
| 7 | Every emitted document passes validate and T1's reader with no error-severity lint diagnostic; the goldens and the well-typed contracts lint with zero diagnostics; rules.yml lets only the empty schema {} past schema-type; the package's existing tests pass unchanged. | AC-7 | `./node_modules/.bin/openrpc-linter lint openrpc/fixtures/hono.openrpc.json -r openrpc/rules.yml --format json && bun test packages/action-network-client-generator/test/` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-05",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "After T1: the strict reader accepts the three openrpc/fixtures goldens, which at this stage are minimal placeholders; the emitter (trpc-openapi.ts, openrpc-emitter.ts) and its tests do not exist. @trpc/server 11.35.1, @hono/zod-openapi and zod 4.6.7 are installed per bun.lock.",
   "seed_method": "cli",
   "records": [
    "`test -f packages/action-network-client-generator/src/trpc-openapi.ts` exits 1",
    "`test -f packages/action-network-client-generator/src/openrpc-emitter.ts` exits 1",
    "`grep -c '@trpc/server' bun.lock` exits 0 with at least 1 match",
    "`test -f openrpc/fixtures/identity.openrpc.json` exits 0"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/action-network-client-generator/src/trpc-openapi.ts",
   "packages/action-network-client-generator/src/openrpc-emitter.ts",
   "packages/action-network-client-generator/src/cli.ts",
   "packages/action-network-client-generator/src/index.ts",
   "packages/action-network-client-generator/test/openrpc-emitter.test.ts",
   "packages/action-network-client-generator/test/fixtures/loopback-services.ts",
   "packages/action-network-client-generator/test/fixtures/identity.openapi.json",
   "packages/action-network-client-generator/test/fixtures/trpc-openapi-3.1.1.json",
   "openrpc/fixtures/identity.openrpc.json",
   "openrpc/fixtures/hono.openrpc.json",
   "openrpc/fixtures/trpc-router.openrpc.json",
   "openrpc/rules.yml",
   "packages/rex-codegen/test/openrpc-contract.test.ts",
   "AGENTS.md"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-1\"",
   "test_tier": "integration",
   "verification_service": "real @hono/zod-openapi app and tRPC v11 router modules + filesystem",
   "scenario": {
    "id": "TASK-05.AC-1",
    "test_tier": "integration",
    "verification_service": "real @hono/zod-openapi app and tRPC v11 router modules + filesystem",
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
        "implement the criterion in the task's named files, then run `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-1\"` against real @hono/zod-openapi app and tRPC v11 router modules + filesystem",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "`emit-openrpc` and emitOpenRpc() turn identity.openapi.json, the Hono app and the tRPC router in loopback-services.ts into documents that equal openrpc/fixtures/{identity,hono,trpc-router}.openrpc.json byte for byte on t",
        "openrpc-emitter.test.ts also pins one small golden or one refusal per rule in AC2-AC4: a 204, a 3.0 nullable, a 2020-12 tuple, a recursive Zod type, a schema shared by two methods, a body with minProperties, a path/query",
        "`bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-1\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "Translation goldens. `emit-openrpc` and emitOpenRpc() turn identity.openapi.json, the Hono app and the tRPC router in loopback-services.ts into documents that equal openrpc/fixtures/{identity,hono,trpc-router}.openrpc.json byte for byte on two runs, and T1's reader and negative cases still pass on the regenerated goldens. openrpc-emitter.test.ts also pins one small golden or one refusal per rule in AC2-AC4: a 204, a 3.0 nullable, a 2020-12 tuple, a recursive Zod type, a schema shared by two methods, a body with minProperties, a path/query clash, a body-property clash, a cookie param, a text/plain body, an `rpc.`-prefixed operationId, an @trpc/openapi operation with no summary, and an unevaluatedProperties schema."
  },
  {
   "id": "AC-2",
   "verify": "bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-2\"",
   "test_tier": "integration",
   "verification_service": "real OpenAPI documents, Hono app and tRPC router + filesystem",
   "scenario": {
    "id": "TASK-05.AC-2",
    "test_tier": "integration",
    "verification_service": "real OpenAPI documents, Hono app and tRPC router + filesystem",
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
        "implement the criterion in the task's named files, then run `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-2\"` against real OpenAPI documents, Hono app and tRPC router + filesystem",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "openrpc \"1.4.1\"; methods sorted by name; NO servers[] (the URL lives in module config, so one document serves every environment and rpc.discover equality holds everywhere); paramStructure by-name; params ordered path, qu",
        "Name = operationId matching ^[A-Za-z][A-Za-z0-9_]*$ or the tRPC path.",
        "A name starting with `rpc.` fails translation.",
        "an OpenAPI source translated without the tRPC option emits protocol rest on every method: F-TASK-05-6's input (GET /widgets whose 200 is {result:{data: string[]}} and whose 400 is {error:{code: string, message: string, data: object}}) emits protocol rest with result.schema equal to the whole 200 object, and lints with 0 diagnostics",
        "`bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-2\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "a method of an OpenAPI source translated without the tRPC option labeled trpc, or its 2xx envelope unwrapped"
       ]
      }
     }
    ]
   },
   "text": "Document shape. openrpc \"1.4.1\"; methods sorted by name; NO servers[] (the URL lives in module config, so one document serves every environment and rpc.discover equality holds everywhere); paramStructure by-name; params ordered path, query, header, body; result.description always set; x-http {method, path, protocol: rest|trpc} on methods and x-http-in path|query|header|body on params (both pass validate: verified); protocol is trpc for every method of a tRPC router and of an OpenAPI source translated with the tRPC option (AC-5), and rest for every method of any other OpenAPI source, whatever its shape; x-rex-auth holds scheme names only. Methods: one per GET/POST/PUT/PATCH/DELETE operation (HEAD/OPTIONS/TRACE skipped) and one per tRPC query or mutation (subscriptions skipped). Name = operationId matching ^[A-Za-z][A-Za-z0-9_]*$ or the tRPC path. A name starting with `rpc.` fails translation. x-rex-mutating: false for GET and tRPC queries, true for POST/PUT/PATCH/DELETE and mutations; an OpenAPI operation's own boolean x-rex-mutating overrides; a non-boolean one fails translation."
  },
  {
   "id": "AC-3",
   "verify": "bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-3\"",
   "test_tier": "integration",
   "verification_service": "real OpenAPI documents, Hono app and tRPC router + T1 strict reader",
   "scenario": {
    "id": "TASK-05.AC-3",
    "test_tier": "integration",
    "verification_service": "real OpenAPI documents, Hono app and tRPC router + T1 strict reader",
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
        "implement the criterion in the task's named files, then run `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-3\"` against real OpenAPI documents, Hono app and tRPC router + T1 strict reader",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Draft-07 and $ref scope.",
        "Schemas come from z.toJSONSchema target draft-07 or from OpenAPI conversion.",
        "Every definitions/$defs entry is hoisted into components.schemas as `<method with '.' as '_'>__<name>` (must match ^[A-Za-z0-9_]+$), and every ref is rewritten to `#/components/schemas/<that name>`.",
        "`bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-3\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "Draft-07 and $ref scope. Schemas come from z.toJSONSchema target draft-07 or from OpenAPI conversion. Every definitions/$defs entry is hoisted into components.schemas as `<method with '.' as '_'>__<name>` (must match ^[A-Za-z0-9_]+$), and every ref is rewritten to `#/components/schemas/<that name>`. A hoisted name already holding a different schema fails translation, naming both. No `#/definitions` or `#/$defs` ref survives: Zod emits `#/definitions/__schema0` for recursive and shared types (verified), which would resolve against the closed OpenRPC root, and the linter does not flag that. OpenAPI #/components/schemas/X refs keep their pointer with X copied in converted form. prefixItems -> items[] + additionalItems; 3.0 nullable:true -> type [T,\"null\"] (anyOf [S, {type:\"null\"}] when S has no type, or has enum or $ref); boolean exclusiveMinimum/Maximum -> numeric; $schema, discriminator, xml, externalDocs and example are stripped; unevaluatedProperties, $dynamicRef, $anchor and $id fail translation. Result object schemas are opened (additionalProperties:false removed at every level) so a field the server adds is not an error."
  },
  {
   "id": "AC-4",
   "verify": "bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-4\"",
   "test_tier": "integration",
   "verification_service": "real OpenAPI documents, Hono app and tRPC router + filesystem",
   "scenario": {
    "id": "TASK-05.AC-4",
    "test_tier": "integration",
    "verification_service": "real OpenAPI documents, Hono app and tRPC router + filesystem",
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
        "implement the criterion in the task's named files, then run `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-4\"` against real OpenAPI documents, Hono app and tRPC router + filesystem",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Otherwise it becomes one `body` param keeping the whole schema, so object-level constraints such as minProperties, dependencies and patternProperties survive.",
        "A body property that clashes with another param keeps the body whole as `body`.",
        "a reserved header declared once in a parameter list is stripped in any letter case before its schema is read: a POST declaring AuThOrIzAtIoN, ACCEPT, content-type and x-tenant (reservedHeaderNames [\"X-Tenant\"]) once each, every one with a schema translation would refuse, plus X-Trace-Id, emits exactly the params X-Trace-Id (header) and body (body)",
        "Results: 2xx responses in ascending order; 204 or no content -> {type:\"null\"}; several distinct schemas -> anyOf; tRPC .output() -> result; no .output() -> {}.",
        "the untyped tRPC regression (a procedure with no .output()) emits result.schema {} and passes validate, lint -r openrpc/rules.yml with 0 diagnostics, and T1's reader, with no diagnostic allowance in the test",
        "`bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-4\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "a schema-type warning tolerated for the untyped {} result (an allowSchemaTypeWarn-style option or any other diagnostic filter in the test)"
       ]
      }
     }
    ]
   },
   "text": "Params, results and errors. A JSON body becomes one param per property only when its schema uses no object-level keyword other than type, properties, required, additionalProperties:false, title and description. Otherwise it becomes one `body` param keeping the whole schema, so object-level constraints such as minProperties, dependencies and patternProperties survive. A path/query/header name clash fails translation, naming both locations. A body property that clashes with another param keeps the body whole as `body`. Authorization, Accept, Content-Type and module-managed headers (the caller's reservedHeaderNames) are stripped in any letter case before reading schemas, with or without the tRPC option (AC-5), when a parameter list (a path item's or an operation's) declares each of them at most once, letter case ignored; an operation's declaration replaces the path item's. A parameter list that declares one of these headers more than once, in the same or another letter case, is outside this criterion: the task split off by ask-13 owns stripping such repeats before the same-scope duplicate check (see Amendments). Cookie params and non-JSON media fail translation. Results: 2xx responses in ascending order; 204 or no content -> {type:\"null\"}; several distinct schemas -> anyOf; tRPC .output() -> result; no .output() -> {}, the empty schema (any JSON value), and that document lints with zero diagnostics because openrpc/rules.yml admits {} (AC-7). Errors: one closed ErrorObject {code: status, message: response description} per explicit 4xx/5xx; default, 4XX and 5XX give none (those statuses still pass through at runtime and conformance reports them as undeclared). tRPC methods always list 400, 404 and 500, list 401 when the service has auth, and add meta.errors code names as their statuses. The source's rejected excerpts are sanitized."
  },
  {
   "id": "AC-5",
   "verify": "bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-5\"",
   "test_tier": "integration",
   "verification_service": "real tRPC v11 router module + committed @trpc/openapi 3.1.1 document",
   "scenario": {
    "id": "TASK-05.AC-5",
    "test_tier": "integration",
    "verification_service": "real tRPC v11 router module + committed @trpc/openapi 3.1.1 document",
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
        "implement the criterion in the task's named files, then run `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-5\"` against real tRPC v11 router module + committed @trpc/openapi 3.1.1 document",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Without the tRPC option an OpenAPI document is REST whatever its shape: the committed trpc-openapi-3.1.1.json fails translation with invalid_method_name naming notes.create (a dotted name is not a REST name), and a copy without /notes.create, given x-trpc: true at its root and x-trpc: true plus x-http {protocol: \"trpc\"} on GET /get_agent, emits protocol rest on both methods, exactly one `input` query param on each, and each 200 schema's whole {result:{data}} object, with 0 diagnostics",
        "With trpcOpenApi: true, trpc-openapi-3.1.1.json is unwrapped ({result:{data}} -> the data schema; GET ?input= -> the input's properties) with protocol trpc on get_agent, list_agents and notes.create, and `emit-openrpc --kind openapi --trpc-openapi --input <that file>` prints the same bytes as emitOpenRpc() with the option; F-TASK-05-6's input with the option emits protocol trpc and result {type: \"array\", items: {type: \"string\"}}",
        "Under the option a PUT operation fails with trpc_openapi_verb and a GET whose 200 schema is {type: \"array\"} fails with trpc_openapi_envelope, each message naming the operation; trpcOpenApi: true with a tRPC router fails with invalid_option; `emit-openrpc --kind trpc --trpc-openapi` exits 1, its stderr says --trpc-openapi requires --kind openapi, and it writes no --out file",
        "An operation with no summary or description fails translation, naming the operation; nothing is invented, because @trpc/openapi drops .meta() and Zod bounds (round-5 probe).",
        "`bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-5\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "an OpenAPI operation labeled trpc or unwrapped without the caller's option, or code that decides tRPC from a document's content: `grep -cE 'detectTrpcOpenApiDocument|hasExplicitTrpcMarker|inspectTrpcErrorResponses' packages/action-network-client-generator/src/trpc-openapi.ts` printing a count above 0"
       ]
      }
     }
    ]
   },
   "text": "Metadata. summary <- OpenAPI summary / tRPC meta.title; description <- description / meta.description; x-rex-keywords <- operation x-rex-keywords / meta.keywords split on whitespace. trpc mode keeps every .meta() field and every Zod bound (integer, minLength, minimum, maximum) on the Agent-Content-shaped router. An OpenAPI document is read as @trpc/openapi 3.1.1 output only when the caller says so: the option `trpcOpenApi: true` of emitOpenRpc() and emitOpenRpcFromFile(), or `emit-openrpc --kind openapi --trpc-openapi`. Without the option every OpenAPI operation is REST: nothing is unwrapped and every method's x-http.protocol is rest, whatever the document's version, response or error shapes, response descriptions, component names or x- extensions; no code infers tRPC from a document. With the option every operation is tRPC: x-http.protocol is trpc; each 2xx JSON schema {result:{data:S}} becomes S and {result:{}} becomes {type:\"null\"}; a GET's `input` query parameter becomes its object's properties, one query param each, when that object is plain under AC-4's flattening rule, else it stays one `input` param. Under the option a PUT, PATCH or DELETE operation fails translation with code trpc_openapi_verb, and a 2xx response with no JSON media entry, or with a JSON schema that is not one of those two envelopes, fails with trpc_openapi_envelope; both name the operation. The option applies to OpenAPI sources only: with a tRPC router it fails translation with invalid_option, and `emit-openrpc` refuses `--trpc-openapi` unless the kind is openapi, given or inferred from a .json/.yaml/.yml input (exit 1, nothing written). An operation with no summary or description fails translation, naming the operation; nothing is invented, because @trpc/openapi drops .meta() and Zod bounds (round-5 probe)."
  },
  {
   "id": "AC-6",
   "verify": "bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-6\" && bun test packages/rex-codegen/test/openrpc-contract.test.ts -t \"AC-2\"",
   "test_tier": "e2e",
   "verification_service": "local Identity under wrangler dev (in T7)",
   "scenario": {
    "id": "TASK-05.AC-6",
    "test_tier": "e2e",
    "verification_service": "local Identity under wrangler dev (in T7)",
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
        "implement the criterion in the task's named files, then run `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-6\" && bun test packages/rex-codegen/test/openrpc-contract.test.ts -t \"AC-2\"` against local Identity under wrangler dev (in T7)",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "identity.openapi.json matches home-one 15c1580f8 apps/identity/src/contracts.ts and src/http.ts: health (GET), bind (POST, BindOutputSchema.instanceId required, jobKey in the contract), refresh, close (DELETE /bind -> 20",
        "Proven live against local Identity in T7.",
        "bind in openrpc/fixtures/identity.openrpc.json has 7 params, jobKey last, and TASK-01's AC-2 test asserts 7 and passes",
        "`bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-6\" && bun test packages/rex-codegen/test/openrpc-contract.test.ts -t \"AC-2\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "TASK-01's AC-2 test failing with `Expected: 6, Received: 7` on the regenerated Identity golden"
       ]
      }
     }
    ]
   },
   "text": "identity.openapi.json matches home-one 15c1580f8 apps/identity/src/contracts.ts and src/http.ts: health (GET), bind (POST, BindOutputSchema.instanceId required, jobKey in the contract), refresh, close (DELETE /bind -> 204 -> result {type:\"null\"}), errors 400/401/404/409/429/500. Proven live against local Identity in T7. Because jobKey is in the contract, bind in openrpc/fixtures/identity.openrpc.json has 7 params: role, roleVersion, harness, parent, project, repo, jobKey. TASK-01 pinned its placeholder's 6 at four lines in two files, and each of those lines moves to 7 and changes in no other way: the param-count-limit reason comment in openrpc/rules.yml (`Identity's bind has 7.`), and in packages/rex-codegen/test/openrpc-contract.test.ts the rules-text regex (`Identity's bind has 7`), the comment above the count, and the count (`.toBe(7)`). openrpc-contract.test.ts changes nowhere else; openrpc/rules.yml changes only there and in AC-7's schema-type block."
  },
  {
   "id": "AC-7",
   "verify": "./node_modules/.bin/openrpc-linter lint openrpc/fixtures/hono.openrpc.json -r openrpc/rules.yml --format json && bun test packages/action-network-client-generator/test/",
   "test_tier": "integration",
   "verification_service": "@open-rpc/openrpc-linter 0.0.30 binary (root devDependency) + existing bun test suite",
   "scenario": {
    "id": "TASK-05.AC-7",
    "test_tier": "integration",
    "verification_service": "@open-rpc/openrpc-linter 0.0.30 binary (root devDependency) + existing bun test suite",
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
        "implement the criterion in the task's named files, then run `./node_modules/.bin/openrpc-linter lint openrpc/fixtures/hono.openrpc.json -r openrpc/rules.yml --format json && bun test packages/action-network-client-generator/test/` against @open-rpc/openrpc-linter 0.0.30 binary (root devDependency) + existing bun test suite",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Every emitted document passes validate and T1's reader with no error-severity lint diagnostic, and the three goldens and every well-typed contract the tests translate lint with 0 diagnostics (toEqual([]))",
        "the AC-7 test in openrpc-emitter.test.ts runs validate and lint on all three goldens through ./node_modules/.bin/openrpc-linter and counts 0 diagnostics",
        "openrpc/rules.yml's schema-type override admits only the empty schema: the untyped tRPC document lints with 0 diagnostics, and a document whose result schema is { properties: { a: { type: \"string\" } } } gets exactly one diagnostic, schema-type at warn",
        "F-TASK-05-7's input (OpenAPI 3.1.1 GET /widgets whose 200 schema is {minLength: 1} and whose 400 has only a description) translates without refusal: validate exits 0, T1's reader accepts it, result.schema equals {minLength: 1}, and lint reports exactly [[\"schema-type\", \"warn\"]]",
        "`grep -c 'schema-type' AGENTS.md` prints `1` where 9918508 prints `0`: line 13, the OpenRPC lint-policy bullet, names the `schema-type` override, and `git diff --numstat 9918508 -- AGENTS.md` reports 1 line added and 1 deleted",
        "src/*.ts contains no 'home-one', 'identity', 'badge' or 'refresh' string in code, and the four src files this task writes contain none anywhere, comments included",
        "`./node_modules/.bin/openrpc-linter lint openrpc/fixtures/hono.openrpc.json -r openrpc/rules.yml --format json && bun test packages/action-network-client-generator/test/` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "`openrpc-linter` resolved from PATH (exit 127), or a linter test skipped because the binary is missing",
        "schema-type set to severity: ignore or removed, or a test that filters a lint diagnostic or accepts any list but the complete expected one ([] for a golden or a well-typed contract)",
        "an emitted schema carrying a type its source did not declare (for example {type: \"string\", minLength: 1} for {minLength: 1})"
       ]
      }
     }
    ]
   },
   "text": "Every emitted document passes openrpc-linter validate and T1's reader, and lint -r openrpc/rules.yml reports no error-severity diagnostic. Zero diagnostics of any severity (lint prints null) is required of the three committed goldens and of the well-typed contracts this task pins: identity.openapi.json, the Hono app and the tRPC router in loopback-services.ts, trpc-openapi-3.1.1.json translated with the tRPC option, and every inline source the AC-1 to AC-6 tests translate (the untyped tRPC procedure whose result is {} included, AC-4); the tests check each with toEqual([]). For any other source a warn-severity diagnostic is the linter's to report, not an emitter defect: the emitter writes the source's schemas as AC-3 converts them, adds no type the source did not declare, and is not required to refuse or rewrite a source to avoid a warning. The AC-7 test translates one such source, F-TASK-05-7's input (an OpenAPI 3.1.1 GET whose 200 schema is {minLength: 1}), and sees validate exit 0, T1's reader accept it, result.schema equal {minLength: 1}, and lint report exactly [[\"schema-type\", \"warn\"]]. openrpc/rules.yml overrides recommended's schema-type rule (given $..schema) so the empty schema {} passes, because AC-4 emits {} (any JSON value) for a tRPC procedure with no .output(); every other schema with none of type, oneOf, anyOf, allOf, enum, const or $ref still gets a schema-type warn, and the AC-7 test lints one document whose result schema is non-empty and untyped and sees exactly that one warn. schema-type is never set to ignore, and no test filters a diagnostic: every lint check compares the complete list of [ruleId, severity] pairs. AGENTS.md's lint-policy bullet names the override. The linter runs as ./node_modules/.bin/openrpc-linter: it is a root devDependency and is not on PATH. All existing action-network-client-generator tests pass unchanged; outside this package, the only existing test that changes is TASK-01's Identity bind count (AC-6). index.ts exports only grow. src/*.ts contains no 'home-one', 'identity', 'badge' or 'refresh' string in code, and the four src files this task writes (trpc-openapi.ts, openrpc-emitter.ts, cli.ts, index.ts) contain none anywhere, comments included. Two older JSDoc comments outside this task's files (src/config.ts:1164, src/trpc.ts:34) use the word identity and stay as they are."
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
- openrpc/rules.yml now replaces recommended's schema-type rule with a copy that also admits {}. A linter upgrade that changes recommended's schema-type is not picked up; diff the override against the new recommended rule on any linter bump.
- An OpenAPI document generated by @trpc/openapi now translates as REST unless its module passes `--trpc-openapi` (API: `trpcOpenApi: true`); as REST it usually fails at its first dotted operationId. Nothing detects it any more, by the owner's choice (q-01-04), so the docs (TASK-08) must say when to pass the option.
- Emitted CLI and JSON must be Biome-clean under both clever-girl's Biome 2.6.9 and home-one's 2.6.8. Round 4 showed 2.6.8 passing on equivalent files; T6 checks 2.6.9 and T7 checks 2.6.8.
- Until the task split off by ask-13 lands, a source whose path item or operation lists a reserved header (Authorization, Accept, Content-Type or a module-managed name) more than once, in any letter case, fails translation with param_name_clash instead of translating (F-TASK-05-13). One declaration per list, in any letter case, is stripped.

## Verification posture

Per the Supreme Rule: this task is complete only when every AC is verified against the REAL service its row names — real child processes, a real isolated Rex server, real loopback servers, real linter binaries, real filesystem checks. A criterion whose proof is a stub, a skip, or a mocked service is not met. Attach one proof row per AC (command verbatim, exit code, RED and GREEN artifact paths, the line showing the real service was hit). Every RED and GREEN log records, before the command, `git rev-parse HEAD`, `git status --porcelain` and `bun --version`, and after it `EXIT_CODE=<n>`. A GREEN log runs on the clean commit under review: its HEAD is that commit and its `git status --porcelain` output is empty. The AC-7 GREEN log carries the complete `bun test` summary for the package.

## Agent instructions

1. Start from the cycle-8 candidate 6874591. If `git cat-file -t 6874591f2861db905515d558f6616e90be64c0bb` prints `commit`, check out every `> Files:` path from it.
   - It passes all seven verifies and the five AGENTS.md gates (root `bun test`: 87 pass, 0 fail).
   - Review cycle 7 passed AC-1, AC-2, AC-3, AC-5, AC-6 and AC-7 on it and closed F-TASK-05-8 to F-TASK-05-12.
   - Its one open finding, F-TASK-05-13 (a parameter list that repeats a reserved header in another letter case is refused), is outside AC-4 since ask-13.
   - This contract asks for no source or test change on top of 6874591. If 6874591 is not reachable, implement the whole contract and say so under `deviations`.
2. Leave reserved-header handling as 6874591 has it. `applyRawParams()` in openrpc-emitter.ts and `mergeOpenApiParameters()` in trpc-openapi.ts check each parameter list for duplicates first, comparing header names without regard to letter case; the emitter strips reserved headers after that. Do not reorder those steps, do not pass `reservedHeaderNames` into `unwrapTrpcOpenApiDocument()`, and add no regression for a repeated reserved header: the task split off by ask-13 owns all three.
3. These files stay byte-identical to dde2575, as 6874591 keeps them: openrpc/rules.yml, AGENTS.md, packages/rex-codegen/test/openrpc-contract.test.ts, the three goldens, index.ts, and everything under packages/action-network-client-generator/test/fixtures/. Check before you hand off: `git diff --stat dde2575 -- openrpc AGENTS.md packages/rex-codegen packages/action-network-client-generator/test/fixtures packages/action-network-client-generator/src/index.ts` prints nothing.
4. RED logs.
   - Each AC keeps its earlier RED log: AC-1 to AC-5 keep `implementer-cycle-1/red/ac-{1..5}.log`; AC-6 and AC-7 keep `implementer-cycle-2/red/ac-{6,7}.log`.
   - The ask-11 logs (`implementer-cycle-6/red/`) and the F-TASK-05-8 to F-TASK-05-12 logs (`implementer-cycle-7/red/`, `implementer-cycle-8/red/`) stay.
   - ask-13 narrows AC-4 and adds no behavior, so it adds no RED log.
5. Every GREEN log is fresh, on the clean commit under review, with the identity lines from `## Verification posture`.
6. Regenerate the three goldens with `emit-openrpc` and never edit them by hand. Run each linter command as `./node_modules/.bin/openrpc-linter`. Never rely on PATH, and never skip a linter test when the binary is missing: fail it.
7. Before you hand off, run the five gates in AGENTS.md (`bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck`, `bun test`, `bash scripts/check-workflows.sh`) on the clean commit. TASK-02 is withdrawn, and its files are not on your base. If they are, and one of its tests fails on a regenerated golden, report `blocked` with the test name and line under `scope_impact`. Do not edit TASK-02's files.
8. Do not edit any task file, SPRINT.md, or any file outside `> Files:`.

F-TASK-05-6's input, from `evidence/reviewer-cycle-4-r0/reproducer-inputs.json`. AC-2 and AC-5 pin it. F-TASK-05-7's input (AC-7) is this document with the 200 schema replaced by `{ minLength: 1 }` and the 400 reduced to `{ description: "Bad request" }`.

```json
{
  "openapi": "3.1.1",
  "info": {"title": "Widgets", "version": "1.0.0"},
  "paths": {"/widgets": {"get": {
    "operationId": "getWidgets", "summary": "Get widgets", "description": "Read widgets from the REST endpoint",
    "responses": {
      "200": {"description": "Widgets", "content": {"application/json": {"schema": {
        "type": "object",
        "properties": {"result": {"type": "object", "properties": {"data": {"type": "array", "items": {"type": "string"}}}, "required": ["data"]}},
        "required": ["result"]}}}},
      "400": {"description": "Bad request", "content": {"application/json": {"schema": {
        "type": "object",
        "properties": {"error": {"type": "object", "properties": {"code": {"type": "string"}, "message": {"type": "string"}, "data": {"type": "object"}}}}}}}}
    }
  }}}
}
```

## Reading list

1. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-05/cycle-7.verdict.json`: finding F-TASK-05-13 and evidence H and J (`evidence/reviewer-cycle-7-r0/header-reproduction.log` and `header-inputs.json`).
2. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-05/triage-2.json` (route `contract`, target AC-4) and `owner-answer-q-01-05.json` (option 1: split out the header-ordering fix).
3. `packages/action-network-client-generator/src/openrpc-emitter.ts` at 6874591 [PRIMARY PATTERN]:
   - lines 1410-1413: the reserved-header set, built from the three built-ins and `reservedHeaderNames`.
   - lines 1541-1589: `applyRawParams()`, the same-scope duplicate check and the operation-over-path override.
   - lines 1616-1619: the strip.
4. `packages/action-network-client-generator/src/trpc-openapi.ts` at 6874591, lines 628-677: `mergeOpenApiParameters()`, the same check under the tRPC option.
5. `packages/action-network-client-generator/test/openrpc-emitter.test.ts` at 6874591:
   - the AC-4 block from line 1646: the reserved-header case AC-4's end state names.
   - AC-5 case 6k from line 3098: a single stripped Authorization header under the tRPC option.
6. TASK-05.md as published at 0fa37c3, `## Agent instructions` steps 2-5: the ask-11 changes 6874591 already carries.
7. The binding scope's T5 (path on the `> Scope:` line), read together with `## Amendments`.

## Coding standards

- Tests run the real linter binary by path and read real files; no mocked linter output.
- No code infers tRPC from an OpenAPI document. Only the caller's option (`trpcOpenApi: true`, `--trpc-openapi`) selects it.
- For the goldens and every well-typed contract, "zero diagnostics" means `toEqual([])`. A test accepts a non-empty list only for a named control, and then only the exact expected list:
  - `[["schema-type", "warn"]]` for the non-empty untyped schema and for F-TASK-05-7's input.
  - `[["unique-method-summary", "warn"]]` for the pinned duplicate-summary check.
  The `{}` exemption lives in openrpc/rules.yml, never in a test filter.
- The emitter adds no type a source did not declare.
- Goldens are `emit-openrpc` output, byte for byte; no hand edits.
- The emitter's src files name no service: no 'home-one', 'identity', 'badge' or 'refresh', in code or comments.
- openrpc/rules.yml, AGENTS.md, openrpc-contract.test.ts, index.ts, the goldens and the test fixtures stay byte-identical to dde2575.
- Reserved-header stripping keeps 6874591's order. The task split off by ask-13 changes it; this task does not.
- Keep the diff over 6874591 to the minimum (this contract needs none); Biome 2.6.9 clean.

## Amendments

### 2026-12-03: revise from TASK-05's blocked report (ask-4)

Authorized by ask ask-4 (kind revise), source items `TASK-05:blocked:1:scope_impact:0` and `TASK-05:blocked:1:scope_impact:1` of TASK-05's blocked report (cycle 1, checkpoint commit a18d078, report sha256 36213cb21209bb5025cc3618159b43734d6e67bfaf46644c492cc04e103f0c63). The code at a18d078 passed every check it could run. Two defects in this contract blocked it.

What changed:

- **Write scope and AC-6 (scope_impact 0).** AC-6 puts jobKey in Identity's contract, so the emitted bind has 7 params. TASK-01 pinned 6, taken from its placeholder fixture, at four lines in two files outside this task's write list, so root `bun test` failed on TASK-01's AC-2 test. Both files join `> Files:` and `write_allowed`, limited to those four lines. AC-6 now names the lines, and its verify adds TASK-01's AC-2 test. The count stays exact (7, not a range), and the param-count policy is unchanged: param-count-limit stays ignored because by-name params carry no ordering cost. Probed 2026-12-03 on a18d078 plus the four edits: the AC-6 verify exits 0, and with `.toBe(6)` restored TASK-01's AC-2 test fails with `Expected: 6, Received: 7`.
- **AC-7 verify (scope_impact 1).** The linter now runs by path, as TASK-01's AC-2 runs it; bare `openrpc-linter` is not on PATH and exited 127. The verify also runs the package's tests: bare lint checks one document and exits 0 on warnings, while the AC-7 test counts 0 diagnostics on all three goldens, and the package run proves "pass unchanged". Probed on the same tree: exit 0, `null` from lint, 73 pass, 0 fail.
- **AC-7 wording, from the same report's feedback.** "All existing package tests pass unchanged" now names this package, because AC-6 must change one TASK-01 test. The forbidden-string clause now covers code in every src/*.ts and every byte of the four src files this task writes. Two older JSDoc comments outside this task's files, src/config.ts:1164 and src/trpc.ts:34, contain "identity", and this task may not edit them. a18d078's AC-7 test already checks exactly this.
- **Guidance.** Agent instructions, a reading list, coding standards and log identity lines are added.

Probed with all five AGENTS.md gates on a18d078 plus the four edits: every gate exited 0 (root `bun test`: 87 pass, 0 fail).

Not changed: the objective, AC-1 to AC-5 and their verify commands, the 11 original write paths, the dependency on TASK-01, and gate step 5.

Notes for the orchestrator: TASK-01.md's AC-2 text and the binding scope's T1 and `param_count_policy` still say "Identity's bind has 6", which described TASK-01's placeholder fixture. TASK-01's AC-2 verify still exits 0 after this change (probed). Owner follow-up: correct that clause in the binding scope (/kb-improvement-plan). The TASK-01 note about SPRINT.md gate step 1 (bare `openrpc-linter` is not on PATH) still stands.

### 2026-12-03: revise from TASK-05's blocked report (ask-6)

Authorized by ask ask-6 (kind revise), which replaces ask-5, source item `TASK-05:blocked:3:scope_impact:0:87c3374ab93b7d4f5261a092b14525a19fc70452d12f6e95c1afd78b1727ff0e` of TASK-05's blocked report (cycle 3, checkpoint commit 9918508, report sha256 87c3374ab93b7d4f5261a092b14525a19fc70452d12f6e95c1afd78b1727ff0e). This entry replaces the ask-4 limit of openrpc/rules.yml to one line.

The contradiction: AC-4 says a tRPC procedure with no `.output()` gets result schema `{}`. AC-7 says every emitted document lints with zero diagnostics. Linter 0.0.30's recommended `schema-type` rule (`given: $..schema`; it requires one of `type`, `oneOf`, `anyOf`, `allOf`, `enum`, `const` or `$ref`) warns on `{}`. The ask-4 amendment let this task change only line 20 of openrpc/rules.yml, so no fix was in scope.

The choice: keep `{}`, and override `schema-type` in openrpc/rules.yml so it also accepts the empty schema. This is the implementer's option 1, and it is what the reviewer's F-TASK-05-3 asked for. The other two options were rejected:

- Allowing the warning for untyped documents would weaken AC-7's zero-diagnostics requirement.
- Emitting `true` instead of `{}` passes only because JSON Schema's `required` ignores non-objects. `true` has no type either, so it dodges the rule while meaning exactly what `{}` means. Emitting `{type: [all six types]}` spells "any value" verbosely in every untyped result and drops the empty schema the reviewer asked to keep.

What changed:

- **AC-7** names the `schema-type` override and adds a check that a non-empty untyped schema still warns, so the override cannot become `severity: ignore`. It forbids diagnostic filters in tests and requires AGENTS.md's lint-policy bullet to name the override.
- **AC-4** says the `{}` document lints clean, and its end state forbids a warning allowance in the test.
- **AC-6** wording now limits the TASK-01 pins to their four lines. It no longer says rules.yml has "no other change", because AC-7 adds the block.
- **Write scope:** AGENTS.md joins `> Files:` and `write_allowed`, limited to the line 13 sentence.
- **Guidance:** the agent instructions, reading list and coding standards now start from 9918508, give the exact rules.yml block and AGENTS.md sentence, and name the two new RED logs. They drop ask-4's instruction to take AC-7's RED on the reproduction tree, because the cycle-3 feedback showed the directory-scoped verify exits 0 there. AC-7 keeps its cycle-2 RED log instead.
- **Risks:** one bullet on linter upgrades.

Probed 2026-12-03 on a scratch copy of 9918508 with exactly these edits (the rules.yml block, the AGENTS.md sentence and the three test edits):

- All seven verify commands exit 0. AC-7's lint prints `null`, and its package run gives 73 pass, 0 fail.
- validate exits 0 and lint prints `null` on all three goldens.
- `bun run lint`, `bun run typecheck` and `bash scripts/check-workflows.sh` exit 0. Root `bun test` gives 87 pass, 0 fail, and TASK-01's AC-5 test still passes.
- Negative controls: with rules.yml as 9918508 has it, `-t "AC-4"` exits 1 on the `schema-type` warn. With `schema-type: severity: ignore`, `-t "AC-4"` exits 0 but `-t "AC-7"` exits 1.
- The override, probed with the linter directly: `{}` goes from 1 warning to 0. `{properties: {a: {type: string}}}` and `{description: "x"}` still get 1 warning each. `{type: object}` and `true` get 0 under both rule sets.
- `bun install --frozen-lockfile` was not run on the scratch copy, which shared the TASK-05 worktree's node_modules. Nothing changes a dependency.

ask-5's proposal carried this same revision and was refused at publication: AC-7's end state said only that AGENTS.md's lint-policy bullet names the override, which a static file satisfies (WEAK_ORACLE). ask-6 anchors that check: `grep -c 'schema-type' AGENTS.md` prints `1` where 9918508 prints `0` (checked 2026-12-03), and `git diff --numstat 9918508 -- AGENTS.md` reports 1 line added and 1 deleted. Nothing else differs from the ask-5 proposal.

Not changed: the objective, AC-1, AC-2, AC-3 and AC-5, all seven verify commands, the emitter source, the goldens, the dependency on TASK-01, and gate step 5.

Notes for the orchestrator: TASK-08 rewrites the root AGENTS.md later, and its OpenRPC lint-policy text must keep the `schema-type` override. The ask-4 notes still stand: TASK-01.md and the binding scope still say "Identity's bind has 6", and SPRINT.md gate step 1 runs bare `openrpc-linter`, which is not on PATH.

### 2026-12-03: refine after three attempts, with the owner's authorization (ask-11)

Authorized by ask ask-11 (kind revise). It replaces ask-10, which was recorded but never dispatched. Its source item is `attempts_due:TASK-05:2026-12-03T19:43:23.815077Z`. Since ask-6, three attempts did not land the task:

- implementer 8a8dc4fc (commit 1c62863)
- review cycle 3 (NEEDS_FIXES), then a remediation (commit dde2575)
- review cycle 4 (NEEDS_FIXES)

Triage (`triage-1.json`) routed the problem to the contract, at AC-5 and AC-7. This is the task's third rewrite. The owner allowed it in q-01-04 with option 1: "Allow one more rewrite of the translator task's contract, making tRPC an explicit option".

**Choice: refine, not split.** dde2575 passed all seven verifies and root `bun test` (87 pass, 0 fail). Both open findings are holes in the contract, not code that failed a check. A split would hand the same two open-ended rules to its remainder. Remainder of split: none.

What was wrong:

- **AC-5 asked for a guess.** It asked openapi mode to unwrap @trpc/openapi 3.1.1 documents but gave no way to tell them from REST documents, and real @trpc/openapi output carries no marker. So the code guessed from shapes, and each review found a REST input it misread:
  - F-TASK-05-4: a `result.data` success body. dde2575 fixed it with a shape detector.
  - F-TASK-05-6: the same endpoint with an ordinary `{error:{code,message,data}}` 400 is still called tRPC and loses its envelope.
- **AC-7 had no limit.** It asked every emitted document to lint with zero diagnostics. Yet AC-3 accepts any valid Draft-07 schema, and recommended has nine active warn rules. F-TASK-05-5 (duplicate summaries) and F-TASK-05-7 (`{minLength: 1}` draws a schema-type warn) hit two of them. method-summary-length, tag-description and methods-non-empty were still open.

What changed:

- **AC-5.** OpenAPI input is unwrapped as tRPC only when the caller passes `trpcOpenApi: true` or `--trpc-openapi`. Plain OpenAPI is always REST, and no code infers tRPC from a document.
  - Under the option the rule is closed: GET or POST only, and every 2xx is a `{result:{data}}` or `{result:{}}` envelope. Anything else is refused with a named code.
  - The option with a tRPC router is refused.
  - F-TASK-05-6's input is pinned in both directions, and the committed fixture is pinned without the option.
- **AC-2.** One clause says which protocol each method gets. F-TASK-05-6's input joins AC-2 as a REST control.
- **AC-7.** Error-severity diagnostics stay at zero for every emitted document. They are structural, and the emitter already guarantees each recommended error rule: it supplies the info description, refuses a missing description, always writes `errors[]`, keys error codes by status, and refuses name and param clashes.
  - Zero diagnostics of every severity now applies to the goldens and the well-typed contracts the tests pin.
  - For any other source, the linter reports style warnings itself. The emitter adds no undeclared type, and it need not refuse such a source.
  - F-TASK-05-7's input is pinned as a check that its warning is reported, not hidden.
  - The schema-type override, its negative control and the no-filter rule stay.
- **Test Criteria rows 5 and 7** restate the changed AC-5 and AC-7. All seven verify commands are unchanged.
- **Guidance.** The agent instructions, reading list and coding standards now start from dde2575. They name the deletions, the option, the tests and three new logs, and they inline F-TASK-05-6's input.
- **Risks.** One bullet: module authors must pass the option.

Probed 2026-12-03 on a scratch copy of dde2575 with the source changes in agent instructions 2-4, and with the AC-1 and AC-5 test edits that pass the option:

- **Gates and verifies.** `bun run typecheck` and `bash scripts/check-workflows.sh` exit 0, and Biome reports 43 files with 0 fixes. Root `bun test` gives 87 pass, 0 fail. All seven verify commands exit 0, with AC-7's lint printing `null` and its package run giving 73 pass.
- **Size.** trpc-openapi.ts loses about 230 lines and gains 19. openrpc-emitter.ts and cli.ts gain about 11 each.
- **Without the option:**
  - F-TASK-05-6's input gives `rest` and the whole object, with 0 diagnostics.
  - trpc-openapi-3.1.1.json fails with `invalid_method_name` for notes.create.
  - The copy without /notes.create, with x-trpc and x-http markers added, gives `rest` on both methods, one `input` param each and the envelopes kept, with 0 diagnostics.
- **With the option:**
  - trpc-openapi-3.1.1.json gives `trpc` on all three methods, and get_agent gets name, offset and limit, with 0 diagnostics.
  - F-TASK-05-6's input gives `trpc` with an array result, with 0 diagnostics.
  - A PUT fails with `trpc_openapi_verb`.
  - A 200 with `{type: array}`, with no content, or with only text/plain fails with `trpc_openapi_envelope`.
- **CLI.** The flag exits 0 and every method comes out `trpc`. `--kind trpc --trpc-openapi` exits 1 and writes no file. `generate --trpc-openapi` fails as an unknown flag.
- **F-TASK-05-7's input** keeps result.schema `{minLength: 1}`: validate exits 0, the reader accepts it, and lint reports exactly `[["schema-type","warn"]]`. dde2575 gives the same.
- **RED.** On dde2575 unchanged, the probes behave the old way: the fixture with no option is accepted as tRPC, the marked copy comes out `trpc`, and the option is ignored. So the new AC-2 and AC-5 assertions fail there. The TASK-05 worktree stayed clean.

Not changed: the objective, AC-1, AC-3, AC-4 and AC-6, all seven verify commands, the write scope, the goldens, openrpc/rules.yml, AGENTS.md, the dependency on TASK-01, and gate step 5.

Notes for the orchestrator:

- TASK-08's docs (building-modules.md and the AGENTS.md rewrite) should document `--trpc-openapi` and state that plain OpenAPI is REST.
- The binding scope's T5 says openapi mode "natively ingests" @trpc/openapi documents. Owner follow-up through /kb-improvement-plan: amend it to "with the explicit tRPC option", per q-01-04.
- The ask-4 and ask-6 notes still stand.

### 2026-12-03: split after three attempts, with the owner's authorization (ask-13)

Authorized by ask ask-13 (kind revise). Its source item is `attempts_due:TASK-05:2026-12-03T21:02:33.599785Z`. Since ask-11, three attempts did not land the task:

- implementer 2b3d4215 (commit 5c0e9e4). Review cycle 5 found NEEDS_FIXES on AC-5 only: F-TASK-05-8 and F-TASK-05-9.
- review cycle 5's remediation (commit 8b5c102). Review cycle 6 found NEEDS_FIXES on AC-5 only: F-TASK-05-10 to F-TASK-05-12.
- implementer 7f9d29e4 (commit 6874591). Review cycle 7 found NEEDS_FIXES on AC-4 only: F-TASK-05-13.

Triage (`triage-2.json`) routed the problem to the contract, at AC-4. This is the task's fourth rewrite, past the runner's limit of two. The owner allowed it in q-01-05 with option 1: "Allow a fourth rewrite of the translator task, splitting out the header-ordering fix".

**Choice: split.** 6874591 is the seam the attempts proved. It passes all seven verifies and the five AGENTS.md gates (root `bun test`: 87 pass, 0 fail). Cycle 7 passed AC-1, AC-2, AC-3, AC-5, AC-6 and AC-7 on it and closed F-TASK-05-8 to F-TASK-05-12.

Its one open finding comes from a rule AC-4 never stated: which comes first, stripping a reserved header or checking a parameter list for duplicates. 6874591 checks for duplicates first, comparing header names without regard to letter case. So a list that declares both Authorization and authorization is refused with param_name_clash, in REST and under the tRPC option alike.

A refine would cost one more implementer run and one more review on a task already past its limit. The split lands 6874591 now and unblocks TASK-06, TASK-07 and TASK-08. The fix becomes its own task: about 15 lines in openrpc-emitter.ts, trpc-openapi.ts and openrpc-emitter.test.ts, files no later task writes.

remainder of split: Strip Authorization, Accept, Content-Type and module-managed (reservedHeaderNames) headers, ignoring letter case, before the same-scope duplicate-parameter check in both REST and trpcOpenApi translation (openrpc-emitter.ts `applyRawParams()`, and trpc-openapi.ts `mergeOpenApiParameters()`, which then needs the reserved names), keeping repeats of any other header refused, with regressions in openrpc-emitter.test.ts for case-variant repeats of a built-in and of a module-managed reserved header in both modes.

What changed:

- **AC-4.** The reserved-header rule now covers a parameter list (a path item's or an operation's) that declares each reserved header at most once, letter case ignored, with or without the tRPC option. An operation's declaration replaces the path item's. A list that declares one more than once, in the same or another letter case, is outside AC-4 and belongs to the remainder task.
- **AC-4's end state** gains the case its verify already proves: four reserved headers in mixed letter case (one module-managed), each with a schema translation would refuse, are stripped, and X-Trace-Id stays. Nothing else in AC-4 changes, and its verify command is the same.
- **Guidance.** The agent instructions start from 6874591 and ask for no code change. They keep the frozen-file check, the RED log map, the gates and F-TASK-05-6's input, and they forbid changing the header order here. The ask-11 steps 2-5, which 6874591 already carries, move to the reading list (TASK-05.md at 0fa37c3). The reading list and coding standards point at F-TASK-05-13 and the code it names.
- **Risks.** One bullet: until the remainder lands, such a repeat is refused.

Probed 2026-12-03 on an export of 6874591 (`git archive`). It shared the node_modules of the TASK-05 worktree, which is at 6874591 and clean.

- All seven verify commands exit 0. AC-4's gives 1 pass with 40 expect() calls. AC-7's lint prints `null`, and its package run gives 73 pass, 0 fail.
- `emitOpenRpc()` on GET /widgets (200 `{result:{data: string[]}}`), run with and without `trpcOpenApi: true`, gives the same outcome in both modes:
  - One lowercase `authorization` is stripped (params `[]`).
  - Path-level `Authorization` with operation-level `authorization` is stripped (params `[]`).
  - `x-managed` with reservedHeaderNames `["X-Managed"]` is stripped (params `[]`).
  - `[Authorization, authorization]`, `[Authorization, Authorization]` and `[X-Managed, x-managed]` in one operation list throw param_name_clash. This is the remainder's case.
  - `[X-Foo, x-foo]`, which is not reserved, throws param_name_clash, and should keep doing so after the remainder lands.
- The five AGENTS.md gates were not rerun. Cycle 7 relied on the exact-candidate receipt `implementer-cycle-8/green/gates.log`, which records them passing on 6874591 (87 pass, 0 fail).

Not changed: the objective, AC-1, AC-2, AC-3, AC-5, AC-6 and AC-7, all seven verify commands, the Test Criteria table, the write scope and guardrails, the goldens, openrpc/rules.yml, AGENTS.md, the dependency on TASK-01, the AGENT line, and gate step 5.

Notes for the orchestrator:

- F-TASK-05-13 is not fixed. It moves to the remainder task with its reproducer (`evidence/reviewer-cycle-7-r0/header-inputs.json` and `header-reproduction.log`).
- The remainder edits 6874591's functions, so it needs TASK-05 landed. Its files are in this task's write scope and in no write scope of TASK-06, TASK-07 or TASK-08 (triage-2).
- The ask-4, ask-6 and ask-11 notes still stand.

## Handoff

```json
{
  "task": "TASK-05",
  "commit_sha": "c8d3cc9f2080a82a03025d9d09bd32471a350011",
  "done": "Re-verified TASK-05 against the ask-13 narrowed AC-4 contract on clean branch tip c8d3cc9f2080a82a03025d9d09bd32471a350011 (the clean merge of ask-13 trunk 917a344 onto cycle-8 candidate 6874591f2861db905515d558f6616e90be64c0bb) with zero source, test, or frozen-file edits. All 14 write_allowed paths match 6874591 byte-for-byte, all frozen files from dde2575 (openrpc/rules.yml, AGENTS.md, packages/rex-codegen/test/openrpc-contract.test.ts, openrpc/fixtures/{identity,hono,trpc-router}.openrpc.json, packages/action-network-client-generator/src/index.ts, and packages/action-network-client-generator/test/fixtures/*) remain byte-identical, and reserved-header handling in openrpc-emitter.ts applyRawParams() and trpc-openapi.ts mergeOpenApiParameters() stays in 6874591's exact order so F-TASK-05-13's repeated-reserved-header ordering fix remains cleanly separated for the ask-13 split task. Captured fresh exact-candidate deterministic cycle-9 GREEN receipts on c8d3cc9f2080a82a03025d9d09bd32471a350011 for AC-1 through AC-7 (two consecutive passing runs each) and all five AGENTS.md gates (Bun 1.4.2, bun install --frozen-lockfile no changes, Biome 2.6.9 43 files 0 fixes, tsc 0 errors across both workspaces, root bun test 87 pass / 0 fail with 4056 expect() calls across 6 files, scripts/check-workflows.sh exit 0).",
  "deviations": [
    "Per TASK-05 Agent instructions #1-#5, no source or test changes were made on top of 6874591 (HEAD c8d3cc9f2080a82a03025d9d09bd32471a350011 is the clean merge of ask-13 onto 6874591 with zero diff on all > Files: paths); AC-1 through AC-5 retain their verified start-state RED logs from cycle 1 (implementer-cycle-1/red/ac-{1..5}.log), AC-6 and AC-7 retain their cycle-2 RED logs (implementer-cycle-2/red/ac-{6,7}.log), ask-11 and F-TASK-05-8..12 RED logs remain intact under implementer-cycle-{6,7,8}/red/, ask-13 narrows AC-4 without adding behavior so adds no new RED log, and fresh exact-candidate deterministic cycle-9 GREEN receipts for AC-1 through AC-7 and all five AGENTS.md gates were captured on clean commit c8d3cc9f2080a82a03025d9d09bd32471a350011 under implementer-cycle-9/green/."
  ],
  "concerns": [
    "packages/action-network-client-generator/src/openrpc-emitter.ts:2188 formats emitted JSON with a pure-TypeScript Biome-compatible formatter verified byte-identical under Biome 2.6.9 (bun run lint: Checked 43 files, 0 fixes, 0 warnings); T7 should still verify the emitted goldens against home-one's Biome 2.6.8.",
    "openrpc/rules.yml:23-41 overrides @open-rpc/openrpc-linter@0.0.30's recommended schema-type rule to admit {} (maxProperties: 0); any future linter upgrade should diff this override against the updated recommended rule.",
    "OpenAPI documents generated by @trpc/openapi translate as REST unless callers pass trpcOpenApi: true / --trpc-openapi, so TASK-08 docs must document --trpc-openapi and REST-by-default semantics.",
    "Until the remainder task split off by ask-13 lands, a parameter list that repeats a reserved header (Authorization, Accept, Content-Type, or a reservedHeaderNames entry) more than once in any letter case fails translation with param_name_clash at packages/action-network-client-generator/src/openrpc-emitter.ts:1570 and packages/action-network-client-generator/src/trpc-openapi.ts:651."
  ],
  "findings": [
    "packages/action-network-client-generator/src/openrpc-emitter.ts:1410-1413,1541-1589,1616-1619 and packages/action-network-client-generator/src/trpc-openapi.ts:628-677 keep 6874591's exact check-before-strip ordering per ask-13 Agent instruction #2, stripping single-per-list reserved headers in any letter case before schema read and honoring operation-over-path override in both REST and trpcOpenApi: true modes.",
    "All 14 write_allowed files on c8d3cc9f2080a82a03025d9d09bd32471a350011 are byte-identical to 6874591f2861db905515d558f6616e90be64c0bb (`git diff --stat 6874591 HEAD -- packages openrpc AGENTS.md` is empty), all frozen files remain byte-identical to dde2575 (`git diff --stat dde2575 -- openrpc AGENTS.md packages/rex-codegen packages/action-network-client-generator/test/fixtures packages/action-network-client-generator/src/index.ts` is empty), and all four written src files contain zero forbidden service strings.",
    "All five AGENTS.md gates exit 0 on clean commit c8d3cc9f2080a82a03025d9d09bd32471a350011 in implementer-cycle-9/green/gates.log (bun install --frozen-lockfile, Biome 2.6.9 43 files 0 fixes, tsc 0 errors across both workspaces, root bun test 87/87 pass with 4056 expect() calls across 6 files, scripts/check-workflows.sh exit 0)."
  ],
  "scope_impact": [],
  "feedback": []
}
```
