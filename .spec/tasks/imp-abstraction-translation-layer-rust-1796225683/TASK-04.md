# TASK-04: Direct CLIs (mise usage, just) and external modules, proved with the Python example

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: feature
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-03 (the usage and just loaders and the module runner hang off 03's engine and registry)
> Files: packages/rex-codegen/src/loaders/usage.ts, packages/rex-codegen/src/loaders/just.ts, packages/rex-codegen/src/module-protocol.ts, packages/rex-codegen/src/engine.ts, packages/rex-codegen/test/helpers.ts, packages/rex-codegen/test/fixtures/justfile, packages/rex-codegen/test/inputs.e2e.test.ts, examples/python-module/module.py, examples/python-module/counter.openrpc.json, examples/python-module/counter_cli.py
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts, chunk T4)

## Context

This task proves the framework shape on inputs that are not OpenRPC documents: mise via its usage spec, just via its JSON dump, and third-party modules via the clever-girl-module/v1 protocol — with the Python counter module as the worked example that later tasks, CI and the docs all reuse.

Root cause summary: Lua generation is coupled inside clever-girl's Bun network-client builder (src/builder.ts:340 -> src/lua-generator.ts) with no OpenRPC-only Rust generator framework (dual OpenRPC + direct argv CLI readers, unified config, dual near-source/bundle presets), no generic x-http JSON-RPC pass-through CLI supporting bundled/unbundled packaging with file_env/hooks, no OpenRPC 1.4.1 lint gate, and no docs/how-it-works.md, docs/building-modules.md, updated CONTRIBUTING.md, or root AGENTS.md.

The owner asked for an abstraction of the translation layer: one tool that reads any command-line program with a strongly typed interface and writes Rex Lua actions that match that interface and run the program through rex.exec. Today that logic is coupled inside clever-girl's network-client builder (src/builder.ts -> src/lua-generator.ts), with no OpenRPC contract, no generic JSON-RPC module runtime, no lint gate and no docs. The owner's pinned decisions D1-D19 rebuild it in TypeScript on Bun, OpenRPC as the only generator input contract, modules translate their own source contracts.

Task order follows the binding scope's depends_on.

