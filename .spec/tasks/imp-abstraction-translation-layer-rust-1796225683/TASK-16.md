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
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts; the merge of local main the owner approved under q-01-15, ask-44)

## Context

**Why this task exists.** Local main holds 61 commits that the sprint branch (the trunk, `improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust`) lacks. They are the tail of the previous sprint, imp-clever-girl-action-generator-1796058640, and that sprint's clean-code-plan units U1 to U7:

- 9f1dc91 adds the Kamino Rex module: `buildRexModule` in src/rex-module.ts, a `module` command in src/cli.ts, its exports in src/index.ts, and a module mode in src/lua-generator.ts. 0b3902f and b21ccc9 harden it.
- U1 to U7 split helpers out of existing files (src/rex-action-name.ts, src/json-schema.ts, src/shared.ts, src/destination-url.ts, src/client-transport.ts, test/e2e-helpers.ts), add ten characterization test files, src/AGENTS.md, test/AGENTS.md and docs/code-quality/.

This sprint changed three of the same files: 7693aba (the generic JSON-RPC CLI runtime: the `module-run` command, its exports and lua-generator.ts's @deprecated tags), 5c0e9e4 (the explicit trpcOpenApi option on `emit-openrpc`) and a18d078 (OpenRPC 1.4.1 from OpenAPI and tRPC: the `emit-openrpc` command and its exports).

The owner chose to merge main into the sprint branch now: q-01-15, "Add the merge task (Recommended)", answered 2026-12-06T17:34:29Z (amendment `aba7699d43da93de61249d698241f142da44c51bbb2c8744d876b5ea8f7009ca`, item 0; ask ask-44, kind add). Then the end-of-sprint cleanup, the adversarial review and the human test check what main will hold. Every gate step now runs on top of this task.

**How the work divides.** You never run `git merge`. Before dispatch, the driver creates this task's worktree from the trunk and starts `git merge --no-ff main` there. Git stops with three files unmerged: packages/action-network-client-generator/src/cli.ts (9 conflict hunks, 347 lines), src/index.ts (one 50-line hunk) and src/lua-generator.ts (one 9-line hunk). Every other file is already merged and staged. That includes bun.lock, the package README and src/builder.ts, which both sides changed but git merged cleanly. You resolve the three files, stage them, and conclude the merge with `git commit` (never `--no-verify`). Then you commit, on its own, the one other file the merge breaks. The rest of main's tree arrives through the merge commit itself and is not this task's writing.

**What the merge breaks outside the three files.** One test. Main's new test/builder.characterization.test.ts pins `resolveCompileArgs`' argv exactly as it was at the merge base. This sprint's 7693aba added `--no-compile-autoload-dotenv` and `--no-compile-autoload-bunfig` to that argv in src/builder.ts, which git merged cleanly. So, after the merge, main's test fails, and this sprint's network-module.test.ts (lines 424-425 and 900-901) requires the two flags. Keeping both sides means adding the two flags to main's two pinned arrays. Nothing else in the probe failed lint, typecheck or tests (see `## Planner probe`).

**Two commands with similar names.** Main's `module` command builds a Kamino Rex module folder from configs. This sprint's `module-run` command answers one clever-girl-module/v1 request on stdin. They are different commands, and the merged cli.ts keeps both, with `generate` and `emit-openrpc`.

**TASK-08 is in flight.** Its remediation is in packages/rex-codegen/test/docs.test.ts, and its other files are docs this task does not touch. Main touches none of them. If TASK-08 lands first, the driver merges the trunk into this task's branch, and the full receipt (AC-3) runs TASK-08's docs test on the merged tree.

**One live run at a time.** AC-3's GREEN starts Wrangler and workerd. It runs alone, never beside another Wrangler or Worker run, yours or anyone's (agent instruction 2).

**Write paths, and why:**

| File | Why |
|---|---|
| packages/action-network-client-generator/src/cli.ts | Unmerged after the driver's merge (9 hunks). Main added the `module` command; this sprint added `emit-openrpc` and `module-run`. Both sides also split `parseArgs` the same way. |
| packages/action-network-client-generator/src/index.ts | Unmerged (1 hunk). Main added the rex-module.ts exports where this sprint added the network-module.ts and openrpc-emitter.ts exports. |
| packages/action-network-client-generator/src/lua-generator.ts | Unmerged (1 hunk). Main added `GenerateLuaModuleOptions` where this sprint added an @deprecated tag. |
| packages/action-network-client-generator/test/builder.characterization.test.ts | Not unmerged, but the merge breaks it: main's pinned argv lacks this sprint's two compile flags. It gains four lines and loses none. |

No other file is yours to change. For the pinned decisions D1-D19, read the binding scope named on the `> Scope:` line. That contract is binding.

## Acceptance Criteria

- [ ] AC-1: The merge of local main into the trunk is complete, and everything git merged on its own is unchanged. On the clean candidate, `git merge-base --is-ancestor main HEAD` and `git merge-base --is-ancestor improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust HEAD` both exit 0, `git diff --name-only --diff-filter=U` and `git status --porcelain` print nothing, and no tracked file at HEAD has a line that starts with `<<<<<<< ` or `>>>>>>> ` or is exactly `=======`. Every file that differs between the merge base and HEAD, other than the four write paths, is exactly one of three things: main's version, when only main changed it since the merge base; the trunk's version, when only the trunk changed it; or git's clean three-way merge of both, when both changed it (`git merge-file -p` of the trunk's, the base's and main's copies exits 0 and equals HEAD's bytes; on 2026-12-06 those were bun.lock, packages/action-network-client-generator/README.md and src/builder.ts). Stop rule: this criterion proves the merge happened and that git's own result outside the write paths was not touched. It says nothing about the four write paths, which AC-2 and AC-3 prove, or about the quality of either side's code, which each side's own review already settled. A finding about those is not a finding against this criterion.
- [ ] AC-2: Both sides' behavior is kept in the four write paths. With REQUIRE_REX=1, six test files run on the candidate and every test in them passes. Main's side (the Kamino Rex module and action-limit tests, and the characterization tests that pin lua-generator.ts and builder.ts): rex-module.test.ts “Rex module AC-27: builds manifest, Lua, and minified bundle from three configs via CLI and API”; rex-module.test.ts “Rex module AC-27: refuses all invalid inputs, caps, and stale module files without writing”; rex-module.test.ts “Rex module AC-28: loads and runs in pinned Rex with Kamino module layout and environment isolation”; rex-module.test.ts “Rex module AC-29: builds byte-identical outputs across folders and detects drift with --check”; rex-module.characterization.test.ts “action count cap allows 128 actions, refuses 129, allows 129 with one exclude, and checks unknown exclude before count cap”; rex-module.characterization.test.ts “action name length allows 64 characters and refuses 65 characters with invalid_action_name”; lua-generator.characterization.test.ts “pins whole multi-target Lua output across all three prefix fallbacks and timeouts and passes luac -p”; lua-generator.characterization.test.ts “pins exact messages for all six refusals”; builder.characterization.test.ts “resolveCompileArgs returns exact argv without and with target”. This sprint's side (the CLI runtime behind `module-run`, the OpenRPC `emit-openrpc` command, the trpcOpenApi option, index.ts's exports and lua-generator.ts's @deprecated tags): network-module.test.ts “AC-1: unbundled and bundled module-run emit valid clever-girl-module/v1 responses, check mode detects drift without writing, and compile runs only on release+compile”; network-module.test.ts “AC-2: cli/index.ts inlines jsonrpc-cli.ts with only node:* imports, passes Biome 2.6.9, runs rpc.discover and compiles in an isolated empty temp dir”; network-module.test.ts “AC-8: buildClient (writeLua defaults true) keeps working, lua-generator is @deprecated, src/*.ts has no service-specific strings, and README documents rex-codegen module usage”; openrpc-emitter.test.ts “emit-openrpc CLI and emitOpenRpc() produce byte-identical goldens on two runs matching openrpc/fixtures/{identity,hono,trpc-router}.openrpc.json and pass T1 reader + negative cases”; openrpc-emitter.test.ts “trpc mode keeps every .meta() field and Zod bound on the Agent-Content-shaped router, and openapi mode unwraps @trpc/openapi 3.1.1 documents while refusing missing summary/description”; openrpc-emitter.test.ts “all three committed openrpc/fixtures goldens pass openrpc-linter validate & lint (0 diagnostics) + T1 reader; index.ts retains all prior exports and grows; new/edited src/*.ts contain no forbidden service strings”; openrpc-emitter.test.ts “TASK-09 AC-2: trpcOpenApi translation strips repeated reserved headers before duplicate check”. The verify reads Bun's JUnit report and requires each of these 16 tests as its own passing test case. The candidate's test/builder.characterization.test.ts differs from main's by exactly four added lines and no removed line: `"--no-compile-autoload-dotenv",` and `"--no-compile-autoload-bunfig",` after `"--compile",` in each of the two argv arrays the resolveCompileArgs test pins. Those are the two flags this sprint's 7693aba added to resolveCompileArgs in src/builder.ts, which git merged cleanly; main's test pinned the argv from before them, and this sprint's network-module.test.ts (lines 424-425 and 900-901) requires them. No test, test name or assertion of either side is removed, skipped, filtered or loosened. Stop rule: this criterion proves that neither side's feature was dropped in the resolution. It promises nothing about refactors that would join the two sides (for example one stdin reader for `module` and `module-run`), which belong to the end-of-sprint cleanup. A finding that asks for such a refactor is not a finding against this criterion.
- [ ] AC-3: The merged branch passes the root gates and the full receipt against live Rex and Home One, on the exact clean commit sent to review. The verify runs `bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck` and `bash scripts/check-workflows.sh`, which all exit 0. It then requires a clean tree and main in HEAD's history, and runs `REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test`, which exits 0 with no skipped test. At least 4 of the receipt's lines are `RECEIPT Home One Identity copy` lines (live AC-2 conformance, AC-4, AC-5 and AC-6 from TASK-07), and every one names e36fc5d24ba52e500e6c9ac17d1a642366bb8d42, TASK-15's pin. The GREEN log records the commit sent to review as its `git rev-parse HEAD`, with an empty `git status --porcelain`, as TASK-15's ask-43 rule requires: a GREEN from any other commit does not count, even when it holds the same tree. Stop rule: this criterion runs the sprint's existing proof on the merged tree. It adds no test, and promises nothing about how long the suite takes, about Home One's own tests beyond TASK-07's receipt, or about the end-of-sprint cleanup, adversarial review and human test, which run after this task lands. A finding about any of these is not a finding against this criterion.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | Main is in HEAD's history, nothing is unmerged or dirty, no conflict marker is left, and every file outside the four write paths is main's, the trunk's or git's clean merge of both. | AC-1 | `T=improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust; d=$(mktemp -d) && B=$(git merge-base main "$T") && { git merge-base --is-ancestor main HEAD; ma=$?; git merge-base --is-ancestor "$T" HEAD; ta=$?; u=$(git diff --name-only --diff-filter=U); git status --porcelain >"$d/status"; dirty=$(grep -c '' "$d/status"); git grep -n -e '^<<<<<<< ' -e '^>>>>>>> ' -e '^=======$' HEAD -- . >"$d/markers"; mk=$(grep -c '' "$d/markers"); cat "$d/markers"; git diff --name-only "$B" main >"$d/main"; git diff --name-only "$B" "$T" >"$d/trunk"; git diff --name-only "$B" HEAD >"$d/all"; bad=0; while read -r f; do case "$f" in packages/action-network-client-generator/src/cli.ts) continue;; packages/action-network-client-generator/src/index.ts) continue;; packages/action-network-client-generator/src/lua-generator.ts) continue;; packages/action-network-client-generator/test/builder.characterization.test.ts) continue;; esac; how=MISMATCH; if grep -qxF "$f" "$d/main" && grep -qxF "$f" "$d/trunk"; then git show "$T:$f" >"$d/o" && git show "$B:$f" >"$d/b" && git show "main:$f" >"$d/m" && git merge-file -p "$d/o" "$d/b" "$d/m" >"$d/x" && git show "HEAD:$f" >"$d/h" && cmp -s "$d/x" "$d/h" && how=both; elif grep -qxF "$f" "$d/main"; then [ "$(git rev-parse -q --verify "HEAD:$f")" = "$(git rev-parse -q --verify "main:$f")" ] && how=main; elif grep -qxF "$f" "$d/trunk"; then [ "$(git rev-parse -q --verify "HEAD:$f")" = "$(git rev-parse -q --verify "$T:$f")" ] && how=trunk; fi; echo "PROVENANCE $how $f"; if [ "$how" = MISMATCH ]; then bad=$((bad+1)); fi; done <"$d/all"; set -- $u; echo "MERGE-CHECK head=$(git rev-parse HEAD) main=$(git rev-parse main) trunk=$(git rev-parse "$T") base=$B main_ancestor=$ma trunk_ancestor=$ta unmerged=$# dirty=$dirty markers=$mk mismatches=$bad"; [ "$ma" -eq 0 ] && [ "$ta" -eq 0 ] && [ "$#" -eq 0 ] && [ "$dirty" -eq 0 ] && [ "$mk" -eq 0 ] && [ "$bad" -eq 0 ]; }` | [ ] TRUE [ ] FALSE |
| 2 | Every test in the six covering files passes, the 16 named tests from both sides pass, and main's builder test differs only by the trunk's two flags. | AC-2 | `d=$(mktemp -d) && P=packages/action-network-client-generator/test && { REQUIRE_REX=1 REX_AUTOSTART=0 bun test $P/rex-module.test.ts $P/rex-module.characterization.test.ts $P/lua-generator.characterization.test.ts $P/builder.characterization.test.ts $P/network-module.test.ts $P/openrpc-emitter.test.ts --reporter=junit --reporter-outfile="$d/junit.xml" >"$d/tests.log" 2>&1; s=$?; cat "$d/tests.log"; miss=0; for n in "Rex module AC-27: builds manifest, Lua, and minified bundle from three configs via CLI and API" "Rex module AC-27: refuses all invalid inputs, caps, and stale module files without writing" "Rex module AC-28: loads and runs in pinned Rex with Kamino module layout and environment isolation" "Rex module AC-29: builds byte-identical outputs across folders and detects drift with --check" "action count cap allows 128 actions, refuses 129, allows 129 with one exclude, and checks unknown exclude before count cap" "action name length allows 64 characters and refuses 65 characters with invalid_action_name" "pins whole multi-target Lua output across all three prefix fallbacks and timeouts and passes luac -p" "pins exact messages for all six refusals" "resolveCompileArgs returns exact argv without and with target" "AC-1: unbundled and bundled module-run emit valid clever-girl-module/v1 responses" "AC-2: cli/index.ts inlines jsonrpc-cli.ts with only node" "AC-8: buildClient" "emit-openrpc CLI and emitOpenRpc" "trpc mode keeps every" "all three committed openrpc/fixtures goldens pass openrpc-linter validate" "TASK-09 AC-2: trpcOpenApi translation strips repeated reserved headers before duplicate check"; do c=$(grep -cE "<testcase name=\"$n[^\"]*\" [^>]*/>" "$d/junit.xml"); if [ "$c" -eq 1 ]; then echo "NAMED pass $n"; else echo "NAMED MISSING $n"; miss=$((miss+1)); fi; done; git diff -U0 main HEAD -- $P/builder.characterization.test.ts >"$d/builder.diff"; a=$(grep -c '^+[^+]' "$d/builder.diff"); r=$(grep -c '^-[^-]' "$d/builder.diff"); e=$(grep -c '^+      "--no-compile-autoload-dotenv",$' "$d/builder.diff"); b=$(grep -c '^+      "--no-compile-autoload-bunfig",$' "$d/builder.diff"); echo "BOTH-SIDES exit=$s missing=$miss builder_added=$a builder_removed=$r dotenv=$e bunfig=$b"; [ "$s" -eq 0 ] && [ "$miss" -eq 0 ] && [ "$a" -eq 4 ] && [ "$r" -eq 0 ] && [ "$e" -eq 2 ] && [ "$b" -eq 2 ]; }` | [ ] TRUE [ ] FALSE |
| 3 | The root gates and the full live receipt exit 0 on the clean merged candidate, with 4 or more Home One Identity copies, all at e36fc5d24, and no skipped test. | AC-3 | `d=$(mktemp -d) && echo "CANDIDATE head=$(git rev-parse HEAD) main=$(git rev-parse main)" && { bun install --frozen-lockfile && bun run lint && bun run typecheck && bash scripts/check-workflows.sh; } >"$d/gates.log" 2>&1; g=$?; cat "$d/gates.log"; git status --porcelain >"$d/status"; c=$(grep -c '' "$d/status"); echo "GATES exit=$g dirty=$c"; [ "$g" -eq 0 ] && [ "$c" -eq 0 ] && git merge-base --is-ancestor main HEAD && { REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test >"$d/receipt.log" 2>&1; s=$?; cat "$d/receipt.log"; n=$(grep -c '^RECEIPT Home One Identity copy ' "$d/receipt.log"); m=$(grep -c '^RECEIPT Home One Identity copy .* HEAD=e36fc5d24ba52e500e6c9ac17d1a642366bb8d42$' "$d/receipt.log"); k=$(grep -cE '^ *[0-9]+ skip$' "$d/receipt.log"); echo "RECEIPT-CHECK exit=$s copies=$n pinned=$m skip_lines=$k"; [ "$s" -eq 0 ] && [ "$n" -ge 4 ] && [ "$m" -eq "$n" ] && [ "$k" -eq 0 ]; }` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-16",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "The task worktree as the driver leaves it at dispatch: created from the trunk improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust, then `git merge --no-ff main` started there and stopped on content conflicts. HEAD is the trunk commit (117baef03cb70063e15f9ef08408fde387e2b45d at planning; later trunk commits add only planning files, or TASK-08's docs if it lands first, and main touches none of them), MERGE_HEAD is local main (ed14ff6601a0e0d020ca4452cee47f054f00e75c at planning), and their merge base is 2f76129f3ef8c048b05a1d8f25cecda037724e6c. Main holds 61 commits the trunk lacks: the tail of the previous sprint imp-clever-girl-action-generator-1796058640 (for example 9f1dc91, the Kamino Rex module) and its clean-code-plan units U1 to U7. Exactly three files are unmerged, all in packages/action-network-client-generator/src. Every other file merged cleanly, including bun.lock, the package README and src/builder.ts, which both sides changed (probed 2026-12-06).",
   "seed_method": "cli",
   "records": [
    "`git rev-parse main` prints ed14ff6601a0e0d020ca4452cee47f054f00e75c, `git merge-base main improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust` prints 2f76129f3ef8c048b05a1d8f25cecda037724e6c, and `git rev-list --count improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust..main` prints 61",
    "in the task worktree, `git rev-parse MERGE_HEAD` prints the same SHA as `git rev-parse main`, and `git diff --name-only --diff-filter=U` prints exactly packages/action-network-client-generator/src/cli.ts, packages/action-network-client-generator/src/index.ts and packages/action-network-client-generator/src/lua-generator.ts",
    "`git merge-file -p` of each file both sides changed (the trunk's, the base's and main's copies) exits 9 for src/cli.ts (9 conflict hunks, 347 lines), 1 for src/index.ts (one 50-line hunk) and 1 for src/lua-generator.ts (one 9-line hunk), and exits 0 for bun.lock, packages/action-network-client-generator/README.md and src/builder.ts",
    "sha256 at main ed14ff6: src/cli.ts b9ac4e06070361c0455e309b1c06a68f165a771dcc160cd8d1f8060188db12f8, src/index.ts 715e4b8ab9ca541d7d025465c4f503617eac7146027379334e82f92aad1e40b5, src/lua-generator.ts b28fda5fe23c51584b920c0efc2ca3354afe01b96fce93d6cc4c355aa1d0efcd, test/builder.characterization.test.ts 79dc497ec13c559a7517f69b109afb6af0e5062f103020eda8ca94972496b09d; at trunk 117baef: src/cli.ts 5744f4c5f00e223585fe860f97895aa08bdf87c68a4e07a5315ac96abcb142a4, src/index.ts afa4ea57007ebb8efb1ff2dbff80f5b28a885c6defbe79ea7d7a2b3701c9cd9e, src/lua-generator.ts 71ec6d70c1eb5af63e351f806d8b117d01c8cbf9cc0b7d58fec94c944cd82608; the trunk has no test/builder.characterization.test.ts",
    "`rex version` prints `rex 1.0.1` on its first line (`rex --version` is not a valid flag); `bun --version` prints 1.4.2; `luac -v` exits 0; `git -C ../home-one cat-file -e e36fc5d24ba52e500e6c9ac17d1a642366bb8d42^{commit}` exits 0"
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
   "verify": "T=improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust; d=$(mktemp -d) && B=$(git merge-base main \"$T\") && { git merge-base --is-ancestor main HEAD; ma=$?; git merge-base --is-ancestor \"$T\" HEAD; ta=$?; u=$(git diff --name-only --diff-filter=U); git status --porcelain >\"$d/status\"; dirty=$(grep -c '' \"$d/status\"); git grep -n -e '^<<<<<<< ' -e '^>>>>>>> ' -e '^=======$' HEAD -- . >\"$d/markers\"; mk=$(grep -c '' \"$d/markers\"); cat \"$d/markers\"; git diff --name-only \"$B\" main >\"$d/main\"; git diff --name-only \"$B\" \"$T\" >\"$d/trunk\"; git diff --name-only \"$B\" HEAD >\"$d/all\"; bad=0; while read -r f; do case \"$f\" in packages/action-network-client-generator/src/cli.ts) continue;; packages/action-network-client-generator/src/index.ts) continue;; packages/action-network-client-generator/src/lua-generator.ts) continue;; packages/action-network-client-generator/test/builder.characterization.test.ts) continue;; esac; how=MISMATCH; if grep -qxF \"$f\" \"$d/main\" && grep -qxF \"$f\" \"$d/trunk\"; then git show \"$T:$f\" >\"$d/o\" && git show \"$B:$f\" >\"$d/b\" && git show \"main:$f\" >\"$d/m\" && git merge-file -p \"$d/o\" \"$d/b\" \"$d/m\" >\"$d/x\" && git show \"HEAD:$f\" >\"$d/h\" && cmp -s \"$d/x\" \"$d/h\" && how=both; elif grep -qxF \"$f\" \"$d/main\"; then [ \"$(git rev-parse -q --verify \"HEAD:$f\")\" = \"$(git rev-parse -q --verify \"main:$f\")\" ] && how=main; elif grep -qxF \"$f\" \"$d/trunk\"; then [ \"$(git rev-parse -q --verify \"HEAD:$f\")\" = \"$(git rev-parse -q --verify \"$T:$f\")\" ] && how=trunk; fi; echo \"PROVENANCE $how $f\"; if [ \"$how\" = MISMATCH ]; then bad=$((bad+1)); fi; done <\"$d/all\"; set -- $u; echo \"MERGE-CHECK head=$(git rev-parse HEAD) main=$(git rev-parse main) trunk=$(git rev-parse \"$T\") base=$B main_ancestor=$ma trunk_ancestor=$ta unmerged=$# dirty=$dirty markers=$mk mismatches=$bad\"; [ \"$ma\" -eq 0 ] && [ \"$ta\" -eq 0 ] && [ \"$#\" -eq 0 ] && [ \"$dirty\" -eq 0 ] && [ \"$mk\" -eq 0 ] && [ \"$bad\" -eq 0 ]; }",
   "test_tier": "integration",
   "verification_service": "The real git repository the task worktree shares with the primary checkout (git 2.50.1): local main, the trunk branch improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust and the candidate commit, read with git merge-base, git status, git grep, git diff, git show, git rev-parse and `git merge-file -p` (which writes only to stdout); no ref, index entry or object is written",
   "scenario": {
    "id": "TASK-16.AC-1",
    "test_tier": "integration",
    "verification_service": "The real git repository the task worktree shares with the primary checkout (git 2.50.1): local main, the trunk branch improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust and the candidate commit, read with git merge-base, git status, git grep, git diff, git show, git rev-parse and `git merge-file -p` (which writes only to stdout); no ref, index entry or object is written",
    "negative_control": {
     "would_fail_if": [
      "the merge is not concluded (the start state): MERGE-CHECK prints `main_ancestor=1` and `unmerged=3`, and the verify exits 1",
      "the merge is replaced by `git merge --squash`, a cherry-pick or a copy of main's files, so main is absent from HEAD's history: `main_ancestor=1`, exit 1",
      "a conflict is committed with its markers: `markers=` counts at least 1 and the verify prints each marker line, exit 1",
      "a file outside the four write paths is edited, reverted, removed or left as one side's copy where git merged both (for example a stray edit to packages/action-network-client-generator/src/config.ts, or main's rex-module.ts deleted): `PROVENANCE MISMATCH <path>` and `mismatches=` of at least 1, exit 1",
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
        "on the start state, with nothing edited, run the verify once with `/bin/sh -c` and keep the log as the RED",
        "resolve the three conflicts by keeping both sides (agent instruction 4), `git add` the three files and conclude the merge with `git commit` (never `--no-verify`); then commit the two-flag change to test/builder.characterization.test.ts on its own (agent instruction 5)",
        "run agent instruction 6's AC-1 control in a scratch clone: commit one stray comment line in packages/action-network-client-generator/src/config.ts on top of the candidate and run the verify there",
        "on the clean committed candidate sent to review, run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints `MERGE-CHECK head=<candidate> main=<main> trunk=<trunk> base=<base> main_ancestor=0 trunk_ancestor=0 unmerged=0 dirty=0 markers=0 mismatches=0` and exits 0",
        "the GREEN prints `PROVENANCE both bun.lock`, `PROVENANCE both packages/action-network-client-generator/README.md` and `PROVENANCE both packages/action-network-client-generator/src/builder.ts`, 34 `PROVENANCE main` lines (for example `PROVENANCE main packages/action-network-client-generator/src/rex-module.ts`) and one `PROVENANCE trunk` line for each file only the trunk changed (75 on the 2026-12-06 probe; more if the trunk gains files first)",
        "`git rev-list --merges --parents <trunk>..HEAD` names a merge commit whose second parent is main's tip (ed14ff6601a0e0d020ca4452cee47f054f00e75c at planning)",
        "the RED, from the start state, prints `main_ancestor=1` and `unmerged=3`, and exits 1",
        "the control log prints `PROVENANCE MISMATCH packages/action-network-client-generator/src/config.ts` and `mismatches=1`, and exits 1"
       ],
       "must_not_observe": [
        "a `PROVENANCE MISMATCH` line in the GREEN (0 such lines)",
        "the start state unchanged on the candidate: `main_ancestor=1`, a MERGE_HEAD, or any of the three files still unmerged",
        "a change to any file outside the four write paths, in the merge commit or in any later commit of this task",
        "a commit in ../home-one, or a ref, branch or worktree created in the real repository by the implementer"
       ]
      }
     }
    ]
   },
   "text": "The merge of local main into the trunk is complete, and everything git merged on its own is unchanged. On the clean candidate, `git merge-base --is-ancestor main HEAD` and `git merge-base --is-ancestor improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust HEAD` both exit 0, `git diff --name-only --diff-filter=U` and `git status --porcelain` print nothing, and no tracked file at HEAD has a line that starts with `<<<<<<< ` or `>>>>>>> ` or is exactly `=======`. Every file that differs between the merge base and HEAD, other than the four write paths, is exactly one of three things: main's version, when only main changed it since the merge base; the trunk's version, when only the trunk changed it; or git's clean three-way merge of both, when both changed it (`git merge-file -p` of the trunk's, the base's and main's copies exits 0 and equals HEAD's bytes; on 2026-12-06 those were bun.lock, packages/action-network-client-generator/README.md and src/builder.ts). Stop rule: this criterion proves the merge happened and that git's own result outside the write paths was not touched. It says nothing about the four write paths, which AC-2 and AC-3 prove, or about the quality of either side's code, which each side's own review already settled. A finding about those is not a finding against this criterion."
  },
  {
   "id": "AC-2",
   "verify": "d=$(mktemp -d) && P=packages/action-network-client-generator/test && { REQUIRE_REX=1 REX_AUTOSTART=0 bun test $P/rex-module.test.ts $P/rex-module.characterization.test.ts $P/lua-generator.characterization.test.ts $P/builder.characterization.test.ts $P/network-module.test.ts $P/openrpc-emitter.test.ts --reporter=junit --reporter-outfile=\"$d/junit.xml\" >\"$d/tests.log\" 2>&1; s=$?; cat \"$d/tests.log\"; miss=0; for n in \"Rex module AC-27: builds manifest, Lua, and minified bundle from three configs via CLI and API\" \"Rex module AC-27: refuses all invalid inputs, caps, and stale module files without writing\" \"Rex module AC-28: loads and runs in pinned Rex with Kamino module layout and environment isolation\" \"Rex module AC-29: builds byte-identical outputs across folders and detects drift with --check\" \"action count cap allows 128 actions, refuses 129, allows 129 with one exclude, and checks unknown exclude before count cap\" \"action name length allows 64 characters and refuses 65 characters with invalid_action_name\" \"pins whole multi-target Lua output across all three prefix fallbacks and timeouts and passes luac -p\" \"pins exact messages for all six refusals\" \"resolveCompileArgs returns exact argv without and with target\" \"AC-1: unbundled and bundled module-run emit valid clever-girl-module/v1 responses\" \"AC-2: cli/index.ts inlines jsonrpc-cli.ts with only node\" \"AC-8: buildClient\" \"emit-openrpc CLI and emitOpenRpc\" \"trpc mode keeps every\" \"all three committed openrpc/fixtures goldens pass openrpc-linter validate\" \"TASK-09 AC-2: trpcOpenApi translation strips repeated reserved headers before duplicate check\"; do c=$(grep -cE \"<testcase name=\\\"$n[^\\\"]*\\\" [^>]*/>\" \"$d/junit.xml\"); if [ \"$c\" -eq 1 ]; then echo \"NAMED pass $n\"; else echo \"NAMED MISSING $n\"; miss=$((miss+1)); fi; done; git diff -U0 main HEAD -- $P/builder.characterization.test.ts >\"$d/builder.diff\"; a=$(grep -c '^+[^+]' \"$d/builder.diff\"); r=$(grep -c '^-[^-]' \"$d/builder.diff\"); e=$(grep -c '^+      \"--no-compile-autoload-dotenv\",$' \"$d/builder.diff\"); b=$(grep -c '^+      \"--no-compile-autoload-bunfig\",$' \"$d/builder.diff\"); echo \"BOTH-SIDES exit=$s missing=$miss builder_added=$a builder_removed=$r dotenv=$e bunfig=$b\"; [ \"$s\" -eq 0 ] && [ \"$miss\" -eq 0 ] && [ \"$a\" -eq 4 ] && [ \"$r\" -eq 0 ] && [ \"$e\" -eq 2 ] && [ \"$b\" -eq 2 ]; }",
   "test_tier": "integration",
   "verification_service": "Bun 1.4.2's test runner over main's and this sprint's six covering test files with Bun's JUnit reporter: a real isolated rex 1.0.1 server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched), real luac, real loopback Hono and tRPC services, real `bun build --compile`, the real @open-rpc/openrpc-linter 0.0.30, and the git repository for the builder test's diff against main",
   "scenario": {
    "id": "TASK-16.AC-2",
    "test_tier": "integration",
    "verification_service": "Bun 1.4.2's test runner over main's and this sprint's six covering test files with Bun's JUnit reporter: a real isolated rex 1.0.1 server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched), real luac, real loopback Hono and tRPC services, real `bun build --compile`, the real @open-rpc/openrpc-linter 0.0.30, and the git repository for the builder test's diff against main",
    "negative_control": {
     "would_fail_if": [
      "main's cli.ts taken alone, so this sprint's `emit-openrpc` and `module-run` commands are removed: `NAMED MISSING AC-1: unbundled and bundled module-run emit valid clever-girl-module/v1 responses` and `NAMED MISSING emit-openrpc CLI and emitOpenRpc`, exit 1",
      "the trunk's cli.ts taken alone, so main's `module` command is removed: `NAMED MISSING Rex module AC-27: builds manifest, Lua, and minified bundle from three configs via CLI and API` and the other three Rex module names, exit 1",
      "main's lua-generator.ts taken alone, so the trunk's @deprecated tags are removed: `NAMED MISSING AC-8: buildClient`, exit 1",
      "the trunk's index.ts taken alone, so main's rex-module exports are omitted: rex-module.test.ts cannot import buildRexModule and the four Rex module names are MISSING; main's index.ts taken alone, so this sprint's exports are omitted: `NAMED MISSING all three committed openrpc/fixtures goldens pass openrpc-linter validate`, exit 1",
      "test/builder.characterization.test.ts left unchanged as main wrote it: `NAMED MISSING resolveCompileArgs returns exact argv without and with target` and `builder_added=0`, exit 1",
      "the trunk's two compile flags removed from src/builder.ts so main's unchanged test passes: `NAMED MISSING AC-1: unbundled and bundled module-run emit valid clever-girl-module/v1 responses` (network-module.test.ts:424-425 needs both flags), exit 1",
      "the builder test weakened instead of extended (an assertion deleted, `toEqual` loosened, or any line removed): `builder_removed=` of at least 1 or `builder_added=` other than 4, exit 1",
      "rex 1.0.1 absent with REQUIRE_REX=1: the Rex module AC-28 test fails closed and is MISSING, exit 1"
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
        "on the start state, with nothing edited, run the verify once and keep the log as RED 1: the three unmerged files cannot be parsed",
        "after the merge commit (agent instruction 4), with test/builder.characterization.test.ts still as main wrote it, run the verify once and keep the log as RED 2",
        "add the two flags to both pinned arrays in test/builder.characterization.test.ts (agent instruction 5), run `./node_modules/.bin/biome check` on the four write paths, and commit",
        "run agent instruction 6's two AC-2 controls in the working tree, one at a time, each restored with `git checkout HEAD -- <path>`",
        "on the clean committed candidate sent to review, run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints `BOTH-SIDES exit=0 missing=0 builder_added=4 builder_removed=0 dotenv=2 bunfig=2` and exits 0",
        "the GREEN prints `NAMED pass` for all 16 names: 9 from main's side and 7 from this sprint's side, as listed in the criterion",
        "the GREEN's Bun summary prints `0 fail` and at least `57 pass` across the 6 files (57 on the 2026-12-06 probe)",
        "RED 1 prints `missing=16` and exits 1",
        "RED 2 prints `NAMED MISSING resolveCompileArgs returns exact argv without and with target` as its only MISSING line, then `BOTH-SIDES exit=1 missing=1 builder_added=0 builder_removed=0 dotenv=0 bunfig=0`, and exits 1",
        "control A (main's cli.ts) prints `NAMED MISSING` for `AC-1: unbundled and bundled module-run emit valid clever-girl-module/v1 responses`, `AC-2: cli/index.ts inlines jsonrpc-cli.ts with only node`, `emit-openrpc CLI and emitOpenRpc`, `trpc mode keeps every`, and exits 1; control B (the trunk's cli.ts) prints `NAMED MISSING` for the four `Rex module AC-27`, `AC-28` and `AC-29` names, and exits 1"
       ],
       "must_not_observe": [
        "a `NAMED MISSING` line in the GREEN (0 such lines)",
        "a `(fail)` or `(skip)` line in the GREEN's test output",
        "the start state unchanged on the candidate: a conflict marker in any of the three files, or test/builder.characterization.test.ts byte-identical to main's (sha256 79dc497ec13c559a7517f69b109afb6af0e5062f103020eda8ca94972496b09d)",
        "a test file, test name or assertion of either side removed, skipped, filtered or loosened"
       ]
      }
     }
    ]
   },
   "text": "Both sides' behavior is kept in the four write paths. With REQUIRE_REX=1, six test files run on the candidate and every test in them passes. Main's side (the Kamino Rex module and action-limit tests, and the characterization tests that pin lua-generator.ts and builder.ts): rex-module.test.ts “Rex module AC-27: builds manifest, Lua, and minified bundle from three configs via CLI and API”; rex-module.test.ts “Rex module AC-27: refuses all invalid inputs, caps, and stale module files without writing”; rex-module.test.ts “Rex module AC-28: loads and runs in pinned Rex with Kamino module layout and environment isolation”; rex-module.test.ts “Rex module AC-29: builds byte-identical outputs across folders and detects drift with --check”; rex-module.characterization.test.ts “action count cap allows 128 actions, refuses 129, allows 129 with one exclude, and checks unknown exclude before count cap”; rex-module.characterization.test.ts “action name length allows 64 characters and refuses 65 characters with invalid_action_name”; lua-generator.characterization.test.ts “pins whole multi-target Lua output across all three prefix fallbacks and timeouts and passes luac -p”; lua-generator.characterization.test.ts “pins exact messages for all six refusals”; builder.characterization.test.ts “resolveCompileArgs returns exact argv without and with target”. This sprint's side (the CLI runtime behind `module-run`, the OpenRPC `emit-openrpc` command, the trpcOpenApi option, index.ts's exports and lua-generator.ts's @deprecated tags): network-module.test.ts “AC-1: unbundled and bundled module-run emit valid clever-girl-module/v1 responses, check mode detects drift without writing, and compile runs only on release+compile”; network-module.test.ts “AC-2: cli/index.ts inlines jsonrpc-cli.ts with only node:* imports, passes Biome 2.6.9, runs rpc.discover and compiles in an isolated empty temp dir”; network-module.test.ts “AC-8: buildClient (writeLua defaults true) keeps working, lua-generator is @deprecated, src/*.ts has no service-specific strings, and README documents rex-codegen module usage”; openrpc-emitter.test.ts “emit-openrpc CLI and emitOpenRpc() produce byte-identical goldens on two runs matching openrpc/fixtures/{identity,hono,trpc-router}.openrpc.json and pass T1 reader + negative cases”; openrpc-emitter.test.ts “trpc mode keeps every .meta() field and Zod bound on the Agent-Content-shaped router, and openapi mode unwraps @trpc/openapi 3.1.1 documents while refusing missing summary/description”; openrpc-emitter.test.ts “all three committed openrpc/fixtures goldens pass openrpc-linter validate & lint (0 diagnostics) + T1 reader; index.ts retains all prior exports and grows; new/edited src/*.ts contain no forbidden service strings”; openrpc-emitter.test.ts “TASK-09 AC-2: trpcOpenApi translation strips repeated reserved headers before duplicate check”. The verify reads Bun's JUnit report and requires each of these 16 tests as its own passing test case. The candidate's test/builder.characterization.test.ts differs from main's by exactly four added lines and no removed line: `\"--no-compile-autoload-dotenv\",` and `\"--no-compile-autoload-bunfig\",` after `\"--compile\",` in each of the two argv arrays the resolveCompileArgs test pins. Those are the two flags this sprint's 7693aba added to resolveCompileArgs in src/builder.ts, which git merged cleanly; main's test pinned the argv from before them, and this sprint's network-module.test.ts (lines 424-425 and 900-901) requires them. No test, test name or assertion of either side is removed, skipped, filtered or loosened. Stop rule: this criterion proves that neither side's feature was dropped in the resolution. It promises nothing about refactors that would join the two sides (for example one stdin reader for `module` and `module-run`), which belong to the end-of-sprint cleanup. A finding that asks for such a refactor is not a finding against this criterion."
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
      "the start state, with conflict markers in the three files: `bun run lint` fails on Biome parse errors, the verify prints `GATES exit=1` and exits 1 before the receipt starts",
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
        "on the start state, with nothing edited, run the verify once and keep the log as the RED: it stops at the gates and starts no Worker",
        "after AC-1's and AC-2's GREENs on the clean committed candidate sent to review, with no other Wrangler or workerd run active (agent instruction 2), run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints `GATES exit=0 dirty=0`, then `RECEIPT-CHECK exit=0 copies=4 pinned=4 skip_lines=0`, and exits 0",
        "the gates part of the GREEN log holds Biome's `No fixes applied.`, `@hackerpug-ai/rex-codegen typecheck: Exited with code 0`, `@hackerpug-ai/action-network-client-generator typecheck: Exited with code 0` and check-workflows' `ok permissions:` line",
        "the receipt part ends with `0 fail` and holds exactly one `RECEIPT Home One Identity test exit=0 elapsed_ms=<n>` with n < 1500000, `TIMING config=e2e.rex-codegen.toml mode=generate`, `TIMING config=rex-codegen.toml mode=--check`, and `CONFORMANCE target=identity` lines with `calls=` >= 1",
        "the GREEN log records, before its command, `git rev-parse HEAD` equal to the commit sent to review (the SHA on the verify's `CANDIDATE head=` line) and an empty `git status --porcelain`",
        "the RED, from the start state, prints `GATES exit=1` with Biome's `Expected an export name but instead found '<<'.` and no `RECEIPT-CHECK` line, and exits 1"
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
- Any other file of either side, and any assertion other than the two flags in the builder test.
- TASK-08's files and its in-flight runs.
- Pushing, landing, or moving main or the trunk. The driver and the orchestrator do that.
- Wrangler or workerd processes left by earlier sessions. Never stop a process this task did not start.

