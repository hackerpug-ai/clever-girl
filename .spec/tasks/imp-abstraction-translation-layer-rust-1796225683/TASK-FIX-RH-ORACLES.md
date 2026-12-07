# FIX-RH-ORACLES: Make three weak test oracles fail on the red-hat review's mutations (per-input timing, special mode bits and symlink targets, documented Lua errors)

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: fix
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: none
> Files: packages/rex-codegen/test/engine.e2e.test.ts, packages/action-network-client-generator/test/network-module.test.ts, packages/rex-codegen/test/docs.test.ts
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts) and the published red-hat report `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/red-hat-report.md` (sha256 `4385d5e9fe7103e43ca7052fc432a1027ab550be39871bec8599b22e23bd356c`), findings F-006 to F-008 and their change CHG-006

## Context

**What this task is.** A test oracle is the check that decides whether a test passes. The end-of-sprint red-hat review broke the product on purpose in three places (a mutation) and found that the test meant to guard each place stayed green. A test that stays green on broken code proves nothing, so the review rated all three CRITICAL. The orchestrator recorded one `red_hat` add decision for each, all pointing here. This task changes only tests; the product code is right today, and these tests must start proving it.

| Finding | The mutation that survived | What the test checks today | Test |
|---|---|---|---|
| F-006 | The engine reports 0 ms for every input (`elapsed_ms: performance.now() - inputStart` → `elapsed_ms: 0`, packages/rex-codegen/src/engine.ts:353). | That each input's `elapsed_ms` is some number. Zero is a number. | TASK-03's "AC-6 emits one timed JSON summary per CLI run", engine.e2e.test.ts:1428 |
| F-007 | Check mode compares the script's mode under `0o777` instead of `0o7777` (network-module.ts:1097), so it ignores the setuid, setgid and sticky bits. | Only the modes 0644, 0775 and 0700. None sets a special bit, so the weaker mask gives the same answer. Nothing pins that a symlinked script is judged by its target. | TASK-12's "TASK-12 script mode: ...", network-module.test.ts:2976 |
| F-008 | The emitted Lua turns a -32097 reply (a hook failed after the remote change happened) into `retryable = true` (runners.ts:637). Retrying would repeat a completed remote change. | That the two docs' error tables equal the exported `PINNED_ERROR_CODE_TABLE`. The emitted Lua never enters the check, so the docs can promise `retryable=false` while the actions return `true`. | TASK-08's "AC-3 keeps both published contract tables aligned with the reader and runner", docs.test.ts:133 |

The review reproduced all three (test-quality.md, R-1 to R-3), and the planner reproduced them again on this Mac (`## Planner probe`, item 1).

**What the fix is, in one line each.** F-006: make the fixture sleep 1 s before it answers, and require each input's time to be at least 900 ms. F-007: add a 04755 case and a pair of symlink cases. F-008: drive every documented error row through generated Lua in a real Rex and compare the reply with the row.

**F-008: the review offered two fixes; this task takes the second.** One was to make the Lua emitter and the docs test share one code-to-error mapping, which means rewriting how runners.ts builds its branches. The other was to bind the live reply to the documented row. This task binds the live reply: it changes no product code, it tests what a user of the docs relies on (the reply a generated action really gives), and it catches a drift on either side, in the docs or in the emitter. The existing table test stays, so the docs also stay equal to `PINNED_ERROR_CODE_TABLE`.

**Why each verify runs a mutation.** Each finding is about a test that cannot fail, so passing is not enough. Each verify runs the focused test on the real code (it must pass), then applies the review's exact mutation to the source file with `perl -pi -e`, runs the same test again (it must now fail, on the value named in the criterion), and copies the source back. A `trap` copies it back even if the run is interrupted, and the verify checks with `cmp` that the file is exactly as it was. F-007 also runs a second mutation, `stat` → `lstat`, for the symlink case.

**No helper file is needed.** packages/rex-codegen/test/helpers.ts already exports what the F-008 test uses: `startIsolatedRex`, `parseLuaActionError`, `luaToolSkip`, `REX_BIN`, `FIXTURE_CLI_PATH`, `cleanupTempDir` and `makeShortTempDir`. The real fixture CLI (test/fixtures/fixture-cli.ts, `handleDriveMode` at line 528) already answers every pinned code. So the write paths are the three test files and nothing else.

**Proof that the fix fits.** The planner made the three test changes in a scratch copy outside the repository (`## Planner probe`, item 3: +17/-3, +37/-1 and +87/-1 lines). On the trunk's tests, every verify failed because its mutant survived. On the changed tests, every verify passed and its mutant failed. The four touched test files passed whole (63 tests), and lint and typecheck were clean. The reference is not committed anywhere: write the change yourself, RED first.

**Write paths, and why:**

| File | Why |
|---|---|
| packages/rex-codegen/test/engine.e2e.test.ts | F-006: TASK-03's AC-6 test (lines 1428-1448). The fixture's `delay` support already exists in `project()` (line 58). |
| packages/action-network-client-generator/test/network-module.test.ts | F-007: TASK-12's script-mode test (lines 2976-3093). `chmodSync`, `lstatSync`, `symlinkSync`, `copyFile` and `rm` are already imported (lines 3-4). |
| packages/rex-codegen/test/docs.test.ts | F-008: a new AC-3 test beside TASK-08's (line 133), using the file's own `markdownTable` (line 105). |

The verifies edit packages/rex-codegen/src/engine.ts, packages/action-network-client-generator/src/network-module.ts and packages/rex-codegen/src/plugins/rex-lua/runners.ts for a few seconds each and put them back. These files are not write paths: the commit must not change them.

