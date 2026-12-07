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
- [ ] AC-2: Runnable minimal module walkthrough, every block run by the docs test against the Python example with its real output compared byte for byte (after replacing the temp dir with a fixed placeholder): the exact clever-girl-module/v1 request and response JSON (generate and check modes, services[], env_ref_groups, watch_paths); the files it writes and their paths; --check's drift output; `printf '{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}\n' | python3 counter_cli.py`; a counter_add call and its reply; refusals with their replies (notification: no output, exit 2; batch -> -32600; second frame -> -32600; by 0 -> -32602; unset COUNTER_FILE -> -32092); and the conformance command `bun packages/rex-codegen/src/conformance.ts --document counter.openrpc.json -- python3 counter_cli.py` with its output. For every walkthrough block that runs a program (python3 running module.py or counter_cli.py, the rex-codegen CLI, or the conformance command), and for the setup block that copies examples/python-module/module.py and links the packages, the docs test pins the block's real invocation byte for byte, independently of the block's documented output, and checks every pin before it runs the first block. So replacing any one block with a canned reply that prints its documented output fails the test.
- [ ] AC-3: building-modules.md and AGENTS.md also carry the following, and the docs test parses the two tables and compares them with the code: the framing rules exactly as T6 AC3; the pinned error table (code | name | when | executed | Lua error), equal to rex-codegen's Lua mapping constants, while T6 checks the network runtime's constants against the same table; an x- extension table (field | where | type | default | read by): x-rex-mutating, x-rex-keywords, x-rex-category, x-rex-timeout-ms, x-rex-auth, x-http, x-http-in; the supported schema keywords and the only $ref form (#/components/<kind>/<name>), with the hoisting rule; null and empty collections (Lua never sends null; [] for empty arrays; 204 and void tRPC results are a present null; a required param that admits null is refused at generation); hook failure outcomes (-32092 before send, -32097 after a successful call); tRPC re-coding by HTTP status; the param-count policy (rule id param-count-limit, ignored, with the reason).
- [ ] AC-4: how-it-works.md, CONTRIBUTING.md (no Cargo, two packages, toolchain, gate commands including `bun run test` (which includes the linter and conformance gates) and the REQUIRE_REX=1 REQUIRE_HOME_ONE=1 receipt run), the completed root AGENTS.md (R3 Findings 4 and 5, extension recipes) and the README rows for both packages carry the sections listed under docs. Every gate command in CONTRIBUTING.md and AGENTS.md exits 0 when run from the repo root.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | docs/building-modules.md contains, word for word, \"A module is any executable that speaks the clever-girl-module/v1 protocol over stdin and stdout. | AC-1 | `bun test packages/rex-codegen/test/docs.test.ts -t "AC-1"` | [ ] TRUE [ ] FALSE |
| 2 | Every walkthrough block runs against the Python example with its real output compared byte for byte, and the docs test pins each block's real invocation (every block that runs a program, and the setup block) independently of its documented output, so a canned reply in place of any one block fails. | AC-2 | `bun test packages/rex-codegen/test/docs.test.ts -t "AC-2"` | [ ] TRUE [ ] FALSE |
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
      "the named verification service is absent or disconnected (connection refused)",
      "any one of the 13 walkthrough blocks (the setup block, or a block that runs python3, the rex-codegen CLI or the conformance command) is replaced by a canned reply (stub) that prints its documented output and exits with its documented status: the docs test fails at a pinned-invocation assertion before it runs any block"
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
        "on a throwaway copy of 4456ae1 that keeps its own docs.test.ts, replace the empty-batch block's command with `printf` of its documented `-32600` reply and run `bun test packages/rex-codegen/test/docs.test.ts -t \"AC-2\"`: it exits 0 (F-TASK-08-4 reproduces, 0 Python invocations for that block); write the pin first, and with the candidate docs.test.ts the same copy exits 1 at `pinned walkthrough invocations`",
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/docs.test.ts -t \"AC-2\"` once on the clean commit sent to review, against python3 + the Python example module + T2's conformance command",
        "run the 13 canned-reply controls of agent instruction 4, one per walkthrough block on a throwaway copy of the candidate, each with the same verify: each exits 1 at a pinned-invocation assertion and runs no block"
       ]
      },
      "end_state": {
       "must_observe": [
        "Runnable minimal module walkthrough, every block run by the docs test against the Python example with its real output compared byte for byte (after replacing the temp dir with a fixed placeholder): the exact clever-girl-",
        "python3 counter_cli.py`; a counter_add call and its reply; refusals with their replies (notification: no output, exit 2; batch -> -32600; second frame -> -32600; by 0 -> -32602; unset COUNTER_FILE -> -32092); and the con",
        "docs.test.ts holds the 13 walkthrough commands as its own literals (`WALKTHROUGH_COMMANDS`) and asserts, with message `pinned walkthrough invocations` and before it spawns the first block, that the guide's 13 `sh` blocks equal them byte for byte",
        "13 control logs, one per walkthrough block, each exiting 1 at `pinned walkthrough invocations` (block 13: or at `documented conformance command`) with no `$ ` block line",
        "the GREEN log records, before its command, `git rev-parse HEAD` equal to the commit sent to review and an empty `git status --porcelain`; a GREEN whose recorded HEAD is any other commit does not count",
        "`bun test packages/rex-codegen/test/docs.test.ts -t \"AC-2\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "a canned-reply control that exits 0, or one whose log shows a walkthrough block ran (a `$ ` line) before the failure"
       ]
      }
     }
    ]
   },
   "text": "Runnable minimal module walkthrough, every block run by the docs test against the Python example with its real output compared byte for byte (after replacing the temp dir with a fixed placeholder): the exact clever-girl-module/v1 request and response JSON (generate and check modes, services[], env_ref_groups, watch_paths); the files it writes and their paths; --check's drift output; `printf '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"rpc.discover\"}\\n' | python3 counter_cli.py`; a counter_add call and its reply; refusals with their replies (notification: no output, exit 2; batch -> -32600; second frame -> -32600; by 0 -> -32602; unset COUNTER_FILE -> -32092); and the conformance command `bun packages/rex-codegen/src/conformance.ts --document counter.openrpc.json -- python3 counter_cli.py` with its output. For every walkthrough block that runs a program (python3 running module.py or counter_cli.py, the rex-codegen CLI, or the conformance command), and for the setup block that copies examples/python-module/module.py and links the packages, the docs test pins the block's real invocation byte for byte, independently of the block's documented output, and checks every pin before it runs the first block. So replacing any one block with a canned reply that prints its documented output fails the test."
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

