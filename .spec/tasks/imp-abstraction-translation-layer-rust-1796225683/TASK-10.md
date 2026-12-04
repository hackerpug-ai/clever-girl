# TASK-10: Check multipleOf exactly and close the list of Ajv overrides in conformance --calls

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: feature
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-02 (needs its landed conformance code, which this task changes)
> Files: packages/rex-codegen/src/conformance.ts, packages/rex-codegen/test/conformance.test.ts
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts, chunk T2: the remainder of TASK-02's ask-14 split)

## Context

TASK-02 built the conformance command, packages/rex-codegen/src/conformance.ts. With `--calls`, it sends product calls to a module CLI and checks each successful reply against the method's result schema. The check is Ajv 8.20.0 in Draft-07 mode, with three overrides that TASK-02 pinned on top of it:

- The reply is checked as a copy with no inherited members, so a name such as `constructor` counts only when the JSON holds it.
- const, enum and uniqueItems compare values with an own-property deep equality.
- A literal `"__proto__"` key in a schema is rewritten before compiling, because Ajv drops that key.

The defect: Ajv checks multipleOf with floating-point division. It computes data / multipleOf and asks whether the answer is a whole number. Binary floating point cannot hold 0.1 or 0.3 exactly, so Ajv gets three kinds of case wrong:

| Reply | multipleOf | Draft-07 answer | Ajv 8.20.0 today | Why Ajv is wrong |
|---|---|---|---|---|
| 0.3 | 0.1 | pass (0.3 is 3 x 0.1) | fail | 0.3 / 0.1 is 2.9999999999999996 in floating point |
| 1e21 | 1 | pass | fail | Ajv tests `res !== parseInt(res)`, and parseInt reads "1e+21" as 1 |
| 1e17 | 3 | fail (10^17 leaves remainder 1) | pass | 1e17 / 3 rounds to a whole floating-point number |

Review cycle 5 found the first row as F-TASK-02-12. Ajv's own `multipleOfPrecision` option only adds a tolerance, so it still passes the third row.

The fix: replace Ajv's multipleOf keyword, the same way TASK-02 replaced const, enum and uniqueItems. The new check turns each number into an exact decimal (0.3 becomes 3 x 10^-1, 0.1 becomes 1 x 10^-1) and divides whole numbers with BigInt, so no rounding happens.

The stop rule: TASK-02 reached its attempt limit three times. One cause was a contract that pinned stock Ajv and also promised exact Draft-07 behavior, so each review found one more place where Ajv differs from Draft-07. This task writes the list down: Ajv 8.20.0 with three options, plus four overrides, and nothing else. Anywhere else that Ajv's answer differs from Draft-07 is accepted for this sprint and is not a finding against this task.

Why this task exists: TASK-02 reached its attempt limit with F-TASK-02-12 open. The owner allowed a split in q-01-06 (option 1: "Allow a third rewrite of the plugin task, splitting out the number-checking fix"). ask-14 narrowed TASK-02's AC-8 so it could land, and named this remainder:

> remainder of split: exact decimal-aware multipleOf (0.3 passes and 0.31 fails under multipleOf 0.1, 1e21 passes under multipleOf 1, 1e17 fails under multipleOf 3) plus a stop rule bounding --calls result validation to Ajv 8.20.0 Draft-07 semantics and a closed list of pinned overrides (own-member JSON with own-property const, enum and uniqueItems, literal __proto__ preservation, and decimal-aware multipleOf), in packages/rex-codegen/src/conformance.ts and packages/rex-codegen/test/conformance.test.ts.

TASK-02 has landed and recorded its completion at 2deaf91. Its AC-8 says "the task split from this one by ask-14 owns exact multipleOf and the closed list of overrides". This is that task.

