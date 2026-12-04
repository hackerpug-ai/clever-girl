# TASK-09: Strip repeated reserved headers before the duplicate-parameter check

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: feature
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-05 (needs its landed translator code, which this task changes)
> Files: packages/action-network-client-generator/src/openrpc-emitter.ts, packages/action-network-client-generator/src/trpc-openapi.ts, packages/action-network-client-generator/test/openrpc-emitter.test.ts
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts, chunk T5: the remainder of TASK-05's ask-13 split)

## Context

TASK-05 translates OpenAPI and tRPC sources into OpenRPC documents. It drops the headers Authorization, Accept and Content-Type, and every module-managed header the caller names in `reservedHeaderNames`, because the module sets those headers itself at run time.

The defect: the translator checks each parameter list for duplicates before it drops those headers. The check compares header names without regard to letter case. So a list that declares Authorization twice, for example as `Authorization` and `authorization`, is refused with `param_name_clash`, although both copies would have been dropped. Review cycle 7 found this as F-TASK-05-13, in REST mode and under the tRPC option alike. One declaration per list, in any letter case, is already dropped correctly.

The fix: drop the reserved headers first, then check what is left for duplicates. Two functions run a duplicate check, and both must change:

- `applyRawParams()` in openrpc-emitter.ts, for every OpenAPI source.
- `mergeOpenApiParameters()` in trpc-openapi.ts, only under the tRPC option (`trpcOpenApi: true`). It runs first, inside `unwrapTrpcOpenApiDocument()`, which today does not receive the reserved names. With only the emitter fixed, the tRPC option still refuses the repeat (planner's probe below).

Repeats of any other header, and of any other parameter, stay refused.

Why this task exists: TASK-05 reached its attempt limit with this one finding open. The owner allowed a split in q-01-05 (option 1: "Allow a fourth rewrite of the translator task, splitting out the header-ordering fix"). ask-13 narrowed TASK-05 so it could land, and named this remainder:

> remainder of split: Strip Authorization, Accept, Content-Type and module-managed (reservedHeaderNames) headers, ignoring letter case, before the same-scope duplicate-parameter check in both REST and trpcOpenApi translation (openrpc-emitter.ts `applyRawParams()`, and trpc-openapi.ts `mergeOpenApiParameters()`, which then needs the reserved names), keeping repeats of any other header refused, with regressions in openrpc-emitter.test.ts for case-variant repeats of a built-in and of a module-managed reserved header in both modes.

For the pinned decisions D1-D19 and T5's full text, read the binding scope named on the `> Scope:` line. That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: REST translation strips repeated reserved headers before the duplicate check. Without the tRPC option, `applyRawParams()` in openrpc-emitter.ts drops a header parameter whose name, letter case ignored, is Authorization, Accept, Content-Type or one of the caller's reservedHeaderNames. It drops it after resolving the parameter's local $ref and before the same-scope duplicate check, so the dropped parameter's schema is never read. A parameter list (a path item's or an operation's) that declares such a header more than once, in the same or another letter case, then translates with that header absent instead of failing with param_name_clash. The test translates F-TASK-05-6's input (GET /widgets, `makeWidgetsRestWithErrorDoc()` in openrpc-emitter.test.ts) with six parameter lists: operation [Authorization, authorization] gives params []; operation [Accept, ACCEPT, content-type, Content-Type] gives []; operation [X-Managed, x-managed] with reservedHeaderNames ["X-Managed"] gives []; path item [Authorization, AUTHORIZATION] gives []; operation [{$ref: "#/components/parameters/Auth"} (an Authorization header), authorization with schema {unevaluatedProperties: false}] gives []; operation [Authorization, authorization, X-Trace-Id] gives [["X-Trace-Id", "header"]]. Each emitted method has x-http.protocol rest, and each document passes openrpc-linter validate and T1's reader and lints with zero diagnostics under openrpc/rules.yml (toEqual([])).
- [ ] AC-2: Translation with the tRPC option strips them too. With `trpcOpenApi: true`, translateOpenApiDocument() hands the same reserved names (the three built-ins and the caller's reservedHeaderNames, lowercased) to `unwrapTrpcOpenApiDocument()`, which passes them to `mergeOpenApiParameters()` in trpc-openapi.ts; that function drops those headers before its own same-scope duplicate check. AC-1's six parameter lists, translated with the option, give the same params with x-http.protocol trpc, and each document passes validate and T1's reader and lints with zero diagnostics. Fixing the emitter alone does not meet this criterion: under the option mergeOpenApiParameters() runs first and still refuses the repeat.
- [ ] AC-3: Repeats of any other header are still refused, with and without the tRPC option. On F-TASK-05-6's input: operation [X-Foo, x-foo] fails with param_name_clash and a message naming x-foo; operation [X-Managed, x-managed] with no reservedHeaderNames fails with param_name_clash naming x-managed; operation [X-Trace-Id, X-Trace-Id] with reservedHeaderNames ["X-Managed"] fails with param_name_clash naming X-Trace-Id. The strip changes only which parameters reach the duplicate check. The check itself, the operation-over-path override, the cross-location clash check, the flattened-input collision check and every error code and message stay as TASK-05 landed them.
- [ ] AC-4: Nothing else changes. Every existing test in packages/action-network-client-generator/test/ passes unchanged: TASK-05's three goldens still regenerate byte for byte, and its single-declaration strip (the POST declaring AuThOrIzAtIoN, ACCEPT, content-type and x-tenant once each) still emits exactly X-Trace-Id and body. openrpc-emitter.test.ts only gains the TASK-09 tests: `git diff --numstat 60c9f40 -- packages/action-network-client-generator/test/openrpc-emitter.test.ts` reports 0 deleted lines. The new parameter of unwrapTrpcOpenApiDocument() is optional, so index.ts and the existing calls that pass a document alone stay as they are.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | REST translation strips a reserved header declared more than once, in any letter case, before the duplicate check. | AC-1 | `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t "TASK-09 AC-1"` | [ ] TRUE [ ] FALSE |
| 2 | Translation with the tRPC option strips them too, through mergeOpenApiParameters(). | AC-2 | `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t "TASK-09 AC-2"` | [ ] TRUE [ ] FALSE |
| 3 | Repeats of any other header are still refused, in both modes. | AC-3 | `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t "TASK-09 AC-3"` | [ ] TRUE [ ] FALSE |
| 4 | Nothing else changes: the package's existing tests pass unchanged and the test file only gains lines. | AC-4 | `bun test packages/action-network-client-generator/test/` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-09",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "The trunk after TASK-05 landed (60c9f40). emitOpenRpc() refuses F-TASK-05-6's input (GET /widgets) when its operation declares the header Authorization twice in different letter case, with param_name_clash, with and without trpcOpenApi: true (review cycle 7's F-TASK-05-13; TASK-05/evidence/reviewer-cycle-7-r0/header-reproduction.log). unwrapTrpcOpenApiDocument() receives no reserved header names, and no TASK-09 test exists.",
   "seed_method": "cli",
   "records": [
    "`grep -c 'TASK-09 AC-' packages/action-network-client-generator/test/openrpc-emitter.test.ts` prints 0 (exit 1)",
    "`grep -cF 'unwrapTrpcOpenApiDocument(rawDoc)' packages/action-network-client-generator/src/openrpc-emitter.ts` prints 1 (the call passes no reserved names)",
    "`test -f packages/action-network-client-generator/src/trpc-openapi.ts` exits 0"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/action-network-client-generator/src/openrpc-emitter.ts",
   "packages/action-network-client-generator/src/trpc-openapi.ts",
   "packages/action-network-client-generator/test/openrpc-emitter.test.ts"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"TASK-09 AC-1\"",
   "test_tier": "integration",
   "verification_service": "real OpenAPI documents + @open-rpc/openrpc-linter 0.0.30 binary (root devDependency) + T1 strict reader",
   "scenario": {
    "id": "TASK-09.AC-1",
    "test_tier": "integration",
    "verification_service": "real OpenAPI documents + @open-rpc/openrpc-linter 0.0.30 binary (root devDependency) + T1 strict reader",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree: `param_name_clash` for operation parameters [Authorization, authorization])",
      "the strip is removed from applyRawParams() or left after the same-scope duplicate check",
      "the linter check is stubbed or skipped (mock/stub), or the linter binary is absent so validate and lint never run"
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
        "add the `TASK-09 AC-1:` test to openrpc-emitter.test.ts and run `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"TASK-09 AC-1\"` on the unchanged src; watch it fail with `param_name_clash` for operation parameters [Authorization, authorization]",
        "implement the strip in applyRawParams(), then run `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"TASK-09 AC-1\"` against real OpenAPI documents, the openrpc-linter binary and T1's reader",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "operation parameters [`Authorization`, `authorization`] on GET /widgets translate without the option to params `[]` with x-http.protocol `rest`",
        "operation parameters [`Authorization`, `authorization`, `X-Trace-Id`] translate to params `[[\"X-Trace-Id\", \"header\"]]`",
        "[`X-Managed`, `x-managed`] with reservedHeaderNames [\"X-Managed\"], [`Accept`, `ACCEPT`, `content-type`, `Content-Type`], a path item's [`Authorization`, `AUTHORIZATION`], and a `$ref` Authorization plus an inline `authorization` whose schema is {unevaluatedProperties: false} each translate to params `[]`",
        "each of the 6 emitted documents passes validate (exit 0) and T1's reader, and lint -r openrpc/rules.yml reports `[]`",
        "`bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"TASK-09 AC-1\"` exits 0 with 1 pass (written first as a failing check)"
       ],
       "must_not_observe": [
        "`param_name_clash` thrown for any of the 6 lists (the start state)",
        "`grep -c 'TASK-09 AC-1' packages/action-network-client-generator/test/openrpc-emitter.test.ts` still printing 0 (no test was added)",
        "a reserved header emitted as a param, or a lint diagnostic filtered or allowed by the test"
       ]
      }
     }
    ]
   },
   "text": "REST translation strips repeated reserved headers before the duplicate check. Without the tRPC option, `applyRawParams()` in openrpc-emitter.ts drops a header parameter whose name, letter case ignored, is Authorization, Accept, Content-Type or one of the caller's reservedHeaderNames. It drops it after resolving the parameter's local $ref and before the same-scope duplicate check, so the dropped parameter's schema is never read. A parameter list (a path item's or an operation's) that declares such a header more than once, in the same or another letter case, then translates with that header absent instead of failing with param_name_clash. The test translates F-TASK-05-6's input (GET /widgets, `makeWidgetsRestWithErrorDoc()` in openrpc-emitter.test.ts) with six parameter lists: operation [Authorization, authorization] gives params []; operation [Accept, ACCEPT, content-type, Content-Type] gives []; operation [X-Managed, x-managed] with reservedHeaderNames [\"X-Managed\"] gives []; path item [Authorization, AUTHORIZATION] gives []; operation [{$ref: \"#/components/parameters/Auth\"} (an Authorization header), authorization with schema {unevaluatedProperties: false}] gives []; operation [Authorization, authorization, X-Trace-Id] gives [[\"X-Trace-Id\", \"header\"]]. Each emitted method has x-http.protocol rest, and each document passes openrpc-linter validate and T1's reader and lints with zero diagnostics under openrpc/rules.yml (toEqual([]))."
  },
  {
   "id": "AC-2",
   "verify": "bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"TASK-09 AC-2\"",
   "test_tier": "integration",
   "verification_service": "real OpenAPI documents + @open-rpc/openrpc-linter 0.0.30 binary (root devDependency) + T1 strict reader",
   "scenario": {
    "id": "TASK-09.AC-2",
    "test_tier": "integration",
    "verification_service": "real OpenAPI documents + @open-rpc/openrpc-linter 0.0.30 binary (root devDependency) + T1 strict reader",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree: `param_name_clash` under `trpcOpenApi: true`)",
      "mergeOpenApiParameters() is left without the reserved names (only the emitter fixed, the trpc-openapi.ts change omitted): the option still refuses the repeat",
      "the linter check is stubbed or skipped (mock/stub), or the linter binary is absent so validate and lint never run"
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
        "add the `TASK-09 AC-2:` test and run `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"TASK-09 AC-2\"` on the unchanged src; watch it fail with `param_name_clash` naming `GET /widgets`",
        "pass the reserved names into unwrapTrpcOpenApiDocument() and mergeOpenApiParameters(), then run `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"TASK-09 AC-2\"` against real OpenAPI documents, the openrpc-linter binary and T1's reader",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "with `trpcOpenApi: true`, operation parameters [`Authorization`, `authorization`] on GET /widgets translate to params `[]` with x-http.protocol `trpc`",
        "with the option, operation parameters [`Authorization`, `authorization`, `X-Trace-Id`] translate to params `[[\"X-Trace-Id\", \"header\"]]`",
        "with the option, the other 4 lists of AC-1 (module-managed `X-Managed` with reservedHeaderNames [\"X-Managed\"], `Accept`/`Content-Type` repeats, a path item's repeat, and a `$ref` plus inline repeat) each translate to params `[]`",
        "each of the 6 emitted documents passes validate (exit 0) and T1's reader, and lint -r openrpc/rules.yml reports `[]`",
        "`bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"TASK-09 AC-2\"` exits 0 with 1 pass (written first as a failing check)"
       ],
       "must_not_observe": [
        "`param_name_clash` thrown under the option for any of the 6 lists (the start state)",
        "`grep -c 'TASK-09 AC-2' packages/action-network-client-generator/test/openrpc-emitter.test.ts` still printing 0 (no test was added)",
        "a second copy of the built-in header list in trpc-openapi.ts instead of the names the emitter passes in"
       ]
      }
     }
    ]
   },
   "text": "Translation with the tRPC option strips them too. With `trpcOpenApi: true`, translateOpenApiDocument() hands the same reserved names (the three built-ins and the caller's reservedHeaderNames, lowercased) to `unwrapTrpcOpenApiDocument()`, which passes them to `mergeOpenApiParameters()` in trpc-openapi.ts; that function drops those headers before its own same-scope duplicate check. AC-1's six parameter lists, translated with the option, give the same params with x-http.protocol trpc, and each document passes validate and T1's reader and lints with zero diagnostics. Fixing the emitter alone does not meet this criterion: under the option mergeOpenApiParameters() runs first and still refuses the repeat."
  },
  {
   "id": "AC-3",
   "verify": "bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"TASK-09 AC-3\"",
   "test_tier": "integration",
   "verification_service": "real OpenAPI documents + @open-rpc/openrpc-linter 0.0.30 binary (root devDependency) + T1 strict reader",
   "scenario": {
    "id": "TASK-09.AC-3",
    "test_tier": "integration",
    "verification_service": "real OpenAPI documents + @open-rpc/openrpc-linter 0.0.30 binary (root devDependency) + T1 strict reader",
    "negative_control": {
     "would_fail_if": [
      "every header is exempted from the same-scope duplicate check (an over-broad strip): the 3 non-reserved repeats translate instead of failing",
      "the strip ignores the caller's reservedHeaderNames or treats every X- header as reserved (a hardcoded list)",
      "the duplicate check is removed or stubbed out (no-op)"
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
        "add the `TASK-09 AC-3:` test and run `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"TASK-09 AC-3\"` on the unchanged src: it passes, because the trunk already refuses these repeats",
        "on a throwaway copy of the candidate, exempt every header from both same-scope checks (`if (seenInScope.has(key) && !key.startsWith(\"header:\"))` in applyRawParams() and mergeOpenApiParameters()) and run `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"TASK-09 AC-3\"`: it exits 1; keep that log as AC-3's RED and never commit the mutation",
        "run `bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"TASK-09 AC-3\"` on the clean candidate twice and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "operation parameters [`X-Foo`, `x-foo`] fail with code `param_name_clash` and a message naming `x-foo`, with and without `trpcOpenApi: true`",
        "[`X-Managed`, `x-managed`] with no reservedHeaderNames fails with `param_name_clash` naming `x-managed` in both modes",
        "[`X-Trace-Id`, `X-Trace-Id`] with reservedHeaderNames [\"X-Managed\"] fails with `param_name_clash` naming `X-Trace-Id` in both modes",
        "`bun test packages/action-network-client-generator/test/openrpc-emitter.test.ts -t \"TASK-09 AC-3\"` exits 0 with 1 pass on the candidate and exits 1 on the mutation that exempts every header"
       ],
       "must_not_observe": [
        "any of the 3 non-reserved repeats translating (params emitted instead of `param_name_clash`)",
        "`grep -c 'TASK-09 AC-3' packages/action-network-client-generator/test/openrpc-emitter.test.ts` still printing 0 (no test was added)"
       ]
      }
     }
    ]
   },
   "text": "Repeats of any other header are still refused, with and without the tRPC option. On F-TASK-05-6's input: operation [X-Foo, x-foo] fails with param_name_clash and a message naming x-foo; operation [X-Managed, x-managed] with no reservedHeaderNames fails with param_name_clash naming x-managed; operation [X-Trace-Id, X-Trace-Id] with reservedHeaderNames [\"X-Managed\"] fails with param_name_clash naming X-Trace-Id. The strip changes only which parameters reach the duplicate check. The check itself, the operation-over-path override, the cross-location clash check, the flattened-input collision check and every error code and message stay as TASK-05 landed them."
  },
  {
   "id": "AC-4",
   "verify": "bun test packages/action-network-client-generator/test/",
   "test_tier": "integration",
   "verification_service": "existing bun test suite of the package + @open-rpc/openrpc-linter 0.0.30 binary + committed goldens",
   "scenario": {
    "id": "TASK-09.AC-4",
    "test_tier": "integration",
    "verification_service": "existing bun test suite of the package + @open-rpc/openrpc-linter 0.0.30 binary + committed goldens",
    "negative_control": {
     "would_fail_if": [
      "the reserved-header strip is removed from the emitter entirely: TASK-05's AC-4 test then emits `AuThOrIzAtIoN` as a param",
      "an existing test is deleted or skipped (removed) to make the run pass",
      "the linter binary is absent: TASK-05's linter tests fail closed"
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
        "run `bun test packages/action-network-client-generator/test/` on the start tree and record it passing with `0 fail` (the baseline)",
        "after AC-1 to AC-3, run `bun test packages/action-network-client-generator/test/` on the clean candidate, then `git diff --numstat 60c9f40 -- packages/action-network-client-generator/test/openrpc-emitter.test.ts`",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "`bun test packages/action-network-client-generator/test/` exits 0 with `0 fail` on the clean candidate",
        "TASK-05's AC-1 golden test and its AC-4 single-declaration strip (params `X-Trace-Id` and `body`) pass unchanged",
        "`git diff --numstat 60c9f40 -- packages/action-network-client-generator/test/openrpc-emitter.test.ts` reports `0` deleted lines"
       ],
       "must_not_observe": [
        "an existing test edited, skipped or deleted (any deleted line in openrpc-emitter.test.ts)",
        "a changed golden under openrpc/fixtures/ (none is in this task's write scope)"
       ]
      }
     }
    ]
   },
   "text": "Nothing else changes. Every existing test in packages/action-network-client-generator/test/ passes unchanged: TASK-05's three goldens still regenerate byte for byte, and its single-declaration strip (the POST declaring AuThOrIzAtIoN, ACCEPT, content-type and x-tenant once each) still emits exactly X-Trace-Id and body. openrpc-emitter.test.ts only gains the TASK-09 tests: `git diff --numstat 60c9f40 -- packages/action-network-client-generator/test/openrpc-emitter.test.ts` reports 0 deleted lines. The new parameter of unwrapTrpcOpenApiDocument() is optional, so index.ts and the existing calls that pass a document alone stay as they are."
  }
 ]
}
-->