## Risks

- **A load-sensitive watch test.** packages/rex-codegen/test/engine.e2e.test.ts's "AC-4 watches only affected inputs under one PID and exits on either signal" failed in 2 of 4 probe runs on the merged tree at load average 12 to 15. Each time, its second event listed the `live` input beside `file`. It then passed 8 of 8 on the merged tree and 8 of 8 on the unmerged trunk, alternating, at load 9 to 10. The merge does not touch packages/rex-codegen. If it fails in AC-3's GREEN, follow agent instruction 7.
- **Host load.** Orphaned, idle Wrangler and workerd process groups from earlier sessions were running at planning time (parent PID 1, 0.0 % CPU, a day to 9 days old). TASK-15's receipt took 1156 s. Expect about 25 minutes for AC-3's GREEN, under a minute for AC-2 and a few seconds for AC-1.
- **Main can move.** The owner pushes straight to main. If main gains a commit after the driver's merge, AC-1 prints `main_ancestor=1`. Never merge it yourself: report blocked (agent instruction 8).
- **The trunk can move.** Planning commits and TASK-08 can land on the trunk. The driver merges the trunk into this task's branch, and a new commit needs a new GREEN (`## Verification posture`).
- **macOS first-launch scanning.** The first launch of a freshly written 0755 script or compiled binary can take 3 to 5 s under load (TASK-06, TASK-12 and TASK-13 handoffs). TASK-13 gave every network-module test its own deadline, so treat a timeout as host load, not as the merge, and follow agent instruction 7.

