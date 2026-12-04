# TASK-11: Type nested empty tables through allOf, sibling combinators, if/then/else and schema-form dependencies

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: feature
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-02 (needs its landed Lua preflight code, which this task changes)
> Files: packages/rex-codegen/src/plugins/rex-lua/preflight.ts, packages/rex-codegen/test/lua-rex.e2e.test.ts
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts, chunk T2: the remainder of TASK-02's ask-19 split)

## Context

TASK-02 built the Lua request encoder in packages/rex-codegen/src/plugins/rex-lua/preflight.ts. Rex hands Lua one empty table for both `[]` and `{}`, so the encoder must pick one from the schema. For a nested empty value, it first finds the member's schema with `resolve_child_schema()`, then lets `R.choose_empty_table_kind()` pick `[]` or `{}` for that schema.

The defect: `resolve_child_schema()` returns the first schema it finds. It looks at properties, then additionalProperties, then the first allOf conjunct that names the member, then the anyOf or oneOf branch the value matches. It never reads if/then/else or dependencies. So when a second place in the schema says the member is an array, the encoder never sees it and sends `{}`. The planner's probe on the trunk sent these 11 calls through isolated rex 1.0.0-preview.1:

| Shape | Param schema | Called with | Sent today | Draft-07 needs |
|---|---|---|---|---|
| allOf, array conjunct second (F-TASK-02-16) | `{"allOf":[O, A]}` | `{"items":[]}` | `{"items":{}}` | `{"items":[]}` |
| allOf of two refs | `{"allOf":[{"$ref":".../OpenItems"},{"$ref":".../ArrItems"}]}` | `{"items":[]}` | `{"items":{}}` | `{"items":[]}` |
| allOf over items | `{"type":"array","allOf":[{"items":{}},{"items":{"type":"array"}}]}` | `[[]]` | `[{}]` | `[[]]` |
| properties beside anyOf | `{"type":"object","properties":{"items":{}},"anyOf":[{"properties":{"items":{"type":"array"}}}]}` | `{"items":[]}` | `{"items":{}}` | `{"items":[]}` |
| properties beside allOf | the same, allOf in place of anyOf | `{"items":[]}` | `{"items":{}}` | `{"items":[]}` |
| properties beside oneOf | branches told apart by kind const "list" or "map" | `{"kind":"list","items":[]}` | `{"items":{},"kind":"list"}` | `{"items":[],"kind":"list"}` |
| additionalProperties beside allOf | `{"type":"object","additionalProperties":{},"allOf":[{"properties":{"items":{"type":"array"}}}]}` | `{"items":[]}` | `{"items":{}}` | `{"items":[]}` |
| items beside anyOf | `{"type":"array","items":{},"anyOf":[{"items":{"type":"array"}}]}` | `[[]]` | `[{}]` | `[[]]` |
| if/then | if kind is "list", then items is an array | `{"kind":"list","items":[]}` | `{"items":{},"kind":"list"}` | `{"items":[],"kind":"list"}` |
| if/else | if kind is "map", then an object, else an array | `{"kind":"list","items":[]}` | `{"items":{},"kind":"list"}` | `{"items":[],"kind":"list"}` |
| schema-form dependencies | `{"dependencies":{"kind":{"properties":{"items":{"type":"array"}}}}}` | `{"kind":"list","items":[]}` | `{"items":{},"kind":"list"}` | `{"items":[],"kind":"list"}` |

Here O is `{"type":"object","properties":{"items":{}}}` and A is `{"type":"object","properties":{"items":{"type":"array"}}}`. A module CLI that checks its full Draft-07 schema refuses each wrong call with -32602. fixture-cli.ts checks allOf, anyOf and oneOf, but not if/then/else or dependencies, so it accepts the wrong `{}` in the last three rows. That is why the check is the exact request bytes, not fixture-cli's reply.

The fix: collect every schema that applies to the member, not the first one, and let TASK-02's own choice pick `[]` or `{}` so that all of them hold. The collected schemas go to `R.choose_empty_table_kind()` as one `{ allOf = <list> }` table, which TASK-02's code already reads.

The stop rule: TASK-02 reached its attempt limit because AC-2 promised the right choice for every Draft-07 shape, and each review found one more shape. This task names its shapes and states that every other shape gets no promise (AC-4).

Why this task exists: TASK-02 reached its attempt limit with F-TASK-02-16 open. The owner allowed a split in q-01-08 (option 1: "Allow a fifth change, splitting out the remaining empty-list cases"). ask-19 narrowed TASK-02's AC-2 so it could land, and named this remainder:

> remainder of split: the empty-table [] or {} choice for a nested empty value whose type is reachable only through allOf (every conjunct that names the member, in either order, closing F-TASK-02-16), through a member named both in properties, additionalProperties or items and in a sibling allOf, anyOf or oneOf, through if/then/else, or through a schema-form dependencies entry, each asserted by exact request bytes through isolated rex 1.0.0-preview.1 (fixture-cli.ts accepts some wrong encodings, so its reply is not the check) while AC-2's guaranteed shapes keep their bytes, in packages/rex-codegen/src/plugins/rex-lua/preflight.ts and packages/rex-codegen/test/lua-rex.e2e.test.ts.

TASK-02 has landed and recorded its completion at 2deaf91. Its AC-2 says "The task split from this one by ask-19 owns allOf, a member named both in properties, additionalProperties or items and in a sibling allOf, anyOf or oneOf, if/then/else, and schema-form dependencies". This is that task.