For the pinned decisions and the chunks' full text, read the binding scope named on the `> Scope:` line. That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: (F-006) The per-input timing oracle fails when the measured time is fake. In packages/rex-codegen/test/engine.e2e.test.ts, TASK-03's test "AC-6 emits one timed JSON summary per CLI run" writes `{"delay":1}` to the project's fixture-env.json before its runs, so the fixture sleeps 1 s (a real `/bin/sleep`) before it answers the input's discover call. For generate, for --check, and for the failing --check after the drift edit, it asserts that the input's `elapsed_ms` is at least 900 (the 1 s delay less 100 ms for clock rounding) and that the run's own `elapsed_ms` is at least the input's. It reads those numbers before any `toMatchObject` call, because Bun 1.4.2's `toMatchObject` overwrites the values it matched with `expect.any()` inside arrays. It keeps every assertion it had, gets a 60_000 ms timeout, and prints `RECEIPT timing floor_ms=900 generate=ok check=ok failed_check=ok discover_calls=3`. The verify runs the test, then replaces the measured per-input time in packages/rex-codegen/src/engine.ts (`elapsed_ms: performance.now() - inputStart`, line 353) with `0`, the red-hat review's mutation, and runs it again. The second run must fail with `Received: 0`, and the verify puts engine.ts back. Stop rule: this criterion promises a lower bound only. It says nothing about an upper bound or about timing accuracy, and it changes no source file.
- [ ] AC-2: (F-007) The script-mode oracle catches a special permission bit and a symlink judged by the wrong mode. In packages/action-network-client-generator/test/network-module.test.ts, TASK-12's test "TASK-12 script mode: check mode reports non-0755 script permissions without chmodding or listing the binary" keeps everything it has and gains two cases. (1) It sets the dev script to `04755` (the setuid bit on an otherwise 0755 file), asserts that the filesystem kept `04755`, runs module-run check, and asserts that `drifted_files` is exactly the script and that its mode is still `04755` (check neither chmods nor runs the script). (2) It replaces the script with a symlink to a copy of itself and runs check twice: with the target at `0644`, `drifted_files` is exactly the script path; with the target at `0755`, it is `[]`. Each time the path is still a symlink and the target keeps its mode. Together the two link cases catch a check that reads the link's own mode, whatever mode the platform gives a symlink (0755 on this Mac, 0777 on Linux). Its observation line adds `04755=>[...]` to `dev=[...]` and a new `link=[0644=>[...], 0755=>[]]`. The verify runs the test, then makes two mutations of `hasMode` in packages/action-network-client-generator/src/network-module.ts (line 1097), one at a time, running the test once after each and putting the file back: the mask `0o7777` becomes `0o777` (the red-hat review's mutation), and `stat` becomes `lstat`. Each must fail the test. Stop rule: setgid and sticky bits are not tested, because a non-root user can lose them silently on macOS. This criterion changes no source file.
- [ ] AC-3: (F-008) The docs gate observes the Lua errors it documents. packages/rex-codegen/test/docs.test.ts gains the test "AC-3 binds every documented error row to the Lua error a generated action returns through Rex", so TASK-08's verify (`-t "AC-3"`) runs it. It parses the pinned error table (`| code | name | when | executed | Lua error |`) from both docs/building-modules.md and AGENTS.md and requires the two to be equal, with 11 rows. It generates Rex Lua (`generateRexLua`) for a two-method document, `drive.readonly` and `drive.mutating`, whose command is the real fixture CLI, and starts an isolated Rex with `startIsolatedRex`. For each documented row it calls both actions with the fixture mode that makes the CLI answer that code: `err-<code>`, `err-<code>-id-1` for -32700 and -32600, and `http-404` for the 400-599 row. Each call must fail with the Lua error the row names, the row's code as `rpc_code`, `retryable` exactly as the row documents it (absent when the row names none), and, for the 400-599 row, a `status` equal to the `rpc_code`. It prints `RECEIPT docs error rows bound to Rex rows=11 calls=22` followed by each observation. It skips only where lua-rex.e2e.test.ts skips (`luaToolSkip(REX_BIN)`: in CI without rex and without `REQUIRE_REX=1`). The verify runs the AC-3 selector with `REQUIRE_REX=1`, which must pass both AC-3 tests, then changes the emitted -32097 mapping in packages/rex-codegen/src/plugins/rex-lua/runners.ts (line 637) to `retryable = true`, the red-hat review's mutation, and runs it again. The new test must fail with `Received: true`, and the verify puts runners.ts back. Stop rule: this criterion binds each documented row to the live reply. It does not make runners.ts build its branches from PINNED_ERROR_CODE_TABLE (the review's other option), it changes no source file, and it sees -32098 and -32097 only through the fixture's fixed replies.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | TASK-03's AC-6 timing test, with a 1 s fixture delay, requires every per-input elapsed_ms to be at least 900, passes on the real engine, and fails when engine.ts reports 0 for the input; engine.ts is put back. | AC-1 | `d=$(mktemp -d); f=packages/rex-codegen/src/engine.ts; T=packages/rex-codegen/test/engine.e2e.test.ts; t="AC-6 emits one timed JSON summary per CLI run"; cp "$f" "$d/orig"; trap 'cp "$d/orig" "$f"' EXIT INT TERM; bun test "$T" -t "$t" >"$d/base.log" 2>&1; b=$?; cat "$d/base.log"; perl -pi -e 's/elapsed_ms: performance\.now\(\) - inputStart/elapsed_ms: 0/' "$f"; m=$(grep -cF 'elapsed_ms: 0 };' "$f"); bun test "$T" -t "$t" >"$d/mutant.log" 2>&1; s=$?; cp "$d/orig" "$f"; cat "$d/mutant.log"; p=$(grep -c '^ 0 fail$' "$d/base.log"); n=$(grep -c '^ [0-9]* skip$' "$d/base.log"); c=$(grep -c '^RECEIPT timing floor_ms=900 generate=ok check=ok failed_check=ok discover_calls=3$' "$d/base.log"); k=$(grep -cF "(fail) $t" "$d/mutant.log"); z=$(grep -cF 'Received: 0' "$d/mutant.log"); if cmp -s "$d/orig" "$f"; then r=1; else r=0; fi; echo "ORACLE-F006 base_exit=$b base_zero_fail=$p base_skips=$n receipt=$c mutation_applied=$m mutant_exit=$s mutant_failed=$k mutant_received_0=$z restored=$r"; [ "$b" -eq 0 ] && [ "$p" -eq 1 ] && [ "$n" -eq 0 ] && [ "$c" -eq 1 ] && [ "$m" -eq 1 ] && [ "$s" -ne 0 ] && [ "$k" -eq 1 ] && [ "$z" -ge 1 ] && [ "$r" -eq 1 ]` | [ ] TRUE [ ] FALSE |
| 2 | TASK-12's script-mode test reports a 04755 script and a symlink whose 0644 target differs from 0755 as drift without chmodding, passes on the real check, and fails under both the 0o777 mask and the lstat mutation; network-module.ts is put back. | AC-2 | `d=$(mktemp -d); f=packages/action-network-client-generator/src/network-module.ts; T=packages/action-network-client-generator/test/network-module.test.ts; t="TASK-12 script mode"; cp "$f" "$d/orig"; trap 'cp "$d/orig" "$f"' EXIT INT TERM; bun test "$T" -t "$t" >"$d/base.log" 2>&1; b=$?; cat "$d/base.log"; perl -pi -e 's/\Q.mode & 0o7777) === mode\E/.mode & 0o777) === mode/' "$f"; m1=$(grep -cF '.mode & 0o777) === mode' "$f"); bun test "$T" -t "$t" >"$d/mask.log" 2>&1; s1=$?; cp "$d/orig" "$f"; cat "$d/mask.log"; perl -pi -e 's/\Q((await stat(filePath)).mode\E/((await lstat(filePath)).mode/' "$f"; m2=$(grep -cF '((await lstat(filePath)).mode & 0o7777) === mode' "$f"); bun test "$T" -t "$t" >"$d/lstat.log" 2>&1; s2=$?; cp "$d/orig" "$f"; cat "$d/lstat.log"; p=$(grep -c '^ 0 fail$' "$d/base.log"); n=$(grep -c '^ [0-9]* skip$' "$d/base.log"); o=$(grep -c '^TASK-12 script mode observation: .*04755=>\[".*link=\[0644=>\[".*0755=>\[\]\]' "$d/base.log"); k1=$(grep -c '^(fail) .*TASK-12 script mode' "$d/mask.log"); k2=$(grep -c '^(fail) .*TASK-12 script mode' "$d/lstat.log"); if cmp -s "$d/orig" "$f"; then r=1; else r=0; fi; echo "ORACLE-F007 base_exit=$b base_zero_fail=$p base_skips=$n observation=$o mask_applied=$m1 mask_exit=$s1 mask_failed=$k1 lstat_applied=$m2 lstat_exit=$s2 lstat_failed=$k2 restored=$r"; [ "$b" -eq 0 ] && [ "$p" -eq 1 ] && [ "$n" -eq 0 ] && [ "$o" -eq 1 ] && [ "$m1" -eq 1 ] && [ "$s1" -ne 0 ] && [ "$k1" -eq 1 ] && [ "$m2" -eq 1 ] && [ "$s2" -ne 0 ] && [ "$k2" -eq 1 ] && [ "$r" -eq 1 ]` | [ ] TRUE [ ] FALSE |
| 3 | A docs test drives every documented error row of both docs through generated Lua in an isolated Rex, passes, and fails when runners.ts emits retryable=true for -32097; runners.ts is put back. | AC-3 | `d=$(mktemp -d); f=packages/rex-codegen/src/plugins/rex-lua/runners.ts; T=packages/rex-codegen/test/docs.test.ts; t="AC-3 binds every documented error row to the Lua error a generated action returns through Rex"; cp "$f" "$d/orig"; trap 'cp "$d/orig" "$f"' EXIT INT TERM; REQUIRE_REX=1 bun test "$T" -t "AC-3" >"$d/base.log" 2>&1; b=$?; cat "$d/base.log"; perl -pi -e 's/\Qerror = "hook_failed", rpc_code = -32097, retryable = false\E/error = "hook_failed", rpc_code = -32097, retryable = true/' "$f"; m=$(grep -cF 'error = "hook_failed", rpc_code = -32097, retryable = true' "$f"); REQUIRE_REX=1 bun test "$T" -t "AC-3" >"$d/mutant.log" 2>&1; s=$?; cp "$d/orig" "$f"; cat "$d/mutant.log"; p=$(grep -c '^ 0 fail$' "$d/base.log"); n=$(grep -c '^ [0-9]* skip$' "$d/base.log"); q=$(grep -c '^ 2 pass$' "$d/base.log"); c=$(grep -c '^RECEIPT docs error rows bound to Rex rows=11 calls=22 ' "$d/base.log"); k=$(grep -cF "(fail) $t" "$d/mutant.log"); z=$(grep -cF 'Received: true' "$d/mutant.log"); if cmp -s "$d/orig" "$f"; then r=1; else r=0; fi; echo "ORACLE-F008 base_exit=$b base_zero_fail=$p base_skips=$n base_two_pass=$q receipt=$c mutation_applied=$m mutant_exit=$s mutant_failed=$k mutant_received_true=$z restored=$r"; [ "$b" -eq 0 ] && [ "$p" -eq 1 ] && [ "$n" -eq 0 ] && [ "$q" -eq 1 ] && [ "$c" -eq 1 ] && [ "$m" -eq 1 ] && [ "$s" -ne 0 ] && [ "$k" -eq 1 ] && [ "$z" -ge 1 ] && [ "$r" -eq 1 ]` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "FIX-RH-ORACLES",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "The trunk improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust at a0470b32533d0d6d8950ad7ca3777e320475a2df. Its packages/ tree equals eca2d0b6166e6032548d206e18e5abf78a3b6d6f, the candidate the end-of-sprint red-hat review checked; a0470b3 adds only ask-52's planning files. On this Mac (macOS 26.4.1, Bun 1.4.2, rex 1.0.1), each of the review's three mutations survives its focused test (`## Planner probe`, 2026-12-07). A later trunk commit that leaves the six files below unchanged is the same start state.",
   "seed_method": "cli",
   "records": [
    "`shasum -a 256 packages/rex-codegen/test/engine.e2e.test.ts` prints `a5b50be2577fa68e2da88a01fbf3e4f45bed613dd150cc2b77cfe6e3e0a833f6` (1916 lines)",
    "`shasum -a 256 packages/action-network-client-generator/test/network-module.test.ts` prints `1677e415c755e95c33fa29d6b34844ebe1d8cbb543aa78253144324999542a44` (3881 lines)",
    "`shasum -a 256 packages/rex-codegen/test/docs.test.ts` prints `59ae52552852ced3d5cf2f692949edb0600f9c5fd39b05fdba8ebd59b09c48a1` (363 lines)",
    "`shasum -a 256 packages/rex-codegen/src/engine.ts` prints `d2969ed35596a57fa2b900a9735d13e175c95eaf1fb0ba9222cff7f8f31ee53c` (450 lines)",
    "`shasum -a 256 packages/action-network-client-generator/src/network-module.ts` prints `181a09ad6e18eaacdb1c121ffadc7ea2bcc288e97961d57d5470572123861fa1` (1429 lines)",
    "`shasum -a 256 packages/rex-codegen/src/plugins/rex-lua/runners.ts` prints `4b332955c2cf2b4436bf5e6d03165056ca35d4a9cff88ae27d287da9f1609d86` (868 lines)",
    "`bun --version` prints 1.4.2 and the first line of `rex version` prints `rex 1.0.1`",
    "`perl -v` runs (the verifies use `perl -pi -e` to apply each mutation, the same on macOS and Linux)"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/rex-codegen/test/engine.e2e.test.ts",
   "packages/action-network-client-generator/test/network-module.test.ts",
   "packages/rex-codegen/test/docs.test.ts"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "d=$(mktemp -d); f=packages/rex-codegen/src/engine.ts; T=packages/rex-codegen/test/engine.e2e.test.ts; t=\"AC-6 emits one timed JSON summary per CLI run\"; cp \"$f\" \"$d/orig\"; trap 'cp \"$d/orig\" \"$f\"' EXIT INT TERM; bun test \"$T\" -t \"$t\" >\"$d/base.log\" 2>&1; b=$?; cat \"$d/base.log\"; perl -pi -e 's/elapsed_ms: performance\\.now\\(\\) - inputStart/elapsed_ms: 0/' \"$f\"; m=$(grep -cF 'elapsed_ms: 0 };' \"$f\"); bun test \"$T\" -t \"$t\" >\"$d/mutant.log\" 2>&1; s=$?; cp \"$d/orig\" \"$f\"; cat \"$d/mutant.log\"; p=$(grep -c '^ 0 fail$' \"$d/base.log\"); n=$(grep -c '^ [0-9]* skip$' \"$d/base.log\"); c=$(grep -c '^RECEIPT timing floor_ms=900 generate=ok check=ok failed_check=ok discover_calls=3$' \"$d/base.log\"); k=$(grep -cF \"(fail) $t\" \"$d/mutant.log\"); z=$(grep -cF 'Received: 0' \"$d/mutant.log\"); if cmp -s \"$d/orig\" \"$f\"; then r=1; else r=0; fi; echo \"ORACLE-F006 base_exit=$b base_zero_fail=$p base_skips=$n receipt=$c mutation_applied=$m mutant_exit=$s mutant_failed=$k mutant_received_0=$z restored=$r\"; [ \"$b\" -eq 0 ] && [ \"$p\" -eq 1 ] && [ \"$n\" -eq 0 ] && [ \"$c\" -eq 1 ] && [ \"$m\" -eq 1 ] && [ \"$s\" -ne 0 ] && [ \"$k\" -eq 1 ] && [ \"$z\" -ge 1 ] && [ \"$r\" -eq 1 ]",
   "test_tier": "integration",
   "verification_service": "The real rex-codegen CLI, `bun packages/rex-codegen/src/cli.ts generate` and `generate --check`, run as child processes on a real temp project whose `openrpc-discover` input calls the real fixture command, which sleeps through a real `/bin/sleep 1` before it answers. The mutation is a real edit of packages/rex-codegen/src/engine.ts, run through the same test and then reverted. No mocked clock, timer or process.",
   "scenario": {
    "id": "FIX-RH-ORACLES.AC-1",
    "test_tier": "integration",
    "verification_service": "The real rex-codegen CLI, `bun packages/rex-codegen/src/cli.ts generate` and `generate --check`, run as child processes on a real temp project whose `openrpc-discover` input calls the real fixture command, which sleeps through a real `/bin/sleep 1` before it answers. The mutation is a real edit of packages/rex-codegen/src/engine.ts, run through the same test and then reverted. No mocked clock, timer or process.",
    "negative_control": {
     "would_fail_if": [
      "the test is left unchanged (the trunk): the zero-duration mutant passes it, so the verify prints `mutant_exit=0 mutant_failed=0` and `receipt=0`, and exits 1",
      "the floor is checked after `toMatchObject` on the failing --check summary: Bun overwrites the matched number, the assertion errors with `Expected and actual values must be numbers or bigints`, and the base run fails (planner probe item 3)",
      "the fixture delay is omitted: the input takes about 50 ms, the 900 ms floor fails in the base run, and the verify prints `base_exit=1`",
      "the mutation is not applied, for example because engine.ts changed: `mutation_applied=0` and the verify exits 1"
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
        "on the unmodified start state (fixture `reproduction`), after `bun install --frozen-lockfile`, run the verify once with `/bin/sh -c` from the task worktree's root and keep the log as the RED",
        "change TASK-03's AC-6 test in packages/rex-codegen/test/engine.e2e.test.ts as agent instruction 3 says, and commit",
        "on the clean committed candidate sent to review, run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints `ORACLE-F006 base_exit=0 base_zero_fail=1 base_skips=0 receipt=1 mutation_applied=1 mutant_exit=1 mutant_failed=1 mutant_received_0=1 restored=1` and exits 0",
        "the GREEN's base run prints `RECEIPT timing floor_ms=900 generate=ok check=ok failed_check=ok discover_calls=3` and two `TIMING` lines whose input `elapsed_ms` is at least 900",
        "the GREEN's mutant run prints `(fail) AC-6 emits one timed JSON summary per CLI run` and `Received: 0`",
        "the RED prints `ORACLE-F006 base_exit=0 base_zero_fail=1 base_skips=0 receipt=0 mutation_applied=1 mutant_exit=0 mutant_failed=0 mutant_received_0=0 restored=1` and exits 1",
        "the GREEN log records, before its command, `git rev-parse HEAD` equal to the commit sent to review and an empty `git status --porcelain`, and after it `git status --porcelain` is still empty"
       ],
       "must_not_observe": [
        "the start-state signature in the GREEN: `mutant_exit=0`, `mutant_failed=0` or `receipt=0`",
        "a `(skip)` line, a retry, or an assertion of TASK-03's test removed or loosened (the elapsed_ms `expect.any(Number)` shapes and the discover count stay)",
        "a change to packages/rex-codegen/src/engine.ts or any source file in the commit, and no `restored=0`"
       ]
      }
     }
    ]
   },
   "text": "(F-006) The per-input timing oracle fails when the measured time is fake. In packages/rex-codegen/test/engine.e2e.test.ts, TASK-03's test \"AC-6 emits one timed JSON summary per CLI run\" writes `{\"delay\":1}` to the project's fixture-env.json before its runs, so the fixture sleeps 1 s (a real `/bin/sleep`) before it answers the input's discover call. For generate, for --check, and for the failing --check after the drift edit, it asserts that the input's `elapsed_ms` is at least 900 (the 1 s delay less 100 ms for clock rounding) and that the run's own `elapsed_ms` is at least the input's. It reads those numbers before any `toMatchObject` call, because Bun 1.4.2's `toMatchObject` overwrites the values it matched with `expect.any()` inside arrays. It keeps every assertion it had, gets a 60_000 ms timeout, and prints `RECEIPT timing floor_ms=900 generate=ok check=ok failed_check=ok discover_calls=3`. The verify runs the test, then replaces the measured per-input time in packages/rex-codegen/src/engine.ts (`elapsed_ms: performance.now() - inputStart`, line 353) with `0`, the red-hat review's mutation, and runs it again. The second run must fail with `Received: 0`, and the verify puts engine.ts back. Stop rule: this criterion promises a lower bound only. It says nothing about an upper bound or about timing accuracy, and it changes no source file."
  },
  {
   "id": "AC-2",
   "verify": "d=$(mktemp -d); f=packages/action-network-client-generator/src/network-module.ts; T=packages/action-network-client-generator/test/network-module.test.ts; t=\"TASK-12 script mode\"; cp \"$f\" \"$d/orig\"; trap 'cp \"$d/orig\" \"$f\"' EXIT INT TERM; bun test \"$T\" -t \"$t\" >\"$d/base.log\" 2>&1; b=$?; cat \"$d/base.log\"; perl -pi -e 's/\\Q.mode & 0o7777) === mode\\E/.mode & 0o777) === mode/' \"$f\"; m1=$(grep -cF '.mode & 0o777) === mode' \"$f\"); bun test \"$T\" -t \"$t\" >\"$d/mask.log\" 2>&1; s1=$?; cp \"$d/orig\" \"$f\"; cat \"$d/mask.log\"; perl -pi -e 's/\\Q((await stat(filePath)).mode\\E/((await lstat(filePath)).mode/' \"$f\"; m2=$(grep -cF '((await lstat(filePath)).mode & 0o7777) === mode' \"$f\"); bun test \"$T\" -t \"$t\" >\"$d/lstat.log\" 2>&1; s2=$?; cp \"$d/orig\" \"$f\"; cat \"$d/lstat.log\"; p=$(grep -c '^ 0 fail$' \"$d/base.log\"); n=$(grep -c '^ [0-9]* skip$' \"$d/base.log\"); o=$(grep -c '^TASK-12 script mode observation: .*04755=>\\[\".*link=\\[0644=>\\[\".*0755=>\\[\\]\\]' \"$d/base.log\"); k1=$(grep -c '^(fail) .*TASK-12 script mode' \"$d/mask.log\"); k2=$(grep -c '^(fail) .*TASK-12 script mode' \"$d/lstat.log\"); if cmp -s \"$d/orig\" \"$f\"; then r=1; else r=0; fi; echo \"ORACLE-F007 base_exit=$b base_zero_fail=$p base_skips=$n observation=$o mask_applied=$m1 mask_exit=$s1 mask_failed=$k1 lstat_applied=$m2 lstat_exit=$s2 lstat_failed=$k2 restored=$r\"; [ \"$b\" -eq 0 ] && [ \"$p\" -eq 1 ] && [ \"$n\" -eq 0 ] && [ \"$o\" -eq 1 ] && [ \"$m1\" -eq 1 ] && [ \"$s1\" -ne 0 ] && [ \"$k1\" -eq 1 ] && [ \"$m2\" -eq 1 ] && [ \"$s2\" -ne 0 ] && [ \"$k2\" -eq 1 ] && [ \"$r\" -eq 1 ]",
   "test_tier": "integration",
   "verification_service": "The real network module: `module-run` in generate and check mode as child processes, writing and checking a real emitted script on this Mac's filesystem, with real `chmod`, `stat`, `lstat` and `symlink`. The mutations are real edits of packages/action-network-client-generator/src/network-module.ts, each run through the same test and then reverted. No mocked filesystem or process.",
   "scenario": {
    "id": "FIX-RH-ORACLES.AC-2",
    "test_tier": "integration",
    "verification_service": "The real network module: `module-run` in generate and check mode as child processes, writing and checking a real emitted script on this Mac's filesystem, with real `chmod`, `stat`, `lstat` and `symlink`. The mutations are real edits of packages/action-network-client-generator/src/network-module.ts, each run through the same test and then reverted. No mocked filesystem or process.",
    "negative_control": {
     "would_fail_if": [
      "the test is left unchanged (the trunk): both mutants pass it, so the verify prints `mask_exit=0 mask_failed=0 lstat_exit=0 lstat_failed=0` and `observation=0`, and exits 1",
      "only the `04755` case is added: the `lstat` mutant still passes, and the verify prints `lstat_failed=0`",
      "only one symlink case is added: the `lstat` mutant passes on a platform whose symlink mode matches the omitted case",
      "the filesystem drops the setuid bit: the retention assertion fails in the base run (`base_exit=1`) instead of the test passing for the wrong reason"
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
        "on the unmodified start state (fixture `reproduction`), after `bun install --frozen-lockfile`, run the verify once with `/bin/sh -c` from the task worktree's root and keep the log as the RED",
        "change TASK-12's script-mode test in packages/action-network-client-generator/test/network-module.test.ts as agent instruction 4 says, and commit",
        "on the clean committed candidate sent to review, run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints `ORACLE-F007 base_exit=0 base_zero_fail=1 base_skips=0 observation=1 mask_applied=1 mask_exit=1 mask_failed=1 lstat_applied=1 lstat_exit=1 lstat_failed=1 restored=1` and exits 0",
        "the GREEN's base run prints one `TASK-12 script mode observation:` line holding `04755=>[\"<work>/out-dev/cli/index.ts\"]` and `link=[0644=>[\"<work>/out-dev/cli/index.ts\"], 0755=>[]]`",
        "each GREEN mutant run prints a `(fail)` line for `TASK-12 script mode: check mode reports non-0755 script permissions without chmodding or listing the binary`",
        "the RED prints `ORACLE-F007 base_exit=0 base_zero_fail=1 base_skips=0 observation=0 mask_applied=1 mask_exit=0 mask_failed=0 lstat_applied=1 lstat_exit=0 lstat_failed=0 restored=1` and exits 1",
        "the GREEN log records, before its command, `git rev-parse HEAD` equal to the commit sent to review and an empty `git status --porcelain`, and after it `git status --porcelain` is still empty"
       ],
       "must_not_observe": [
        "the start-state signature in the GREEN: `mask_failed=0`, `lstat_failed=0` or `observation=0`",
        "a removed or loosened TASK-12 case: the 0644, 0775 and 0700 loop, the multi-service case and the release case all stay",
        "a change to packages/action-network-client-generator/src/network-module.ts or any source file in the commit, no `restored=0`, and no new local helper copy in network-module.test.ts"
       ]
      }
     }
    ]
   },
   "text": "(F-007) The script-mode oracle catches a special permission bit and a symlink judged by the wrong mode. In packages/action-network-client-generator/test/network-module.test.ts, TASK-12's test \"TASK-12 script mode: check mode reports non-0755 script permissions without chmodding or listing the binary\" keeps everything it has and gains two cases. (1) It sets the dev script to `04755` (the setuid bit on an otherwise 0755 file), asserts that the filesystem kept `04755`, runs module-run check, and asserts that `drifted_files` is exactly the script and that its mode is still `04755` (check neither chmods nor runs the script). (2) It replaces the script with a symlink to a copy of itself and runs check twice: with the target at `0644`, `drifted_files` is exactly the script path; with the target at `0755`, it is `[]`. Each time the path is still a symlink and the target keeps its mode. Together the two link cases catch a check that reads the link's own mode, whatever mode the platform gives a symlink (0755 on this Mac, 0777 on Linux). Its observation line adds `04755=>[...]` to `dev=[...]` and a new `link=[0644=>[...], 0755=>[]]`. The verify runs the test, then makes two mutations of `hasMode` in packages/action-network-client-generator/src/network-module.ts (line 1097), one at a time, running the test once after each and putting the file back: the mask `0o7777` becomes `0o777` (the red-hat review's mutation), and `stat` becomes `lstat`. Each must fail the test. Stop rule: setgid and sticky bits are not tested, because a non-root user can lose them silently on macOS. This criterion changes no source file."
  },
  {
   "id": "AC-3",
   "verify": "d=$(mktemp -d); f=packages/rex-codegen/src/plugins/rex-lua/runners.ts; T=packages/rex-codegen/test/docs.test.ts; t=\"AC-3 binds every documented error row to the Lua error a generated action returns through Rex\"; cp \"$f\" \"$d/orig\"; trap 'cp \"$d/orig\" \"$f\"' EXIT INT TERM; REQUIRE_REX=1 bun test \"$T\" -t \"AC-3\" >\"$d/base.log\" 2>&1; b=$?; cat \"$d/base.log\"; perl -pi -e 's/\\Qerror = \"hook_failed\", rpc_code = -32097, retryable = false\\E/error = \"hook_failed\", rpc_code = -32097, retryable = true/' \"$f\"; m=$(grep -cF 'error = \"hook_failed\", rpc_code = -32097, retryable = true' \"$f\"); REQUIRE_REX=1 bun test \"$T\" -t \"AC-3\" >\"$d/mutant.log\" 2>&1; s=$?; cp \"$d/orig\" \"$f\"; cat \"$d/mutant.log\"; p=$(grep -c '^ 0 fail$' \"$d/base.log\"); n=$(grep -c '^ [0-9]* skip$' \"$d/base.log\"); q=$(grep -c '^ 2 pass$' \"$d/base.log\"); c=$(grep -c '^RECEIPT docs error rows bound to Rex rows=11 calls=22 ' \"$d/base.log\"); k=$(grep -cF \"(fail) $t\" \"$d/mutant.log\"); z=$(grep -cF 'Received: true' \"$d/mutant.log\"); if cmp -s \"$d/orig\" \"$f\"; then r=1; else r=0; fi; echo \"ORACLE-F008 base_exit=$b base_zero_fail=$p base_skips=$n base_two_pass=$q receipt=$c mutation_applied=$m mutant_exit=$s mutant_failed=$k mutant_received_true=$z restored=$r\"; [ \"$b\" -eq 0 ] && [ \"$p\" -eq 1 ] && [ \"$n\" -eq 0 ] && [ \"$q\" -eq 1 ] && [ \"$c\" -eq 1 ] && [ \"$m\" -eq 1 ] && [ \"$s\" -ne 0 ] && [ \"$k\" -eq 1 ] && [ \"$z\" -ge 1 ] && [ \"$r\" -eq 1 ]",
   "test_tier": "integration",
   "verification_service": "The real docs (docs/building-modules.md and AGENTS.md), Lua generated by the real `generateRexLua`, an isolated real Rex 1.0.1 server started by `startIsolatedRex`, and the real fixture CLI packages/rex-codegen/test/fixtures/fixture-cli.ts answering each pinned code. The mutation is a real edit of packages/rex-codegen/src/plugins/rex-lua/runners.ts, run through the same test and then reverted. No mocked Rex, Lua or process.",
   "scenario": {
    "id": "FIX-RH-ORACLES.AC-3",
    "test_tier": "integration",
    "verification_service": "The real docs (docs/building-modules.md and AGENTS.md), Lua generated by the real `generateRexLua`, an isolated real Rex 1.0.1 server started by `startIsolatedRex`, and the real fixture CLI packages/rex-codegen/test/fixtures/fixture-cli.ts answering each pinned code. The mutation is a real edit of packages/rex-codegen/src/plugins/rex-lua/runners.ts, run through the same test and then reverted. No mocked Rex, Lua or process.",
    "negative_control": {
     "would_fail_if": [
      "docs.test.ts is left unchanged (the trunk): the retryable mutant passes the AC-3 selector, so the verify prints `mutant_exit=0 mutant_failed=0` and `receipt=0`, and exits 1",
      "the test reads expected errors from PINNED_ERROR_CODE_TABLE instead of the documented rows: a docs row edited away from the table is no longer bound to a live reply (the table test alone catches it, the reply binding does not)",
      "the test checks only the error name and omits `retryable`: the mutant passes and the verify prints `mutant_failed=0`",
      "the test stubs Rex or reads the emitted Lua text instead of calling the actions: no `rpc_code` is observed and the receipt shows no `calls=22`"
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
        "on the unmodified start state (fixture `reproduction`), after `bun install --frozen-lockfile`, run the verify once with `/bin/sh -c` from the task worktree's root and keep the log as the RED",
        "add the AC-3 binding test to packages/rex-codegen/test/docs.test.ts as agent instruction 5 says, and commit",
        "on the clean committed candidate sent to review, run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints `ORACLE-F008 base_exit=0 base_zero_fail=1 base_skips=0 base_two_pass=1 receipt=1 mutation_applied=1 mutant_exit=1 mutant_failed=1 mutant_received_true=1 restored=1` and exits 0",
        "the GREEN's base run prints `RECEIPT docs error rows bound to Rex rows=11 calls=22` with `-32097:readonly=hook_failed/false`, `-32098:mutating=unknown_outcome/false` and `-32090:readonly=service_unavailable/true` among its observations",
        "the GREEN's mutant run prints `(fail) AC-3 binds every documented error row to the Lua error a generated action returns through Rex`, `Expected: false` and `Received: true`",
        "the RED prints `ORACLE-F008 base_exit=0 base_zero_fail=1 base_skips=0 base_two_pass=0 receipt=0 mutation_applied=1 mutant_exit=0 mutant_failed=0 mutant_received_true=0 restored=1` and exits 1",
        "the GREEN log records, before its command, `git rev-parse HEAD` equal to the commit sent to review and an empty `git status --porcelain`, and after it `git status --porcelain` is still empty"
       ],
       "must_not_observe": [
        "the start-state signature in the GREEN: `mutant_exit=0`, `mutant_failed=0`, `receipt=0` or `base_two_pass=0`",
        "a skipped AC-3 test on this Mac (no `(skip)` line and no ` 1 skip`), or a stubbed Rex or fixture",
        "a change to runners.ts, model.ts, the docs or any source file in the commit, and no `restored=0`"
       ]
      }
     }
    ]
   },
   "text": "(F-008) The docs gate observes the Lua errors it documents. packages/rex-codegen/test/docs.test.ts gains the test \"AC-3 binds every documented error row to the Lua error a generated action returns through Rex\", so TASK-08's verify (`-t \"AC-3\"`) runs it. It parses the pinned error table (`| code | name | when | executed | Lua error |`) from both docs/building-modules.md and AGENTS.md and requires the two to be equal, with 11 rows. It generates Rex Lua (`generateRexLua`) for a two-method document, `drive.readonly` and `drive.mutating`, whose command is the real fixture CLI, and starts an isolated Rex with `startIsolatedRex`. For each documented row it calls both actions with the fixture mode that makes the CLI answer that code: `err-<code>`, `err-<code>-id-1` for -32700 and -32600, and `http-404` for the 400-599 row. Each call must fail with the Lua error the row names, the row's code as `rpc_code`, `retryable` exactly as the row documents it (absent when the row names none), and, for the 400-599 row, a `status` equal to the `rpc_code`. It prints `RECEIPT docs error rows bound to Rex rows=11 calls=22` followed by each observation. It skips only where lua-rex.e2e.test.ts skips (`luaToolSkip(REX_BIN)`: in CI without rex and without `REQUIRE_REX=1`). The verify runs the AC-3 selector with `REQUIRE_REX=1`, which must pass both AC-3 tests, then changes the emitted -32097 mapping in packages/rex-codegen/src/plugins/rex-lua/runners.ts (line 637) to `retryable = true`, the red-hat review's mutation, and runs it again. The new test must fail with `Received: true`, and the verify puts runners.ts back. Stop rule: this criterion binds each documented row to the live reply. It does not make runners.ts build its branches from PINNED_ERROR_CODE_TABLE (the review's other option), it changes no source file, and it sees -32098 and -32097 only through the fixture's fixed replies."
  }
 ]
}
-->

