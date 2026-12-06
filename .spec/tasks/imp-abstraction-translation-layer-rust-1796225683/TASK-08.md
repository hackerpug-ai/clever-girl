# TASK-08: Write the four docs and keep them true with a docs test

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: docs
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-07 (the docs quote outputs proven by 07's receipt run)
> Files: docs/how-it-works.md, docs/building-modules.md, CONTRIBUTING.md, AGENTS.md, README.md, packages/rex-codegen/README.md, packages/rex-codegen/test/docs.test.ts
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts, chunk T8)

## Context

This task writes the four documents (docs/how-it-works.md, docs/building-modules.md, CONTRIBUTING.md, the root AGENTS.md) and the README rows, and pins them true with a docs test that runs the walkthrough commands and compares the tables against the code constants.

Root cause summary: Lua generation is coupled inside clever-girl's Bun network-client builder (src/builder.ts:340 -> src/lua-generator.ts) with no OpenRPC-only Rust generator framework (dual OpenRPC + direct argv CLI readers, unified config, dual near-source/bundle presets), no generic x-http JSON-RPC pass-through CLI supporting bundled/unbundled packaging with file_env/hooks, no OpenRPC 1.4.1 lint gate, and no docs/how-it-works.md, docs/building-modules.md, updated CONTRIBUTING.md, or root AGENTS.md.

The owner asked for an abstraction of the translation layer: one tool that reads any command-line program with a strongly typed interface and writes Rex Lua actions that match that interface and run the program through rex.exec. Today that logic is coupled inside clever-girl's network-client builder (src/builder.ts -> src/lua-generator.ts), with no OpenRPC contract, no generic JSON-RPC module runtime, no lint gate and no docs. The owner's pinned decisions D1-D19 rebuild it in TypeScript on Bun, OpenRPC as the only generator input contract, modules translate their own source contracts.

Task order follows the binding scope's depends_on.

