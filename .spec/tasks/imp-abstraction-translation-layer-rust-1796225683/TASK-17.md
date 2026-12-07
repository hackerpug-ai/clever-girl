# TASK-17: Make --watch reload only for watched files that changed since they were loaded, and give the --watch tests deadlines with headroom

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: fix
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: none (TASK-03, which built --watch, has landed, and no pending task writes watch.ts, engine.ts, loaders/openrpc.ts or engine.e2e.test.ts)
> Files: packages/rex-codegen/src/watch.ts, packages/rex-codegen/src/engine.ts, packages/rex-codegen/src/loaders/openrpc.ts, packages/rex-codegen/test/engine.e2e.test.ts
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

**Identity.** A file's identity is its size and its modification time (together, its stamp) and the SHA-256 of its bytes. Every watched input takes its identity from the bytes the run consumed (ask-48):

| Watched input | What reads it | Where its identity comes from |
|---|---|---|
| A config-declared OpenRPC document (an `openrpc` input's `path`) | the openrpc loader, through `readOpenRpcFile` | the SHA-256 of the bytes that read returned, and the stamp of a `stat` taken just before it |
| A module-returned OpenRPC document (`services[].openrpc_path`) | `loadModule` in engine.ts, through `readOpenRpcFile` | the same |
| Base Lua (`preset_config.base_lua`) | `render` in engine.ts | the same |
| A justfile (a `just` input's `path`, or `justfile`) | the external `just` | a stat and a hash immediately before the engine starts the just loader |
| The config file | `readGeneratorConfig` | a stat and a hash immediately before watch.ts calls it, as before |
| A path no run code reads: an input's `watch_paths`, `[watch] paths`, a module's `source.path`, a module's other `watch_paths` | nothing in this process | before the run when the config names it, else when watch mode first tracks it after the run, as at 65f6e3d |

So an edit made after the read, by an `after_all_write` hook or anyone else, is a change, and an edit made before the read is not.

**What the three attempts showed (ask-48).**

- Attempt 1 (be36f19) took the identity of a dependency a run adds right after that run, as instruction 4b then said. A hook had already rewritten the file by then, so the edit was recorded as loaded (F-TASK-17-1, base Lua). Its hard-link write also sent a watch event on this Mac, so the test passed with the poll off (F-TASK-17-2).
- Attempt 2 (65f6e3d) snapshotted config-declared paths, base Lua and the default justfile before the run. It replaced the hard link with a symlink whose target an atomic rename replaces in an unwatched folder, after a barrier that drains the symlink's own creation events. Control B (poll off) then failed 5 of 5. Review cycle 2 marked F-TASK-17-1 and -2 fixed, and AC-2 passed. It still rejected AC-1 for two reasons. The frozen AC-1 named the hard link (F-TASK-17-3). And a module-returned OpenRPC document, whose path is known only after the module answers, still took its identity after the hook (F-TASK-17-4, reproduced with the real Python counter module).
- watch.ts alone cannot see what a run read, or when. So this revision adds engine.ts and loaders/openrpc.ts to the write paths, with the narrow change of agent instruction 4. It replaces the hard-link case with attempt 2's symlink case, and it drops the old instruction 4b's post-run rule.

**What this task keeps.** TASK-03's AC-4 criterion holds as written: one PID, an edit to one input's OpenRPC file reruns only that input, a config edit reloads every input, its own writes trigger no event within 1 s, and SIGINT and SIGTERM exit 0. Every assertion and the RECEIPT line of TASK-03's test "AC-4 watches only affected inputs under one PID and exits on either signal" stay. AC-2 passed review at 65f6e3d and is unchanged. Every new test's name starts with "AC-4", so TASK-03's verify (`-t "AC-4"`) runs them too.

**Downstream.** TASK-08 (blocked at its AC-4 chain) and TASK-16 rerun their full-suite checks on top of this task once it lands (SPRINT.md). Neither writes any of this task's four files. Main holds no packages/rex-codegen, so TASK-16's merge of main touches none of them. The --watch sentence in TASK-08's docs/how-it-works.md ("keeps the process running and reruns affected inputs") stays true.

**No live service.** This task's checks start no Wrangler or workerd. The root run starts only isolated Rex servers. The new tests also run the real Python counter module under python3 and the real just 1.59.0, both local tools. The full live receipt is TASK-08's and TASK-16's rerun, not this task's.

**Write paths, and why:**

| File | Why |
|---|---|
| packages/rex-codegen/src/watch.ts | The identity check, the startup check, the stamp poll and the record of what each run read all live in `watchGenerator`, the only code that decides when watch mode reruns. |
| packages/rex-codegen/src/engine.ts | It reads base Lua and module-returned documents, and it starts the just loader. Only it can report what a run read, and when. Its change is agent instruction 4b and nothing else, and it must not change generate or --check output. |
| packages/rex-codegen/src/loaders/openrpc.ts | `readOpenRpcFile` reads both kinds of OpenRPC document, and the openrpc loader reads config-declared ones. Its change is agent instruction 4c and nothing else. The planner probe's control E shows the change is needed: without it, an edit made before the loader's read brings a spurious reload. |
| packages/rex-codegen/test/engine.e2e.test.ts | It holds TASK-03's watch test, `waitForEvents`, attempt 2's identity and base Lua tests, and the new tests, so TASK-03's `-t "AC-4"` verify keeps covering --watch. |

For the pinned decisions D1-D19 and T3's full text, read the binding scope named on the `> Scope:` line. That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: Watch mode reloads for a watched file only when the file's identity changed since the run that last read it, and then exactly once, whether the operating system reports the change on time, late, before startup completes, or never. A file's identity is its size and modification time (together, its stamp) and the SHA-256 of its bytes. Every watched input takes its identity from the bytes the run consumed: a file the run reads itself (a config-declared OpenRPC document, a module-returned OpenRPC document, base Lua) keeps the SHA-256 of the exact bytes that read returned and the stamp of a `stat` taken just before it; a justfile, which the external `just` reads, takes its identity immediately before the engine starts the just loader; and the config file takes its identity immediately before `readGeneratorConfig` reads it. So an edit made after the read, by an `after_all_write` hook or anyone else, is a change, and an edit made before the read is not. Four things can queue a file for the identity check: a watch event, an event that arrived before startup completed, one check of every watched file when startup completes, and a stat poll of every watched file's stamp every 500 ms. The check drops a file whose identity equals its stored identity, with no run and no summary line, and stores the new identity of a file that changed before it reruns that file's inputs; after each run, every file that run read keeps the identity of the bytes it read. Six tests in packages/rex-codegen/test/engine.e2e.test.ts prove it with the real CLI, each under one PID, exiting 0 on SIGTERM with empty stderr and printing its RECEIPT line. (1) "AC-4 reloads only for watched files whose size, mtime or content changed since they were loaded": while a 2 s module discover holds startup open, it rewrites rex-codegen.toml with the same bytes and restores its modification time (unchanged), and gives the file behind the watched symlink linked/doc.json new bytes of the same size with its modification time restored (only the content changed). Then it replaces that file by an atomic rename in a folder no watcher watches, after a write to linked/.flush that the test's own watcher saw before the CLI started, so no watch event is sent. The child prints exactly three summary lines, with inputs ["file","live"], then ["file"], then ["file"], and none more within 3 s: `RECEIPT watch identity PID=<pid> events=[["file","live"],["file"],["file"]] SIGTERM exit 0`. (2) to (5), one per kind of input, each edit their input once from an `after_all_write` hook after the startup run read it, and the child prints exactly one more summary line, naming only that input, and none more within 1.5 s: "AC-4 reloads watched base Lua edited during startup" (base/source.lua; the bundle then holds the edited Lua; `RECEIPT watch base_lua PID=<pid> events=[["file"],["file"]] after-hook=true SIGTERM exit 0`), "AC-4 reloads a watched config input edited after its first read" (client/doc.json's method "health" renamed; the bundle then holds file_checked_after_hook; `RECEIPT watch consumed kind=config PID=<pid> events=[["file"],["file"]] SIGTERM exit 0`), "AC-4 reloads a watched module input edited after its first read" (the real Python counter module's out/counter.openrpc.json, method counter_get renamed to counter_peek; the reload reruns the module, which writes its own document back, and the engine reads those bytes, so afterwards the document holds the module's bytes and neither it nor the bundle holds counter_peek; `RECEIPT watch consumed kind=module PID=<pid> events=[["counter"],["counter"]] SIGTERM exit 0`), and "AC-4 reloads a watched justfile input edited after its first read" (the default justfile's recipe show renamed; the bundle then holds tasks_after_hook; `RECEIPT watch consumed kind=justfile PID=<pid> events=[["tasks"],["tasks"]] SIGTERM exit 0`). (6) "AC-4 reloads nothing for a watched input edited before its first read": while the 2 s discover of the input `early` holds startup open, it renames client/doc.json's method "health" before the openrpc loader of the input `file` reads it. The child prints one summary line, ["early","file"], its bundle holds file_checked_before_read, and none more within 3 s: `RECEIPT watch consumed kind=before_read PID=<pid> events=[["early","file"]] SIGTERM exit 0`. The verify runs the six tests 5 times, and all 5 runs pass. Stop rule: this criterion promises nothing about detection faster than the 500 ms poll; about a content-only change made after startup whose event the operating system never sends (only an event or the startup check can see it); about a write that lands between the `stat` and the read of one file (it can cost one extra reload, never a missed one); about a watched path that is a folder (it gets a stamp but no hash); about a path no run code reads (an input's watch_paths, [watch] paths, a module's source path, a module's watch_paths other than its document), which takes its identity before the run when the config names it and otherwise when watch mode first tracks it after the run, so an edit made to a module's other watch path between the module's answer and the end of that run is not promised; about a hook that edits a watched input on every run (each edit is a real change, so each run reloads once more); or about files that are not watch dependencies, such as generated output.
- [ ] AC-2: The --watch tests' event and child deadlines leave headroom for a loaded host, and no assertion is weakened. In packages/rex-codegen/test/engine.e2e.test.ts, `waitForEvents` waits up to `EVENT_DEADLINE_MS`, which is 15_000 (was 3000). TASK-03's test "AC-4 watches only affected inputs under one PID and exits on either signal" gives each child a `timeout` and `AbortSignal.timeout` of 60_000 (was 8000), which covers its three waits and its 1050 ms quiet window, and the test a timeout of 130_000 (was 20000), which covers both children. To prove the headroom, each pass of its loop writes fixture-env.json as `{}` before the child starts. Before the config edit, it writes `{"delay":4}` there, so the config reload's module discover takes at least 4 s, and it asserts that the reload's summary line arrived no sooner than 4000 ms after the edit. Every assertion TASK-03 landed stays as it is: ["file"] after the doc.json edit with no new discover call, ["file","live"] after the config edit with exactly one new discover call, one PID for all three lines, no fourth line within 1050 ms, exit 0 on SIGINT and on SIGTERM, empty stderr, and its RECEIPT line. The new AC-1 test's child timeout of 80_000 and test timeout of 90_000 follow the same rule. The verify runs TASK-03's test 5 times, and all 5 runs pass, each printing one SIGINT and one SIGTERM `RECEIPT filesystem watch` line. Stop rule: this criterion changes deadlines and adds the slow-reload step. It promises nothing about how fast a reload is on an idle host, and a failure that is not a wait running out (for example a summary line naming the wrong inputs) is AC-1's, not this criterion's.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | Watch mode reloads exactly once for each watched file whose identity changed since the run that read it (at startup, by event, or by the 500 ms stamp poll when no event comes), including an edit a hook makes after the read, and never for an unchanged file or one edited before its read; the six AC-4 reload tests pass 5 of 5 runs. | AC-1 | `d=$(mktemp -d) && p=0 && for i in 1 2 3 4 5; do bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-4 reloads" >"$d/run-$i.log" 2>&1; s=$?; cat "$d/run-$i.log"; r=$(grep -c '^RECEIPT watch identity PID=[0-9][0-9]* events=\[\["file","live"\],\["file"\],\["file"\]\] SIGTERM exit 0$' "$d/run-$i.log"); b=$(grep -c '^RECEIPT watch base_lua PID=[0-9][0-9]* events=\[\["file"\],\["file"\]\] after-hook=true SIGTERM exit 0$' "$d/run-$i.log"); c=$(grep -c '^RECEIPT watch consumed kind=config PID=[0-9][0-9]* events=\[\["file"\],\["file"\]\] SIGTERM exit 0$' "$d/run-$i.log"); m=$(grep -c '^RECEIPT watch consumed kind=module PID=[0-9][0-9]* events=\[\["counter"\],\["counter"\]\] SIGTERM exit 0$' "$d/run-$i.log"); j=$(grep -c '^RECEIPT watch consumed kind=justfile PID=[0-9][0-9]* events=\[\["tasks"\],\["tasks"\]\] SIGTERM exit 0$' "$d/run-$i.log"); e=$(grep -c '^RECEIPT watch consumed kind=before_read PID=[0-9][0-9]* events=\[\["early","file"\]\] SIGTERM exit 0$' "$d/run-$i.log"); k=$(grep -c '^ 6 pass$' "$d/run-$i.log"); f=$(grep -c '^ 0 fail$' "$d/run-$i.log"); echo "IDENTITY-RUN $i exit=$s identity=$r base_lua=$b config=$c module=$m justfile=$j before_read=$e pass6=$k fail0=$f"; if [ "$s" -eq 0 ] && [ "$r" -eq 1 ] && [ "$b" -eq 1 ] && [ "$c" -eq 1 ] && [ "$m" -eq 1 ] && [ "$j" -eq 1 ] && [ "$e" -eq 1 ] && [ "$k" -eq 1 ] && [ "$f" -eq 1 ]; then p=$((p+1)); fi; done; echo "IDENTITY-CHECK passed=$p of 5"; [ "$p" -eq 5 ]` | [ ] TRUE [ ] FALSE |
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
  },
  "cycle-2": {
   "description": "The task branch kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-17 at 65f6e3d8eee676b067bcc92db8f7a3f71f145d8e, attempt 2's candidate, which review cycle 2 rejected only on F-TASK-17-3 (the frozen hard-link wording, which this revision replaces) and F-TASK-17-4. It holds the identity check, the startup check, the 500 ms stamp poll, pre-run snapshots of config-declared paths, base Lua and the default justfile, the drained-symlink missed-event case, the base Lua regression and AC-2's deadlines and slow reload. Its watch.ts takes a module-returned OpenRPC document's identity after generator.run returns, which is after the after_all_write hook, and a config-declared document's from the pre-run snapshot; its engine.ts and loaders/openrpc.ts are the trunk's.",
   "seed_method": "cli",
   "records": [
    "`git rev-parse 65f6e3d` prints 65f6e3d8eee676b067bcc92db8f7a3f71f145d8e, and `git diff --stat 5fe02ba2702a7f2c93043f641e894c34951f3c7c 65f6e3d8eee676b067bcc92db8f7a3f71f145d8e` names only packages/rex-codegen/src/watch.ts and packages/rex-codegen/test/engine.e2e.test.ts",
    "`shasum -a 256` prints f4793ac34312acf4e61de1e7b2e74587106aa5c0a20b3a8d7520deaf40a30e0b for packages/rex-codegen/src/watch.ts (233 lines), e66dd9faddb32dc180135b240ba90aa6d3d43102edeb165aa0e77d31cf8d8943 for packages/rex-codegen/test/engine.e2e.test.ts (1286 lines), 9f35d5cb5ae2a584c07e94bc25d6142ce82982b7db2227a24c5b8c5486a79054 for packages/rex-codegen/src/engine.ts (433 lines) and 39fda22f93b90f54ee1eb92f00bace8bc4691b882dbe3d981b5ae6350dd3ba07 for packages/rex-codegen/src/loaders/openrpc.ts (53 lines); the last two equal the trunk's",
    "`just --version` prints `just 1.59.0`, `python3 --version` prints a Python 3 version (Python 3.15.0 at planning), and examples/python-module/module.py, in generate mode, writes back any output whose bytes or mode differ (`main()`, from line 255)",
    "on these sources with the new tests added, the planner probe's `bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-4 reloads\"` passed the identity, base Lua, config and justfile tests, and failed the module test (`Expected length: 2`, `Received length: 1`) and the before-first-read test (`Expected length: 1`, `Received length: 2`): ` 4 pass`, ` 2 fail`"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/rex-codegen/src/watch.ts",
   "packages/rex-codegen/src/engine.ts",
   "packages/rex-codegen/src/loaders/openrpc.ts",
   "packages/rex-codegen/test/engine.e2e.test.ts"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "d=$(mktemp -d) && p=0 && for i in 1 2 3 4 5; do bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-4 reloads\" >\"$d/run-$i.log\" 2>&1; s=$?; cat \"$d/run-$i.log\"; r=$(grep -c '^RECEIPT watch identity PID=[0-9][0-9]* events=\\[\\[\"file\",\"live\"\\],\\[\"file\"\\],\\[\"file\"\\]\\] SIGTERM exit 0$' \"$d/run-$i.log\"); b=$(grep -c '^RECEIPT watch base_lua PID=[0-9][0-9]* events=\\[\\[\"file\"\\],\\[\"file\"\\]\\] after-hook=true SIGTERM exit 0$' \"$d/run-$i.log\"); c=$(grep -c '^RECEIPT watch consumed kind=config PID=[0-9][0-9]* events=\\[\\[\"file\"\\],\\[\"file\"\\]\\] SIGTERM exit 0$' \"$d/run-$i.log\"); m=$(grep -c '^RECEIPT watch consumed kind=module PID=[0-9][0-9]* events=\\[\\[\"counter\"\\],\\[\"counter\"\\]\\] SIGTERM exit 0$' \"$d/run-$i.log\"); j=$(grep -c '^RECEIPT watch consumed kind=justfile PID=[0-9][0-9]* events=\\[\\[\"tasks\"\\],\\[\"tasks\"\\]\\] SIGTERM exit 0$' \"$d/run-$i.log\"); e=$(grep -c '^RECEIPT watch consumed kind=before_read PID=[0-9][0-9]* events=\\[\\[\"early\",\"file\"\\]\\] SIGTERM exit 0$' \"$d/run-$i.log\"); k=$(grep -c '^ 6 pass$' \"$d/run-$i.log\"); f=$(grep -c '^ 0 fail$' \"$d/run-$i.log\"); echo \"IDENTITY-RUN $i exit=$s identity=$r base_lua=$b config=$c module=$m justfile=$j before_read=$e pass6=$k fail0=$f\"; if [ \"$s\" -eq 0 ] && [ \"$r\" -eq 1 ] && [ \"$b\" -eq 1 ] && [ \"$c\" -eq 1 ] && [ \"$m\" -eq 1 ] && [ \"$j\" -eq 1 ] && [ \"$e\" -eq 1 ] && [ \"$k\" -eq 1 ] && [ \"$f\" -eq 1 ]; then p=$((p+1)); fi; done; echo \"IDENTITY-CHECK passed=$p of 5\"; [ \"$p\" -eq 5 ]",
   "test_tier": "integration",
   "verification_service": "The real rex-codegen CLI, `bun packages/rex-codegen/src/cli.ts generate --watch` under Bun 1.4.2, run as a child process on real temp projects under /tmp on this Mac's APFS volume: Bun's real node:fs watch (FSEvents), real `utimes`, a real symlink whose target is replaced by an atomic rename in a second /tmp folder, real `after_all_write` hook subprocesses that edit an input once after its first read, and the real openrpc, openrpc-discover, module and just loaders, running the real fixture-cli.ts module CLI through the test's ./fixture launcher (its fixture-env delay holds startup open), the real Python counter module examples/python-module/module.py under python3, and the real just 1.59.0. No mocked filesystem, timer, watcher or process.",
   "scenario": {
    "id": "TASK-17.AC-1",
    "test_tier": "integration",
    "verification_service": "The real rex-codegen CLI, `bun packages/rex-codegen/src/cli.ts generate --watch` under Bun 1.4.2, run as a child process on real temp projects under /tmp on this Mac's APFS volume: Bun's real node:fs watch (FSEvents), real `utimes`, a real symlink whose target is replaced by an atomic rename in a second /tmp folder, real `after_all_write` hook subprocesses that edit an input once after its first read, and the real openrpc, openrpc-discover, module and just loaders, running the real fixture-cli.ts module CLI through the test's ./fixture launcher (its fixture-env delay holds startup open), the real Python counter module examples/python-module/module.py under python3, and the real just 1.59.0. No mocked filesystem, timer, watcher or process.",
    "negative_control": {
     "would_fail_if": [
      "the source files are 65f6e3d's (the start state, with only the new tests added): watch.ts takes a module-returned OpenRPC document's identity after generator.run returns, after the after_all_write hook renamed counter_get, so no second summary line comes and the module test fails in waitForEvents with `Expected length: 2` and `Received length: 1`; and a config-declared document keeps its pre-run snapshot, so an edit made before the openrpc loader read it brings a second summary line and the before-first-read test fails with `Expected length: 1` and `Received length: 2`. Each run exits 1, and the verify prints `IDENTITY-CHECK passed=0 of 5` and exits 1",
      "every identity is taken again from the file after the run (control D, the cycle-1 order): each hook edit is recorded as loaded, and the identity, base Lua, config, module and justfile tests each fail in waitForEvents with `Expected length: 2` and `Received length: 1`",
      "the openrpc loader ignores the reader it is passed (control E): the config-declared document keeps its pre-run snapshot, and the before-first-read test fails with `Expected length: 1` and `Received length: 2`",
      "the identity check compares only stamps, not the content hash (control A): the content-only change made during startup is dropped as unchanged, and the identity test fails in waitForEvents with `Expected length: 2` and `Received length: 1`",
      "no stamp poll runs (control B): the symlink target replaced by an atomic rename in an unwatched folder sends no event and is never seen, and the identity test fails in waitForEvents with `Expected length: 3` and `Received length: 2`",
      "a file is reloaded more than once for one change, for example when the module's own rewrite during the reload or a late event reruns it: an extra summary line appears within the test's quiet window, and its final `expect(events).toHaveLength(...)` fails"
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
      "start_ref": "cycle-2",
      "action": {
       "steps": [
        "on the task branch at 65f6e3d (fixture cycle-2), change only packages/rex-codegen/test/engine.e2e.test.ts as agent instruction 3 says: add `requireTool` to the ./helpers.ts import, and add the helper `reloadsAfterFirstRead`, its three tests and the before-first-read test word for word after \"AC-4 reloads watched base Lua edited during startup\" and before the AC-5 test. Leave the three source files as 65f6e3d has them",
        "with no other watch test running (agent instruction 2), run the verify once with `/bin/sh -c` and keep the log as the RED",
        "make agent instruction 4's changes to packages/rex-codegen/src/engine.ts, packages/rex-codegen/src/loaders/openrpc.ts and packages/rex-codegen/src/watch.ts, run `./node_modules/.bin/biome check` on the four write paths and `bun run typecheck`, and commit",
        "run agent instruction 6's controls A, B, C, D and E in the working tree, one at a time, each restored with `git checkout HEAD -- <file>`",
        "on the clean committed candidate sent to review, run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints `IDENTITY-RUN <i> exit=0 identity=1 base_lua=1 config=1 module=1 justfile=1 before_read=1 pass6=1 fail0=1` for i = 1 to 5, then `IDENTITY-CHECK passed=5 of 5`, and exits 0",
        "each of the GREEN's five runs prints `RECEIPT watch identity PID=<pid> events=[[\"file\",\"live\"],[\"file\"],[\"file\"]] SIGTERM exit 0`, `RECEIPT watch base_lua PID=<pid> events=[[\"file\"],[\"file\"]] after-hook=true SIGTERM exit 0`, `RECEIPT watch consumed kind=config PID=<pid> events=[[\"file\"],[\"file\"]] SIGTERM exit 0`, `RECEIPT watch consumed kind=module PID=<pid> events=[[\"counter\"],[\"counter\"]] SIGTERM exit 0`, `RECEIPT watch consumed kind=justfile PID=<pid> events=[[\"tasks\"],[\"tasks\"]] SIGTERM exit 0` and `RECEIPT watch consumed kind=before_read PID=<pid> events=[[\"early\",\"file\"]] SIGTERM exit 0`, then ` 6 pass` and ` 0 fail`",
        "the GREEN log records, before its command, `git rev-parse HEAD` equal to the commit sent to review and an empty `git status --porcelain`; a GREEN whose recorded HEAD is any other commit does not count, even when that commit holds the same packages/ tree",
        "the RED, on 65f6e3d's three source files with only step 1's test change, prints `IDENTITY-CHECK passed=0 of 5` and exits 1; each of its runs prints `(fail) AC-4 reloads a watched module input edited after its first read` after `Expected length: 2` and `Received length: 1`, and `(fail) AC-4 reloads nothing for a watched input edited before its first read` after `Expected length: 1` and `Received length: 2`, with ` 4 pass` and ` 2 fail`",
        "the control A log fails \"AC-4 reloads only for watched files\" in waitForEvents with `Expected length: 2` and `Received length: 1`, and the control B log fails it with `Expected length: 3` and `Received length: 2`; each prints ` 0 pass` and ` 1 fail`; the control C log fails \"AC-4 watches only affected inputs\" with `Expected length: 3` and `Received length: 2`",
        "the control D log fails the identity, base Lua, config, module and justfile tests, each with `Expected length: 2` and `Received length: 1`, and passes the before-first-read test (` 1 pass`, ` 5 fail`); the control E log fails only `AC-4 reloads nothing for a watched input edited before its first read`, with `Expected length: 1` and `Received length: 2` (` 5 pass`, ` 1 fail`)",
        "on the candidate, `git diff --stat $(git merge-base HEAD improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust) HEAD` (from the trunk commit merged last) names only the four write paths, and the root run of `## Verification posture` exits 0 with ` 0 fail` and no `(skip)` line"
       ],
       "must_not_observe": [
        "a `(fail)` or `(skip)` line, or a non-empty stderr from a child, in any GREEN run",
        "a summary line in the GREEN for a file whose identity did not change since the run that read it: a fourth line in the identity test, a third line in the base Lua, config, module or justfile test, or a second line in the before-first-read test",
        "the start state unchanged on the candidate: packages/rex-codegen/src/engine.ts with sha256 9f35d5cb5ae2a584c07e94bc25d6142ce82982b7db2227a24c5b8c5486a79054 or packages/rex-codegen/src/loaders/openrpc.ts with sha256 39fda22f93b90f54ee1eb92f00bace8bc4691b882dbe3d981b5ae6350dd3ba07",
        "a mocked or faked filesystem, watcher, timer or process added to the test file (`mock(`, `spyOn(`, `useFakeTimers` and `setSystemTime` each occur 0 times at 65f6e3d), or a retry around a wait",
        "a new dependency (package.json and bun.lock unchanged), a new export from watch.ts, engine.ts or loaders/openrpc.ts, a new configuration key, or a change to registry.ts, config.ts, cli.ts or any loader other than loaders/openrpc.ts",
        "in engine.ts or loaders/openrpc.ts, a `stat` or a read that runs when `onRead` is unset, or a changed path, order or error text for any read: generate and --check output stays the same byte for byte"
       ]
      }
     }
    ]
   },
   "text": "Watch mode reloads for a watched file only when the file's identity changed since the run that last read it, and then exactly once, whether the operating system reports the change on time, late, before startup completes, or never. A file's identity is its size and modification time (together, its stamp) and the SHA-256 of its bytes. Every watched input takes its identity from the bytes the run consumed: a file the run reads itself (a config-declared OpenRPC document, a module-returned OpenRPC document, base Lua) keeps the SHA-256 of the exact bytes that read returned and the stamp of a `stat` taken just before it; a justfile, which the external `just` reads, takes its identity immediately before the engine starts the just loader; and the config file takes its identity immediately before `readGeneratorConfig` reads it. So an edit made after the read, by an `after_all_write` hook or anyone else, is a change, and an edit made before the read is not. Four things can queue a file for the identity check: a watch event, an event that arrived before startup completed, one check of every watched file when startup completes, and a stat poll of every watched file's stamp every 500 ms. The check drops a file whose identity equals its stored identity, with no run and no summary line, and stores the new identity of a file that changed before it reruns that file's inputs; after each run, every file that run read keeps the identity of the bytes it read. Six tests in packages/rex-codegen/test/engine.e2e.test.ts prove it with the real CLI, each under one PID, exiting 0 on SIGTERM with empty stderr and printing its RECEIPT line. (1) \"AC-4 reloads only for watched files whose size, mtime or content changed since they were loaded\": while a 2 s module discover holds startup open, it rewrites rex-codegen.toml with the same bytes and restores its modification time (unchanged), and gives the file behind the watched symlink linked/doc.json new bytes of the same size with its modification time restored (only the content changed). Then it replaces that file by an atomic rename in a folder no watcher watches, after a write to linked/.flush that the test's own watcher saw before the CLI started, so no watch event is sent. The child prints exactly three summary lines, with inputs [\"file\",\"live\"], then [\"file\"], then [\"file\"], and none more within 3 s: `RECEIPT watch identity PID=<pid> events=[[\"file\",\"live\"],[\"file\"],[\"file\"]] SIGTERM exit 0`. (2) to (5), one per kind of input, each edit their input once from an `after_all_write` hook after the startup run read it, and the child prints exactly one more summary line, naming only that input, and none more within 1.5 s: \"AC-4 reloads watched base Lua edited during startup\" (base/source.lua; the bundle then holds the edited Lua; `RECEIPT watch base_lua PID=<pid> events=[[\"file\"],[\"file\"]] after-hook=true SIGTERM exit 0`), \"AC-4 reloads a watched config input edited after its first read\" (client/doc.json's method \"health\" renamed; the bundle then holds file_checked_after_hook; `RECEIPT watch consumed kind=config PID=<pid> events=[[\"file\"],[\"file\"]] SIGTERM exit 0`), \"AC-4 reloads a watched module input edited after its first read\" (the real Python counter module's out/counter.openrpc.json, method counter_get renamed to counter_peek; the reload reruns the module, which writes its own document back, and the engine reads those bytes, so afterwards the document holds the module's bytes and neither it nor the bundle holds counter_peek; `RECEIPT watch consumed kind=module PID=<pid> events=[[\"counter\"],[\"counter\"]] SIGTERM exit 0`), and \"AC-4 reloads a watched justfile input edited after its first read\" (the default justfile's recipe show renamed; the bundle then holds tasks_after_hook; `RECEIPT watch consumed kind=justfile PID=<pid> events=[[\"tasks\"],[\"tasks\"]] SIGTERM exit 0`). (6) \"AC-4 reloads nothing for a watched input edited before its first read\": while the 2 s discover of the input `early` holds startup open, it renames client/doc.json's method \"health\" before the openrpc loader of the input `file` reads it. The child prints one summary line, [\"early\",\"file\"], its bundle holds file_checked_before_read, and none more within 3 s: `RECEIPT watch consumed kind=before_read PID=<pid> events=[[\"early\",\"file\"]] SIGTERM exit 0`. The verify runs the six tests 5 times, and all 5 runs pass. Stop rule: this criterion promises nothing about detection faster than the 500 ms poll; about a content-only change made after startup whose event the operating system never sends (only an event or the startup check can see it); about a write that lands between the `stat` and the read of one file (it can cost one extra reload, never a missed one); about a watched path that is a folder (it gets a stamp but no hash); about a path no run code reads (an input's watch_paths, [watch] paths, a module's source path, a module's watch_paths other than its document), which takes its identity before the run when the config names it and otherwise when watch mode first tracks it after the run, so an edit made to a module's other watch path between the module's answer and the end of that run is not promised; about a hook that edits a watched input on every run (each edit is a real change, so each run reloads once more); or about files that are not watch dependencies, such as generated output."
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
- registry.ts, config.ts, cli.ts, loaders/just.ts and every loader other than loaders/openrpc.ts. The justfile and the config keep identities taken immediately before their reader starts.
- A module's watch_paths other than its document, such as its CLI or its own script. They keep attempt 2's rule (AC-1's stop rule).
- The full live receipt (`REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test`). TASK-08 and TASK-16 rerun it on top of this task.
- TASK-08's and TASK-16's files and runs, and any other task's files.
- Wrangler or workerd processes left by other sessions. Never stop a process this task did not start.

## Risks

- **Host load.** At planning, the load average was 6 to 36. Idle, orphaned Wrangler and workerd groups of other sessions may be running. They do not block this task. On the ask-48 prototype, one run of the six AC-4 reload tests took 18 to 20 s, so AC-1's verify takes about 95 s. AC-2's takes about 65 s, and the root run about 65 s.
- **Late events still arrive.** The operating system can still deliver an event 20 s late. The identity check drops it when the file was already reloaded. An extra summary line in a test means something reran an unchanged file. That is a defect, not load.
- **A change that keeps size and mtime.** After startup, only an event can show it, because the poll does not read files. This is by design (AC-1's stop rule). The identity test makes such a change only during startup, where the startup check sees it for sure.
- **Poll cost.** The poll costs one `stat` per watched path every 500 ms. A module's watch_paths can include a compiled binary. The poll never reads it, and the hash reads it only when it is loaded and when its stamp changes.
- **Symlink creation events.** On this Mac, the events for a freshly created symlink can arrive 3 to 14 s late (attempt 2's finding). The identity test writes linked/.flush until its own watcher sees it, so those events are drained before the CLI starts. Keep that barrier.
- **The module writes its document back.** In generate mode, examples/python-module/module.py rewrites any output whose bytes or mode differ. So the reload after the hook's edit puts the module's own document back, and the engine reads those bytes and stores their identity. The module's write then brings no further reload. A hook that edits a watched input on every run brings one reload per run; the tests' hooks edit once (edited.marker).
- **python3 and just.** Both are on this Mac (Python 3.15.0 and just 1.59.0 at planning). CI's ubuntu-24.04 image has python3 but not just. So the justfile test skips there exactly as inputs.e2e.test.ts's just test does (`test.skipIf(luaToolSkip(...))`). This task's proof is on this Mac, where it runs, and the verify requires ` 6 pass`.
- **CI runs this file on ubuntu-24.04.** Nothing in the design is macOS-only: on Linux, stat, symlinks, renames, hooks and the identity check behave the same way for these tests. A Linux run is not part of this task's proof.
- **The trunk can move.** Planning commits, TASK-08 or TASK-16 can land first. The driver merges the trunk into the task branch before your GREEN, and a new commit needs a new GREEN (`## Verification posture`).

## Verification posture

Per the Supreme Rule, this task is complete only when both criteria are verified against real services: the real rex-codegen CLI as a child process, real temp projects on this Mac's filesystem, Bun's real node:fs watch, real `utimes`, symlinks, renames and hook subprocesses, the real fixture-cli.ts module CLI, the real Python counter module and the real just 1.59.0. A proof that is a stub, a skip, a filter or a mocked filesystem, watcher, timer or process does not count.

Attach one proof row per criterion: the verify verbatim, its exit code, and the RED, control and GREEN log paths under `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-17/evidence/implementer-cycle-<n>/` (`red/`, `controls/`, `green/`), with the lines that show each result. Before its command, every log records `date`, `uptime`, `git rev-parse HEAD`, `git status --porcelain`, `bun --version`, the first line of `rex version`, `just --version`, `python3 --version`, `sw_vers -productVersion` and the output of `ps -o pid,ppid,%cpu,etime,command -p "$(pgrep -d, -f 'wrangler|workerd')"` (or "none"). After its command, it records `EXIT_CODE=<n>`.

**The GREEN runs on the exact commit sent to review.** Both verifies run, AC-1 first, on the one clean commit that goes to review, and on no other. Each log records that commit as `git rev-parse HEAD`, and its `git status --porcelain` output is empty. A GREEN from an earlier commit does not count, even when the two commits hold the same packages/ tree. This is TASK-15's ask-43 rule. Each verify runs its tests 5 times.

- **Run it last.** The driver merges the trunk into the task branch before your run. Run the GREEN after that merge, on the commit it made.
- **A new commit needs a new GREEN.** If any merge or rebase changes the commit after your GREEN, run both verifies and the root run again on the new clean commit before review. This holds even for a trunk merge that brings only planning files. Attach the new logs.
- **What carries over.** The REDs ran on their start states, and they stand: AC-2's from cycle 1 (`implementer-cycle-1/red/ac-2.log`), the identity test's from cycle 1 (`implementer-cycle-1/red/ac-1.log`), and AC-1's new RED on 65f6e3d (instruction 3). A control carries over while `git diff --quiet <commit it ran on> HEAD -- packages/rex-codegen/src/watch.ts packages/rex-codegen/src/engine.ts packages/rex-codegen/src/loaders/openrpc.ts packages/rex-codegen/test/engine.e2e.test.ts` exits 0. This revision changes watch.ts and the test file, so controls A, B and C run again on the new candidate, together with D and E.

**The root run to attach.** On the same clean commit as the GREEN, from the repository root, run once and attach the log: `bun install --frozen-lockfile && bun run lint && bun run typecheck && bash scripts/check-workflows.sh && REQUIRE_REX=1 bun test packages/rex-codegen/test/engine.e2e.test.ts packages/rex-codegen/test/inputs.e2e.test.ts`. Each step exits 0, and the last prints ` 0 fail` with no `(skip)` line (31 tests on the ask-48 prototype: 20 and 11). Do not pin the test count: another task may land tests first. inputs.e2e.test.ts runs `readOpenRpcFile`, the Python module and the just loader through generate and --check, so it guards instruction 4's rule that generate and --check output do not change.

## Agent instructions

1. **Start state.** Start from the task branch, `kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-17`, which holds attempt 2's candidate 65f6e3d8eee676b067bcc92db8f7a3f71f145d8e. Do not start again from the trunk. Check that `git merge-base --is-ancestor 65f6e3d8eee676b067bcc92db8f7a3f71f145d8e HEAD` exits 0, and that `shasum -a 256` prints f4793ac34312acf4e61de1e7b2e74587106aa5c0a20b3a8d7520deaf40a30e0b for packages/rex-codegen/src/watch.ts, e66dd9faddb32dc180135b240ba90aa6d3d43102edeb165aa0e77d31cf8d8943 for packages/rex-codegen/test/engine.e2e.test.ts, 9f35d5cb5ae2a584c07e94bc25d6142ce82982b7db2227a24c5b8c5486a79054 for packages/rex-codegen/src/engine.ts and 39fda22f93b90f54ee1eb92f00bace8bc4691b882dbe3d981b5ae6350dd3ba07 for packages/rex-codegen/src/loaders/openrpc.ts. If a hash differs, another change landed in that file: report it under `deviations`, and make this task's changes where the code now is.

   65f6e3d already holds the identity check, the startup check, the 500 ms stamp poll, the pre-run snapshots, the symlink missed-event case in "AC-4 reloads only for watched files whose size, mtime or content changed since they were loaded", the test "AC-4 reloads watched base Lua edited during startup", and AC-2's deadlines and slow reload. Keep all of them.

   **A later attempt** after this one starts from the task branch, which already holds the change. Skip instructions 3 to 6, except a control whose carry-over check (`## Verification posture`) fails. Go to instruction 7.
2. **One watch run at a time.** Never run two watch tests or verifies at the same time, yours or anyone's: they share the operating system's file-event service, and overlapping probes pushed the load to 36 and lost events. Before each run, record `uptime` and the `ps` line of `## Verification posture`. This task starts no Wrangler or workerd, and other sessions' idle Worker groups do not block it.
3. **AC-1's RED, test first, before any source edit.** Every verify is POSIX sh with no `|`; run it with `/bin/sh -c` from the task worktree's root.
   - In packages/rex-codegen/test/engine.e2e.test.ts, add `requireTool,` to the `./helpers.ts` import list, between `requireRexBin,` and `runCmd,`. Add this code, word for word, right after the test "AC-4 reloads watched base Lua edited during startup" and before the AC-5 test:

     ```ts
     const justTool = Bun.which("just");

     async function reloadsAfterFirstRead(
       kind: "config" | "module" | "justfile",
       from: string,
       to: string,
       mark: string,
     ) {
       const p = await project();
       const bundle = '[generates."actions.lua"]\npreset = "bundle"\n';
       const marker = join(p.dir, "edited.marker");
       const hook = join(p.dir, "edit-once.ts");
       let id = "file";
       let file = p.document;
       let inputs = input("file");
       if (kind === "module") {
         id = "counter";
         file = join(p.dir, "out/counter.openrpc.json");
         inputs = `[inputs.counter]\nloader = "module"\ncommand = ${q([requireTool("python3"), join(REPO_ROOT, "examples/python-module/module.py")])}\nmodule_config = { target = "out" }\n`;
       } else if (kind === "justfile") {
         id = "tasks";
         file = join(p.dir, "justfile");
         await Bun.write(file, Bun.file(join(PACKAGE_ROOT, "test/fixtures/justfile")));
         inputs = `[inputs.tasks]\nloader = "just"\ncommand = ${q(requireTool("just"))}\n`;
       }
       // The hook edits the input once, after the startup run has read it.
       await Bun.write(
         hook,
         `import { rename } from "node:fs/promises";
     if (!(await Bun.file(${q(marker)}).exists())) {
       const text = await Bun.file(${q(file)}).text();
       if (!text.includes(${q(from)})) process.exit(4);
       await Bun.write(${q(`${file}.next`)}, text.replaceAll(${q(from)}, ${q(to)}));
       await rename(${q(`${file}.next`)}, ${q(file)});
       await Bun.write(${q(marker)}, text);
     }
     `,
       );
       await Bun.write(
         p.config,
         `${inputs}${bundle}[hooks]\nafter_all_write = ${q([process.execPath, hook])}\n`,
       );
       const output = join(p.dir, "actions.lua");
       await using child = Bun.spawn(
         [process.execPath, cli, "generate", "--config", p.config, "--watch"],
         { stdout: "pipe", stderr: "pipe", timeout: 60_000, signal: AbortSignal.timeout(60_000) },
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
       await waitForEvents(events, 1);
       const original = await Bun.file(marker).text();
       const edited = original.replaceAll(from, to);
       expect(edited).not.toBe(original);
       expect(await Bun.file(file).text()).toBe(edited);
       expect(await Bun.file(output).text()).not.toContain(mark);
       await waitForEvents(events, 2);
       expect(events[1]?.inputs.map(({ id }) => id)).toEqual([id]);
       if (kind === "module") {
         // The rerun module writes its own document back, and the reload reads those bytes.
         expect(await Bun.file(file).text()).toBe(original);
         expect(await Bun.file(output).text()).not.toContain(mark);
       } else {
         expect(await Bun.file(file).text()).toBe(edited);
         expect(await Bun.file(output).text()).toContain(mark);
       }
       await Bun.sleep(1500);
       expect(events).toHaveLength(2);
       expect(events.map(({ pid }) => pid)).toEqual([child.pid, child.pid]);
       child.kill("SIGTERM");
       expect(await child.exited).toBe(0);
       await reading;
       expect(await stderr).toBe("");
       console.log(
         `RECEIPT watch consumed kind=${kind} PID=${child.pid} events=${q(events.map(({ inputs }) => inputs.map(({ id }) => id)))} SIGTERM exit 0`,
       );
     }

     test("AC-4 reloads a watched config input edited after its first read", async () => {
       await reloadsAfterFirstRead(
         "config",
         '"health"',
         '"checked_after_hook"',
         "file_checked_after_hook",
       );
     }, 70_000);

     test("AC-4 reloads a watched module input edited after its first read", async () => {
       await reloadsAfterFirstRead("module", '"counter_get"', '"counter_peek"', "counter_peek");
     }, 70_000);

     test.skipIf(luaToolSkip(justTool))(
       "AC-4 reloads a watched justfile input edited after its first read",
       async () => {
         await reloadsAfterFirstRead(
           "justfile",
           "show message:",
           "after_hook message:",
           "tasks_after_hook",
         );
       },
       70_000,
     );

     test("AC-4 reloads nothing for a watched input edited before its first read", async () => {
       const p = await project();
       const config =
         input("early", "openrpc-discover").replace('path = "client/doc.json"', "") +
         input("file") +
         '[generates."actions.lua"]\npreset = "bundle"\n';
       await Bun.write(p.config, config);
       await Bun.write(join(p.dir, "fixture-env.json"), q({ delay: 2 }));
       await using child = Bun.spawn(
         [process.execPath, cli, "generate", "--config", p.config, "--watch"],
         { stdout: "pipe", stderr: "pipe", timeout: 60_000, signal: AbortSignal.timeout(60_000) },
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
       await Bun.write(
         p.document,
         (await Bun.file(p.document).text()).replaceAll('"health"', '"checked_before_read"'),
       );
       await waitForEvents(events, 1);
       expect(events[0]?.inputs.map(({ id }) => id)).toEqual(["early", "file"]);
       expect(await Bun.file(join(p.dir, "actions.lua")).text()).toContain("file_checked_before_read");
       await Bun.sleep(3000);
       expect(events).toHaveLength(1);
       child.kill("SIGTERM");
       expect(await child.exited).toBe(0);
       await reading;
       expect(await stderr).toBe("");
       console.log(
         `RECEIPT watch consumed kind=before_read PID=${child.pid} events=${q(events.map(({ inputs }) => inputs.map(({ id }) => id)))} SIGTERM exit 0`,
       );
     }, 70_000);
     ```

     It reuses `project()`, `input()`, `q`, `cli`, `waitForEvents`, `EVENT_DEADLINE_MS`, `REPO_ROOT`, `PACKAGE_ROOT` and `luaToolSkip` from the same file. Each hook edits its input once, after the startup run read it and before watch mode's bookkeeping after the run. `edited.marker` holds the bytes the hook read. The module test runs the real Python counter module with `module_config.target = "out"`. On the reload, the module writes its own document back over the hook's edit, and the engine reads those bytes, so the document and the bundle end without counter_peek. The justfile test skips only where the repository's other just test skips (CI without just, with REQUIRE_REX unset); on this Mac it runs. The before-first-read test names its discover input `early` so that it loads before `file` (inputs load in sorted order). Its edit lands while early's 2 s discover holds startup, before the openrpc loader reads client/doc.json.
   - Run AC-1's verify once. On 65f6e3d's three source files, each of its five runs fails the module test (`Expected length: 2`, `Received length: 1`) and the before-first-read test (`Expected length: 1`, `Received length: 2`), and passes the other four (` 4 pass`, ` 2 fail`). It prints `IDENTITY-CHECK passed=0 of 5` and exits 1. Keep the log under `red/`.
   - Change nothing in TASK-03's AC-4 watch test, the identity test or the base Lua test. AC-2's proof and attempt 2's fixes stand.
   - You may commit the failing tests before the fix or together with it, but never send a commit with a failing test to review.
4. **The source change.** Keep each diff small. The planner's prototype, `.kb-inbox/90058f80-25e6-4d08-8260-5d9236fc6fe6/planner-probe/src.diff` (+54/-20 lines against 65f6e3d, with `test.diff` for the tests), follows these rules. Use it as a reference while it lasts; the driver may clear that folder.
   - **a. The rule.** Every watched input takes its identity from the bytes the run consumed (the table in `## Context`). A file the run reads itself keeps the SHA-256 of the bytes that read returned and the stamp of a `stat` taken just before the read. A justfile's identity is taken immediately before the engine starts the just loader. The config's stays immediately before `readGeneratorConfig`. A path no run code reads keeps attempt 2's rule. There is no post-run exception for a file a run reads: the old instruction 4b's "right after that run" is gone.
   - **b. engine.ts may make exactly these changes, and no other:**
     - Add one optional field to `RunOptions`: `onRead?: (path: string, info: BigIntStats | null, bytes: Uint8Array) => void`. `info` is `stat(path, { bigint: true })` taken just before the read, or `null` if that stat fails. `bytes` are the exact bytes read.
     - In `run()`, define one local reader. When `onRead` is set, it first stats the path, catching a failure as `null`. It then reads the path with `Bun.file(path).bytes()`, calls `onRead` with the absolute path, the stat and the bytes, and returns the bytes. When `onRead` is unset, it only reads.
     - Read base Lua in `render()` through that reader, decoded with `new TextDecoder().decode(...)`, in place of `Bun.file(job.baseLua).text()`. Read each module-returned document through it with `readOpenRpcFile(path, read)` in `loadModule`. Put the reader on the loader context as `read`, so that the openrpc loader reads config-declared documents through it.
     - For a `just` input, and only when `onRead` is set, read the justfile (`input.path ?? "justfile"`, resolved against the config folder) through the reader right before `loader.load(...)`, and ignore a failed read: `just` reports a missing justfile itself.
     - Nothing else. Add no export. Do not change `generate()`, which files are read or in what order, any error text, the summary, the written files, the hooks or the --check drift check. With `onRead` unset, as in generate and --check, the only difference is `Bun.file(p).bytes()` decoded by `TextDecoder` in place of `Bun.file(p).text()`. The planner probe showed that both return the same string (a UTF-8 byte-order mark dropped the same way, invalid bytes replaced the same way) and throw the same error for a missing file or a folder.
   - **c. loaders/openrpc.ts may make exactly these changes:** give `readOpenRpcFile` an optional second parameter, `read: (path: string) => Promise<Uint8Array>`, that defaults to `(file) => Bun.file(file).bytes()`, and decode its result with `new TextDecoder().decode(...)`. Type `openRpcLoader.load`'s context parameter as `LoaderContext & { read?: (path: string) => Promise<Uint8Array> }`, and pass `context.read` to `readOpenRpcFile`. Method parameters are bivariant in TypeScript, so registry.ts's `LoaderContext` stays as it is; `bun run typecheck` passed on the prototype. Add no export.
   - **d. watch.ts.** Pass `onRead` to every `generator.run`, at startup and on each reload. Collect what it reports into a map for that run: the stamp in `fileIdentity`'s format (`missing` when `info` is `null`) and the SHA-256 of the reported bytes. After the run and its `syncWatchers`, store that identity for every reported path that is a dependency. It replaces whatever the pre-run snapshot or the post-run `fileIdentity` stored. The prototype does this in one helper, `consumingRun`, which startup and `processChanges` both call. Keep everything else from 65f6e3d: the check in `processChanges`, the startup check, the 500 ms stamp poll and its `ponytail:` comment, the pre-run snapshots, one node:fs watch per folder, the debounce, the summary line, one PID, SIGINT and SIGTERM handling, and `reportError`.
   - **e.** The source changes use only `node:fs`, `node:fs/promises`, `node:crypto` and `node:path`. Add no export, configuration key or dependency, and change no other file.
5. **AC-2 stays as 65f6e3d has it.** `EVENT_DEADLINE_MS` is 15_000, and TASK-03's test keeps its slow reload and its caps. The identity test keeps its child cap of 80_000 and test cap of 90_000. Do not change them. The new tests follow the same rule: a child cap of 60_000 covers two 15 s waits and the 1.5 s quiet window (for the before-first-read test, the discover.jsonl wait, one summary wait and 3 s), and a test cap of 70_000 covers its child.
6. **Controls, on the committed candidate, one at a time.** Each runs the named tests once, `bun test packages/rex-codegen/test/engine.e2e.test.ts -t "<name>"`, in the working tree. Afterwards, restore the file with `git checkout HEAD -- <file>` and confirm that `git status --porcelain` prints nothing. Never commit a control. Keep each log under `controls/`.
   - **Control A, no content hash.** Make the identity comparison ignore the hash, so only the stamps are compared. Run "AC-4 reloads only for watched files". It fails in `waitForEvents` with `Expected length: 2` and `Received length: 1`: the content-only change made during startup is dropped as unchanged.
   - **Control B, no stamp poll.** Never start the poll. Run "AC-4 reloads only for watched files". It fails in `waitForEvents` with `Expected length: 3` and `Received length: 2`: the symlink target replaced by an atomic rename in an unwatched folder sends no event.
   - **Control C, the old deadlines.** Put back 3000, 8000 and 20000 in the test, and keep the slow-reload step. Run "AC-4 watches only affected inputs". It fails in `waitForEvents` with `Expected length: 3` and `Received length: 2`: the 4 s reload outlasts the 3000 ms wait.
   - **Control D, identities after the run.** In watch.ts, right after the consumed identities are stored, add `for (const path of dependencies.keys()) identities.set(path, await fileIdentity(path));`. Run "AC-4 reloads". The identity, base Lua, config, module and justfile tests each fail with `Expected length: 2` and `Received length: 1`, and the before-first-read test passes (` 1 pass`, ` 5 fail`): every hook edit is recorded as loaded.
   - **Control E, the openrpc loader ignores the reader.** In loaders/openrpc.ts, call `readOpenRpcFile(path)` without `context.read`. Run "AC-4 reloads". Only the before-first-read test fails, with `Expected length: 1` and `Received length: 2` (` 5 pass`, ` 1 fail`): the config-declared document keeps its pre-run snapshot.
7. **GREEN, last, on the commit sent to review.** Run it after the driver's trunk merge, on the clean commit that goes to review, with no other watch run active. Run AC-1's verify, then AC-2's. They print `IDENTITY-CHECK passed=5 of 5` and `DEADLINE-CHECK passed=5 of 5`, and each exits 0. If one fails, read the first failing line:
   - A summary line for a file nobody changed, an extra line, or a line naming the wrong inputs is a defect in this task. Fix it.
   - A wait that ran out at 15 s is also a defect if the change was on disk, because the poll checks every 500 ms. Check this with `stat` before you call it host load. Record the run's `uptime` and `ps` lines under `findings`. If the load average was above 40, wait until it is lower, run that verify once more, and attach both logs.
   - Never raise a deadline past this contract, retry inside a test, filter or skip.
8. **Root run.** Run the root run of `## Verification posture` once on the same clean commit as the GREEN, and attach its log.
9. **Boundaries.** Change only the four files in `> Files:`. registry.ts, config.ts, cli.ts and every other loader stay as they are. Add no dependency. Do not edit docs, SPRINT.md, any task file, or TASK-08's or TASK-16's files. Do not run the full live receipt. Rex stays exactly rex 1.0.1 and just stays 1.59.0: do not install or update them.

## Reading list

1. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-17/cycle-2.verdict.json` (F-TASK-17-3 and F-TASK-17-4) and `cycle-1.verdict.json` (F-TASK-17-1 and F-TASK-17-2); `TASK-17/evidence/reviewer-cycle-2-r0/dynamic-module-startup.log`, the reviewer's run of the real Python counter module.
2. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/owner-answers/toolu_011MF1WKw4w7h9TqrjLukHeW-q0.json`, `owner-amendments/q-01-16-items.json` and `owner-amendments/q-01-16-decision-0.json`: the owner's answer and the decision behind this task.
3. TASK-03.md: AC-4 and its test criterion. This task keeps both.
4. packages/rex-codegen/src/watch.ts [PRIMARY], all 233 lines at 65f6e3d.
5. packages/rex-codegen/src/engine.ts [PRIMARY]: `RunOptions` (lines 40-46), `loadModule` (54-170, the document read at 122), `render` (206-285, base Lua at 256), and `run` (287-419: the loader context at 302, the default justfile at 306, the loader call at 321, the hooks at 398-404).
6. packages/rex-codegen/src/loaders/openrpc.ts [PRIMARY], all 53 lines; packages/rex-codegen/src/registry.ts lines 6-15 (`LoaderContext` and `SpecLoader`, read only).
7. packages/rex-codegen/src/loaders/just.ts lines 219-233: the just loader runs `just --version`, then `just --justfile <path> --dump`.
8. examples/python-module/module.py `main()` (from line 255): in generate mode it writes back any output whose bytes or mode differ.
9. packages/rex-codegen/test/engine.e2e.test.ts at 65f6e3d: `project()` (from line 33), `input()` (from line 78), `EVENT_DEADLINE_MS` and `waitForEvents` (990-996) and the three AC-4 watch tests (998-1202). packages/rex-codegen/test/helpers.ts: `luaToolSkip` (line 13), `makeShortTempDir` (line 79) and `requireTool` (line 409). packages/rex-codegen/test/fixtures/justfile. packages/rex-codegen/test/inputs.e2e.test.ts lines 241-262, the just test's skip rule.
10. packages/rex-codegen/src/config.ts lines 215-220 (`[watch]` paths and `debounce_ms`, default 75) and 261-265 (`inputWatchPaths`).
11. AGENTS.md (root): `## Verification gates`.
12. This task's `## Planner probe`.

## Coding standards

- Minimum diff: engine.ts and loaders/openrpc.ts make only instruction 4b's and 4c's changes. watch.ts gains the record of what each run read. The test file gains the `requireTool` import, the helper, its three tests and the before-first-read test.
- Real services only: a real CLI child process, real files, Bun's real node:fs watch, real `utimes`, symlinks, renames and hook subprocesses, the real Python counter module and the real just. No mocked filesystem, watcher, timer or process, and no fake clock.
- Every new test name starts with "AC-4 reloads", so that AC-1's verify (`-t "AC-4 reloads"`) and TASK-03's (`-t "AC-4"`) run it.
- One `ponytail:` comment on the poll names its ceiling (kept from 65f6e3d). Other comments say why, in a line.
- Biome 2.6.9 clean (`bun run lint`) and `bun run typecheck` clean.

## Planner probe

### ask-48 probe, on 65f6e3d

Probed 2026-12-06 from 16:29 to 16:48 on this Mac (macOS, APFS, Bun 1.4.2, just 1.59.0, Python 3.15.0, rex 1.0.1), in a `git clone --shared` of 65f6e3d in the planner's scratch folder, never in the trunk or the task worktree. The load average was 6 to 20. Diffs, scripts and logs are in `.kb-inbox/90058f80-25e6-4d08-8260-5d9236fc6fe6/planner-probe/` (gitignored; the driver may clear it, so the numbers below are the record).

1. **Reading the bytes once changes no output.** For a file with a UTF-8 byte-order mark, one with invalid UTF-8, a plain one and an empty one, `new TextDecoder().decode(await Bun.file(p).bytes())` equals `await Bun.file(p).text()`. For a missing file and for a folder, both throw the same error (`ENOENT: no such file or directory, open '<path>'`; `EISDIR`, `Directories cannot be read like files`) (`decode.ts`, `err.ts`).
2. **The RED.** On 65f6e3d's three source files with the new tests, `bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-4 reloads"` passed the identity, base Lua, config and justfile tests. It failed the module test with `Expected length: 2` and `Received length: 1`, which reproduces F-TASK-17-4, and the before-first-read test with `Expected length: 1` and `Received length: 2` (` 4 pass`, ` 2 fail`; `logs/red-new-tests-on-65f6e3d.log`). The config, base Lua and justfile tests pass there because attempt 2 snapshots those paths before the run; control D shows that each of them catches an identity taken after the run.
3. **The prototype** (`src.diff`, +54/-20 lines; `test.diff`). AC-1's verify printed `IDENTITY-CHECK passed=5 of 5`, at 18 to 20 s per run (`logs/ac1-green-proto.log`). AC-2's verify printed `DEADLINE-CHECK passed=5 of 5` (`logs/ac2-green-proto.log`). The root run, with inputs.e2e.test.ts added, passed 31 of 31 with no skip in 64.7 s (`logs/root-proto.log`). Biome and `bun run typecheck` were clean, so the openrpc loader's wider context type needs no registry.ts change.
4. **Controls on the prototype.** A failed the identity test with `Expected length: 2` (`logs/control-a.log`), and B with `Expected length: 3` (`logs/control-b.log`). D failed the identity, base Lua, config, module and justfile tests with `Expected length: 2`, and passed the before-first-read test (` 1 pass`, ` 5 fail`; `logs/control-d.log`). E failed only the before-first-read test, with `Expected length: 1` and `Received length: 2` (` 5 pass`, ` 1 fail`; `logs/control-e.log`).
5. **What ran on which commit.** Item 3, and controls A and B of item 4, ran on the prototype before its last edit, which raised the before-first-read test's own cap from 60_000 to 70_000 ms; controls D and E and one more run of that test (` 1 pass`) ran after it. The verify string passes `/bin/sh -n` and holds no `|`. The prototype is not committed anywhere; the implementer writes the change test-first.

### ask-47 probe, on the trunk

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
- **2026-12-06, ask-48 (refine), from the attempts_due decision `attempts_due:TASK-17:start`** (attempts: implementer 12149a8e-e236-4c2a-aed0-999f6637a050, and review cycles 1 and 2 at be36f19 and 65f6e3d) and its triage verdict (route `contract`, target `TASK-17 AC-1 and guardrails.write_allowed`). **Refine, not split:** AC-2 passed, but AC-1 could not be met as written, and no landed seam would carry it alone. The contract had three faults. Its hard-link case sent a watch event on this Mac, which contradicted its own poll-off control B. Its instruction 4b took a run-added file's identity after the run, which contradicted AC-1's own rule. And recording a module-returned document's identity where its bytes are read needs engine.ts, which no task owned. Changes:
  - AC-1, its scenario and its contract block. The hard-link write is replaced by attempt 2's drained symlink, whose target an atomic rename replaces in an unwatched folder (control B failed 5 of 5 on it). AC-1 now states once that every watched input takes its identity from the bytes the run consumed: config-declared OpenRPC documents, module-returned OpenRPC documents and base Lua from the read itself, a justfile immediately before `just` reads it, and the config immediately before `readGeneratorConfig`. It requires one real-CLI regression per kind that edits the input after its first read and expects exactly one reload carrying the bytes then on disk: config, module (the real Python counter module, as the reviewer reproduced F-TASK-17-4), base Lua (attempt 2's test) and justfile. It adds one test that tells the consumed bytes apart from a pre-run snapshot: an edit made before the first read brings no reload (control E). The verify runs all six AC-4 reload tests 5 times. No assertion is lowered: the identity test keeps its three summary lines and its 3 s quiet window.
  - A new fixture, `cycle-2` (65f6e3d). The next attempt starts from the task branch, which holds the fixes for F-TASK-17-1 and F-TASK-17-2.
  - The old instruction 4b's post-run rule is dropped. Instruction 4 now says exactly what engine.ts and loaders/openrpc.ts may change, and that generate and --check output must not change; the root run adds inputs.e2e.test.ts to guard that.
  - `guardrails.write_allowed` and `> Files:` add packages/rex-codegen/src/engine.ts and packages/rex-codegen/src/loaders/openrpc.ts. No other task owns them, and the probe's control E shows that the loader change is needed.
  - Unchanged: AC-2, its verify and its scenario; the dependencies (none); the AGENT line; the rule that the GREEN runs on the exact clean commit sent to review, five runs per criterion.


## Handoff

```json
{
  "task": "TASK-17",
  "commit_sha": "fc7d0eabc8dbf0a22ac73d7d1d07b24bc9d22588",
  "done": "Implemented consumed-bytes input identity tracking for --watch on commit fc7d0eabc8dbf0a22ac73d7d1d07b24bc9d22588 across the four write-allowed paths (packages/rex-codegen/src/engine.ts, packages/rex-codegen/src/loaders/openrpc.ts, packages/rex-codegen/src/watch.ts, and packages/rex-codegen/test/engine.e2e.test.ts), passing AC-1 5 of 5, AC-2 5 of 5, and negative controls A through E with F-TASK-17-1..4 fixed. In cycle 4 to address F-TASK-17-5, collected equivalent quiet-host root verification receipts on both the unchanged clean candidate fc7d0eabc8dbf0a22ac73d7d1d07b24bc9d22588 (implementer-cycle-4/green/root-run.log: load 11.84, 31 pass, 0 fail, 0 skip in 64.95 s) and an isolated scratch clone of trunk 5b92fcfac22b4576bb689af8326952936be217dd (implementer-cycle-4/baseline/trunk-root-run.log: load 10.89, 25 pass, 0 fail, 0 skip in 45.94 s), plus a side-by-side timing and byte-equality probe across both failure points (implementer-cycle-4/baseline/failure-points-comparison.log: load 9.80). Generated outputs are byte-for-byte identical between trunk and candidate for both cases; in inputs.e2e.test.ts:298, just creates the started marker in 29-31 ms on trunk and 35-43 ms on candidate (well before Rex's 500 ms timeout); and in engine.e2e.test.ts:685,692, the three conformance-running --check phases consume 94.5% of total time on trunk (7561/8004 ms) and 94.2% on candidate (7313/7766 ms), with candidate slightly faster than trunk in both the probe and combined root runs, confirming that cycle-3 attempt 1's load-25.62 failure was transient host contention rather than a candidate regression.",
  "deviations": [],
  "concerns": [
    "Pre-existing tests outside TASK-17's scope have tight host-load headroom: packages/rex-codegen/test/inputs.e2e.test.ts:250 gives just_slow a 500 ms timeout before checking the started marker at line 298, and packages/rex-codegen/test/engine.e2e.test.ts:692 caps AC-3 at 30000 ms despite three conformance --check passes (~108 direct / ~215 nested Bun launches) that scale past 30 s when host load spikes above 20."
  ],
  "findings": [
    "In packages/rex-codegen/src/watch.ts:190-192, recording only the first read per path within a single generator.run() (!consumed.has(path)) guarantees that if a shared input is edited between two consumers in the same run, watch mode reloads once to converge both outputs instead of hiding the stale first consumer.",
    "At host load 25.62 in cycle-3 attempt 1 (implementer-cycle-3/green/root-run-attempt-1.log:2,90,305-306), unrelated background bfs/du/grep CPU and I/O contention caused inputs.e2e.test.ts:298 and engine.e2e.test.ts:685,692 to time out while all seven AC-4 watch tests passed; at quiet host load, the same combined command passed 31/31 on candidate fc7d0eabc8dbf0a22ac73d7d1d07b24bc9d22588 twice (implementer-cycle-3/green/root-run.log:317-321 at load 18.39 and implementer-cycle-4/green/root-run.log:310-314 at load 11.84) and 25/25 on trunk 5b92fcfac22b4576bb689af8326952936be217dd (implementer-cycle-4/baseline/trunk-root-run.log:303-307 at load 10.89).",
    "Side-by-side measurement on trunk 5b92fcf vs candidate fc7d0eabc (implementer-cycle-4/baseline/failure-points-comparison.log:5-6,14-81,86-154) shows zero diff in loaders/just.ts, plugins/, conformance.ts, and inputs.e2e.test.ts, byte-identical normalized actions.lua for both tests (sha256 4573130e... for just and 0a79a6c1... for AC-3), just_slow creating started in 29-31 ms (trunk) vs 35-43 ms (candidate) before Rex's 500 ms timeout (returning unknown_outcome/timeout at 2521-2531 ms), and AC-3 spending 94.5% trunk (3465+2751+1345=7561 of 8004 ms) and 94.2% candidate (2448+3151+1714=7313 of 7766 ms) in the three conformance-running --check phases (2_check_clean, 3_check_lua_drift, 5_check_bad_discover)."
  ],
  "scope_impact": [],
  "feedback": []
}
```
