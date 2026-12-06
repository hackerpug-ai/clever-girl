# TASK-17: Make --watch reload only for watched files that changed since they were loaded, and give the --watch tests deadlines with headroom

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: fix
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: none (TASK-03, which built --watch, has landed, and no pending task writes watch.ts or engine.e2e.test.ts)
> Files: packages/rex-codegen/src/watch.ts, packages/rex-codegen/test/engine.e2e.test.ts
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts, chunk T3: the --watch fix the owner approved under q-01-16, ask-47)

## Context

**What goes wrong.** `generate --watch` (packages/rex-codegen/src/watch.ts, landed by TASK-03) starts one node:fs watcher per folder before its first run. After that it reruns a file's inputs for every event that names the file, without checking whether the file changed. On this Mac, file events are not reliable:

- An event for a file written just before the watcher started can arrive after it started. Watch mode then reloads every input although nothing changed. TASK-08's AC-4 full-suite run hit this: engine.e2e.test.ts:1026 expected `["file"]` and got `["file", "live"]` (`.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-08/evidence/implementer-cycle-5/ac-4-attempt-1-failed.log` lines 665-683).
- An event can arrive seconds late, or never. Changes made in the first second after a watcher starts are lost most often. The test's 3000 ms wait then runs out (`Expected length: 2`, `Received length: 1`).

On the trunk, the focused test failed 5 of 6 runs on 2026-12-06: twice on a spurious reload and three times on a wait that ran out (`## Planner probe`).

**What the owner decided.** The owner's answer to q-01-16, "Add a task to fix watch mode and widen its test deadline" (2026-12-06T19:19:35Z; amendment `28303943a5970c4865af2a5fc86a5584dd4861b8f0362a5022177858b42ed764`, item 0; ask ask-47, kind add): "Watch mode ignores events for files whose size, timestamp and content did not change since they were loaded, including events queued before startup completes, and the --watch test in packages/rex-codegen/test/engine.e2e.test.ts widens its event and child deadlines; a failing check first and a real-filesystem proof; reviewed and landed like any task, then TASK-08 and TASK-16 rerun their full-suite checks on top of it."

**What the probe added.** Ignoring unchanged files fixes the spurious reload. It does not fix lost events. With only that filter and 45-second waits, a whole-file run still waited 45 s for a doc.json edit whose event never came (1 of 3 runs). So the ask's "a real change still reloads exactly once" needs watch mode to check files itself, not only when the operating system sends an event:

- once, when startup completes, for every watched file; and
- every 500 ms after that, by comparing each watched file's size and modification time (a `stat`, no read) with the ones it had when loaded.

Both feed the same identity check as events do. So neither can reload an unchanged file, and an event that arrives after the poll already handled a change is dropped. Both stay inside watch.ts. The deadlines still widen, as the owner asked. A slow reload, made slow on purpose in the existing test, proves the headroom.

**Identity.** A file's identity is its size, its modification time (together, its stamp) and the SHA-256 of its bytes. Watch mode takes it no later than the code that reads the file, so a write that races the load still counts as a change.

**What this task keeps.** TASK-03's AC-4 criterion holds as written: one PID, an edit to one input's OpenRPC file reruns only that input, a config edit reloads every input, its own writes trigger no event within 1 s, and SIGINT and SIGTERM exit 0. Every assertion and the RECEIPT line of TASK-03's test "AC-4 watches only affected inputs under one PID and exits on either signal" stay. The new test's name also starts with "AC-4", so TASK-03's verify (`-t "AC-4"`) runs it too.

**Downstream.** TASK-08 (blocked at its AC-4 chain) and TASK-16 (in flight, cycle 2) rerun their full-suite checks on top of this task once it lands (SPRINT.md). Neither writes watch.ts or engine.e2e.test.ts. Main holds no packages/rex-codegen, so TASK-16's merge of main touches neither file. The --watch sentence in TASK-08's docs/how-it-works.md ("keeps the process running and reruns affected inputs") stays true.

**No live service.** This task's checks start no Wrangler or workerd. The whole-file root run starts only isolated Rex servers. The full live receipt is TASK-08's and TASK-16's rerun, not this task's.

**Write paths, and why:**

| File | Why |
|---|---|
| packages/rex-codegen/src/watch.ts | The identity check, the startup check and the stamp poll all live in `watchGenerator`, the only code that decides when watch mode reruns. |
| packages/rex-codegen/test/engine.e2e.test.ts | It holds TASK-03's watch test, whose deadlines widen, and `waitForEvents`; the new identity test goes beside them so TASK-03's `-t "AC-4"` verify keeps covering --watch. |