For the pinned decisions D1-D19 and T2's full text, read the binding scope named on the `> Scope:` line. That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: allOf: every conjunct that names the member decides. When a nested empty table's schema is reached through allOf, the Lua encoder in preflight.ts takes the member's schema from every conjunct that names it, in any order, by the lookup TASK-02's AC-2 lists (a $ref, properties, additionalProperties, items holding one schema, a tuple's items, additionalItems). It then writes the table as [] when those schemas together prefer an array and {} otherwise: TASK-02's own choice, R.choose_empty_table_kind, applied to an allOf of the collected schemas. The test generates Lua for one echo.request method whose params are all optional, runs each call through isolated rex 1.0.0-preview.1, and asserts the exact request line fixture-cli echoes back, `{"jsonrpc":"2.0","id":1,"method":"echo.request","params":{"<param>":<sent>}}` plus one newline. With O = {"type":"object","properties":{"items":{}}}, A = {"type":"object","properties":{"items":{"type":"array"}}} and B = {"type":"object","properties":{"items":{"type":"object"}}}: allOf [O, A] called with {"items":[]} sends {"items":[]} (F-TASK-02-16); allOf [A, O] sends {"items":[]}; allOf [O, B] called with {"items":{}} sends {"items":{}}; allOf of $refs to components OpenItems (O) and ArrItems (A) sends {"items":[]}; and {"type":"array","allOf":[{"items":{}},{"items":{"type":"array"}}]} called with [[]] sends [[]]. Each line is the same from a fixture-cli serving every param as {} (it echoes any bytes) and from one serving the real schemas (it also exits 0). fixture-cli accepts some wrong encodings, so its exit code alone is not the check.
- [ ] AC-2: A member named in two places of one schema object is typed by both. When properties (or, for a member properties does not name, additionalProperties) or items names the member, and a sibling allOf, anyOf or oneOf names it too, the encoder takes the member's schema from both places: from every allOf conjunct, and from the anyOf branch and the oneOf branch that the enclosing value matches by a check Lua runs (TASK-02's select_encoding_branch). It chooses [] or {} as AC-1 states, and the test asserts exact request lines as AC-1 does: {"type":"object","properties":{"items":{}},"anyOf":[{"properties":{"items":{"type":"array"}}}]} called with {"items":[]} sends {"items":[]}; the same schema with allOf in place of anyOf sends {"items":[]}; {"type":"object","properties":{"kind":{"type":"string"},"items":{}},"oneOf":[{"properties":{"kind":{"const":"list"},"items":{"type":"array"}},"required":["kind"]},{"properties":{"kind":{"const":"map"},"items":{"type":"object"}},"required":["kind"]}]} sends {"items":[],"kind":"list"} for {"kind":"list","items":[]} and {"items":{},"kind":"map"} for {"kind":"map","items":{}}; {"type":"object","additionalProperties":{},"allOf":[{"properties":{"items":{"type":"array"}}}]} called with {"items":[]} sends {"items":[]}; and {"type":"array","items":{},"anyOf":[{"items":{"type":"array"}}]} called with [[]] sends [[]].
- [ ] AC-3: if/then/else and schema-form dependencies add the member's schema when they apply. When a schema holds if, the encoder checks the enclosing value against if with Lua's own check, R.validate_value: when it passes with a certain answer, the member's schema in then applies too; when it fails, the member's schema in else applies; when the answer is uncertain (an omitted pattern, or a recursive $ref past AC-5's first repeat), neither applies. A schema-form dependencies entry applies only when the enclosing object holds its key (Rex has already dropped null args, so a held key is never null). The encoder chooses [] or {} as AC-1 states, and the test asserts exact request lines as AC-1 does, each param also declaring properties {"kind":{"type":"string"},"items":{}}. ifThen, with if {"properties":{"kind":{"const":"list"}},"required":["kind"]}, then items {"type":"array"} and else items {"type":"object"}: {"kind":"list","items":[]} sends {"items":[],"kind":"list"} and {"kind":"map","items":{}} sends {"items":{},"kind":"map"}. ifElse, with if kind const "map", then items {"type":"object"} and else items {"type":"array"}: {"kind":"list","items":[]} sends {"items":[],"kind":"list"} and {"kind":"map","items":{}} sends {"items":{},"kind":"map"}. depSchema, with dependencies {"kind":{"properties":{"items":{"type":"array"}}}}: {"kind":"list","items":[]} sends {"items":[],"kind":"list"}, and {"items":[]}, which lacks kind, sends {"items":{}} because no schema then types items.
- [ ] AC-4: The promise is a closed list, the shapes TASK-02 guarantees keep their bytes, and nothing else changes. The encoder's lookup is TASK-02's AC-2 lookup plus AC-1 to AC-3 of this task, and the guarantee covers the shapes those criteria name. Any other shape gets no promise, and a review finding about one is out of scope for this task: patternProperties, and branches or an if told apart only by a pattern or by a recursive $ref past AC-5's first repeat (Lua cannot decide them, ask-19); an if whose answer depends on the empty member itself; not; contains; a type naming both array and object; and schemas no single kind satisfies. A further shape needs a new owner-authorized task. A TASK-11 test asserts, by AC-1's exact-bytes check, the shapes TASK-02's AC-2 guarantees (ask-19's table): properties {"items":{"type":"array"},"dict":{"type":"object"}} sends {"dict":{},"items":[]}; additionalProperties {"type":"array"} sends {"x":[]} and {"type":"object"} sends {"x":{}}; items {"type":"array"} sends [[]] and {"type":"object"} sends [{}]; tuple items [string, array, object] sends ["a",[],{}]; additionalItems {"type":"array"} past a one-string tuple sends ["a",[]]; a $ref to Holder, whose items is a $ref to List {"type":"array"}, sends {"dict":{},"items":[]}, and a param that is a $ref to List sends []; the recursive Node, three levels deep, sends {"children":[{"children":[{"children":[]}]}]}; and {"type":"object"} called with {"x":[]} sends {"x":{}}, because no schema names x. Every existing test in lua-rex.e2e.test.ts passes unchanged, TASK-02's AC-1 to AC-6 among them, and the file only gains lines: `git diff --numstat 2deaf91 -- packages/rex-codegen/test/lua-rex.e2e.test.ts` reports 0 deleted lines. No TASK-11 test or describe name holds "AC-" followed by a digit, so each of TASK-02's filters, -t "AC-1" to -t "AC-6", still selects exactly 1 test. In preflight.ts only resolve_child_schema and a new local helper placed directly above it change: every other line stays as TASK-02 landed it, the Lua preflight's checks (TASK-02 AC-5) included.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | Through allOf, every conjunct that names the member decides: allOf [O, A] and [A, O] send [] and allOf [O, B] sends {}. | AC-1 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t "TASK-11 allOf"` | [ ] TRUE [ ] FALSE |
| 2 | A member named in properties, additionalProperties or items and in a sibling allOf, anyOf or oneOf is typed by both. | AC-2 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t "TASK-11 siblings"` | [ ] TRUE [ ] FALSE |
| 3 | if/then/else adds then's or else's member schema by Lua's own check, and a schema-form dependency applies only when its key is held. | AC-3 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t "TASK-11 conditionals"` | [ ] TRUE [ ] FALSE |
| 4 | TASK-02's guaranteed shapes keep their bytes, lua-rex.e2e.test.ts passes with 0 fail and only gains lines, and TASK-02's filters each still select 1 test. | AC-4 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-11",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "The trunk after TASK-02 landed (446c9a1; completion recorded at 2deaf91; trunk 428e565 when this task was planned). preflight.ts and lua-rex.e2e.test.ts are as ae22b86 left them. The Lua encoder's resolve_child_schema returns the first schema that names a member: properties, then additionalProperties, then the first allOf conjunct that names it, then the matched anyOf or oneOf branch, and it never reads if/then/else or dependencies. Through isolated rex 1.0.0-preview.1 with fixture-cli.ts as the child, the planner's 2026-12-03 probe saw 11 calls send {} where Draft-07 needs []: allOf with the array conjunct second (F-TASK-02-16), allOf of two refs, allOf over items, properties beside anyOf, allOf and oneOf, additionalProperties beside allOf, items beside anyOf, ifThen and ifElse with kind list, and depSchema with kind held. The 11 calls on shapes TASK-02's AC-2 guarantees already sent the right bytes. No TASK-11 test exists.",
   "seed_method": "cli",
   "records": [
    "`git diff --stat 2deaf91 HEAD -- packages/rex-codegen/src/plugins/rex-lua/preflight.ts packages/rex-codegen/test/lua-rex.e2e.test.ts` prints nothing",
    "`grep -c 'TASK-11' packages/rex-codegen/test/lua-rex.e2e.test.ts` prints 0 (exit 1)",
    "through isolated rex 1.0.0-preview.1, param allOfArrSecond {\"allOf\":[{\"type\":\"object\",\"properties\":{\"items\":{}}},{\"type\":\"object\",\"properties\":{\"items\":{\"type\":\"array\"}}}]} called with {\"items\":[]} sends `\"params\":{\"allOfArrSecond\":{\"items\":{}}}`, and fixture-cli serving that schema answers -32602 invalid_type at allOfArrSecond.items",
    "`rex version` prints rex 1.0.0-preview.1 as its first line"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/rex-codegen/src/plugins/rex-lua/preflight.ts",
   "packages/rex-codegen/test/lua-rex.e2e.test.ts"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 allOf\"",
   "test_tier": "integration",
   "verification_service": "isolated rex 1.0.0-preview.1 (REX_AUTOSTART=0, temp HOME and socket) running the generated Lua, with fixture-cli.ts as the real rex.exec child echoing the exact request line, once serving every param as {} and once serving the real schemas",
   "scenario": {
    "id": "TASK-11.AC-1",
    "test_tier": "integration",
    "verification_service": "isolated rex 1.0.0-preview.1 (REX_AUTOSTART=0, temp HOME and socket) running the generated Lua, with fixture-cli.ts as the real rex.exec child echoing the exact request line, once serving every param as {} and once serving the real schemas",
    "negative_control": {
     "would_fail_if": [
      "the encoder keeps TASK-02's first-found lookup, or the collected list is omitted and only its first schema returned: allOf [O, A], the two-ref allOf and the allOf over items send an empty object `{}` where `[]` is needed",
      "the empty-table choice is hardcoded to `[]` (a stub): allOf [O, B] sends `{\"items\":[]}`",
      "the exact-bytes assertion is omitted and only the exit code is checked: the fixture-cli serving every param as {} exits 0 on the wrong `{\"items\":{}}`"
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
        "add the `TASK-11 allOf:` test under a new `TASK-11:` describe at the end of lua-rex.e2e.test.ts and run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 allOf\"` on the unchanged src; watch it fail on allOf [O, A], which sends `{\"items\":{}}`",
        "make the change in resolve_child_schema, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 allOf\"` with the real isolated Rex servers and fixture-cli.ts children",
        "on a throwaway copy of the candidate, make resolve_child_schema return only the first schema it collects, and run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 allOf\"`: it exits 1; keep that log as the control and never commit the mutation",
        "run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 allOf\"` a second time on the clean candidate and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "allOf [O, A] and allOf [A, O], each called with `{\"items\":[]}`, send `{\"items\":[]}` from both fixture-cli documents, each call exiting 0",
        "allOf of `#/components/schemas/OpenItems` and `#/components/schemas/ArrItems` sends `{\"items\":[]}`, and `{\"type\":\"array\",\"allOf\":[{\"items\":{}},{\"items\":{\"type\":\"array\"}}]}` called with `[[]]` sends `[[]]`",
        "allOf [O, B] called with `{\"items\":{}}` sends `{\"items\":{}}`",
        "each request line is `{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"echo.request\",\"params\":{\"<param>\":<sent>}}` plus 1 newline",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 allOf\"` exits 0 with 1 pass (written first as a failing check)"
       ],
       "must_not_observe": [
        "an empty object `{\"items\":{}}` sent for allOf [O, A] (the start state, F-TASK-02-16)",
        "a -32602 reply from the fixture-cli serving the real schemas",
        "`grep -c 'TASK-11 allOf' packages/rex-codegen/test/lua-rex.e2e.test.ts` printing 0 (no test was added)",
        "a TASK-11 test skipped for a missing rex (a `skip` count above 0 in the summary)"
       ]
      }
     }
    ]
   },
   "text": "allOf: every conjunct that names the member decides. When a nested empty table's schema is reached through allOf, the Lua encoder in preflight.ts takes the member's schema from every conjunct that names it, in any order, by the lookup TASK-02's AC-2 lists (a $ref, properties, additionalProperties, items holding one schema, a tuple's items, additionalItems). It then writes the table as [] when those schemas together prefer an array and {} otherwise: TASK-02's own choice, R.choose_empty_table_kind, applied to an allOf of the collected schemas. The test generates Lua for one echo.request method whose params are all optional, runs each call through isolated rex 1.0.0-preview.1, and asserts the exact request line fixture-cli echoes back, `{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"echo.request\",\"params\":{\"<param>\":<sent>}}` plus one newline. With O = {\"type\":\"object\",\"properties\":{\"items\":{}}}, A = {\"type\":\"object\",\"properties\":{\"items\":{\"type\":\"array\"}}} and B = {\"type\":\"object\",\"properties\":{\"items\":{\"type\":\"object\"}}}: allOf [O, A] called with {\"items\":[]} sends {\"items\":[]} (F-TASK-02-16); allOf [A, O] sends {\"items\":[]}; allOf [O, B] called with {\"items\":{}} sends {\"items\":{}}; allOf of $refs to components OpenItems (O) and ArrItems (A) sends {\"items\":[]}; and {\"type\":\"array\",\"allOf\":[{\"items\":{}},{\"items\":{\"type\":\"array\"}}]} called with [[]] sends [[]]. Each line is the same from a fixture-cli serving every param as {} (it echoes any bytes) and from one serving the real schemas (it also exits 0). fixture-cli accepts some wrong encodings, so its exit code alone is not the check."
  },
  {
   "id": "AC-2",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 siblings\"",
   "test_tier": "integration",
   "verification_service": "isolated rex 1.0.0-preview.1 (REX_AUTOSTART=0, temp HOME and socket) running the generated Lua, with fixture-cli.ts as the real rex.exec child echoing the exact request line, once serving every param as {} and once serving the real schemas",
   "scenario": {
    "id": "TASK-11.AC-2",
    "test_tier": "integration",
    "verification_service": "isolated rex 1.0.0-preview.1 (REX_AUTOSTART=0, temp HOME and socket) running the generated Lua, with fixture-cli.ts as the real rex.exec child echoing the exact request line, once serving every param as {} and once serving the real schemas",
    "negative_control": {
     "would_fail_if": [
      "properties or additionalProperties keeps short-circuiting the lookup (the sibling allOf, anyOf and oneOf omitted): propsAnyOf, propsAllOf, addlAllOf and the list case of propsOneOf send an empty object `{}` where `[]` is needed",
      "items keeps short-circuiting the lookup: itemsAnyOf called with `[[]]` sends `[{}]`",
      "the empty-table choice is hardcoded to `[]` (a stub): propsOneOf with kind map sends `{\"items\":[],\"kind\":\"map\"}`"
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
        "add the `TASK-11 siblings:` test under a new `TASK-11:` describe at the end of lua-rex.e2e.test.ts and run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 siblings\"` on the unchanged src; watch it fail on propsAnyOf, which sends `{\"items\":{}}`",
        "make the change in resolve_child_schema, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 siblings\"` with the real isolated Rex servers and fixture-cli.ts children",
        "on a throwaway copy of the candidate, restore TASK-02's early return of `schema.properties[key]` before the sibling combinators are read, and run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 siblings\"`: it exits 1; keep that log as the control and never commit the mutation",
        "run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 siblings\"` a second time on the clean candidate and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "propsAnyOf, propsAllOf and addlAllOf, each called with `{\"items\":[]}`, send `{\"items\":[]}` from both fixture-cli documents, each call exiting 0",
        "propsOneOf sends `{\"items\":[],\"kind\":\"list\"}` for `{\"kind\":\"list\",\"items\":[]}` and `{\"items\":{},\"kind\":\"map\"}` for `{\"kind\":\"map\",\"items\":{}}`",
        "itemsAnyOf called with `[[]]` sends `[[]]`",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 siblings\"` exits 0 with 1 pass (written first as a failing check)"
       ],
       "must_not_observe": [
        "an empty object `{\"items\":{}}` sent for propsAnyOf (the start state)",
        "`[{}]` sent for itemsAnyOf",
        "`grep -c 'TASK-11 siblings' packages/rex-codegen/test/lua-rex.e2e.test.ts` printing 0 (no test was added)",
        "a TASK-11 test skipped for a missing rex (a `skip` count above 0 in the summary)"
       ]
      }
     }
    ]
   },
   "text": "A member named in two places of one schema object is typed by both. When properties (or, for a member properties does not name, additionalProperties) or items names the member, and a sibling allOf, anyOf or oneOf names it too, the encoder takes the member's schema from both places: from every allOf conjunct, and from the anyOf branch and the oneOf branch that the enclosing value matches by a check Lua runs (TASK-02's select_encoding_branch). It chooses [] or {} as AC-1 states, and the test asserts exact request lines as AC-1 does: {\"type\":\"object\",\"properties\":{\"items\":{}},\"anyOf\":[{\"properties\":{\"items\":{\"type\":\"array\"}}}]} called with {\"items\":[]} sends {\"items\":[]}; the same schema with allOf in place of anyOf sends {\"items\":[]}; {\"type\":\"object\",\"properties\":{\"kind\":{\"type\":\"string\"},\"items\":{}},\"oneOf\":[{\"properties\":{\"kind\":{\"const\":\"list\"},\"items\":{\"type\":\"array\"}},\"required\":[\"kind\"]},{\"properties\":{\"kind\":{\"const\":\"map\"},\"items\":{\"type\":\"object\"}},\"required\":[\"kind\"]}]} sends {\"items\":[],\"kind\":\"list\"} for {\"kind\":\"list\",\"items\":[]} and {\"items\":{},\"kind\":\"map\"} for {\"kind\":\"map\",\"items\":{}}; {\"type\":\"object\",\"additionalProperties\":{},\"allOf\":[{\"properties\":{\"items\":{\"type\":\"array\"}}}]} called with {\"items\":[]} sends {\"items\":[]}; and {\"type\":\"array\",\"items\":{},\"anyOf\":[{\"items\":{\"type\":\"array\"}}]} called with [[]] sends [[]]."
  },
  {
   "id": "AC-3",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 conditionals\"",
   "test_tier": "integration",
   "verification_service": "isolated rex 1.0.0-preview.1 (REX_AUTOSTART=0, temp HOME and socket) running the generated Lua, with fixture-cli.ts as the real rex.exec child echoing the exact request line, once serving every param as {} and once serving the real schemas",
   "scenario": {
    "id": "TASK-11.AC-3",
    "test_tier": "integration",
    "verification_service": "isolated rex 1.0.0-preview.1 (REX_AUTOSTART=0, temp HOME and socket) running the generated Lua, with fixture-cli.ts as the real rex.exec child echoing the exact request line, once serving every param as {} and once serving the real schemas",
    "negative_control": {
     "would_fail_if": [
      "if/then/else is omitted from the lookup: ifThen and ifElse called with kind list send `{\"items\":{},\"kind\":\"list\"}`",
      "a dependencies entry applies whether or not its key is held (the key check removed): `{\"items\":[]}` sends `{\"items\":[]}` for depSchema",
      "then and else both apply, or the if answer is hardcoded: ifThen called with kind map sends `{\"items\":[],\"kind\":\"map\"}`"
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
        "add the `TASK-11 conditionals:` test under a new `TASK-11:` describe at the end of lua-rex.e2e.test.ts and run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 conditionals\"` on the unchanged src; watch it fail on ifThen with kind list, which sends `{\"items\":{},\"kind\":\"list\"}`",
        "make the change in resolve_child_schema, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 conditionals\"` with the real isolated Rex servers and fixture-cli.ts children",
        "on a throwaway copy of the candidate, drop the if/then/else block from the lookup, then separately apply every dependencies entry whether or not its key is held (two copies, one log each), and run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 conditionals\"`: it exits 1; keep that log as the control and never commit the mutation",
        "run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 conditionals\"` a second time on the clean candidate and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "ifThen and ifElse each send `{\"items\":[],\"kind\":\"list\"}` for `{\"kind\":\"list\",\"items\":[]}` and `{\"items\":{},\"kind\":\"map\"}` for `{\"kind\":\"map\",\"items\":{}}`, from both fixture-cli documents, each call exiting 0",
        "depSchema sends `{\"items\":[],\"kind\":\"list\"}` for `{\"kind\":\"list\",\"items\":[]}` and `{\"items\":{}}` for `{\"items\":[]}`",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 conditionals\"` exits 0 with 1 pass (written first as a failing check)"
       ],
       "must_not_observe": [
        "an empty object `{\"items\":{},\"kind\":\"list\"}` sent for ifThen, ifElse or depSchema with kind list (the start state)",
        "`{\"items\":[]}` sent for depSchema called without kind",
        "`grep -c 'TASK-11 conditionals' packages/rex-codegen/test/lua-rex.e2e.test.ts` printing 0 (no test was added)",
        "a TASK-11 test skipped for a missing rex (a `skip` count above 0 in the summary)"
       ]
      }
     }
    ]
   },
   "text": "if/then/else and schema-form dependencies add the member's schema when they apply. When a schema holds if, the encoder checks the enclosing value against if with Lua's own check, R.validate_value: when it passes with a certain answer, the member's schema in then applies too; when it fails, the member's schema in else applies; when the answer is uncertain (an omitted pattern, or a recursive $ref past AC-5's first repeat), neither applies. A schema-form dependencies entry applies only when the enclosing object holds its key (Rex has already dropped null args, so a held key is never null). The encoder chooses [] or {} as AC-1 states, and the test asserts exact request lines as AC-1 does, each param also declaring properties {\"kind\":{\"type\":\"string\"},\"items\":{}}. ifThen, with if {\"properties\":{\"kind\":{\"const\":\"list\"}},\"required\":[\"kind\"]}, then items {\"type\":\"array\"} and else items {\"type\":\"object\"}: {\"kind\":\"list\",\"items\":[]} sends {\"items\":[],\"kind\":\"list\"} and {\"kind\":\"map\",\"items\":{}} sends {\"items\":{},\"kind\":\"map\"}. ifElse, with if kind const \"map\", then items {\"type\":\"object\"} and else items {\"type\":\"array\"}: {\"kind\":\"list\",\"items\":[]} sends {\"items\":[],\"kind\":\"list\"} and {\"kind\":\"map\",\"items\":{}} sends {\"items\":{},\"kind\":\"map\"}. depSchema, with dependencies {\"kind\":{\"properties\":{\"items\":{\"type\":\"array\"}}}}: {\"kind\":\"list\",\"items\":[]} sends {\"items\":[],\"kind\":\"list\"}, and {\"items\":[]}, which lacks kind, sends {\"items\":{}} because no schema then types items."
  },
  {
   "id": "AC-4",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts",
   "test_tier": "integration",
   "verification_service": "the committed lua-rex.e2e.test.ts suite: isolated rex 1.0.0-preview.1 servers running the generated Lua, fixture-cli.ts as the real rex.exec child, and the real filesystem and git history",
   "scenario": {
    "id": "TASK-11.AC-4",
    "test_tier": "integration",
    "verification_service": "the committed lua-rex.e2e.test.ts suite: isolated rex 1.0.0-preview.1 servers running the generated Lua, fixture-cli.ts as the real rex.exec child, and the real filesystem and git history",
    "negative_control": {
     "would_fail_if": [
      "an existing test is deleted or skipped (removed) to make the run pass",
      "the empty-table choice is hardcoded to `[]` (a stub): items `{\"type\":\"object\"}` called with `[{}]` sends `[[]]`, and `{\"type\":\"object\"}` called with `{\"x\":[]}` sends `{\"x\":[]}`",
      "a TASK-11 test name holds `AC-2`: TASK-02's `-t \"AC-2\"` selects 2 tests, so its filter is no longer unchanged"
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
        "run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts` on the start tree and record it passing with `0 fail` (the baseline); add the `TASK-11 guaranteed:` test and run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 guaranteed\"` on the unchanged src: it passes, because these bytes are already right, and the log is the baseline it guards",
        "after AC-1 to AC-3, run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts` on the clean candidate, then `git diff --numstat 2deaf91 -- packages/rex-codegen/test/lua-rex.e2e.test.ts`, then each of TASK-02's six filters `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"AC-<n>\"` for n = 1 to 6",
        "on a throwaway copy of the candidate, make R.encode_json_value write `[]` for every empty table and run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t \"TASK-11 guaranteed\"`: it exits 1; keep that log and never commit the mutation",
        "run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts` a second time on the clean candidate and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts` exits 0 with `0 fail` and `Ran 10 tests across 1 file`: TASK-02's 6 and TASK-11's 4",
        "the `TASK-11 guaranteed:` test passes with its 11 calls sending their exact bytes, among them `{\"x\":[]}` for additionalProperties `{\"type\":\"array\"}`, `[{}]` for items `{\"type\":\"object\"}`, `[\"a\",[],{}]` for the tuple, `{\"children\":[{\"children\":[{\"children\":[]}]}]}` for Node and `{\"x\":{}}` for `{\"type\":\"object\"}`",
        "`git diff --numstat 2deaf91 -- packages/rex-codegen/test/lua-rex.e2e.test.ts` reports `0` deleted lines",
        "each of TASK-02's filters, `-t \"AC-1\"` to `-t \"AC-6\"` on lua-rex.e2e.test.ts, prints `Ran 1 test` and `0 fail`"
       ],
       "must_not_observe": [
        "an existing test edited, skipped or deleted (any deleted line in lua-rex.e2e.test.ts)",
        "a changed file outside `packages/rex-codegen/src/plugins/rex-lua/preflight.ts` and `packages/rex-codegen/test/lua-rex.e2e.test.ts`, or a changed line of preflight.ts outside resolve_child_schema and the helper directly above it",
        "`grep -c 'TASK-11' packages/rex-codegen/test/lua-rex.e2e.test.ts` printing 0 (the start state: no TASK-11 test)",
        "`Ran 2 tests` for any of TASK-02's `-t \"AC-<n>\"` filters"
       ]
      }
     }
    ]
   },
   "text": "The promise is a closed list, the shapes TASK-02 guarantees keep their bytes, and nothing else changes. The encoder's lookup is TASK-02's AC-2 lookup plus AC-1 to AC-3 of this task, and the guarantee covers the shapes those criteria name. Any other shape gets no promise, and a review finding about one is out of scope for this task: patternProperties, and branches or an if told apart only by a pattern or by a recursive $ref past AC-5's first repeat (Lua cannot decide them, ask-19); an if whose answer depends on the empty member itself; not; contains; a type naming both array and object; and schemas no single kind satisfies. A further shape needs a new owner-authorized task. A TASK-11 test asserts, by AC-1's exact-bytes check, the shapes TASK-02's AC-2 guarantees (ask-19's table): properties {\"items\":{\"type\":\"array\"},\"dict\":{\"type\":\"object\"}} sends {\"dict\":{},\"items\":[]}; additionalProperties {\"type\":\"array\"} sends {\"x\":[]} and {\"type\":\"object\"} sends {\"x\":{}}; items {\"type\":\"array\"} sends [[]] and {\"type\":\"object\"} sends [{}]; tuple items [string, array, object] sends [\"a\",[],{}]; additionalItems {\"type\":\"array\"} past a one-string tuple sends [\"a\",[]]; a $ref to Holder, whose items is a $ref to List {\"type\":\"array\"}, sends {\"dict\":{},\"items\":[]}, and a param that is a $ref to List sends []; the recursive Node, three levels deep, sends {\"children\":[{\"children\":[{\"children\":[]}]}]}; and {\"type\":\"object\"} called with {\"x\":[]} sends {\"x\":{}}, because no schema names x. Every existing test in lua-rex.e2e.test.ts passes unchanged, TASK-02's AC-1 to AC-6 among them, and the file only gains lines: `git diff --numstat 2deaf91 -- packages/rex-codegen/test/lua-rex.e2e.test.ts` reports 0 deleted lines. No TASK-11 test or describe name holds \"AC-\" followed by a digit, so each of TASK-02's filters, -t \"AC-1\" to -t \"AC-6\", still selects exactly 1 test. In preflight.ts only resolve_child_schema and a new local helper placed directly above it change: every other line stays as TASK-02 landed it, the Lua preflight's checks (TASK-02 AC-5) included."
  }
 ]
}
-->