**The GREEN runs on the exact commit sent to review.** The GREEN is one run of AC-1's, AC-2's and AC-3's verify and one run of the AC-4 chain, on the clean commit that goes to review, and on no other. Before its command, each log records `git rev-parse HEAD`, equal to that commit, and `git status --porcelain`, empty. After its command, it records `EXIT_CODE=<n>`. A GREEN from an earlier commit does not count, even when the two commits hold the same tree. If a merge or rebase changes the commit, run all four again on the new commit. AC-2's proof row also lists its RED and the 13 canned-reply control logs.

## Agent instructions

1. Start from 4456ae1 on branch `kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-08`. It holds the four documents, both README entries, and docs.test.ts with the BOM fixes (F-TASK-08-1, F-TASK-08-2) and the conformance pin (F-TASK-08-3). At 4456ae1, review cycle 2 passed AC-1, AC-3 and AC-4 and saw all four verifies exit 0. AC-2 failed only on F-TASK-08-4. This attempt adds the walkthrough pin to the AC-2 case of docs.test.ts. It changes no document and no other case.
   - TASK-16 (merge of local main into the trunk) is in flight and touches none of this task's files. If it lands first, the driver merges the trunk into this branch before review. Run the GREEN after that merge.
2. **Pin every walkthrough invocation.** In docs.test.ts, add one module-level constant, `WALKTHROUGH_COMMANDS`: the 13 walkthrough commands as string literals, in guide order. Each entry is the exact text between a `` ```sh `` fence line and its closing fence, trailing newline included. At 4456ae1 they sit at docs/building-modules.md lines 43-44, 53, 63, 73-83, 95-96, 106, 116-117, 128, 137, 147, 157, 167-168 and 179:
   1. Setup: `cp` of examples/python-module/module.py and `ln -s` of packages.
   2. `python3 module.py`, generate request.
   3. `python3 module.py`, check request.
   4. The rex-codegen.toml heredoc, `bun packages/rex-codegen/src/cli.ts generate` and `ls -1`.
   5. The appended Lua change and `bun packages/rex-codegen/src/cli.ts --check`.
   6. `python3 counter_cli.py`, rpc.discover.
   7. `counter_add` with `by` 3, then `cat count`.
   8. The notification.
   9. The empty batch `[]`.
   10. Two frames.
   11. `by` 0.
   12. `COUNTER_FILE` unset, then `cat count`.
   13. The conformance command.

   In the AC-2 case, after the conformance assertion (`"documented conformance command"`) and before `makeShortTempDir`, add:

   ```ts
   expect(
     steps.map(([, script]) => script),
     "pinned walkthrough invocations",
   ).toEqual(WALKTHROUGH_COMMANDS);
   ```

   `steps` holds latin1 byte strings and the commands are ASCII, so this compares raw bytes. Write each literal from its command. Never build one from a documented output, and never read the commands from the guide at run time.
3. Keep every existing assertion, `toHaveLength(13)` and the conformance pin included. Keep the 15,000 ms block timeout and the 210,000 ms test timeout. Run `bun run lint`. If Biome reports only its quote style on the new literal, run `./node_modules/.bin/biome check --write packages/rex-codegen/test/docs.test.ts`, then confirm that `bun run lint` and `bun run typecheck` exit 0.
4. **Canned-reply controls, one per block.** Take a throwaway copy of the candidate, a `git archive` export outside the repo and never this branch, and run `bun install --frozen-lockfile` in it once. Then, for each block N from 1 to 13:
   - In the copy's docs/building-modules.md, replace block N's `sh` body with a canned reply. It prints the block's documented output, with `<WORK>` written as `$PWD`, then runs `exit <documented status>`. Blocks 1 and 8 print nothing.
   - Leave docs.test.ts and every other block unchanged.
   - Run `bun test packages/rex-codegen/test/docs.test.ts -t "AC-2"`. It exits 1 at `pinned walkthrough invocations`; block 13 may stop first at `documented conformance command`. The log holds no `$ ` block line, so no block ran.
   - Save the log as `controls/canned-block-NN.log` (NN is 01 to 13) in this cycle's evidence folder, then restore the guide before the next block.
   - Never commit a control.
5. **RED for this amendment.** Run block 9's control (F-TASK-08-4's trigger) once more, with 4456ae1's own docs.test.ts in the copy. It exits 0, which is the defect. Save it as `red/canned-batch-4456ae1.log`. Its after is `controls/canned-block-09.log`. AC-1 to AC-3 keep their cycle-1 RED logs, and AC-4 keeps `implementer-cycle-2/red/ac-4-final.log`.
6. **GREEN, last, on the commit sent to review.** After the driver's trunk merge, if any, run AC-1's, AC-2's and AC-3's verify once each and the AC-4 chain once, from the repo root, on the clean commit that goes to review. Follow `## Verification posture`: each log records that commit as `git rev-parse HEAD` and an empty `git status --porcelain` before its command, and `EXIT_CODE=<n>` after it. If the commit changes afterwards, by any merge or rebase, run all four again.
   - The AC-4 chain runs the live suites twice, through `bun run test` and the receipt run. Expect tens of minutes.
   - If the only failure is in Home One Identity's AC-27 test (the 429 limiter-window flake TASK-07 reported), report it as that, with its log lines. Do not edit helpers.ts or the pin: they are outside `> Files:`.