## Out of scope

- Any product source change. engine.ts, network-module.ts, runners.ts, model.ts and the docs stay as they are; the verifies only borrow them for a mutation.
- Building runners.ts's branches from `PINNED_ERROR_CODE_TABLE` (the review's other F-008 option).
- Setgid and sticky bits (AC-2's stop rule).
- The companion Rex test lua-rex.e2e.test.ts, which already catches the F-008 mutation; it stays as it is.
- The review's other findings. F-001 to F-005 belong to FIX-RH-PRODUCT (ask-52) and F-009 to F-012 and F-014 to FIX-RH-GATE (ask-54). F-015, the five local helper copies in network-module.test.ts and openrpc-emitter.test.ts, has no task here: do not move them, and do not add a new one.
- TASK-03's, TASK-08's and TASK-12's task files. Their verifies keep running these tests: TASK-08's `-t "AC-3"` now also runs the new docs test.
- The full live receipt (`REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test`).

## Risks

- **A Bun 1.4.2 quirk.** `toMatchObject` overwrites the received values it matched with `expect.any()` inside arrays: after `expect(x).toMatchObject({ inputs: [{ elapsed_ms: expect.any(Number) }] })`, `x.inputs[0].elapsed_ms` is an object. The planner's first draft hit this (`## Planner probe`, item 2). Read every number before you call `toMatchObject`. `toEqual` did not do it.
- **The verifies edit source files for a moment.** Never commit, rebase or merge while a verify runs. Each verify ends with `restored=1`; after it, `git status --porcelain` must be empty. If a run is killed hard (SIGKILL), the `trap` cannot run: check `git status` and run `git checkout -- <file>` on the one source file before anything else.
- **The setuid bit.** Owners may set it on their own files on macOS and Linux, and a temp folder mounted `nosuid` still stores it. The test asserts that the bit was kept, so a host that drops it fails loudly rather than passing for the wrong reason. The script is never run.
- **FIX-RH-PRODUCT may land first.** It may change engine.ts (only if its watch fix needs it) and does not change the mutated lines in network-module.ts or runners.ts. If the mutated line in engine.ts changes, the AC-1 verify prints `mutation_applied=0` and fails: stop and report it, do not edit the verify.
- **One watch run at a time.** The root run includes engine.e2e.test.ts's watch tests (TASK-17's rule): run no other watch test at the same time.
- **Rex.** AC-3 needs rex 1.0.1 on PATH; the verify sets `REQUIRE_REX=1`, so a missing rex fails instead of skipping.
- **Run time.** At planning, the AC-1 verify took about 5 s, AC-2 about 3 s and AC-3 about 3 s, and the root run about 90 s, at a load average near 7.