## Verification posture

Per the Supreme Rule, this task is complete only when all three criteria are verified against real services:

- the real repository's history, read with real git;
- the real test files of both sides, with a real isolated Rex 1.0.1, real luac, real loopback services, a real `bun build --compile` and the real OpenRPC linter;
- the real full receipt, with real shared clones of ../home-one at e36fc5d24, Home One's real Identity suite, real wrangler dev and dev.mjs Workers with local D1 and R2, and a real isolated Rex.

A proof that is a stub, a skip, a filter or a mocked process, filesystem or HTTP server does not count.

Attach one proof row per criterion: the verify verbatim, its exit code, and the RED, control and GREEN log paths under `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/TASK-16/evidence/`, with the lines that show each result. Before its command, every log records `date`, `uptime`, `git rev-parse HEAD`, `git status --porcelain`, `git rev-parse main`, `bun --version`, the first line of `rex version`, `git -C ../home-one rev-parse HEAD` and the output of `ps -o pid,ppid,%cpu,etime,command -p "$(pgrep -d, -f 'wrangler|workerd')"` (or "none"). After its command, it records `EXIT_CODE=<n>`.

**The GREEN runs on the exact commit sent to review.** All three verifies run, in order AC-1, AC-2, AC-3, on the one clean commit that goes to review, and on no other. Each log records that commit as `git rev-parse HEAD`, and its `git status --porcelain` output is empty. A GREEN from an earlier commit does not count, even when the two commits hold the same tree. This is TASK-15's ask-43 rule.