For full reproduction evidence, considered alternatives, challenger notes and the pinned decisions D1-D19, READ the binding scope named on the `> Scope:` line above (durable ScopeState JSON per brain/docs/SCOPESTATE-CONTRACT.md). That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: docs/building-modules.md contains, word for word, "A module is any executable that speaks the clever-girl-module/v1 protocol over stdin and stdout. Adding one never requires changing the generator." It also contains examples/python-module/module.py byte for byte. The docs test checks both.
- [ ] AC-2: Runnable minimal module walkthrough, every block run by the docs test against the Python example with its real output compared byte for byte (after replacing the temp dir with a fixed placeholder): the exact clever-girl-module/v1 request and response JSON (generate and check modes, services[], env_ref_groups, watch_paths); the files it writes and their paths; --check's drift output; `printf '{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}\n' | python3 counter_cli.py`; a counter_add call and its reply; refusals with their replies (notification: no output, exit 2; batch -> -32600; second frame -> -32600; by 0 -> -32602; unset COUNTER_FILE -> -32092); and the conformance command `bun packages/rex-codegen/src/conformance.ts --document counter.openrpc.json -- python3 counter_cli.py` with its output.
- [ ] AC-3: building-modules.md and AGENTS.md also carry the following, and the docs test parses the two tables and compares them with the code: the framing rules exactly as T6 AC3; the pinned error table (code | name | when | executed | Lua error), equal to rex-codegen's Lua mapping constants, while T6 checks the network runtime's constants against the same table; an x- extension table (field | where | type | default | read by): x-rex-mutating, x-rex-keywords, x-rex-category, x-rex-timeout-ms, x-rex-auth, x-http, x-http-in; the supported schema keywords and the only $ref form (#/components/<kind>/<name>), with the hoisting rule; null and empty collections (Lua never sends null; [] for empty arrays; 204 and void tRPC results are a present null; a required param that admits null is refused at generation); hook failure outcomes (-32092 before send, -32097 after a successful call); tRPC re-coding by HTTP status; the param-count policy (rule id param-count-limit, ignored, with the reason).
- [ ] AC-4: how-it-works.md, CONTRIBUTING.md (no Cargo, two packages, toolchain, gate commands including `bun run test` (which includes the linter and conformance gates) and the REQUIRE_REX=1 REQUIRE_HOME_ONE=1 receipt run), the completed root AGENTS.md (R3 Findings 4 and 5, extension recipes) and the README rows for both packages carry the sections listed under docs. Every gate command in CONTRIBUTING.md and AGENTS.md exits 0 when run from the repo root.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | docs/building-modules.md contains, word for word, \"A module is any executable that speaks the clever-girl-module/v1 protocol over stdin and stdout. | AC-1 | `bun test packages/rex-codegen/test/docs.test.ts -t "AC-1"` | [ ] TRUE [ ] FALSE |
| 2 | Runnable minimal module walkthrough, every block run by the docs test against the Python example with its real output compared byte for byte (after replacing the temp dir with a fixed placeholder): the exact clever-girl-module/v1 request an… | AC-2 | `bun test packages/rex-codegen/test/docs.test.ts -t "AC-2"` | [ ] TRUE [ ] FALSE |
| 3 | building-modules.md and AGENTS.md also carry the following, and the docs test parses the two tables and compares them with the code: the framing rules exactly as T6 AC3; the pinned error table (code | AC-3 | `bun test packages/rex-codegen/test/docs.test.ts -t "AC-3"` | [ ] TRUE [ ] FALSE |
| 4 | how-it-works.md, CONTRIBUTING.md (no Cargo, two packages, toolchain, gate commands including `bun run test` (which includes the linter and conformance gates) and the REQUIRE_REX=1 REQUIRE_HOME_ONE=1 receipt run), the completed root AGENTS.m… | AC-4 | `bun install --frozen-lockfile && bun test packages/rex-codegen/test/docs.test.ts -t "AC-4" && bun run lint && bun run typecheck && ./node_modules/.bin/openrpc-linter validate openrpc/fixtures/trpc-router.openrpc.json && bun run test && bash scripts/check-workflows.sh && REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-08",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "After T7: the receipt run (REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test) passes and its output is quoted; docs/, CONTRIBUTING.md, README.md and the root AGENTS.md still hold only pre-improvement content or do not exist.",
   "seed_method": "cli",
   "records": [
    "`test -f docs/building-modules.md` exits 1",
    "`test -f docs/how-it-works.md` exits 1",
    "`test -f packages/rex-codegen/test/docs.test.ts` exits 1",
    "`test -f examples/python-module/module.py` exits 0 (T4 landed it)",
    "the receipt run passed in T7 with TIMING lines quoted"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "docs/how-it-works.md",
   "docs/building-modules.md",
   "CONTRIBUTING.md",
   "AGENTS.md",
   "README.md",
   "packages/rex-codegen/README.md",
   "packages/rex-codegen/test/docs.test.ts"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "bun test packages/rex-codegen/test/docs.test.ts -t \"AC-1\"",
   "test_tier": "integration",
   "verification_service": "real files read by the docs test",
   "scenario": {
    "id": "TASK-08.AC-1",
    "test_tier": "integration",
    "verification_service": "real files read by the docs test",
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/docs.test.ts -t \"AC-1\"` against real files read by the docs test",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "docs/building-modules.md contains, word for word, \"A module is any executable that speaks the clever-girl-module/v1 protocol over stdin and stdout.",
        "`bun test packages/rex-codegen/test/docs.test.ts -t \"AC-1\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "docs/building-modules.md contains, word for word, \"A module is any executable that speaks the clever-girl-module/v1 protocol over stdin and stdout. Adding one never requires changing the generator.\" It also contains examples/python-module/module.py byte for byte. The docs test checks both."
  },
  {
   "id": "AC-2",
   "verify": "bun test packages/rex-codegen/test/docs.test.ts -t \"AC-2\"",
   "test_tier": "integration",
   "verification_service": "python3 + the Python example module + T2's conformance command",
   "scenario": {
    "id": "TASK-08.AC-2",
    "test_tier": "integration",
    "verification_service": "python3 + the Python example module + T2's conformance command",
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/docs.test.ts -t \"AC-2\"` against python3 + the Python example module + T2's conformance command",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Runnable minimal module walkthrough, every block run by the docs test against the Python example with its real output compared byte for byte (after replacing the temp dir with a fixed placeholder): the exact clever-girl-",
        "python3 counter_cli.py`; a counter_add call and its reply; refusals with their replies (notification: no output, exit 2; batch -> -32600; second frame -> -32600; by 0 -> -32602; unset COUNTER_FILE -> -32092); and the con",
        "`bun test packages/rex-codegen/test/docs.test.ts -t \"AC-2\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "Runnable minimal module walkthrough, every block run by the docs test against the Python example with its real output compared byte for byte (after replacing the temp dir with a fixed placeholder): the exact clever-girl-module/v1 request and response JSON (generate and check modes, services[], env_ref_groups, watch_paths); the files it writes and their paths; --check's drift output; `printf '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"rpc.discover\"}\\n' | python3 counter_cli.py`; a counter_add call and its reply; refusals with their replies (notification: no output, exit 2; batch -> -32600; second frame -> -32600; by 0 -> -32602; unset COUNTER_FILE -> -32092); and the conformance command `bun packages/rex-codegen/src/conformance.ts --document counter.openrpc.json -- python3 counter_cli.py` with its output."
  },
  {
   "id": "AC-3",
   "verify": "bun test packages/rex-codegen/test/docs.test.ts -t \"AC-3\"",
   "test_tier": "integration",
   "verification_service": "real files + rex-codegen source constants",
   "scenario": {
    "id": "TASK-08.AC-3",
    "test_tier": "integration",
    "verification_service": "real files + rex-codegen source constants",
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/docs.test.ts -t \"AC-3\"` against real files + rex-codegen source constants",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "building-modules.md and AGENTS.md also carry the following, and the docs test parses the two tables and compares them with the code: the framing rules exactly as T6 AC3; the pinned error table (code",
        "Lua error), equal to rex-codegen's Lua mapping constants, while T6 checks the network runtime's constants against the same table; an x- extension table (field",
        "read by): x-rex-mutating, x-rex-keywords, x-rex-category, x-rex-timeout-ms, x-rex-auth, x-http, x-http-in; the supported schema keywords and the only $ref form (#/components/<kind>/<name>), with the hoisting rule; null a",
        "`bun test packages/rex-codegen/test/docs.test.ts -t \"AC-3\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)"
       ]
      }
     }
    ]
   },
   "text": "building-modules.md and AGENTS.md also carry the following, and the docs test parses the two tables and compares them with the code: the framing rules exactly as T6 AC3; the pinned error table (code | name | when | executed | Lua error), equal to rex-codegen's Lua mapping constants, while T6 checks the network runtime's constants against the same table; an x- extension table (field | where | type | default | read by): x-rex-mutating, x-rex-keywords, x-rex-category, x-rex-timeout-ms, x-rex-auth, x-http, x-http-in; the supported schema keywords and the only $ref form (#/components/<kind>/<name>), with the hoisting rule; null and empty collections (Lua never sends null; [] for empty arrays; 204 and void tRPC results are a present null; a required param that admits null is refused at generation); hook failure outcomes (-32092 before send, -32097 after a successful call); tRPC re-coding by HTTP status; the param-count policy (rule id param-count-limit, ignored, with the reason)."
  },
  {
   "id": "AC-4",
   "verify": "bun install --frozen-lockfile && bun test packages/rex-codegen/test/docs.test.ts -t \"AC-4\" && bun run lint && bun run typecheck && ./node_modules/.bin/openrpc-linter validate openrpc/fixtures/trpc-router.openrpc.json && bun run test && bash scripts/check-workflows.sh && REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test",
   "test_tier": "integration",
   "verification_service": "real files read by the docs test, then Bun, Biome, tsc, the OpenRPC linter, check-workflows.sh and the live receipt (isolated Rex, local Home One Workers) run from the documented commands",
   "scenario": {
    "id": "TASK-08.AC-4",
    "test_tier": "integration",
    "verification_service": "real files read by the docs test, then Bun, Biome, tsc, the OpenRPC linter, check-workflows.sh and the live receipt (isolated Rex, local Home One Workers) run from the documented commands",
    "negative_control": {
     "would_fail_if": [
      "the fix is reverted (the defect reproduces on the reverted tree)",
      "the CLI under test is a stub that answers canned replies instead of running (mock/stub)",
      "the named verification service is absent or disconnected (connection refused)",
      "a document lacks a section AC-4 lists, or a `## Verification gates` command block in CONTRIBUTING.md or AGENTS.md differs from the six documented commands this verify runs (the docs test fails before any gate runs)"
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
        "write the AC-4 case of docs.test.ts first, add only that test file to the start tree and run this verify there: it exits 1 at the docs test for this criterion's own reason (docs/how-it-works.md is absent, ENOENT) and no later command runs",
        "implement the criterion in the task's named files, then run `bun install --frozen-lockfile && bun test packages/rex-codegen/test/docs.test.ts -t \"AC-4\" && bun run lint && bun run typecheck && ./node_modules/.bin/openrpc-linter validate openrpc/fixtures/trpc-router.openrpc.json && bun run test && bash scripts/check-workflows.sh && REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test` from the repo root against real files read by the docs test, then Bun, Biome, tsc, the OpenRPC linter, check-workflows.sh and the live receipt (isolated Rex, local Home One Workers) run from the documented commands",
        "run the same command a second time: it exits 0 again and the docs test's AC-4 output is unchanged (the live suites' durations and TIMING values may differ and are not compared)"
       ]
      },
      "end_state": {
       "must_observe": [
        "how-it-works.md, CONTRIBUTING.md (no Cargo, two packages, toolchain, gate commands including `bun run test` (which includes the linter and conformance gates) and the REQUIRE_REX=1 REQUIRE_HOME_ONE=1 receipt run), the com",
        "Every gate command in CONTRIBUTING.md and AGENTS.md exits 0 when run from the repo root.",
        "`bun install --frozen-lockfile && bun test packages/rex-codegen/test/docs.test.ts -t \"AC-4\" && bun run lint && bun run typecheck && ./node_modules/.bin/openrpc-linter validate openrpc/fixtures/trpc-router.openrpc.json && bun run test && bash scripts/check-workflows.sh && REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "a RED run of this verify that exits 0 on the start tree (the old lint, typecheck and validate chain did, because it reads none of the documents)"
       ]
      }
     }
    ]
   },
   "text": "how-it-works.md, CONTRIBUTING.md (no Cargo, two packages, toolchain, gate commands including `bun run test` (which includes the linter and conformance gates) and the REQUIRE_REX=1 REQUIRE_HOME_ONE=1 receipt run), the completed root AGENTS.md (R3 Findings 4 and 5, extension recipes) and the README rows for both packages carry the sections listed under docs. Every gate command in CONTRIBUTING.md and AGENTS.md exits 0 when run from the repo root."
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