## Verification posture

Per the Supreme Rule, this task is complete only when all three criteria are verified against real services: the real rex-codegen CLI on a real temp project with a fixture that really sleeps, the real module-run with real chmod, stat, lstat and symlinks, and generated Lua in a real isolated Rex 1.0.1 calling the real fixture CLI. Each mutation is a real edit of a real source file, run through the same test. A proof that is a stub, a skip, a filter or a mocked clock, filesystem, Rex or process does not count.

Attach one proof row per criterion: the verify verbatim, its exit code, and the RED and GREEN log paths under `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/FIX-RH-ORACLES/evidence/implementer-cycle-<n>/` (`red/ac-<n>.log`, `green/ac-<n>.log`), with the `ORACLE-` line. Before its command, every log records `date`, `uptime`, `git rev-parse HEAD`, `git status --porcelain`, `bun --version` and the first line of `rex version`. After its command, it records `EXIT_CODE=<n>` and `git status --porcelain` again.

**The GREEN runs on the exact commit sent to review.** All three verifies run, AC-1 to AC-3 in order and one at a time, on the one clean commit that goes to review, and the log shows that commit and an empty `git status --porcelain` before and after. If a merge or rebase changes the commit after your GREEN, run all three verifies and the root run again.

**The root run to attach.** On the same clean commit, from the repository root, run once and attach the log: `bun install --frozen-lockfile && bun run lint && bun run typecheck && bash scripts/check-workflows.sh && REQUIRE_REX=1 bun test packages/rex-codegen/test/engine.e2e.test.ts packages/rex-codegen/test/docs.test.ts packages/rex-codegen/test/lua-rex.e2e.test.ts packages/action-network-client-generator/test/network-module.test.ts`. Each step exits 0 and the last prints ` 0 fail` with no `(skip)` line. Do not pin the test count.

