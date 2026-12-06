# TASK-16: Merge local main into the sprint branch, keep both sides in cli.ts, index.ts and lua-generator.ts, and prove the merge with the full live receipt

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: integration
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: none (every earlier task has landed except the docs task in flight, whose files do not overlap this task's)
> Files: packages/action-network-client-generator/src/cli.ts, packages/action-network-client-generator/src/index.ts, packages/action-network-client-generator/src/lua-generator.ts, packages/action-network-client-generator/test/builder.characterization.test.ts
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts; the merge of local main the owner approved under q-01-15, ask-44; revised under ask-46 after main moved)

## Context

**Why this task exists.** Local main holds commits that the sprint branch (the trunk, `improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust`) lacks: 64 at planning on 2026-12-06, with main at 86be4a5. They come in two groups:

- **The previous sprint, up to ed14ff6 (61 commits).** This is the tail of imp-clever-girl-action-generator-1796058640 and its clean-code-plan units U1 to U7. 9f1dc91 adds the Kamino Rex module: `buildRexModule` in src/rex-module.ts, a `module` command in src/cli.ts, its exports in src/index.ts, and a module mode in src/lua-generator.ts. 0b3902f and b21ccc9 harden it. U1 to U7 split helpers out of existing files (src/rex-action-name.ts, src/json-schema.ts, src/shared.ts, src/destination-url.ts, src/client-transport.ts, test/e2e-helpers.ts), add ten characterization test files, src/AGENTS.md, test/AGENTS.md and docs/code-quality/.
- **`--forward-env`, v0.3.0 (3 commits).** e6dd073, 0b502f7 and the merge 86be4a5 landed on 2026-12-06 between 11:06 and 11:17 -0700, in 11 files under packages/action-network-client-generator/. They add a repeatable `--forward-env <NAME>` flag to the `module` command in src/cli.ts, the forwarding Lua in src/lua-generator.ts, `forwardEnv` in src/rex-module.ts, one export in src/config.ts, and tests in test/rex-module.test.ts, test/rex-module.characterization.test.ts and test/lua-generator.characterization.test.ts.

