# TASK-01: Scaffold rex-codegen and pin the OpenRPC and module contracts

> Assignee: open-rpc-implementer
> Reviewer: open-rpc-reviewer
AGENT: planner=open-rpc-planner | implementer=open-rpc-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: feature
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: none
> Files: package.json, bun.lock, packages/rex-codegen/package.json, packages/rex-codegen/tsconfig.json, packages/rex-codegen/src/index.ts, packages/rex-codegen/src/openrpc.ts, packages/rex-codegen/src/module-protocol.ts, packages/rex-codegen/src/model.ts, openrpc/rules.yml, openrpc/fixtures/identity.openrpc.json, openrpc/fixtures/hono.openrpc.json, openrpc/fixtures/trpc-router.openrpc.json, openrpc/fixtures/negative-cases.json, packages/rex-codegen/test/openrpc-contract.test.ts, packages/action-network-client-generator/test/config-security.test.ts, AGENTS.md
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts, chunk T1)

## Context

This task scaffolds the new package and pins the two contracts everything else builds on: the OpenRPC document contract (linter rules plus a strict reader stricter than the linter) and the module CLI contract (framing rules and the pinned error table, written into AGENTS.md before any CLI exists). The OpenRPC work is per the binding scope's T1, refined by the open-rpc-planner consult: the param-count policy, the RE2-safe method rule, the negative-case split between the two linter commands and the reader-only refusals all come from 2026-12-02 probes against openrpc-linter 0.0.30.

Root cause summary: Lua generation is coupled inside clever-girl's Bun network-client builder (src/builder.ts:340 -> src/lua-generator.ts) with no OpenRPC-only Rust generator framework (dual OpenRPC + direct argv CLI readers, unified config, dual near-source/bundle presets), no generic x-http JSON-RPC pass-through CLI supporting bundled/unbundled packaging with file_env/hooks, no OpenRPC 1.4.1 lint gate, and no docs/how-it-works.md, docs/building-modules.md, updated CONTRIBUTING.md, or root AGENTS.md.

The owner asked for an abstraction of the translation layer: one tool that reads any command-line program with a strongly typed interface and writes Rex Lua actions that match that interface and run the program through rex.exec. Today that logic is coupled inside clever-girl's network-client builder (src/builder.ts -> src/lua-generator.ts), with no OpenRPC contract, no generic JSON-RPC module runtime, no lint gate and no docs. The owner's pinned decisions D1-D19 rebuild it in TypeScript on Bun, OpenRPC as the only generator input contract, modules translate their own source contracts.