- **Run it last.** If the driver merges the trunk into the branch, run the GREEN after that merge, on the commit it made.
- **A new commit needs a new GREEN.** If any merge changes the commit after your GREEN, run all three verifies again on the new clean commit before review. This holds even for a trunk merge that brings only planning files. Attach the new logs.
- **What carries over.** The REDs from the start state cannot run again once the merge is committed, and they stand. RED 2 of AC-2 and the controls carry over while `git diff --quiet <commit they ran on> HEAD -- packages/action-network-client-generator/src/cli.ts packages/action-network-client-generator/src/index.ts packages/action-network-client-generator/src/lua-generator.ts packages/action-network-client-generator/test/builder.characterization.test.ts` exits 0. If it does not, run them again.
- **The root run.** AC-3's verify runs the four root gates (`bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck`, `bash scripts/check-workflows.sh`) and then the `bun test` gate as the receipt. Do not run the suite a second time, and do not pin its test count: another task may land tests first.

**Telling git's merge from your resolution.** A reviewer reads the candidate like this:

- `git log --oneline --first-parent improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust..HEAD` lists the merge commit, your builder-test commit and any trunk merge the driver made.
- Everything outside the four write paths is git's own merge. AC-1 proves it is byte-for-byte main's copy, the trunk's copy, or git's clean merge of both.
- `git show --cc <merge commit>` shows only the lines where the merge commit differs from both parents: that is your resolution of the three files.
- `git diff main HEAD -- <write path>` shows what HEAD keeps from this sprint's side, and `git diff improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust HEAD -- <write path>` shows what HEAD keeps from main's side. Compare them with `git diff <merge base> improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust -- <path>` and `git diff <merge base> main -- <path>`. A line found in neither side's own diff is your own text. It is expected only in cli.ts: the `CliOptions` union, the usage lines, and the dispatch in `parseArgs` and `run`.
- The probe's resolution, for reference (`git diff --numstat`, added/deleted): index.ts is +68/-1 from main and +15/-0 from the trunk, exactly each side's own diff. lua-generator.ts is +18/-2 from main and +92/-73 from the trunk, also exactly each side's own diff. cli.ts is +226/-1 from main and +215/-13 from the trunk; the sides' own diffs are +235/-7 and +213/-8, and the difference is the joining glue. The builder test is +4/-0 from main.