## Agent instructions

1. Start from the cycle-1 candidate f16a1ba on branch `kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-08`. It already holds the four documents, both README entries and docs.test.ts, and its AC-1, AC-2 and AC-3 cases pass. Merge the trunk first if the driver has not, and keep that work. This cycle changes the AC-4 case of docs.test.ts and the two doc passages in instruction 4. It changes nothing else.
2. Extend the AC-4 case in docs.test.ts (`test("AC-4 …")`, line 197 at f16a1ba) so it checks every item in AC-4's text. Keep all 21 of its current `expect` calls and add to them. Read the real files, including the root package.json, with `Bun.file(...).text()`. Before matching a phrase, collapse whitespace with `.replace(/\s+/g, " ")`, because the docs wrap lines. Take a section as the text between its `## ` heading and the next `## ` heading. The case must assert:
   - **docs/how-it-works.md.** Overview text sits between the `# ` title and the first `## ` heading. There are `## ` headings for Two call styles, Configuration and run modes, Packaging and presets, Runtime safety and Worked examples. The packaging section names `Bundled`, `Unbundled`, `near-source` and `bundle`. The runtime safety section links the pinned error table (`building-modules.md#pinned-error-code-table`).
   - **CONTRIBUTING.md.**
     - No Cargo: `/cargo/i` does not match anywhere in the file.
     - Two packages: root package.json `workspaces` has exactly two entries, and the file names each one in backticks.
     - `## ` headings for Repository layout, Toolchain and prerequisites, Verification gates, Extend the generator and Security and repository invariants. The extend section names a loader (`SpecLoader`), a plugin (`OutputPlugin`) and a module.
     - The toolchain section names Bun 1.4.2, Biome and OpenRPC Linter at the exact versions in root package.json `devDependencies`, and TypeScript 7.0.2.
     - The file says that `bun run test` includes the OpenRPC linter and conformance gates.
   - **AGENTS.md.**
     - The security section carries R3 Finding 4: contract metadata and generated documents are public, credentials are prohibited in titles, summaries, descriptions, defaults, examples, extensions and URLs, and resolved config stays out of published documents.
     - It also carries R3 Finding 5: the zero-literal guarantee covers only `rex-codegen` and the network module's `module-run` path, while legacy `buildClient` keeps `allowInlineAuthValues` and literal custom headers.
     - `## Extension recipes` names `SpecLoader`, `OutputPlugin` and a module.
   - **Gate commands.** In both CONTRIBUTING.md and AGENTS.md, take every line of every fenced `sh` block in `## Verification gates`. Sorted, the lines equal exactly these six: `bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck`, `bun run test`, `bash scripts/check-workflows.sh` and `REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test`. The AC-4 verify runs these six, so a doc that lists any other command fails here.
   - **READMEs.** README.md has a row linking `(packages/rex-codegen)` and one linking `(packages/action-network-client-generator)`. packages/rex-codegen/README.md links both guides.