This sprint changed three of the same files: 7693aba (the generic JSON-RPC CLI runtime: the `module-run` command, its exports and lua-generator.ts's @deprecated tags), 5c0e9e4 (the explicit trpcOpenApi option on `emit-openrpc`) and a18d078 (OpenRPC 1.4.1 from OpenAPI and tRPC: the `emit-openrpc` command and its exports).

The owner chose to merge main into the sprint branch now: q-01-15, "Add the merge task (Recommended)", answered 2026-12-06T17:34:29Z (amendment `aba7699d43da93de61249d698241f142da44c51bbb2c8744d876b5ea8f7009ca`, item 0; ask ask-44, kind add). Then the end-of-sprint cleanup, the adversarial review and the human test check what main will hold. Every gate step now runs on top of this task. The owner pushes straight to main, and main is under active development. So this task merges whatever main's tip is when the driver starts the merge, and merges again if main moves before review.

**Where the branch stands.** Cycle 1 already merged main once. The task branch, `kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-16`, holds two commits on top of the trunk:

- **394330a**, the merge of main at ed14ff6. It resolved cli.ts, index.ts and lua-generator.ts by keeping both sides.
- **4fa57ad**, which adds the trunk's two compile flags to main's builder characterization test.

On 4fa57ad, AC-2 passed (57 pass, the 16 names then listed) and so did the four root gates. Then main moved to 86be4a5, so main was no longer in HEAD's history, and AC-1 and AC-3 failed closed. That is cycle 1's blocked report.

**How the work divides.** You never run `git merge`. Before dispatch, the driver starts `git merge --no-ff main` again on the task branch, with main's tip at that moment: 86be4a5, or later if the owner pushed again. At 86be4a5, git stops with one file unmerged:

- **src/cli.ts**, one 11-line hunk in the `USAGE` array. Main split the `module` usage line in two to add `[--forward-env <NAME> ...]`. This sprint added the `emit-openrpc` and `module-run` lines after the old line.

The other 10 files merge cleanly. Both sides changed two of them since ed14ff6: the package README.md and src/lua-generator.ts. You resolve cli.ts, stage it, and conclude the merge with `git commit` (never `--no-verify`). The rest of main's tree arrives through the merge commit itself and is not this task's writing.

**What the second merge breaks.** Nothing outside cli.ts. Main has not changed test/builder.characterization.test.ts or src/index.ts since ed14ff6, so 4fa57ad's four added lines and 394330a's index.ts stay as they are. On the resolved tree, the 2026-12-06 probe passed lint, typecheck, the workflow check and the six AC-2 files with 79 tests (`## Planner probe`, probe 2).

**If main moves again.** Each move is one more merge of main. Never rebase, and never redo an earlier merge.

- **Before your GREEN:** AC-1 prints `main_ancestor=1`. Report blocked (agent instruction 8). The driver merges main's new tip as a further merge commit, and the next attempt concludes it.
- **After your GREEN, before review:** the driver runs `git merge-base --is-ancestor main <candidate>` before it sends the candidate to review. If main moved, the driver merges main again and re-dispatches. The next attempt concludes that merge, then runs the GREEN again on the new exact clean commit (`## Verification posture`). This is TASK-15's ask-43 rule: a GREEN counts only on the commit sent to review.

AC-1 checks every merge on the branch, one at a time. So it holds for one merge of main or for several.

**Three commands and a flag.** Main's `module` command builds a Kamino Rex module folder from configs, and `--forward-env` is one of its flags. This sprint's `module-run` command answers one clever-girl-module/v1 request on stdin. They are different commands. The merged cli.ts keeps both, with `generate` and `emit-openrpc`.

**TASK-08 may run beside this task.** ask-45 replanned it. Its files are docs and packages/rex-codegen/test/docs.test.ts. This task does not touch them, and main touches none of them. If TASK-08 lands first, the driver merges the trunk into this task's branch, and the full receipt (AC-3) runs TASK-08's docs test on the merged tree.

**One live run at a time.** AC-3's GREEN starts Wrangler and workerd. It runs alone, never beside another Wrangler or Worker run, yours or anyone's (agent instruction 2).

**Write paths, and why:**

| File | Why |
|---|---|
| packages/action-network-client-generator/src/cli.ts | Unmerged after the driver's second merge (one hunk at 86be4a5). Main added the `module` command and then its `--forward-env` flag; this sprint added `emit-openrpc` and `module-run`. 394330a joined the sides up to ed14ff6. |
| packages/action-network-client-generator/src/index.ts | Resolved in 394330a: main's rex-module.ts exports beside this sprint's network-module.ts and openrpc-emitter.ts exports. Main has not changed it since ed14ff6, so the second merge leaves it as it is. |
| packages/action-network-client-generator/src/lua-generator.ts | Resolved in 394330a: main's `GenerateLuaModuleOptions` beside this sprint's @deprecated tags. Main's `--forward-env` Lua (+127/-9 since ed14ff6) merges cleanly in the second merge, and AC-2 proves both sides survive. |
| packages/action-network-client-generator/test/builder.characterization.test.ts | Never unmerged, but the first merge broke it: main's pinned argv lacks this sprint's two compile flags. 4fa57ad adds four lines and removes none. Main has not changed it since. |

No other file is yours to change. For the pinned decisions D1-D19, read the binding scope named on the `> Scope:` line. That contract is binding.

## Acceptance Criteria

- [ ] AC-1: Every merge of local main into the task branch is complete, the last one is of main's tip, and everything git merged on its own is unchanged. On the clean candidate, `git merge-base --is-ancestor main HEAD` and `git merge-base --is-ancestor improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust HEAD` both exit 0, `git diff --name-only --diff-filter=U` and `git status --porcelain` print nothing, and no tracked file at HEAD has a line that starts with `<<<<<<< ` or `>>>>>>> ` or is exactly `=======`. The verify walks the task's own commits, `git rev-list --first-parent improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust..HEAD`. Every merge among them has a second parent that is a main commit or a trunk commit, and the newest merge of a main commit has main's tip at review as its second parent. Each commit is checked against its own parents. In a merge commit, every file that differs from the merge base of its two parents, other than the four write paths, is exactly one of three things: the second parent's version, when only that side changed it since the merge base; the first parent's version, when only that side changed it; or git's clean three-way merge of both, when both changed it (`git merge-file -p` of the first parent's, the base's and the second parent's copies exits 0 and equals the merge commit's bytes; on 2026-12-06 those were bun.lock, packages/action-network-client-generator/README.md and src/builder.ts in the merge of ed14ff6, and README.md in the merge of 86be4a5). A commit that is not a merge changes no file outside the four write paths. Stop rule: this criterion proves the merges happened and that git's own result outside the write paths was not touched. It says nothing about the four write paths, which AC-2 and AC-3 prove, or about the quality of either side's code, which each side's own review already settled. A finding about those is not a finding against this criterion.
- [ ] AC-2: Both sides' behavior is kept in the four write paths. With REQUIRE_REX=1, six test files run on the candidate and every test in them passes. Main's side (the Kamino Rex module and action-limit tests, the characterization tests that pin lua-generator.ts and builder.ts, and the `--forward-env` flag of the `module` command with its Lua, v0.3.0): rex-module.test.ts “Rex module AC-27: builds manifest, Lua, and minified bundle from three configs via CLI and API”; rex-module.test.ts “Rex module AC-27: refuses all invalid inputs, caps, and stale module files without writing”; rex-module.test.ts “Rex module AC-28: loads and runs in pinned Rex with Kamino module layout and environment isolation”; rex-module.test.ts “Rex module AC-29: builds byte-identical outputs across folders and detects drift with --check”; rex-module.characterization.test.ts “action count cap allows 128 actions, refuses 129, allows 129 with one exclude, and checks unknown exclude before count cap”; rex-module.characterization.test.ts “action name length allows 64 characters and refuses 65 characters with invalid_action_name”; lua-generator.characterization.test.ts “pins whole multi-target Lua output across all three prefix fallbacks and timeouts and passes luac -p”; lua-generator.characterization.test.ts “pins exact messages for all six refusals”; builder.characterization.test.ts “resolveCompileArgs returns exact argv without and with target”; rex-module.test.ts “Rex module forward-env: a forwarded name Rex holds reaches the helper, and a forwarded name Rex lacks answers config_refused”; rex-module.test.ts “Rex module forward-env: a name Rex holds but the module does not forward never reaches the helper”; rex-module.characterization.test.ts “forwardEnv refusals identify the entry by position through the API and the CLI, and write nothing”; rex-module.characterization.test.ts “forwardEnv does not count a ref that only an excluded operation reads”; lua-generator.characterization.test.ts “pins the call-time env function, the forwarding helper and the action call for one target”; lua-generator.characterization.test.ts “forwards each name only to the target whose own config references it”; lua-generator.characterization.test.ts “leaves module Lua byte-identical when no variable is forwarded”; lua-generator.characterization.test.ts “refuses malformed, duplicate and unreferenced forwarded names by position”; lua-generator.characterization.test.ts “never echoes a value that looks like a credential (P-1), even when it passes the name pattern”. This sprint's side (the CLI runtime behind `module-run`, the OpenRPC `emit-openrpc` command, the trpcOpenApi option, index.ts's exports and lua-generator.ts's @deprecated tags): network-module.test.ts “AC-1: unbundled and bundled module-run emit valid clever-girl-module/v1 responses, check mode detects drift without writing, and compile runs only on release+compile”; network-module.test.ts “AC-2: cli/index.ts inlines jsonrpc-cli.ts with only node:* imports, passes Biome 2.6.9, runs rpc.discover and compiles in an isolated empty temp dir”; network-module.test.ts “AC-8: buildClient (writeLua defaults true) keeps working, lua-generator is @deprecated, src/*.ts has no service-specific strings, and README documents rex-codegen module usage”; openrpc-emitter.test.ts “emit-openrpc CLI and emitOpenRpc() produce byte-identical goldens on two runs matching openrpc/fixtures/{identity,hono,trpc-router}.openrpc.json and pass T1 reader + negative cases”; openrpc-emitter.test.ts “trpc mode keeps every .meta() field and Zod bound on the Agent-Content-shaped router, and openapi mode unwraps @trpc/openapi 3.1.1 documents while refusing missing summary/description”; openrpc-emitter.test.ts “all three committed openrpc/fixtures goldens pass openrpc-linter validate & lint (0 diagnostics) + T1 reader; index.ts retains all prior exports and grows; new/edited src/*.ts contain no forbidden service strings”; openrpc-emitter.test.ts “TASK-09 AC-2: trpcOpenApi translation strips repeated reserved headers before duplicate check”. The verify reads Bun's JUnit report and requires each of these 25 tests as its own passing test case. The candidate's test/builder.characterization.test.ts differs from main's by exactly four added lines and no removed line: `"--no-compile-autoload-dotenv",` and `"--no-compile-autoload-bunfig",` after `"--compile",` in each of the two argv arrays the resolveCompileArgs test pins. Those are the two flags this sprint's 7693aba added to resolveCompileArgs in src/builder.ts, which git merged cleanly; main's test pinned the argv from before them, and this sprint's network-module.test.ts (lines 424-425 and 900-901) requires them. No test, test name or assertion of either side is removed, skipped, filtered or loosened. Stop rule: this criterion proves that neither side's feature was dropped in the resolution. It promises nothing about refactors that would join the two sides (for example one stdin reader for `module` and `module-run`), which belong to the end-of-sprint cleanup. A finding that asks for such a refactor is not a finding against this criterion.
- [ ] AC-3: The merged branch passes the root gates and the full receipt against live Rex and Home One, on the exact clean commit sent to review. The verify runs `bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck` and `bash scripts/check-workflows.sh`, which all exit 0. It then requires a clean tree and main in HEAD's history, and runs `REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test`, which exits 0 with no skipped test. At least 4 of the receipt's lines are `RECEIPT Home One Identity copy` lines (live AC-2 conformance, AC-4, AC-5 and AC-6 from TASK-07), and every one names e36fc5d24ba52e500e6c9ac17d1a642366bb8d42, TASK-15's pin. The GREEN log records the commit sent to review as its `git rev-parse HEAD`, with an empty `git status --porcelain`, as TASK-15's ask-43 rule requires: a GREEN from any other commit does not count, even when it holds the same tree. Stop rule: this criterion runs the sprint's existing proof on the merged tree. It adds no test, and promises nothing about how long the suite takes, about Home One's own tests beyond TASK-07's receipt, or about the end-of-sprint cleanup, adversarial review and human test, which run after this task lands. A finding about any of these is not a finding against this criterion.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | Main and the trunk are in HEAD's history, nothing is unmerged or dirty, no conflict marker is left, the newest merge of main is of main's tip, every merge's files outside the four write paths are one parent's copy or git's clean merge of both, and no other commit touches them. | AC-1 | `T=improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust; d=$(mktemp -d) && M=$(git rev-parse main) && { git merge-base --is-ancestor main HEAD; ma=$?; git merge-base --is-ancestor "$T" HEAD; ta=$?; u=$(git diff --name-only --diff-filter=U); git status --porcelain >"$d/status"; dirty=$(grep -c '' "$d/status"); git grep -n -e '^<<<<<<< ' -e '^>>>>>>> ' -e '^=======$' HEAD -- . >"$d/markers"; mk=$(grep -c '' "$d/markers"); cat "$d/markers"; git rev-list --first-parent "$T..HEAD" >"$d/chain"; merges=0; other=0; last=none; bad=0; while read -r c; do p1=$(git rev-parse "$c^1"); p2=$(git rev-parse -q --verify "$c^2"); kind=commit; if [ -n "$p2" ]; then merges=$((merges+1)); if git merge-base --is-ancestor "$p2" "$M"; then kind=main; if [ "$last" = none ]; then last=$p2; fi; elif git merge-base --is-ancestor "$p2" "$T"; then kind=trunk; else kind=OTHER; other=$((other+1)); fi; B=$(git merge-base "$p1" "$p2"); git diff --name-only "$B" "$p1" >"$d/first"; git diff --name-only "$B" "$p2" >"$d/second"; git diff --name-only "$B" "$c" >"$d/all"; else git diff --name-only "$p1" "$c" >"$d/all"; fi; echo "COMMIT $c parent1=$p1 parent2=${p2:-none} kind=$kind"; while read -r f; do case "$f" in packages/action-network-client-generator/src/cli.ts) continue;; packages/action-network-client-generator/src/index.ts) continue;; packages/action-network-client-generator/src/lua-generator.ts) continue;; packages/action-network-client-generator/test/builder.characterization.test.ts) continue;; esac; how=MISMATCH; if [ -n "$p2" ]; then if grep -qxF "$f" "$d/first" && grep -qxF "$f" "$d/second"; then git show "$p1:$f" >"$d/o" && git show "$B:$f" >"$d/b" && git show "$p2:$f" >"$d/m" && git merge-file -p "$d/o" "$d/b" "$d/m" >"$d/x" && git show "$c:$f" >"$d/h" && cmp -s "$d/x" "$d/h" && how=both; elif grep -qxF "$f" "$d/second"; then [ "$(git rev-parse -q --verify "$c:$f")" = "$(git rev-parse -q --verify "$p2:$f")" ] && how=$kind; elif grep -qxF "$f" "$d/first"; then [ "$(git rev-parse -q --verify "$c:$f")" = "$(git rev-parse -q --verify "$p1:$f")" ] && how=first; fi; fi; echo "PROVENANCE $c $how $f"; if [ "$how" = MISMATCH ]; then bad=$((bad+1)); fi; done <"$d/all"; done <"$d/chain"; set -- $u; echo "MERGE-CHECK head=$(git rev-parse HEAD) main=$M trunk=$(git rev-parse "$T") last_main_merged=$last main_ancestor=$ma trunk_ancestor=$ta unmerged=$# dirty=$dirty markers=$mk merges=$merges other=$other mismatches=$bad"; [ "$ma" -eq 0 ] && [ "$ta" -eq 0 ] && [ "$#" -eq 0 ] && [ "$dirty" -eq 0 ] && [ "$mk" -eq 0 ] && [ "$other" -eq 0 ] && [ "$last" = "$M" ] && [ "$bad" -eq 0 ]; }` | [ ] TRUE [ ] FALSE |
| 2 | Every test in the six covering files passes, the 25 named tests from both sides pass, and main's builder test differs only by the trunk's two flags. | AC-2 | `d=$(mktemp -d) && P=packages/action-network-client-generator/test && { REQUIRE_REX=1 REX_AUTOSTART=0 bun test $P/rex-module.test.ts $P/rex-module.characterization.test.ts $P/lua-generator.characterization.test.ts $P/builder.characterization.test.ts $P/network-module.test.ts $P/openrpc-emitter.test.ts --reporter=junit --reporter-outfile="$d/junit.xml" >"$d/tests.log" 2>&1; s=$?; cat "$d/tests.log"; miss=0; for n in "Rex module AC-27: builds manifest, Lua, and minified bundle from three configs via CLI and API" "Rex module AC-27: refuses all invalid inputs, caps, and stale module files without writing" "Rex module AC-28: loads and runs in pinned Rex with Kamino module layout and environment isolation" "Rex module AC-29: builds byte-identical outputs across folders and detects drift with --check" "action count cap allows 128 actions, refuses 129, allows 129 with one exclude, and checks unknown exclude before count cap" "action name length allows 64 characters and refuses 65 characters with invalid_action_name" "pins whole multi-target Lua output across all three prefix fallbacks and timeouts and passes luac -p" "pins exact messages for all six refusals" "resolveCompileArgs returns exact argv without and with target" "Rex module forward-env: a forwarded name Rex holds reaches the helper, and a forwarded name Rex lacks answers config_refused" "Rex module forward-env: a name Rex holds but the module does not forward never reaches the helper" "forwardEnv refusals identify the entry by position through the API and the CLI, and write nothing" "forwardEnv does not count a ref that only an excluded operation reads" "pins the call-time env function, the forwarding helper and the action call for one target" "forwards each name only to the target whose own config references it" "leaves module Lua byte-identical when no variable is forwarded" "refuses malformed, duplicate and unreferenced forwarded names by position" "never echoes a value that looks like a credential" "AC-1: unbundled and bundled module-run emit valid clever-girl-module/v1 responses" "AC-2: cli/index.ts inlines jsonrpc-cli.ts with only node" "AC-8: buildClient" "emit-openrpc CLI and emitOpenRpc" "trpc mode keeps every" "all three committed openrpc/fixtures goldens pass openrpc-linter validate" "TASK-09 AC-2: trpcOpenApi translation strips repeated reserved headers before duplicate check"; do c=$(grep -cE "<testcase name=\"$n[^\"]*\" [^>]*/>" "$d/junit.xml"); if [ "$c" -eq 1 ]; then echo "NAMED pass $n"; else echo "NAMED MISSING $n"; miss=$((miss+1)); fi; done; git diff -U0 main HEAD -- $P/builder.characterization.test.ts >"$d/builder.diff"; a=$(grep -c '^+[^+]' "$d/builder.diff"); r=$(grep -c '^-[^-]' "$d/builder.diff"); e=$(grep -c '^+      "--no-compile-autoload-dotenv",$' "$d/builder.diff"); b=$(grep -c '^+      "--no-compile-autoload-bunfig",$' "$d/builder.diff"); echo "BOTH-SIDES exit=$s missing=$miss builder_added=$a builder_removed=$r dotenv=$e bunfig=$b"; [ "$s" -eq 0 ] && [ "$miss" -eq 0 ] && [ "$a" -eq 4 ] && [ "$r" -eq 0 ] && [ "$e" -eq 2 ] && [ "$b" -eq 2 ]; }` | [ ] TRUE [ ] FALSE |
| 3 | The root gates and the full live receipt exit 0 on the clean merged candidate, with 4 or more Home One Identity copies, all at e36fc5d24, and no skipped test. | AC-3 | `d=$(mktemp -d) && echo "CANDIDATE head=$(git rev-parse HEAD) main=$(git rev-parse main)" && { bun install --frozen-lockfile && bun run lint && bun run typecheck && bash scripts/check-workflows.sh; } >"$d/gates.log" 2>&1; g=$?; cat "$d/gates.log"; git status --porcelain >"$d/status"; c=$(grep -c '' "$d/status"); echo "GATES exit=$g dirty=$c"; [ "$g" -eq 0 ] && [ "$c" -eq 0 ] && git merge-base --is-ancestor main HEAD && { REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test >"$d/receipt.log" 2>&1; s=$?; cat "$d/receipt.log"; n=$(grep -c '^RECEIPT Home One Identity copy ' "$d/receipt.log"); m=$(grep -c '^RECEIPT Home One Identity copy .* HEAD=e36fc5d24ba52e500e6c9ac17d1a642366bb8d42$' "$d/receipt.log"); k=$(grep -cE '^ *[0-9]+ skip$' "$d/receipt.log"); echo "RECEIPT-CHECK exit=$s copies=$n pinned=$m skip_lines=$k"; [ "$s" -eq 0 ] && [ "$n" -ge 4 ] && [ "$m" -eq "$n" ] && [ "$k" -eq 0 ]; }` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-16",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "The task worktree as the driver leaves it at dispatch. The task branch kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-16 already holds cycle 1's work on the trunk improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust: the merge commit 394330af58e5320038928e0ca7d3a8494a07b3e5 (first parent the trunk's f83faf778ed3fe10a29bcd85e594fea993d80514, second parent main's ed14ff6601a0e0d020ca4452cee47f054f00e75c; it resolved cli.ts, index.ts and lua-generator.ts by keeping both sides) and 4fa57ad27a293781758dce4997dc5a4cd61a3c3f (the trunk's two compile flags in main's builder characterization test). It may also hold a merge of the trunk that the driver made on top of them (later trunk commits add only planning files, or TASK-08's docs if it lands first, and main touches none of them). Main then moved past ed14ff6: e6dd073, 0b502f7 and the merge 86be4a5 (`--forward-env`, v0.3.0, 2026-12-06 11:06-11:17 -0700, 11 files in packages/action-network-client-generator/), so main left HEAD's history. On that branch the driver started `git merge --no-ff main` again, with main's tip at that moment (86be4a5e8ba08a3f1b30d97122c6e24c4b58a5d9 at planning, or later), and git stopped on content conflicts. At 86be4a5 exactly one file is unmerged, src/cli.ts, in one hunk in its USAGE array. Every other file merged cleanly, including packages/action-network-client-generator/README.md and src/lua-generator.ts, which both sides changed since ed14ff6 (probed 2026-12-06). Main is under active development and can move again before review.",
   "seed_method": "cli",
   "records": [
    "`git rev-parse main` prints 86be4a5e8ba08a3f1b30d97122c6e24c4b58a5d9 at planning (2026-12-06; a later SHA at dispatch if the owner pushed again), `git merge-base main improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust` prints 2f76129f3ef8c048b05a1d8f25cecda037724e6c, and `git rev-list --count improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust..main` prints 64 (the 61 commits up to ed14ff6601a0e0d020ca4452cee47f054f00e75c, plus e6dd073, 0b502f7 and 86be4a5)",
    "on the task branch, `git merge-base --is-ancestor 394330af58e5320038928e0ca7d3a8494a07b3e5 HEAD` and `git merge-base --is-ancestor 4fa57ad27a293781758dce4997dc5a4cd61a3c3f HEAD` exit 0, `git rev-parse 394330af58e5320038928e0ca7d3a8494a07b3e5^2` prints ed14ff6601a0e0d020ca4452cee47f054f00e75c, `git merge-base 4fa57ad27a293781758dce4997dc5a4cd61a3c3f main` prints ed14ff6601a0e0d020ca4452cee47f054f00e75c, and `git rev-list --count 4fa57ad27a293781758dce4997dc5a4cd61a3c3f..main` prints 3",
    "in the task worktree, `git rev-parse MERGE_HEAD` prints the same SHA as `git rev-parse main`, and at main 86be4a5 `git diff --name-only --diff-filter=U` prints exactly packages/action-network-client-generator/src/cli.ts",
    "`git merge-file -p` of each file both sides changed since ed14ff6 (4fa57ad's, ed14ff6's and 86be4a5's copies) exits 1 for src/cli.ts (one 11-line hunk in USAGE) and 0 for packages/action-network-client-generator/README.md and src/lua-generator.ts; the other 8 files main changed in ed14ff6..86be4a5 (CHANGELOG.md, docs/configuration.md, package.json, src/config.ts, src/rex-module.ts, test/rex-module.test.ts, test/rex-module.characterization.test.ts and test/lua-generator.characterization.test.ts) changed on main's side only",
    "sha256 at main 86be4a5: src/cli.ts 1c0b9e5604f0a9ce0bd17f5bc997c9e891de075cab9ca7d0c014ee19a2846643, src/index.ts 715e4b8ab9ca541d7d025465c4f503617eac7146027379334e82f92aad1e40b5 (as at ed14ff6), src/lua-generator.ts 9f5ce12e5f9a0cf301b10f15e24968732ca4f266dc27793759286a3604dbe3c3, test/builder.characterization.test.ts 79dc497ec13c559a7517f69b109afb6af0e5062f103020eda8ca94972496b09d (as at ed14ff6); at 4fa57ad: src/cli.ts eda931996ba9747d3a6a9539d15b3e40053f1745b1b89d6bc9a412a75301688e, src/index.ts 9595427ca37a6c660a4a6d5968bc72b5611381fe9a7fa99cd442056a83641764, src/lua-generator.ts 47fce74e109b8e66f8458724fcce054194c00ebfcb602a561701589dcc7fc1d3, test/builder.characterization.test.ts 6262a7f27580fab94724c0f482d480c16e3131dff44940fba8dbe9b4153a40cb",
    "`rex version` prints `rex 1.0.1` on its first line (`rex --version` is not a valid flag); `bun --version` prints 1.4.2; `luac -v` exits 0; `git -C /Users/justinrich/Projects/home-one cat-file -e e36fc5d24ba52e500e6c9ac17d1a642366bb8d42^{commit}` exits 0 (packages/rex-codegen/test/helpers.ts:541-550 finds Home One beside the primary checkout through `git rev-parse --git-common-dir`; `../home-one` does not resolve from a task worktree under .kb-run-sprint/worktrees/)"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/action-network-client-generator/src/cli.ts",
   "packages/action-network-client-generator/src/index.ts",
   "packages/action-network-client-generator/src/lua-generator.ts",
   "packages/action-network-client-generator/test/builder.characterization.test.ts"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "T=improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust; d=$(mktemp -d) && M=$(git rev-parse main) && { git merge-base --is-ancestor main HEAD; ma=$?; git merge-base --is-ancestor \"$T\" HEAD; ta=$?; u=$(git diff --name-only --diff-filter=U); git status --porcelain >\"$d/status\"; dirty=$(grep -c '' \"$d/status\"); git grep -n -e '^<<<<<<< ' -e '^>>>>>>> ' -e '^=======$' HEAD -- . >\"$d/markers\"; mk=$(grep -c '' \"$d/markers\"); cat \"$d/markers\"; git rev-list --first-parent \"$T..HEAD\" >\"$d/chain\"; merges=0; other=0; last=none; bad=0; while read -r c; do p1=$(git rev-parse \"$c^1\"); p2=$(git rev-parse -q --verify \"$c^2\"); kind=commit; if [ -n \"$p2\" ]; then merges=$((merges+1)); if git merge-base --is-ancestor \"$p2\" \"$M\"; then kind=main; if [ \"$last\" = none ]; then last=$p2; fi; elif git merge-base --is-ancestor \"$p2\" \"$T\"; then kind=trunk; else kind=OTHER; other=$((other+1)); fi; B=$(git merge-base \"$p1\" \"$p2\"); git diff --name-only \"$B\" \"$p1\" >\"$d/first\"; git diff --name-only \"$B\" \"$p2\" >\"$d/second\"; git diff --name-only \"$B\" \"$c\" >\"$d/all\"; else git diff --name-only \"$p1\" \"$c\" >\"$d/all\"; fi; echo \"COMMIT $c parent1=$p1 parent2=${p2:-none} kind=$kind\"; while read -r f; do case \"$f\" in packages/action-network-client-generator/src/cli.ts) continue;; packages/action-network-client-generator/src/index.ts) continue;; packages/action-network-client-generator/src/lua-generator.ts) continue;; packages/action-network-client-generator/test/builder.characterization.test.ts) continue;; esac; how=MISMATCH; if [ -n \"$p2\" ]; then if grep -qxF \"$f\" \"$d/first\" && grep -qxF \"$f\" \"$d/second\"; then git show \"$p1:$f\" >\"$d/o\" && git show \"$B:$f\" >\"$d/b\" && git show \"$p2:$f\" >\"$d/m\" && git merge-file -p \"$d/o\" \"$d/b\" \"$d/m\" >\"$d/x\" && git show \"$c:$f\" >\"$d/h\" && cmp -s \"$d/x\" \"$d/h\" && how=both; elif grep -qxF \"$f\" \"$d/second\"; then [ \"$(git rev-parse -q --verify \"$c:$f\")\" = \"$(git rev-parse -q --verify \"$p2:$f\")\" ] && how=$kind; elif grep -qxF \"$f\" \"$d/first\"; then [ \"$(git rev-parse -q --verify \"$c:$f\")\" = \"$(git rev-parse -q --verify \"$p1:$f\")\" ] && how=first; fi; fi; echo \"PROVENANCE $c $how $f\"; if [ \"$how\" = MISMATCH ]; then bad=$((bad+1)); fi; done <\"$d/all\"; done <\"$d/chain\"; set -- $u; echo \"MERGE-CHECK head=$(git rev-parse HEAD) main=$M trunk=$(git rev-parse \"$T\") last_main_merged=$last main_ancestor=$ma trunk_ancestor=$ta unmerged=$# dirty=$dirty markers=$mk merges=$merges other=$other mismatches=$bad\"; [ \"$ma\" -eq 0 ] && [ \"$ta\" -eq 0 ] && [ \"$#\" -eq 0 ] && [ \"$dirty\" -eq 0 ] && [ \"$mk\" -eq 0 ] && [ \"$other\" -eq 0 ] && [ \"$last\" = \"$M\" ] && [ \"$bad\" -eq 0 ]; }",
   "test_tier": "integration",
   "verification_service": "The real git repository the task worktree shares with the primary checkout (git 2.50.1): local main, the trunk branch improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust, the task branch's own commits (cycle 1's merge 394330af58e5320038928e0ca7d3a8494a07b3e5, 4fa57ad27a293781758dce4997dc5a4cd61a3c3f and each later merge) and the candidate commit, read with git rev-list, git merge-base, git status, git grep, git diff, git show, git rev-parse and `git merge-file -p` (which writes only to stdout); no ref, index entry or object is written",
   "scenario": {
    "id": "TASK-16.AC-1",
    "test_tier": "integration",
    "verification_service": "The real git repository the task worktree shares with the primary checkout (git 2.50.1): local main, the trunk branch improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust, the task branch's own commits (cycle 1's merge 394330af58e5320038928e0ca7d3a8494a07b3e5, 4fa57ad27a293781758dce4997dc5a4cd61a3c3f and each later merge) and the candidate commit, read with git rev-list, git merge-base, git status, git grep, git diff, git show, git rev-parse and `git merge-file -p` (which writes only to stdout); no ref, index entry or object is written",
    "negative_control": {
     "would_fail_if": [
      "the merge of main's tip is not concluded (the start state): MERGE-CHECK prints `main_ancestor=1`, `unmerged=` of at least 1 and a `last_main_merged=` other than `main=`, and the verify exits 1",
      "main moves after the last merge of main: `main_ancestor=1`, and `last_main_merged=` names the older main commit, exit 1",
      "main's changes arrive by `git merge --squash`, a cherry-pick or a copy of main's files instead of a merge: `main_ancestor=1`, and the plain commit that carries them prints `PROVENANCE <commit> MISMATCH <path>` for each file outside the four write paths, exit 1",
      "a conflict is committed with its markers: `markers=` counts at least 1 and the verify prints each marker line, exit 1",
      "a file outside the four write paths is edited, reverted, removed or left as one side's copy where git merged both, in a merge commit or in any later commit (for example a stray edit to packages/action-network-client-generator/src/config.ts, or main's rex-module.ts deleted): `PROVENANCE <commit> MISMATCH <path>` and `mismatches=` of at least 1, exit 1",
      "a merge on the task branch whose second parent is neither a main commit nor a trunk commit: a `COMMIT` line with `kind=OTHER` and `other=` of at least 1, exit 1",
      "the candidate holds uncommitted changes: `dirty=` of at least 1, exit 1"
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
        "on the start state (the driver's second merge of main stopped on src/cli.ts), with nothing edited, run the verify once with `/bin/sh -c` and keep the log as the RED",
        "resolve src/cli.ts by keeping both sides (agent instruction 4), `git add` it and conclude the merge with `git commit` (never `--no-verify`)",
        "run agent instruction 6's AC-1 control in a scratch clone: commit one stray comment line in packages/action-network-client-generator/src/config.ts on top of the candidate and run the verify there",
        "on the clean committed candidate sent to review, run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints `MERGE-CHECK head=<candidate> main=<main> trunk=<trunk> last_main_merged=<main> main_ancestor=0 trunk_ancestor=0 unmerged=0 dirty=0 markers=0 merges=<n> other=0 mismatches=0`, with `last_main_merged=` equal to `main=` and `merges=` of at least 2, and exits 0",
        "the GREEN prints `COMMIT 394330af58e5320038928e0ca7d3a8494a07b3e5 parent1=f83faf778ed3fe10a29bcd85e594fea993d80514 parent2=ed14ff6601a0e0d020ca4452cee47f054f00e75c kind=main`, a newer `COMMIT <merge> parent1=<branch commit> parent2=<main's tip> kind=main` line for this attempt's merge, and `COMMIT 4fa57ad27a293781758dce4997dc5a4cd61a3c3f parent1=394330af58e5320038928e0ca7d3a8494a07b3e5 parent2=none kind=commit` with no `PROVENANCE` line under it; a trunk merge by the driver, if any, prints `kind=trunk`",
        "under 394330a, the GREEN prints `PROVENANCE 394330af58e5320038928e0ca7d3a8494a07b3e5 both bun.lock`, `PROVENANCE 394330af58e5320038928e0ca7d3a8494a07b3e5 both packages/action-network-client-generator/README.md` and `PROVENANCE 394330af58e5320038928e0ca7d3a8494a07b3e5 both packages/action-network-client-generator/src/builder.ts`, 34 `main` lines (for example `PROVENANCE 394330af58e5320038928e0ca7d3a8494a07b3e5 main packages/action-network-client-generator/src/rex-module.ts`) and 76 `first` lines (the 2026-12-06 probe)",
        "under the merge of 86be4a5, the GREEN prints `PROVENANCE <merge> both packages/action-network-client-generator/README.md`, 8 `main` lines (for example `PROVENANCE <merge> main packages/action-network-client-generator/src/config.ts`) and one `first` line for each file only the branch changed since ed14ff6 (78 on the probe; more after a trunk merge, and more `main` lines if main moved past 86be4a5)",
        "the RED, from the start state, prints `last_main_merged=ed14ff6601a0e0d020ca4452cee47f054f00e75c main_ancestor=1` and `unmerged=1` (at main 86be4a5), and exits 1",
        "the control log prints `PROVENANCE <control commit> MISMATCH packages/action-network-client-generator/src/config.ts` and `mismatches=1`, and exits 1"
       ],
       "must_not_observe": [
        "a `PROVENANCE` line with `MISMATCH` in the GREEN (0 such lines)",
        "a `COMMIT` line with `kind=OTHER` in the GREEN (0 such lines)",
        "the start state unchanged on the candidate: `main_ancestor=1`, a MERGE_HEAD, or src/cli.ts still unmerged",
        "a change to any file outside the four write paths, in a merge commit or in any other commit of this task",
        "a commit in the Home One repository, or a ref, branch or worktree created in the real repository by the implementer"
       ]
      }
     }
    ]
   },
   "text": "Every merge of local main into the task branch is complete, the last one is of main's tip, and everything git merged on its own is unchanged. On the clean candidate, `git merge-base --is-ancestor main HEAD` and `git merge-base --is-ancestor improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust HEAD` both exit 0, `git diff --name-only --diff-filter=U` and `git status --porcelain` print nothing, and no tracked file at HEAD has a line that starts with `<<<<<<< ` or `>>>>>>> ` or is exactly `=======`. The verify walks the task's own commits, `git rev-list --first-parent improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust..HEAD`. Every merge among them has a second parent that is a main commit or a trunk commit, and the newest merge of a main commit has main's tip at review as its second parent. Each commit is checked against its own parents. In a merge commit, every file that differs from the merge base of its two parents, other than the four write paths, is exactly one of three things: the second parent's version, when only that side changed it since the merge base; the first parent's version, when only that side changed it; or git's clean three-way merge of both, when both changed it (`git merge-file -p` of the first parent's, the base's and the second parent's copies exits 0 and equals the merge commit's bytes; on 2026-12-06 those were bun.lock, packages/action-network-client-generator/README.md and src/builder.ts in the merge of ed14ff6, and README.md in the merge of 86be4a5). A commit that is not a merge changes no file outside the four write paths. Stop rule: this criterion proves the merges happened and that git's own result outside the write paths was not touched. It says nothing about the four write paths, which AC-2 and AC-3 prove, or about the quality of either side's code, which each side's own review already settled. A finding about those is not a finding against this criterion."
  },
  {
   "id": "AC-2",
   "verify": "d=$(mktemp -d) && P=packages/action-network-client-generator/test && { REQUIRE_REX=1 REX_AUTOSTART=0 bun test $P/rex-module.test.ts $P/rex-module.characterization.test.ts $P/lua-generator.characterization.test.ts $P/builder.characterization.test.ts $P/network-module.test.ts $P/openrpc-emitter.test.ts --reporter=junit --reporter-outfile=\"$d/junit.xml\" >\"$d/tests.log\" 2>&1; s=$?; cat \"$d/tests.log\"; miss=0; for n in \"Rex module AC-27: builds manifest, Lua, and minified bundle from three configs via CLI and API\" \"Rex module AC-27: refuses all invalid inputs, caps, and stale module files without writing\" \"Rex module AC-28: loads and runs in pinned Rex with Kamino module layout and environment isolation\" \"Rex module AC-29: builds byte-identical outputs across folders and detects drift with --check\" \"action count cap allows 128 actions, refuses 129, allows 129 with one exclude, and checks unknown exclude before count cap\" \"action name length allows 64 characters and refuses 65 characters with invalid_action_name\" \"pins whole multi-target Lua output across all three prefix fallbacks and timeouts and passes luac -p\" \"pins exact messages for all six refusals\" \"resolveCompileArgs returns exact argv without and with target\" \"Rex module forward-env: a forwarded name Rex holds reaches the helper, and a forwarded name Rex lacks answers config_refused\" \"Rex module forward-env: a name Rex holds but the module does not forward never reaches the helper\" \"forwardEnv refusals identify the entry by position through the API and the CLI, and write nothing\" \"forwardEnv does not count a ref that only an excluded operation reads\" \"pins the call-time env function, the forwarding helper and the action call for one target\" \"forwards each name only to the target whose own config references it\" \"leaves module Lua byte-identical when no variable is forwarded\" \"refuses malformed, duplicate and unreferenced forwarded names by position\" \"never echoes a value that looks like a credential\" \"AC-1: unbundled and bundled module-run emit valid clever-girl-module/v1 responses\" \"AC-2: cli/index.ts inlines jsonrpc-cli.ts with only node\" \"AC-8: buildClient\" \"emit-openrpc CLI and emitOpenRpc\" \"trpc mode keeps every\" \"all three committed openrpc/fixtures goldens pass openrpc-linter validate\" \"TASK-09 AC-2: trpcOpenApi translation strips repeated reserved headers before duplicate check\"; do c=$(grep -cE \"<testcase name=\\\"$n[^\\\"]*\\\" [^>]*/>\" \"$d/junit.xml\"); if [ \"$c\" -eq 1 ]; then echo \"NAMED pass $n\"; else echo \"NAMED MISSING $n\"; miss=$((miss+1)); fi; done; git diff -U0 main HEAD -- $P/builder.characterization.test.ts >\"$d/builder.diff\"; a=$(grep -c '^+[^+]' \"$d/builder.diff\"); r=$(grep -c '^-[^-]' \"$d/builder.diff\"); e=$(grep -c '^+      \"--no-compile-autoload-dotenv\",$' \"$d/builder.diff\"); b=$(grep -c '^+      \"--no-compile-autoload-bunfig\",$' \"$d/builder.diff\"); echo \"BOTH-SIDES exit=$s missing=$miss builder_added=$a builder_removed=$r dotenv=$e bunfig=$b\"; [ \"$s\" -eq 0 ] && [ \"$miss\" -eq 0 ] && [ \"$a\" -eq 4 ] && [ \"$r\" -eq 0 ] && [ \"$e\" -eq 2 ] && [ \"$b\" -eq 2 ]; }",
   "test_tier": "integration",
   "verification_service": "Bun 1.4.2's test runner over main's and this sprint's six covering test files with Bun's JUnit reporter: a real isolated rex 1.0.1 server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched), real luac, real loopback Hono and tRPC services, real `bun build --compile`, the real @open-rpc/openrpc-linter 0.0.30, and the git repository for the builder test's diff against main",
   "scenario": {
    "id": "TASK-16.AC-2",
    "test_tier": "integration",
    "verification_service": "Bun 1.4.2's test runner over main's and this sprint's six covering test files with Bun's JUnit reporter: a real isolated rex 1.0.1 server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched), real luac, real loopback Hono and tRPC services, real `bun build --compile`, the real @open-rpc/openrpc-linter 0.0.30, and the git repository for the builder test's diff against main",
    "negative_control": {
     "would_fail_if": [
      "main's cli.ts taken alone, so this sprint's `emit-openrpc` and `module-run` commands are removed: `NAMED MISSING AC-1: unbundled and bundled module-run emit valid clever-girl-module/v1 responses` and `NAMED MISSING emit-openrpc CLI and emitOpenRpc`, exit 1",
      "the trunk's cli.ts taken alone, so main's `module` command and its `--forward-env` flag are removed: `NAMED MISSING Rex module AC-27: builds manifest, Lua, and minified bundle from three configs via CLI and API`, the other three Rex module names and the three `--forward-env` CLI names, exit 1",
      "cycle 1's cli.ts (4fa57ad) kept, so main's `--forward-env` flag is dropped from the resolution: `NAMED MISSING forwardEnv refusals identify the entry by position through the API and the CLI, and write nothing` and the two `Rex module forward-env` names, exit 1",
      "main's lua-generator.ts taken alone, so the trunk's @deprecated tags are removed: `NAMED MISSING AC-8: buildClient`, exit 1",
      "cycle 1's lua-generator.ts (4fa57ad) kept, so main's `--forward-env` Lua is dropped: rex-module.ts no longer loads and 22 names are MISSING, among them `pins the call-time env function, the forwarding helper and the action call for one target`, exit 1",
      "the trunk's index.ts taken alone, so main's rex-module exports are omitted: rex-module.test.ts cannot import buildRexModule, and the four Rex module names and the two `Rex module forward-env` names are MISSING; main's index.ts taken alone, so this sprint's exports are omitted: `NAMED MISSING all three committed openrpc/fixtures goldens pass openrpc-linter validate`, exit 1",
      "test/builder.characterization.test.ts left unchanged as main wrote it: `NAMED MISSING resolveCompileArgs returns exact argv without and with target` and `builder_added=0`, exit 1",
      "the trunk's two compile flags removed from src/builder.ts so main's unchanged test passes: `NAMED MISSING AC-1: unbundled and bundled module-run emit valid clever-girl-module/v1 responses` (network-module.test.ts:424-425 needs both flags), exit 1",
      "the builder test weakened instead of extended (an assertion deleted, `toEqual` loosened, or any line removed): `builder_removed=` of at least 1 or `builder_added=` other than 4, exit 1",
      "rex 1.0.1 absent with REQUIRE_REX=1: the Rex module AC-28 test and the two `Rex module forward-env` tests fail closed and are MISSING, exit 1"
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
        "on the start state (the driver's second merge of main stopped on src/cli.ts), with nothing edited, run the verify once and keep the log as the RED: cli.ts holds conflict markers, so every test that runs the CLI fails",
        "resolve src/cli.ts (agent instruction 4), run `./node_modules/.bin/biome check` on the four write paths and `bun run typecheck`, then stage cli.ts and conclude the merge with `git commit`",
        "run agent instruction 6's three AC-2 controls in the working tree, one at a time, each restored with `git checkout HEAD -- <path>`",
        "on the clean committed candidate sent to review, run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints `BOTH-SIDES exit=0 missing=0 builder_added=4 builder_removed=0 dotenv=2 bunfig=2` and exits 0",
        "the GREEN prints `NAMED pass` for all 25 names: 18 from main's side (9 of them `--forward-env` tests) and 7 from this sprint's side, as listed in the criterion",
        "the GREEN's Bun summary prints `0 fail` and at least `79 pass` across the 6 files (79 on the 2026-12-06 probe at main 86be4a5)",
        "the RED, from the start state, prints `NAMED MISSING` for the 11 names that run the CLI (the four Rex module names, the two `Rex module forward-env` names, `forwardEnv refusals identify the entry by position through the API and the CLI, and write nothing`, module-run AC-1, cli/index.ts AC-2, `emit-openrpc CLI and emitOpenRpc` and `trpc mode keeps every`), then `BOTH-SIDES exit=1 missing=11`, and exits 1 (at main 86be4a5)",
        "control A (main's cli.ts) prints `NAMED MISSING` for `AC-1: unbundled and bundled module-run emit valid clever-girl-module/v1 responses`, `AC-2: cli/index.ts inlines jsonrpc-cli.ts with only node`, `emit-openrpc CLI and emitOpenRpc` and `trpc mode keeps every`, then `missing=4`, and exits 1",
        "control B (the trunk's cli.ts) prints `NAMED MISSING` for the four `Rex module AC-27`, `AC-28` and `AC-29` names, the two `Rex module forward-env` names and `forwardEnv refusals identify the entry by position through the API and the CLI, and write nothing`, then `missing=7`, and exits 1",
        "control C (cycle 1's cli.ts, from 4fa57ad) prints `NAMED MISSING` for the two `Rex module forward-env` names and `forwardEnv refusals identify the entry by position through the API and the CLI, and write nothing`, then `missing=3`, and exits 1"
       ],
       "must_not_observe": [
        "a `NAMED MISSING` line in the GREEN (0 such lines)",
        "a `(fail)` or `(skip)` line in the GREEN's test output",
        "the start state unchanged on the candidate: a conflict marker in src/cli.ts, `[--forward-env <NAME> ...]` absent from cli.ts, or test/builder.characterization.test.ts byte-identical to main's (sha256 79dc497ec13c559a7517f69b109afb6af0e5062f103020eda8ca94972496b09d)",
        "a test file, test name or assertion of either side removed, skipped, filtered or loosened"
       ]
      }
     }
    ]
   },
   "text": "Both sides' behavior is kept in the four write paths. With REQUIRE_REX=1, six test files run on the candidate and every test in them passes. Main's side (the Kamino Rex module and action-limit tests, the characterization tests that pin lua-generator.ts and builder.ts, and the `--forward-env` flag of the `module` command with its Lua, v0.3.0): rex-module.test.ts “Rex module AC-27: builds manifest, Lua, and minified bundle from three configs via CLI and API”; rex-module.test.ts “Rex module AC-27: refuses all invalid inputs, caps, and stale module files without writing”; rex-module.test.ts “Rex module AC-28: loads and runs in pinned Rex with Kamino module layout and environment isolation”; rex-module.test.ts “Rex module AC-29: builds byte-identical outputs across folders and detects drift with --check”; rex-module.characterization.test.ts “action count cap allows 128 actions, refuses 129, allows 129 with one exclude, and checks unknown exclude before count cap”; rex-module.characterization.test.ts “action name length allows 64 characters and refuses 65 characters with invalid_action_name”; lua-generator.characterization.test.ts “pins whole multi-target Lua output across all three prefix fallbacks and timeouts and passes luac -p”; lua-generator.characterization.test.ts “pins exact messages for all six refusals”; builder.characterization.test.ts “resolveCompileArgs returns exact argv without and with target”; rex-module.test.ts “Rex module forward-env: a forwarded name Rex holds reaches the helper, and a forwarded name Rex lacks answers config_refused”; rex-module.test.ts “Rex module forward-env: a name Rex holds but the module does not forward never reaches the helper”; rex-module.characterization.test.ts “forwardEnv refusals identify the entry by position through the API and the CLI, and write nothing”; rex-module.characterization.test.ts “forwardEnv does not count a ref that only an excluded operation reads”; lua-generator.characterization.test.ts “pins the call-time env function, the forwarding helper and the action call for one target”; lua-generator.characterization.test.ts “forwards each name only to the target whose own config references it”; lua-generator.characterization.test.ts “leaves module Lua byte-identical when no variable is forwarded”; lua-generator.characterization.test.ts “refuses malformed, duplicate and unreferenced forwarded names by position”; lua-generator.characterization.test.ts “never echoes a value that looks like a credential (P-1), even when it passes the name pattern”. This sprint's side (the CLI runtime behind `module-run`, the OpenRPC `emit-openrpc` command, the trpcOpenApi option, index.ts's exports and lua-generator.ts's @deprecated tags): network-module.test.ts “AC-1: unbundled and bundled module-run emit valid clever-girl-module/v1 responses, check mode detects drift without writing, and compile runs only on release+compile”; network-module.test.ts “AC-2: cli/index.ts inlines jsonrpc-cli.ts with only node:* imports, passes Biome 2.6.9, runs rpc.discover and compiles in an isolated empty temp dir”; network-module.test.ts “AC-8: buildClient (writeLua defaults true) keeps working, lua-generator is @deprecated, src/*.ts has no service-specific strings, and README documents rex-codegen module usage”; openrpc-emitter.test.ts “emit-openrpc CLI and emitOpenRpc() produce byte-identical goldens on two runs matching openrpc/fixtures/{identity,hono,trpc-router}.openrpc.json and pass T1 reader + negative cases”; openrpc-emitter.test.ts “trpc mode keeps every .meta() field and Zod bound on the Agent-Content-shaped router, and openapi mode unwraps @trpc/openapi 3.1.1 documents while refusing missing summary/description”; openrpc-emitter.test.ts “all three committed openrpc/fixtures goldens pass openrpc-linter validate & lint (0 diagnostics) + T1 reader; index.ts retains all prior exports and grows; new/edited src/*.ts contain no forbidden service strings”; openrpc-emitter.test.ts “TASK-09 AC-2: trpcOpenApi translation strips repeated reserved headers before duplicate check”. The verify reads Bun's JUnit report and requires each of these 25 tests as its own passing test case. The candidate's test/builder.characterization.test.ts differs from main's by exactly four added lines and no removed line: `\"--no-compile-autoload-dotenv\",` and `\"--no-compile-autoload-bunfig\",` after `\"--compile\",` in each of the two argv arrays the resolveCompileArgs test pins. Those are the two flags this sprint's 7693aba added to resolveCompileArgs in src/builder.ts, which git merged cleanly; main's test pinned the argv from before them, and this sprint's network-module.test.ts (lines 424-425 and 900-901) requires them. No test, test name or assertion of either side is removed, skipped, filtered or loosened. Stop rule: this criterion proves that neither side's feature was dropped in the resolution. It promises nothing about refactors that would join the two sides (for example one stdin reader for `module` and `module-run`), which belong to the end-of-sprint cleanup. A finding that asks for such a refactor is not a finding against this criterion."
  },
  {
   "id": "AC-3",
   "verify": "d=$(mktemp -d) && echo \"CANDIDATE head=$(git rev-parse HEAD) main=$(git rev-parse main)\" && { bun install --frozen-lockfile && bun run lint && bun run typecheck && bash scripts/check-workflows.sh; } >\"$d/gates.log\" 2>&1; g=$?; cat \"$d/gates.log\"; git status --porcelain >\"$d/status\"; c=$(grep -c '' \"$d/status\"); echo \"GATES exit=$g dirty=$c\"; [ \"$g\" -eq 0 ] && [ \"$c\" -eq 0 ] && git merge-base --is-ancestor main HEAD && { REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test >\"$d/receipt.log\" 2>&1; s=$?; cat \"$d/receipt.log\"; n=$(grep -c '^RECEIPT Home One Identity copy ' \"$d/receipt.log\"); m=$(grep -c '^RECEIPT Home One Identity copy .* HEAD=e36fc5d24ba52e500e6c9ac17d1a642366bb8d42$' \"$d/receipt.log\"); k=$(grep -cE '^ *[0-9]+ skip$' \"$d/receipt.log\"); echo \"RECEIPT-CHECK exit=$s copies=$n pinned=$m skip_lines=$k\"; [ \"$s\" -eq 0 ] && [ \"$n\" -ge 4 ] && [ \"$m\" -eq \"$n\" ] && [ \"$k\" -eq 0 ]; }",
   "test_tier": "e2e",
   "verification_service": "The root gates (Bun 1.4.2, Biome 2.6.9, TypeScript 7.0.2, scripts/check-workflows.sh) and TASK-07's full receipt on the merged tree: `git clone --shared` copies of ../home-one checked out at e36fc5d24ba52e500e6c9ac17d1a642366bb8d42, Home One's real Identity package test, local wrangler dev Identity + local D1 + tools/enroll-worker started through dev.mjs, local wrangler dev Agent Content + R2, loopback services, and a rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
   "scenario": {
    "id": "TASK-16.AC-3",
    "test_tier": "e2e",
    "verification_service": "The root gates (Bun 1.4.2, Biome 2.6.9, TypeScript 7.0.2, scripts/check-workflows.sh) and TASK-07's full receipt on the merged tree: `git clone --shared` copies of ../home-one checked out at e36fc5d24ba52e500e6c9ac17d1a642366bb8d42, Home One's real Identity package test, local wrangler dev Identity + local D1 + tools/enroll-worker started through dev.mjs, local wrangler dev Agent Content + R2, loopback services, and a rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
    "negative_control": {
     "would_fail_if": [
      "the start state, with conflict markers in src/cli.ts: `bun run lint` fails on Biome parse errors, the verify prints `GATES exit=1` and exits 1 before the receipt starts",
      "a resolution that breaks a type, a lint rule, the frozen lockfile or the workflow check: `GATES exit=1`, exit 1",
      "a candidate that is not clean or not the merge (uncommitted files, or main absent from HEAD's history): `dirty=` of at least 1 or the ancestry check fails, exit 1 with no RECEIPT-CHECK line",
      "a named verification service absent or disconnected (no rex 1.0.1, no ../home-one, or a local Worker that never answers): REQUIRE_REX=1 and REQUIRE_HOME_ONE=1 fail closed, `RECEIPT-CHECK exit=1`, exit 1",
      "Home One copies that skip the live path or lose the pin: `copies=` below 4 or `pinned=` below `copies=`, exit 1",
      "any test of either side failing or skipped on the merged tree: `RECEIPT-CHECK exit=1` or `skip_lines=` of at least 1, exit 1"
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
        "on the start state (the driver's second merge of main stopped on src/cli.ts), with nothing edited, run the verify once and keep the log as the RED: it stops at the gates and starts no Worker",
        "after AC-1's and AC-2's GREENs on the clean committed candidate sent to review, with no other Wrangler or workerd run active (agent instruction 2), run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints `GATES exit=0 dirty=0`, then `RECEIPT-CHECK exit=0 copies=4 pinned=4 skip_lines=0`, and exits 0",
        "the gates part of the GREEN log holds Biome's `No fixes applied.`, `@hackerpug-ai/rex-codegen typecheck: Exited with code 0`, `@hackerpug-ai/action-network-client-generator typecheck: Exited with code 0` and check-workflows' `ok permissions:` line",
        "the receipt part ends with `0 fail` and holds exactly one `RECEIPT Home One Identity test exit=0 elapsed_ms=<n>` with n < 1500000, `TIMING config=e2e.rex-codegen.toml mode=generate`, `TIMING config=rex-codegen.toml mode=--check`, and `CONFORMANCE target=identity` lines with `calls=` >= 1",
        "the GREEN log records, before its command, `git rev-parse HEAD` equal to the commit sent to review (the SHA on the verify's `CANDIDATE head=` line) and an empty `git status --porcelain`",
        "the RED, from the start state, prints `GATES exit=1` after Biome's parse errors in src/cli.ts (at main 86be4a5, `packages/action-network-client-generator/src/cli.ts:87:1 parse` and ``× Expected an expression for the left hand side of the `<<` operator.``) and no `RECEIPT-CHECK` line, and exits 1"
       ],
       "must_not_observe": [
        "a `(fail)` line, a skipped e2e file, or a RECEIPT-CHECK value other than `exit=0` in the GREEN",
        "a `RECEIPT Home One Identity copy` line naming any commit other than e36fc5d24ba52e500e6c9ac17d1a642366bb8d42 (0 such lines)",
        "a token or secret anywhere in the output, or a `.dev.vars` file in a copy's apps/identity/tools/enroll-worker/",
        "the start state unchanged on the candidate: Biome parse errors from conflict markers",
        "a GREEN whose recorded HEAD is any commit other than the one sent to review, even when that commit holds the same tree"
       ]
      }
     }
    ]
   },
   "text": "The merged branch passes the root gates and the full receipt against live Rex and Home One, on the exact clean commit sent to review. The verify runs `bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck` and `bash scripts/check-workflows.sh`, which all exit 0. It then requires a clean tree and main in HEAD's history, and runs `REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test`, which exits 0 with no skipped test. At least 4 of the receipt's lines are `RECEIPT Home One Identity copy` lines (live AC-2 conformance, AC-4, AC-5 and AC-6 from TASK-07), and every one names e36fc5d24ba52e500e6c9ac17d1a642366bb8d42, TASK-15's pin. The GREEN log records the commit sent to review as its `git rev-parse HEAD`, with an empty `git status --porcelain`, as TASK-15's ask-43 rule requires: a GREEN from any other commit does not count, even when it holds the same tree. Stop rule: this criterion runs the sprint's existing proof on the merged tree. It adds no test, and promises nothing about how long the suite takes, about Home One's own tests beyond TASK-07's receipt, or about the end-of-sprint cleanup, adversarial review and human test, which run after this task lands. A finding about any of these is not a finding against this criterion."
  }
 ]
}
-->