## Out of scope

- Every other parameter rule: the duplicate check for non-reserved parameters, the operation-over-path override, the cross-location clash check, the flattened-input collision check, and every error code and message.
- The goldens, openrpc/rules.yml, AGENTS.md, index.ts, cli.ts and the test fixtures. None changes, and none is in `> Files:`.
- The runtime CLI's header handling (TASK-06) and the docs (TASK-08).

## Risks

- `unwrapTrpcOpenApiDocument()` is exported. Called with a document alone, it still refuses a repeated reserved header, as it does today; only callers that pass the reserved names (emitOpenRpc() and emitOpenRpcFromFile() do) get the fix. Its default stays empty so no direct caller's output changes.
- TASK-05's Risks bullet and handoff concern about F-TASK-05-13 stay true until this task lands.

## Verification posture

Per the Supreme Rule: this task is complete only when every AC is verified against the real service its row names: the real emitter on real OpenAPI documents, the real `./node_modules/.bin/openrpc-linter` binary, T1's strict reader and the real filesystem. A criterion whose proof is a stub, a skip or a mocked linter is not met. Attach one proof row per AC: the command verbatim, its exit code, the RED and GREEN artifact paths, and the line showing the linter ran. Every RED and GREEN log records `git rev-parse HEAD`, `git status --porcelain` and `bun --version` before the command, and `EXIT_CODE=<n>` after it. A GREEN log runs on the clean commit under review: its HEAD is that commit, and its `git status --porcelain` output is empty.