3. Never run a gate command from inside the docs test. `bun run test` and `bun test` both run docs.test.ts, so the test would call itself without end. The AC-4 verify chain runs the gates, from the repo root, after the docs test passes.
4. Fix the two gaps the planner's probe found in f16a1ba's docs:
   - The `## Runtime safety` section of docs/how-it-works.md states the error contract and links `building-modules.md#pinned-error-code-table`.
   - The Finding 5 sentence in the AGENTS.md security section names `rex-codegen`. f16a1ba names `rex-cli-gen`, the old Rust plan's name, which does not exist in this repo.
   - After editing AGENTS.md, re-run AC-3's verify: it parses the AGENTS.md tables.
5. Receipt-run wording. Docs and proof rows never state a Home One commit or a test count as a standing fact. The pin is `HOME_ONE_IDENTITY_PIN` in packages/rex-codegen/test/helpers.ts. It is TASK-07's, and the owner approved moving it to a Home One commit that fixes the flaky AC-27 test (q-01-14). Tie any receipt numbers the docs quote to the run that produced them, as how-it-works.md's "In the landed TASK-07 live receipt" does. No assertion in docs.test.ts checks a count or a commit.
6. RED logs.
   - AC-4: in a throwaway export of the task's start commit, add only the candidate docs.test.ts, run `bun install --frozen-lockfile`, then run the AC-4 verify. It exits 1 at the docs test with ENOENT for docs/how-it-works.md, and no gate command runs. That log is AC-4's RED, replacing implementer-cycle-1/red/ac-4.log, whose exit 0 is the reason for this amendment.
   - Then run three mutation controls on throwaway copies of the candidate. Each makes `bun test packages/rex-codegen/test/docs.test.ts -t "AC-4"` exit 1: delete `## Extension recipes` from AGENTS.md; add the line `bun run lint:fix` to CONTRIBUTING.md's gate block; put `rex-cli-gen` back in the Finding 5 sentence.
   - Never commit a mutation.
   - AC-1 to AC-3 keep their cycle-1 RED logs.