## Agent instructions

1. **Start state.** Start from the trunk. Check that `shasum -a 256` prints the six hashes in the contract's `reproduction` records. If a hash differs because another task landed first, read the changed lines before you edit and record the new hash under `findings`.
2. **REDs first, before any edit.** After `bun install --frozen-lockfile`, run the three verifies on the unmodified start state, one at a time, with `/bin/sh -c` from the worktree's root. Keep each log as `red/ac-<n>.log`. Each must exit 1 with the `ORACLE-` line its criterion names for the RED: the base run passes and the mutant survives. Every verify is POSIX sh with no `|`.
3. **F-006 (AC-1).** In TASK-03's test "AC-6 emits one timed JSON summary per CLI run":
   - Above it, add the constants `DISCOVER_DELAY_S = 1` and `INPUT_FLOOR_MS = DISCOVER_DELAY_S * 1000 - 100`, with one comment line saying why.
   - After the config write, write `q({ delay: DISCOVER_DELAY_S })` to `join(p.dir, "fixture-env.json")`.
   - In the loop, after the existing `toEqual` on `summary.inputs`, assert `summary.inputs[0].elapsed_ms >= INPUT_FLOOR_MS` and `summary.elapsed_ms >= summary.inputs[0].elapsed_ms`. Drop only the now-redundant `summary.elapsed_ms >= 0`.
   - For the failing --check, parse the summary once, assert the same two bounds first, then keep the existing `toMatchObject`.
   - Print `RECEIPT timing floor_ms=${INPUT_FLOOR_MS} generate=ok check=ok failed_check=ok discover_calls=<n>` with n read from `p.discover`, and give the test a 60_000 ms timeout.