For full reproduction evidence, considered alternatives, challenger notes and the pinned decisions D1-D19, READ the binding scope named on the `> Scope:` line above (durable ScopeState JSON per brain/docs/SCOPESTATE-CONTRACT.md). That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: mise (unchanged): the usage loader pipes `mise usage` into `usage generate json -f -` (usage 7.5.0, version checked, a closed schema that names any unknown field), maps effect read/write/destructive to x-rex-mutating false/true/true, and honors double_dash and flag negate/count/var/arg/default. Selected mise commands pass `rex config check --json` with 0 diagnostics, a real read-only mise command runs through `rex do`, and a bad argument is refused before exec. Separator rule (ask-37): the argv model has one `--`, placed before all positionals. A command with at least one visible positional, all of them double_dash `Required`, gets `--` before them. A command with no `Required` visible positional (`Optional`, `Automatic` or unset) gets no `--`, and Lua refuses a '-'-leading positional. A command with `Required` on some visible positionals and not on others never becomes an action; in the pinned dump these are exactly `exec`, `bootstrap.repos.exec`, `tasks.add` and `tasks.set`. When its input's `selection` selects it (no `include` list or an `include` glob matches its name, and no `exclude` glob matches), generate and --check exit 1, write no file, and print `<name> requires positional arguments on both sides of --` (for mise exec: `exec requires positional arguments on both sides of --`). When that selection leaves it out, nothing is reported.
- [ ] AC-2: just (unchanged): the dump (just 1.59.0, closed schema) becomes actions; a recipe exiting 3 returns exit_failed with exit_code=3; a sleeping state-changing recipe returns unknown_outcome retryable=false; a '-'-leading positional is refused before exec.
- [ ] AC-3: Module runner (unchanged): the module argv runs with no shell and an allowlisted env (a canary exported in the parent env is absent from the module's env, shown with an inline `sh -c 'env > $OUT; printf <response>'` module); one request, one bounded response line, timeout. Refused: unknown response fields, a wrong protocol string, '-'-leading or path-escaping command/argv_prefix tokens, env_ref_groups naming a var not declared as a ref in that input's module_config, and case-insensitive duplicate command paths across inputs.
- [ ] AC-4: The Python module (stdlib only) writes counter.openrpc.json (openrpc "1.4.1"; counter_get with x-rex-mutating false; counter_add with by an integer 1..1000 and x-rex-mutating true; both with summary, description and result.description; no servers[]) and counter_cli.py (0755). Check mode writes nothing and reports drift. The document passes T1's reader, and openrpc-linter validate + lint -r openrpc/rules.yml with zero diagnostics. `bun packages/rex-codegen/src/conformance.ts --document counter.openrpc.json -- python3 counter_cli.py` exits 0 in CI. These checks need the counter file, so they live here: a notification for counter_add -> no stdout, exit 2, count unchanged; counter_add followed by a second frame -> one -32600 line, count unchanged; explicit id null on counter_add -> -32600, count unchanged; by 0 sent directly on stdin -> -32602 with issues [{field:"by",code:...}] and no value echoed, count unchanged; params [2] -> -32602; rpc.discover with COUNTER_FILE unset -> the exact document; counter_add with COUNTER_FILE unset -> -32092, nothing written. Committed outputs (ask-37): examples/python-module/counter.openrpc.json (git mode 100644) and examples/python-module/counter_cli.py (git mode 100755) are committed exactly as module.py's generate mode writes them, so the conformance command above runs from a clean checkout with no setup step. The AC-4 test, which root `bun test` and CI run, catches drift between them and module.py: module.py's check mode, run with config_dir set to the repository's examples/python-module and module_config {}, reports `drifted_files: []` and leaves both files' bytes, modes and mtimes unchanged.
- [ ] AC-5: Through an isolated Rex, the Python module's actions pass `rex config check --json` with 0 diagnostics; counter_add {by=2} twice then counter_get returns 4; by=0, by=1.5 and an unset COUNTER_FILE are refused in Lua before exec (count unchanged); TIMING lines are printed for generate and --check.
- [ ] AC-6: Adding a module needs no generator change (unchanged): the Python module is wired only through config; packages/rex-codegen/src contains no reference to any module (grep for action-network-client-generator, python and counter is empty) and packages/rex-codegen/package.json depends on no module package.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | mise (unchanged): the usage loader pipes `mise usage` into `usage generate json -f -` (usage 7.5.0, version checked, a closed schema that names any unknown field), maps effect read/write/destructive to x-rex-mutating false/true/true, and ho… | AC-1 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t "AC-1"` | [ ] TRUE [ ] FALSE |
| 2 | just (unchanged): the dump (just 1.59.0, closed schema) becomes actions; a recipe exiting 3 returns exit_failed with exit_code=3; a sleeping state-changing recipe returns unknown_outcome retryable=false; a '-'-leading positional is refused … | AC-2 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t "AC-2"` | [ ] TRUE [ ] FALSE |
| 3 | Module runner (unchanged): the module argv runs with no shell and an allowlisted env (a canary exported in the parent env is absent from the module's env, shown with an inline `sh -c 'env > $OUT; printf <response>'` module); one request, on… | AC-3 | `bun test packages/rex-codegen/test/inputs.e2e.test.ts -t "AC-3"` | [ ] TRUE [ ] FALSE |
| 4 | The Python module (stdlib only) writes counter.openrpc.json (openrpc \"1.4.1\"; counter_get with x-rex-mutating false; counter_add with by an integer 1..1000 and x-rex-mutating true; both with summary, description and result.description; no s… | AC-4 | `bun packages/rex-codegen/src/conformance.ts --document examples/python-module/counter.openrpc.json -- python3 examples/python-module/counter_cli.py` | [ ] TRUE [ ] FALSE |
| 5 | Through an isolated Rex, the Python module's actions pass `rex config check --json` with 0 diagnostics; counter_add {by=2} twice then counter_get returns 4; by=0, by=1.5 and an unset COUNTER_FILE are refused in Lua before exec (count unchan… | AC-5 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t "AC-5"` | [ ] TRUE [ ] FALSE |
| 6 | Adding a module needs no generator change (unchanged): the Python module is wired only through config; packages/rex-codegen/src contains no reference to any module (grep for action-network-client-generator, python and counter is empty) and … | AC-6 | `bun test packages/rex-codegen/test/inputs.e2e.test.ts -t "AC-6"` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-04",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "After T3: the engine, presets and both OpenRPC loaders run generate/--check/--watch; the usage (mise) and just loaders and the module runner do not exist; examples/python-module does not exist. mise 2026.11.10, usage 7.5.0, just 1.59.0 and rex 1.0.1 are installed locally.",
   "seed_method": "cli",
   "records": [
    "`test -f packages/rex-codegen/src/engine.ts` exits 0",
    "`test -f packages/rex-codegen/src/loaders/usage.ts` exits 1",
    "`test -d examples/python-module` exits 1",
    "`mise --version` prints 2026.11.10 or newer; `just --version` prints 1.59.0",
    "`rex version` prints `rex 1.0.1` on its first line (`rex --version` is not a valid flag and exits 2)"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/rex-codegen/src/loaders/usage.ts",
   "packages/rex-codegen/src/loaders/just.ts",
   "packages/rex-codegen/src/module-protocol.ts",
   "packages/rex-codegen/src/engine.ts",
   "packages/rex-codegen/test/helpers.ts",
   "packages/rex-codegen/test/fixtures/justfile",
   "packages/rex-codegen/test/inputs.e2e.test.ts",
   "examples/python-module/module.py",
   "examples/python-module/counter.openrpc.json",
   "examples/python-module/counter_cli.py"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-1\"",
   "test_tier": "e2e",
   "verification_service": "mise 2026.11.10 + usage 7.5.0 + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
   "scenario": {
    "id": "TASK-04.AC-1",
    "test_tier": "e2e",
    "verification_service": "mise 2026.11.10 + usage 7.5.0 + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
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
        "implement the criterion in the task's named files, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-1\"` against mise 2026.11.10 + usage 7.5.0 + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "mise (unchanged): the usage loader pipes `mise usage` into `usage generate json -f -` (usage 7.5.0, version checked, a closed schema that names any unknown field), maps effect read/write/destructive to x-rex-mutating fal",
        "Selected mise commands pass `rex config check --json` with 0 diagnostics, a real read-only mise command runs through `rex do`, and a bad argument is refused before exec.",
        "Separator rule, explicit selection: an input with `selection.include = [\"exec\"]` makes generate exit 1 with stderr containing `exec requires positional arguments on both sides of --` and no Lua file written, and --check on the same config exits 1 with the same line. include [\"bootstrap.repos.exec\"], [\"tasks.add\"] and [\"tasks.set\"] each do the same, naming that command.",
        "Separator rule, default selection: an input with no `selection` makes generate exit 1 with a `requires positional arguments on both sides of --` line naming one of those four commands and no Lua file written, so the default selection drops nothing silently. With `selection.exclude = [\"exec\", \"bootstrap.repos.exec\", \"tasks.add\", \"tasks.set\"]` and no include list, generate exits 0 and prints no such line.",
        "Separator rule, model: loading the real dump with that exclude list yields no action named exec, bootstrap.repos.exec, tasks.add or tasks.set; `oci.run`, `dotfiles.capture` and `generate.git-pre-commit` (every visible positional `Required`) have `doubleDash: true`; `ssh` and `watch` (`Automatic` on their last positional, `Optional` before it) and `install` have `doubleDash: false`.",
        "Native control (kept from candidate 19a86fd): `mise exec usage@7.5.0 -- /usr/bin/printf '%s\\n' --literal` exits 0 and prints `--literal`, so the refused shape is real mise behavior.",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-1\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)",
        "an action named exec, bootstrap.repos.exec, tasks.add or tasks.set in any loaded model or generated Lua",
        "generate exiting 0 while its input's selection selects one of those four commands (a silent drop)"
       ]
      }
     }
    ]
   },
   "text": "mise (unchanged): the usage loader pipes `mise usage` into `usage generate json -f -` (usage 7.5.0, version checked, a closed schema that names any unknown field), maps effect read/write/destructive to x-rex-mutating false/true/true, and honors double_dash and flag negate/count/var/arg/default. Selected mise commands pass `rex config check --json` with 0 diagnostics, a real read-only mise command runs through `rex do`, and a bad argument is refused before exec. Separator rule (ask-37): the argv model has one `--`, placed before all positionals. A command with at least one visible positional, all of them double_dash `Required`, gets `--` before them. A command with no `Required` visible positional (`Optional`, `Automatic` or unset) gets no `--`, and Lua refuses a '-'-leading positional. A command with `Required` on some visible positionals and not on others never becomes an action; in the pinned dump these are exactly `exec`, `bootstrap.repos.exec`, `tasks.add` and `tasks.set`. When its input's `selection` selects it (no `include` list or an `include` glob matches its name, and no `exclude` glob matches), generate and --check exit 1, write no file, and print `<name> requires positional arguments on both sides of --` (for mise exec: `exec requires positional arguments on both sides of --`). When that selection leaves it out, nothing is reported."
  },
  {
   "id": "AC-2",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-2\"",
   "test_tier": "e2e",
   "verification_service": "just 1.59.0 + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
   "scenario": {
    "id": "TASK-04.AC-2",
    "test_tier": "e2e",
    "verification_service": "just 1.59.0 + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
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
        "implement the criterion in the task's named files, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-2\"` against just 1.59.0 + rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "just (unchanged): the dump (just 1.59.0, closed schema) becomes actions; a recipe exiting 3 returns exit_failed with exit_code=3; a sleeping state-changing recipe returns unknown_outcome retryable=false; a '-'-leading po",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-2\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)"
       ]
      }
     }
    ]
   },
   "text": "just (unchanged): the dump (just 1.59.0, closed schema) becomes actions; a recipe exiting 3 returns exit_failed with exit_code=3; a sleeping state-changing recipe returns unknown_outcome retryable=false; a '-'-leading positional is refused before exec."
  },
  {
   "id": "AC-3",
   "verify": "bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-3\"",
   "test_tier": "integration",
   "verification_service": "real child processes (sh, python3)",
   "scenario": {
    "id": "TASK-04.AC-3",
    "test_tier": "integration",
    "verification_service": "real child processes (sh, python3)",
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-3\"` against real child processes (sh, python3)",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Module runner (unchanged): the module argv runs with no shell and an allowlisted env (a canary exported in the parent env is absent from the module's env, shown with an inline `sh -c 'env > $OUT; printf <response>'` modu",
        "Refused: unknown response fields, a wrong protocol string, '-'-leading or path-escaping command/argv_prefix tokens, env_ref_groups naming a var not declared as a ref in that input's module_config, and case-insensitive du",
        "`bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-3\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)"
       ]
      }
     }
    ]
   },
   "text": "Module runner (unchanged): the module argv runs with no shell and an allowlisted env (a canary exported in the parent env is absent from the module's env, shown with an inline `sh -c 'env > $OUT; printf <response>'` module); one request, one bounded response line, timeout. Refused: unknown response fields, a wrong protocol string, '-'-leading or path-escaping command/argv_prefix tokens, env_ref_groups naming a var not declared as a ref in that input's module_config, and case-insensitive duplicate command paths across inputs."
  },
  {
   "id": "AC-4",
   "verify": "bun packages/rex-codegen/src/conformance.ts --document examples/python-module/counter.openrpc.json -- python3 examples/python-module/counter_cli.py",
   "test_tier": "integration",
   "verification_service": "python3 + @open-rpc/openrpc-linter 0.0.30 binary (root devDependency) + T2's conformance command",
   "scenario": {
    "id": "TASK-04.AC-4",
    "test_tier": "integration",
    "verification_service": "python3 + @open-rpc/openrpc-linter 0.0.30 binary (root devDependency) + T2's conformance command",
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
        "implement the criterion in the task's named files, then run `bun packages/rex-codegen/src/conformance.ts --document examples/python-module/counter.openrpc.json -- python3 examples/python-module/counter_cli.py` against python3 + @open-rpc/openrpc-linter 0.0.30 binary (root devDependency) + T2's conformance command",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "The Python module (stdlib only) writes counter.openrpc.json (openrpc \"1.4.1\"; counter_get with x-rex-mutating false; counter_add with by an integer 1..1000 and x-rex-mutating true; both with summary, description and resu",
        "The document passes T1's reader, and openrpc-linter validate + lint -r openrpc/rules.yml with zero diagnostics.",
        "`bun packages/rex-codegen/src/conformance.ts --document counter.openrpc.json -- python3 counter_cli.py` exits 0 in CI.",
        "Clean checkout: in a fresh clone of the candidate commit with only `bun install --frozen-lockfile` run, `bun packages/rex-codegen/src/conformance.ts --document examples/python-module/counter.openrpc.json -- python3 examples/python-module/counter_cli.py` exits 0 from the repository root with probes=21/21 and ok=true, and `git status --porcelain` prints nothing afterwards.",
        "`git ls-files -s examples/python-module` lists counter.openrpc.json with mode 100644 and counter_cli.py with mode 100755, and the AC-4 test's check-mode run against the committed directory reports `drifted_files: []` with both files' bytes, modes and mtimes unchanged.",
        "`bun packages/rex-codegen/src/conformance.ts --document examples/python-module/counter.openrpc.json -- python3 examples/python-module/counter_cli.py` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)",
        "the AC-4 verify failing on a clean checkout with ENOENT on counter.openrpc.json or counter_cli.py, or needing any setup step before it"
       ]
      }
     }
    ]
   },
   "text": "The Python module (stdlib only) writes counter.openrpc.json (openrpc \"1.4.1\"; counter_get with x-rex-mutating false; counter_add with by an integer 1..1000 and x-rex-mutating true; both with summary, description and result.description; no servers[]) and counter_cli.py (0755). Check mode writes nothing and reports drift. The document passes T1's reader, and openrpc-linter validate + lint -r openrpc/rules.yml with zero diagnostics. `bun packages/rex-codegen/src/conformance.ts --document counter.openrpc.json -- python3 counter_cli.py` exits 0 in CI. These checks need the counter file, so they live here: a notification for counter_add -> no stdout, exit 2, count unchanged; counter_add followed by a second frame -> one -32600 line, count unchanged; explicit id null on counter_add -> -32600, count unchanged; by 0 sent directly on stdin -> -32602 with issues [{field:\"by\",code:...}] and no value echoed, count unchanged; params [2] -> -32602; rpc.discover with COUNTER_FILE unset -> the exact document; counter_add with COUNTER_FILE unset -> -32092, nothing written. Committed outputs (ask-37): examples/python-module/counter.openrpc.json (git mode 100644) and examples/python-module/counter_cli.py (git mode 100755) are committed exactly as module.py's generate mode writes them, so the conformance command above runs from a clean checkout with no setup step. The AC-4 test, which root `bun test` and CI run, catches drift between them and module.py: module.py's check mode, run with config_dir set to the repository's examples/python-module and module_config {}, reports `drifted_files: []` and leaves both files' bytes, modes and mtimes unchanged."
  },
  {
   "id": "AC-5",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-5\"",
   "test_tier": "e2e",
   "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + python3",
   "scenario": {
    "id": "TASK-04.AC-5",
    "test_tier": "e2e",
    "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + python3",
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
        "implement the criterion in the task's named files, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-5\"` against rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + python3",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Through an isolated Rex, the Python module's actions pass `rex config check --json` with 0 diagnostics; counter_add {by=2} twice then counter_get returns 4; by=0, by=1.5 and an unset COUNTER_FILE are refused in Lua befor",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-5\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)"
       ]
      }
     }
    ]
   },
   "text": "Through an isolated Rex, the Python module's actions pass `rex config check --json` with 0 diagnostics; counter_add {by=2} twice then counter_get returns 4; by=0, by=1.5 and an unset COUNTER_FILE are refused in Lua before exec (count unchanged); TIMING lines are printed for generate and --check."
  },
  {
   "id": "AC-6",
   "verify": "bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-6\"",
   "test_tier": "integration",
   "verification_service": "grep over the real tree",
   "scenario": {
    "id": "TASK-04.AC-6",
    "test_tier": "integration",
    "verification_service": "grep over the real tree",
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-6\"` against grep over the real tree",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "`bun test packages/rex-codegen/test/inputs.e2e.test.ts -t \"AC-6\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)"
       ]
      }
     }
    ]
   },
   "text": "Adding a module needs no generator change (unchanged): the Python module is wired only through config; packages/rex-codegen/src contains no reference to any module (grep for action-network-client-generator, python and counter is empty) and packages/rex-codegen/package.json depends on no module package."
  }
 ]
}
-->