## Out of scope

- The shapes Lua cannot decide: patternProperties, and branches or an if told apart only by a pattern or by a recursive $ref past TASK-02 AC-5's first repeat. No task in this sprint owns them (ask-19).
- The shapes on neither list: not, contains, a type naming both array and object, an if whose answer depends on the empty member itself, and schemas no single kind satisfies (for example allOf of an array schema and an object schema). AC-4's stop rule covers them.
- The empty choice for a param's own top-level value. TASK-02's AC-2 already covers it, through `R.choose_empty_table_kind()` on the param schema.
- The Lua preflight's checks (`R.validate_value()`, TASK-02 AC-5), the null rule, safe integers, argv and the timeout. They stay as TASK-02 landed them.
- fixture-cli.ts, helpers.ts, index.ts, runners.ts, escape.ts and conformance.ts (TASK-10, in flight). None changes, and none is in `> Files:`.

## Risks

- `pairs()` visits dependencies entries in no fixed order. The order cannot change the bytes: the choice needs every collected schema to hold (`R.validate_value()` over the allOf) and prefers an array when any of them does (`R.schema_prefers_array()`), and neither answer depends on order.
- The if check runs `R.validate_value()` on the whole enclosing value, the empty member included. When if itself names that member, its answer depends on the choice being made, so AC-4 gives that shape no promise.
- When no single kind satisfies the collected schemas, `R.choose_empty_table_kind()` falls back to its first pick and the module CLI refuses the call with -32602. No value satisfies such a schema, so no right answer exists.
- The generated Lua runtime grows by about 28 lines. Two generations stay byte-identical (TASK-02 AC-1), and no committed file holds generated Lua: TASK-03, TASK-07 and TASK-08 generate it when they run.
- Each TASK-11 test starts two isolated Rex servers and took 2 to 4 s in the planner's probe. Give each test a 60_000 ms timeout, as the file's other tests have.