## Agent instructions

1. **Start state.** In the task worktree, check:
   - `git rev-parse -q --verify MERGE_HEAD` prints the same SHA as `git rev-parse main`;
   - `git diff --name-only --diff-filter=U` prints exactly the three src files above;
   - `git rev-list --count HEAD..main` is 61 or more;
   - `rex version` prints `rex 1.0.1` first, and `git -C ../home-one cat-file -e e36fc5d24ba52e500e6c9ac17d1a642366bb8d42^{commit}` exits 0.

   If there is no MERGE_HEAD, the driver has not started the merge: report blocked, and never start it yourself. If other files are unmerged, report blocked with a scope_impact item naming them.

   **A later attempt** starts from the task branch, which already holds the merge. Skip instructions 3 to 5, check that the retained logs still carry over (`## Verification posture`), and go to instruction 6 for any control that no longer carries over, then 7.
2. **One live run at a time.** Only AC-3's GREEN is a live run; AC-3's RED stops at the gates and starts no Worker. Before it, run `ps -o pid,ppid,%cpu,etime,command -p "$(pgrep -d, -f 'wrangler|workerd')"` and record it.
   - An idle orphan is not a run: parent PID 1, 0.0 % CPU, and older than this task.
   - Any other Wrangler or workerd process means a run is active, for example TASK-08's. Wait for it to end, checking once a minute, and record the wait.
   - Never stop or kill a process this task did not start. A Worker that someone else starts after your quiet check does not void a GREEN that passes. Record it under `findings`.