## Agent instructions

Reading list, in this order:

1. [PRIMARY PATTERN] `packages/rex-codegen/src/loaders/usage.ts` at 19a86fd: `usageActions` (lines 432-492). Its both-sides branch (lines 448-461) refuses only when an `include` glob matches. With no `selection` it leaves out all four both-sides commands without a word. AC-1's separator rule replaces that branch.
2. `packages/rex-codegen/src/selection.ts`: `selectModels`. The separator rule decides "selected" for the input's `selection` with exactly this include/exclude rule, on the dotted action name.
3. `packages/rex-codegen/test/inputs.e2e.test.ts` at 19a86fd: the AC-1 cases (lines 62-189), including `AC-1 F-TASK-04-1` (lines 135-159) with its native mise exec control, and the AC-4 case (lines 463-578), whose temp-dir drift checks stay.
4. `examples/python-module/module.py` at 19a86fd: `main` (line 244): the request shape, `module_config.target` defaulting to `.`, and the exact modes (0o644 and 0o755) that check mode compares.
5. `packages/rex-codegen/test/helpers.ts`: `REPO_ROOT`, `runCmd` and `luaToolSkip`.

Coding standards: `AGENTS.md` at the repository root (section "Verification gates"), with the root Biome 2.6.9 and TypeScript 7.0.2 configuration. `bun run lint` checks the committed counter.openrpc.json. module.py's `json.dumps(indent=2)` output passed Biome 2.6.9 as written (probed 2026-12-04). Biome does not check .py files.