## Verification posture

Per the Supreme Rule: this task is complete only when every AC is verified against the real services its row names: isolated rex 1.0.0-preview.1 servers running the generated Lua, fixture-cli.ts as the real rex.exec child, and the real filesystem. A criterion whose proof is a stub, a skip or a mocked Rex is not met. Attach one proof row per AC: the command verbatim, its exit code, the RED and GREEN artifact paths, and the line showing the real Rex and fixture-cli processes ran (the exact echoed request line). Every RED and GREEN log records `git rev-parse HEAD`, `git status --porcelain`, `bun --version` and `rex version` before the command, and `EXIT_CODE=<n>` after it. A GREEN log runs on the clean commit under review: its HEAD is that commit, and its `git status --porcelain` output is empty.

## Agent instructions

1. Start from the trunk. TASK-02 landed at 446c9a1 and recorded completion at 2deaf91. Check the base: `git diff --stat 2deaf91 HEAD -- packages/rex-codegen/src/plugins/rex-lua/preflight.ts packages/rex-codegen/test/lua-rex.e2e.test.ts` prints nothing. If it prints anything, report it under `deviations` and work from what is there.
2. Write the tests first. Append to the end of lua-rex.e2e.test.ts one helper function and one `describe` named starting `TASK-11:`, with four tests whose own names start with `TASK-11 allOf:`, `TASK-11 siblings:`, `TASK-11 conditionals:` and `TASK-11 guaranteed:`. Each verify selects its test by that prefix, and a `-t` filter that matches no test exits 1.
   - No TASK-11 test or describe name may hold "AC-" followed by a digit. TASK-02's verify filters are `-t "AC-1"` to `-t "AC-6"` on this file, and the planner's first draft named a test "TASK-02 AC-2's guaranteed shapes", which made `-t "AC-2"` select 2 tests.
   - The helper takes a label, a map of param name to schema, a list of cases `{param, value, sent}`, and optional components. It builds a one-method document: method `echo.request`, `paramStructure` "by-name", `x-rex-mutating` false, every param optional, result `{"type":"object"}`, and `components.schemas` from the argument. It parses that document with `parseOpenRpcDocument()`, builds the model with `openRpcToCliModel(doc, { inputId: "t11", command: FIXTURE_CLI_PATH })`, writes `generateRexLua([model])` to a temp file, and checks `runRexConfigCheck()` exits 0.
   - The helper then starts two isolated Rex servers on that Lua with `startIsolatedRex()` and adds both to `activeRexServers`, so `afterEach` stops them. One server's `FIXTURE_DOC` is the same document with every param schema replaced by `{}`, so fixture-cli echoes any bytes. The other server's `FIXTURE_DOC` is the real document.
   - For each case, on both servers, call `doAction("t11_echo_request", { [param]: value })`, assert exit 0, and assert with `toBe` that `rawStdin` equals `{"jsonrpc":"2.0","id":1,"method":"echo.request","params":{<param>:<sent>}}` plus "\n".
   - Use the schemas and cases written in AC-1 to AC-4 as they are, with these param names: allOfArrSecond, allOfArrFirst, allOfObj, allOfRefs and allOfElems (AC-1); propsAnyOf, propsAllOf, propsOneOf, addlAllOf and itemsAnyOf (AC-2); ifThen, ifElse and depSchema (AC-3); props, addlArr, addlObj, itemsArr, itemsObj, tuple, addlItems, holder, list, node and open (AC-4). Give AC-1's components OpenItems (O) and ArrItems (A). Give AC-4's components Holder `{"type":"object","properties":{"items":{"$ref":"#/components/schemas/List"},"dict":{"type":"object"}}}`, List `{"type":"array"}` and Node `{"type":"object","properties":{"children":{"type":"array","items":{"$ref":"#/components/schemas/Node"}}}}`.
   - Write the ifThen and ifElse schemas with `JSON.parse` of a string literal. Biome's `noThenProperty` rule refuses an object literal with a `then` key, and conformance.test.ts writes its if/then schemas the same way.
   - Use the file's `test` (its `skipIf` wrapper), as the other tests do, and give each test a 60_000 ms timeout.
   - Do not change any existing line of the file.
