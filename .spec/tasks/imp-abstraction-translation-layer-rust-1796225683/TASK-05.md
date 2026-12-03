# TASK-05: Network module: translate OpenAPI and tRPC to OpenRPC

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: feature
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-01 (every emitted golden must pass 01's reader and its linter rules)
> Files: packages/action-network-client-generator/src/trpc-openapi.ts, packages/action-network-client-generator/src/openrpc-emitter.ts, packages/action-network-client-generator/src/cli.ts, packages/action-network-client-generator/src/index.ts, packages/action-network-client-generator/test/openrpc-emitter.test.ts, packages/action-network-client-generator/test/fixtures/loopback-services.ts, packages/action-network-client-generator/test/fixtures/identity.openapi.json, packages/action-network-client-generator/test/fixtures/trpc-openapi-3.1.1.json, openrpc/fixtures/identity.openrpc.json, openrpc/fixtures/hono.openrpc.json, openrpc/fixtures/trpc-router.openrpc.json, openrpc/rules.yml, packages/rex-codegen/test/openrpc-contract.test.ts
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
- [ ] AC-2: Document shape. openrpc "1.4.1"; methods sorted by name; NO servers[] (the URL lives in module config, so one document serves every environment and rpc.discover equality holds everywhere); paramStructure by-name; params ordered path, query, header, body; result.description always set; x-http {method, path, protocol: rest|trpc} on methods and x-http-in path|query|header|body on params (both pass validate: verified); x-rex-auth holds scheme names only. Methods: one per GET/POST/PUT/PATCH/DELETE operation (HEAD/OPTIONS/TRACE skipped) and one per tRPC query or mutation (subscriptions skipped). Name = operationId matching ^[A-Za-z][A-Za-z0-9_]*$ or the tRPC path. A name starting with `rpc.` fails translation. x-rex-mutating: false for GET and tRPC queries, true for POST/PUT/PATCH/DELETE and mutations; an OpenAPI operation's own boolean x-rex-mutating overrides; a non-boolean one fails translation.
- [ ] AC-3: Draft-07 and $ref scope. Schemas come from z.toJSONSchema target draft-07 or from OpenAPI conversion. Every definitions/$defs entry is hoisted into components.schemas as `<method with '.' as '_'>__<name>` (must match ^[A-Za-z0-9_]+$), and every ref is rewritten to `#/components/schemas/<that name>`. A hoisted name already holding a different schema fails translation, naming both. No `#/definitions` or `#/$defs` ref survives: Zod emits `#/definitions/__schema0` for recursive and shared types (verified), which would resolve against the closed OpenRPC root, and the linter does not flag that. OpenAPI #/components/schemas/X refs keep their pointer with X copied in converted form. prefixItems -> items[] + additionalItems; 3.0 nullable:true -> type [T,"null"] (anyOf [S, {type:"null"}] when S has no type, or has enum or $ref); boolean exclusiveMinimum/Maximum -> numeric; $schema, discriminator, xml, externalDocs and example are stripped; unevaluatedProperties, $dynamicRef, $anchor and $id fail translation. Result object schemas are opened (additionalProperties:false removed at every level) so a field the server adds is not an error.
- [ ] AC-4: Params, results and errors. A JSON body becomes one param per property only when its schema uses no object-level keyword other than type, properties, required, additionalProperties:false, title and description. Otherwise it becomes one `body` param keeping the whole schema, so object-level constraints such as minProperties, dependencies and patternProperties survive. A path/query/header name clash fails translation, naming both locations. A body property that clashes with another param keeps the body whole as `body`. Authorization, Accept, Content-Type and module-managed headers are stripped in any letter case before reading schemas. Cookie params and non-JSON media fail translation. Results: 2xx responses in ascending order; 204 or no content -> {type:"null"}; several distinct schemas -> anyOf; tRPC .output() -> result; no .output() -> {}. Errors: one closed ErrorObject {code: status, message: response description} per explicit 4xx/5xx; default, 4XX and 5XX give none (those statuses still pass through at runtime and conformance reports them as undeclared). tRPC methods always list 400, 404 and 500, list 401 when the service has auth, and add meta.errors code names as their statuses. The source's rejected excerpts are sanitized.
- [ ] AC-5: Metadata. summary <- OpenAPI summary / tRPC meta.title; description <- description / meta.description; x-rex-keywords <- operation x-rex-keywords / meta.keywords split on whitespace. trpc mode keeps every .meta() field and every Zod bound (integer, minLength, minimum, maximum) on the Agent-Content-shaped router. In openapi mode, @trpc/openapi 3.1.1 documents are unwrapped ({result:{data}} -> the data schema; GET ?input= -> the input's properties). An operation with no summary or description fails translation, naming the operation; nothing is invented, because @trpc/openapi drops .meta() and Zod bounds (round-5 probe).
- [ ] AC-6: identity.openapi.json matches home-one 15c1580f8 apps/identity/src/contracts.ts and src/http.ts: health (GET), bind (POST, BindOutputSchema.instanceId required, jobKey in the contract), refresh, close (DELETE /bind -> 204 -> result {type:"null"}), errors 400/401/404/409/429/500. Proven live against local Identity in T7. Because jobKey is in the contract, bind in openrpc/fixtures/identity.openrpc.json has 7 params: role, roleVersion, harness, parent, project, repo, jobKey. TASK-01 pinned its placeholder's 6 in two files, and each pin moves to 7 with no other change: the param-count-limit reason comment in openrpc/rules.yml (`Identity's bind has 7.`), and in packages/rex-codegen/test/openrpc-contract.test.ts the rules-text regex (`Identity's bind has 7`), the comment above the count, and the count (`.toBe(7)`).
- [ ] AC-7: Every emitted document passes openrpc-linter validate and lint -r openrpc/rules.yml with zero diagnostics, and T1's reader. The linter runs as ./node_modules/.bin/openrpc-linter: it is a root devDependency and is not on PATH. All existing action-network-client-generator tests pass unchanged; outside this package, the only existing test that changes is TASK-01's Identity bind count (AC-6). index.ts exports only grow. src/*.ts contains no 'home-one', 'identity', 'badge' or 'refresh' string in code, and the four src files this task writes (trpc-openapi.ts, openrpc-emitter.ts, cli.ts, index.ts) contain none anywhere, comments included. Two older JSDoc comments outside this task's files (src/config.ts:1164, src/trpc.ts:34) use the word identity and stay as they are.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | Translation goldens. | AC-1 | `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t "AC-1"` | [ ] TRUE [ ] FALSE |
| 2 | Document shape. | AC-2 | `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t "AC-2"` | [ ] TRUE [ ] FALSE |
| 3 | Draft-07 and $ref scope. | AC-3 | `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t "AC-3"` | [ ] TRUE [ ] FALSE |
| 4 | Params, results and errors. | AC-4 | `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t "AC-4"` | [ ] TRUE [ ] FALSE |
| 5 | Metadata. | AC-5 | `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t "AC-5"` | [ ] TRUE [ ] FALSE |
| 6 | identity.openapi.json matches home-one 15c1580f8 Identity, bind has 7 params with jobKey, and TASK-01's count pins read 7. | AC-6 | `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t "AC-6" && bun test packages/rex-codegen/test/openrpc-contract.test.ts -t "AC-2"` | [ ] TRUE [ ] FALSE |
| 7 | Every emitted document passes openrpc-linter validate and lint -r openrpc/rules.yml with zero diagnostics, and T1's reader; the package's existing tests pass unchanged. | AC-7 | `./node_modules/.bin/openrpc-linter lint openrpc/fixtures/hono.openrpc.json -r openrpc/rules.yml --format json && bun test packages/action-network-client-generator/test/` | [ ] TRUE [ ] FALSE |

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
   "packages/rex-codegen/test/openrpc-contract.test.ts"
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
        "`bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-2\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "Document shape. openrpc \"1.4.1\"; methods sorted by name; NO servers[] (the URL lives in module config, so one document serves every environment and rpc.discover equality holds everywhere); paramStructure by-name; params ordered path, query, header, body; result.description always set; x-http {method, path, protocol: rest|trpc} on methods and x-http-in path|query|header|body on params (both pass validate: verified); x-rex-auth holds scheme names only. Methods: one per GET/POST/PUT/PATCH/DELETE operation (HEAD/OPTIONS/TRACE skipped) and one per tRPC query or mutation (subscriptions skipped). Name = operationId matching ^[A-Za-z][A-Za-z0-9_]*$ or the tRPC path. A name starting with `rpc.` fails translation. x-rex-mutating: false for GET and tRPC queries, true for POST/PUT/PATCH/DELETE and mutations; an OpenAPI operation's own boolean x-rex-mutating overrides; a non-boolean one fails translation."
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
        "Results: 2xx responses in ascending order; 204 or no content -> {type:\"null\"}; several distinct schemas -> anyOf; tRPC .output() -> result; no .output() -> {}.",
        "`bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-4\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "Params, results and errors. A JSON body becomes one param per property only when its schema uses no object-level keyword other than type, properties, required, additionalProperties:false, title and description. Otherwise it becomes one `body` param keeping the whole schema, so object-level constraints such as minProperties, dependencies and patternProperties survive. A path/query/header name clash fails translation, naming both locations. A body property that clashes with another param keeps the body whole as `body`. Authorization, Accept, Content-Type and module-managed headers are stripped in any letter case before reading schemas. Cookie params and non-JSON media fail translation. Results: 2xx responses in ascending order; 204 or no content -> {type:\"null\"}; several distinct schemas -> anyOf; tRPC .output() -> result; no .output() -> {}. Errors: one closed ErrorObject {code: status, message: response description} per explicit 4xx/5xx; default, 4XX and 5XX give none (those statuses still pass through at runtime and conformance reports them as undeclared). tRPC methods always list 400, 404 and 500, list 401 when the service has auth, and add meta.errors code names as their statuses. The source's rejected excerpts are sanitized."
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
        "In openapi mode, @trpc/openapi 3.1.1 documents are unwrapped ({result:{data}} -> the data schema; GET ?input= -> the input's properties).",
        "An operation with no summary or description fails translation, naming the operation; nothing is invented, because @trpc/openapi drops .meta() and Zod bounds (round-5 probe).",
        "`bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"AC-5\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "Metadata. summary <- OpenAPI summary / tRPC meta.title; description <- description / meta.description; x-rex-keywords <- operation x-rex-keywords / meta.keywords split on whitespace. trpc mode keeps every .meta() field and every Zod bound (integer, minLength, minimum, maximum) on the Agent-Content-shaped router. In openapi mode, @trpc/openapi 3.1.1 documents are unwrapped ({result:{data}} -> the data schema; GET ?input= -> the input's properties). An operation with no summary or description fails translation, naming the operation; nothing is invented, because @trpc/openapi drops .meta() and Zod bounds (round-5 probe)."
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
   "text": "identity.openapi.json matches home-one 15c1580f8 apps/identity/src/contracts.ts and src/http.ts: health (GET), bind (POST, BindOutputSchema.instanceId required, jobKey in the contract), refresh, close (DELETE /bind -> 204 -> result {type:\"null\"}), errors 400/401/404/409/429/500. Proven live against local Identity in T7. Because jobKey is in the contract, bind in openrpc/fixtures/identity.openrpc.json has 7 params: role, roleVersion, harness, parent, project, repo, jobKey. TASK-01 pinned its placeholder's 6 in two files, and each pin moves to 7 with no other change: the param-count-limit reason comment in openrpc/rules.yml (`Identity's bind has 7.`), and in packages/rex-codegen/test/openrpc-contract.test.ts the rules-text regex (`Identity's bind has 7`), the comment above the count, and the count (`.toBe(7)`)."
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
        "Every emitted document passes openrpc-linter validate and lint -r openrpc/rules.yml with zero diagnostics, and T1's reader.",
        "the AC-7 test in openrpc-emitter.test.ts runs validate and lint on all three goldens through ./node_modules/.bin/openrpc-linter and counts 0 diagnostics",
        "src/*.ts contains no 'home-one', 'identity', 'badge' or 'refresh' string in code, and the four src files this task writes contain none anywhere, comments included",
        "`./node_modules/.bin/openrpc-linter lint openrpc/fixtures/hono.openrpc.json -r openrpc/rules.yml --format json && bun test packages/action-network-client-generator/test/` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "`openrpc-linter` resolved from PATH (exit 127), or a linter test skipped because the binary is missing"
       ]
      }
     }
    ]
   },
   "text": "Every emitted document passes openrpc-linter validate and lint -r openrpc/rules.yml with zero diagnostics, and T1's reader. The linter runs as ./node_modules/.bin/openrpc-linter: it is a root devDependency and is not on PATH. All existing action-network-client-generator tests pass unchanged; outside this package, the only existing test that changes is TASK-01's Identity bind count (AC-6). index.ts exports only grow. src/*.ts contains no 'home-one', 'identity', 'badge' or 'refresh' string in code, and the four src files this task writes (trpc-openapi.ts, openrpc-emitter.ts, cli.ts, index.ts) contain none anywhere, comments included. Two older JSDoc comments outside this task's files (src/config.ts:1164, src/trpc.ts:34) use the word identity and stay as they are."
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

Per the Supreme Rule: this task is complete only when every AC is verified against the REAL service its row names — real child processes, a real isolated Rex server, real loopback servers, real linter binaries, real filesystem checks. A criterion whose proof is a stub, a skip, or a mocked service is not met. Attach one proof row per AC (command verbatim, exit code, RED and GREEN artifact paths, the line showing the real service was hit). Every RED and GREEN log records, before the command, `git rev-parse HEAD`, `git status --porcelain` and `bun --version`, and after it `EXIT_CODE=<n>`. A GREEN log runs on the clean commit under review: its HEAD is that commit and its `git status --porcelain` output is empty. The AC-7 GREEN log carries the complete `bun test` summary for the package.

## Agent instructions

1. Start from the blocked checkpoint a18d078. If `git cat-file -t a18d07806e13d8bdbc710a4aaa2b78e2c74655f4` prints `commit`, check out the 11 emitter paths of `> Files:` from it (every path except openrpc/rules.yml and packages/rex-codegen/test/openrpc-contract.test.ts). Its AC-1 to AC-6 tests, the 73 package tests, and validate and lint on all three goldens passed there; only the two contract defects the ask-4 amendment names blocked it. If a18d078 is not reachable, implement the whole contract and say so under `deviations`.
2. Edit TASK-01's two files at four lines and nowhere else: openrpc/rules.yml:20 (`Identity's bind has 6.` -> `Identity's bind has 7.`); and in packages/rex-codegen/test/openrpc-contract.test.ts, line 236 (the regex `Identity's bind has 6` -> `Identity's bind has 7`), line 256 (the comment `Identity bind has 6 params` -> `Identity bind has 7 params`) and line 264 (`.toBe(6)` -> `.toBe(7)`). Do not loosen the count to a range, and do not touch any other line, test or ignored rule.
3. Take AC-6's RED with the 11 emitter paths checked out and TASK-01's two files untouched: `bun test packages/rex-codegen/test/openrpc-contract.test.ts -t "AC-2"` must fail with `Expected: 6` and `Received: 7`. Take AC-7's RED on the reproduction tree, before the emitter paths are checked out: the emitter test file does not exist yet, so the verify exits non-zero for that reason. AC-1 to AC-5 keep their cycle-1 RED logs (implementer-cycle-1/red/ac-{1..5}.log). Every GREEN log is fresh, on the clean commit under review, with the identity lines from `## Verification posture`.
4. Regenerate the three goldens with `emit-openrpc` and never edit them by hand. Run each linter command as `./node_modules/.bin/openrpc-linter`. Never rely on PATH, and never skip a linter test when the binary is missing: fail it.
5. Before you hand off, run the five gates in AGENTS.md (`bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck`, `bun test`, `bash scripts/check-workflows.sh`) on the clean commit. TASK-02 is in review, and its packages/rex-codegen/test/conformance.test.ts reads openrpc/fixtures/identity.openrpc.json. If TASK-02 is on your base and one of its tests fails on the regenerated golden, report `blocked` with the test name and line under `scope_impact`. Do not edit TASK-02's files.
6. Do not edit any task file, SPRINT.md, or any file outside `> Files:`.

## Reading list

1. `packages/action-network-client-generator/test/openrpc-emitter.test.ts` at a18d078 [PRIMARY PATTERN]: the AC-6 block (lines 1619-1680, where `bind.params` gets its jobKey) and the AC-7 block (lines 1682-1742, the three-golden linter loop and the forbidden-string scan, which checks code in every src file and raw text in this task's four src files).
2. `packages/rex-codegen/test/openrpc-contract.test.ts` lines 214-265 and `openrpc/rules.yml` lines 20-22: TASK-01's AC-2 test and the four lines that pin 6.
3. `git -C ~/Projects/home-one show 15c1580f8:apps/identity/src/contracts.ts`, lines 77-88: `BindInputSchema` and its seven fields, with jobKey at line 87.
4. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-05/cycle-1.blocked.json` and `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-05/evidence/implementer-cycle-1/red/ac-7-post-commit-blockers.log` (lines 5-53: the linter by path; lines 91-137: the 6-versus-7 failure).
5. The binding scope's T5 (path on the `> Scope:` line), read together with `## Amendments`.

## Coding standards

- Tests run the real linter binary by path and read real files; no mocked linter output.
- Goldens are `emit-openrpc` output, byte for byte; no hand edits.
- The emitter's src files name no service: no 'home-one', 'identity', 'badge' or 'refresh', in code or comments.
- In TASK-01's two files, only the four count lines change.
- Minimum diff over a18d078; Biome 2.6.9 clean.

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