For the pinned decisions D1-D19 and T2's full text, read the binding scope named on the `> Scope:` line. That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: multipleOf is checked exactly. conformance.ts replaces Ajv's multipleOf keyword through ajv.removeKeyword("multipleOf") and ajv.addKeyword inside createDraft07Ajv(), as it already does for const, enum and uniqueItems. The new check reads the reply's number and the schema's multipleOf each as the exact decimal of its shortest round-trip form, the digits Number.prototype.toString prints (0.3 is 3/10, 1e21 is 10^21, 1e17 is 10^17), and passes only when the first divided by the second is a whole number, computed in BigInt integers: no floating-point division, no tolerance, and no Ajv multipleOfPrecision option. A failing number keeps Ajv's own message, so the call's detail reads `result failed schema validation: <instancePath>: must be multiple of <multipleOf> (multipleOf)` and copies no value from the reply. The test runs fixture-cli's preflight.check through --calls, which echoes x back under result.received, with x's result schema {"type":"number","multipleOf":<d>}, one --report per divisor: under 0.1, 0.3, 0.7, -0.3 and 0 pass and 0.31 fails; under 1, 1e21 and 3 pass and 2.5 fails; under 3, 9e15 passes and 1e17 fails; under 0.01, 1.15 passes and 0.115 fails; under 1e-7, 3e-7 passes and 1.5e-7 fails; and with x's schema {"$ref":"#/components/schemas/Tenth"} and Tenth {"type":"number","multipleOf":0.1}, 0.3 passes and 0.31 fails. Each of these six runs records all 21 probes and every call, and exits 1 because one call fails. A run whose only call is 0.3 under 0.1 exits 0 with ok true.
- [ ] AC-2: The overrides are a closed list, and a stop rule bounds what --calls promises. --calls result validation is Ajv 8.20.0's Draft-07 class, imported from "ajv" (not ajv/dist/2019 or ajv/dist/2020), built once per run as `new Ajv({ strict: false, validateFormats: false, allErrors: true })` with no other option, plus exactly four pinned overrides: (1) own-member JSON: the reply is validated as a null-prototype copy of the decoded JSON, so an inherited name such as constructor never satisfies required, properties or dependencies; (2) const, enum and uniqueItems compare with an own-property deep equality; (3) a literal "__proto__" key under properties, patternProperties or dependencies, in the result schema or components.schemas, is rewritten before compiling into an equivalent form Ajv keeps; (4) multipleOf is checked on exact decimals (AC-1). conformance.ts calls ajv.removeKeyword and ajv.addKeyword for const, enum, uniqueItems and multipleOf, and for no other keyword. Stop rule: every other keyword T1's reader admits is checked as Ajv 8.20.0 checks it with these options and overrides. Where that answer differs from Draft-07, the difference is this sprint's accepted behavior, not a defect of this task or of TASK-02: a review finding about it is out of scope here, and a fifth override needs a new owner-authorized task that adds it to this list. TASK-02's refusal of a ref holding '%' (ask-18) is not an override, because Ajv never sees that schema, and stays as TASK-02 landed it. The test checks the list two ways. It reads conformance.ts and finds `ajv.removeKeyword("<name>")` and `ajv.addKeyword({ keyword: "<name>"` for exactly const, enum, multipleOf and uniqueItems, `new Ajv(` exactly once with exactly those three options, no multipleOfPrecision, and no ajv/dist/2019 or ajv/dist/2020 import, and it reads package.json's ajv dependency as "8.20.0". Then it runs one --calls document through fixture-cli's preflight.check whose result schema uses all four overrides at once: obj requires x and constructor, x has multipleOf 0.1, pair has const {"k":"v"}, tags has uniqueItems true, and "__proto__" has type integer. The reply obj {"x":0.3,"constructor":1,"pair":{"k":"v"},"tags":[{"a":1},{"a":2}],"__proto__":7} passes. Replies that omit constructor, send pair {"k":"w"}, repeat {"a":1} in tags, send "__proto__":"text", or send x 0.31 each fail, their details naming constructor, /received/obj/pair, /received/obj/tags, /received/obj/__proto__ and /received/obj/x in turn.
- [ ] AC-3: Nothing else changes. Every existing test in packages/rex-codegen/test/conformance.test.ts passes unchanged: TASK-02's AC-7 framing, misbehave and missing-executable tests, and its AC-8 Draft-07, own-member, __proto__, canary and '%' ref tests. conformance.test.ts only gains the TASK-10 tests: `git diff --numstat 2deaf91 -- packages/rex-codegen/test/conformance.test.ts` reports 0 deleted lines. No document under openrpc/fixtures/ uses multipleOf, so gate step 2, `bun packages/rex-codegen/src/conformance.ts --document openrpc/fixtures/identity.openrpc.json -- bun packages/rex-codegen/test/fixtures/fixture-cli.ts`, still exits 0 with probes 21/21. The report's shape, the probes, the exit codes, the schema_error path and every line of conformance.ts outside createDraft07Ajv(), its import line and its new helpers stay as TASK-02 landed them.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | multipleOf is checked on exact decimals: 0.3 passes and 0.31 fails under 0.1, 1e21 passes under 1, and 1e17 fails under 3. | AC-1 | `bun test packages/rex-codegen/test/conformance.test.ts -t "TASK-10 AC-1"` | [ ] TRUE [ ] FALSE |
| 2 | conformance.ts replaces exactly four Ajv keywords and passes exactly three Ajv options, and the four pinned overrides hold together in one result schema. | AC-2 | `bun test packages/rex-codegen/test/conformance.test.ts -t "TASK-10 AC-2"` | [ ] TRUE [ ] FALSE |
| 3 | Nothing else changes: conformance.test.ts passes with 0 fail and only gains lines, and gate step 2 still exits 0. | AC-3 | `bun test packages/rex-codegen/test/conformance.test.ts` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-10",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "The trunk after TASK-02 landed (446c9a1; completion recorded at 2deaf91). conformance.ts builds one Ajv 8.20.0 Draft-07 instance with three overrides (const, enum and uniqueItems replaced; the reply copied to null-prototype objects; a literal __proto__ key rewritten) and keeps Ajv's stock multipleOf. Through --calls with fixture-cli's preflight.check echoing x, 0.3 under multipleOf 0.1 fails with `must be multiple of 0.1`, 1e21 under multipleOf 1 fails, and 1e17 under multipleOf 3 passes (review cycle 5's F-TASK-02-12; TASK-02/evidence/reviewer-cycle-5-r0/draft07-multiple-of.log). No TASK-10 test exists.",
   "seed_method": "cli",
   "records": [
    "`grep -c 'ajv.removeKeyword(' packages/rex-codegen/src/conformance.ts` prints 3",
    "`grep -c 'multipleOf' packages/rex-codegen/src/conformance.ts` prints 0 (exit 1)",
    "`grep -c 'TASK-10 AC-' packages/rex-codegen/test/conformance.test.ts` prints 0 (exit 1)"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/rex-codegen/src/conformance.ts",
   "packages/rex-codegen/test/conformance.test.ts"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "bun test packages/rex-codegen/test/conformance.test.ts -t \"TASK-10 AC-1\"",
   "test_tier": "integration",
   "verification_service": "fixture-cli.ts as a real child process, driven by conformance.ts --calls (a real child process) with Ajv 8.20.0 and the multipleOf override validating its replies",
   "scenario": {
    "id": "TASK-10.AC-1",
    "test_tier": "integration",
    "verification_service": "fixture-cli.ts as a real child process, driven by conformance.ts --calls (a real child process) with Ajv 8.20.0 and the multipleOf override validating its replies",
    "negative_control": {
     "would_fail_if": [
      "the override is removed and Ajv's stock multipleOf runs: 0.3, 0.7 and -0.3 under 0.1 and 1e21 under 1 fail, and 1e17 under 3 passes",
      "exact decimals are omitted in favour of a tolerance (Ajv's `multipleOfPrecision` option, or a custom keyword comparing a floating-point quotient with its rounded value): 1e17 under 3 passes",
      "the keyword is replaced by a stub that always returns true (no-op): 0.31 under 0.1 passes"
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
        "add the `TASK-10 AC-1:` test under a new `TASK-10` describe at the end of conformance.test.ts and run `bun test packages/rex-codegen/test/conformance.test.ts -t \"TASK-10 AC-1\"` on the unchanged src; watch it fail with `must be multiple of 0.1` for 0.3",
        "replace the multipleOf keyword in createDraft07Ajv(), then run `bun test packages/rex-codegen/test/conformance.test.ts -t \"TASK-10 AC-1\"` with the real conformance.ts and fixture-cli.ts child processes",
        "on a throwaway copy of the candidate, use `new Ajv({ strict: false, validateFormats: false, allErrors: true, multipleOfPrecision: 9 })` in place of the override and run `bun test packages/rex-codegen/test/conformance.test.ts -t \"TASK-10 AC-1\"`: it exits 1 on 1e17 under 3; keep that log as the tolerance control and never commit the mutation",
        "run `bun test packages/rex-codegen/test/conformance.test.ts -t \"TASK-10 AC-1\"` a second time on the clean candidate and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "calls `x=0.3`, `x=0.7`, `x=-0.3` and `x=0` under multipleOf 0.1 each have ok `true` in their report",
        "call `x=1e+21` under multipleOf 1 has ok `true`, and call `x=100000000000000000` under multipleOf 3 has ok `false` with detail `result failed schema validation: /received/x: must be multiple of 3 (multipleOf)`",
        "call `x=0.31` under multipleOf 0.1 has ok `false`, outcome `result` and detail `result failed schema validation: /received/x: must be multiple of 0.1 (multipleOf)`, also when 0.1 sits in component `Tenth` reached by `$ref`",
        "each of the 6 mixed runs exits 1 with 21 probes and every call in its report, and the run whose only call is 0.3 under 0.1 exits 0 with ok `true`",
        "`bun test packages/rex-codegen/test/conformance.test.ts -t \"TASK-10 AC-1\"` exits 0 with 1 pass (written first as a failing check)"
       ],
       "must_not_observe": [
        "`must be multiple of 0.1` reported for 0.3 (the start state), or 1e17 under 3 reported ok `true`",
        "`multipleOfPrecision` in conformance.ts, or a floating-point quotient compared with its rounded value",
        "`grep -c 'TASK-10 AC-1' packages/rex-codegen/test/conformance.test.ts` still printing 0 (no test was added)"
       ]
      }
     }
    ]
   },
   "text": "multipleOf is checked exactly. conformance.ts replaces Ajv's multipleOf keyword through ajv.removeKeyword(\"multipleOf\") and ajv.addKeyword inside createDraft07Ajv(), as it already does for const, enum and uniqueItems. The new check reads the reply's number and the schema's multipleOf each as the exact decimal of its shortest round-trip form, the digits Number.prototype.toString prints (0.3 is 3/10, 1e21 is 10^21, 1e17 is 10^17), and passes only when the first divided by the second is a whole number, computed in BigInt integers: no floating-point division, no tolerance, and no Ajv multipleOfPrecision option. A failing number keeps Ajv's own message, so the call's detail reads `result failed schema validation: <instancePath>: must be multiple of <multipleOf> (multipleOf)` and copies no value from the reply. The test runs fixture-cli's preflight.check through --calls, which echoes x back under result.received, with x's result schema {\"type\":\"number\",\"multipleOf\":<d>}, one --report per divisor: under 0.1, 0.3, 0.7, -0.3 and 0 pass and 0.31 fails; under 1, 1e21 and 3 pass and 2.5 fails; under 3, 9e15 passes and 1e17 fails; under 0.01, 1.15 passes and 0.115 fails; under 1e-7, 3e-7 passes and 1.5e-7 fails; and with x's schema {\"$ref\":\"#/components/schemas/Tenth\"} and Tenth {\"type\":\"number\",\"multipleOf\":0.1}, 0.3 passes and 0.31 fails. Each of these six runs records all 21 probes and every call, and exits 1 because one call fails. A run whose only call is 0.3 under 0.1 exits 0 with ok true."
  },
  {
   "id": "AC-2",
   "verify": "bun test packages/rex-codegen/test/conformance.test.ts -t \"TASK-10 AC-2\"",
   "test_tier": "integration",
   "verification_service": "fixture-cli.ts as a real child process, driven by conformance.ts --calls with Ajv 8.20.0 and all four pinned overrides, plus conformance.ts and package.json read from the real filesystem",
   "scenario": {
    "id": "TASK-10.AC-2",
    "test_tier": "integration",
    "verification_service": "fixture-cli.ts as a real child process, driven by conformance.ts --calls with Ajv 8.20.0 and all four pinned overrides, plus conformance.ts and package.json read from the real filesystem",
    "negative_control": {
     "would_fail_if": [
      "the null-prototype copy is removed (the reply validated as decoded): the reply that omits constructor passes",
      "the literal __proto__ rewrite is removed: the reply with `\"__proto__\":\"text\"` passes",
      "a fifth keyword is replaced, or an Ajv option such as `multipleOfPrecision` is added: the source check fails"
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
        "add the `TASK-10 AC-2:` test and run `bun test packages/rex-codegen/test/conformance.test.ts -t \"TASK-10 AC-2\"` on the unchanged src; watch it fail on the source check (`multipleOf` absent from the replaced keywords)",
        "after AC-1's change, run `bun test packages/rex-codegen/test/conformance.test.ts -t \"TASK-10 AC-2\"` with the real conformance.ts and fixture-cli.ts child processes",
        "on throwaway copies of the candidate, validate `check.result` without `toNullProtoJson()`, then compile `methodDef.result.schema` without `preserveProtoKeywordsInSchema()`, and run `bun test packages/rex-codegen/test/conformance.test.ts -t \"TASK-10 AC-2\"` on each: both exit 1; keep those logs and never commit the mutations",
        "run `bun test packages/rex-codegen/test/conformance.test.ts -t \"TASK-10 AC-2\"` a second time on the clean candidate and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "the source check finds `removeKeyword` and `addKeyword` for exactly [`const`, `enum`, `multipleOf`, `uniqueItems`], and `new Ajv(` exactly 1 time, as `new Ajv({ strict: false, validateFormats: false, allErrors: true })`",
        "call `all-hold` has ok `true`, and calls `own-member`, `const`, `unique`, `proto` and `multiple` have ok `false` with details containing `constructor`, `/received/obj/pair`, `/received/obj/tags`, `/received/obj/__proto__` and `/received/obj/x`",
        "the run exits 1 with 21 probes and 6 calls in its report",
        "`bun test packages/rex-codegen/test/conformance.test.ts -t \"TASK-10 AC-2\"` exits 0 with 1 pass (written first as a failing check)"
       ],
       "must_not_observe": [
        "a fifth replaced keyword, a fourth Ajv option, or `multipleOfPrecision` in conformance.ts",
        "the reply without `constructor`, or the reply with `\"__proto__\":\"text\"`, reported ok `true` (an override removed)",
        "`grep -c 'TASK-10 AC-2' packages/rex-codegen/test/conformance.test.ts` still printing 0 (no test was added)"
       ]
      }
     }
    ]
   },
   "text": "The overrides are a closed list, and a stop rule bounds what --calls promises. --calls result validation is Ajv 8.20.0's Draft-07 class, imported from \"ajv\" (not ajv/dist/2019 or ajv/dist/2020), built once per run as `new Ajv({ strict: false, validateFormats: false, allErrors: true })` with no other option, plus exactly four pinned overrides: (1) own-member JSON: the reply is validated as a null-prototype copy of the decoded JSON, so an inherited name such as constructor never satisfies required, properties or dependencies; (2) const, enum and uniqueItems compare with an own-property deep equality; (3) a literal \"__proto__\" key under properties, patternProperties or dependencies, in the result schema or components.schemas, is rewritten before compiling into an equivalent form Ajv keeps; (4) multipleOf is checked on exact decimals (AC-1). conformance.ts calls ajv.removeKeyword and ajv.addKeyword for const, enum, uniqueItems and multipleOf, and for no other keyword. Stop rule: every other keyword T1's reader admits is checked as Ajv 8.20.0 checks it with these options and overrides. Where that answer differs from Draft-07, the difference is this sprint's accepted behavior, not a defect of this task or of TASK-02: a review finding about it is out of scope here, and a fifth override needs a new owner-authorized task that adds it to this list. TASK-02's refusal of a ref holding '%' (ask-18) is not an override, because Ajv never sees that schema, and stays as TASK-02 landed it. The test checks the list two ways. It reads conformance.ts and finds `ajv.removeKeyword(\"<name>\")` and `ajv.addKeyword({ keyword: \"<name>\"` for exactly const, enum, multipleOf and uniqueItems, `new Ajv(` exactly once with exactly those three options, no multipleOfPrecision, and no ajv/dist/2019 or ajv/dist/2020 import, and it reads package.json's ajv dependency as \"8.20.0\". Then it runs one --calls document through fixture-cli's preflight.check whose result schema uses all four overrides at once: obj requires x and constructor, x has multipleOf 0.1, pair has const {\"k\":\"v\"}, tags has uniqueItems true, and \"__proto__\" has type integer. The reply obj {\"x\":0.3,\"constructor\":1,\"pair\":{\"k\":\"v\"},\"tags\":[{\"a\":1},{\"a\":2}],\"__proto__\":7} passes. Replies that omit constructor, send pair {\"k\":\"w\"}, repeat {\"a\":1} in tags, send \"__proto__\":\"text\", or send x 0.31 each fail, their details naming constructor, /received/obj/pair, /received/obj/tags, /received/obj/__proto__ and /received/obj/x in turn."
  },
  {
   "id": "AC-3",
   "verify": "bun test packages/rex-codegen/test/conformance.test.ts",
   "test_tier": "integration",
   "verification_service": "the committed conformance.test.ts suite: conformance.ts and fixture-cli.ts as real child processes, Ajv 8.20.0, and the identity fixture",
   "scenario": {
    "id": "TASK-10.AC-3",
    "test_tier": "integration",
    "verification_service": "the committed conformance.test.ts suite: conformance.ts and fixture-cli.ts as real child processes, Ajv 8.20.0, and the identity fixture",
    "negative_control": {
     "would_fail_if": [
      "an existing test is deleted or skipped (removed) to make the run pass",
      "the override is hardcoded to pass every number, or a pinned override is removed: TASK-02's AC-8 tests fail",
      "fixture-cli.ts is absent: every conformance run fails closed with exit 1"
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
        "with the TASK-10 tests appended and conformance.ts still as TASK-02 landed it (the tree AC-1's and AC-2's RED logs run on), run `bun test packages/rex-codegen/test/conformance.test.ts` and watch it fail: exit 1 with exactly 2 fail, the tests named `TASK-10 AC-1:` and `TASK-10 AC-2:`, and every pre-existing test passing (this RED log is also the baseline)",
        "after AC-1 and AC-2, run `bun test packages/rex-codegen/test/conformance.test.ts` on the clean candidate, then `git diff --numstat 2deaf91 -- packages/rex-codegen/test/conformance.test.ts` and `bun packages/rex-codegen/src/conformance.ts --document openrpc/fixtures/identity.openrpc.json -- bun packages/rex-codegen/test/fixtures/fixture-cli.ts`",
        "run `bun test packages/rex-codegen/test/conformance.test.ts` a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "`bun test packages/rex-codegen/test/conformance.test.ts` exits 0 with `0 fail` on the clean candidate (written first as a failing check: on the start src it exits 1 with only the 2 TASK-10 tests failing)",
        "`git diff --numstat 2deaf91 -- packages/rex-codegen/test/conformance.test.ts` reports `0` deleted lines",
        "gate step 2's command exits 0 and prints `probes=21/21` and `ok=true`"
       ],
       "must_not_observe": [
        "an existing test edited, skipped or deleted (any deleted line in conformance.test.ts)",
        "a changed file outside `packages/rex-codegen/src/conformance.ts` and `packages/rex-codegen/test/conformance.test.ts`",
        "`grep -c 'TASK-10 AC-' packages/rex-codegen/test/conformance.test.ts` printing 0 (the start state: the file gained no TASK-10 test)",
        "a pre-existing test failing in the RED run (the start tree was already broken, so the run is no baseline)"
       ]
      }
     }
    ]
   },
   "text": "Nothing else changes. Every existing test in packages/rex-codegen/test/conformance.test.ts passes unchanged: TASK-02's AC-7 framing, misbehave and missing-executable tests, and its AC-8 Draft-07, own-member, __proto__, canary and '%' ref tests. conformance.test.ts only gains the TASK-10 tests: `git diff --numstat 2deaf91 -- packages/rex-codegen/test/conformance.test.ts` reports 0 deleted lines. No document under openrpc/fixtures/ uses multipleOf, so gate step 2, `bun packages/rex-codegen/src/conformance.ts --document openrpc/fixtures/identity.openrpc.json -- bun packages/rex-codegen/test/fixtures/fixture-cli.ts`, still exits 0 with probes 21/21. The report's shape, the probes, the exit codes, the schema_error path and every line of conformance.ts outside createDraft07Ajv(), its import line and its new helpers stay as TASK-02 landed them."
  }
 ]
}
-->