4. **F-007 (AC-2).** In TASK-12's script-mode test, between the 0644/0775/0700 loop and the clean check, add the `04755` case: `chmodSync(devScript, 0o4755)`, assert `readMode` gives `0o4755`, run check, assert `drifted_files` equals `[devScript]` and the mode is still `0o4755`, and push `04755=>...` onto `observedDevModes`. After the clean check, add the symlink cases: `copyFile` the script to `path.join(workDir, "dev-script-target.ts")`, `rm` the script, `symlinkSync(target, devScript)`, then for `[0o644, [devScript]]` and `[0o755, []]` chmod the target, run check, and assert `drifted_files`, that `lstatSync(devScript).isSymbolicLink()` is true, and that the target kept its mode. Add `link=[...]` to the observation line after `dev=[...]`. Add no helper function.
5. **F-008 (AC-3).** In docs.test.ts, add the test named in AC-3 between TASK-08's AC-3 test and the AC-4 test, with `test.skipIf(luaToolSkip(REX_BIN))` and a 120_000 ms timeout:
   - Import `generateRexLua` from `../src/plugins/rex-lua/index.ts` and the helpers listed in `## Context`.
   - Read both docs, take `markdownTable(doc, "| code | name | when | executed | Lua error |")`, require them equal with 11 rows.
   - Write a document with `drive.readonly` (`x-rex-mutating: false`) and `drive.mutating` (`true`), each with one required string param `mode` and `x-rex-timeout-ms: 10000`. Build the model with `openRpcToCliModel(parseOpenRpcDocument(doc), { inputId: "fx", command: FIXTURE_CLI_PATH })`, write `generateRexLua([model])`, and start `startIsolatedRex` with `FIXTURE_DOC` and `FIXTURE_CALL_COUNT_FILE` set.
   - Parse each row's Lua error cell with `/^(\w+)( \(retryable=(true|false)\))?( \(rpc_code, status\))?$/`, call `fx_drive_readonly` and `fx_drive_mutating` with the row's mode, and assert as AC-3 says.
   - Stop Rex and clean the folder in a `finally`, then print the RECEIPT.