7. GREEN. On the clean commit under review, run each verify twice. For AC-4 that is the whole chain from the repo root, and both runs exit 0.
   - The chain runs the live suites twice, through `bun run test` and the receipt run, so expect tens of minutes per run. TASK-07's receipt alone took 1075 s.
   - If the only failure is in Home One's Identity AC-27 test (the 429 limiter-window flake TASK-07 reported), report it as that, with its log lines. Do not edit helpers.ts or the pin: TASK-07 owns that move, and helpers.ts is outside `> Files:`.
8. Do not edit any task file, SPRINT.md, or any file outside `> Files:`.

## Reading list

1. This file's `## Amendments` (ask-40).
2. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-08/cycle-1.blocked.json` and `blocked-decision-c1.json` beside it. The cycle-1 logs are in `TASK-08/evidence/implementer-cycle-1/`: `red/ac-4.log` is the passing start-state run, and `green/live-receipt.log` and `green/workspace-test.log` are the last full receipt and package test runs.
3. packages/rex-codegen/test/docs.test.ts at f16a1ba [PRIMARY PATTERN]: lines 1-18 (imports, `read`), the AC-1 to AC-3 cases, and lines 197-231 (the AC-4 case to extend).
4. At f16a1ba: docs/how-it-works.md; CONTRIBUTING.md; AGENTS.md `## Security scope`, `## Extension recipes` and `## Verification gates`; README.md lines 20-25; packages/rex-codegen/README.md.
5. Binding scope (`> Scope:`), `scope_state.options[3]` (challenger-alternative) `acceptance_criteria`, the item starting "Four documentation files": the section lists for how-it-works.md, CONTRIBUTING.md and AGENTS.md. The chosen option, owner-revised-ts, keeps them, minus Cargo. `scope_state.security_review.findings[3]` and `[4]` are R3 Findings 4 and 5.
6. Read only: root package.json (`workspaces`, `devDependencies`, `scripts`); `.github/workflows/ci.yml` line 40 (`bun-version: 1.4.2`); packages/rex-codegen/test/helpers.ts line 552 (`HOME_ONE_IDENTITY_PIN`); packages/action-network-client-generator/src/config.ts lines 64 and 137 (`allowInlineAuthValues`).