3. RED logs.
   - AC-1 to AC-3: run each verify on the unchanged src. Each fails: AC-1 on allOfArrSecond, AC-2 on propsAnyOf, AC-3 on ifThen with kind list.
   - AC-4 guards bytes that are already right, so it has no RED log. Record its baseline: the whole file and `-t "TASK-11 guaranteed"` on the start tree, both passing.
   - Take the mutation controls each scenario names on throwaway copies, and never commit a mutation.
4. Make the change, all of it in preflight.ts, inside the array of lines that `renderPreflightHelpersLua()` returns. Replace the `resolve_child_schema` function (from `local function resolve_child_schema` to its `end`, just before `function R.encode_json_value`) with this Lua, quoting each line as the lines around it are quoted:

   ```lua
   -- Collects every schema that applies to member `key` of `value` (allOf conjuncts, sibling
   -- combinators, if/then/else and schema-form dependencies), so the empty-table choice meets them all.
   local function collect_child_schemas(value, schema, defs, key, seen, out)
     if schema == nil then return end
     if schema._ref ~= nil then
       if seen[schema._ref] then return end
       seen[schema._ref] = true
       collect_child_schemas(value, defs[schema._ref], defs, key, seen, out)
       seen[schema._ref] = nil
       return
     end
     if type(key) == "number" then
       if schema.item_schema ~= nil then
         out[#out + 1] = schema.item_schema
       elseif schema.tuple_items ~= nil then
         if key <= schema.tuple_n then
           out[#out + 1] = schema.tuple_items[key]
         elseif schema.additional_items_schema ~= nil then
           out[#out + 1] = schema.additional_items_schema
         end
       end
     else
       if schema.properties ~= nil and schema.properties[key] ~= nil then
         out[#out + 1] = schema.properties[key]
       elseif schema.additional_props_schema ~= nil then
         out[#out + 1] = schema.additional_props_schema
       end
       if schema.dependencies ~= nil then
         for dk, dep in pairs(schema.dependencies) do
           if dep._schema ~= nil and value[dk] ~= nil then
             collect_child_schemas(value, dep._schema, defs, key, seen, out)
           end
         end
       end
     end
     if schema.allOf ~= nil then
       for i = 1, #schema.allOf do
         collect_child_schemas(value, schema.allOf[i], defs, key, seen, out)
       end
     end
     -- Use the parent value to choose a branch before looking up its child schema.
     if schema.anyOf ~= nil then
       collect_child_schemas(value, select_encoding_branch(value, schema.anyOf, defs), defs, key, seen, out)
     end
     if schema.oneOf ~= nil then
       collect_child_schemas(value, select_encoding_branch(value, schema.oneOf, defs), defs, key, seen, out)
     end
     if schema.if_schema ~= nil then
       local ok, uncertain = R.validate_value(value, schema.if_schema, defs, "", {}, {})
       if ok and not uncertain then
         collect_child_schemas(value, schema.then_schema, defs, key, seen, out)
       elseif not ok then
         collect_child_schemas(value, schema.else_schema, defs, key, seen, out)
       end
     end
   end

   local function resolve_child_schema(value, schema, defs, key, seen)
     local out = {}
     collect_child_schemas(value, schema, defs, key, seen, out)
     if #out <= 1 then return out[1] end
     return { allOf = out }
   end
   ```

   - The planner's probe needed 47 added lines and 19 deleted lines in preflight.ts, all between `select_encoding_branch` and `R.encode_json_value`. Change nothing else: not `R.validate_value()`, `R.choose_empty_table_kind()`, `R.schema_prefers_array()`, `select_encoding_branch`, `serializeSchemaForLua()` or the rest of the encoder.