6. **GREEN.** Commit. On the clean commit sent to review, run the three verifies in order, one at a time, then the root run of `## Verification posture`. Keep the logs.
7. **Boundaries.** Change only the three files in `> Files:`. The commit changes no source file, doc, AGENTS.md, SPRINT.md or task file, and adds no dependency. Do not weaken, move or delete an existing assertion in the three tests. Rex stays exactly rex 1.0.1.

## Reading list

1. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/red-hat-report.md` (sha256 `4385d5e9fe7103e43ca7052fc432a1027ab550be39871bec8599b22e23bd356c`): F-006 to F-008 and CHG-006.
2. `.spec/reviews/review-evidence-20261207T053959Z/test-quality.md`: R-1 to R-3 and the "Commands and mutation results" table (the focused selectors and the exact mutations).
3. packages/rex-codegen/test/engine.e2e.test.ts [PRIMARY]: `project()` and the fixture's `delay` (39-82), `runGenerator` (97-112), and TASK-03's AC-6 test (1428-1448). packages/rex-codegen/src/engine.ts:353 and packages/rex-codegen/src/cli.ts:53-70 (read only): where each input's time is measured, and the failing summary.
4. packages/action-network-client-generator/test/network-module.test.ts [PRIMARY]: the imports (1-12), `emitServiceViaModuleRun` (252-278), `readMode` (2967) and TASK-12's script-mode test (2976-3093). packages/action-network-client-generator/src/network-module.ts:1095-1101 and 1356 (read only): `hasMode`. packages/action-network-client-generator/test/AGENTS.md: the shared-helper rule.
5. packages/rex-codegen/test/docs.test.ts [PRIMARY], all 363 lines. packages/rex-codegen/src/plugins/rex-lua/runners.ts:600-650 (read only): the Lua error branches. packages/rex-codegen/test/helpers.ts: `startIsolatedRex` (155), `parseLuaActionError` (329). packages/rex-codegen/test/fixtures/fixture-cli.ts: `handleDriveMode` (528-660). packages/rex-codegen/test/lua-rex.e2e.test.ts:862-1000, the companion test this one mirrors.
6. AGENTS.md (root): `### Pinned error code table` and `## Verification gates`.
7. This task's `## Planner probe`.