## Out of scope

- Every keyword other than multipleOf. Each is checked as Ajv 8.20.0 checks it, under AC-2's stop rule. A difference from Draft-07 outside the four overrides is not work for this task or this sprint.
- The Lua preflight's own multipleOf check in packages/rex-codegen/src/plugins/rex-lua/preflight.ts, which runs before rex.exec with a 1e-9 tolerance (TASK-02 AC-5). It is not in `> Files:`.
- Percent-decoding of refs in T1's reader, and TASK-02's refusal of a ref holding '%' (ask-18). Both stay as they are.
- T1's reader (openrpc.ts), fixture-cli.ts, the fixtures, openrpc/rules.yml, AGENTS.md, index.ts and package.json. None changes, and none is in `> Files:`.
- The [] or {} choice for empty tables (TASK-02 AC-2, and the follow-up task split from TASK-02 by ask-19).

## Risks

- JSON.parse keeps only the nearest floating-point number, so the check reads a number's shortest round-trip form, not the literal text of the reply. A reply holding `0.30000000000000001` decodes to the same number as 0.3, so it passes under 0.1. The answer can differ from the literal text only for numbers written with more than 17 significant digits. No fixture or gate step sends one.
- BigInt sizes grow with the gap between the two exponents. The worst case, 1.7976931348623157e308 under 5e-324, took about 1.2 ms per 1000 checks in the planner's probe, so the check needs no limit.
- The failing message stays Ajv's own (`must be multiple of 0.1`) through the `str` template tag that ajv exports. A different message would break AC-1's exact detail string.

