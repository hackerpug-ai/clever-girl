# TASK-13: Give every child-process test in network-module.test.ts its own deadline, and warm up AC-7's CLI before its credential stopwatch

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: fix
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-06 (needs its landed network-module.test.ts harness, whose deadlines and AC-7 credential cases this task repairs), TASK-12 (needs its four landed TASK-12 tests in that file, whose deadlines this task sets)
> Files: packages/action-network-client-generator/test/network-module.test.ts
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts, chunk T6: a repair of TASK-06's test harness, ask-33)

## Context

The repository's required root gate, `REX_AUTOSTART=0 bun test` (AGENTS.md, `## Verification gates`), failed in 4 of 6 recent runs on this Mac. Every failure was in packages/action-network-client-generator/test/network-module.test.ts, on the trunk as well as on other tasks' candidates. It now blocks TASK-03, whose own six checks pass, and every later task (`TASK-06/lane-bun-test-recovery.md`, `TASK-03/cycle-4.blocked.json`).

The product is not the cause. The test harness is, in two ways.

**Defect 1, F-TASK-06-6: one 5-second deadline over many child processes.** Each test in this file starts real child processes one after another: module-run, emitted CLIs, Biome, `bun build --compile`, the T2 conformance command. Each child has its own cap: 120 s for module-run and compiles, 60 s for other commands, 15 s for emitted CLIs. But no TASK-06 test sets its own deadline, so Bun stops each test at its 5,000 ms default. A test can be stopped while every child is still well inside its cap. On an idle host, AC-2 already takes 4.3 s of its 5 s. When the host is busy, a first launch of a fresh executable can take 3-5 s before its first line of JavaScript (TASK-06's `implementer-cycle-3/recovery-note.md`). The independent review of TASK-06 at the current trunk saw AC-1 and AC-2 fail at 5,000 ms and pass with a 30 s deadline and the same assertions. The planner's probe found one more case of the same defect: the shared `afterEach` hook, which stops servers and removes temp dirs holding compiled binaries, also runs on Bun's 5,000 ms default.

**Defect 2, F-TASK-06-7: AC-7's stopwatch times the CLI's first launch.** AC-7 checks that each bad credential file is refused in under 2,500 ms, with a 3,000 ms child cap. That check exists to catch a credential open that hangs, for example on a FIFO with no writer. But the first case, `missing`, is also the first launch of a freshly emitted CLI, so a slow first launch fails it as `FIFO/file check hung for missing`. The test also asserts the time before it reads the reply, so the failing log never shows what the child answered.

**The fix.** Both changes are in the test file only. No product code, child cap, HTTP deadline, case or assertion changes.

- Each test passes its own deadline: the sum of the caps of the child processes it awaits one after another, plus 30_000 ms for its in-process work. Bun then never stops a test while a child is inside its own cap. The child caps stay the hang detectors. The hook gets 30_000 ms.
- AC-7 first launches its CLI once with a credential-free `rpc.discover`, under the file's usual 15_000 ms emitted-CLI cap. Then it runs the seven credential cases unchanged. Each case logs its exit, elapsed time and refusal reason before its time check, then asserts exit 0 and its exact reason.

**The deadlines.** Line numbers are those of the start file (a760825). A test's count is the number of child processes it awaits on its passing path, from the planner's instrumented run.

| # | Test (its name starts with) | Closing line | Child processes it awaits in sequence (cap of each) | Deadline |
|---|---|---|---|---|
| 1 | `AC-1: unbundled and bundled module-run emit valid` | 483 `  });` | 8 module-run (120_000), 1 emitted CLI (15_000) | `1_005_000` |
| 2 | `AC-1 (F-TASK-06-1 regression)` | 592 `  });` | 7 module-run | `870_000` |
| 3 | `AC-1: private closed module_config schema refuses` | 768 `  });` | 14 module-run | `1_710_000` |
| 4 | `AC-2: cli/index.ts inlines jsonrpc-cli.ts` | 917 `  });` | 3 module-run, 3 Biome (60_000), 3 `bun build --compile` (120_000), 6 emitted CLI | `1_020_000` |
| 5 | `AC-3: passes T2 conformance` | 1117 `  });` | 2 module-run, 3 conformance (60_000), 14 emitted CLI | `660_000` |
| 6 | `AC-4: CLI-owned codes do not collide` | 1438 `  });` | 1 module-run, 17 emitted CLI | `405_000` |
| 7 | `AC-5: drives real loopback Hono and tRPC fixture services` | 1602 `  });` | 1 module-run, 9 emitted CLI | `285_000` |
| 8 | `AC-5: verifies redirects` | 2273 `  });` | 1 module-run, 46 emitted CLI | `840_000` |
| 9 | `AC-6: validates params` | 2461 `  });` | 1 module-run, 9 emitted CLI | `285_000` |
| 10 | `AC-7: enforces file_env security` | 2814 `  });` | 1 module-run, 1 mkfifo (60_000), 1 warm-up discover (15_000, new), 7 credential cases (3_000), 13 other emitted CLI | `441_000` |
| 11 | `AC-8: buildClient (writeLua defaults true)` | 2887 `  });` | 1 nested `bun test` (60_000) | `90_000` |
| 12 | `TASK-12 script mode:` | 3016 `  }, 180_000);` | 9 module-run | `1_110_000` |
| 13 | `TASK-12 binary hash:` | 3122 `  }, 180_000);` | 6 module-run | `750_000` |
| 14 | `TASK-12 multipleOf:` | 3225 `  }, 120_000);` | 1 module-run, 8 emitted CLI | `270_000` |
| 15 | `TASK-12 binary hash collision:` | 3353 `  }, 180_000);` | 7 module-run | `870_000` |
| hook | `afterEach` | 50 `});` | none: it stops loopback servers and removes temp dirs | `30_000` |

TASK-12's four tests already pass deadlines, but those deadlines are smaller than their own children's caps (9 module-runs at 120 s each cannot fit in 180 s), so they are raised by the same rule.

For the pinned decisions D1-D19 and T6's full text, read the binding scope named on the `> Scope:` line. That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: Every test has its own deadline. Each of the 15 tests in network-module.test.ts passes a numeric literal deadline as the third argument of `test(...)`, and the shared `afterEach` hook passes `30_000` as its second argument, so no test and no hook runs on Bun's 5,000 ms default. A test's deadline is the sum of the caps of the child processes it awaits one after another on its passing path, plus 30_000 ms for its in-process work. The caps are the file's own: 120_000 for each module-run (`invokeModuleRun`, directly or through `emitServiceViaModuleRun`), 120_000 for each `bun build --compile` (AC-2 passes it), 60_000 for each other `runCmd` (Biome, conformance, mkfifo, the nested bun test), 15_000 for each `invokeEmittedCli` that passes no cap, and the cap a call passes when it passes one (AC-7's 3_000). The deadlines are exactly the table in `## Context`: for TASK-06's eleven tests in file order 1_005_000, 870_000, 1_710_000, 1_020_000, 660_000, 405_000, 285_000, 840_000, 285_000, 441_000 and 90_000, and for TASK-12's four tests 1_110_000, 750_000, 270_000 and 870_000 (F-TASK-06-6). Five comment lines directly above `afterEach` state this rule. The check sets Bun's default deadline to 1 ms, so any test or hook still on the default fails: `bun test packages/action-network-client-generator/test/network-module.test.ts --timeout 1 -t "AC-|TASK-12"` exits 0 with 15 pass. Stop rule: a test deadline is a backstop for a wait outside every child's cap; each child's own cap stays the hang detector. This criterion promises nothing about how long a test takes, about any child cap or HTTP deadline (each stays as TASK-06 and TASK-12 set it), or about any other test file. A finding about any of these is not a finding against this task.
- [ ] AC-2: AC-7 warms up its CLI before the credential stopwatch. In TASK-06's AC-7 test, the first launch of the freshly emitted `cli` is a credential-free `rpc.discover`: `invokeEmittedCli([cli], '{"jsonrpc":"2.0","id":"warm","method":"rpc.discover"}\n', { PATH: basePath }, 15_000)`, run directly before the seven credential cases and timed from before the spawn to after both pipes drain. It asserts exit 0, reply id "warm" and a result deep-equal to the emitted document at the service's openrpc_path, and logs `AC-7 phase: discover exit=<n> elapsed_ms=<n>`. Its 15_000 ms allowance is the file's cap for every other emitted CLI call. The seven credential cases then run unchanged: the same order, labels, files and env, the same 3_000 ms child cap and the same `toBeLessThan(2_500)` check. Each case logs `AC-7 phase: <label> exit=<n> elapsed_ms=<n> reason=<data.reason>` before its elapsed check, so a failing run still records what the child returned. After its existing -32092 check, each case asserts exit 0 and its exact data.reason: missing `credential_file_missing`, mode 0644 `credential_file_bad_mode`, symlink `credential_file_symlink`, FIFO `credential_file_not_regular`, oversize >8192 `credential_file_too_large`, NUL byte and CRLF `credential_file_invalid_chars`. The loopback server's count stays 0 (F-TASK-06-7). Two controls run on disposable copies. With a 2,600 ms sleep on each fresh script's first launch, the start tree fails at `FIFO/file check hung for missing` and the candidate passes, its discover line taking the 2,600 ms. With O_NONBLOCK removed from the credential open, the candidate still fails at `FIFO/file check hung for FIFO`, after `AC-7 phase: discover exit=0`. Stop rule: the warm-up only takes the first launch off the credential stopwatch. The 2,500 ms check still covers start, credential check, exit and pipe drain of a warm launch. This criterion promises nothing about how long any launch takes, or about AC-7's other sections (hook targets, mint, use and revoke, bad fields), which stay unchanged. A finding about any of these is not a finding against this task.
- [ ] AC-3: Nothing else changes. Only network-module.test.ts changes. `git diff --numstat a760825 -- packages/action-network-client-generator/test/network-module.test.ts` reports 16 deleted lines, and they are exactly the 16 closing lines the `## Context` table names: eleven `  });`, three `  }, 180_000);`, one `  }, 120_000);` and the hook's `});`. Every added line is one of the 16 new closing lines, AC-1's five comment lines, or AC-2's insertions: 14 warm-up lines, the 9-line expectedReasons map, the 3-line log and the 2 assertions in 4 lines (51 added lines with agent instruction 4's code after `biome check --write`). No case, assertion, child cap or HTTP deadline is removed or weakened: the file still holds 15 `test(` calls, `grep -c 'expect(' packages/action-network-client-generator/test/network-module.test.ts` prints 339 (334 before, plus 5), and it holds no `.skip`, `.todo`, `.only`, `.if`, `.skipIf` or `.failing` call and no early `return;`. Every test passes on Bun's default deadline: `bun test packages/action-network-client-generator/test/network-module.test.ts -t "AC-|TASK-12"` exits 0 with 15 pass, twice. TASK-06's filters -t "AC-1" to -t "AC-8" run 3, 1, 1, 1, 2, 1, 1 and 1 tests, and TASK-12's filters -t "TASK-12 script mode", -t "TASK-12 binary hash" and -t "TASK-12 multipleOf" run 1, 2 and 1, each with 0 fail. Stop rule: this criterion covers network-module.test.ts only. It promises nothing about a root `bun test` failure in another test file, which this task reports and does not fix. A finding about any of these is not a finding against this task.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | Every one of the 15 tests and the shared afterEach hook passes its own deadline, equal to the `## Context` table, so none runs on Bun's default. | AC-1 | `bun test packages/action-network-client-generator/test/network-module.test.ts --timeout 1 -t "AC-\|TASK-12"` | [ ] TRUE [ ] FALSE |
| 2 | AC-7 first launches its CLI with a credential-free rpc.discover, then runs its seven credential cases unchanged, logging and asserting each exit and reason; a slow first launch no longer fails it, and a hung FIFO open still does. | AC-2 | `bun test packages/action-network-client-generator/test/network-module.test.ts -t "AC-7"` | [ ] TRUE [ ] FALSE |
| 3 | Only the 16 closing lines of the file change; every case, assertion, child cap and HTTP deadline stays; all 15 tests pass and every TASK-06 and TASK-12 filter selects the same tests. | AC-3 | `bun test packages/action-network-client-generator/test/network-module.test.ts -t "AC-\|TASK-12"` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-13",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "The trunk after TASK-06 and TASK-12 landed (planned on b5658f9). network-module.test.ts is byte-identical to a760825, TASK-12's landed commit. None of TASK-06's 11 tests passes a deadline, so Bun stops each at its 5,000 ms default, though each runs 1 to 47 child processes with caps of 3,000 to 120,000 ms. TASK-12's 4 tests pass 180_000, 180_000, 120_000 and 180_000, smaller than their own children's caps. The shared afterEach hook also runs on the default. AC-7's first credential case, missing, is the first launch of its freshly emitted CLI, and its elapsed check runs before the reply is read. The root gate `REX_AUTOSTART=0 bun test` failed in 4 of 6 runs in this file's cases (lane-bun-test-recovery.md). On the planner's idle host the file passed, 15 pass in 15.4 s, and `--timeout 1 -t \"AC-|TASK-12\"` gave 13 fail.",
   "seed_method": "cli",
   "records": [
    "`git diff --stat a760825 HEAD -- packages/action-network-client-generator/test/network-module.test.ts` prints nothing",
    "`shasum -a 256 packages/action-network-client-generator/test/network-module.test.ts` prints `b9a8524b21da4b67872953c28e314e1502d91fe3a57ae4db0c16ae1250db9556`",
    "`grep -c 'TASK-13' packages/action-network-client-generator/test/network-module.test.ts` prints 0 (exit 1)",
    "`grep -c 'AC-7 phase' packages/action-network-client-generator/test/network-module.test.ts` prints 0 (exit 1)",
    "`grep -c 'expect(' packages/action-network-client-generator/test/network-module.test.ts` prints 334",
    "`bun --version` prints 1.4.2"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/action-network-client-generator/test/network-module.test.ts"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "bun test packages/action-network-client-generator/test/network-module.test.ts --timeout 1 -t \"AC-|TASK-12\"",
   "test_tier": "integration",
   "verification_service": "bun test 1.4.2 running the committed network-module.test.ts: real module-run, emitted CLI, Biome, bun build --compile, T2 conformance, mkfifo and nested bun test child processes, loopback Hono, tRPC and Bun.serve servers, and the real filesystem",
   "scenario": {
    "id": "TASK-13.AC-1",
    "test_tier": "integration",
    "verification_service": "bun test 1.4.2 running the committed network-module.test.ts: real module-run, emitted CLI, Biome, bun build --compile, T2 conformance, mkfifo and nested bun test child processes, loopback Hono, tRPC and Bun.serve servers, and the real filesystem",
    "negative_control": {
     "would_fail_if": [
      "a TASK-06 test's deadline is omitted (it stays on Bun's default, the start state): that test fails with `this test timed out after 1ms`",
      "the afterEach hook's deadline is omitted (removed): tests fail with `a beforeEach/afterEach hook timed out for this test`",
      "a blanket default (bunfig.toml `timeout` or `setDefaultTimeout`) stands in for per-test deadlines: `--timeout 1` overrides it and the tests fail at 1 ms",
      "a deadline is hardcoded below its table value (for example TASK-12's start values 180_000 and 120_000 left unchanged): the closing lines differ from the `## Context` table"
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
        "run `bun test packages/action-network-client-generator/test/network-module.test.ts --timeout 1 -t \"AC-|TASK-12\"` on the unchanged file and keep the log: watch it exit 1 with at least 11 fail, every TASK-06 test among them, each failure reading `this test timed out after 1ms` or `a beforeEach/afterEach hook timed out for this test`",
        "set the 15 test deadlines and the hook deadline and add the comment, exactly as agent instruction 4 gives them, then run `biome check --write` on the file",
        "run `bun test packages/action-network-client-generator/test/network-module.test.ts --timeout 1 -t \"AC-|TASK-12\"` on the clean candidate, twice",
        "on a disposable copy of the candidate, put back `  });` as AC-8's closing line and run `bun test packages/action-network-client-generator/test/network-module.test.ts --timeout 1 -t \"AC-|TASK-12\"`: it exits 1 with AC-8 timed out after 1 ms; on a second copy put back the hook's `});` and run it again: it exits 1 with a hook timeout; keep both logs and never commit a mutation",
        "run `grep -nE '^  \\}, [0-9_]+\\);$|^\\}, 30_000\\);$' packages/action-network-client-generator/test/network-module.test.ts` and compare its 16 lines with the `## Context` table"
       ]
      },
      "end_state": {
       "must_observe": [
        "`bun test packages/action-network-client-generator/test/network-module.test.ts --timeout 1 -t \"AC-|TASK-12\"` exits 0 with `15 pass` and `0 fail`, twice, on the clean candidate",
        "the grep prints exactly 16 lines: `}, 30_000);` for the hook and, in file order, `}, 1_005_000);`, `}, 870_000);`, `}, 1_710_000);`, `}, 1_020_000);`, `}, 660_000);`, `}, 405_000);`, `}, 285_000);`, `}, 840_000);`, `}, 285_000);`, `}, 441_000);`, `}, 90_000);`, `}, 1_110_000);`, `}, 750_000);`, `}, 270_000);`, `}, 870_000);`",
        "the start-file RED log shows exit 1 with at least 11 fail, all 11 TASK-06 tests among them",
        "each mutation copy's log shows exit 1: AC-8 `timed out after 1ms` for the restored `  });`, and a hook timeout for the restored `});`"
       ],
       "must_not_observe": [
        "`this test timed out after 1ms` or `a beforeEach/afterEach hook timed out for this test` in a GREEN log",
        "a test or the hook left on Bun's default deadline (none of the 16 closing lines changed, the start state)",
        "`grep -c 'TASK-13' packages/action-network-client-generator/test/network-module.test.ts` printing 0 (no rule comment was added)"
       ]
      }
     }
    ]
   },
   "text": "Every test has its own deadline. Each of the 15 tests in network-module.test.ts passes a numeric literal deadline as the third argument of `test(...)`, and the shared `afterEach` hook passes `30_000` as its second argument, so no test and no hook runs on Bun's 5,000 ms default. A test's deadline is the sum of the caps of the child processes it awaits one after another on its passing path, plus 30_000 ms for its in-process work. The caps are the file's own: 120_000 for each module-run (`invokeModuleRun`, directly or through `emitServiceViaModuleRun`), 120_000 for each `bun build --compile` (AC-2 passes it), 60_000 for each other `runCmd` (Biome, conformance, mkfifo, the nested bun test), 15_000 for each `invokeEmittedCli` that passes no cap, and the cap a call passes when it passes one (AC-7's 3_000). The deadlines are exactly the table in `## Context`: for TASK-06's eleven tests in file order 1_005_000, 870_000, 1_710_000, 1_020_000, 660_000, 405_000, 285_000, 840_000, 285_000, 441_000 and 90_000, and for TASK-12's four tests 1_110_000, 750_000, 270_000 and 870_000 (F-TASK-06-6). Five comment lines directly above `afterEach` state this rule. The check sets Bun's default deadline to 1 ms, so any test or hook still on the default fails: `bun test packages/action-network-client-generator/test/network-module.test.ts --timeout 1 -t \"AC-|TASK-12\"` exits 0 with 15 pass. Stop rule: a test deadline is a backstop for a wait outside every child's cap; each child's own cap stays the hang detector. This criterion promises nothing about how long a test takes, about any child cap or HTTP deadline (each stays as TASK-06 and TASK-12 set it), or about any other test file. A finding about any of these is not a finding against this task."
  },
  {
   "id": "AC-2",
   "verify": "bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-7\"",
   "test_tier": "integration",
   "verification_service": "bun test 1.4.2 running AC-7 of network-module.test.ts: a real module-run child process, the freshly emitted CLI as a real child process per call, a real FIFO from mkfifo, real credential files on disk, and a loopback Bun.serve server counting requests",
   "scenario": {
    "id": "TASK-13.AC-2",
    "test_tier": "integration",
    "verification_service": "bun test 1.4.2 running AC-7 of network-module.test.ts: a real module-run child process, the freshly emitted CLI as a real child process per call, a real FIFO from mkfifo, real credential files on disk, and a loopback Bun.serve server counting requests",
    "negative_control": {
     "would_fail_if": [
      "the warm-up is omitted (the start state): with a 2,600 ms first launch the missing case fails `FIFO/file check hung for missing`",
      "the warm-up is a stub that never launches `cli` (or launches another file): the same slow-first-launch control fails at the missing case",
      "the warm-up hides a real hang by raising a credential case's 3_000 ms cap or its 2,500 ms check: the FIFO control with O_NONBLOCK removed passes instead of failing",
      "the case log is placed after the elapsed check (or removed): the FIFO control's failing log holds no `AC-7 phase: FIFO` line",
      "a reason assertion is hardcoded to the wrong reason, or the exit assertion omitted: the GREEN run fails or the reason lines disagree with the map"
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
        "run `grep -c 'AC-7 phase' packages/action-network-client-generator/test/network-module.test.ts` on the unchanged file (prints 0) and `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-7\"` (its baseline, which passes on a quiet host)",
        "on a disposable copy of the start tree, add agent instruction 5's slow-first-launch mutation to jsonrpc-cli.ts and run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-7\"`: watch it exit 1 at `FIFO/file check hung for missing` with a received value of 2600 or more; this is the RED",
        "add the warm-up, the expectedReasons map, the case log and the two assertions to AC-7 exactly as agent instruction 4 gives them, then run `biome check --write` on the file",
        "run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-7\"` on the clean candidate, twice",
        "on a disposable copy of the candidate, add the same slow-first-launch mutation and run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-7\"`: it exits 0",
        "on another disposable copy of the candidate, remove `| fsConstants.O_NONBLOCK` from the credential open in jsonrpc-cli.ts and run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-7\"`: it exits 1; keep every control log and never commit a mutation"
       ]
      },
      "end_state": {
       "must_observe": [
        "`bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-7\"` exits 0 with `1 pass`, twice, and its log holds `AC-7 phase: discover exit=0` followed by 7 case lines, each with `exit=0` and `elapsed_ms` below 2500",
        "the case lines read `reason=credential_file_missing` (missing), `reason=credential_file_bad_mode` (mode 0644), `reason=credential_file_symlink` (symlink), `reason=credential_file_not_regular` (FIFO), `reason=credential_file_too_large` (oversize >8192) and `reason=credential_file_invalid_chars` (NUL byte, CRLF)",
        "slow-first-launch control: the start-tree copy exits 1 at `FIFO/file check hung for missing` (received 2600 or more), and the candidate copy exits 0 with its discover line at `elapsed_ms` 2600 or more and the missing line below 2500",
        "FIFO control: the candidate copy exits 1 at `FIFO/file check hung for FIFO`, after `AC-7 phase: discover exit=0` and a line `AC-7 phase: FIFO exit=137` with `elapsed_ms` of 2500 or more"
       ],
       "must_not_observe": [
        "`grep -c 'AC-7 phase' packages/action-network-client-generator/test/network-module.test.ts` printing 0 (no recording was added, the start state)",
        "the FIFO control passing (exit 0), which would mean the repair hid a real hang",
        "a credential case's cap other than `3_000` or a check other than `toBeLessThan(2_500)` in the candidate"
       ]
      }
     }
    ]
   },
   "text": "AC-7 warms up its CLI before the credential stopwatch. In TASK-06's AC-7 test, the first launch of the freshly emitted `cli` is a credential-free `rpc.discover`: `invokeEmittedCli([cli], '{\"jsonrpc\":\"2.0\",\"id\":\"warm\",\"method\":\"rpc.discover\"}\\n', { PATH: basePath }, 15_000)`, run directly before the seven credential cases and timed from before the spawn to after both pipes drain. It asserts exit 0, reply id \"warm\" and a result deep-equal to the emitted document at the service's openrpc_path, and logs `AC-7 phase: discover exit=<n> elapsed_ms=<n>`. Its 15_000 ms allowance is the file's cap for every other emitted CLI call. The seven credential cases then run unchanged: the same order, labels, files and env, the same 3_000 ms child cap and the same `toBeLessThan(2_500)` check. Each case logs `AC-7 phase: <label> exit=<n> elapsed_ms=<n> reason=<data.reason>` before its elapsed check, so a failing run still records what the child returned. After its existing -32092 check, each case asserts exit 0 and its exact data.reason: missing `credential_file_missing`, mode 0644 `credential_file_bad_mode`, symlink `credential_file_symlink`, FIFO `credential_file_not_regular`, oversize >8192 `credential_file_too_large`, NUL byte and CRLF `credential_file_invalid_chars`. The loopback server's count stays 0 (F-TASK-06-7). Two controls run on disposable copies. With a 2,600 ms sleep on each fresh script's first launch, the start tree fails at `FIFO/file check hung for missing` and the candidate passes, its discover line taking the 2,600 ms. With O_NONBLOCK removed from the credential open, the candidate still fails at `FIFO/file check hung for FIFO`, after `AC-7 phase: discover exit=0`. Stop rule: the warm-up only takes the first launch off the credential stopwatch. The 2,500 ms check still covers start, credential check, exit and pipe drain of a warm launch. This criterion promises nothing about how long any launch takes, or about AC-7's other sections (hook targets, mint, use and revoke, bad fields), which stay unchanged. A finding about any of these is not a finding against this task."
  },
  {
   "id": "AC-3",
   "verify": "bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-|TASK-12\"",
   "test_tier": "integration",
   "verification_service": "bun test 1.4.2 running the committed network-module.test.ts: real module-run, emitted CLI, Biome, bun build --compile, T2 conformance, mkfifo and nested bun test child processes, loopback Hono, tRPC and Bun.serve servers, and the real filesystem",
   "scenario": {
    "id": "TASK-13.AC-3",
    "test_tier": "integration",
    "verification_service": "bun test 1.4.2 running the committed network-module.test.ts: real module-run, emitted CLI, Biome, bun build --compile, T2 conformance, mkfifo and nested bun test child processes, loopback Hono, tRPC and Bun.serve servers, and the real filesystem",
    "negative_control": {
     "would_fail_if": [
      "the five assertions AC-2 adds are omitted (the start state): the assertion-count check `n=$(grep -c 'expect(' packages/action-network-client-generator/test/network-module.test.ts); echo \"expect_lines=$n\"; test \"$n\" -eq 339` prints `expect_lines=334` and exits 1",
      "an existing case or assertion is removed, skipped or weakened to make the run pass: `git diff --numstat` shows a deleted line other than the 16 closings, or `grep -c 'expect('` prints less than 339",
      "a child cap or HTTP deadline is changed (for example invokeEmittedCli's 15_000 default or AC-7's 3_000): a deleted line outside the 16 closings",
      "a test name is changed: TASK-06's or TASK-12's filters select a different number of tests",
      "a file other than network-module.test.ts is changed by this task's commits: `git diff --name-only $(git merge-base HEAD improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust) HEAD` lists it"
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
        "run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-|TASK-12\"` on the unchanged file and keep the log as the regression baseline, which is not the RED (15 pass on a quiet host; a failure at 5000 ms is the defect itself and is kept as evidence)",
        "on the unchanged file, whose `shasum -a 256` prints `b9a8524b21da4b67872953c28e314e1502d91fe3a57ae4db0c16ae1250db9556`, run AC-3's assertion-count check `n=$(grep -c 'expect(' packages/action-network-client-generator/test/network-module.test.ts); echo \"expect_lines=$n\"; test \"$n\" -eq 339` and keep the log: watch it print `expect_lines=334` and exit 1, because the five assertions AC-2 adds are absent; this is the RED",
        "make the changes of agent instruction 4 and run `biome check --write` on the file",
        "run `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-|TASK-12\"` on the clean candidate, twice; then TASK-06's filters `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-1\"` to `-t \"AC-8\"`; then TASK-12's filters `-t \"TASK-12 script mode\"`, `-t \"TASK-12 binary hash\"` and `-t \"TASK-12 multipleOf\"`",
        "run the same assertion-count check on the clean candidate: it prints `expect_lines=339` and exits 0",
        "run `git diff --numstat a760825 -- packages/action-network-client-generator/test/network-module.test.ts`, `git diff -U0 a760825 -- packages/action-network-client-generator/test/network-module.test.ts | grep '^-[^-]'`, `git diff --name-only $(git merge-base HEAD improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust) HEAD`, `grep -c 'expect(' packages/action-network-client-generator/test/network-module.test.ts` and `grep -cE '\\.(skip|todo|only|if|skipIf|failing)\\(|^\\s+return;$' packages/action-network-client-generator/test/network-module.test.ts`"
       ]
      },
      "end_state": {
       "must_observe": [
        "`bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-|TASK-12\"` exits 0 with `15 pass` and `0 fail`, twice",
        "TASK-06's filters print `Ran 3 tests` (AC-1), `Ran 2 tests` (AC-5) and `Ran 1 test` for the other six; TASK-12's print `Ran 1 test`, `Ran 2 tests` and `Ran 1 test`; each shows `0 fail`",
        "`git diff --numstat a760825` reports 16 deleted lines for the file, and the deleted lines are 11 `-  });`, 3 `-  }, 180_000);`, 1 `-  }, 120_000);` and 1 `-});`",
        "`grep -c 'expect('` prints 339 and the skip grep prints 0",
        "the RED log, run on the unchanged file (sha256 `b9a8524b21da4b67872953c28e314e1502d91fe3a57ae4db0c16ae1250db9556`), prints `expect_lines=334` and records `EXIT_CODE=1`; the same check on the clean candidate prints `expect_lines=339` and exits 0"
       ],
       "must_not_observe": [
        "a deleted line other than the 16 closings (an edited case, assertion or cap)",
        "a file other than network-module.test.ts in `git diff --name-only $(git merge-base HEAD improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust) HEAD` (this task's own changes touch nothing else)",
        "`grep -c 'expect('` printing less than 339",
        "an AC-3 RED log that exits 0, such as the passing start-tree baseline offered as the RED (F-TASK-13-1)"
       ]
      }
     }
    ]
   },
   "text": "Nothing else changes. Only network-module.test.ts changes. `git diff --numstat a760825 -- packages/action-network-client-generator/test/network-module.test.ts` reports 16 deleted lines, and they are exactly the 16 closing lines the `## Context` table names: eleven `  });`, three `  }, 180_000);`, one `  }, 120_000);` and the hook's `});`. Every added line is one of the 16 new closing lines, AC-1's five comment lines, or AC-2's insertions: 14 warm-up lines, the 9-line expectedReasons map, the 3-line log and the 2 assertions in 4 lines (51 added lines with agent instruction 4's code after `biome check --write`). No case, assertion, child cap or HTTP deadline is removed or weakened: the file still holds 15 `test(` calls, `grep -c 'expect(' packages/action-network-client-generator/test/network-module.test.ts` prints 339 (334 before, plus 5), and it holds no `.skip`, `.todo`, `.only`, `.if`, `.skipIf` or `.failing` call and no early `return;`. Every test passes on Bun's default deadline: `bun test packages/action-network-client-generator/test/network-module.test.ts -t \"AC-|TASK-12\"` exits 0 with 15 pass, twice. TASK-06's filters -t \"AC-1\" to -t \"AC-8\" run 3, 1, 1, 1, 2, 1, 1 and 1 tests, and TASK-12's filters -t \"TASK-12 script mode\", -t \"TASK-12 binary hash\" and -t \"TASK-12 multipleOf\" run 1, 2 and 1, each with 0 fail. Stop rule: this criterion covers network-module.test.ts only. It promises nothing about a root `bun test` failure in another test file, which this task reports and does not fix. A finding about any of these is not a finding against this task."
  }
 ]
}
-->