7. Never run a gate command from inside the docs test. `bun run test` and `bun test` both run docs.test.ts, so the test would call itself without end.
8. Do not edit any task file, SPRINT.md, or any file outside `> Files:`.

## Reading list

1. This file's `## Amendments`: ask-45, then ask-40.
2. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-08/cycle-2.verdict.json`: F-TASK-08-4 and its evidence M4. The log is `TASK-08/evidence/reviewer-cycle-2-r0/canned-batch.log`.
3. `TASK-08/triage-1.json`: why the contract, not the code, was at fault.
4. `TASK-08/evidence/implementer-cycle-4/controls/canned-conformance.log`: a control that fails at a pin before any block runs.
5. packages/rex-codegen/test/docs.test.ts at 4456ae1 [PRIMARY PATTERN]: lines 36-84, the AC-2 case. Lines 44-48 are the count and conformance pins that the new assertion follows.
6. docs/building-modules.md at 4456ae1, lines 33-184: the walkthrough and its 13 blocks.

## Coding standards

- The docs test reads the real guide and runs its real blocks. The only guide text it holds is the 13 pinned commands. It holds no documented output, no copy of a doc, no mocked file system and no spawned gate command.
- Lower no assertion. The AC-1, AC-3 and AC-4 cases do not change. The AC-2 case only gains the pin.
- Compare bytes: the latin1 strings the test already builds, never decoded text.
- Add no dependency, helper module or test file. Biome 2.6.9 clean (`bun run lint`) and `bun run typecheck` clean.
- Keep the diff minimal: one constant and one assertion in docs.test.ts. The planner's probe diff was 20 lines.

## Planner probe

### 2026-12-06 (ask-45)

Probed on a `git archive` export of 4456ae1, after `bun install --frozen-lockfile` (exit 0), with Bun 1.4.2 and Python 3.15.0.

- **ASCII.** The walkthrough section (guide lines 33-184) holds no byte outside printable ASCII, so the latin1 strings in `steps` equal the commands' bytes.
- **The pin.** A throwaway docs.test.ts added a 13-entry `WALKTHROUGH_COMMANDS` constant (the 13 `sh` blocks, 1,871 bytes) and agent instruction 2's assertion, after the conformance pin. Its diff against 4456ae1's file was 20 lines. Biome asked for its quote style on the literal. After `biome check --write`, `bun run lint` and `bun run typecheck` exited 0.
- **Real walkthrough.** `bun test packages/rex-codegen/test/docs.test.ts -t "AC-2"` exited 0: 1 pass, 43 `expect()` calls, 5.44 s. The AC-1, AC-3 and AC-4 cases passed (3 pass).
- **Canned-reply controls.** For each block, the `sh` body became `printf` of its documented output (`<WORK>` written as `$PWD` through `sed`), then `exit <documented status>`.
  - With 4456ae1's own docs.test.ts, blocks 3, 5, 6, 8, 9, 10, 11 and 12 exited 0: eight live bypasses. Blocks 1, 2, 4 and 7 exited 1 only because later blocks need their files, and block 13 at the existing conformance pin.
  - With the pin, all 13 exited 1 in about 35 ms with no `$ ` block line: blocks 1 to 12 at `pinned walkthrough invocations`, block 13 at `documented conformance command`.
- **Not run by the planner:** the AC-4 chain. Review cycle 2's receipt at 4456ae1 is the latest evidence: it exited 0 with 172 passes and zero failures.
- **Contract checks.** `validate_scenario.py` on this contract: 4 scenarios, 0 violations. `check_verify_commands.py`: no findings, because this repo declares no test-command templates.

### 2026-12-05 (ask-40)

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

### 2026-12-06: pin the real invocation of every walkthrough block (ask-45)

Authorized by ask-45 (kind revise, split or refine), from the attempts_due decision `attempts_due:TASK-08:2026-12-06T00:11:47.384377Z` (`.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-08/attempts-decision-1.json`, sha256 `4f1eae6ff51464ff7659286c891faebb4ca4511400f96ecd4dc5e7dd54f164a9`) and its triage, route `contract`, target `TASK-08 AC-2, TASK-08.md` (`TASK-08/triage-1.json`, sha256 `ddf86597f4ebb80a92597f329da3d006b539f9a0ae727a1b92bcc846bce5bbf2`). The three attempts were implementer cycles 2 and 3 (1491850), review cycle 1 with implementer cycle 4 (4456ae1), and review cycle 2 (`TASK-08/cycle-2.verdict.json`, sha256 `0e66a15a65169d01237b2e7421daf9dcbc3a97fd7a3fb693d30098a1d5c0fbcf`). This is TASK-08's second replan. ask-40 was the first.

**Choice: refine.** The attempts proved the docs and AC-1, AC-3 and AC-4. Review cycle 2 at 4456ae1 passed those three, marked F-TASK-08-1 to F-TASK-08-3 fixed, and saw all four verify commands exit 0. Only AC-2's contract fell short, and its fix lives in the same docs.test.ts. A split would leave that same unmet sentence in the same file, so the contract changes and the scope stays.

**The problem.** AC-2 required every walkthrough block to run, with its output compared byte for byte. It never said that the test must pin what each block runs. So a block could swap its command for `printf` of its documented output and still pass. Each review found one more such block: F-TASK-08-3, the conformance block, fixed at 4456ae1 by pinning that block alone, and F-TASK-08-4, the empty-batch block (`TASK-08/evidence/reviewer-cycle-2-r0/canned-batch.log`). The planner's probe found eight such blocks live at 4456ae1. Fixing one block per review does not end.

**The shape chosen.** AC-2 now says it once, for every block. The docs test holds the 13 walkthrough commands as its own literals and compares them byte for byte with the guide's `sh` blocks before it runs the first block. The pin comes from the commands, never from the documented outputs, so the two checks are independent: the pin proves what ran, and the output comparison proves what it printed. One throwaway canned-reply control per block, 13 in all, each recorded failing, proves the pin.

**GREEN.** One run of each verify on the exact clean commit sent to review, with that commit as each log's recorded HEAD (TASK-15's ask-43 rule). AC-2's scenario replaces its second identical run with the 13 controls. Its output is compared with fixed bytes in the guide, so every passing run prints the same thing, and a second run adds no evidence.

**What changed.**

- AC-2's text, in the checklist and the contract, gains the two sentences on pinned invocations. The earlier text stays word for word.
- Row 2 of `## Test Criteria` states the new requirement.
- AC-2's contract: one added `would_fail_if` (a canned reply in any one block); steps 1 to 3 (the F-TASK-08-4 RED, one GREEN on the commit sent to review, the 13 controls); three added `must_observe` lines (the pin, the 13 control logs, the GREEN's recorded HEAD); one added `must_not_observe` (a control that passes or runs a block).
- `## Verification posture` gains the GREEN rule.
- `## Agent instructions`, `## Reading list` and `## Coding standards` are rebased on 4456ae1. `## Planner probe` gains the ask-45 probe and keeps the ask-40 probe.