For the pinned decisions D1-D19 and T3's full text, read the binding scope named on the `> Scope:` line. That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: Watch mode reloads for a watched file only when the file's identity changed since it was loaded, and then exactly once, whether the operating system reports the change on time, late, before startup completes, or never. A file's identity is its size, its modification time and the SHA-256 of its bytes, taken no later than the code that reads the file. Four things can queue a file for the identity check: a watch event, an event that arrived before startup completed, one check of every watched file when startup completes, and a stat poll of every watched file's size and modification time every 500 ms. The check drops a file whose identity equals its loaded identity, with no run and no summary line, and records the new identity of a file that changed before it reruns that file's inputs. The new test in packages/rex-codegen/test/engine.e2e.test.ts, "AC-4 reloads only for watched files whose size, mtime or content changed since they were loaded", proves it with the real CLI: while a 2 s module discover holds startup open, it rewrites rex-codegen.toml with the same bytes and restores its modification time (unchanged), and gives client/doc.json new bytes of the same size with its modification time restored (only the content changed). Then it writes new bytes to client/doc.json through a hard link in a folder no watcher watches, so no watch event is sent. The child prints exactly three summary lines under one PID, with inputs ["file","live"], then ["file"], then ["file"], and none more within 3 s. It exits 0 on SIGTERM with empty stderr, and the test prints `RECEIPT watch identity PID=<pid> events=[["file","live"],["file"],["file"]] SIGTERM exit 0`. The verify runs that test 5 times, and all 5 runs pass. Stop rule: this criterion promises nothing about detection faster than the 500 ms poll, about a content-only change made after startup whose event the operating system never sends (only an event or the startup check can see it), about a watched path that is a folder (it gets a size and modification time but no hash), or about files that are not watch dependencies, such as generated output.
- [ ] AC-2: The --watch tests' event and child deadlines leave headroom for a loaded host, and no assertion is weakened. In packages/rex-codegen/test/engine.e2e.test.ts, `waitForEvents` waits up to `EVENT_DEADLINE_MS`, which is 15_000 (was 3000). TASK-03's test "AC-4 watches only affected inputs under one PID and exits on either signal" gives each child a `timeout` and `AbortSignal.timeout` of 60_000 (was 8000), which covers its three waits and its 1050 ms quiet window, and the test a timeout of 130_000 (was 20000), which covers both children. To prove the headroom, each pass of its loop writes fixture-env.json as `{}` before the child starts. Before the config edit, it writes `{"delay":4}` there, so the config reload's module discover takes at least 4 s, and it asserts that the reload's summary line arrived no sooner than 4000 ms after the edit. Every assertion TASK-03 landed stays as it is: ["file"] after the doc.json edit with no new discover call, ["file","live"] after the config edit with exactly one new discover call, one PID for all three lines, no fourth line within 1050 ms, exit 0 on SIGINT and on SIGTERM, empty stderr, and its RECEIPT line. The new AC-1 test's child timeout of 80_000 and test timeout of 90_000 follow the same rule. The verify runs TASK-03's test 5 times, and all 5 runs pass, each printing one SIGINT and one SIGTERM `RECEIPT filesystem watch` line. Stop rule: this criterion changes deadlines and adds the slow-reload step. It promises nothing about how fast a reload is on an idle host, and a failure that is not a wait running out (for example a summary line naming the wrong inputs) is AC-1's, not this criterion's.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | Watch mode reloads exactly once for each watched file whose size, mtime or content changed since it was loaded (at startup, by event, or by the 500 ms stamp poll when no event comes) and never for an unchanged one; the new AC-4 identity test passes 5 of 5 runs. | AC-1 | `d=$(mktemp -d) && p=0 && for i in 1 2 3 4 5; do bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-4 reloads only for watched files" >"$d/run-$i.log" 2>&1; s=$?; cat "$d/run-$i.log"; r=$(grep -c '^RECEIPT watch identity PID=[0-9][0-9]* events=\[\["file","live"\],\["file"\],\["file"\]\] SIGTERM exit 0$' "$d/run-$i.log"); k=$(grep -c '^ 1 pass$' "$d/run-$i.log"); echo "IDENTITY-RUN $i exit=$s receipt=$r pass=$k"; if [ "$s" -eq 0 ] && [ "$r" -eq 1 ] && [ "$k" -eq 1 ]; then p=$((p+1)); fi; done; echo "IDENTITY-CHECK passed=$p of 5"; [ "$p" -eq 5 ]` | [ ] TRUE [ ] FALSE |
| 2 | TASK-03's AC-4 watch test waits up to 15 s per event, caps each child at 60 s and itself at 130 s, proves the headroom with a 4 s config reload, keeps every assertion, and passes 5 of 5 runs. | AC-2 | `d=$(mktemp -d) && p=0 && for i in 1 2 3 4 5; do bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-4 watches only affected inputs" >"$d/run-$i.log" 2>&1; s=$?; cat "$d/run-$i.log"; a=$(grep -c '^RECEIPT filesystem watch PID=[0-9][0-9]* edits=\[\["file"\],\["file","live"\]\] fixture-cli=.* SIGINT exit 0$' "$d/run-$i.log"); b=$(grep -c '^RECEIPT filesystem watch PID=[0-9][0-9]* edits=\[\["file"\],\["file","live"\]\] fixture-cli=.* SIGTERM exit 0$' "$d/run-$i.log"); k=$(grep -c '^ 1 pass$' "$d/run-$i.log"); echo "DEADLINE-RUN $i exit=$s sigint=$a sigterm=$b pass=$k"; if [ "$s" -eq 0 ] && [ "$a" -eq 1 ] && [ "$b" -eq 1 ] && [ "$k" -eq 1 ]; then p=$((p+1)); fi; done; echo "DEADLINE-CHECK passed=$p of 5"; [ "$p" -eq 5 ]` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-17",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "The trunk improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust at planning (e43cfe00d2a5c53d4c8ae38696b72f2d0bb41ceb; later trunk commits add planning files, TASK-08's docs or TASK-16's merge of main, and none of them touches packages/rex-codegen/src/watch.ts or packages/rex-codegen/test/engine.e2e.test.ts). watch.ts is TASK-03's --watch mode as landed: one node:fs watch per folder, attached before the first run, and every event for a dependency's name reruns it with no check of whether the file changed. engine.e2e.test.ts holds 14 tests; its waitForEvents waits 3000 ms, and TASK-03's AC-4 watch test caps each child at 8000 ms and itself at 20000 ms. On this Mac (macOS, APFS, Bun 1.4.2), file events for a file written just before a watcher starts can arrive after it starts, and events can arrive many seconds late or never (probed 2026-12-06, `## Planner probe`).",
   "seed_method": "cli",
   "records": [
    "`shasum -a 256 packages/rex-codegen/src/watch.ts` prints `2271de3bc48425e2af7fb138e8aec3bb6ea2f8a00ea625f78fac07724b810da9` (116 lines)",
    "`shasum -a 256 packages/rex-codegen/test/engine.e2e.test.ts` prints `33d255e6e281a529738a322671c12a31b938b85d54878fa6001fc704359dc065` (1128 lines)",
    "`grep -cF 'performance.now() + 3000' packages/rex-codegen/test/engine.e2e.test.ts` prints 1, `grep -cF 'AbortSignal.timeout(8000)' packages/rex-codegen/test/engine.e2e.test.ts` prints 1 and `grep -cF '}, 20000);' packages/rex-codegen/test/engine.e2e.test.ts` prints 1",
    "`wc -c < openrpc/fixtures/identity.openrpc.json` prints 8701, and the file ends with `}` and a newline, so replacing its last byte with a space keeps its size",
    "`bun --version` prints 1.4.2, `rex version` prints `rex 1.0.1` on its first line, and `uname -s` prints Darwin"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/rex-codegen/src/watch.ts",
   "packages/rex-codegen/test/engine.e2e.test.ts"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "d=$(mktemp -d) && p=0 && for i in 1 2 3 4 5; do bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-4 reloads only for watched files\" >\"$d/run-$i.log\" 2>&1; s=$?; cat \"$d/run-$i.log\"; r=$(grep -c '^RECEIPT watch identity PID=[0-9][0-9]* events=\\[\\[\"file\",\"live\"\\],\\[\"file\"\\],\\[\"file\"\\]\\] SIGTERM exit 0$' \"$d/run-$i.log\"); k=$(grep -c '^ 1 pass$' \"$d/run-$i.log\"); echo \"IDENTITY-RUN $i exit=$s receipt=$r pass=$k\"; if [ \"$s\" -eq 0 ] && [ \"$r\" -eq 1 ] && [ \"$k\" -eq 1 ]; then p=$((p+1)); fi; done; echo \"IDENTITY-CHECK passed=$p of 5\"; [ \"$p\" -eq 5 ]",
   "test_tier": "integration",
   "verification_service": "The real rex-codegen CLI, `bun packages/rex-codegen/src/cli.ts generate --watch` under Bun 1.4.2, run as a child process on a real temp project under /tmp on this Mac's APFS volume: Bun's real node:fs watch (FSEvents), real `utimes`, a real hard link from a second /tmp folder, and the real openrpc and openrpc-discover loaders running the real fixture-cli.ts module CLI through the test's ./fixture launcher (its 2 s fixture-env delay holds startup open). No mocked filesystem, timer, watcher or process.",
   "scenario": {
    "id": "TASK-17.AC-1",
    "test_tier": "integration",
    "verification_service": "The real rex-codegen CLI, `bun packages/rex-codegen/src/cli.ts generate --watch` under Bun 1.4.2, run as a child process on a real temp project under /tmp on this Mac's APFS volume: Bun's real node:fs watch (FSEvents), real `utimes`, a real hard link from a second /tmp folder, and the real openrpc and openrpc-discover loaders running the real fixture-cli.ts module CLI through the test's ./fixture launcher (its 2 s fixture-env delay holds startup open). No mocked filesystem, timer, watcher or process.",
    "negative_control": {
     "would_fail_if": [
      "watch.ts is the trunk's (the start state, with only the new test added): every event reruns its file, so the config's same-bytes rewrite during startup brings a full reload and the second summary line lists [\"file\",\"live\"]; if that event never comes, the hard-link change, which sends no event, never reloads and the third wait runs out. Each run exits 1, and the verify prints `IDENTITY-CHECK passed=0 of 5` and exits 1",
      "the identity check compares only size and modification time, not the content hash (control A): the content-only change to client/doc.json made during startup is dropped as unchanged, no second summary line comes, and the run fails in waitForEvents with `Expected length: 2` and `Received length: 1`",
      "no stamp poll runs, so only watch events and the startup check queue files (control B): the change written through the hard link sends no event and is never seen, and the run fails in waitForEvents with `Expected length: 3` and `Received length: 2`",
      "a file is reloaded more than once for one change, for example when a late event for an already reloaded file reruns it: a fourth summary line appears within the 3 s quiet window, and `expect(events).toHaveLength(3)` fails",
      "an unchanged file is reloaded (the config's same-bytes rewrite, or the startup check of a file nobody changed): the second line lists [\"file\",\"live\"] instead of [\"file\"], or an extra line appears"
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
        "on the start tree, change only packages/rex-codegen/test/engine.e2e.test.ts as agent instruction 3 says: add `link` and `utimes` to the node:fs/promises import, add `const EVENT_DEADLINE_MS = 3000;` above waitForEvents and use it there (the same 3000 ms), and add the new test verbatim after TASK-03's AC-4 watch test. Leave watch.ts as the trunk's",
        "with no other watch test running (agent instruction 2), run the verify once with `/bin/sh -c` and keep the log as the RED",
        "make agent instruction 4's change to packages/rex-codegen/src/watch.ts and agent instruction 5's change to the test, run `./node_modules/.bin/biome check packages/rex-codegen/src/watch.ts packages/rex-codegen/test/engine.e2e.test.ts`, and commit",
        "run agent instruction 6's controls A and B in the working tree, one at a time, each with the focused test once and each restored with `git checkout HEAD -- packages/rex-codegen/src/watch.ts`",
        "on the clean committed candidate sent to review, run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints `IDENTITY-RUN <i> exit=0 receipt=1 pass=1` for i = 1 to 5, then `IDENTITY-CHECK passed=5 of 5`, and exits 0",
        "each of the GREEN's five runs prints `RECEIPT watch identity PID=<pid> events=[[\"file\",\"live\"],[\"file\"],[\"file\"]] SIGTERM exit 0` and ` 1 pass` and ` 0 fail`",
        "the GREEN log records, before its command, `git rev-parse HEAD` equal to the commit sent to review and an empty `git status --porcelain`; a GREEN whose recorded HEAD is any other commit does not count, even when that commit holds the same packages/ tree",
        "the RED, on the trunk's watch.ts with only the test change of step 1, prints `IDENTITY-CHECK passed=0 of 5` and exits 1; each of its runs fails at the second or third summary line, with `+   \"live\",` in the diff of the second line's inputs, or with `Expected length: 2` and `Received length: 1`, or `Expected length: 3` and `Received length: 2`",
        "the control A log fails in waitForEvents with `Expected length: 2` and `Received length: 1`, and the control B log fails in waitForEvents with `Expected length: 3` and `Received length: 2`; each prints ` 0 pass` and ` 1 fail`",
        "on the candidate, `git diff --stat $(git merge-base HEAD improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust) HEAD` (from the trunk commit merged last) names only packages/rex-codegen/src/watch.ts and packages/rex-codegen/test/engine.e2e.test.ts"
       ],
       "must_not_observe": [
        "a `(fail)` or `(skip)` line, or a non-empty stderr from the child, in any GREEN run",
        "a summary line in the GREEN for a file whose identity did not change, or a fourth summary line",
        "the start state unchanged on the candidate: packages/rex-codegen/src/watch.ts with sha256 2271de3bc48425e2af7fb138e8aec3bb6ea2f8a00ea625f78fac07724b810da9",
        "a mocked or faked filesystem, watcher, timer or process added to the test file (`mock(`, `spyOn(`, `useFakeTimers` and `setSystemTime` each occur 0 times at the start state), or a retry around a wait",
        "a new dependency (package.json and bun.lock unchanged), a new export from watch.ts, or a new configuration key"
       ]
      }
     }
    ]
   },
   "text": "Watch mode reloads for a watched file only when the file's identity changed since it was loaded, and then exactly once, whether the operating system reports the change on time, late, before startup completes, or never. A file's identity is its size, its modification time and the SHA-256 of its bytes, taken no later than the code that reads the file. Four things can queue a file for the identity check: a watch event, an event that arrived before startup completed, one check of every watched file when startup completes, and a stat poll of every watched file's size and modification time every 500 ms. The check drops a file whose identity equals its loaded identity, with no run and no summary line, and records the new identity of a file that changed before it reruns that file's inputs. The new test in packages/rex-codegen/test/engine.e2e.test.ts, \"AC-4 reloads only for watched files whose size, mtime or content changed since they were loaded\", proves it with the real CLI: while a 2 s module discover holds startup open, it rewrites rex-codegen.toml with the same bytes and restores its modification time (unchanged), and gives client/doc.json new bytes of the same size with its modification time restored (only the content changed). Then it writes new bytes to client/doc.json through a hard link in a folder no watcher watches, so no watch event is sent. The child prints exactly three summary lines under one PID, with inputs [\"file\",\"live\"], then [\"file\"], then [\"file\"], and none more within 3 s. It exits 0 on SIGTERM with empty stderr, and the test prints `RECEIPT watch identity PID=<pid> events=[[\"file\",\"live\"],[\"file\"],[\"file\"]] SIGTERM exit 0`. The verify runs that test 5 times, and all 5 runs pass. Stop rule: this criterion promises nothing about detection faster than the 500 ms poll, about a content-only change made after startup whose event the operating system never sends (only an event or the startup check can see it), about a watched path that is a folder (it gets a size and modification time but no hash), or about files that are not watch dependencies, such as generated output."
  },
  {
   "id": "AC-2",
   "verify": "d=$(mktemp -d) && p=0 && for i in 1 2 3 4 5; do bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-4 watches only affected inputs\" >\"$d/run-$i.log\" 2>&1; s=$?; cat \"$d/run-$i.log\"; a=$(grep -c '^RECEIPT filesystem watch PID=[0-9][0-9]* edits=\\[\\[\"file\"\\],\\[\"file\",\"live\"\\]\\] fixture-cli=.* SIGINT exit 0$' \"$d/run-$i.log\"); b=$(grep -c '^RECEIPT filesystem watch PID=[0-9][0-9]* edits=\\[\\[\"file\"\\],\\[\"file\",\"live\"\\]\\] fixture-cli=.* SIGTERM exit 0$' \"$d/run-$i.log\"); k=$(grep -c '^ 1 pass$' \"$d/run-$i.log\"); echo \"DEADLINE-RUN $i exit=$s sigint=$a sigterm=$b pass=$k\"; if [ \"$s\" -eq 0 ] && [ \"$a\" -eq 1 ] && [ \"$b\" -eq 1 ] && [ \"$k\" -eq 1 ]; then p=$((p+1)); fi; done; echo \"DEADLINE-CHECK passed=$p of 5\"; [ \"$p\" -eq 5 ]",
   "test_tier": "integration",
   "verification_service": "The same real CLI child process and temp project, running TASK-03's \"AC-4 watches only affected inputs under one PID and exits on either signal\" twice (SIGINT, then SIGTERM) with real file edits, Bun's real node:fs watch and the real fixture-cli.ts module CLI, whose real 4 s fixture-env delay makes the config reload slow on purpose. No mocked filesystem, timer, watcher or process.",
   "scenario": {
    "id": "TASK-17.AC-2",
    "test_tier": "integration",
    "verification_service": "The same real CLI child process and temp project, running TASK-03's \"AC-4 watches only affected inputs under one PID and exits on either signal\" twice (SIGINT, then SIGTERM) with real file edits, Bun's real node:fs watch and the real fixture-cli.ts module CLI, whose real 4 s fixture-env delay makes the config reload slow on purpose. No mocked filesystem, timer, watcher or process.",
    "negative_control": {
     "would_fail_if": [
      "the deadlines are the trunk's (3000 ms per wait, 8000 ms per child, 20000 ms per test) while the slow-reload step is in place, on the trunk's watch.ts (the RED) or on the candidate's (control C): the 4 s config reload outlasts the 3000 ms wait, the run fails in waitForEvents with `Expected length: 3` and `Received length: 2`, and the verify prints `DEADLINE-CHECK passed=0 of 5` and exits 1",
      "the slow-reload step is dropped or its delay set below 4 s: the `toBeGreaterThanOrEqual(4000)` assertion fails, because the config reload's summary line came sooner than 4000 ms after the edit",
      "fixture-env.json is not reset to `{}` before each child: the second child's first run also waits 4 s in the module discover, and if the waits are too short the run fails one event short",
      "a TASK-03 assertion is removed or loosened, for example the second line's [\"file\"] check: the verify still prints its counts, and the reviewer's diff check (agent instruction 5) finds the change"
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
        "after AC-1's RED, still on the trunk's watch.ts and the trunk's deadlines, add only the slow-reload step of agent instruction 5 to TASK-03's AC-4 watch test (the `{}` reset, the `{\"delay\":4}` write, `reloadStarted` and the 4000 ms assertion), run the verify once with `/bin/sh -c`, and keep the log as the RED",
        "set `EVENT_DEADLINE_MS` to 15_000, each child's `timeout` and `AbortSignal.timeout` to 60_000 and the test's timeout to 130_000 (agent instruction 5), and commit with AC-1's change",
        "run agent instruction 6's control C in the working tree: the trunk's 3000, 8000 and 20000 put back with the slow-reload step kept, the focused test run once, then `git checkout HEAD -- packages/rex-codegen/test/engine.e2e.test.ts`",
        "on the clean committed candidate sent to review, after AC-1's GREEN, run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints `DEADLINE-RUN <i> exit=0 sigint=1 sigterm=1 pass=1` for i = 1 to 5, then `DEADLINE-CHECK passed=5 of 5`, and exits 0",
        "each of the GREEN's five runs prints one `RECEIPT filesystem watch PID=<pid> edits=[[\"file\"],[\"file\",\"live\"]] fixture-cli=<line> SIGINT exit 0` and one such line ending `SIGTERM exit 0`",
        "the GREEN log records, before its command, `git rev-parse HEAD` equal to the commit sent to review and an empty `git status --porcelain`",
        "the RED prints `DEADLINE-CHECK passed=0 of 5` and exits 1, and at least one of its runs fails in waitForEvents one event short (`Expected length: 3` and `Received length: 2` after the slow reload, or one short at an earlier wait); if all five fail on the second line's `+   \"live\",` instead (AC-1's reason), run it once more and keep both logs",
        "the control C log fails in waitForEvents with `Expected length: 3` and `Received length: 2`, and prints ` 0 pass` and ` 1 fail`",
        "`git diff $(git merge-base HEAD improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust) HEAD -- packages/rex-codegen/test/engine.e2e.test.ts`, inside TASK-03's AC-4 watch test, adds only the fixture-env.json reset, the `{\"delay\":4}` write, `reloadStarted` and its 4000 ms assertion, and changes only the deadline numbers; every other line of that test is unchanged"
       ],
       "must_not_observe": [
        "the start-state signature in the GREEN: `DEADLINE-CHECK passed=0 of 5`, any `DEADLINE-RUN <i> exit=1`, or a `waitForEvents` failure with `Expected length: 3` and `Received length: 2` (0 such lines), which is what the trunk's 3000 ms wait prints",
        "a `(fail)` or `(skip)` line in any GREEN run",
        "TASK-03's 1050 ms quiet window shortened, or any TASK-03 assertion removed, loosened, moved or made conditional",
        "a wait longer than 15_000 ms per event, a retry, or a skip added to make a run pass",
        "a change to any file outside the two write paths"
       ]
      }
     }
    ]
   },
   "text": "The --watch tests' event and child deadlines leave headroom for a loaded host, and no assertion is weakened. In packages/rex-codegen/test/engine.e2e.test.ts, `waitForEvents` waits up to `EVENT_DEADLINE_MS`, which is 15_000 (was 3000). TASK-03's test \"AC-4 watches only affected inputs under one PID and exits on either signal\" gives each child a `timeout` and `AbortSignal.timeout` of 60_000 (was 8000), which covers its three waits and its 1050 ms quiet window, and the test a timeout of 130_000 (was 20000), which covers both children. To prove the headroom, each pass of its loop writes fixture-env.json as `{}` before the child starts. Before the config edit, it writes `{\"delay\":4}` there, so the config reload's module discover takes at least 4 s, and it asserts that the reload's summary line arrived no sooner than 4000 ms after the edit. Every assertion TASK-03 landed stays as it is: [\"file\"] after the doc.json edit with no new discover call, [\"file\",\"live\"] after the config edit with exactly one new discover call, one PID for all three lines, no fourth line within 1050 ms, exit 0 on SIGINT and on SIGTERM, empty stderr, and its RECEIPT line. The new AC-1 test's child timeout of 80_000 and test timeout of 90_000 follow the same rule. The verify runs TASK-03's test 5 times, and all 5 runs pass, each printing one SIGINT and one SIGTERM `RECEIPT filesystem watch` line. Stop rule: this criterion changes deadlines and adds the slow-reload step. It promises nothing about how fast a reload is on an idle host, and a failure that is not a wait running out (for example a summary line naming the wrong inputs) is AC-1's, not this criterion's."
  }
 ]
}
-->