## Out of scope

- Product code. No file under packages/*/src changes. The controls mutate jsonrpc-cli.ts only on disposable copies, never on the branch.
- Child caps and HTTP deadlines: runCmd's 60_000 default, invokeModuleRun's 120_000, invokeEmittedCli's 15_000 default, AC-2's 120_000 compile cap, AC-7's 3_000 cap, every `timeout_ms` and `x-rex-timeout-ms` in a module_config, and the loopback servers' stalls. Each stays as TASK-06 and TASK-12 set it.
- Other test files, including config-security.test.ts, which AC-8 runs as a nested child, and the rex-codegen suites. If the root run fails in another file, report the file and the failing case under `concerns`. Do not fix it here.
- A blanket deadline (bunfig.toml `timeout`, `setDefaultTimeout`, or `bun test --timeout` in a package script). It is not tied to any test's own children, and AC-1's `--timeout 1` check overrides it.
- TASK-06's open cycle-4 review. The orchestrator keeps it in remediation. This task repairs the harness that review found, so its F-TASK-06-6 and F-TASK-06-7 can be checked against this task's landed commit.

## Risks

- The new deadlines are long: up to 1_710_000 ms (28.5 minutes) for AC-1's refusal test. They only matter for a wait outside every child's cap, such as a pipe a grandchild holds open after its parent was killed. Such a wait now fails after the test's deadline instead of after 5 s. A child that hangs is still killed at its own cap, and its test fails on the next assertion, as AC-2's FIFO control shows (killed at about 3,000 ms).
- A later change that adds a child process to a test must raise that test's deadline by the child's cap. The comment above `afterEach` states the rule.
- AC-7's new reason assertions pin the seven reason strings jsonrpc-cli.ts returns today. A later rename of one of these reasons must update the map.
- The RED run with `--timeout 1` stops tests while their children are still running. The children exit at their own caps, and some temp dirs under the OS temp folder can be left behind. Run it on its own, not beside a GREEN run in the same tree.
- On an idle host each warm credential case took 16-40 ms, against the 2,500 ms check. The first launch took about 200 ms idle and up to 3-5 s on a busy host. The warm-up now absorbs it under a 15_000 ms cap.

## Verification posture

Per the Supreme Rule: this task is complete only when each AC is verified against real services: real module-run, emitted CLI, Biome, `bun build --compile`, conformance, mkfifo and nested `bun test` child processes, real loopback servers, a real FIFO and real credential files. A criterion whose proof is a stub, a skip, or a mocked process, filesystem or HTTP server is not met. Attach one proof row per AC: the command verbatim, its exit code, the RED and GREEN log paths, the control logs, and the lines that show the real services ran (the `Ran 15 tests` line, the `AC-7 phase:` lines). Every RED, GREEN and control log records `git rev-parse HEAD`, `git status --porcelain` and `bun --version` before the command, and `EXIT_CODE=<n>` after it. A GREEN log runs on the clean commit under review: its HEAD is that commit, and its `git status --porcelain` output is empty.

**The root run to attach.** After every focused verify passes, run the five AGENTS.md gates once on the clean candidate, from the repository root: `bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck`, `REX_AUTOSTART=0 bun test` and `bash scripts/check-workflows.sh`. Attach that log as the root run. Every gate exits 0, and `REX_AUTOSTART=0 bun test` reports `0 fail`. Do not pin its test count: other tasks may land tests first. The focused verifies are the proof of each AC; the root run shows the repaired file no longer breaks the required gate.

## Agent instructions

1. Start from the trunk. Check the base: `git diff --stat a760825 HEAD -- packages/action-network-client-generator/test/network-module.test.ts` prints nothing, and `shasum -a 256 packages/action-network-client-generator/test/network-module.test.ts` prints `b9a8524b21da4b67872953c28e314e1502d91fe3a57ae4db0c16ae1250db9556`. If either differs, another change landed in this file: report it under `deviations`, recount the children of each changed test (instruction 6 shows how), use the new counts in place of the `## Context` table, and use the trunk's commit in place of a760825 in AC-3's diff checks.
2. Disposable copies. Each control runs on its own copy, never on the branch:

   ```bash
   COPY=$(mktemp -d) && git archive <commit> | tar -x -C "$COPY" && (cd "$COPY" && bun install --frozen-lockfile)
   ```

   Use the start commit for a start-tree copy and the candidate commit for a candidate copy. Edit only the copy, run the verify inside it, keep the log, and delete the copy.
   - Slow-first-launch mutation, in the copy's packages/action-network-client-generator/src/jsonrpc-cli.ts, directly after the line `export async function runJsonRpcCli(spec: RuntimeCliSpec): Promise<never> {`:

     ```ts
       try {
         closeSync(openSync(`${Bun.argv[1]}.first-launch`, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL));
         Bun.sleepSync(2_600);
       } catch {}
     ```

     The emitted CLI inlines this file, so each freshly emitted script sleeps 2,600 ms on its first launch only. The marker file `<script>.first-launch` makes later launches fast.
   - FIFO mutation, in the copy's jsonrpc-cli.ts: change `fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK` to `fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW`. Opening a FIFO with no writer then blocks, until the 3,000 ms cap kills the child.
3. RED logs, on the unchanged file:
   - AC-1: `bun test packages/action-network-client-generator/test/network-module.test.ts --timeout 1 -t "AC-|TASK-12"` exits 1 with at least 11 fail. All 11 TASK-06 tests fail, each with `this test timed out after 1ms` or `a beforeEach/afterEach hook timed out for this test`. TASK-12's tests may also fail through the hook; how many depends on how fast the hook runs.
   - AC-2: `grep -c 'AC-7 phase' packages/action-network-client-generator/test/network-module.test.ts` prints 0. On a start-tree copy with the slow-first-launch mutation, `bun test packages/action-network-client-generator/test/network-module.test.ts -t "AC-7"` exits 1 at `FIFO/file check hung for missing`, with a received value of 2600 or more.
   - AC-3: its RED is the assertion-count check, run on the unchanged file: `n=$(grep -c 'expect(' packages/action-network-client-generator/test/network-module.test.ts); echo "expect_lines=$n"; test "$n" -eq 339` prints `expect_lines=334` and exits 1, because the five assertions AC-2 adds are absent. Before the check, the log records `shasum -a 256 packages/action-network-client-generator/test/network-module.test.ts`, which prints `b9a8524b21da4b67872953c28e314e1502d91fe3a57ae4db0c16ae1250db9556`. In AC-3's proof row, `red` names this log. The ordinary run `bun test packages/action-network-client-generator/test/network-module.test.ts -t "AC-|TASK-12"` stays the regression baseline, and it is not the RED. On a quiet host it gives 15 pass. If it fails at 5000 ms, keep that log too: it is the defect itself.
   - If the candidate is already committed (as 202f1fd is), rebuild the start file in the task worktree for AC-3's RED: run `git checkout a760825 -- packages/action-network-client-generator/test/network-module.test.ts`, then write the RED log. Its `git status --porcelain` lists the file as modified, and `git diff --stat a760825 -- packages/action-network-client-generator/test/network-module.test.ts` prints nothing. Then run `git checkout HEAD -- packages/action-network-client-generator/test/network-module.test.ts` and confirm `git status --porcelain` prints nothing. Never commit the start file.
4. Make the change. Edit only network-module.test.ts. Change no existing line except the 16 closing lines.
   - Directly above `afterEach(async () => {` (start line 39), insert:

     ```ts
     // TASK-13: every test passes its own deadline: the sum of the caps of the child processes it
     // awaits one after another (invokeModuleRun 120_000 ms, runCmd 60_000 ms, invokeEmittedCli
     // 15_000 ms, unless a call passes its own cap) plus 30_000 ms for its in-process work, so Bun's
     // 5_000 ms default never stops a case while a child is still inside its own cap. This hook gets
     // 30_000 ms to stop loopback servers and remove temp dirs, which hold compiled binaries.
     ```

   - Change the hook's closing line (start line 50) from `});` to `}, 30_000);`.
   - Change each test's closing line, at the start-file lines in the `## Context` table, to `  }, <deadline>);` with the table's deadline written as that numeric literal (for example `  }, 1_005_000);`). Write a plain numeric literal, not an expression: Biome keeps the test-call layout only when the last argument is a number literal.
   - In the AC-7 test, directly above the comment line `// 1. With file_env set to bad/missing/symlink/FIFO/oversize/NUL/CRLF AND env also set -> -32092 immediately, NO fallback to env, 0 HTTP requests!`, insert:

     ```ts
         // TASK-13: warm up the fresh executable with a credential-free rpc.discover under its own
         // 15_000 ms startup allowance, so its first launch is not charged to a credential case below.
         const warmStartMs = Date.now();
         const warm = await invokeEmittedCli(
           [cli],
           '{"jsonrpc":"2.0","id":"warm","method":"rpc.discover"}\n',
           { PATH: basePath },
           15_000,
         );
         const warmMs = Date.now() - warmStartMs;
         console.log(`AC-7 phase: discover exit=${warm.raw.exitCode} elapsed_ms=${warmMs}`);
         expect(warm.raw.exitCode, `discover warm-up failed:\n${warm.raw.stderr}`).toBe(0);
         expect(warm.reply?.id).toBe("warm");
         expect(warm.reply?.result).toEqual(await Bun.file(hooksSvc.openrpc_path).json());
     ```

   - Directly above `for (const tc of badFileCases) {`, insert:

     ```ts
         const expectedReasons: Record<string, string> = {
           missing: "credential_file_missing",
           "mode 0644": "credential_file_bad_mode",
           symlink: "credential_file_symlink",
           FIFO: "credential_file_not_regular",
           "oversize >8192": "credential_file_too_large",
           "NUL byte": "credential_file_invalid_chars",
           CRLF: "credential_file_invalid_chars",
         };
     ```

   - Directly after `const elapsed = Date.now() - startMs;` in that loop, and before the elapsed check, insert:

     ```ts
           console.log(
             `AC-7 phase: ${tc.label} exit=${r.raw.exitCode} elapsed_ms=${elapsed} reason=${String(r.reply?.error?.data?.reason)}`,
           );
     ```

   - Directly after ``expect(r.reply?.error?.code, `Expected -32092 for ${tc.label}`).toBe(-32092);``, insert:

     ```ts
           expect(r.raw.exitCode, `exit for ${tc.label}`).toBe(0);
           expect(r.reply?.error?.data?.reason, `reason for ${tc.label}`).toBe(expectedReasons[tc.label]);
     ```

   - Run `./node_modules/.bin/biome check --write packages/action-network-client-generator/test/network-module.test.ts`. It wraps the last assertion over 3 lines. The probe's diff was then 51 added and 16 deleted lines.
   - The warm-up is AC-7's first launch of `cli`: nothing launches `cli` before it. Do not reorder, edit or remove any existing line of AC-7, and keep its 3_000 cap and its `toBeLessThan(2_500)` check.
5. GREEN logs, on the clean candidate commit, each verify run twice:
   - AC-1: `bun test packages/action-network-client-generator/test/network-module.test.ts --timeout 1 -t "AC-|TASK-12"` exits 0 with 15 pass. Then the two deadline controls on candidate copies: put back `  });` as AC-8's closing line (exit 1, AC-8 `timed out after 1ms`), and on a second copy put back the hook's `});` (exit 1, a hook timeout).
   - AC-2: `bun test packages/action-network-client-generator/test/network-module.test.ts -t "AC-7"` exits 0 with 1 pass and the 8 `AC-7 phase:` lines AC-2 lists. Then the two controls on candidate copies: the slow-first-launch mutation (exit 0, discover `elapsed_ms` 2600 or more) and the FIFO mutation (exit 1 at `FIFO/file check hung for FIFO`, after `AC-7 phase: discover exit=0` and `AC-7 phase: FIFO exit=137`).
   - AC-3: `bun test packages/action-network-client-generator/test/network-module.test.ts -t "AC-|TASK-12"` exits 0 with 15 pass; TASK-06's filters `-t "AC-1"` to `-t "AC-8"` and TASK-12's three filters give the counts AC-3 lists; the diff and grep checks of AC-3's last step; and instruction 3's assertion-count check, which prints `expect_lines=339` and exits 0.
6. To recount a test's children (only if instruction 1 found a changed base): on a disposable copy, make `runCmd` append `options.timeoutMs ?? 60_000` and `argv.slice(0, 3)` to a log file after each child exits, and run that test alone with its `-t` filter. The sum of the logged caps plus 30_000 is its deadline. Never commit the instrumentation.
7. Run the root run of `## Verification posture` last, and attach it.
8. Do not edit any task file, SPRINT.md, or any file outside `> Files:`.

## Reading list

1. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-06/cycle-4.verdict.json`: findings F-TASK-06-6 and F-TASK-06-7, with their locations and remediations.
2. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-06/lane-triage-1.json` (the diagnosis) and `lane-bun-test-recovery.md` beside it (the six root runs and their failing cases).
3. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/handoffs/TASK-06-737b4a600b7c950ea7de2302be37942efa837c41.json`: concerns[2] and findings[3], the source of this task.
4. packages/action-network-client-generator/test/network-module.test.ts at a760825 [PRIMARY]: `afterEach` (lines 39-50), `runCmd` (lines 68-106), `invokeModuleRun` (lines 123-138), `invokeEmittedCli` (lines 151-176), and AC-7's credential cases (lines 2595-2667).
5. packages/action-network-client-generator/src/jsonrpc-cli.ts, read only: the credential-file open and its reasons (lines 948-1010), the `rpc.discover` branch (lines 1681-1691), and `runJsonRpcCli` (lines 1970-1979), where the slow-first-launch control goes.
6. TASK-12.md: `## Risks` (the 180_000 and 120_000 deadlines) and its `## Handoff` concerns (the first-child timeout in TASK-06's AC-4 filter).
7. Bun's `node_modules/.bun/bun-types@1.4.5/node_modules/bun-types/test.d.ts`: `HookOptions` (line 314) and `afterEach` (line 381), which take a timeout in ms as their last argument.
8. AGENTS.md (root): `## Verification gates`.
9. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-13/cycle-1.verdict.json`: finding F-TASK-13-1, the passing AC-3 RED that `## Amendments` (ask-35) resolves; and `cycle-3.blocked.json` beside it, whose proposal ask-35 adopts.

## Coding standards

- Tests keep driving real child processes, real loopback servers, a real FIFO and real files. No mocked process, filesystem or HTTP server.
- Change no existing line of network-module.test.ts except the 16 closing lines. Every other change is an insertion.
- No new import, helper, constant or dependency. No bunfig.toml, no `setDefaultTimeout`.
- Each deadline is a plain numeric literal with `_` separators, equal to the `## Context` table.
- Biome 2.6.9 clean (`bun run lint`) and `bun run typecheck` clean.

## Planner probe

Probed 2026-12-04 on an export of trunk b5658f9 (`git archive`), whose network-module.test.ts is byte-identical to a760825's, then `bun install --frozen-lockfile`, with Bun 1.4.2 on this Mac.

- **Child counts.** A disposable copy logged every `runCmd` child, its cap and its duration, per test. The counts and caps are the `## Context` table. On the idle host the slowest tests were AC-2 (4.3 s against its 5 s default, 15 children), AC-5's fault test (2.4 s, 47 children) and AC-3 (2.3 s, 19 children). Every other test took under 1.1 s.
- **Start state.** The whole file gave 15 pass in 15.4 s on the idle host. `bun test <file> --timeout 1 -t "AC-|TASK-12"` exited 1 with 13 fail and 2 pass: all 11 TASK-06 tests, 9 by `this test timed out after 1ms` and 2 by a hook timeout, plus 2 TASK-12 tests by a hook timeout. A first run of the whole file with `--timeout 1` failed TASK-12's script-mode and collision tests by the hook as well, which shows the hook runs on the default.
- **With instruction 4's change** (51 added, 16 deleted lines after `biome check --write`): `--timeout 1 -t "AC-|TASK-12"` gave 15 pass, 0 fail. `-t "AC-|TASK-12"` gave 15 pass. TASK-06's filters ran 3, 1, 1, 1, 2, 1, 1 and 1 tests and TASK-12's ran 1, 2 and 1, all passing. `grep -c 'expect('` went from 334 to 339.
- **AC-7 phases, idle host.** Discover 199 ms (the cold first launch). Then missing 17 ms `credential_file_missing`, mode 0644 17 ms `credential_file_bad_mode`, symlink 16 ms `credential_file_symlink`, FIFO 17 ms `credential_file_not_regular`, oversize >8192 18 ms `credential_file_too_large`, NUL byte 31 ms and CRLF 40 ms `credential_file_invalid_chars`, each exit 0.
- **Controls.**
  - Slow first launch, start tree: AC-7 exited 1 at `FIFO/file check hung for missing`, received 2823.
  - Slow first launch, candidate: AC-7 exited 0. Discover took 2821 ms and missing 18 ms.
  - O_NONBLOCK removed, candidate: AC-7 exited 1 at `FIFO/file check hung for FIFO`, received 3003, after `AC-7 phase: discover exit=0 elapsed_ms=208` and `AC-7 phase: FIFO exit=137 elapsed_ms=3003 reason=undefined`.
  - The same FIFO mutation on the start tree also failed at FIFO (received 3003), so the warm-up keeps that check's power.
  - AC-8's closing put back to `  });` on a candidate copy: `--timeout 1 -t "AC-|TASK-12"` exited 1 with 14 pass and 1 fail, AC-8 `timed out after 1ms`.
  - The hook's closing put back to `});` on a candidate copy: the same command exited 1 with 10 pass and 5 fail, each `a beforeEach/afterEach hook timed out for this test`.
- **Gates.** On the candidate, `bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck`, `REX_AUTOSTART=0 bun test` (133 pass, 0 fail, 9 files) and `bash scripts/check-workflows.sh` all exited 0.

## Amendments

### 2026-12-04: AC-3's scope check compares this task's own changes, not the whole repository since a760825 (ask-34)

Authorized by ask-34 (kind revise), from TASK-13's cycle-1 blocked report (`.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-13/cycle-1.blocked.json`, sha256 `6f2471e6a7026b3be873c4429bd40243b05e218de0da9bf6adda4fc0995f1422`) and its decision (item `TASK-13:blocked:1:scope_impact:0:6f2471e6a7026b3be873c4429bd40243b05e218de0da9bf6adda4fc0995f1422`). AC-3 said no file other than network-module.test.ts may appear in `git diff --stat a760825 HEAD`. This task starts from b0135a8, and `git diff --name-only a760825 b0135a8` already lists seven sprint planning files (SPRINT.md, TASK-03, TASK-04, TASK-07, TASK-12, TASK-13 and state.json), which the task may not edit. No candidate could meet the line. Candidate 99a21a9 met every other check.

**What changed.** Three places in AC-3 used that whole-repository range: the last `would_fail_if`, the last action step and the second `must_not_observe` line. Each now uses `git diff --name-only $(git merge-base HEAD improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust) HEAD`. The intent is unchanged: this task's commits change only network-module.test.ts. Nothing else changes. The numstat and `-U0` checks stay anchored on a760825 for the test file's path. Every other line, every verify command, the write path, the dependencies and the AGENT line are as before.

**Which left side, and why the merge base.** The left side is the merge base of HEAD and the trunk branch `improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust`.

- With no merge, the merge base is the task's start commit. For candidate 99a21a9 it is b0135a8, and the command prints only `packages/action-network-client-generator/test/network-module.test.ts` (checked 2026-12-04).
- If the driver merges the trunk into the task branch before review, the merge base moves to the merged trunk commit. The trunk's own changes drop out and only this task's changes remain. That trunk will hold at least this amendment's planning commit, which changes TASK-13.md.
- The start commit b0135a8 as the left side would list that merged TASK-13.md change and fail again.
- The implementer's `git diff --name-only HEAD^ HEAD` checks only the last commit. It misses earlier commits of the task, and on a merge commit it lists what the trunk brought in.

### 2026-12-04: give AC-3 a real start-state RED (ask-35, review finding F-TASK-13-1)

Authorized by ask-35 (kind revise), from TASK-13's cycle-3 blocked report (`.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-13/cycle-3.blocked.json`, sha256 `56a77768c3cf11656b55013df92c249f27baa118ad300a246fa8bf0dcdd011a8`), its decision (item `TASK-13:blocked:3:scope_impact:0:56a77768c3cf11656b55013df92c249f27baa118ad300a246fa8bf0dcdd011a8`, `blocked-decision-c3.json`, sha256 `a6149dc8dd2d55b7fc50c3431f799aece5824ff8dd9567de5f835c862fd1f82d`) and the cycle-1 review (`cycle-1.verdict.json`, sha256 `d1bcbd2a67e2252ec93a1a823dc8979d11d847c51e14f22f6e8c7d48e3df5d46`). The review passed all three checks on candidate 202f1fd, and each of its own mutations was caught. It failed AC-3 only on its proof row: the RED log recorded the start-tree baseline with 15 pass and exit 0. AC-3's first step and agent instruction 3 named that passing run as the RED, while the contract declares no RED exemption. The contract and the review rule disagreed.

**The shape chosen: the implementer's.** AC-3's RED is its existing assertion-count check, written as a command that can fail: `n=$(grep -c 'expect(' packages/action-network-client-generator/test/network-module.test.ts); echo "expect_lines=$n"; test "$n" -eq 339`. On the start file it prints `expect_lines=334` and exits 1, because the five assertions AC-2 adds are absent. On the candidate it prints `expect_lines=339` and exits 0. Probed 2026-12-04 on the file's bytes at a760825 (sha256 `b9a8524b21da4b67872953c28e314e1502d91fe3a57ae4db0c16ae1250db9556`) and at 202f1fd (sha256 `0cf4a937a799f5f25e221fee18d27675b385c0488c32ddd1b0fadef2601d9ded`), taken with `git show`: 334 and exit 1, then 339 and exit 0. The ordinary run is still logged on the start file, as the regression baseline, but it is no longer the RED.

Why this one:

- It fails on the start file on any host, for a reason that is AC-3's own end state (339 assertion lines), and the same command passes on the candidate. A reviewer checks it by reading two numbers and two exit codes.
- Exact equality also catches a trade: removing one existing assertion while adding the five gives 338.
- Candidate 202f1fd needs no code change.

Why not the alternatives:

- `verification_policy.requires_red_evidence: false` applies to the whole task in the contract format, so it would also drop the RED that AC-1 and AC-2 need (the same reason as ask-22 for TASK-10). A real RED needs no exemption, so `verification_policy` stays absent.
- AC-3's verify on a start-tree copy with the slow-first-launch mutation would fail, because its filter selects AC-7, but at AC-7's `missing` case, which is AC-2's RED again. Whether other tests also cross 5,000 ms there depends on host load. It adds no new evidence, so it was not probed.

What changed:

- **AC-3 scenario.** Step 1 names the ordinary run as the regression baseline, not the RED. A new step 2 is the RED above. A new step 5 runs the same check on the candidate. A new first `would_fail_if` names the start state. A new `must_observe` gives the RED's and the candidate's numbers and exit codes. A new `must_not_observe` refuses an AC-3 RED that exits 0.
- **Agent instruction 3.** AC-3's line names the RED and says `red` in the proof row points at it. A new line says how to rebuild the start file in the task worktree when the candidate is already committed, as TASK-10 did after ask-22.
- **Agent instruction 5.** AC-3's GREEN line adds the count check.
- **Reading list.** Item 9 names F-TASK-13-1 and the cycle-3 blocked report.

Not changed: the objective, AC-1 to AC-3 and their text, every verify command, the Test Criteria, the fixtures, the write_allowed path, the AGENT line, the dependencies on TASK-06 and TASK-12, the scenarios of AC-1 and AC-2 and their RED, and every existing AC-3 check: the regression baseline, the numstat and `-U0` checks on a760825, the merge-base scope check, the `grep -c 'expect('` line and the skip grep. The cycle-2 GREEN logs and the review's mutation logs stay valid. Only AC-3's RED log is new. It replaces the passing log in AC-3's proof row.

## Handoff

```json
{
  "task": "TASK-13",
  "commit_sha": "0230a38e41c7baee52ca67a8d13fcc9633b35d66",
  "done": "Completed TASK-13 cycle 4 on the clean candidate. The committed repair gives all 15 tests and the cleanup hook explicit deadlines and warms up the emitted CLI before timing credential checks. AC-3 now has a failing receipt from the pinned start file. Each acceptance command passed twice, all 11 regression filters selected the expected tests, and all five repository gates passed with 133 tests and zero failures.",
  "deviations": [
    "Captured the AC-3 RED late using the pinned start file per ask-35 and restored HEAD before all candidate checks.",
    "Reused the verified cycle 1 RED receipts for AC-1 and AC-2 and kept implementer-cycle-1/red/ac-3.log as the passing regression baseline.",
    "The existing repair at 99a21a9 required no source change or new commit in cycle 4."
  ],
  "concerns": [],
  "findings": [
    "F-TASK-13-1 has a failing start-state receipt in implementer-cycle-4/red/ac-3.log:6 and a passing candidate count in implementer-cycle-4/green/static-audit.log:50.",
    "The scope audit records one changed file, 51 insertions and 16 closing-line replacements, with zero skip or early-return matches.",
    "Removing either deadline triggered a timeout under the 1 ms default in implementer-cycle-4/controls/ac-1-ac8.log and implementer-cycle-4/controls/ac-1-hook.log.",
    "The slow-launch control logged discovery at 2831 ms and the missing-file check at 33 ms in implementer-cycle-4/controls/ac-2-slow.log:19.",
    "The blocked-open control logged FIFO exit 137 at 3003 ms before the stopwatch assertion failed in implementer-cycle-4/controls/ac-2-fifo.log:23.",
    "All five repository gate receipts are in implementer-cycle-4/green/root-gates.log."
  ],
  "scope_impact": [],
  "feedback": []
}
```