**Not changed.** The objective. AC-1, AC-3 and AC-4: their text, verify commands and scenarios. AC-2's verify command and `verification_service`. The walkthrough caps: 15,000 ms per block and 210,000 ms overall. The write_allowed paths and `> Files:`. `> Depends on:`. The AGENT line. The reproduction fixture. No assertion is lowered: the AC-2 case keeps its 42 `expect()` calls and gains one.

**In flight.** TASK-16 (merge of local main into the trunk) touches none of this task's files. Either may land first. Whichever lands second gets the trunk merged in before its review.

## Handoff

```json
{
  "task": "TASK-08",
  "commit_sha": "dff492f275f2472d63ea518641994b55cdd78107",
  "done": "Completed TASK-08 on clean candidate dff492f275f2472d63ea518641994b55cdd78107 (carrying all 7 write_allowed files including the 19-line WALKTHROUGH_COMMANDS byte-exact literal pin and pinned walkthrough invocations assertion in packages/rex-codegen/test/docs.test.ts, merged with trunk d571b55 including TASK-17's --watch fix). Verified F-TASK-08-4 reproduces on 4456ae1 (implementer-cycle-5/red/canned-batch-4456ae1.log), proved all 13 throwaway canned-reply negative controls fail before spawning any walkthrough block on dff492f275f2472d63ea518641994b55cdd78107 (implementer-cycle-6/dff492f/controls/canned-block-01.log through canned-block-13.log), and captured fresh exact-candidate GREEN receipts on dff492f275f2472d63ea518641994b55cdd78107 for AC-1 (2 expect() calls), AC-2 (43 expect() calls, 21/21 Python CLI conformance probes), AC-3 (28 expect() calls), and the full AC-4 verification chain (bun install, docs.test.ts -t AC-4 with 61 expect() calls, Biome lint across 75 files, both package typechecks, openrpc-linter validate, bun run test with 91/91 network and 87/87 rex-codegen tests, scripts/check-workflows.sh with 10/10 ok, and REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test with 178 pass, 0 fail, 0 skip, and 7027 expect() calls across 15 files).",
  "deviations": [],
  "concerns": [],
  "findings": [
    "implementer-cycle-5/red/canned-batch-4456ae1.log reproduced F-TASK-08-4 on a throwaway git archive export of 4456ae16bb7c0fbdbd7de4777866b9c94722a4fb, exiting 0 with 42 expect() calls and zero Python invocations for the empty-batch block.",
    "All 13 canned-reply negative controls on a throwaway git archive export of dff492f275f2472d63ea518641994b55cdd78107 (implementer-cycle-6/dff492f/controls/canned-block-01.log through canned-block-13.log) exited 1 with zero '$ ' block lines: blocks 01-12 failed at packages/rex-codegen/test/docs.test.ts:67 (pinned walkthrough invocations) and block 13 failed at packages/rex-codegen/test/docs.test.ts:61 (documented conformance command).",
    "On clean post-TASK-17 candidate dff492f275f2472d63ea518641994b55cdd78107, implementer-cycle-6/dff492f/green/ac-4.log exited 0 with 0 failures and 0 skips across all 8 steps: bun install (lines 5-7), docs.test.ts -t AC-4 (61 expect() calls, lines 8-18), Biome lint across 75 files (lines 19-20), both package typechecks (lines 21-23), openrpc-linter validate (lines 24-25), bun run test (91/91 network tests at line 353 and 87/87 rex-codegen tests at lines 789-793 including all TASK-17 watch tests and pinned Home One Identity exit=0 elapsed_ms=486375 at line 700), bash scripts/check-workflows.sh (10/10 ok, lines 794-803), and REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test (178 pass, 0 fail, 0 skip, 7027 expect() calls across 15 files in 885.88 s, lines 1559-1563).",
    "The earlier pre-TASK-17 cycle-6 attempt on 06cd9e0326a874590717f90d9953c03a18413cec (implementer-cycle-6/ac-4-attempt-1-failed.log) failed only on an outside-scope 30 s lsof SIGKILL timeout inside pinned Home One apps/identity/test/enroll-cli.test.ts:544-551 under host load 19.24 (implementer-cycle-6/host-observation-post-ac4.log); under quieter load on dff492f275f2472d63ea518641994b55cdd78107 (implementer-cycle-6/dff492f/host-observation-pre-ac4.log, load average 7.58), both Home One Identity runs passed cleanly (elapsed_ms=486375 and elapsed_ms=486329)."
  ],
  "scope_impact": [],
  "feedback": []
}
```