For full reproduction evidence, considered alternatives, challenger notes and the pinned decisions D1-D19, READ the binding scope named on the `> Scope:` line above (durable ScopeState JSON per brain/docs/SCOPESTATE-CONTRACT.md). That contract is binding, except where `## Amendments` below refines T1; there the amendment governs this task. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: Root package.json workspaces become ["packages/action-network-client-generator", "packages/rex-codegen"]; devDependencies gain "@open-rpc/openrpc-linter": "0.0.30" (exact); config-security.test.ts expects the new list. bun.lock lists @open-rpc/openrpc-linter@0.0.30 and its platform packages at 0.0.30, including openrpc-linter-linux-x64 (CI) and openrpc-linter-darwin-arm64. bun install --frozen-lockfile, bun run lint, bun run typecheck, bun test and bash scripts/check-workflows.sh exit 0 with zero edits to .github/workflows/*. The AC-1 verify runs all five, so its log carries the full bun test summary (pass and fail counts). The linter tests never skip: a missing binary fails them.
- [ ] AC-2: Param-count policy and the method rule, in openrpc/rules.yml: `extends: [recommended]`; `severity: ignore`, each with a one-line reason comment, for schema-title, schema-description, method-examples, method-examples-min, info-license and param-count-limit (reason: by-name params, which rex-method-contract requires, carry no ordering cost; Identity's bind has 6). One rule `rex-method-contract` on `$.methods[*]`, function `schema`: required [summary, description, result, paramStructure, x-rex-mutating]; summary and description string minLength 1; paramStructure const by-name; x-rex-mutating type boolean; name pattern `^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)*$` plus `not: {pattern: "^rpc\\."}`. No lookaround anywhere: the linter compiles patterns with Go RE2, and a `(?!rpc\.)` lookahead turns every method into a rex-method-contract error (verified 2026-12-02). On the three fixtures and on a copy of the Identity fixture with x-rex-mutating:false on every method, `openrpc-linter validate` exits 0 and `openrpc-linter lint <doc> -r openrpc/rules.yml --format json` exits 0 with zero diagnostics. 0.0.30 prints `null`, not `[]`, when clean, so the test asserts `(JSON.parse(stdout) ?? []).length === 0`. The binary runs by path, `./node_modules/.bin/openrpc-linter` (bun install links it there; it is not on PATH), in the verify command and in every test. The bare CLI exits 0 when only warnings remain (verified 2026-12-03: 22 warnings, exit 0), so the verify also runs the AC-2 test, which asserts zero diagnostics on all four documents. AC-2's RED runs that binary with openrpc/rules.yml holding only `extends: [recommended]`: Identity lint then exits 1 with method-examples errors and a param-count-limit warning (verified 2026-12-03). A RED that stops at command lookup (exit 127) does not count. The AC-2 test also proves the reserved-prefix rule by itself, inside the AC-2 describe block so `-t "AC-2"` runs it: it lints a copy of the Identity fixture whose first method is renamed `rpc.bind`, and asserts that validate exits 0 and lint exits 1 with exactly one diagnostic, ruleId rex-method-contract at `$['methods'][0]` (verified 2026-12-03). Negative control, run once and logged: changing `"^rpc\\."` to `"^different\\."` in openrpc/rules.yml makes the AC-2 test exit 1 (lint then exits 0 and prints `null` on the `rpc.bind` copy, verified 2026-12-03).
- [ ] AC-3: negative-cases.json: every case is written to a temp file and checked with the command that owns it, verified on 0.0.30. (a) `validate` exits 1: x- key on an ErrorObject; a root `paths` key; a method `responses` key; a `$ref` with a sibling key; openrpc "1.5.0". (b) `validate` exits 0 and `lint` exits 1 naming exactly this rule id: missing result, paramStructure by-position, paramStructure either, method rpc.foo, missing x-rex-mutating, x-rex-mutating "false" (string) -> rex-method-contract; a duplicate error code -> unique-error-codes-per-method; a duplicate param name -> unique-param-names-per-method; a duplicate method name -> unique-method-names. (c) The param-count waiver holds only for by-name: a 6-param by-position method still fails on rex-method-contract.
- [ ] AC-4: Strict reader (src/openrpc.ts, closed Zod objects). It accepts the three fixtures, any openrpc 1.4.x, and paramStructure by-name, either or omitted, because Lua always sends a by-name object. It refuses by-position and every case in (a) and (b), except that it accepts `either`, which is only a repo lint convention. It also refuses these cases, which pass BOTH linter commands (verified 2026-12-02): openrpc 1.3.2; an x- or unknown key on Components (the 1.4.1 schema leaves Components open); inside any Schema Object, the keywords definitions, $defs, prefixItems, unevaluatedProperties, unevaluatedItems, dependentRequired, dependentSchemas, $dynamicRef, $dynamicAnchor, $anchor, $recursiveRef, nullable, discriminator, xml or example; $id anywhere in a schema; a $schema other than http://json-schema.org/draft-07/schema#; any $ref other than `#/components/{schemas|contentDescriptors|errors|tags|examples|examplePairings|links}/<name>` (RFC 6901 unescaped), which refuses `#/definitions/X`, `#/$defs/X`, relative files, http(s) URLs and `#anchor`; an unresolved $ref, which the linter does not flag; a $ref chain among non-schema components that cycles (recursion through components.schemas is allowed); servers[].url with userinfo; x-rex-mutating missing or not boolean; x-rex-timeout-ms that is not a positive integer; x-rex-keywords that is not a string array. `definitions` is refused like $defs: no $ref may point into it, so its entries are unreachable, and T5 hoists every definitions entry into components.schemas. A typed result schema carrying an unused definitions map passes validate and lint with zero diagnostics (verified 2026-12-03); the reader refuses it at the definitions pointer. Value shapes: for every Draft-07 keyword the reader allows, a value the Draft-07 meta-schema (http://json-schema.org/draft-07/schema#) rejects is refused at that keyword's pointer, at any depth (method params and result, components.schemas, nested subschemas). The meta-schema leaves one check to an engine, `format: regex` on pattern values and patternProperties keys; for those, the pattern rules below are the whole contract. Each of these 24 cases is a negative-cases.json entry owned by validate; on 0.0.30 validate exits 1, lint exits 0 with zero diagnostics, and the reader at 547fa9e4 accepted it (verified 2026-12-03): `uniqueItems: "true"`; `readOnly: "yes"`; `writeOnly: "yes"`; `examples: "x"`; `format: 5`; `title: 5`; `description: 5`; `$comment: 5`; `contentMediaType: 5`; `contentEncoding: 5`; `required: ["a","a"]`; `enum: ["a","a"]`; `dependencies: {"a":["b","b"]}`; `items: []`; `pattern: "("`; `pattern: "[a-"`; `pattern: "a{2,1}"`; `pattern: "a++"`; `pattern: "^(?!rpc)[a-z]+$"`; `pattern: "(?<=a)b"`; `pattern: "^(a)\1$"`; a patternProperties key `"("`; `uniqueItems: "true"` on a property of a components.schemas entry; `readOnly: "yes"` on a method param schema. Patterns: validate compiles pattern values and patternProperties keys with Go's regexp/syntax (RE2 syntax), and T6's CLI checks params with JS RegExp and the u flag. The reader refuses a pattern, at its pointer, when one of these five rules fails, and checks nothing else on patterns: (P1) `new RegExp(p, "u")` throws; (P2) `p.length` is above 1000 (UTF-16 code units); (P3) it uses a construct RE2 lacks: lookahead `(?=` or `(?!`, lookbehind `(?<=` or `(?<!`, a backreference `\1`-`\9` or `\k<...>`, the escapes `\u` and `\c`, `[\b]`, an empty class `[]` or `[^]`, or a named group whose name does not match `^[A-Za-z_][A-Za-z0-9_]*$`; (P4) a `\p{...}` or `\P{...}` name, inside or outside a class, other than these 37: Any, C, Cc, Cf, Co, Cs, L, Ll, Lm, Lo, Lt, Lu, M, Mc, Me, Mn, N, Nd, Nl, No, P, Pc, Pd, Pe, Pf, Pi, Po, Ps, S, Sc, Sk, Sm, So, Z, Zl, Zp, Zs; (P5) a single repeat count above 1000: `{n}`, `{n,}` or `{n,m}` with n or m above 1000 (`^a{1001}$`, `^a{0,1001}$`, `^a{1001,}$`). The reader does not multiply repeat counts across nesting levels, so it accepts `^((a{1000}){0}b){2}$` (F-TASK-01-9). Nested repeats whose product is above 1000 belong to validate alone: Go's parser refuses them (src/regexp/syntax/parse.go repeatIsValid), the reader accepts them, and validate runs on the fixtures and the corpus in the AC-2, AC-3 and AC-4 tests, in CI through `bun test`, and on every module document in TASK-04 and TASK-05 AC-7. Why P2 is enough: Go's parser also refuses a parse tree taller than 1000 and a program over about 3.3 million instructions (src/regexp/syntax/parse.go maxHeight and maxSize, read at go1.26.1). Each level of tree height costs at least 4/3 characters (`(a` ... `)+` adds a capture, a concat and a plus in 4 characters), so 1000 characters stay near 750 levels; Go's own repeat check keeps each character's total repeat at or under 1000 in every pattern validate accepts, so 1000 characters stay near 1 million instructions. P2 replaces ab00f9f3's group-depth check (999), which a 1000-unit pattern can never reach. The 16 ac4-re2-regex cases at ab00f9f3 stay, except `re2-nested-repeat-over-1000` (`^(a{501}){2}$`), which moves to the group ac4-validate-only. Four more validate-owned ac4-re2-regex cases join them, so that group holds 19; for each, validate exits 1, lint exits 0 with zero diagnostics, and the reader at ab00f9f3 accepted it (verified 2026-12-03, F-TASK-01-7): `"(".repeat(999) + "a+" + ")".repeat(999)` as a result-schema pattern and as a patternProperties key; `"(".repeat(998) + "ab+" + ")".repeat(998)` and `"(".repeat(998) + "a|b+" + ")".repeat(998)` as result-schema patterns. The group ac4-validate-only holds three validate-owned cases, each a result-schema pattern with readerExpects `accept`: `^(a{501}){2}$` (id re2-nested-repeat-over-1000), `^((a{10}){10}){11}$` (re2-nested-repeat-triple-over-1000) and `^((a{1000}){0,}b){2}$` (re2-nested-repeat-zero-unbounded-over-1000). For each, validate exits 1 and lint exits 0 with zero diagnostics (verified 2026-12-03, as a result-schema pattern and as a patternProperties key); the reader at 664ce295 refuses all three, and the same reader with only its nested-repeat check removed accepts all three (verified 2026-12-03). One more reader-only case: the result-schema pattern `"^" + "a".repeat(999) + "$"` (1001 units) passes validate and lint with zero diagnostics, and the reader refuses it at `/methods/0/result/schema/pattern` under P2 (verified 2026-12-03). Positive controls pass validate, lint (zero diagnostics) and the reader (verified 2026-12-03): `^\d+$`, `^\p{L}+$`, `^a{1000}$`, `^(a{500}){2}$` and `^((a{1000}){0,0}b){2}$` as result-schema patterns; and, each as a result-schema pattern and as a patternProperties key, `^((a{1000}){0}b){2}$` (F-TASK-01-9; the reader at 664ce295 refused it, and refuses `^((a{1000}){0,0}b){2}$` too), `"^" + "a".repeat(998) + "$"` (1000 units), `"(a".repeat(250) + ")+".repeat(250)` (1000 units, the tallest tree) and `"(?:" + "a".repeat(990) + "){1000}"` (1000 units, the largest program). Every error names the JSON pointer. Checks re-run on the resolved document. Differential test, over the pinned corpus: every negative-cases.json case that validate or lint fails, the reader refuses too, except `paramStructure-either` and the three ac4-validate-only cases, which it accepts; and every positive control passes all three. AC-4 does not claim Go regexp parity beyond P1-P5. Stop rules, in both directions. A pattern that passes P1-P5 and fails validate is not an AC-4 failure; nested repeats are the known class, and validate owns them. A pattern that validate accepts and the reader refuses is an AC-4 failure only when it is a pinned positive control or when the refusal counts repeats across nesting levels. Others are allowed when a P1-P5 rule as written explains them (P2's cap; `^a{01001}$`, which Go reads as literal text and JS as 1001 repeats). If no rule explains one, report it as a finding for a later corpus case; do not chase it in this task.
- [ ] AC-5: The contract is written into AGENTS.md before any CLI exists: one section 'Module CLI contract'. It lists the framing rules exactly as T6 AC3 states them, and one markdown table with columns code | name | when | executed | Lua error whose rows equal this plan's error_code_table, with one precedence fixed here: every -32700 and every -32600 reply carries id null, even when the request's own id was valid (id 7 with jsonrpc "1.0" -> -32600 with id null). T6 AC3 states that rule for the runtime T6 builds, and TASK-02's response check accepts id null with -32700 or -32600. So the error_code_table clause "Reply id null unless the one request's id was valid" is not copied: the -32600 when cell ends "Reply id is null." and neither that row nor the framing rules contain "unless". One line above the table defines the executed column: no = nothing was sent; yes = the service received the request and answered; unknown = it may have been received and no trustworthy answer came back. Every cell check below removes backticks and collapses whitespace first. The name, executed and Lua error cells are pinned (code -> name, executed, Lua error): `-32700` -> `parse_error`, `no`, `rpc_error`; `-32600` -> `invalid_request`, `no`, `rpc_error`; `-32601` -> `method_not_found`, `no`, `rpc_error`; `-32602` -> `invalid_params`, `no`, `rpc_error`; `-32603` -> `internal_error`, `no`, `rpc_error`; `-32090` -> `unavailable`, `state-changing: no; read-only: unknown`, `service_unavailable (retryable=true)`; `-32091` -> `invalid_response`, `yes (read-only)`, `invalid_response`; `-32092` -> `config_refused`, `no`, `config_refused`; `-32097` -> `hook_failed`, `yes`, `hook_failed (retryable=false)`; `-32098` -> `unknown_outcome`, `unknown`, `unknown_outcome (retryable=false)`; `400-599` -> `http_status`, `yes`, `rpc_error (rpc_code, status)`. A test in openrpc-contract.test.ts parses that table and asserts: codes are unique; there are exactly 5 standard codes; the CLI-owned codes are exactly -32090, -32091, -32092, -32097 and -32098, all inside the JSON-RPC server range -32099..-32000 and disjoint from 400..599; every row's name, executed and Lua error cells equal the pinned values; the -32700 and -32600 when cells contain "Reply id is null."; "unless" appears in neither the -32600 row nor the framing rules. Negative controls, each run once and logged: setting the -32700 executed cell to yes, changing -32098's retryable=false to retryable=true, and appending "unless the one request's id was valid" to the -32600 when cell each make the AC-5 test fail. (The check against the installed @trpc/server is in T6, the package that depends on it.) module-protocol.ts holds the clever-girl-module/v1 request and response as closed Zod schemas, with services[] covering one-service unbundled and N-service bundled output.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | Root package.json workspaces become [\"packages/action-network-client-generator\", \"packages/rex-codegen\"]; devDependencies gain \"@open-rpc/openrpc-linter\": \"0.0.30\" (exact); install, lint, typecheck, bun test and the workflow check exit 0. | AC-1 | `bun install --frozen-lockfile && bun run lint && bun run typecheck && bun test && bash scripts/check-workflows.sh` | [ ] TRUE [ ] FALSE |
| 2 | openrpc/rules.yml holds the param-count policy and the RE2-safe rex-method-contract rule; Identity lints clean with the linter run by path, the AC-2 test counts 0 diagnostics on all 4 documents, and an `rpc.bind` copy of Identity fails lint on exactly one rex-method-contract error. | AC-2 | `./node_modules/.bin/openrpc-linter lint openrpc/fixtures/identity.openrpc.json -r openrpc/rules.yml --format json && bun test packages/rex-codegen/test/openrpc-contract.test.ts -t "AC-2"` | [ ] TRUE [ ] FALSE |
| 3 | negative-cases.json: every case is written to a temp file and checked with the command that owns it, verified on 0.0.30. | AC-3 | `bun test packages/rex-codegen/test/openrpc-contract.test.ts -t "AC-3"` | [ ] TRUE [ ] FALSE |
| 4 | Strict reader (src/openrpc.ts, closed Zod objects) refuses definitions, every reader-only case, the 24 value-shape cases and the 19 RE2 pattern cases validate rejects, under pattern rules P1-P5 (1000-unit length cap, single repeat count capped at 1000, no nested-repeat counting); it accepts the 3 nested-repeat cases only validate refuses, and every positive control, `^((a{1000}){0}b){2}$` included, passes. | AC-4 | `bun test packages/rex-codegen/test/openrpc-contract.test.ts -t "AC-4"` | [ ] TRUE [ ] FALSE |
| 5 | AGENTS.md 'Module CLI contract': id null on every -32700 and -32600 reply, pinned name, executed and Lua error cells, and 3 mutations that fail the test. | AC-5 | `bun test packages/rex-codegen/test/openrpc-contract.test.ts -t "AC-5"` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-01",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "The improvement worktree on improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust before T1: packages/action-network-client-generator exists with its Bun tests; packages/rex-codegen, openrpc/ and the new docs do not exist. Bun 1.4.2, Biome 2.6.9 and scripts/check-workflows.sh are on the repo's own gates.",
   "seed_method": "cli",
   "records": [
    "`test -d packages/action-network-client-generator` exits 0",
    "`test -d packages/rex-codegen` exits 1",
    "`test -d openrpc` exits 1",
    "`git rev-parse HEAD` prints 2f76129f3ef8c048b05a1d8f25cecda037724e6c",
    "`bun --version` prints 1.4.2",
    "@open-rpc/openrpc-linter is not in bun.lock (grep exits 1)"
   ]
  },
  "linter_installed": {
   "description": "The reproduction tree after AC-1's root package.json and bun.lock change is installed with `bun install --frozen-lockfile`, with the three fixtures under openrpc/fixtures/ written and before the AC-2 policy: node_modules/.bin/openrpc-linter is the 0.0.30 binary and openrpc/rules.yml holds only `extends: [recommended]`.",
   "seed_method": "cli",
   "records": [
    "`test -x node_modules/.bin/openrpc-linter` exits 0",
    "`grep -F '@open-rpc/openrpc-linter@0.0.30' bun.lock` exits 0",
    "openrpc/rules.yml is exactly `extends:` followed by `  - recommended`",
    "`./node_modules/.bin/openrpc-linter lint openrpc/fixtures/identity.openrpc.json -r openrpc/rules.yml --format json` exits 1 naming ruleId method-examples (severity error) and param-count-limit (severity warn) (verified 2026-12-03)"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "package.json",
   "bun.lock",
   "packages/rex-codegen/package.json",
   "packages/rex-codegen/tsconfig.json",
   "packages/rex-codegen/src/index.ts",
   "packages/rex-codegen/src/openrpc.ts",
   "packages/rex-codegen/src/module-protocol.ts",
   "packages/rex-codegen/src/model.ts",
   "openrpc/rules.yml",
   "openrpc/fixtures/identity.openrpc.json",
   "openrpc/fixtures/hono.openrpc.json",
   "openrpc/fixtures/trpc-router.openrpc.json",
   "openrpc/fixtures/negative-cases.json",
   "packages/rex-codegen/test/openrpc-contract.test.ts",
   "packages/action-network-client-generator/test/config-security.test.ts",
   "AGENTS.md"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "bun install --frozen-lockfile && bun run lint && bun run typecheck && bun test && bash scripts/check-workflows.sh",
   "test_tier": "integration",
   "verification_service": "Bun 1.4.2 install, Biome 2.6.9, tsc, scripts/check-workflows.sh",
   "scenario": {
    "id": "TASK-01.AC-1",
    "test_tier": "integration",
    "verification_service": "Bun 1.4.2 install, Biome 2.6.9, tsc, scripts/check-workflows.sh",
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
        "implement the criterion in the task's named files, then run `bun install --frozen-lockfile && bun run lint && bun run typecheck && bun test && bash scripts/check-workflows.sh` against Bun 1.4.2 install, Biome 2.6.9, tsc, scripts/check-workflows.sh",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Root package.json workspaces become [\"packages/action-network-client-generator\", \"packages/rex-codegen\"]; devDependencies gain \"@open-rpc/openrpc-linter\": \"0.0.30\" (exact); config-security.test.ts expects the new list.",
        "bun.lock lists @open-rpc/openrpc-linter@0.0.30 and its platform packages at 0.0.30, including openrpc-linter-linux-x64 (CI) and openrpc-linter-darwin-arm64.",
        "bun install --frozen-lockfile, bun run lint, bun run typecheck, bun test and bash scripts/check-workflows.sh exit 0 with zero edits to .github/workflows/*.",
        "`bun install --frozen-lockfile && bun run lint && bun run typecheck && bun test && bash scripts/check-workflows.sh` exits 0 and its log ends with the bun test summary reporting `0 fail` (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "Root package.json workspaces become [\"packages/action-network-client-generator\", \"packages/rex-codegen\"]; devDependencies gain \"@open-rpc/openrpc-linter\": \"0.0.30\" (exact); config-security.test.ts expects the new list. bun.lock lists @open-rpc/openrpc-linter@0.0.30 and its platform packages at 0.0.30, including openrpc-linter-linux-x64 (CI) and openrpc-linter-darwin-arm64. bun install --frozen-lockfile, bun run lint, bun run typecheck, bun test and bash scripts/check-workflows.sh exit 0 with zero edits to .github/workflows/*. The AC-1 verify runs all five, so its log carries the full bun test summary (pass and fail counts). The linter tests never skip: a missing binary fails them."
  },
  {
   "id": "AC-2",
   "verify": "./node_modules/.bin/openrpc-linter lint openrpc/fixtures/identity.openrpc.json -r openrpc/rules.yml --format json && bun test packages/rex-codegen/test/openrpc-contract.test.ts -t \"AC-2\"",
   "test_tier": "integration",
   "verification_service": "@open-rpc/openrpc-linter 0.0.30 binary (root devDependency)",
   "scenario": {
    "id": "TASK-01.AC-2",
    "test_tier": "integration",
    "verification_service": "@open-rpc/openrpc-linter 0.0.30 binary (root devDependency)",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)",
      "the reserved-prefix exclusion in openrpc/rules.yml is changed (`^rpc\\\\.` -> `^different\\\\.`) while the AC-2 test still passes"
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
      "start_ref": "linter_installed",
      "action": {
       "steps": [
        "with openrpc/rules.yml holding only `extends: [recommended]`, run `./node_modules/.bin/openrpc-linter lint openrpc/fixtures/identity.openrpc.json -r openrpc/rules.yml --format json` and watch the linter itself exit 1 naming method-examples and param-count-limit (not exit 127 at command lookup)",
        "implement the criterion in the task's named files, then run `./node_modules/.bin/openrpc-linter lint openrpc/fixtures/identity.openrpc.json -r openrpc/rules.yml --format json && bun test packages/rex-codegen/test/openrpc-contract.test.ts -t \"AC-2\"` against @open-rpc/openrpc-linter 0.0.30 binary (root devDependency)",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "openrpc/rules.yml: `extends: [recommended]`; `severity: ignore` with a one-line reason comment for schema-title, schema-description, method-examples, method-examples-min, info-license and param-count-limit.",
        "One rule `rex-method-contract` on `$.methods[*]`, function `schema`: required [summary, description, result, paramStructure, x-rex-mutating]; paramStructure const by-name; x-rex-mutating type boolean; name pattern plus `not: {pattern: \"^rpc\\\\.\"}`, with no lookaround.",
        "The AC-2 test lints an Identity copy whose first method is `rpc.bind`: validate exits 0 and lint exits 1 with exactly one diagnostic, rex-method-contract at `$['methods'][0]`; with `^rpc\\\\.` changed to `^different\\\\.` in openrpc/rules.yml the AC-2 test exits 1 (logged once).",
        "`./node_modules/.bin/openrpc-linter lint openrpc/fixtures/identity.openrpc.json -r openrpc/rules.yml --format json` prints `null` and exits 0, and the AC-2 test counts 0 diagnostics from validate and lint on each of the 4 documents (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture linter_installed still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "a RED log ending in `command not found` and exit 127, where the linter never ran",
        "an AC-2 test that still passes after the reserved-prefix exclusion is changed (0 surviving mutations)"
       ]
      }
     }
    ]
   },
   "text": "Param-count policy and the method rule, in openrpc/rules.yml: `extends: [recommended]`; `severity: ignore`, each with a one-line reason comment, for schema-title, schema-description, method-examples, method-examples-min, info-license and param-count-limit (reason: by-name params, which rex-method-contract requires, carry no ordering cost; Identity's bind has 6). One rule `rex-method-contract` on `$.methods[*]`, function `schema`: required [summary, description, result, paramStructure, x-rex-mutating]; summary and description string minLength 1; paramStructure const by-name; x-rex-mutating type boolean; name pattern `^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)*$` plus `not: {pattern: \"^rpc\\\\.\"}`. No lookaround anywhere: the linter compiles patterns with Go RE2, and a `(?!rpc\\.)` lookahead turns every method into a rex-method-contract error (verified 2026-12-02). On the three fixtures and on a copy of the Identity fixture with x-rex-mutating:false on every method, `openrpc-linter validate` exits 0 and `openrpc-linter lint <doc> -r openrpc/rules.yml --format json` exits 0 with zero diagnostics. 0.0.30 prints `null`, not `[]`, when clean, so the test asserts `(JSON.parse(stdout) ?? []).length === 0`. The binary runs by path, `./node_modules/.bin/openrpc-linter` (bun install links it there; it is not on PATH), in the verify command and in every test. The bare CLI exits 0 when only warnings remain (verified 2026-12-03: 22 warnings, exit 0), so the verify also runs the AC-2 test, which asserts zero diagnostics on all four documents. AC-2's RED runs that binary with openrpc/rules.yml holding only `extends: [recommended]`: Identity lint then exits 1 with method-examples errors and a param-count-limit warning (verified 2026-12-03). A RED that stops at command lookup (exit 127) does not count. The AC-2 test also proves the reserved-prefix rule by itself, inside the AC-2 describe block so `-t \"AC-2\"` runs it: it lints a copy of the Identity fixture whose first method is renamed `rpc.bind`, and asserts that validate exits 0 and lint exits 1 with exactly one diagnostic, ruleId rex-method-contract at `$['methods'][0]` (verified 2026-12-03). Negative control, run once and logged: changing `\"^rpc\\\\.\"` to `\"^different\\\\.\"` in openrpc/rules.yml makes the AC-2 test exit 1 (lint then exits 0 and prints `null` on the `rpc.bind` copy, verified 2026-12-03)."
  },
  {
   "id": "AC-3",
   "verify": "bun test packages/rex-codegen/test/openrpc-contract.test.ts -t \"AC-3\"",
   "test_tier": "integration",
   "verification_service": "@open-rpc/openrpc-linter 0.0.30 binary (root devDependency)",
   "scenario": {
    "id": "TASK-01.AC-3",
    "test_tier": "integration",
    "verification_service": "@open-rpc/openrpc-linter 0.0.30 binary (root devDependency)",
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/openrpc-contract.test.ts -t \"AC-3\"` against @open-rpc/openrpc-linter 0.0.30 binary (root devDependency)",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "negative-cases.json: every case is written to a temp file and checked with the command that owns it, verified on 0.0.30.",
        "(a) `validate` exits 1: x- key on an ErrorObject; a root `paths` key; a method `responses` key; a `$ref` with a sibling key; openrpc \"1.5.0\".",
        "(b) `validate` exits 0 and `lint` exits 1 naming exactly this rule id: missing result, paramStructure by-position, paramStructure either, method rpc.foo, missing x-rex-mutating, x-rex-mutating \"false\" (string) -> rex-met",
        "`bun test packages/rex-codegen/test/openrpc-contract.test.ts -t \"AC-3\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "negative-cases.json: every case is written to a temp file and checked with the command that owns it, verified on 0.0.30. (a) `validate` exits 1: x- key on an ErrorObject; a root `paths` key; a method `responses` key; a `$ref` with a sibling key; openrpc \"1.5.0\". (b) `validate` exits 0 and `lint` exits 1 naming exactly this rule id: missing result, paramStructure by-position, paramStructure either, method rpc.foo, missing x-rex-mutating, x-rex-mutating \"false\" (string) -> rex-method-contract; a duplicate error code -> unique-error-codes-per-method; a duplicate param name -> unique-param-names-per-method; a duplicate method name -> unique-method-names. (c) The param-count waiver holds only for by-name: a 6-param by-position method still fails on rex-method-contract."
  },
  {
   "id": "AC-4",
   "verify": "bun test packages/rex-codegen/test/openrpc-contract.test.ts -t \"AC-4\"",
   "test_tier": "integration",
   "verification_service": "@open-rpc/openrpc-linter 0.0.30 binary (root devDependency) as the independent second implementation, real fixture files",
   "scenario": {
    "id": "TASK-01.AC-4",
    "test_tier": "integration",
    "verification_service": "@open-rpc/openrpc-linter 0.0.30 binary (root devDependency) as the independent second implementation, real fixture files",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)",
      "a value-shape check is removed from the reader (`uniqueItems: \"true\"` accepted while validate rejects it)",
      "the pattern length cap (P2) is removed or raised (the 2000-unit `a+` capture case accepted while validate rejects it)",
      "the nested-repeat product check is restored (the reader refuses `^((a{1000}){0}b){2}$` or an ac4-validate-only case)",
      "the single-repeat cap is removed (`^a{1001}$` accepted while validate rejects it)"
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/openrpc-contract.test.ts -t \"AC-4\"` against @open-rpc/openrpc-linter 0.0.30 binary (root devDependency) as the independent second implementation, real fixture files",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "It accepts the three fixtures, any openrpc 1.4.x, and paramStructure by-name, either or omitted, because Lua always sends a by-name object.",
        "It refuses by-position and every case in (a) and (b), except that it accepts `either`, which is only a repo lint convention.",
        "A result schema with an unused `definitions` map: validate exits 0, lint exits 0 with 0 diagnostics, and the reader refuses it at `/methods/0/result/schema/definitions`.",
        "For each of the 24 value-shape cases, e.g. `uniqueItems: \"true\"` in a result schema, validate exits 1 and the reader refuses it at the keyword's pointer (`/methods/0/result/schema/uniqueItems`).",
        "Pattern `^(?!rpc)[a-z]+$`: validate exits 1 (RE2 rejects `(?!`) and the reader refuses it; `^\\d+$` passes validate, lint and the reader.",
        "Pattern `\"(\".repeat(999) + \"a+\" + \")\".repeat(999)` (2000 units), as a result-schema pattern and as a patternProperties key: validate exits 1, lint exits 0 with 0 diagnostics, and the reader refuses it at its pointer.",
        "Pattern `\"^\" + \"a\".repeat(999) + \"$\"` (1001 units): validate and lint exit 0 with 0 diagnostics and the reader refuses it at `/methods/0/result/schema/pattern`; the three 1000-unit controls (flat, tallest, largest) pass validate, lint and the reader in both positions.",
        "Pattern `^((a{1000}){0}b){2}$`, as a result-schema pattern and as a patternProperties key, and `^((a{1000}){0,0}b){2}$` as a result-schema pattern: validate and lint exit 0 with 0 diagnostics and the reader accepts each (at 664ce295 the reader refused them, reporting nested repeat factor 2000).",
        "Each of the 3 ac4-validate-only cases (`^(a{501}){2}$`, `^((a{10}){10}){11}$`, `^((a{1000}){0,}b){2}$`): validate exits 1, lint exits 0 with 0 diagnostics, and the reader accepts it; `^a{1001}$`, `^a{0,1001}$` and `^a{1001,}$` are still refused at their pointer under P5.",
        "`bun test packages/rex-codegen/test/openrpc-contract.test.ts -t \"AC-4\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "a corpus case that `openrpc-linter validate` or lint rejects and the reader accepts, other than `paramStructure-either` and the 3 ac4-validate-only cases (0 allowed)",
        "a positive control that the reader refuses (0 allowed)",
        "a reader issue that reports a nested repeat factor, or any repeat arithmetic across nesting levels (0 allowed)"
       ]
      }
     }
    ]
   },
   "text": "Strict reader (src/openrpc.ts, closed Zod objects). It accepts the three fixtures, any openrpc 1.4.x, and paramStructure by-name, either or omitted, because Lua always sends a by-name object. It refuses by-position and every case in (a) and (b), except that it accepts `either`, which is only a repo lint convention. It also refuses these cases, which pass BOTH linter commands (verified 2026-12-02): openrpc 1.3.2; an x- or unknown key on Components (the 1.4.1 schema leaves Components open); inside any Schema Object, the keywords definitions, $defs, prefixItems, unevaluatedProperties, unevaluatedItems, dependentRequired, dependentSchemas, $dynamicRef, $dynamicAnchor, $anchor, $recursiveRef, nullable, discriminator, xml or example; $id anywhere in a schema; a $schema other than http://json-schema.org/draft-07/schema#; any $ref other than `#/components/{schemas|contentDescriptors|errors|tags|examples|examplePairings|links}/<name>` (RFC 6901 unescaped), which refuses `#/definitions/X`, `#/$defs/X`, relative files, http(s) URLs and `#anchor`; an unresolved $ref, which the linter does not flag; a $ref chain among non-schema components that cycles (recursion through components.schemas is allowed); servers[].url with userinfo; x-rex-mutating missing or not boolean; x-rex-timeout-ms that is not a positive integer; x-rex-keywords that is not a string array. `definitions` is refused like $defs: no $ref may point into it, so its entries are unreachable, and T5 hoists every definitions entry into components.schemas. A typed result schema carrying an unused definitions map passes validate and lint with zero diagnostics (verified 2026-12-03); the reader refuses it at the definitions pointer. Value shapes: for every Draft-07 keyword the reader allows, a value the Draft-07 meta-schema (http://json-schema.org/draft-07/schema#) rejects is refused at that keyword's pointer, at any depth (method params and result, components.schemas, nested subschemas). The meta-schema leaves one check to an engine, `format: regex` on pattern values and patternProperties keys; for those, the pattern rules below are the whole contract. Each of these 24 cases is a negative-cases.json entry owned by validate; on 0.0.30 validate exits 1, lint exits 0 with zero diagnostics, and the reader at 547fa9e4 accepted it (verified 2026-12-03): `uniqueItems: \"true\"`; `readOnly: \"yes\"`; `writeOnly: \"yes\"`; `examples: \"x\"`; `format: 5`; `title: 5`; `description: 5`; `$comment: 5`; `contentMediaType: 5`; `contentEncoding: 5`; `required: [\"a\",\"a\"]`; `enum: [\"a\",\"a\"]`; `dependencies: {\"a\":[\"b\",\"b\"]}`; `items: []`; `pattern: \"(\"`; `pattern: \"[a-\"`; `pattern: \"a{2,1}\"`; `pattern: \"a++\"`; `pattern: \"^(?!rpc)[a-z]+$\"`; `pattern: \"(?<=a)b\"`; `pattern: \"^(a)\\1$\"`; a patternProperties key `\"(\"`; `uniqueItems: \"true\"` on a property of a components.schemas entry; `readOnly: \"yes\"` on a method param schema. Patterns: validate compiles pattern values and patternProperties keys with Go's regexp/syntax (RE2 syntax), and T6's CLI checks params with JS RegExp and the u flag. The reader refuses a pattern, at its pointer, when one of these five rules fails, and checks nothing else on patterns: (P1) `new RegExp(p, \"u\")` throws; (P2) `p.length` is above 1000 (UTF-16 code units); (P3) it uses a construct RE2 lacks: lookahead `(?=` or `(?!`, lookbehind `(?<=` or `(?<!`, a backreference `\\1`-`\\9` or `\\k<...>`, the escapes `\\u` and `\\c`, `[\\b]`, an empty class `[]` or `[^]`, or a named group whose name does not match `^[A-Za-z_][A-Za-z0-9_]*$`; (P4) a `\\p{...}` or `\\P{...}` name, inside or outside a class, other than these 37: Any, C, Cc, Cf, Co, Cs, L, Ll, Lm, Lo, Lt, Lu, M, Mc, Me, Mn, N, Nd, Nl, No, P, Pc, Pd, Pe, Pf, Pi, Po, Ps, S, Sc, Sk, Sm, So, Z, Zl, Zp, Zs; (P5) a single repeat count above 1000: `{n}`, `{n,}` or `{n,m}` with n or m above 1000 (`^a{1001}$`, `^a{0,1001}$`, `^a{1001,}$`). The reader does not multiply repeat counts across nesting levels, so it accepts `^((a{1000}){0}b){2}$` (F-TASK-01-9). Nested repeats whose product is above 1000 belong to validate alone: Go's parser refuses them (src/regexp/syntax/parse.go repeatIsValid), the reader accepts them, and validate runs on the fixtures and the corpus in the AC-2, AC-3 and AC-4 tests, in CI through `bun test`, and on every module document in TASK-04 and TASK-05 AC-7. Why P2 is enough: Go's parser also refuses a parse tree taller than 1000 and a program over about 3.3 million instructions (src/regexp/syntax/parse.go maxHeight and maxSize, read at go1.26.1). Each level of tree height costs at least 4/3 characters (`(a` ... `)+` adds a capture, a concat and a plus in 4 characters), so 1000 characters stay near 750 levels; Go's own repeat check keeps each character's total repeat at or under 1000 in every pattern validate accepts, so 1000 characters stay near 1 million instructions. P2 replaces ab00f9f3's group-depth check (999), which a 1000-unit pattern can never reach. The 16 ac4-re2-regex cases at ab00f9f3 stay, except `re2-nested-repeat-over-1000` (`^(a{501}){2}$`), which moves to the group ac4-validate-only. Four more validate-owned ac4-re2-regex cases join them, so that group holds 19; for each, validate exits 1, lint exits 0 with zero diagnostics, and the reader at ab00f9f3 accepted it (verified 2026-12-03, F-TASK-01-7): `\"(\".repeat(999) + \"a+\" + \")\".repeat(999)` as a result-schema pattern and as a patternProperties key; `\"(\".repeat(998) + \"ab+\" + \")\".repeat(998)` and `\"(\".repeat(998) + \"a|b+\" + \")\".repeat(998)` as result-schema patterns. The group ac4-validate-only holds three validate-owned cases, each a result-schema pattern with readerExpects `accept`: `^(a{501}){2}$` (id re2-nested-repeat-over-1000), `^((a{10}){10}){11}$` (re2-nested-repeat-triple-over-1000) and `^((a{1000}){0,}b){2}$` (re2-nested-repeat-zero-unbounded-over-1000). For each, validate exits 1 and lint exits 0 with zero diagnostics (verified 2026-12-03, as a result-schema pattern and as a patternProperties key); the reader at 664ce295 refuses all three, and the same reader with only its nested-repeat check removed accepts all three (verified 2026-12-03). One more reader-only case: the result-schema pattern `\"^\" + \"a\".repeat(999) + \"$\"` (1001 units) passes validate and lint with zero diagnostics, and the reader refuses it at `/methods/0/result/schema/pattern` under P2 (verified 2026-12-03). Positive controls pass validate, lint (zero diagnostics) and the reader (verified 2026-12-03): `^\\d+$`, `^\\p{L}+$`, `^a{1000}$`, `^(a{500}){2}$` and `^((a{1000}){0,0}b){2}$` as result-schema patterns; and, each as a result-schema pattern and as a patternProperties key, `^((a{1000}){0}b){2}$` (F-TASK-01-9; the reader at 664ce295 refused it, and refuses `^((a{1000}){0,0}b){2}$` too), `\"^\" + \"a\".repeat(998) + \"$\"` (1000 units), `\"(a\".repeat(250) + \")+\".repeat(250)` (1000 units, the tallest tree) and `\"(?:\" + \"a\".repeat(990) + \"){1000}\"` (1000 units, the largest program). Every error names the JSON pointer. Checks re-run on the resolved document. Differential test, over the pinned corpus: every negative-cases.json case that validate or lint fails, the reader refuses too, except `paramStructure-either` and the three ac4-validate-only cases, which it accepts; and every positive control passes all three. AC-4 does not claim Go regexp parity beyond P1-P5. Stop rules, in both directions. A pattern that passes P1-P5 and fails validate is not an AC-4 failure; nested repeats are the known class, and validate owns them. A pattern that validate accepts and the reader refuses is an AC-4 failure only when it is a pinned positive control or when the refusal counts repeats across nesting levels. Others are allowed when a P1-P5 rule as written explains them (P2's cap; `^a{01001}$`, which Go reads as literal text and JS as 1001 repeats). If no rule explains one, report it as a finding for a later corpus case; do not chase it in this task."
  },
  {
   "id": "AC-5",
   "verify": "bun test packages/rex-codegen/test/openrpc-contract.test.ts -t \"AC-5\"",
   "test_tier": "integration",
   "verification_service": "AGENTS.md read as a real file by openrpc-contract.test.ts",
   "scenario": {
    "id": "TASK-01.AC-5",
    "test_tier": "integration",
    "verification_service": "AGENTS.md read as a real file by openrpc-contract.test.ts",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)",
      "a pinned table cell is changed (the -32700 executed cell set to yes, or the removed \"unless\" clause restored)"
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/openrpc-contract.test.ts -t \"AC-5\"` against AGENTS.md read as a real file by openrpc-contract.test.ts",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "AGENTS.md has one section 'Module CLI contract' with the framing rules as T6 AC3 states them and an 11-row table with columns code | name | when | executed | Lua error.",
        "The -32600 when cell ends \"Reply id is null.\" and neither that row nor the framing rules contain \"unless\".",
        "Every row's name, executed and Lua error cells equal the pinned values, e.g. `-32098` -> `unknown_outcome`, `unknown`, `unknown_outcome (retryable=false)`.",
        "Each of the 3 cell mutations (-32700 executed set to yes; -32098 retryable=false changed to retryable=true; the \"unless\" clause re-added) makes the AC-5 test exit 1.",
        "`bun test packages/rex-codegen/test/openrpc-contract.test.ts -t \"AC-5\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "a table test that still passes after a pinned cell is changed (0 surviving mutations)"
       ]
      }
     }
    ]
   },
   "text": "The contract is written into AGENTS.md before any CLI exists: one section 'Module CLI contract'. It lists the framing rules exactly as T6 AC3 states them, and one markdown table with columns code | name | when | executed | Lua error whose rows equal this plan's error_code_table, with one precedence fixed here: every -32700 and every -32600 reply carries id null, even when the request's own id was valid (id 7 with jsonrpc \"1.0\" -> -32600 with id null). T6 AC3 states that rule for the runtime T6 builds, and TASK-02's response check accepts id null with -32700 or -32600. So the error_code_table clause \"Reply id null unless the one request's id was valid\" is not copied: the -32600 when cell ends \"Reply id is null.\" and neither that row nor the framing rules contain \"unless\". One line above the table defines the executed column: no = nothing was sent; yes = the service received the request and answered; unknown = it may have been received and no trustworthy answer came back. Every cell check below removes backticks and collapses whitespace first. The name, executed and Lua error cells are pinned (code -> name, executed, Lua error): `-32700` -> `parse_error`, `no`, `rpc_error`; `-32600` -> `invalid_request`, `no`, `rpc_error`; `-32601` -> `method_not_found`, `no`, `rpc_error`; `-32602` -> `invalid_params`, `no`, `rpc_error`; `-32603` -> `internal_error`, `no`, `rpc_error`; `-32090` -> `unavailable`, `state-changing: no; read-only: unknown`, `service_unavailable (retryable=true)`; `-32091` -> `invalid_response`, `yes (read-only)`, `invalid_response`; `-32092` -> `config_refused`, `no`, `config_refused`; `-32097` -> `hook_failed`, `yes`, `hook_failed (retryable=false)`; `-32098` -> `unknown_outcome`, `unknown`, `unknown_outcome (retryable=false)`; `400-599` -> `http_status`, `yes`, `rpc_error (rpc_code, status)`. A test in openrpc-contract.test.ts parses that table and asserts: codes are unique; there are exactly 5 standard codes; the CLI-owned codes are exactly -32090, -32091, -32092, -32097 and -32098, all inside the JSON-RPC server range -32099..-32000 and disjoint from 400..599; every row's name, executed and Lua error cells equal the pinned values; the -32700 and -32600 when cells contain \"Reply id is null.\"; \"unless\" appears in neither the -32600 row nor the framing rules. Negative controls, each run once and logged: setting the -32700 executed cell to yes, changing -32098's retryable=false to retryable=true, and appending \"unless the one request's id was valid\" to the -32600 when cell each make the AC-5 test fail. (The check against the installed @trpc/server is in T6, the package that depends on it.) module-protocol.ts holds the clever-girl-module/v1 request and response as closed Zod schemas, with services[] covering one-service unbundled and N-service bundled output."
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

Per the Supreme Rule: this task is complete only when every AC is verified against the REAL service its row names — real child processes, a real isolated Rex server, real loopback servers, real linter binaries, real filesystem checks. A criterion whose proof is a stub, a skip, or a mocked service is not met. Attach one proof row per AC (command verbatim, exit code, RED and GREEN artifact paths, the line showing the real service was hit). Every RED and GREEN log records, before the command, `git rev-parse HEAD`, `git status --porcelain` and `bun --version`, and after it `EXIT_CODE=<n>`. A GREEN log runs on the clean commit under review: its HEAD is that commit and its `git status --porcelain` output is empty. The AC-1 GREEN log carries the complete `bun test` summary. The three AC-5 mutation runs, the AC-2 reserved-prefix mutation run, the two AC-4 mutation runs (nested-repeat check restored; single-repeat cap removed) and the AC-2 RED (linter ran, exit 1) are kept as their own logs.

## Agent instructions

1. Start from the reviewed candidate 664ce295. If `git cat-file -t 664ce29583f65fe205191f0825395ad1d0ecea6a` prints `commit`, check out the 16 `> Files:` paths from it. Its five frozen checks and all 78 tests passed, and review cycle-5 passed AC-1, AC-2, AC-3 and AC-5 there and closed F-TASK-01-8. Change only what the ask-3 amendment names: `validateDraft07Pattern` in src/openrpc.ts, openrpc/fixtures/negative-cases.json and the AC-4 tests in openrpc-contract.test.ts. If 664ce295 is not reachable, stop and report it as a blocker: the F-TASK-01-8 own-key fix exists only there.
2. Take AC-4's RED on 664ce295 before you edit src/openrpc.ts, with the identity lines from `## Verification posture`. It must fail because the reader refuses the new positive controls (`^((a{1000}){0}b){2}$` in both positions, `^((a{1000}){0,0}b){2}$`) and the three ac4-validate-only cases. AC-1, AC-2, AC-3 and AC-5 keep their verified RED logs from earlier cycles (implementer-cycle-2/red/); every GREEN log is fresh, on the clean commit under review.
3. In `validateDraft07Pattern`, delete the nested-repeat product check (the issue whose message starts "Nested repeat factor") and the per-group repeat bookkeeping that only feeds it: `groupStack`, `topFrame` and every `maxRepeat` or `lastAtomRepeat` update. Keep P1, P2, P3, P4 and the single-count check (`{n}`, `{n,}` or `{n,m}` with n or m above 1000) as they are. Add no other repeat arithmetic. After the stack is gone, confirm that the `(` handling still finds lookaround, named groups and bad group names.
4. In negative-cases.json, move `re2-nested-repeat-over-1000` to group `ac4-validate-only`, set its readerExpects to `accept`, and say in its description that validate owns it. Add `re2-nested-repeat-triple-over-1000` (`^((a{10}){10}){11}$`) and `re2-nested-repeat-zero-unbounded-over-1000` (`^((a{1000}){0,}b){2}$`) beside it, built like it: result-schema pattern, owner validate, expectedValidateExit 1, expectedLintExit 0, expectedPointer `/methods/0/result/schema/pattern`. Probe each new case and each new positive control with the real linter before you add it. If 0.0.30 disagrees with a case named in AC-4, stop and report it. Do not drop it.
5. In openrpc-contract.test.ts: widen `ValidateFailureCase.readerExpects` to `"reject" | "accept"`. In the RE2 test, drop `re2-nested-repeat-over-1000` from the expected ids (19 remain) and `^((a{10}){10}){11}$` from the sibling list. Add one AC-4 test that pins the three ac4-validate-only ids and asserts, for each, validate exit 1, lint exit 0 with 0 diagnostics, and reader accept. In the differential test, accept exactly `paramStructure-either` and the three ac4-validate-only ids, and refuse every other case at its pointer. Add the new positive controls to the accept test's result-schema and patternProperties lists. Give each new linter-spawning test a 60_000 ms timeout.
6. Log the two AC-4 mutations, each once, on a scratch change you revert: restoring the 664ce295 nested-repeat check makes the AC-4 test exit 1, and removing the single-count cap makes it exit 1.
7. Check patterns with P1-P5 and nothing more. If you find a pattern that passes P1-P5 and fails validate, or one that validate accepts and P1-P5 refuse, list it under `findings` in your report. Do not chase it in this task.
8. Leave every other file as 664ce295 has it: package.json, bun.lock, the rex-codegen package.json, tsconfig.json and index.ts, module-protocol.ts, model.ts, openrpc/rules.yml, the three document fixtures, config-security.test.ts and AGENTS.md. Do not edit TASK-06 or any task file.
9. Run the linter as `./node_modules/.bin/openrpc-linter` everywhere. Never rely on PATH, and never skip a linter test when the binary is missing: fail it.
10. Run the AC-2 mutation on a scratch copy of openrpc/rules.yml, and the three AC-5 mutations on a scratch copy of AGENTS.md, or restore each file after each run. The committed files are the unmutated contract.

## Reading list

1. `packages/rex-codegen/src/openrpc.ts` at 664ce295, lines 937-1164 (`validateDraft07Pattern`) [PRIMARY PATTERN]: the group stack at 958-962, its updates at 990, 1028, 1036, 1099-1113 and 1162, and the single-count and nested-product checks at 1115-1156. The single-count check stays; the rest goes.
2. `packages/rex-codegen/test/openrpc-contract.test.ts` at 664ce295: lines 103-113 (`ValidateFailureCase`), 478-556 (the AC-4 accept test, where the new positive controls go), 697-776 (the RE2 test and its siblings) and 1099-1132 (the differential test).
3. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-01/cycle-5.verdict.json`: F-TASK-01-9. The reviewer's probe is `evidence/reviewer-cycle-5-r0/p5-zero-repeat.log` in the TASK-01 worktree.
4. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-01/triage-3.json` and `owner-answer-q-01-02.json` beside it: why the nested-repeat check is dropped, not specified.
5. `$(go env GOROOT)/src/regexp/syntax/parse.go`, lines 82-124 and 259-290 (the height and size limits behind P2) and 443-475 (`repeatIsValid`, the nested-repeat check that validate keeps), when Go is installed.
6. The binding scope's T1 (path on the `> Scope:` line), read together with `## Amendments`.

## Coding standards

- Zod objects are closed (`.strict()`): no `.passthrough()`, and no catch-all record where the spec names the keys.
- Every reader issue carries an RFC 6901 pointer to the offending keyword or key.
- rules.yml patterns stay RE2-safe: no lookaround.
- Tests run the real linter binary and read real files; no mocked linter output.
- Pattern checks are P1-P5 only: no further emulation of Go's regexp parser, and no repeat arithmetic across nesting levels.
- Minimum diff over 664ce295; Biome 2.6.9 clean.

## Amendments

### 2026-12-03: refine after three attempts (ask-1, attempts_due:TASK-01:start)

Authorized by the attempts_due decision `attempts_due:TASK-01:start` (ask ask-1, outcome revise; triage route contract, target AC-5). The three attempts: implementer 9a7a8c3d-2b83-4b0c-908a-af57e47eac56 (captured RED logs, then died to a platform 404); implementer cb510ddb-016c-48f2-bf0e-86b51e4a925f (commit 547fa9e4, all 16 files); review cycle cb510ddb-016c-48f2-bf0e-86b51e4a925f:cycle-1 (NEEDS_FIXES: F-TASK-01-1..6 and U-TASK-01-1).

**Choice: refine.** All five frozen checks and all 75 tests passed at 547fa9e4, so no seam separates landed code from failing code. The contract failed: AC-5 demanded two texts that disagree, two verify commands did not match their criteria, and AC-4 left one keyword and the value shapes unstated. A split would put the fixes in a second task that writes the same files, while TASK-02, TASK-05 and TASK-06 depend on all of TASK-01.

What changed, finding by finding:

- **AC-5, reply id (F-TASK-01-3).** Every -32700 and -32600 reply carries id null. T6 AC3 states that rule for the runtime T6 builds, and TASK-02's response check accepts it. The binding error_code_table's clause "Reply id null unless the one request's id was valid" contradicts T6 AC3 and is not copied. The runtime behaviour for a valid id with a bad request (id 7 with jsonrpc "1.0") belongs to T6, whose AC3 already requires id null; TASK-01 has no CLI to run it against. Owner follow-up: correct that clause in the binding scope (/kb-improvement-plan) so the two sources agree upstream.
- **AC-5, table oracle (F-TASK-01-4, U-TASK-01-1).** The name, executed and Lua error cells are pinned, the executed column is defined, and three cell mutations must fail the test. -32090's executed cell becomes `state-changing: no; read-only: unknown`. At 547fa9e4 it read "no (read-only may have been sent)", which says both no and maybe.
- **AC-4, definitions (F-TASK-01-2).** `definitions` is now named and refused like $defs. The reviewer suggested accepting it. Refusing keeps one home for reusable schemas (components.schemas), matches T5's hoist, and is what 547fa9e4 already does.
- **AC-4, value shapes (F-TASK-01-1).** A 2026-12-03 probe against 0.0.30 found 24 values that validate rejects and the 547fa9e4 reader accepts, not only uniqueItems. All 24 are named, with the pattern rule: validate compiles patterns with Go RE2, which rejects lookahead, lookbehind, backreferences and possessive quantifiers.
- **AC-1, verify (F-TASK-01-5).** The verify now runs `bun test`, as the criterion text always required.
- **AC-2, verify and RED (F-TASK-01-6).** The linter runs by path. The RED starts from the new fixture `linter_installed` and must show the linter itself failing. The verify adds the AC-2 test, because the bare CLI exits 0 on warnings.
- **Evidence identity (F-TASK-01-5).** `## Verification posture` now requires every RED and GREEN log to record the commit and a clean tree.

Not changed: AC-3, the 16 write paths, the dependencies and the gate. Note for the orchestrator: SPRINT.md gate step 1 runs bare `openrpc-linter`, which is not on PATH after `bun install`; whoever runs the gate needs `./node_modules/.bin/openrpc-linter`. It is left unchanged here because the gate is locked and SPRINT.md is outside this ask.

### 2026-12-03: refine after three more attempts (ask-2, attempts_due:TASK-01:2026-12-03T08:48:45.754816Z)

Authorized by the attempts_due decision `attempts_due:TASK-01:2026-12-03T08:48:45.754816Z` (ask ask-2, outcome revise; triage route contract, target TASK-01 AC-4). The three attempts ran against the ask-1 contract: implementer 477228e4-afee-4c35-bfd3-5f7736ddd38e (commit cb40a569, all 16 files); review cycle 477228e4-afee-4c35-bfd3-5f7736ddd38e:cycle-2 (NEEDS_FIXES: F-TASK-01-7, validate rejects `^a{1001}$` and `^\p{Letter}+$` and the reader accepted them); review cycle 477228e4-afee-4c35-bfd3-5f7736ddd38e:cycle-3 on remediation ab00f9f3 (NEEDS_FIXES: F-TASK-01-7 still open on 999 nested captures around `a+`; U-TASK-01-2 open on AC-2).

**Choice: refine.** All five frozen checks and all 77 tests passed at ab00f9f3, and review passed AC-1, AC-3 and AC-5 there. No seam separates landed code from failing code: the AC-2 and AC-4 fixes go in the same three files as the passing work. The contract failed, not the code. Ask-1's AC-4 asked for two things at once: a fixed pattern rule, and refusal of every value validate rejects, with no bound. Go's regexp parser has internal limits (tree height 1000, program size), each review found a new one, and no TypeScript reader can finish that clause. A split's remainder would be "match Go's parser", which this refine drops rather than defers.

What changed:

- **AC-4, patterns (F-TASK-01-7).** The pattern contract is now five rules, P1-P5, and nothing else. P1, P3, P4 and P5 are what ab00f9f3 already enforces (0 disagreements across its 87-pattern probe). P2 is new: a 1000-unit length cap. It keeps every pattern under Go's height and size limits without modelling them (rationale in AC-4), and it replaces the group-depth check. Probed on 0.0.30 on 2026-12-03: the tallest and largest 1000-unit forms pass validate, every cycle-3 height trigger is 1999 or 2000 units long, and those triggers join the corpus. One 1001-unit reader-only case and three 1000-unit positive controls pin the boundary.
- **AC-4, value shapes and differential test.** Value shapes are bounded by the Draft-07 meta-schema, which is a finite spec. A 2026-12-03 probe of 25 more non-pattern shapes (minLength -1, multipleOf 0, type "strin", oneOf [] and others) found that the ab00f9f3 reader already agrees with validate on all of them. The differential test runs over the pinned corpus, as the binding scope's T1 states it. The reader may stay stricter than validate: for example, it refuses `^a{01001}$`, which Go reads as text and JS as 1001 repeats.
- **AC-2, reserved prefix (U-TASK-01-2).** The AC-2 test now lints an `rpc.bind` copy of Identity and expects one rex-method-contract error, and the `^different\\.` mutation must fail it. Before this change, only AC-3 caught a broken reserved-prefix rule.

Not changed: AC-1, AC-3, AC-5, every verify command, the 16 write paths, the dependencies and the gate. The ask-1 note about SPRINT.md gate step 1 (bare `openrpc-linter` is not on PATH) still stands.

### 2026-12-03: refine after three more attempts (ask-3, attempts_due:TASK-01:2026-12-03T15:29:07.655445Z, owner answer q-01-02)

Authorized by the attempts_due decision `attempts_due:TASK-01:2026-12-03T15:29:07.655445Z` (ask ask-3, outcome revise; triage route contract, target TASK-01 AC-4) and by the owner's answer to q-01-02. That answer allowed this third rewrite and chose its direction: "Allow one more rewrite of the first task's contract, dropping the reader's nested-repeat check" (option 1). The three attempts ran against the ask-2 contract: implementer 43f752a3-5306-4f00-a3b8-7d0ce8e6ad32 (commit 59431311); review cycle 43f752a3-5306-4f00-a3b8-7d0ce8e6ad32:cycle-4 (NEEDS_FIXES: F-TASK-01-8, own `__proto__` keys dropped); review cycle 43f752a3-5306-4f00-a3b8-7d0ce8e6ad32:cycle-5 on remediation 664ce295 (NEEDS_FIXES: F-TASK-01-9, the reader refuses the valid pattern `^((a{1000}){0}b){2}$` as nested repeat factor 2000).

**Choice: refine.** All five frozen checks and all 78 tests passed at 664ce295. Review passed AC-1, AC-2, AC-3 and AC-5 there and closed F-TASK-01-8. The one open finding sits in the same function as passing work, so no seam splits it off. The requirement failed, not the code: P5 asked the reader to multiply nested repeat counts as Go does, without saying how `{0}` and `{0,}` count, and each review of hand-written Go emulation found a new edge case. The owner chose to drop that rule rather than specify it.

What changed:

- **AC-4, P5 (F-TASK-01-9).** P5 now caps a single repeat count at 1000 and does nothing else. The reader no longer multiplies counts across nesting levels. Nested repeats with a product above 1000 belong to validate, which refuses them. Validate runs on the fixtures and the corpus in the AC-2, AC-3 and AC-4 tests; in CI, where `.github/workflows/ci.yml:66` runs `bun test` (checked 2026-12-03, which settles the point q-01-02 left open); and on every module document in TASK-04 and TASK-05 AC-7. Correction: ask-2's AC-4 text also named the sprint gate, and q-01-02 repeated it. Gate step 1 runs `lint` only, and lint exits 0 on nested repeats (`^(a{501}){2}$`, verified 2026-12-03), so the gate does not catch them. The owner accepted the trade-off: the reader alone no longer refuses `^(a{501}){2}$`, and a module author gets that error from validate.
- **AC-4, corpus.** `re2-nested-repeat-over-1000` moves from ac4-re2-regex (now 19 cases) to the new group ac4-validate-only, with readerExpects `accept`. Two cases join it: `^((a{10}){10}){11}$`, until now an inline reader-refusal sibling, and `^((a{1000}){0,}b){2}$`, the unbounded-zero form triage-3 pinned. New positive controls: `^((a{1000}){0}b){2}$` in both positions and `^((a{1000}){0,0}b){2}$`. All were probed on 0.0.30 on 2026-12-03 in both positions. A copy of the 664ce295 reader with only the nested check removed changes its answer on exactly one of the 99 corpus cases (re2-nested-repeat-over-1000), and accepts every new control.
- **AC-4, stop rules.** Both directions are now bounded. A false accept stays a finding, as in ask-2. A false reject fails AC-4 only for a pinned positive control, or for a refusal that counts repeats across nesting levels; any other is a finding. This ends the open-ended edge-case hunt that triage-3 named.
- **AC-4, negative controls.** Two mutations join: restoring the nested-repeat check and removing the single-repeat cap must each fail the AC-4 test.

Not changed: AC-1, AC-2, AC-3, AC-5, every verify command, the 16 write paths, the dependencies and the gate. No case leaves the corpus, and only `re2-nested-repeat-over-1000` changes its reader expectation, as the owner's answer directs. A later task may add a nested-repeat check back to the reader (the owner's note on q-01-02); none is scheduled here. The ask-1 note about SPRINT.md gate step 1 (bare `openrpc-linter` is not on PATH) still stands.

## Handoff

```json
{
  "task": "TASK-01",
  "commit_sha": "42d4dd7f9b72b3670967739101192c42c5512d19",
  "done": "Implemented the ask-3 AC-4 refinement (resolving F-TASK-01-9) on top of reviewed candidate 664ce295 and verified all five ACs and all six negative-control mutations on clean commit 42d4dd7f9b72b3670967739101192c42c5512d19. In packages/rex-codegen/src/openrpc.ts, removed the nested-repeat product check and per-group repeat bookkeeping (groupStack, topFrame, maxRepeat, lastAtomRepeat) from validateDraft07Pattern while preserving P1-P5 (JS Unicode compilation, 1000-unit length cap, RE2 forbidden constructs and named-group check, 37-entry RE2/JS Unicode category allowlist, and single repeat count cap at 1000). In openrpc/fixtures/negative-cases.json, moved re2-nested-repeat-over-1000 (^(a{501}){2}$) from ac4-re2-regex to the new validate-owned ac4-validate-only group with readerExpects \"accept\" and added re2-nested-repeat-triple-over-1000 (^((a{10}){10}){11}$) and re2-nested-repeat-zero-unbounded-over-1000 (^((a{1000}){0,}b){2}$) beside it after probing every new case and positive control against @open-rpc/openrpc-linter 0.0.30. In packages/rex-codegen/test/openrpc-contract.test.ts, widened ValidateFailureCase.readerExpects to \"reject\" | \"accept\", added the zero-repeat positive controls (^((a{1000}){0}b){2}$ in result-schema pattern and patternProperties, ^((a{1000}){0,0}b){2}$ in result-schema pattern), trimmed ac4-re2-regex to 19 cases + 4 siblings, added a dedicated 60s-timeout ac4-validate-only test verifying validate=1, lint=0 (0 diagnostics), and reader accept on all 3 nested-repeat cases, and updated the 67-case differential test to accept exactly paramStructure-either and the 3 ac4-validate-only ids. All five gates exited 0 deterministically across two consecutive runs on clean commit 42d4dd7f9b72b3670967739101192c42c5512d19 (Bun 1.4.2, Biome 2.6.9 Checked 37 files with 0 fixes/0 warnings, tsc exit 0 on both workspaces, 79 pass / 0 fail with 3191 expect() calls across 5 files, scripts/check-workflows.sh exit 0 with 10 ok checks, @open-rpc/openrpc-linter 0.0.30).",
  "deviations": [
    "Per ask-3 Agent instructions #1, #2, and #8, unchanged files from reviewed candidate 664ce295 (package.json, bun.lock, packages/rex-codegen/{package.json,tsconfig.json,src/index.ts,src/module-protocol.ts,src/model.ts}, openrpc/rules.yml, the three document fixtures, packages/action-network-client-generator/test/config-security.test.ts, and AGENTS.md) remain unmodified; AC-1, AC-2 (linter_installed baseline), AC-3, and AC-5 retain their verified start-state RED logs at implementer-cycle-2/red/ac-{1,2,3,5}.log, while AC-4 has a fresh cycle-6 RED log (implementer-cycle-6/red/ac-4.log) captured on 664ce295's unmodified src/openrpc.ts before editing it, and all five GREEN logs plus all six negative-control mutation logs were freshly captured on clean commit 42d4dd7f9b72b3670967739101192c42c5512d19 under implementer-cycle-6/."
  ],
  "concerns": [],
  "findings": [
    "Removing groupStack, topFrame, and the nested-repeat product check in packages/rex-codegen/src/openrpc.ts:958-1114 changed the strict reader's decision only on the nested-repeat cases (re2-nested-repeat-over-1000, re2-nested-repeat-triple-over-1000, re2-nested-repeat-zero-unbounded-over-1000) and the zero-repeat positive controls (^((a{1000}){0}b){2}$ in both positions and ^((a{1000}){0,0}b){2}$), leaving every other P1-P5, value-shape, and own-__proto__ check unchanged across all 101 corpus cases.",
    "All six negative-control mutations on clean commit 42d4dd7f9b72b3670967739101192c42c5512d19 exited 1 on their targeted assertions before restoring the worktree: implementer-cycle-6/red/ac-2-mutation-reserved-prefix.log (openrpc/rules.yml ^rpc\\. -> ^different\\.), implementer-cycle-6/red/ac-4-mutation-nested-repeat-restored.log (664ce295 nested-repeat check restored in src/openrpc.ts), implementer-cycle-6/red/ac-4-mutation-single-repeat-cap-removed.log (single-repeat RE2_MAX_REPEAT cap removed in src/openrpc.ts), implementer-cycle-6/red/ac-5-mutation-1-executed-yes.log (-32700 executed no -> yes), implementer-cycle-6/red/ac-5-mutation-2-retryable-true.log (-32098 retryable=false -> retryable=true), and implementer-cycle-6/red/ac-5-mutation-3-unless.log (-32600 unless clause restored).",
    "The role prompt's Rosetta doc paths under ~/.rosetta/share/brain/.rosetta/docs/open-rpc/ remain absent on disk (consistent with cycle-5); all contract verification ran directly against the real pinned ./node_modules/.bin/openrpc-linter (0.0.30) binary and TASK-01.md."
  ],
  "scope_impact": [],
  "feedback": []
}
```