## Agent instructions

1. Start from the trunk. TASK-05 landed at c8d3cc9 and recorded completion at 60c9f40. Check the base: `git diff --stat 6874591 HEAD -- packages/action-network-client-generator/src/openrpc-emitter.ts packages/action-network-client-generator/src/trpc-openapi.ts packages/action-network-client-generator/test/openrpc-emitter.test.ts` prints nothing. If it prints anything, report it under `deviations` and work from what is there.
2. Write the tests first. Append one `describe` block to the end of openrpc-emitter.test.ts with three tests. Each test's own name starts with `TASK-09 AC-1:`, `TASK-09 AC-2:` or `TASK-09 AC-3:`, because each verify selects its test by that prefix and exits 1 when nothing matches.
   - Build every case from `makeWidgetsRestWithErrorDoc()` (F-TASK-05-6's input) by setting the operation's or the path item's `parameters`, and `components.parameters.Auth` for the `$ref` case.
   - AC-1 and AC-2 run the six lists of AC-1, without and with `trpcOpenApi: true`. Check each document with `assertPassesLinterAndStrictReader()`, which runs the real linter and expects `[]`. Then compare `[name, x-http-in]` pairs and `x-http.protocol` with `toEqual`.
   - AC-3 runs its three lists in both modes through `expectTranslationError()`. It checks the code `param_name_clash` and that the lowercased message contains the lowercased header name.
   - Do not change any existing line of the file.
3. RED logs.
   - AC-1 and AC-2: run each verify on the unchanged src. Both fail with `param_name_clash`.
   - AC-3 passes on the unchanged src, because the trunk already refuses these repeats. Take its RED from the mutation in its scenario, on a throwaway copy, and never commit the mutation.
   - AC-4 adds no behavior, so it has no RED log. Record its baseline run on the start tree.
4. Make the change. The planner's probe needed 12 added and 11 removed lines in the two src files:
   - openrpc-emitter.ts, `translateOpenApiDocument()`: build the reserved set (`ALWAYS_STRIPPED_HEADERS` plus `reservedHeaderNames`, lowercased) before the `unwrapTrpcOpenApiDocument()` call, and pass it to that call.
   - openrpc-emitter.ts, `applyRawParams()`: once the parameter's `$ref` is resolved and its `name` and `in` are checked, skip a header whose lowercased name is in the set, before the `seenInScope` check.
   - openrpc-emitter.ts, the params loop: the old strip (`if (location === "header" && strippedHeaders.has(name.toLowerCase()))`) can no longer fire. Delete it, so the strip moves rather than being copied.
   - trpc-openapi.ts: give `unwrapTrpcOpenApiDocument()` the set as an optional second parameter that defaults to an empty set, and pass it to `mergeOpenApiParameters()`. There, skip such a header before the `seenInScope` check.
   - Change nothing else: not the duplicate check, the override, the clash checks, or any error code or message.
5. Every GREEN log is fresh, on the clean commit under review, with the identity lines from `## Verification posture`. Run each verify twice.
6. Before you hand off, run the five gates in AGENTS.md (`bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck`, `bun test`, `bash scripts/check-workflows.sh`) on the clean commit. Every gate exits 0 and `bun test` reports `0 fail`. Do not pin a test count: other tasks may land tests first.
7. Do not edit any task file, SPRINT.md, or any file outside `> Files:`.

## Reading list

1. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-05/cycle-7.verdict.json`: finding F-TASK-05-13. Its evidence is under `TASK-05/evidence/reviewer-cycle-7-r0/`: `header-reproduction.log`, `reserved-header-duplicates.log` and `header-inputs.json`.
2. TASK-05.md: AC-4, and the `## Amendments` entry for ask-13.
3. `packages/action-network-client-generator/src/openrpc-emitter.ts` at 60c9f40 [PRIMARY PATTERN]:
   - line 36: `ALWAYS_STRIPPED_HEADERS`.
   - lines 1393-1413: `translateOpenApiDocument()`, the `unwrapTrpcOpenApiDocument()` call and the reserved set.
   - lines 1541-1589: `applyRawParams()`, the same-scope duplicate check and the operation-over-path override.
   - lines 1616-1619: the strip this task moves.
4. `packages/action-network-client-generator/src/trpc-openapi.ts` at 60c9f40: `mergeOpenApiParameters()` at lines 628-677, `unwrapTrpcOpenApiDocument()` at line 711, and its call to the merge at line 809.
5. `packages/action-network-client-generator/test/openrpc-emitter.test.ts` at 60c9f40:
   - helpers: `assertPassesLinterAndStrictReader()` at line 136, `makeWidgetsRestWithErrorDoc()` at line 145, `expectTranslationError()` at line 203.
   - TASK-05's AC-4 single-declaration strip from line 1646, and AC-5's same-scope duplicate query case at lines 3190-3203.
6. AGENTS.md (root): `## Verification gates`.

## Coding standards

- Tests run the real linter binary through the existing helper and read real files. No mocked linter output, and no diagnostic filter: a document checks with `toEqual([])`.
- One reserved set, built once in `translateOpenApiDocument()` and passed down. trpc-openapi.ts holds no second copy of the built-in header names.
- Compare header names lowercased, as the existing code does.
- Append the TASK-09 tests. No existing line of openrpc-emitter.test.ts changes.
- The emitter's src files name no service: no 'home-one', 'identity', 'badge' or 'refresh', in code or comments. TASK-05's AC-7 test checks this.
- Keep the diff minimal. Biome 2.6.9 clean.

## Planner probe

Probed 2026-12-03 on an export of trunk 60c9f40 (`git archive`), sharing the TASK-05 worktree's node_modules (Bun 1.4.2).

- **Start state.** All six AC-1 lists fail with `param_name_clash` in both modes. The three AC-3 lists also fail with `param_name_clash` in both modes.
- **With the change in agent instruction 4** (12 lines added and 11 removed in the two src files):
  - The six AC-1 lists give the params AC-1 names, with protocol `rest` without the option and `trpc` with it.
  - validate exits 0 and lint prints `null` on the `[Authorization, authorization]` and the kept `X-Trace-Id` documents in both modes.
  - The three AC-3 lists still fail with `param_name_clash` in both modes.
- **Emitter changed, trpc-openapi.ts unchanged.** The REST cases pass, and all six tRPC cases still fail with `param_name_clash`. So AC-2 needs the trpc-openapi.ts change.
- **Draft tests.** Three draft tests named as in agent instruction 2 each matched exactly 1 test and passed. The negative controls behaved as each scenario says:
  - Unchanged src: AC-1 and AC-2 fail, and AC-3 passes.
  - Emitter-only change: only AC-2 fails.
  - Every header exempted from both duplicate checks: only AC-3 fails.
  - A `-t` filter that matches no test exits 1.
- **Gates.** `bun test packages/action-network-client-generator/test/` gave 76 pass, 0 fail. `bun run typecheck`, `bun run lint` (43 files, no fixes) and `bash scripts/check-workflows.sh` exited 0. Root `bun test` gave 90 pass, 0 fail. The test file gained 125 lines and lost 0. TASK-05's seven verify commands still exit 0.
- **Contract checks.** `validate_scenario.py` on this contract: 4 scenarios, 0 violations. `check_verify_commands.py`: no findings; this repo declares no test-command templates.

## Handoff

```json
{
  "task": "TASK-09",
  "commit_sha": "db4c1ad0ebcd98b571a56362b7ac3744ea0f8e9a",
  "done": "Fixed F-TASK-05-13 and addressed cycle-1 review findings F-TASK-09-1 and U-TASK-09-1 on clean commit db4c1ad0ebcd98b571a56362b7ac3744ea0f8e9a. In packages/action-network-client-generator/src/openrpc-emitter.ts, translateOpenApiDocument() builds the single lowercased strippedHeaders set once before unwrapTrpcOpenApiDocument(), passes it down, strips reserved headers in applyRawParams() after local $ref resolution and before seenInScope, and deletes the unreachable post-merge strip. In packages/action-network-client-generator/src/trpc-openapi.ts, unwrapTrpcOpenApiDocument() accepts strippedHeaders as an optional second parameter defaulting to an empty set and passes that same set directly to mergeOpenApiParameters() without rebuilding a second set (resolving F-TASK-09-1), skipping reserved headers before seenInScope. In packages/action-network-client-generator/test/openrpc-emitter.test.ts, appended TASK-09 AC-1..3 tests (225 added / 0 deleted lines vs 60c9f40), including an AC-3 case with an inherited path-level limit query parameter plus repeated operation headers [X-Foo, x-foo] that kills a tRPC-only merge duplicate-check bypass (resolving U-TASK-09-1). Verified all RED receipts, the cycle-2 tRPC-only mutation RED, deterministic two-run cycle-2 GREEN receipts on db4c1ad0ebcd98b571a56362b7ac3744ea0f8e9a, and all five AGENTS.md gates.",
  "deviations": [],
  "concerns": [],
  "findings": [
    "Moved reserved-header stripping ahead of same-scope duplicate detection in packages/action-network-client-generator/src/openrpc-emitter.ts:1401-1410,1569-1573 and packages/action-network-client-generator/src/trpc-openapi.ts:633,651-653,717,819, passing the single lowercased strippedHeaders set built in translateOpenApiDocument() straight through unwrapTrpcOpenApiDocument() into mergeOpenApiParameters() with zero second Set allocation and no duplicate built-in header list.",
    "Verified all negative controls on clean commit db4c1ad0ebcd98b571a56362b7ac3744ea0f8e9a: start-state REDs for AC-1 and AC-2 (implementer-cycle-1/red/ac-{1,2}.log), both-checks header-exemption mutation RED for AC-3 (implementer-cycle-1/red/ac-3.log), and tRPC-only mergeOpenApiParameters() header-exemption mutation RED for U-TASK-09-1 (implementer-cycle-2/red/ac-3-trpc-only-mutation.log, exit 1 on inherited path query param limit + repeated operation headers [X-Foo, x-foo]).",
    "Recorded the start-tree AC-4 baseline (73 pass / 0 fail) in implementer-cycle-1/ac-4-baseline.log and verified all five AGENTS.md gates on clean commit db4c1ad0ebcd98b571a56362b7ac3744ea0f8e9a in implementer-cycle-2/green/gates.log (bun install --frozen-lockfile no changes, Biome 2.6.9 43 files 0 fixes, tsc 0 errors across both workspaces, root bun test 90 pass / 0 fail with 4172 expect() calls, scripts/check-workflows.sh exit 0)."
  ],
  "scope_impact": [],
  "feedback": []
}
```