## Coding standards

- The docs test reads the real files and the real root package.json. Use no copies of the docs, no mocked filesystem and no spawned gate commands.
- Do not lower any existing assertion. AC-1 to AC-3 stay as they are. The AC-4 case only gains assertions.
- Match phrases with whitespace collapsed, and select sections by heading. No line-number offsets.
- Add no new dependency, helper module or test file. Biome 2.6.9 clean (`bun run lint`) and `bun run typecheck` clean.
- Keep the diff minimal: the AC-4 case plus the two doc passages in instruction 4.

## Planner probe

Probed 2026-12-05 on exports of start commit f534ff6 and candidate f16a1ba (`git archive`, then `bun install --frozen-lockfile`, both exit 0), with Bun 1.4.2.

- **Start tree plus the candidate docs.test.ts.** `bun test packages/rex-codegen/test/docs.test.ts -t "AC-4"` exited 1, with `ENOENT: no such file or directory, open '…/docs/how-it-works.md'`, 0 pass and 1 fail. At HEAD f534ff6, docs/how-it-works.md is absent, CONTRIBUTING.md never mentions Cargo, and AGENTS.md has no Extension recipes heading.
- **Candidate.** The same command exited 0: 1 pass, 21 `expect()` calls.
- **Linter path.** `./node_modules/.bin/openrpc-linter validate openrpc/fixtures/trpc-router.openrpc.json` exited 0 and printed "OpenRPC document is valid!". In a plain shell, bare `openrpc-linter` is not on PATH (`which` finds nothing). So the verify uses the `./node_modules/.bin/` path, as this sprint's other linter verifies do.
- **Instruction 2's checks**, run by a throwaway script against the candidate docs, all held except two:
  - the runtime safety section does not link the pinned error table;
  - AGENTS.md's Finding 5 sentence names `rex-cli-gen`.
  - The `sh` blocks under `## Verification gates` in both files list exactly the six commands.
- **Not run by the planner:** `bun run test` and the receipt run. The cycle-1 logs in reading-list item 2 are the latest evidence: the receipt passed, and so did 91 network and 81 Rex generator tests.
- **Contract checks.** `validate_scenario.py` on this contract: 4 scenarios, 0 violations. `check_verify_commands.py`: no findings, because this repo declares no test-command templates.