## Out of scope

- Replacing node:fs watch, for example with `fs.watchFile`, a recursive watcher or a package.
- A configurable poll interval, any new `[watch]` key, or a docs change. The docs' --watch sentence stays true.
- Watch paths that are folders. They get a stamp and no hash, and this task promises nothing new about them.
- The full live receipt (`REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test`). TASK-08 and TASK-16 rerun it on top of this task.
- TASK-08's and TASK-16's files and runs, and any other task's files.
- Wrangler or workerd processes left by other sessions. Never stop a process this task did not start.

## Risks

- **Host load.** At planning, the load average was 13 to 36. Idle, orphaned Wrangler and workerd groups of other sessions were running (parent PID 1 or another session's process, 0.0 % CPU). They do not block this task. On the prototype, AC-1's verify took about 30 s (five runs of about 6 s), AC-2's about 65 s (five runs of about 13 s) and the whole-file root run about 71 s.
- **Late events still arrive.** The operating system can still deliver an event 20 s late. The identity check drops it when the file was already reloaded. A fourth summary line in the new test means something reran an unchanged file. That is a defect, not load.
- **A change that keeps size and mtime.** After startup, only an event can show it, because the poll does not read files. This is by design (AC-1's stop rule). The new test makes such a change only during startup, where the startup check sees it for sure.
- **Poll cost.** The poll costs one `stat` per watched path every 500 ms. A module's watch_paths can include a compiled binary. The poll never reads it, and the hash reads it only when it is loaded and when its stamp changes.
- **Hard links need one volume.** Both temp folders come from `makeShortTempDir` under /tmp, which is one volume. The test's `lstat(...).ino` check fails loudly if a write ever replaces client/doc.json's inode instead of writing into it.
- **CI runs this file on ubuntu-24.04.** Nothing in the design is macOS-only: on Linux, stat, hard links and the identity check behave the same way for this test. A Linux run is not part of this task's proof.
- **The trunk can move.** Planning commits, TASK-08 or TASK-16 can land first. The driver merges the trunk into the task branch before your GREEN, and a new commit needs a new GREEN (`## Verification posture`).

## Verification posture

Per the Supreme Rule, this task is complete only when both criteria are verified against real services: the real rex-codegen CLI as a child process, a real temp project on this Mac's filesystem, Bun's real node:fs watch, real `utimes` and hard links, and the real fixture-cli.ts module CLI. A proof that is a stub, a skip, a filter or a mocked filesystem, watcher, timer or process does not count.

Attach one proof row per criterion: the verify verbatim, its exit code, and the RED, control and GREEN log paths under `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-17/evidence/implementer-cycle-<n>/` (`red/`, `controls/`, `green/`), with the lines that show each result. Before its command, every log records `date`, `uptime`, `git rev-parse HEAD`, `git status --porcelain`, `bun --version`, the first line of `rex version`, `sw_vers -productVersion` and the output of `ps -o pid,ppid,%cpu,etime,command -p "$(pgrep -d, -f 'wrangler|workerd')"` (or "none"). After its command, it records `EXIT_CODE=<n>`.

**The GREEN runs on the exact commit sent to review.** Both verifies run, AC-1 first, on the one clean commit that goes to review, and on no other. Each log records that commit as `git rev-parse HEAD`, and its `git status --porcelain` output is empty. A GREEN from an earlier commit does not count, even when the two commits hold the same packages/ tree. This is TASK-15's ask-43 rule.

- **Run it last.** The driver merges the trunk into the task branch before your run. Run the GREEN after that merge, on the commit it made.
- **A new commit needs a new GREEN.** If any merge or rebase changes the commit after your GREEN, run both verifies and the root run again on the new clean commit before review. This holds even for a trunk merge that brings only planning files. Attach the new logs.
- **What carries over.** The REDs ran on the start state, and they stand. The controls carry over while `git diff --quiet <commit they ran on> HEAD -- packages/rex-codegen/src/watch.ts packages/rex-codegen/test/engine.e2e.test.ts` exits 0. If it does not, run them again.

**The root run to attach.** On the same clean commit as the GREEN, from the repository root, run once and attach the log: `bun install --frozen-lockfile && bun run lint && bun run typecheck && bash scripts/check-workflows.sh && REQUIRE_REX=1 bun test packages/rex-codegen/test/engine.e2e.test.ts`. Each step exits 0, and the last prints `0 fail` with no `(skip)` line (15 tests on the prototype). Do not pin the test count: another task may land tests first.

## Agent instructions

1. **Start state.** Start from the trunk. Check that `shasum -a 256 packages/rex-codegen/src/watch.ts` prints `2271de3bc48425e2af7fb138e8aec3bb6ea2f8a00ea625f78fac07724b810da9` and that `shasum -a 256 packages/rex-codegen/test/engine.e2e.test.ts` prints `33d255e6e281a529738a322671c12a31b938b85d54878fa6001fc704359dc065`. If a hash differs, another change landed in that file: report it under `deviations`, and make this task's changes where the code now is.

   **A later attempt** starts from the task branch, which already holds the change. Skip instructions 3 to 6, except a control whose carry-over check (`## Verification posture`) fails. Go to instruction 7.
2. **One watch run at a time.** Never run two watch tests or verifies at the same time, yours or anyone's: they share the operating system's file-event service, and overlapping probes pushed the load to 36 and lost events. Before each run, record `uptime` and the `ps` line of `## Verification posture`. This task starts no Wrangler or workerd, and other sessions' idle Worker groups do not block it.
3. **REDs, test first, before any watch.ts edit.** Every verify is POSIX sh with no `|`; run it with `/bin/sh -c` from the task worktree's root.
   - In packages/rex-codegen/test/engine.e2e.test.ts, add `link` and `utimes` to the `node:fs/promises` import (`chmod, link, lstat, mkdir, readdir, symlink, utimes`). Add `const EVENT_DEADLINE_MS = 3000;` on its own line above `waitForEvents`, and use it there in place of `3000`. Add this test, word for word, right after TASK-03's AC-4 watch test and before the AC-5 test:

     ```ts
     test("AC-4 reloads only for watched files whose size, mtime or content changed since they were loaded", async () => {
       const p = await project();
       const config =
         input("file") +
         input("live", "openrpc-discover").replace('path = "client/doc.json"', "") +
         '[generates."actions.lua"]\npreset = "bundle"\n';
       await Bun.write(p.config, config);
       await Bun.write(join(p.dir, "fixture-env.json"), q({ delay: 2 }));
       const loaded = await Bun.file(p.document).text();
       const stamp = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
       await utimes(p.config, stamp, stamp);
       await utimes(p.document, stamp, stamp);
       const elsewhere = await makeShortTempDir("cg-engine-link-");
       dirs.push(elsewhere);
       const alias = join(elsewhere, "doc.json");
       await link(p.document, alias);
       await using child = Bun.spawn(
         [process.execPath, cli, "generate", "--config", p.config, "--watch"],
         { stdout: "pipe", stderr: "pipe", timeout: 80_000, signal: AbortSignal.timeout(80_000) },
       );
       const events: { inputs: { id: string }[]; pid: number }[] = [];
       const reading = (async () => {
         let pending = "";
         for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
           const lines = (pending + chunk).split("\n");
           pending = lines.pop() ?? "";
           for (const line of lines) events.push(JSON.parse(line));
         }
       })();
       const stderr = child.stderr.text();
       const deadline = performance.now() + EVENT_DEADLINE_MS;
       while (!(await Bun.file(p.discover).exists()) && performance.now() < deadline)
         await Bun.sleep(20);
       expect(await Bun.file(p.discover).exists()).toBe(true);
       expect(events).toHaveLength(0);
       await Bun.write(p.config, config);
       await utimes(p.config, stamp, stamp);
       const contentOnly = `${loaded.slice(0, -1)} `;
       expect(contentOnly).toHaveLength(loaded.length);
       await Bun.write(p.document, contentOnly);
       await utimes(p.document, stamp, stamp);
       await waitForEvents(events, 1);
       expect(events[0]?.inputs.map(({ id }) => id)).toEqual(["file", "live"]);
       await waitForEvents(events, 2);
       expect(events[1]?.inputs.map(({ id }) => id)).toEqual(["file"]);
       expect((await lstat(alias)).ino).toBe((await lstat(p.document)).ino);
       await Bun.write(alias, `${contentOnly}\n`);
       await waitForEvents(events, 3);
       expect(events[2]?.inputs.map(({ id }) => id)).toEqual(["file"]);
       await Bun.sleep(3000);
       expect(events).toHaveLength(3);
       expect(events.map(({ pid }) => pid)).toEqual([child.pid, child.pid, child.pid]);
       child.kill("SIGTERM");
       expect(await child.exited).toBe(0);
       await reading;
       expect(await stderr).toBe("");
       console.log(
         `RECEIPT watch identity PID=${child.pid} events=${q(events.map(({ inputs }) => inputs.map(({ id }) => id)))} SIGTERM exit 0`,
       );
     }, 90_000);
     ```

     It reuses `project()`, `input()`, `q`, `dirs`, `cli`, `makeShortTempDir` and `waitForEvents` from the same file. The file's `fixture` launcher reads fixture-env.json on every call and sleeps `delay` seconds after recording the `rpc.discover` call in discover.jsonl (lines 44-56). So the moment discover.jsonl exists, startup is in progress: watch mode has taken its identities and started its watchers, and its first summary line is still about 2 s away.
   - **AC-1's RED.** Run AC-1's verify once. On the trunk's watch.ts, each of its five runs fails at the second or third summary line, and it prints `IDENTITY-CHECK passed=0 of 5` and exits 1. On the probe, every run failed with `+   "live",` in the second line's inputs, because the config's same-bytes rewrite brought a full reload. If that event never comes, the run fails at the hard-link step instead (`Expected length: 3`, `Received length: 2`), because the trunk has no poll.
   - **AC-2's RED.** Then add only the slow-reload step of instruction 5 to TASK-03's AC-4 watch test, leaving every deadline as it is (3000, 8000, 20000), and run AC-2's verify once. It prints `DEADLINE-CHECK passed=0 of 5` and exits 1. At least one run fails in `waitForEvents` one event short. On the probe, 2 of 5 runs failed at the wait after the 4 s reload (`Expected length: 3`, `Received length: 2`), and 3 failed earlier on `+   "live",` (AC-1's reason). If all five fail on `"live"`, run it once more and keep both logs.
   - Keep both logs under `red/`. You may commit the failing test before the fix or together with it, but never send a commit with a failing test to review.
4. **The watch.ts change.** Keep the diff small, and keep it inside `watchGenerator`.
   - **a. Identity.** `stat(path, { bigint: true })` gives the stamp: whether the path is a regular file, its `size` and its `mtimeNs`. For a regular file, the hash is SHA-256 (`node:crypto`'s `createHash("sha256")`) over `readFile(path)`; for anything else, the hash is empty. A missing path, or one that vanishes between the `stat` and the read, gets the stamp `missing`. Never throw for a missing path or a folder.
   - **b. When to take it.** Take a file's identity before the code that reads it. Take the config's before `readGeneratorConfig`, at startup and on a config reload. Take every dependency's that is known before a `generator.run` before that run. Take a dependency's that a run adds (base Lua, module watch_paths) right after that run, when `syncWatchers()` adds it; its folder watcher starts then too, as today. A stored identity stays until the check below replaces it. Drop the identity of a path that leaves the dependency set, so a path that rejoins later is taken fresh.
   - **c. The check, in `processChanges`.** Copy `pending` and clear it before any `await`, so an event that arrives during the check is not lost. For each queued path, take its identity now. If it equals the stored one, drop the path. Otherwise store the new identity and keep the path. If no path is kept, return without a run or a summary line. Otherwise compute `reload`, `all` and `affected` from the kept paths only, exactly as today.
   - **d. The startup check.** Right after the first summary line, when `ready` becomes true, queue every dependency once and call `schedule()`. Events that arrived before startup completed stay queued and go through the same check.
   - **e. The stamp poll.** From startup on, every 500 ms, `stat` every dependency (no read, no hash). Queue each path whose stamp differs from its stored stamp, then call `schedule()`. Chain the poll with `setTimeout`, so two polls never overlap, and clear it on abort next to the debounce timer. Mark it with a `ponytail:` comment that names its ceiling: one `stat` per watched path every 500 ms, and a change that keeps size and mtime is seen only through an event or the startup check.
   - **f. Keep everything else:** one node:fs watch per folder and its name matching, the debounce (`config.watch.debounce_ms`), the summary line, one PID, SIGINT and SIGTERM handling, and `reportError` for watcher errors.
   - **g.** Use only `node:fs`, `node:fs/promises`, `node:crypto` and `node:path`. Add no export, configuration key or dependency.

   The planner's prototype, `.kb-inbox/8dc53819-e189-401c-8b8e-ff269350b366/planner-probe/scripts/watch.final.diff`, follows these rules (+62/-1 lines). Use it as a reference while it lasts; the driver may clear that folder.
5. **The test's deadlines and slow reload.** In packages/rex-codegen/test/engine.e2e.test.ts:
   - Set `const EVENT_DEADLINE_MS = 15_000;`.
   - In TASK-03's AC-4 watch test, make the first line inside `for (const signal of ["SIGINT", "SIGTERM"] as const) {` the reset `await Bun.write(join(p.dir, "fixture-env.json"), "{}");`. Set the child's `timeout: 60_000` and `signal: AbortSignal.timeout(60_000)`. Right after `expect(await Bun.file(p.discover).text()).toBe(before);` and before the config edit, add `await Bun.write(join(p.dir, "fixture-env.json"), q({ delay: 4 }));` and `const reloadStarted = performance.now();`. Right after `await waitForEvents(events, 3);`, add `expect(performance.now() - reloadStarted).toBeGreaterThanOrEqual(4000);`. Set the test's timeout to `130_000`.
   - Change nothing else in that test. Inside it, `git diff $(git merge-base HEAD improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust) HEAD -- packages/rex-codegen/test/engine.e2e.test.ts` shows only those lines. The merge base is the trunk commit merged last, so the trunk's own planning commits are not counted. The reviewer checks this.
   - Why 4 s: the fixture's sleep has its own 5000 ms cap (lines 53-54), so the delay must stay under 5 s, and 4 s is longer than the old 3000 ms wait.
   - Why these caps: a child's cap covers its waits and quiet windows, and a test's cap covers its children (TASK-13's rule). TASK-03's test: 3 waits × 15_000 + 1050 ms ≤ 60_000 per child, and 2 × 60_000 + setup ≤ 130_000. The new test: 4 waits × 15_000 (discover.jsonl and three summary lines) + 3000 ms ≤ 80_000, and 80_000 + setup ≤ 90_000.
6. **Controls, on the committed candidate, one at a time.** Each runs the focused test once, `bun test packages/rex-codegen/test/engine.e2e.test.ts -t "<test name>"`, in the working tree. Afterwards, restore the file with `git checkout HEAD -- <file>` and confirm that `git status --porcelain` prints nothing. Never commit a control. Keep each log under `controls/`.
   - **Control A, no content hash.** Make the identity comparison ignore the hash, so only the stamps are compared. Run "AC-4 reloads only for watched files". It fails in `waitForEvents` with `Expected length: 2` and `Received length: 1` about 15 s in: the content-only change made during startup is dropped as unchanged.
   - **Control B, no stamp poll.** Never start the poll. Run "AC-4 reloads only for watched files". It fails in `waitForEvents` with `Expected length: 3` and `Received length: 2`: the change written through the hard link sends no event.
   - **Control C, the old deadlines.** Put back 3000, 8000 and 20000 in the test, and keep the slow-reload step. Run "AC-4 watches only affected inputs". It fails in `waitForEvents` with `Expected length: 3` and `Received length: 2`: the 4 s reload outlasts the 3000 ms wait.
7. **GREEN, last, on the commit sent to review.** Run it after the driver's trunk merge, on the clean commit that goes to review, with no other watch run active. Run AC-1's verify, then AC-2's. They print `IDENTITY-CHECK passed=5 of 5` and `DEADLINE-CHECK passed=5 of 5`, and each exits 0. If one fails, read the first failing line:
   - A summary line for a file nobody changed, a fourth line, or a line naming the wrong inputs is a defect in this task. Fix it.
   - A wait that ran out at 15 s is also a defect if the change was on disk, because the poll checks every 500 ms. Check this with `stat` before you call it host load. Record the run's `uptime` and `ps` lines under `findings`. If the load average was above 40, wait until it is lower, run that verify once more, and attach both logs.
   - Never raise a deadline past this contract, retry inside a test, filter or skip.
8. **Root run.** Run the root run of `## Verification posture` once on the same clean commit as the GREEN, and attach its log.
9. **Boundaries.** Change only the two files in `> Files:`. Add no dependency. Do not edit docs, SPRINT.md, any task file, or TASK-08's or TASK-16's files. Do not run the full live receipt. Rex stays exactly rex 1.0.1: do not install or update it.

## Reading list

1. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/owner-answers/toolu_011MF1WKw4w7h9TqrjLukHeW-q0.json`, `owner-amendments/q-01-16-items.json` and `owner-amendments/q-01-16-decision-0.json`: the owner's answer and the decision behind this task.
2. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-08/cycle-5.incoming.blocked.json` (its `blockers` and `scope_impact` item 0), and in `TASK-08/evidence/implementer-cycle-5/`: `ac-4-attempt-1-failed.log` lines 665-683 and `watch-bug-repro.log`.
3. TASK-03.md: AC-4 and its test criterion. This task keeps both.
4. packages/rex-codegen/src/watch.ts [PRIMARY], all 116 lines.
5. packages/rex-codegen/test/engine.e2e.test.ts: `project()` (lines 32-75; the `fixture` launcher records `rpc.discover` in discover.jsonl at lines 44-48 and sleeps for fixture-env.json's `delay` at lines 49-56), `input()` (lines 77-84), `waitForEvents` and TASK-03's AC-4 watch test (lines 989-1044).
6. packages/rex-codegen/src/config.ts lines 215-220 (`[watch]` paths and `debounce_ms`, default 75) and 261-265 (`inputWatchPaths`); packages/rex-codegen/src/engine.ts lines 300-330, 360-370 and 417, which decide what becomes a dependency (input paths, just's justfile, module watch_paths, base Lua).
7. packages/rex-codegen/test/helpers.ts lines 79-81: `makeShortTempDir` makes folders under /tmp.
8. AGENTS.md (root): `## Verification gates`.
9. This task's `## Planner probe`.

## Coding standards

- Minimum diff: watch.ts gains the identity check, the startup check and the stamp poll, and nothing else changes. The test file gains the new test, the `EVENT_DEADLINE_MS` constant, two imports, the three caps and the slow-reload step.
- Real services only: a real CLI child process, real files, Bun's real node:fs watch, real `utimes` and hard links. No mocked filesystem, watcher, timer or process, and no fake clock.
- Both test names start with "AC-4 " so that TASK-03's `-t "AC-4"` verify runs them.
- One `ponytail:` comment on the poll names its ceiling (instruction 4e). Other comments say why, in a line.
- Biome 2.6.9 clean (`bun run lint`) and `bun run typecheck` clean.

## Planner probe

Probed 2026-12-06 from 12:22 to 13:04 on this Mac (macOS, APFS, Bun 1.4.2, rex 1.0.1), in a `git clone --shared` of the trunk at e43cfe0 in the planner's scratch folder, never in the trunk. The load average was 13 to 36. Scripts and logs are in `.kb-inbox/8dc53819-e189-401c-8b8e-ff269350b366/planner-probe/` (gitignored; the driver may clear it, so the numbers below are the record).

1. **The trunk's focused test.** Six runs of `bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-4"`: 5 failed, 2 at line 1026 (`+   "live",`) and 3 at line 1025's wait (`Expected length: 2`, `Received length: 1`); 1 passed (`logs/focused-1.log` to `focused-6.log`).
2. **The trunk's CLI with nothing edited** (`scripts/watch-probe.ts`): 7 of 12 runs printed a second, spurious `["file","live"]` line 150 to 1720 ms after the first.
3. **The trunk's CLI with three edits, as the test makes them** (`scripts/watch-probe-edits.ts`, 15 runs): most summary lines came 59 ms to 2.5 s after their edit. Three came 3.6 s, 4.8 s and 13.6 s after it, and one doc.json edit's line came about 23 s later, after the next edit.
4. **Raw node:fs watch** (`scripts/fsevents-probe.ts`, `lost-probe.ts`, `order-probe.ts`, `startup-probe.ts`, `link-probe.ts`):
   - Files written just before `watch()` drew late "rename" events after it started, in most runs. That is the spurious reload's cause.
   - An edit made 0.5 s after `watch()` started drew no event within 20 s in 4 of 6 startup-probe runs (load 36, with the runs overlapping), and some early edits in the other probes drew none either.
   - A rewrite with the same bytes and the mtime restored drew an event in 8 of 8 runs, so the identity check, not a missing event, must drop it. The two folder watchers delivered their events out of order in 1 of 8.
   - A write through a hard link in an unwatched folder changed client/doc.json (same inode) and drew no event in 6 of 6 runs.
5. **The prototype** (`scripts/watch.final.diff` and `scripts/engine.final.diff`; watch.ts sha256 `60f4a63d061f8577c4a4e38e3bc1875f42506795415ccf3d17ce79594545d4f1`, test sha256 `36d5421a21191f2f777ce56e06f92eddd9e749e6da83f29718fee16f88c8e774`):
   - With only the identity filter and 45 s waits, the focused tests passed, but one whole-file run waited 45 s for a doc.json edit whose event never came (1 of 3 runs, `logs/proto-file.log`).
   - With the startup check and the 500 ms stamp poll added (instruction 4), AC-1's verify printed `IDENTITY-CHECK passed=5 of 5` (`logs/v-ac1-final.log`) and AC-2's printed `DEADLINE-CHECK passed=5 of 5` (`logs/v-ac2.log`). `REQUIRE_REX=1 bun test packages/rex-codegen/test/engine.e2e.test.ts` passed 15 of 15 twice, in 70.9 s and 70.4 s (`logs/p2-file-1.log`, `p2-file-2.log`). `bun run lint` (74 files) and `bun run typecheck` exited 0.
   - REDs: AC-1's verify on the trunk's watch.ts printed `IDENTITY-CHECK passed=0 of 5`, with every run failing on `+   "live",` (`logs/v-ac1-red.log`). AC-2's verify on the trunk's watch.ts and deadlines, with the slow step, printed `DEADLINE-CHECK passed=0 of 5`: 2 runs failed at the wait after the 4 s reload and 3 on `+   "live",` (`logs/v-ac2-red.log`).
   - Controls: A failed at the second wait (`Expected length: 2`, `logs/c2-hash.log`). B failed at the third (`Expected length: 3`, `logs/c2-poll.log`). C failed 5 of 5 at the third (`Expected length: 3`, `logs/v-ac2-ctlC.log`).
   - Both verify strings pass `/bin/sh -n` and hold no `|`. The prototype is not committed anywhere; the implementer writes the change test-first.

## Amendments

- **2026-12-06, ask-47 (add), from the owner's answer to q-01-16** (`.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/owner-answers/toolu_011MF1WKw4w7h9TqrjLukHeW-q0.json`, sha256 `28303943a5970c4865af2a5fc86a5584dd4861b8f0362a5022177858b42ed764`, item `amendment:28303943a5970c4865af2a5fc86a5584dd4861b8f0362a5022177858b42ed764:items:0`). This entry creates the task. Two choices go beyond the owner's words, and both stay inside the two authorized files:
  - **The startup check and the 500 ms stamp poll.** The probe showed events lost outright, not only late (`## Planner probe`, items 4 and 5). So the ask's "a real change still reloads exactly once" cannot hold on events alone, and wider deadlines alone left a whole-file run failing.
  - **Deadlines of 15 s, plus a slow-reload step.** With the poll, a wait no longer depends on how late an event is, so 15 s (five times the old wait) is enough headroom. The 4 s reload gives AC-2's RED and control C a cause that does not depend on luck.