## Coding standards

- Minimum diff: the AC-6 test gains the delay and the bounds; the TASK-12 test gains two cases; docs.test.ts gains one test and one small document builder.
- Real services only, as `## Verification posture` says.
- No new local helper copy in network-module.test.ts (its test/AGENTS.md rule); the new code uses the file's existing imports.
- Comments say why, in a line.
- Biome 2.6.9 clean (`bun run lint`) and `bun run typecheck` clean.

## Planner probe

Probed 2026-12-07 between about 06:40 and 07:00 UTC on this Mac (macOS 26.4.1, Bun 1.4.2, rex 1.0.1, perl 5, load average 6 to 9), in `git archive` copies of the trunk in the planner's scratch folder (one with the trunk's tests, one with the reference test changes), never in the trunk or a task worktree. The verifies, the reference script, the test diff and the logs are in `.kb-inbox/459c498c-a8fe-4882-86fb-ece68b11e01c/ask-53/` (gitignored; the driver may clear it, so the numbers below are the record).

1. **Each mutation survived the trunk's tests.** AC-1: with the input time forced to 0, the trunk's AC-6 test passed and printed `"inputs":[{"id":"live","elapsed_ms":0}]`. AC-2: both the `0o777` mask and the `lstat` mutant passed TASK-12's test. AC-3: the `retryable = true` mutant passed the AC-3 selector. Each RED printed its `ORACLE-` line with `mutant_exit=0` and exited 1 (`logs/AC-<n>-repo.log`). Without the fixture delay, an input took about 46 ms.
2. **Bun's toMatchObject quirk.** The first draft of the AC-6 change asserted the floor after `toMatchObject` and failed with `Expected and actual values must be numbers or bigints`. A three-line test showed why: after `toMatchObject`, the value matched by `expect.any(Number)` in an array was `{}`. Moving the bound checks first fixed it.
3. **The reference** (`reference-tests.diff`, made by `reference_edits.py`): engine.e2e.test.ts +17/-3, network-module.test.ts +37/-1, docs.test.ts +87/-1. No source file changed. `bun run lint` (94 files) and `bun run typecheck` exited 0.
4. **The three verifies, exactly as written above, run with `/bin/sh -c` on the reference:** every one exited 0. AC-1 printed `ORACLE-F006 base_exit=0 base_zero_fail=1 base_skips=0 receipt=1 mutation_applied=1 mutant_exit=1 mutant_failed=1 mutant_received_0=1 restored=1`, with input times of 1052 to 1060 ms. AC-2 printed `ORACLE-F007 ... observation=1 mask_applied=1 mask_exit=1 mask_failed=1 lstat_applied=1 lstat_exit=1 lstat_failed=1 restored=1`; its observation showed `04755=>[".../out-dev/cli/index.ts"]` and `link=[0644=>[".../out-dev/cli/index.ts"], 0755=>[]]`. AC-3 printed `ORACLE-F008 ... base_two_pass=1 receipt=1 mutation_applied=1 mutant_exit=1 mutant_failed=1 mutant_received_true=1 restored=1`; its receipt held 22 observations, among them `-32097:readonly=hook_failed/false`, `-32090:readonly=service_unavailable/true` and `400-599:mutating=rpc_error/undefined`. Logs: `logs/AC-<n>-oracles.log`.
5. **The root run** of `## Verification posture` on the reference exited 0 in 90 s: install unchanged, lint, typecheck and `check-workflows.sh` clean, and ` 63 pass`, ` 0 fail` across the four test files with no `(skip)` line (`logs/root-oracles.log`).
6. Bun prints only `(fail)` lines when its output is not a terminal, never `(pass)`, so each verify proves its base run with ` 0 fail`, no ` skip` line and the test's own receipt. Every verify string passes `/bin/sh -n` and holds no `|`. The contract block passes `validate_scenario.py` with 3 scenarios and 0 violations.

## Amendments

- **2026-12-07, ask-53 (add), from the published red-hat report** `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/red-hat-report.md` (sha256 `4385d5e9fe7103e43ca7052fc432a1027ab550be39871bec8599b22e23bd356c`) and the orchestrator's three `red_hat` add decisions `red_hat:4385d5e9fe7103e43ca7052fc432a1027ab550be39871bec8599b22e23bd356c:F-006`, `red_hat:4385d5e9fe7103e43ca7052fc432a1027ab550be39871bec8599b22e23bd356c:F-007` and `red_hat:4385d5e9fe7103e43ca7052fc432a1027ab550be39871bec8599b22e23bd356c:F-008`, each with target FIX-RH-ORACLES. This entry creates the task; it changes no existing task's acceptance criteria. Choices beyond the ask's words:
  - **F-008 binds the live reply to the documented row** rather than sharing one mapping between the emitter and the docs test, because that needs no product change and catches drift on either side (`## Context`).
  - **F-007 adds a pair of symlink cases**, target 0644 and target 0755, so the `lstat` mutant fails whatever mode the platform gives a symlink.
  - **No helper file.** The ask allowed one; helpers.ts already exports everything the binding needs, so the write paths are the three test files.
  - **The verifies apply the review's mutations with `perl -pi -e` and restore the source**, because each finding is about a test that cannot fail.

## Handoff

```json
{
  "task": "FIX-RH-ORACLES",
  "commit_sha": "3c4d11e791beb56cf577967156230a1bfd622409",
  "done": "Strengthened all three red-hat test oracles strictly within the three write-allowed test files and verified them on commit 3c4d11e791beb56cf577967156230a1bfd622409 (with full root run logged at implementer-cycle-1/green/root-run.log: bun install --frozen-lockfile, Biome lint, workspace typecheck, check-workflows.sh, and 63/63 passing tests with 0 skips). For F-006 (AC-1), packages/rex-codegen/test/engine.e2e.test.ts writes a real 1 s fixture delay, asserts per-input elapsed_ms >= 900 and total elapsed_ms >= input elapsed_ms before toMatchObject on generate, --check, and failing --check, and prints the timing receipt. For F-007 (AC-2), packages/action-network-client-generator/test/network-module.test.ts adds a 04755 setuid check and paired 0644/0755 symlink-target checks to TASK-12's script-mode test without adding any local helper function. For F-008 (AC-3), packages/rex-codegen/test/docs.test.ts adds a Rex-backed AC-3 test that parses the 11-row pinned error table from both docs/building-modules.md and AGENTS.md, drives every row through generated Lua in an isolated Rex 1.0.1 server across drive.readonly and drive.mutating, verifies error name, rpc_code, retryable presence/value, and 400-599 status, and prints the 22-call receipt.",
  "deviations": [],
  "concerns": [],
  "findings": [],
  "scope_impact": [],
  "feedback": [
    "The dispatch prompt referenced .spec/tasks/imp-abstraction-translation-layer-rust-1796225683/FIX-RH-ORACLES.md, whereas the task file on disk is named TASK-FIX-RH-ORACLES.md."
  ]
}
```