## Verification posture

Per the Supreme Rule: this task is complete only when every AC is verified against the real service its row names: conformance.ts and fixture-cli.ts as real child processes, Ajv 8.20.0 as installed by `bun install --frozen-lockfile`, and the real filesystem. A criterion whose proof is a stub, a skip or a mocked validator is not met. Attach one proof row per AC: the command verbatim, its exit code, the RED and GREEN artifact paths, and the line showing the real child processes ran (the report's 21 probes). Every RED and GREEN log records `git rev-parse HEAD`, `git status --porcelain` and `bun --version` before the command, and `EXIT_CODE=<n>` after it. A GREEN log runs on the clean commit under review: its HEAD is that commit, and its `git status --porcelain` output is empty.

## Agent instructions

1. Start from the trunk. TASK-02 landed at 446c9a1 and recorded completion at 2deaf91. Check the base: `git diff --stat 2deaf91 HEAD -- packages/rex-codegen/src/conformance.ts packages/rex-codegen/test/conformance.test.ts` prints nothing. If it prints anything, report it under `deviations` and work from what is there.
2. Write the tests first. Append one `describe` block to the end of conformance.test.ts, named starting `TASK-10:`, with two tests whose own names start with `TASK-10 AC-1:` and `TASK-10 AC-2:`. Each verify selects its test by that prefix, and a `-t` filter that matches no test exits 1.
   - Build every document with `makePreflightDoc()` and run it with `runConformanceWithDoc()`. Give each run its own label, so each writes its own --report. preflight.check echoes its params back under `result.received`.
   - AC-1: one required param `x` with schema `{"type":"number"}`. Pass `{"type":"object","properties":{"x":<schema>},"required":["x"]}` as the received schema. Name each call `x=${String(x)}`. Put a divisor's passing values first and its failing value last. Check each call's `ok` and `outcome`, and check a failing call's whole `detail` string with `toBe`. Then add the pass-only run.
   - AC-2: first the source check. Read conformance.ts with `Bun.file(...).text()`, as TASK-02's "pins ajv 8.20.0" test does, and collect names with `/ajv\.removeKeyword\("([A-Za-z$]+)"\)/g` and `/ajv\.addKeyword\(\{\s*keyword: "([A-Za-z$]+)"/g`. Then the six-call run. Build each `obj` with `JSON.parse`, so `"__proto__"` stays an own key, as F-TASK-02-10's test does.
   - Give AC-1 a 60_000 ms timeout and AC-2 30_000 ms, as the file's other tests do. Each run starts one process per probe and per call, and Bun's 5 s default timed out the planner's first draft.
   - Do not change any existing line of the file.
3. RED logs.
   - AC-1 and AC-2: run each verify on the unchanged src. Both fail: AC-1 on 0.3 under 0.1, AC-2 on the source check.
   - Take the mutation controls each scenario names on throwaway copies, and never commit a mutation.
   - AC-3: on that same tree (TASK-10 tests appended, src unchanged), run `bun test packages/rex-codegen/test/conformance.test.ts`. It exits 1 with exactly 2 fail, `TASK-10 AC-1:` and `TASK-10 AC-2:`, and every pre-existing test passes. That log is AC-3's RED and its baseline: it shows the old tests passed before the change. Its proof row's `red` is that log, never null.
   - If the tests are already committed (as at candidate 7cd422e), rebuild that tree in your own task worktree: `git checkout 2deaf91 -- packages/rex-codegen/src/conformance.ts`, record the identity lines plus `git diff --stat 2deaf91 -- packages/rex-codegen/src/conformance.ts` (prints nothing), run the AC-3 verify into the RED log, then `git checkout HEAD -- packages/rex-codegen/src/conformance.ts` and confirm `git status --porcelain` is empty. Commit nothing from that tree.
4. Make the change, all of it in conformance.ts:
   - Import `str` from "ajv" beside `Ajv`.
   - Above `createDraft07Ajv()`, add two small helpers. `toDecimal(n)` splits `Math.abs(n).toString()` at "e" and then at ".", and returns `{ digits: BigInt(whole + frac), exp: Number(e) - frac.length }`. `isDecimalMultipleOf(data, divisor)` scales both numbers to the smaller exponent with `10n ** BigInt(...)` and returns `scaledData % scaledDivisor === 0n`.
   - In `createDraft07Ajv()`, after uniqueItems, replace the keyword. The `str` tag keeps Ajv's own message:

     ```ts
     ajv.removeKeyword("multipleOf");
     ajv.addKeyword({
       keyword: "multipleOf",
       type: "number",
       schemaType: "number",
       validate(schema: unknown, data: unknown) {
         return typeof schema !== "number" || typeof data !== "number" || isDecimalMultipleOf(data, schema);
       },
       error: { message: ({ schemaCode }) => str`must be multiple of ${schemaCode}` },
     });
     ```
   - The planner's probe needed 30 added lines and 1 changed line (the import). Change nothing else: not the options, the other overrides, the '%' refusal, the compile path or the report.
5. Every GREEN log is fresh, on the clean commit under review, with the identity lines from `## Verification posture`. Run each verify twice.
6. Before you hand off, run the five gates in AGENTS.md (`bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck`, `bun test`, `bash scripts/check-workflows.sh`) on the clean commit. Every gate exits 0 and `bun test` reports `0 fail`. Do not pin a test count: other tasks may land tests first.
7. Do not edit any task file, SPRINT.md, or any file outside `> Files:`.

## Reading list

1. TASK-02.md: AC-8, and the `## Amendments` entries for ask-14 (the split that names this task) and ask-18 (the '%' refusal, which is not an override).
2. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-02/triage-2.json`, and finding F-TASK-02-12 in `cycle-5.verdict.json` beside it. The reviewer's reproduction is in `TASK-02/evidence/reviewer-cycle-5-r0/`: `draft07-multiple-of-doc.json`, `draft07-multiple-of-calls.json` and `draft07-multiple-of.log`.
3. packages/rex-codegen/src/conformance.ts at 2deaf91 [PRIMARY PATTERN]:
   - line 3: the ajv import.
   - lines 143-155: `toNullProtoJson()`, override 1.
   - lines 189-296: `preserveProtoKeywordsInSchema()`, override 3.
   - lines 344-382: `createDraft07Ajv()`, with the options and the const, enum and uniqueItems keywords (override 2). The new keyword follows the same pattern.
   - lines 388-399: `formatAjvErrors()`, which builds the detail string AC-1 asserts.
   - line 839, and lines 910-949: one Ajv per run, the '%' refusal, `ajv.compile` and the validate call.
4. packages/rex-codegen/test/conformance.test.ts at 2deaf91: `makePreflightDoc()` at line 81, `runConformanceWithDoc()` at line 125, F-TASK-02-9's own-member test at line 1008, F-TASK-02-10's `__proto__` test at line 1123, and the "pins ajv 8.20.0" source test at line 1315.
5. packages/rex-codegen/node_modules/ajv/dist/vocabularies/validation/multipleOf.js, lines 15-23: the stock check this task replaces. Read only.
6. packages/rex-codegen/src/openrpc.ts, lines 1256-1265: T1's reader admits any finite multipleOf greater than 0. Read only.
7. AGENTS.md (root): `## Verification gates`.
8. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-10/cycle-1.verdict.json`: finding F-TASK-10-1, the null AC-3 RED that `## Amendments` (ask-22) resolves.

## Coding standards

- Tests drive the real conformance.ts and fixture-cli.ts child processes through `runConformanceWithDoc()`. No mocked Ajv, and no direct call to a compiled validator.
- Exact arithmetic only: BigInt, no floating-point quotient, no tolerance, no `multipleOfPrecision`, and no new dependency (no decimal library).
- One keyword override, written like the three beside it: `removeKeyword` plus `addKeyword` inside `createDraft07Ajv()`.
- Append the TASK-10 tests. No existing line of conformance.test.ts changes.
- Keep the diff minimal. Biome 2.6.9 clean.

## Planner probe

Probed 2026-12-03 on an export of trunk 2deaf91 (`git archive`, then `bun install --frozen-lockfile`), with Bun 1.4.2 and rex 1.0.0-preview.1 installed.

- **Start state.** Through --calls with fixture-cli, 0.3, 0.7 and -0.3 under multipleOf 0.1 failed with `must be multiple of 0.1`, and so did 0.31. 1e21 under 1 failed. 1e17 under 3 passed.
- **With the change in agent instruction 4** (30 lines added and 1 changed in conformance.ts): every value in AC-1 gave the outcome AC-1 names, with Ajv's own message, and the `$ref` case matched the direct one.
- **Draft tests.** Two draft tests named as in agent instruction 2 each matched exactly 1 test and passed. The negative controls behaved as each scenario says:
  - Unchanged src: AC-1 and AC-2 both fail.
  - `multipleOfPrecision: 9` in place of the override: AC-1 fails (1e17 under 3 passes), and AC-2 fails.
  - A custom keyword with a 1e-9 tolerance: AC-1 fails (1e17 under 3 passes), and AC-2 passes. So AC-1 is the check that catches a tolerance written as a keyword.
  - No null-prototype copy, or no `__proto__` rewrite: AC-2 fails, and AC-1 passes.
- **Gates.** `bun test packages/rex-codegen/test/conformance.test.ts` gave 18 pass, 0 fail, and its 13 `AC-8` tests passed under `-t "AC-8"`. `bun run lint` (53 files, after Biome formatted the draft), `bun run typecheck` and `bash scripts/check-workflows.sh` exited 0. Root `bun test` gave 114 pass, 0 fail. Gate step 2's command exited 0 with `probes=21/21`. The test file gained 135 lines and lost 0.
- **Contract checks.** `validate_scenario.py` on this contract: 3 scenarios, 0 violations. `check_verify_commands.py`: no findings; this repo declares no test-command templates.

## Amendments

### 2026-12-03: give AC-3 a real RED (ask-22, review finding F-TASK-10-1)

Authorized by ask-22 (kind revise), from TASK-10's cycle-2 blocked report (`cycle-2.blocked.json`, sha256 `edacb3028d162779cfcf8cb3926f97a798199128d94c7a3a2c31d4304deeb733`) and the cycle-1 review (`cycle-1.verdict.json`, sha256 `c288bd25e5c95e5d67841bf940c0659231f9743b625cbc7b8dc0eb00b35ea265`). The review passed all three checks on candidate 7cd422e and found no product defect. It failed AC-3 only on its proof row: `red` was null, as this file's agent instruction 3 told the implementer ("AC-3 adds no behavior, so it has no RED log"), while the contract declares no RED exemption. The contract and the instructions disagreed.

The shape chosen: AC-3 keeps RED evidence, and its RED is its own verify run on the start src with the TASK-10 tests appended. On that tree, `bun test packages/rex-codegen/test/conformance.test.ts` exits 1 with exactly 2 fail, the `TASK-10 AC-1:` and `TASK-10 AC-2:` tests, because exact multipleOf and the closed override list are absent. Every pre-existing test passes in the same run, so that one log is both the RED and the baseline the old instruction asked for. Probed 2026-12-03 on an export of 7cd422e with conformance.ts restored from 2deaf91: exit 1, 16 pass, 2 fail, the 2 failures being exactly those two tests.

Why not the alternatives: the contract format carries `verification_policy.requires_red_evidence` only for the whole task, and setting it false would also drop the RED that AC-1 and AC-2 need. The format has no per-requirement exemption. A real RED needs no exemption, so `verification_policy` stays absent, and RED evidence stays required for all three criteria.

What changed:

- **AC-3 scenario, step 1.** The passing start-tree baseline is replaced by the RED run above.
- **AC-3 end state.** The first `must_observe` notes the check was written first as a failing one. A new `must_not_observe` refuses a RED run in which a pre-existing test fails.
- **Agent instruction 3.** AC-3's line now names that RED, and says how to rebuild the start src in the task worktree when the tests are already committed, as at 7cd422e.
- **Reading list.** Item 8 names F-TASK-10-1.

Not changed: the objective, AC-1 to AC-3 and their text, every verify command, the Test Criteria, the write_allowed paths, the AGENT line, the dependency on TASK-02, and the scenarios of AC-1 and AC-2. Candidate 7cd422e needs no code change. Its cycle-1 GREEN logs and mutation logs stay valid. Only AC-3's RED log is new, and it replaces the null `red` in AC-3's proof row.

## Handoff

```json
{
  "task": "TASK-10",
  "commit_sha": "db310b6dc7482dc77bc3269b35e6969b48668ff8",
  "done": "Implemented exact BigInt decimal multipleOf validation in packages/rex-codegen/src/conformance.ts and closed the Ajv 8.20.0 Draft-07 override list to exactly four keywords (const, enum, multipleOf, uniqueItems) and three constructor options, verified by appended integration tests in packages/rex-codegen/test/conformance.test.ts (275 added lines, 0 deleted lines vs 2deaf91). Following the ask-22 amendment (ba777ad merged cleanly into db310b6dc7482dc77bc3269b35e6969b48668ff8), resolved F-TASK-10-1 by capturing AC-3's real RED log on the reconstructed 2deaf91 conformance.ts with the TASK-10 tests appended (16 pass, 2 fail on only TASK-10 AC-1 and TASK-10 AC-2, exit 1), restoring HEAD cleanly, and re-running all three AC verifies twice (deterministic) plus numstat, gate step 2, and all five AGENTS.md workspace gates fresh on clean commit db310b6dc7482dc77bc3269b35e6969b48668ff8 with zero product code changes needed.",
  "deviations": [
    "Per ask-22 Agent instruction 3 (TASK-10.md:271), AC-3's RED log (implementer-cycle-3/red/ac-3.log) was captured late after tests were committed at 7cd422e and trunk merged at db310b6 by checking out 2deaf91 -- packages/rex-codegen/src/conformance.ts, recording the empty diff vs 2deaf91 and the 16-pass/2-fail exit-1 run, and restoring HEAD cleanly; unchanged AC-1 and AC-2 retain their verified pre-implementation start-state RED logs (implementer-cycle-1/red/ac-1.log, implementer-cycle-1/red/ac-2.log) and cycle-1 negative-control mutation logs, while all three GREEN logs and all five AGENTS.md workspace gates were captured fresh on clean commit db310b6dc7482dc77bc3269b35e6969b48668ff8 under implementer-cycle-3/green/."
  ],
  "concerns": [],
  "findings": [
    "packages/rex-codegen/src/conformance.ts:3,344-366,405-416 replaces Ajv 8.20.0's stock multipleOf via ajv.removeKeyword(\"multipleOf\") and ajv.addKeyword using exact BigInt decimal scaling over Math.abs(n).toString() with finite/positive divisor guards and Ajv's str template tag (`must be multiple of ${schemaCode}`), leaving all other lines of conformance.ts identical to TASK-02 at 2deaf91.",
    "packages/rex-codegen/test/conformance.test.ts:1548-1821 appends only the TASK-10 describe block (git diff --numstat 2deaf91 reports 275 insertions and 0 deletions), verifying exact decimal multipleOf across divisors 0.1, 1, 3, 0.01, 1e-7, $ref #/components/schemas/Tenth, and pass-only 0.3/0.1 (AC-1) plus the closed four-keyword / three-option Ajv 8.20.0 stop rule and combined four-override runtime schema (AC-2).",
    "AC-3's reconstructed start-src RED run (implementer-cycle-3/red/ac-3.log, conformance.ts at 2deaf91 with empty diff vs 2deaf91) exited 1 with 16 pass and exactly 2 fail (TASK-10 AC-1 and TASK-10 AC-2), confirming all pre-existing TASK-02 tests passed before the change while both TASK-10 tests failed against stock multipleOf.",
    "All three negative-control mutations on throwaway git-archive copies of identical product code (7cd422ede99a3ab6452fb6103c118cb2809783f2) exited 1 on their targeted assertions without mutating the worktree: implementer-cycle-1/red/ac-1-mutation-tolerance.log (multipleOfPrecision: 9 wrongly passed 1e17 under 3), implementer-cycle-1/red/ac-2-mutation-no-null-proto.log (omitting toNullProtoJson wrongly passed own-member), and implementer-cycle-1/red/ac-2-mutation-no-proto-rewrite.log (omitting preserveProtoKeywordsInSchema wrongly passed proto).",
    "All three AC verifies passed deterministically across two consecutive fresh runs on clean commit db310b6dc7482dc77bc3269b35e6969b48668ff8 (implementer-cycle-3/green/ac-{1,2,3}.log, Bun 1.4.2, 18 pass / 0 fail in conformance.test.ts, 275 added / 0 deleted lines, gate step 2 probes=21/21 ok=true), and all five AGENTS.md workspace gates exited 0 on db310b6dc7482dc77bc3269b35e6969b48668ff8 (implementer-cycle-3/green/workspace-gates.log: bun install --frozen-lockfile, Biome 2.6.9 Checked 53 files, bun run typecheck, bun test 114 pass / 0 fail across 8 files, bash scripts/check-workflows.sh 10 ok checks).",
    "review_rules.py list on AGENTS.md governing packages/rex-codegen/src/conformance.ts and packages/rex-codegen/test/conformance.test.ts reports status no-section and 0 rules."
  ],
  "scope_impact": [],
  "feedback": []
}
```