## Out of scope

- Refactors that join the two sides. For example: this sprint's `readBoundedStdinUtf8` in cli.ts beside main's `readBoundedStream` in client-transport.ts, or whether main's new Lua module mode should also carry @deprecated. These belong to the end-of-sprint cleanup.
- Updating main's src/AGENTS.md, test/AGENTS.md and docs/code-quality/ to name this sprint's files (jsonrpc-cli.ts, network-module.ts, openrpc-emitter.ts, trpc-openapi.ts and their tests). They fail no gate, and the end-of-sprint cleanup keeps directory AGENTS.md files true.
- Adding this sprint's commands to main's CHANGELOG.md, docs/configuration.md or package version (0.3.0). They arrive through the merge as main wrote them, fail no gate, and belong to the end-of-sprint cleanup.
- Any other file of either side, and any assertion other than the two flags in the builder test.
- TASK-08's files and its runs.
- Pushing, landing, or moving main or the trunk. The driver and the orchestrator do that.
- Wrangler or workerd processes left by earlier sessions. Never stop a process this task did not start.

## Risks

- **Main can move again.** The owner pushes straight to main, and main moved during cycle 1. If main gains a commit after the driver's merge, AC-1 prints `main_ancestor=1` and a `last_main_merged=` older than `main=`. Never merge it yourself: report blocked (agent instruction 8). The driver merges main again, and the GREEN runs again on the new commit.
- **A later main can conflict elsewhere.** If main's tip at the driver's merge is past 86be4a5, more files may be unmerged. A write path is yours to resolve by keeping both sides. Any other unmerged file means report blocked. AC-2's 25 names cover main up to 86be4a5. Newer main tests in the six files must still pass, because the verify runs whole files, and AC-3 runs every other test.
- **Git's merge and `git merge-file` can differ.** For each file both parents changed, AC-1 rebuilds git's result with `git merge-file -p` and compares bytes. On 2026-12-06 they agreed on bun.lock, README.md and builder.ts in 394330a. If they disagree on a file nobody edited, AC-1 prints `PROVENANCE <merge> MISMATCH <path>`. Report blocked (agent instruction 8), and never edit the file to match.
- **The trunk can move.** Planning commits and TASK-08 can land on the trunk. During this replanning the trunk moved to 90dc637 (ask-45's TASK-08.md), and publishing this file moves it again. Expect the driver to merge the trunk into the task branch before your GREEN. A new commit needs a new GREEN (`## Verification posture`).
- **A load-sensitive watch test.** packages/rex-codegen/test/engine.e2e.test.ts's "AC-4 watches only affected inputs under one PID and exits on either signal" failed in 2 of 4 probe runs on the merged tree at load average 12 to 15. Each time, its second event listed the `live` input beside `file`. It then passed 8 of 8 on the merged tree and 8 of 8 on the unmerged trunk, alternating, at load 9 to 10. The merge does not touch packages/rex-codegen. If it fails in AC-3's GREEN, follow agent instruction 7.
- **Host load.** Orphaned, idle Wrangler and workerd process groups from earlier sessions were running at planning time (parent PID 1, 0.0 % CPU, a day to 9 days old). TASK-15's receipt took 1156 s. Expect about 25 minutes for AC-3's GREEN, about a minute for AC-2 (37 s on the probe at load 14 to 16) and a few seconds for AC-1.
- **macOS first-launch scanning.** The first launch of a freshly written 0755 script or compiled binary can take 3 to 5 s under load (TASK-06, TASK-12 and TASK-13 handoffs). TASK-13 gave every network-module test its own deadline, so treat a timeout as host load, not as the merge, and follow agent instruction 7.

## Verification posture

Per the Supreme Rule, this task is complete only when all three criteria are verified against real services:

- the real repository's history, read with real git;
- the real test files of both sides, with a real isolated Rex 1.0.1, real luac, real loopback services, a real `bun build --compile` and the real OpenRPC linter;
- the real full receipt, with real shared clones of Home One (/Users/justinrich/Projects/home-one) at e36fc5d24, Home One's real Identity suite, real wrangler dev and dev.mjs Workers with local D1 and R2, and a real isolated Rex.

A proof that is a stub, a skip, a filter or a mocked process, filesystem or HTTP server does not count.

Attach one proof row per criterion: the verify verbatim, its exit code, and the RED, control and GREEN log paths under `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-16/evidence/`, with the lines that show each result. Before its command, every log records `date`, `uptime`, `git rev-parse HEAD`, `git status --porcelain`, `git rev-parse main`, `bun --version`, the first line of `rex version`, `git -C /Users/justinrich/Projects/home-one rev-parse HEAD` and the output of `ps -o pid,ppid,%cpu,etime,command -p "$(pgrep -d, -f 'wrangler|workerd')"` (or "none"). After its command, it records `EXIT_CODE=<n>`.

**The GREEN runs on the exact commit sent to review.** All three verifies run, in order AC-1, AC-2, AC-3, on the one clean commit that goes to review, and on no other. Each log records that commit as `git rev-parse HEAD`, and its `git status --porcelain` output is empty. A GREEN from an earlier commit does not count, even when the two commits hold the same tree. This is TASK-15's ask-43 rule.

- **Run it last.** If the driver merges the trunk into the branch, run the GREEN after that merge, on the commit it made.
- **A new commit needs a new GREEN.** Any merge that changes the commit after your GREEN, of the trunk or of main, means a new GREEN on the new clean commit before review. AC-1 and AC-3 always run again. AC-2 must run again when a write path changed (`git diff --quiet <GREEN commit> HEAD -- <the four write paths>` exits non-zero), and it runs again anyway, because every GREEN log must record the commit sent to review and AC-2 takes about a minute. This holds even for a trunk merge that brings only planning files. Attach the new logs.
- **Main moved after the GREEN.** The driver checks `git merge-base --is-ancestor main <candidate>` before review. If it fails, the driver starts `git merge --no-ff main` on the task branch again and re-dispatches. The next attempt concludes that merge (agent instruction 4), then runs the GREEN again as above.
- **What carries over.**
  - The REDs from a start state cannot run again once its merge is committed, and they stand. Cycle 1's REDs, from the first merge's start state, are the history of that merge: `implementer-cycle-1/red/ac-1.log`, `ac-2.log`, `ac-2-red2.log` and `ac-3.log`. The next attempt's REDs come from the second merge's start state (agent instruction 3).
  - Cycle 1's RED 2 of AC-2 (on 394330a, with the builder test as main wrote it) carries over while `git diff --quiet 4fa57ad27a293781758dce4997dc5a4cd61a3c3f HEAD -- packages/action-network-client-generator/test/builder.characterization.test.ts` and `git diff --quiet ed14ff6601a0e0d020ca4452cee47f054f00e75c main -- packages/action-network-client-generator/test/builder.characterization.test.ts` both exit 0.
  - The controls carry over while `git diff --quiet <commit they ran on> HEAD -- packages/action-network-client-generator/src/cli.ts packages/action-network-client-generator/src/index.ts packages/action-network-client-generator/src/lua-generator.ts packages/action-network-client-generator/test/builder.characterization.test.ts` exits 0. If it does not, run them again. Cycle 1's AC-1 control (`implementer-cycle-1/red/ac-1-control.log`) ran the earlier form of AC-1's verify and does not carry over. Cycle 1 ran no AC-2 control.
  - Cycle 1's AC-2 GREEN and gate run on 4fa57ad are history. 4fa57ad is not the commit sent to review.
- **The root run.** AC-3's verify runs the four root gates (`bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck`, `bash scripts/check-workflows.sh`) and then the `bun test` gate as the receipt. Do not run the suite a second time, and do not pin its test count: another task may land tests first.

**Telling git's merge from the resolution.** A reviewer reads the candidate like this:

- `git log --oneline --first-parent improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust..HEAD` lists 394330a, 4fa57ad, the merge of main's newer tip, and any trunk merge the driver made.
- Everything outside the four write paths is git's own merge. AC-1 proves it, merge by merge: each file is one parent's copy or git's clean merge of both, and no plain commit touches such a file.
- `git show --cc <merge commit>` shows only the lines where a merge commit differs from both its parents. In 394330a, that is cycle 1's resolution of the three src files. In the newer merge, it is your resolution of cli.ts.
- `git diff main HEAD -- <write path>` shows what HEAD keeps from this sprint's side, and `git diff improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust HEAD -- <write path>` shows what HEAD keeps from main's side. Compare them with each side's own diff from the original merge base: `git diff 2f76129f3ef8c048b05a1d8f25cecda037724e6c improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust -- <path>` and `git diff 2f76129f3ef8c048b05a1d8f25cecda037724e6c main -- <path>`. A line found in neither side's own diff is joining text. It is expected only in cli.ts: the `CliOptions` union, the usage lines, and the dispatch in `parseArgs` and `run`.
- The probes' resolutions, for reference (`git diff --numstat`, added/deleted). At main ed14ff6 (probe 1): index.ts is +68/-1 from main and +15/-0 from the trunk, exactly each side's own diff. lua-generator.ts is +18/-2 from main and +92/-73 from the trunk, also exactly each side's own diff. cli.ts is +226/-1 from main and +215/-13 from the trunk; the sides' own diffs are +235/-7 and +213/-8, and the difference is the joining glue. The builder test is +4/-0 from main. At main 86be4a5 (probe 2): index.ts is +68/-1 from main and +15/-0 from the trunk. lua-generator.ts is +18/-2 from main and +213/-76 from the trunk, exactly each side's own diff. cli.ts is +229/-1 from main and +225/-11 from the trunk; the sides' own diffs are +235/-7 and +222/-8. Against 4fa57ad, the second merge adds main's own ed14ff6..86be4a5 diff and nothing else: cli.ts +11/-2, lua-generator.ts +127/-9, index.ts and the builder test unchanged.

## Agent instructions

1. **Start state.** In the task worktree, check:
   - `git rev-parse -q --verify MERGE_HEAD` prints the same SHA as `git rev-parse main` (86be4a5e8ba08a3f1b30d97122c6e24c4b58a5d9 at planning, or later);
   - `git merge-base --is-ancestor 394330af58e5320038928e0ca7d3a8494a07b3e5 HEAD` and `git merge-base --is-ancestor 4fa57ad27a293781758dce4997dc5a4cd61a3c3f HEAD` exit 0 (HEAD is 4fa57ad, or a trunk merge the driver made on top of it);
   - `git diff --name-only --diff-filter=U` prints exactly packages/action-network-client-generator/src/cli.ts (at main 86be4a5; a later main may add another write path, which you resolve the same way);
   - `rex version` prints `rex 1.0.1` first, and `git -C /Users/justinrich/Projects/home-one cat-file -e e36fc5d24ba52e500e6c9ac17d1a642366bb8d42^{commit}` exits 0. Use that absolute path: `../home-one` does not resolve from a task worktree under `.kb-run-sprint/worktrees/`, and packages/rex-codegen/test/helpers.ts:541-550 finds Home One beside the primary checkout.

   If there is no MERGE_HEAD and main is not in HEAD's history, the driver has not started the merge: report blocked, and never start it yourself. If a file outside the four write paths is unmerged, report blocked with a scope_impact item naming it.

   **A later attempt** starts from the task branch as the driver leaves it. If it holds a MERGE_HEAD, start at instruction 3. If it does not, and main is in HEAD's history, check which logs still carry over (`## Verification posture`), run any control that no longer carries over (instruction 6), then go to 7.
2. **One live run at a time.** Only AC-3's GREEN is a live run; AC-3's RED stops at the gates and starts no Worker. Before it, run `ps -o pid,ppid,%cpu,etime,command -p "$(pgrep -d, -f 'wrangler|workerd')"` and record it.
   - An idle orphan is not a run: parent PID 1, 0.0 % CPU, and older than this task.
   - Any other Wrangler or workerd process means a run is active, for example TASK-08's. Wait for it to end, checking once a minute, and record the wait.
   - Never stop or kill a process this task did not start. A Worker that someone else starts after your quiet check does not void a GREEN that passes. Record it under `findings`.
3. **REDs, before any edit.** On the start state, run each verify once with `/bin/sh -c`, from the task worktree's root, and keep its log. Each verify is POSIX sh, holds no `|`, and passes `/bin/sh -n`. At main 86be4a5 (`## Planner probe`, probe 2):
   - AC-1 prints `MERGE-CHECK ... last_main_merged=ed14ff6601a0e0d020ca4452cee47f054f00e75c main_ancestor=1 ... unmerged=1 ...` and exits 1.
   - AC-2 runs the six files while cli.ts holds conflict markers. It prints `NAMED MISSING` for the 11 names that run the CLI, then `missing=11`, and exits 1.
   - AC-3 prints `GATES exit=1` after Biome's parse errors in cli.ts (`packages/action-network-client-generator/src/cli.ts:87:1 parse` and ``Expected an expression for the left hand side of the `<<` operator.``), and exits 1 before the receipt.

   Cycle 1's REDs stand as the history of the first merge. Do not run them again.
4. **Resolve cli.ts by keeping both sides.** Read each side's diff since the last merge base first: `git diff $(git merge-base HEAD MERGE_HEAD) MERGE_HEAD -- <path>` (main's side) and `git diff $(git merge-base HEAD MERGE_HEAD) HEAD -- <path>` (the branch's side). At 86be4a5 that base is ed14ff6. In each hunk, keep every line either side added, and write only the glue needed to join them.
   - **cli.ts at 86be4a5.** The one hunk is in `USAGE`. Keep main's two `module` lines, `"         --out-dir <dir> [--bun <absolute path>] [--exclude <action> ...] [--reserve <action> ...]",` and `"         [--forward-env <NAME> ...] [--check]",`. Then keep this sprint's five lines, from `"       action-network-client-generator emit-openrpc --kind <openapi|trpc> --input <path>",` to `"       action-network-client-generator module-run",`. Drop the branch's old single `module` line that ends in `[--reserve <action> ...] [--check]",`: main replaced it with its two lines, and keeping it would list `--out-dir` and `--check` twice.
   - Main's other `--forward-env` lines in cli.ts merge on their own. Check that all four are there: the header comment's `[--forward-env <NAME> ...]`, `readonly forwardEnv: readonly string[];` in `ModuleCliOptions`, the `case "--forward-env":` branch in `parseModuleArgs`, and `forwardEnv: options.forwardEnv,` in `runModule`.
   - **index.ts and lua-generator.ts** are not unmerged at 86be4a5. Do not edit them. lua-generator.ts arrives as git's clean merge of 394330a's resolution and main's `--forward-env` Lua. If a later main leaves either one unmerged, resolve it by cycle 1's rule. index.ts keeps the export blocks in source-path order: `./network-module.ts`, `./openrpc-emitter.ts`, `./rex-module.ts`. lua-generator.ts is main's file plus this sprint's `` /** @deprecated Use `@hackerpug-ai/rex-codegen` with `module-run` instead. */ `` tags, and main's types get no @deprecated tag.

   Then run `./node_modules/.bin/biome check` on the four write paths, and `bun run typecheck`. Stage cli.ts with `git add`, and conclude the merge with `git commit` and a message such as `merge(main): bring main's --forward-env (v0.3.0) into the sprint branch (TASK-16)`. Never use `--no-verify`, and never amend this commit, 394330a or 4fa57ad.

   At 86be4a5, after the commit, `git diff --numstat main HEAD -- <path>` prints `229 1` for cli.ts, `68 1` for index.ts and `18 2` for lua-generator.ts (this sprint's @deprecated tags alone). `git diff --numstat 4fa57ad27a293781758dce4997dc5a4cd61a3c3f HEAD -- <path>` prints `11 2` for cli.ts and `127 9` for lua-generator.ts, which are main's own ed14ff6..86be4a5 diffs, and nothing for index.ts. A later main changes these numbers.
5. **The builder test needs nothing new.** 4fa57ad already adds `"--no-compile-autoload-dotenv",` and `"--no-compile-autoload-bunfig",` right after `"--compile",` in both arrays of the `resolveCompileArgs` test. Main has not changed the file since ed14ff6 (sha256 79dc497ec13c559a7517f69b109afb6af0e5062f103020eda8ca94972496b09d at ed14ff6 and at 86be4a5).
   - After the merge, check that `git diff --quiet 4fa57ad27a293781758dce4997dc5a4cd61a3c3f HEAD -- packages/action-network-client-generator/test/builder.characterization.test.ts` exits 0.
   - If a later main changes this file, git merges it. Keep both sides, keep the two flags in both arrays, and change nothing else.
   - Never satisfy main's test by removing the flags from builder.ts: this sprint's network-module tests need them.
6. **Controls, on the committed candidate, one at a time.**
   - **AC-1, a stray edit.** Run this in a scratch folder outside the repository:
     - `git clone --quiet --shared /Users/justinrich/Projects/clever-girl <scratch>/c`
     - `git -C <scratch>/c branch --quiet improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust origin/improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust`
     - `git -C <scratch>/c checkout --quiet --detach <candidate SHA>`

     Append the line `// TASK-16 control` to packages/action-network-client-generator/src/config.ts there, and commit it with `git -C <scratch>/c -c user.name=control -c user.email=control@example.invalid commit --quiet -am control`. From `<scratch>/c`, run AC-1's verify. It prints `PROVENANCE <control commit> MISMATCH packages/action-network-client-generator/src/config.ts` and `mismatches=1`, and exits 1. Delete the scratch clone afterwards. The clone has its own `main`, the primary's main at clone time. Never commit in the task worktree for a control.
   - **AC-2, main's cli.ts only (control A).** In the task worktree, run `git show main:packages/action-network-client-generator/src/cli.ts > packages/action-network-client-generator/src/cli.ts`, then AC-2's verify. It prints `NAMED MISSING` for the module-run AC-1, the cli/index.ts AC-2, `emit-openrpc CLI and emitOpenRpc` and `trpc mode keeps every`, then `missing=4`, and exits 1.
   - **AC-2, the trunk's cli.ts only (control B).** Do the same with `git show improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust:packages/action-network-client-generator/src/cli.ts`. It prints `NAMED MISSING` for the four Rex module names, the two `Rex module forward-env` names and `forwardEnv refusals identify the entry by position through the API and the CLI, and write nothing`, then `missing=7`, and exits 1.
   - **AC-2, cycle 1's cli.ts without `--forward-env` (control C).** Do the same with `git show 4fa57ad27a293781758dce4997dc5a4cd61a3c3f:packages/action-network-client-generator/src/cli.ts`. It prints `NAMED MISSING` for the two `Rex module forward-env` names and `forwardEnv refusals identify the entry by position through the API and the CLI, and write nothing`, then `missing=3`, and exits 1.

   After each AC-2 control, run `git checkout HEAD -- packages/action-network-client-generator/src/cli.ts` and confirm that `git status --porcelain` prints nothing. Never commit a control.
7. **GREEN, last, on the commit sent to review.** Run AC-1's, AC-2's and then AC-3's verify once each, on the clean commit that goes to review (`## Verification posture`). AC-3 runs alone (instruction 2). If a verify fails, read its first failing line.
   - A failure that names a write path, a conflict, a provenance mismatch, a missing named test, a type or a lint error is a defect in this task. Fix it in a new commit, then run the GREEN again.
   - Any other failure is reported under `findings` with its log lines. Examples: a Worker that never answers readiness, a child process at its deadline, the engine.e2e watch test under load (`## Risks`), or Home One's suite. Wait until the host is quiet (instruction 2), and run the whole failed verify again once. Attach both logs.
   - Never retry, filter or skip inside a test, and never raise a deadline.
   - After AC-3's GREEN, run `git merge-base --is-ancestor main HEAD` once more and record it. If main moved during the receipt, report blocked (instruction 8) and do not send a stale candidate. If you do not catch it, the driver's own check before review does.
8. **When to report blocked.** Report blocked, with a scope_impact item, in these cases:
   - Main moved after the driver's merge, before or after your GREEN: `main_ancestor=1` with no unmerged file, or a `last_main_merged=` other than `main=`. Name main's new tip. The driver merges it as a further merge commit; never merge it yourself.
   - A file outside `> Files:` is unmerged, or must change for both sides to pass.
   - A real behavioral clash means one side's feature cannot be kept. Name the two tests that cannot both pass.
   - AC-1 prints `PROVENANCE <merge> MISMATCH <path>` for a file both parents changed and nobody edited, because git's merge and `git merge-file -p` disagree (`## Risks`). Attach the diff between `git show <merge>:<path>` and the merge-file output. Never edit the file to match.

   Never resolve a clash by dropping a feature or lowering an assertion.
9. **Boundaries.**
   - Rex stays exactly rex 1.0.1 under the ask-28 isolation terms. Do not install or update Rex.
   - Do not modify Home One (/Users/justinrich/Projects/home-one).
   - Never run `git merge`, `git rebase`, `git reset`, `git push`, `git stash` or `git commit --amend` in the task worktree.
   - Do not edit any task file, SPRINT.md, or any file outside `> Files:`.

## Reading list

1. TASK-16's cycle-1 blocked report and the decision behind this revision: `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-16/cycle-1.blocked.json` and `blocked-decision-c1.json`. Cycle 1's logs are under `TASK-16/evidence/implementer-cycle-1/`.
2. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/owner-answers/toolu_01FTPftHCvZcV9BF2bzeB3Qk-q0.json` and `owner-amendments/q-01-15-decision-0.json`: the owner's q-01-15 answer and the decision behind this task.
3. This task's `## Planner probe`: probe 1 (the first merge, at ed14ff6) and probe 2 (the second merge, at 86be4a5), with the controls already seen failing.
4. cli.ts on each side of the second merge: `git show MERGE_HEAD:packages/action-network-client-generator/src/cli.ts`, `git show HEAD:packages/action-network-client-generator/src/cli.ts`, and each side's diff since the last merge base, `git diff $(git merge-base HEAD MERGE_HEAD) MERGE_HEAD -- <path>` and `git diff $(git merge-base HEAD MERGE_HEAD) HEAD -- <path>`. [PRIMARY]
5. Main's commits, read with `git show --stat <sha>`: 9f1dc91 (Kamino Rex module), 5735498 (rex-action-name.ts) and da5d274 (json-schema.ts), brought in by 394330a; e6dd073, 0b502f7 and 86be4a5 (`--forward-env`, v0.3.0), brought in by this attempt's merge. This sprint's: 7693aba, 5c0e9e4 and a18d078.
6. Main's packages/action-network-client-generator/src/AGENTS.md and test/AGENTS.md: main's layout and test conventions. Read only.
7. The covering tests, read only (line numbers at 86be4a5):
   - Main's: test/rex-module.test.ts (line 454 on; `--forward-env` at 1787 and 1838), test/rex-module.characterization.test.ts (lines 172 and 232; `--forward-env` at 658 and 732), test/lua-generator.characterization.test.ts (lines 305-363; `--forward-env` from 511) and test/builder.characterization.test.ts (line 230).
   - This sprint's: test/network-module.test.ts AC-1 (lines 274-489; the flags at 424-425), AC-2 (lines 776-924; the flags at 900-901) and AC-8 (lines 2852-2932), and test/openrpc-emitter.test.ts AC-1 (line 236), AC-5 (line 1927), AC-7 (line 3349) and TASK-09 (line 3558).
8. TASK-15.md: `## Verification posture` and agent instructions 2 and 6 (the run-alone rule, the GREEN on the exact commit, and what to do with a flake).
9. AGENTS.md (root): `## Verification gates`.

## Coding standards

- Union, not rewrite. Every line in the three src files comes from main's side or this sprint's side, except the glue cli.ts needs to join them.
- No new helper, abstraction, dependency, comment or test, and no reformatting of lines neither side changed.
- The builder test keeps exactly the two flag lines in each of its two arrays that 4fa57ad added, and nothing else changes in it.
- Real services only: real git, a real isolated Rex, real loopback services, real Home One copies and Workers. No mocked process, filesystem or HTTP server.
- Biome 2.6.9 clean (`bun run lint`) and `bun run typecheck` clean.
- Commits made with `git commit`; never `--no-verify`, never amended.

## Planner probe

### Probe 1 (ask-44): the first merge, at main ed14ff6

Kept as written for ask-44. Its AC-1 and AC-2 checks are the earlier forms of this file's verifies.

Probed 2026-12-06 on this Mac (Bun 1.4.2, git 2.50.1, rex 1.0.1, luac on PATH) in throwaway `git clone --shared` copies under the session scratch folder, at trunk 117baef and main ed14ff6, merge base 2f76129. The real trunk, main and ../home-one were not touched. This planner session's hooks refuse a `git merge` command, so git's merge result was taken per file with `git merge-file -p` (trunk, base, main):

- **Conflicts.** cli.ts: 9 hunks, 347 lines. index.ts: 1 hunk, 50 lines. lua-generator.ts: 1 hunk, 9 lines. This matches the owner's trial merge. bun.lock, the package README and src/builder.ts merged cleanly. No file was renamed or deleted on either side. Main changed 41 files and the trunk 81; 6 files changed on both sides.
- **The resolution.** The three files were resolved by keeping both sides, as agent instruction 4 says; their numstats are under `## Verification posture`. Then:
  - `bun install --frozen-lockfile` passed;
  - `bun run lint` passed (Biome 2.6.9, 92 files, no fixes);
  - `bun run typecheck` passed in both workspaces;
  - `bash scripts/check-workflows.sh` exited 0.
- **The one break.** `REX_AUTOSTART=0 bun test packages/action-network-client-generator` gave 219 pass and 1 fail. The failure was builder characterization's `resolveCompileArgs returns exact argv without and with target`: received `--no-compile-autoload-dotenv` and `--no-compile-autoload-bunfig` after `--compile`. With the two flags added to both pinned arrays, the package passed 220 of 220 in 58.6 s.
- **rex-codegen, without Wrangler.** conformance, openrpc-contract, engine.e2e, inputs.e2e, lua-rex.e2e and network-module.e2e gave 69 pass and 1 fail. The failure was engine.e2e's watch test (`## Risks`). The live home-one.e2e and network-chain.e2e were not run: TASK-08's implementer was waiting to start its own live run.
- **AC-2's check, run as written** (its `git diff main HEAD` part read with a file diff, because the probe tree was not committed). On the resolved tree, all 16 names printed `NAMED pass`, 57 tests passed across the 6 files in 19.9 s, and the builder diff was `builder_added=4 builder_removed=0 dotenv=2 bunfig=2`. Each one-sided variant failed:

  | Variant | Bun summary | Missing names |
  |---|---|---|
  | Start state (markers in the three files) | 0 pass, 6 fail | 16 |
  | Merge commit before the builder change | 56 pass, 1 fail | 1: `resolveCompileArgs` |
  | cli.ts as the trunk's | 48 pass, 9 fail | 4: the Rex module AC-27, AC-27, AC-28 and AC-29 tests |
  | cli.ts as main's | 42 pass, 15 fail | 4: module-run AC-1, cli/index.ts AC-2, emit-openrpc CLI, trpc mode |
  | lua-generator.ts as main's | 56 pass, 1 fail | 1: AC-8 `buildClient` |
  | index.ts as the trunk's | 51 pass, 1 fail | 4: the four Rex module tests (rex-module.test.ts cannot import) |
  | index.ts as main's | 56 pass, 1 fail | 1: `all three committed openrpc/fixtures goldens` |
  | builder.ts without the two flags, main's test as is | 56 pass, 1 fail | 1: module-run AC-1 |
- **AC-1's check.** It was run against the staged resolution: the index stood in for HEAD, because the probe could not make a merge commit. It printed 112 PROVENANCE lines: 75 trunk, 34 main and 3 both (bun.lock, the README and builder.ts), with 0 mismatches. Its ancestry and dirty checks failed there, as expected for an uncommitted tree. Neither side's tracked files hold a line starting `<<<<<<< ` or `>>>>>>> `, or one equal to `=======`.
- **AC-3's RED.** With the three conflicted files in place, `bun run lint` failed with `× Expected an export name but instead found '<<'.`, so the gates stopped before any receipt.
- **The three verify strings** pass `/bin/sh -n`, hold no `|` and no `-->`, and the contract's three scenarios pass `validate_scenario.py` with 0 violations.

### Probe 2 (ask-46): the second merge, at main 86be4a5

Probed 2026-12-06 between 11:25 and 11:40 -0700 on this Mac (Bun 1.4.2, git 2.50.1, rex 1.0.1, luac on PATH, load average 12 to 16) in throwaway `git clone --shared` copies under the session scratch folder. Main was at 86be4a5 and the trunk at f83faf7 (90dc637 by the end, which adds only TASK-08.md). The task branch was at 4fa57ad. The real trunk, main, the task worktree and Home One were not touched. This planner session's hooks refuse `git merge` and git's object-writing commands, so:

- the second merge's result was built per file with `git merge-file -p` (4fa57ad, ed14ff6, 86be4a5) in a clone's working tree on 4fa57ad;
- AC-1's verify ran on the real commits 4fa57ad and 394330a, and its lines for the second merge were worked out from the file lists.

What it found:

- **The second merge.** `git merge-base 4fa57ad 86be4a5` is ed14ff6, and main is 3 commits ahead of 4fa57ad. Main changed 11 files. src/cli.ts conflicts in one 11-line hunk in `USAGE` (`git merge-file` exits 1). The package README.md and src/lua-generator.ts changed on both sides and merge cleanly (exit 0). The other 8 changed on main's side only.
- **The resolution.** Instruction 4's resolution of the hunk passed `./node_modules/.bin/biome check` on the four write paths. Its numstats are under `## Verification posture`. Then:
  - `bun install --frozen-lockfile` passed (main's version bump to 0.3.0 needs no lockfile change);
  - `bun run lint` passed (Biome 2.6.9, 92 files, no fixes);
  - `bun run typecheck` passed in both workspaces;
  - `bash scripts/check-workflows.sh` exited 0.
- **AC-2's check, run as written in this file.** On the resolved tree, all 25 names printed `NAMED pass`, 79 tests passed and 0 failed across the 6 files in 37.3 s, and the builder diff was `builder_added=4 builder_removed=0 dotenv=2 bunfig=2`. HEAD was 4fa57ad, whose builder test the merge does not change. Each variant failed:

  | Variant | Bun summary | Missing names |
  |---|---|---|
  | Start state (cli.ts with markers) | 52 pass, 27 fail | 11: the four Rex module tests, the two Rex module forward-env tests, forwardEnv refusals, module-run AC-1, cli/index.ts AC-2, emit-openrpc CLI, trpc mode |
  | cli.ts as main's (control A) | 64 pass, 15 fail | 4: module-run AC-1, cli/index.ts AC-2, emit-openrpc CLI, trpc mode |
  | cli.ts as the trunk's (control B) | 67 pass, 12 fail | 7: the four Rex module tests, the two Rex module forward-env tests, forwardEnv refusals |
  | cli.ts as 4fa57ad's (control C) | 76 pass, 3 fail | 3: the two Rex module forward-env tests, forwardEnv refusals |
  | lua-generator.ts as main's | 78 pass, 1 fail | 1: AC-8 `buildClient` |
  | lua-generator.ts as 4fa57ad's | 5 pass, 22 fail | 22: rex-module.ts cannot load it |
  | index.ts as the trunk's | 71 pass, 1 fail | 6: the four Rex module tests and the two Rex module forward-env tests (rex-module.test.ts cannot import) |
  | index.ts as main's | 78 pass, 1 fail | 1: `all three committed openrpc/fixtures goldens` |
- **AC-1's check, run as written in this file.**
  - On 4fa57ad, with main at 86be4a5: `COMMIT 4fa57ad... parent2=none kind=commit` with no PROVENANCE line, then `COMMIT 394330a... parent1=f83faf7... parent2=ed14ff6... kind=main` with 113 PROVENANCE lines: 3 `both` (bun.lock, README.md, builder.ts), 34 `main` and 76 `first`, and 0 `MISMATCH`. Probe 1's 75 trunk lines are 76 here because f83faf7 added TASK-16.md to the trunk. It ended `MERGE-CHECK ... last_main_merged=ed14ff6601a0e0d020ca4452cee47f054f00e75c main_ancestor=1 trunk_ancestor=0 unmerged=0 dirty=0 markers=0 merges=1 other=0 mismatches=0` and exited 1.
  - On the start state's working tree: `dirty=11`, the same count as git's 10 staged files and 1 unmerged file.
  - The stray-commit control on top of 4fa57ad printed `PROVENANCE 14f3e5238932def82b3d13f9f0c1d4c81030dfba MISMATCH packages/action-network-client-generator/src/config.ts` and `mismatches=1`, and exited 1.
  - For the merge of 86be4a5, the file lists give 1 `both` line (README.md), 8 `main` lines and 78 `first` lines.
- **AC-3's RED.** On the start state, `bun run lint` failed with `packages/action-network-client-generator/src/cli.ts:87:1 parse` and ``× Expected an expression for the left hand side of the `<<` operator.``, and the verify printed `GATES exit=1 dirty=11` with no RECEIPT-CHECK line. The live receipt was not run in this probe.
- **The three verify strings** pass `/bin/sh -n` and hold no `|` and no `-->`. The contract's three scenarios pass `validate_scenario.py` with 0 violations.

## Amendments

- **2026-12-06, ask-46 (revise), from TASK-16's cycle-1 blocked report** (`.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-16/cycle-1.blocked.json`, sha256 `bd30f45517f65dd7b7ebe3fe43227d2ccba6d82df625647f7f2e528f731251a0`, item `TASK-16:blocked:1:scope_impact:0:bd30f45517f65dd7b7ebe3fe43227d2ccba6d82df625647f7f2e528f731251a0`; decision `blocked-decision-c1.json`, sha256 `d2a043e0dcd9f189919f2b9b1a332b28475872b99344cf7c22be14b718332270`, outcome revise). Main moved from ed14ff6 to 86be4a5 (`--forward-env`, v0.3.0) after the driver's merge. So main left HEAD's history, and AC-1 and AC-3 failed closed on 4fa57ad, while AC-2 and the root gates passed there.
  - Changed: the start state. The fixture and the context no longer pin main at ed14ff6 or 61 commits. They record main at 86be4a5 (64 commits), the branch's 394330a and 4fa57ad, and the driver's second `git merge --no-ff main`, stopped on cli.ts alone. The next attempt's REDs run on that state. Cycle 1's RED logs stand as the history of the first merge.
  - Changed: AC-1's verify walks the task's own first-parent commits and checks each merge against its own parents, so it holds for one merge of main or several. It adds two checks: every merge's second parent is a main commit or a trunk commit (`other=0`), and the newest merge of main is of main's tip (`last_main_merged=` equals `main=`). A plain commit that touches a file outside the write paths now fails as `PROVENANCE <commit> MISMATCH <path>`. The old checks all stay: both ancestries, no unmerged file, a clean tree, no conflict marker, and git's own result outside the write paths.
  - Changed: AC-2 names main's nine `--forward-env` tests beside the 16 it already named (25 in all), and its GREEN floor rises from 57 to 79 passing tests. Control C (cycle 1's cli.ts, without `--forward-env`) is new. Controls A and B now expect 4 and 7 missing names.
  - Changed: the context, the verification posture and agent instructions 1 and 3 to 8 state the rule for a main that moves. The driver merges main again as a further merge commit, and the GREEN runs again on the new exact clean commit before review. The ask's rule is AC-1 and AC-3, plus AC-2 when a write path changed. This file keeps its stricter rule that all three run on the commit sent to review, so AC-2 runs again in every case.
  - Changed: Home One is named by its absolute path, /Users/justinrich/Projects/home-one, in the fixture, the log header and agent instructions 1 and 9, as cycle 1's feedback asked. `../home-one` does not resolve from a task worktree, and helpers.ts:541-550 finds Home One beside the primary checkout.
  - Changed: the write-paths table, the out-of-scope list (main's CHANGELOG.md, docs/configuration.md and version), the risks and the reading list now cover the second merge.
  - Unchanged: the objective, the four write paths, AC-3's verify with its live receipt and root gates, the run-alone rule, the stray-edit and one-side controls, the dependencies and the AGENT line. No assertion is lowered.
  - Re-probed 2026-12-06 at main 86be4a5 (`## Planner probe`, probe 2).