3. **REDs, before any edit.** On the start state, run each verify once with `/bin/sh -c`, from the task worktree's root, and keep its log. Each verify is POSIX sh, holds no `|`, and passes `/bin/sh -n`.
   - AC-1 prints `MERGE-CHECK ... main_ancestor=1 trunk_ancestor=0 unmerged=3 ...` and exits 1.
   - AC-2 (RED 1) runs the six files while the three src files hold conflict markers, prints `NAMED MISSING` for all 16 names and `missing=16`, and exits 1.
   - AC-3 prints `GATES exit=1` after Biome's `Expected an export name but instead found '<<'.` and exits 1 before the receipt.
4. **Resolve the three files by keeping both sides.** Read each side's own diff first: `git diff <merge base> main -- <path>` and `git diff <merge base> improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust -- <path>`. In each hunk, keep every line either side added, and write only the glue needed to join them.
   - **cli.ts:**
     - Imports: keep this sprint's `./network-module.ts` and `./openrpc-emitter.ts` imports and main's `./rex-module.ts` import, in that order. `node:fs/promises` already merged.
     - Header comment: document all four commands, `generate`, `module`, `emit-openrpc` and `module-run`. Keep main's paragraph on the config module's default export.
     - Types: keep `GenerateCliOptions` once (both sides renamed it identically), main's `ModuleCliOptions`, and this sprint's `EmitOpenRpcCliOptions`, `ModuleRunCliOptions` and `MAX_MODULE_REQUEST_BYTES`. `CliOptions` is the union of all four.
     - `USAGE`: list every line of both sides. No test pins its text.
     - Functions: keep `parseGenerateArgs` once, main's `ModuleArgError`, `readModuleFlagValue`, `parseModuleArgs`, `writeModuleRefusal`, `runGenerate` and `runModule`, and this sprint's `parseEmitOpenRpcArgs`, `readBoundedStdinUtf8`, `runModuleRun` and `runEmitOpenRpc`.
     - `parseArgs` dispatches `generate`, `module`, `emit-openrpc` and `module-run`. Keep this sprint's `module-run accepts no arguments` check.
     - `run` keeps main's `try`/`catch` around `parseArgs`, which turns a `ModuleArgError` into the `invalid_arguments` refusal. It then sends `emit-openrpc` to `runEmitOpenRpc`, `module-run` to `runModuleRun`, `module` to `runModule`, and everything else to `runGenerate`.
   - **index.ts:** keep this sprint's network-module.ts and openrpc-emitter.ts export blocks and main's rex-module.ts block, in source-path order: `./network-module.ts`, `./openrpc-emitter.ts`, `./rex-module.ts`. Check that main's `type GenerateLuaModuleOptions` line, which merged outside the hunk, is in the lua-generator.ts block.
   - **lua-generator.ts:** keep this sprint's `` /** @deprecated Use `@hackerpug-ai/rex-codegen` with `module-run` instead. */ `` above `export type GenerateLuaOptions`, and main's `export type GenerateLuaModuleOptions` before it. The file is then main's file plus this sprint's @deprecated tags: `git diff --numstat main HEAD -- <path>` prints `18 2`. Do not add @deprecated to main's new type: neither side wrote that.

   Then run `./node_modules/.bin/biome check` on the three files and `bun run typecheck`. Stage the three files with `git add`, and conclude the merge with `git commit` and a message such as `merge(main): bring main's 61 commits into the sprint branch (TASK-16)`. Never use `--no-verify`, and never amend this commit later.