5. Every GREEN log is fresh, on the clean commit under review, with the identity lines from `## Verification posture`. Run each verify twice. Also run TASK-02's six filters, `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t "AC-<n>"` for n = 1 to 6, and record that each prints `Ran 1 test`.
6. Before you hand off, run the five gates in AGENTS.md (`bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck`, `bun test`, `bash scripts/check-workflows.sh`) on the clean commit, with `REX_AUTOSTART=0` set for `bun test`. Every gate exits 0 and `bun test` reports `0 fail`. Do not pin the root test count: other tasks may land tests first.
7. Do not edit any task file, SPRINT.md, or any file outside `> Files:`.

## Reading list

1. TASK-02.md: AC-2 and AC-5, and the `## Amendments` entry for ask-19 (the split that names this task, with the planner's shape table).
2. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-02/triage-4.json`, and finding F-TASK-02-16 in `cycle-8.verdict.json` beside it. The reviewer's reproduction is in `TASK-02/evidence/reviewer-cycle-8-r0/`: `nested-encoding.ts` and `nested-encoding.log`. The owner's answer is `TASK-02/owner-answer-q-01-08.json`.
3. packages/rex-codegen/src/plugins/rex-lua/preflight.ts at 2deaf91 [PRIMARY PATTERN]:
   - lines 134-284: `serializeSchemaForLua()`, which names the Lua fields the collector reads (`item_schema`, `tuple_items`, `tuple_n`, `additional_items_schema`, `properties`, `additional_props_schema`, `dependencies` with `_keys` or `_schema`, `allOf`, `anyOf`, `oneOf`, `if_schema`, `then_schema`, `else_schema`).
   - lines 391-410: `R.choose_empty_table_kind()`, the [] or {} choice this task feeds.
   - lines 761-796 and 852-889: how `R.validate_value()` reads dependencies, allOf and if/then/else. Read only.
   - lines 986-1030: `R.schema_prefers_array()`, which prefers an array when any allOf conjunct does.
   - lines 1032-1076: `select_encoding_branch` and `resolve_child_schema`, the function this task replaces.
   - lines 1078-1125: `R.encode_json_value()`, which calls `resolve_child_schema` for every member and element.
4. packages/rex-codegen/test/lua-rex.e2e.test.ts at 2deaf91: the imports (lines 1-29), `createTempDir()` (line 45), `discoverFixtureDoc()` and the `test` wrapper (lines 465-477), and the AC-2 test (lines 642-850), whose choice and tuple calls show the exact-bytes assertion this task repeats.
5. packages/rex-codegen/test/helpers.ts: `luaToolSkip()` (line 10), `runRexConfigCheck()` (line 103), `startIsolatedRex()` and `doAction` (lines 152-298), and `unwrapRexStringStdout()` (line 368). Read only.
6. packages/rex-codegen/test/fixtures/fixture-cli.ts: `validateSchemaValue()` (line 167), which checks allOf, anyOf and oneOf but not if/then/else or dependencies, and the echo.request handler (lines 1063-1071). Read only.
7. AGENTS.md (root): `## Verification gates`.

## Coding standards

- Tests drive the real generated Lua through isolated Rex servers with fixture-cli.ts as the child, through the helpers in helpers.ts. No mocked Rex, no stand-alone Lua interpreter, and no direct call into the Lua runtime.
- Assert the exact request line with `toBe`. fixture-cli's exit code is not the check.
- One change in preflight.ts: the collector and the new `resolve_child_schema`. No new TypeScript, no new dependency.
- Append the TASK-11 tests. No existing line of lua-rex.e2e.test.ts changes.
- Keep the diff minimal. Biome 2.6.9 clean.

## Planner probe

Probed 2026-12-03 on an export of trunk 428e565 (`git archive`, then `bun install --frozen-lockfile`), with Bun 1.4.2 and rex 1.0.0-preview.1 installed. preflight.ts and lua-rex.e2e.test.ts there are byte-identical to 2deaf91.

- **Start state.** Four draft tests named as in agent instruction 2 ran on the unchanged src. The allOf, siblings and conditionals tests failed, and the guaranteed test passed. The 11 calls in `## Context` sent `{}` where `[]` is needed. The fixture-cli serving the real schemas answered -32602 for the 8 allOf, anyOf and oneOf rows, and exit 0 for the if/then, if/else and dependencies rows.
- **With the change in agent instruction 4** (47 lines added and 19 deleted in preflight.ts): all four tests passed, and every call exited 0 from both fixture-cli documents with the exact bytes AC-1 to AC-4 name.
- **Negative controls.** Each ran on the candidate with one mutation:
  - `resolve_child_schema` returning only its first collected schema: the allOf, siblings and conditionals tests fail, and the guaranteed test passes.
  - The if/then/else block removed: only the conditionals test fails.
  - Dependencies applied without their key: only the conditionals test fails, on depSchema without kind.
  - Every empty table written as `[]`: all four tests fail.
- **Name collision.** The first draft named the guaranteed test after "TASK-02 AC-2", and TASK-02's `-t "AC-2"` then selected 2 tests. After the rename, each of TASK-02's six filters selected 1 test and passed, and each `-t "TASK-11 <name>"` filter selected 1 test.
- **Gates.** `REX_AUTOSTART=0 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts` gave 10 pass, 0 fail. Root `REX_AUTOSTART=0 bun test` gave 116 pass, 0 fail. `bun run lint` (53 files, after Biome formatted the draft and the if/then schemas moved to `JSON.parse`), `bun run typecheck` and `bash scripts/check-workflows.sh` exited 0. Gate step 2's command exited 0 with `probes=21/21`. The test file gained 255 lines and lost 0.
- **Contract checks.** `validate_scenario.py` on this contract: 4 scenarios, 0 violations. `check_verify_commands.py`: no findings; this repo declares no test-command templates.

## Handoff

```json
{
  "task": "TASK-11",
  "commit_sha": "c7a0b324864706821648191351b17e723e21ed15",
  "done": "Replaced resolve_child_schema in packages/rex-codegen/src/plugins/rex-lua/preflight.ts (lines 1042-1103; +47/-19 lines vs 2deaf91, touching nothing else in the file) with collect_child_schemas + resolve_child_schema so nested empty-table encoding collects every applicable child schema across $ref, properties/additionalProperties, items/tuple items/additionalItems, allOf conjuncts, sibling anyOf/oneOf branches selected via select_encoding_branch, if/then/else checked via R.validate_value, and schema-form dependencies whose trigger key is present, returning { allOf = out } when multiple schemas apply. Appended runTask11Cases and the four TASK-11 integration tests (allOf, siblings, conditionals, guaranteed) to packages/rex-codegen/test/lua-rex.e2e.test.ts (+302/-0 lines vs 2deaf91, zero AC-<n> collisions), and in cycle 2 resolved F-TASK-11-1 by declaring errors: [] on echo.request inside runTask11Cases (packages/rex-codegen/test/lua-rex.e2e.test.ts:1986), after which all eight generated open and strict fixture documents passed openrpc-linter validate (exit 0) and openrpc-linter lint -r openrpc/rules.yml (all 23 rules passed, exit 0; RED in implementer-cycle-2/red/f-task-11-1-openrpc-lint.log, GREEN in implementer-cycle-2/green/f-task-11-1-openrpc-lint.log). Verified fresh two-run deterministic GREEN receipts on clean commit c7a0b324864706821648191351b17e723e21ed15 for all four ACs plus all six TASK-02 AC-1..AC-6 filters, retained cycle-1 start-state RED logs, AC-4 baseline, and all five throwaway negative-control mutations, and passed all five AGENTS.md gates (implementer-cycle-2/green/gates.log: bun install --frozen-lockfile, Biome 2.6.9 across 53 files, tsc across both workspaces, REX_AUTOSTART=0 bun test 116 pass / 0 fail across 8 files, and scripts/check-workflows.sh).",
  "deviations": [],
  "concerns": [],
  "findings": [
    "In packages/rex-codegen/src/plugins/rex-lua/preflight.ts:1042-1103, changing only collect_child_schemas and resolve_child_schema (+47/-19 lines) fixed all 11 failing nested empty-table cases across allOf, sibling combinators, if/then/else, and schema-form dependencies while leaving R.validate_value, R.choose_empty_table_kind, R.schema_prefers_array, select_encoding_branch, and serializeSchemaForLua unmodified.",
    "In packages/rex-codegen/test/lua-rex.e2e.test.ts:1948-2248, appending runTask11Cases (with errors: [] declared on echo.request at line 1986 for F-TASK-11-1) and the TASK-11 describe block added 302 lines and deleted 0 lines relative to 2deaf91, keeping all six TASK-02 filters (-t \"AC-1\" through -t \"AC-6\") selecting exactly 1 passing test each.",
    "All eight OpenRPC 1.4.1 open and strict documents produced by runTask11Cases at commit c7a0b324864706821648191351b17e723e21ed15 pass both openrpc-linter validate (exit 0) and openrpc-linter lint -r openrpc/rules.yml (all 23 rules passed, exit 0) in implementer-cycle-2/green/f-task-11-1-openrpc-lint.log, after reproducing the cycle-1 method-errors failure across all eight documents in implementer-cycle-2/red/f-task-11-1-openrpc-lint.log.",
    "Cycle-1 start-tree baseline (implementer-cycle-1/red/ac-4-baseline.log) and all five negative-control mutations on isolated git-archive copies (implementer-cycle-1/red/ac-1-mutation-first-only.log, ac-2-mutation-props-early-return.log, ac-3-mutation-no-if-then-else.log, ac-3-mutation-deps-unconditional.log, and ac-4-mutation-always-array.log) remain preserved unmodified.",
    "All five AGENTS.md workspace verification gates exited 0 on clean commit c7a0b324864706821648191351b17e723e21ed15 in implementer-cycle-2/green/gates.log (Bun 1.4.2, Biome 2.6.9 53 files / 0 fixes, tsc typecheck 0 errors, REX_AUTOSTART=0 bun test 116 pass / 0 fail across 8 files, bash scripts/check-workflows.sh exit 0)."
  ],
  "scope_impact": [],
  "feedback": []
}
```