## Amendments

### 2026-12-05: give AC-4 a real start-state RED and run every documented gate (ask-40)

Authorized by ask-40 (kind revise), from TASK-08's cycle-1 blocked report (`.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-08/cycle-1.blocked.json`, sha256 `ba860e412653725e295c375176313d97d7cbbd1fe2c0bb36ae3898209712bb51`) and its decision (item `TASK-08:blocked:1:scope_impact:0:ba860e412653725e295c375176313d97d7cbbd1fe2c0bb36ae3898209712bb51`, `blocked-decision-c1.json`, sha256 `5ae392a8f8381a1600630df9090d49a07f4afaf453de2b3f94a95ed7d4e5920c`).

**The problem.** AC-4's verify was `bun run lint && bun run typecheck && openrpc-linter validate openrpc/fixtures/trpc-router.openrpc.json`. None of it reads the documents, so it exited 0 on start commit f534ff6 with the guides absent (`implementer-cycle-1/red/ac-4.log`). The contract declares no RED exemption, so AC-4 had no possible RED. Candidate f16a1ba met AC-1 to AC-3, and its receipt passed.

**The shape chosen.** AC-4's verify is now one chain run from the repo root:

1. `bun install --frozen-lockfile`.
2. The AC-4 case of docs.test.ts.
3. The old lint, typecheck and validate commands, kept.
4. The remaining documented gates: `bun run test`, `bash scripts/check-workflows.sh` and `REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test`.

The docs test runs before every gate, and `&&` stops the chain at the first failure. On the start tree, with only the test file added, the chain exits 1 at the docs test with ENOENT for docs/how-it-works.md. That is a RED for AC-4's own reason, and a reviewer can reproduce it.

**Why the gates stay in the verify.** The implementer proposed the docs test alone as RED and GREEN, with the gates as separate passing checks. This revision keeps their docs test as the RED, for three reasons.

- The docs test cannot prove AC-4's last sentence, that every gate command exits 0. It cannot run `bun run test` or `bun test`, because both run docs.test.ts, so the test would call itself.
- A check outside the verify is not reviewed as AC-4's proof.
- Dropping lint, typecheck and validate from the verify would lower it.

The docs test's gate-set check ties the two halves together. It requires the `## Verification gates` blocks in CONTRIBUTING.md and AGENTS.md to list exactly the six commands the chain runs. A doc that adds a command the chain skips fails the docs test.

**Why the AC-4 case grows.** At f16a1ba it checked only five how-it-works.md headings, six command strings and the README links. AC-4's text also lists the overview, the packaging matrix, the error contract, "no Cargo", the two packages, the toolchain, R3 Findings 4 and 5 and the extension recipes. Agent instruction 2 lists the checks that cover them. The planner's probe found two of them failing on f16a1ba, and agent instruction 4 names the fix for each.

**Alternatives not taken.**

- `verification_policy.requires_red_evidence: false` applies to the whole task, so it would also drop the RED that AC-1 to AC-3 need.
- A file-existence probe as the RED proves less than the docs test does.

**Receipt wording.** No AC-4 wording names a Home One commit or a test count, and the docs test asserts neither. The wording stays true when the owner-approved move of TASK-07's Home One pin (q-01-14) lands.

**What changed.**

- AC-4's verify, as above. The linter is called as `./node_modules/.bin/openrpc-linter` (see `## Planner probe`).
- AC-4's `verification_service`.
- One added `would_fail_if`.
- Steps 1 to 3.
- The third `must_observe`, and one added `must_not_observe` that refuses a passing RED.
- Row 4 of `## Test Criteria`.
- The reproduction fixture gains the record that `test -f docs/how-it-works.md` exits 1.
- New sections: `## Agent instructions`, `## Reading list`, `## Coding standards` and `## Planner probe`.

**Not changed.** The objective; the text of AC-1 to AC-4; AC-1 to AC-3's verify commands and scenarios; the write_allowed paths and `> Files:`; `> Depends on:`; the AGENT line. The cycle-1 RED logs for AC-1 to AC-3 stay valid. Every GREEN log is taken fresh on the commit under review.