Work notes:

- Start from candidate 19a86fd. If `git cat-file -t 19a86fd4a053773afa06e61b5dccfcdd9bb2361f` prints `commit`, check out every `> Files:` path that exists there. At 19a86fd, F-TASK-04-2, F-TASK-04-3 and F-TASK-04-4 are fixed, every verify command exits 0 once the Python files exist, and the five root gates passed with 155 tests. Keep every test and assertion it has.
- AC-4: write the two files with module.py itself, never by hand. From the repository root run `printf '{"protocol":"clever-girl-module/v1","mode":"generate","input_id":"counter","config_dir":"%s","module_config":{}}\n' "$PWD/examples/python-module" | python3 examples/python-module/module.py`, then commit both files. Add to the AC-4 test the check-mode run against the committed directory (`config_dir` is `join(REPO_ROOT, "examples/python-module")`, `module_config` is `{}`): assert `drifted_files` is `[]` and that both files' bytes, modes and mtimes are unchanged. Whenever module.py changes, regenerate both files and commit them in the same commit.
- AC-4 proof: run the verify in a fresh clone of your commit (`git clone` into a temp dir, `bun install --frozen-lockfile`, then the verify from the clone's root) and record `git status --porcelain` afterwards. A run in your own worktree does not prove a clean checkout.
- AC-1: apply the separator rule in `usageActions`, using the input's `selection` with `selectModels`' rule (`Bun.Glob`, as `selectModels` uses). The output's `selection` does not change it. Keep the diagnostic text exactly `<name> requires positional arguments on both sides of --`, where `<name>` is the dotted action name. The engine prefixes it with `input <id>: `; that prefix stays.
- Stop rule (AC-1): do not edit `packages/rex-codegen/src/model.ts`, `packages/rex-codegen/src/plugins/rex-lua/index.ts` or `packages/rex-codegen/src/plugins/rex-lua/runners.ts`. Do not emit a both-sides command in any reduced form: no moving `--`, no dropping the positionals on either side, no treating `Required` as `Automatic`. If the separator cases cannot pass inside this task's write paths, or mise 2026.11.10 with usage 7.5.0 yields a both-sides set other than `exec`, `bootstrap.repos.exec`, `tasks.add` and `tasks.set`, stop and report blocked with the dump evidence. Do not change the rule or its diagnostic yourself.
- The separator cases need mise and usage but no Rex. Gate them like the existing AC-1 cases (`luaToolSkip(REX_BIN) || luaToolSkip(mise)`), so CI without those tools skips them, as the Risks below describe.
- Put `AC-1` or `AC-4` in the title of every new case, so the verify filters (`-t "AC-1"`, `-t "AC-4"`) run it.
- Do not edit `conformance.ts`, `model.ts`, `selection.ts` or any rex-lua plugin file. Other tasks own them.
- Run the five root gates once before handoff, attach the log, and report any failure as you find it, with no edit outside this task's files.

## Out of scope

- home-one commits (6 files written to a temporary copy only)
- An interior `--` in the argv model (packages/rex-codegen/src/model.ts, plugins/rex-lua/index.ts and plugins/rex-lua/runners.ts). AC-1's separator rule refuses those commands instead (ask-37).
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
- AC-4's committed files carry git modes 100644 and 100755, and module.py's check mode compares exact modes (0644 and 0755). A checkout made under a umask other than 022 (for example 002) gets 0664 and 0775, so the AC-4 drift case fails there. This Mac uses umask 022 (probed 2026-12-04); GitHub-hosted runners were not probed. Fix a local failure with module.py's generate mode, never by loosening the check.
- The separator rule makes a mise input with no `selection` fail until it excludes `exec`, `bootstrap.repos.exec`, `tasks.add` and `tasks.set`. A later mise release that adds a both-sides command fails the same way, by design; the mise version check (2026.11.10) runs first, so the message is clear.

## Verification posture

Per the Supreme Rule: this task is complete only when every AC is verified against the REAL service its row names — real child processes, a real isolated Rex server, real loopback servers, real linter binaries, real filesystem checks. A criterion whose proof is a stub, a skip, or a mocked service is not met. Attach one proof row per AC (command verbatim, exit code, RED and GREEN artifact paths, the line showing the real service was hit).

## Amendments

### 2026-12-03: revise the Rex pin (ask-8, owner amendment q-01-03)

Authorized by the owner's answer to q-01-03, "Use installed 1.0.0-preview.1 (Recommended)" (answered 2026-12-03T20:41:40Z; amendment `2acaa675f0411269744cd8f49d015714bb74fe5a9e30dc15fd3655041d30bfc2`, item 2; ask ask-8, kind revise). The plan pinned the isolated Rex server to 0.1.0-preview.27, which is not on this Mac. The installed Rex is 1.0.0-preview.1 (/opt/homebrew/bin/rex -> /Applications/Rex.app, built 2026-12-02). TASK-02's reviewer reproduced its six end-to-end Lua checks on 1.0.0-preview.1, and they passed.

What changed:

- **verification_service and action steps.** AC-1, AC-2 and AC-5 now name `rex 1.0.0-preview.1 isolated server` in place of the old pin: 9 places, at the requirement, its scenario, and its action step. The isolation terms (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) are unchanged.
- **Reproduction fixture.** The description names rex 1.0.0-preview.1 beside mise, usage and just. One record checks it with `rex version`, which prints `rex 1.0.0-preview.1` on its first line (probed 2026-12-03, exit 0). `rex --version` is not a valid flag and exits 2, so no check may use it.

Not changed: the objective, AC-1 to AC-6 and their text, every verify command, the 8 write paths, the dependency on TASK-03, the AGENT line, and the Risks. Nothing in this sprint now proves the actions on the old pin. Moving the pin back would need that build from the owner.

### 2026-12-04: move the Rex pin to 1.0.1 (ask-29, owner amendment q-01-09)

Authorized by the owner's answer to q-01-09, "Pin 1.0.1, auto-updates off" (answered 2026-12-04T19:53:38.050Z; amendment `0fcfc2628a702ad6ac8afd42d67c4877fc59c1091bfb5adac9cffae6513ffbad`, item `items:1`; ask ask-29, kind revise). It replaces the q-01-03 pin to 1.0.0-preview.1 recorded in the entry above. Rex updated itself to 1.0.1 on 2026-12-04, and no 1.0.0-preview.1 build is left on this Mac. Rex automatic updates (SUAutomaticallyUpdate) are off until the sprint ends. The installed Rex is /opt/homebrew/bin/rex -> /Applications/Rex.app; `rex version` prints `rex 1.0.1`, commit fd6318a2a8b1, built 2026-12-03T16:21:45Z, api revision 31 (probed 2026-12-04, exit 0).

What changed:

- **verification_service and action steps.** AC-1, AC-2 and AC-5 now name `rex 1.0.1 isolated server` in place of `rex 1.0.0-preview.1 isolated server`: 9 places, at the requirement, its scenario, and its action step. The isolation terms (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) are unchanged.
- **Reproduction fixture.** The description names rex 1.0.1 beside mise, usage and just. Its record checks `rex version`, which must print `rex 1.0.1` on its first line. `rex --version` is still not a valid flag (exits 2 on 1.0.1, probed 2026-12-04), so no check may use it.

Guidance for the implementer and reviewer: run the reproduction record first. If `rex version` prints anything other than `rex 1.0.1` on its first line (for example, because automatic updates were turned back on), the fixture fails: stop and report it. Do not run the AC-1, AC-2 or AC-5 proofs on another build.

Not changed: the objective, AC-1 to AC-6 and their text, every verify command, the 8 write paths, the dependency on TASK-03, the AGENT line, and the Risks. The 2026-12-03 entry above stays as history.

### 2026-12-04: clean-checkout AC-4 and the mise separator rule (ask-37, revise)

Source: TASK-04's cycle-2 blocked report (`cycle-2.blocked.json`, sha256 `cd4e185e9be118fbbea3e73c54245067d239bb006ae6ffda21d09931ee0b167e`, candidate 19a86fd) and its two scope_impact items, `TASK-04:blocked:2:scope_impact:0:cd4e185e…` (AC-4) and `TASK-04:blocked:2:scope_impact:1:cd4e185e…` (AC-1); the orchestrator's `revise` decision on each; and review cycle 1 (`cycle-1.verdict.json`, sha256 `045ff6b81d4dfdaf5c8881d13d7443ea81590e6d04a03935475d253bdc58138d`), items U-TASK-04-1 and F-TASK-04-1.

**AC-4 (U-TASK-04-1): commit the two generated files.**

- Choice: examples/python-module/counter.openrpc.json and examples/python-module/counter_cli.py join the write paths, committed exactly as module.py generates them. The AC-4 verify command stays byte for byte.
- Why not generate inside the verify: the command reads fixed paths in the repository, so generating first would write untracked files into the checkout on every run. Gate step 4 and TASK-08's walkthrough also point people at a worked example that runs as cloned.
- How drift is caught: the AC-4 test runs module.py's check mode against the committed directory and fails unless `drifted_files` is `[]`. Root `bun test` and CI run that test, so changing module.py without regenerating the files fails the root gates on every candidate.
- Probed 2026-12-04 on a fresh clone of 19a86fd, with the two generated files committed (git modes 100644 and 100755) and only `bun install --frozen-lockfile` run: the frozen command exited 0 with probes=21/21 and ok=true, check mode reported `drifted_files: []`, `git status --porcelain` printed nothing, and `biome check .` passed on 69 files.

**AC-1 (F-TASK-04-1): refuse these commands; do not extend the argv model.**

- Choice: AC-1 now states the separator rule. A mise command with `Required` double_dash on some visible positionals and not on others never becomes an action. Generate and --check exit 1 with `<name> requires positional arguments on both sides of --` whenever the input's selection selects it. The write paths do not gain model.ts, plugins/rex-lua/index.ts or plugins/rex-lua/runners.ts.
- Why:
  1. The binding scope models one double_dash policy per command, with `--` before the positionals ("-- before positionals when the spec allows it"). A separator between positionals is a second argv shape the scope does not define.
  2. Supporting it would reopen three files that completed tasks own (TASK-01 to TASK-03), including the reviewed Lua refusal of '-'-leading values, which would then need a split position.
  3. No gate step needs these commands. Step 3 uses mise only for the direct-CLI loaders.
  4. Refusal keeps the scope's promise: a selected mise command either works through Rex or generation stops and names it.
  5. Support can be added later without undoing this: a new task can add a separator position to the model.
- What the rule closes beyond the candidate: 19a86fd refuses only when an `include` glob matches. With no `selection` it still drops all four commands without a word (probed 2026-12-04: generate exited 0 and wrote 1.0 MB of Lua with no `mise_exec`, `mise_bootstrap_repos_exec`, `mise_tasks_add` or `mise_tasks_set`). Under the rule, the input's selection decides with `selectModels`' own include/exclude rule, so a default selection fails loudly until the four are excluded.
- The four commands come from the pinned dump (mise 2026.11.10, usage 7.5.0, probed 2026-12-04): `exec` (TOOL@VERSION Optional, COMMAND Required), `bootstrap.repos.exec` (PATH Optional, COMMAND Required), and `tasks.add` and `tasks.set` (TASK Optional, RUN Required). For an explicit exec selection, 19a86fd already prints `input mise: exec requires positional arguments on both sides of --` and exits 1 with no Lua file, from generate and --check alike.

For TASK-07 (its file is not changed by this ask): its e2e.rex-codegen.toml must give the mise input an `include` list, or exclude these four commands; otherwise its generate exits 1 under this rule.

Not changed: the objective; AC-2, AC-3, AC-5 and AC-6 and their text; every verify command; the test criteria table; the `reproduction` fixture; the Rex 1.0.1 pin; the dependency on TASK-03; the AGENT line; and every assertion 19a86fd proves. AC-1 and AC-4 keep their original sentences word for word and gain the text above. Added: two write paths, an agent instructions section, one out-of-scope line and two risks.

## Handoff

```json
{
  "task": "TASK-04",
  "commit_sha": "3013c94ab95be538960d0a5e70f27db297d3b82d",
  "done": "The Python counter now returns -32602 with the original request ID for oversized integer arguments and -32600 for oversized numeric IDs. The Python timing and Usage metadata checks can run without Rex. All six acceptance checks and five workspace gates passed, with 158 tests and zero failures. The fresh checkout passed all 21 conformance probes twice and preserved the counter during the oversized-integer probes.",
  "deviations": [
    "The original acceptance RED receipts remain in place. The oversized-integer regression RED is in implementer-cycle-4/red/f-task-04-6.log."
  ],
  "concerns": [],
  "findings": [
    "The verified cycle-2 verdict recorded F-TASK-04-1, F-TASK-04-2, F-TASK-04-3 and F-TASK-04-4 as fixed and U-TASK-04-1 as resolved."
  ],
  "scope_impact": [],
  "feedback": []
}
```