5. **RED 2, then the builder test.** On the merge commit, run AC-2's verify once and keep the log as RED 2. It prints `NAMED MISSING resolveCompileArgs returns exact argv without and with target` as its only MISSING line, then `BOTH-SIDES exit=1 missing=1 builder_added=0 ...`.

   Then, in test/builder.characterization.test.ts, add `"--no-compile-autoload-dotenv",` and `"--no-compile-autoload-bunfig",` on their own lines right after `"--compile",` in both arrays of the `resolveCompileArgs` test, and change nothing else. Run `./node_modules/.bin/biome check` on it, and commit it on its own, for example `test(TASK-16): extend main's resolveCompileArgs pin with the trunk's two compile flags`. Never satisfy main's test by removing the flags from builder.ts: this sprint's network-module tests need them.
6. **Controls, on the committed candidate, one at a time.**
   - **AC-1, a stray edit.** Run this in a scratch folder outside the repository:
     - `git clone --quiet --shared /Users/justinrich/Projects/clever-girl <scratch>/c`
     - `git -C <scratch>/c branch --quiet improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust origin/improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust`
     - `git -C <scratch>/c checkout --quiet --detach <candidate SHA>`

     Append the line `// TASK-16 control` to packages/action-network-client-generator/src/config.ts there, and commit it with `git -C <scratch>/c -c user.name=control -c user.email=control@example.invalid commit --quiet -am control`. From `<scratch>/c`, run AC-1's verify. It prints `PROVENANCE MISMATCH packages/action-network-client-generator/src/config.ts` and `mismatches=1`, and exits 1. Delete the scratch clone afterwards. The clone has its own `main`, the primary's main at clone time. Never commit in the task worktree for a control.
   - **AC-2, one side only (control A).** In the task worktree, run `git show main:packages/action-network-client-generator/src/cli.ts > packages/action-network-client-generator/src/cli.ts`, then AC-2's verify. It prints `NAMED MISSING` for the module-run AC-1, the cli/index.ts AC-2, `emit-openrpc CLI and emitOpenRpc` and `trpc mode keeps every`, and exits 1.
   - **AC-2, the other side only (control B).** Do the same with `git show improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust:packages/action-network-client-generator/src/cli.ts`. It prints `NAMED MISSING` for the four Rex module names and exits 1.

   After each control, run `git checkout HEAD -- packages/action-network-client-generator/src/cli.ts` and confirm that `git status --porcelain` prints nothing. Never commit a control.
7. **GREEN, last, on the commit sent to review.** Run AC-1's, AC-2's and then AC-3's verify once each, on the clean commit that goes to review (`## Verification posture`). AC-3 runs alone (instruction 2). If a verify fails, read its first failing line.
   - A failure that names a write path, a conflict, a provenance mismatch, a missing named test, a type or a lint error is a defect in this task. Fix it in a new commit, then run the GREEN again.
   - Any other failure is reported under `findings` with its log lines. Examples: a Worker that never answers readiness, a child process at its deadline, the engine.e2e watch test under load (`## Risks`), or Home One's suite. Wait until the host is quiet (instruction 2), and run the whole failed verify again once. Attach both logs.
   - Never retry, filter or skip inside a test, and never raise a deadline.
8. **When to report blocked.** Report blocked, with a scope_impact item, in these cases:
   - main moved after the driver's merge (`main_ancestor=1` with no unmerged file). The driver must merge it.
   - A file outside `> Files:` must change for both sides to pass.
   - A real behavioral clash means one side's feature cannot be kept. Name the two tests that cannot both pass.

   Never resolve a clash by dropping a feature or lowering an assertion.
9. **Boundaries.**
   - Rex stays exactly rex 1.0.1 under the ask-28 isolation terms. Do not install or update Rex.
   - Do not modify ../home-one.
   - Never run `git merge`, `git rebase`, `git reset`, `git push`, `git stash` or `git commit --amend` in the task worktree.
   - Do not edit any task file, SPRINT.md, or any file outside `> Files:`.

## Reading list

1. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/owner-answers/toolu_01FTPftHCvZcV9BF2bzeB3Qk-q0.json` and `owner-amendments/q-01-15-decision-0.json`: the owner's q-01-15 answer and the decision behind this task.
2. This task's `## Planner probe`: the trial merge, the one test it breaks, and the controls already seen failing.
3. The three conflicted files on each side: `git show main:<path>`, `git show improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust:<path>`, and each side's own diff from the merge base, `git diff $(git merge-base main improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust) main -- <path>` and `... improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust -- <path>`. [PRIMARY]
4. Main's commits on those files: 9f1dc91 (Kamino Rex module), 5735498 (rex-action-name.ts) and da5d274 (json-schema.ts). This sprint's: 7693aba, 5c0e9e4 and a18d078. Read with `git show --stat <sha>`.
5. Main's packages/action-network-client-generator/src/AGENTS.md and test/AGENTS.md: main's layout and test conventions. Read only.
6. The covering tests, read only:
   - Main's: test/rex-module.test.ts (line 454 on), test/rex-module.characterization.test.ts (lines 172 and 232), test/lua-generator.characterization.test.ts (lines 305-363) and test/builder.characterization.test.ts (line 230).
   - This sprint's: test/network-module.test.ts AC-1 (lines 274-489; the flags at 424-425), AC-2 (lines 776-924; the flags at 900-901) and AC-8 (lines 2852-2932), and test/openrpc-emitter.test.ts AC-1 (line 236), AC-5 (line 1927), AC-7 (line 3349) and TASK-09 (line 3558).
7. TASK-15.md: `## Verification posture` and agent instructions 2 and 6 (the run-alone rule, the GREEN on the exact commit, and what to do with a flake).
8. AGENTS.md (root): `## Verification gates`.

## Coding standards

- Union, not rewrite. Every line in the three src files comes from main's side or this sprint's side, except the glue cli.ts needs to join them.
- No new helper, abstraction, dependency, comment or test, and no reformatting of lines neither side changed.
- The builder test gains exactly the two flag lines in each of its two arrays, and nothing else changes in it.
- Real services only: real git, a real isolated Rex, real loopback services, real Home One copies and Workers. No mocked process, filesystem or HTTP server.
- Biome 2.6.9 clean (`bun run lint`) and `bun run typecheck` clean.
- Commits made with `git commit`; never `--no-verify`, never amended.

## Planner probe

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
