# TASK-03: Engine, unifying config, presets, OpenRPC loaders and generate/--check/--watch

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer (AC-1, AC-3) + bun-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: feature
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: TASK-01 (the openrpc and openrpc-discover loaders read documents only through 01's reader), TASK-02 (the presets and --check run 02's plugin, runners and conformance command)
> Files: packages/rex-codegen/src/config.ts, packages/rex-codegen/src/selection.ts, packages/rex-codegen/src/engine.ts, packages/rex-codegen/src/presets.ts, packages/rex-codegen/src/watch.ts, packages/rex-codegen/src/cli.ts, packages/rex-codegen/src/registry.ts, packages/rex-codegen/src/plugins/rex-lua/index.ts, packages/rex-codegen/src/index.ts, packages/rex-codegen/src/loaders/openrpc.ts, packages/rex-codegen/src/loaders/openrpc-discover.ts, packages/rex-codegen/test/engine.e2e.test.ts, packages/rex-codegen/test/fixtures/launch-trace.c
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts, chunk T3)

## Context

This task builds the engine that makes rex-codegen a framework, not a script: one rex-codegen.toml read with a closed schema, the presets (near-source and bundle), the openrpc and openrpc-discover loaders, and generate/--check/--watch. The discover loader runs credential-free; --check compares a module CLI's live rpc.discover against its committed document.

Root cause summary: Lua generation is coupled inside clever-girl's Bun network-client builder (src/builder.ts:340 -> src/lua-generator.ts) with no OpenRPC-only Rust generator framework (dual OpenRPC + direct argv CLI readers, unified config, dual near-source/bundle presets), no generic x-http JSON-RPC pass-through CLI supporting bundled/unbundled packaging with file_env/hooks, no OpenRPC 1.4.1 lint gate, and no docs/how-it-works.md, docs/building-modules.md, updated CONTRIBUTING.md, or root AGENTS.md.

The owner asked for an abstraction of the translation layer: one tool that reads any command-line program with a strongly typed interface and writes Rex Lua actions that match that interface and run the program through rex.exec. Today that logic is coupled inside clever-girl's network-client builder (src/builder.ts -> src/lua-generator.ts), with no OpenRPC contract, no generic JSON-RPC module runtime, no lint gate and no docs. The owner's pinned decisions D1-D19 rebuild it in TypeScript on Bun, OpenRPC as the only generator input contract, modules translate their own source contracts.

Task order follows the binding scope's depends_on.

For full reproduction evidence, considered alternatives, challenger notes and the pinned decisions D1-D19, READ the binding scope named on the `> Scope:` line above (durable ScopeState JSON per brain/docs/SCOPESTATE-CONTRACT.md). That contract is binding. You may NOT touch files outside the `> Files:` list above.

## Acceptance Criteria

- [ ] AC-1: rex-codegen.toml is read with Bun.TOML.parse and a closed Zod schema. An unknown key, a bad env-ref name, an env ref given as a literal string, or a credential-bearing URL is refused, naming the key path. Relative paths resolve against the config dir. The generator never reads an env value or a token file. The openrpc loader reads files only through T1's reader. The openrpc-discover loader runs the CLI with an EMPTY allowlisted env (no credential vars), writes exactly one `{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}` line, and accepts only one newline-ended line with exit 0, id 1 and a result that passes T1's reader. It refuses everything else: an error reply, extra lines, a non-zero exit, or a timeout (default 10 s), naming the input. Actions from both loaders run in Rex.
- [ ] AC-2: Presets from one config (unchanged): near-source writes per-input Lua next to each client dir (../ siblings allowed, paths escaping the target refused); bundle stacks inputs (and an optional base_lua) in Lua 5.1-safe IIFEs (;(function() ... end)()) with more than 200 locals in total, refuses duplicate action names, returns { actions = {...} }, and runs both via `rex server run --config <bundle>` and via two require() calls (idempotent); per-input and per-group expand in sorted order; outputs are byte-identical across runs. The duplicate refusal includes base_lua: when a base action name equals a generated action name, generate and --check both exit 1 naming that name and the base_lua path, and when two generated action names in one bundle are equal, both exit 1 naming that name and both origins (input id and plugin name). Either way generate writes no file and runs no hook, and --check compares no file. A generated action name is a string in the `actions` list that a plugin declares in its PluginOutput (registry.ts), beside its Lua, for an input of the bundle. Nothing else is one: the engine reads no generated name from Lua text. `actions`, when present, holds only non-empty strings; anything else fails the same way, naming the plugin. The built-in rex-lua plugin declares every name it registers. When Rex loads the bundle, each input's Lua registers through a `rex` whose `action` fails with `Undeclared Rex action name: <name>` for a name that input's plugins did not declare, and after that Lua runs, the bundle fails with `Declared Rex action name not registered: <name>` for a declared name it did not register. Either failure stops the whole bundle loading. A base action name is the value of a Lua 5.1 string literal written as the field `name = <string literal>` (the identifier `name`, then `=`, then a quoted or long-bracket string, outside comments, its value decoded by Lua 5.1 escape rules) anywhere in the base_lua file. Not promised before any write: base action names written any other way (for example `["name"] = ...` or a name built at run time) and duplicates among base actions themselves; the bundle's load-time assert names those when Rex loads it. Not promised at all: a registration that does not call the `rex` the bundle gives the input's Lua (for example `_G.rex.action`, because Rex 1.0.1 itself keeps one action per name and refuses no duplicate), a registration that runs after the bundle finishes loading, and duplicate names across plugins in near-source, per-input and per-group outputs.
- [ ] AC-3: --check exits 1 naming the file on Lua drift, on drift a module reports, or when a module CLI's rpc.discover result does not deep-equal its committed document. Discover runs per service with the bundled selector and with no credential env vars, so --check needs no secrets. It exits 0 and writes nothing when clean (file hashes and mtimes unchanged). generate and --check start no `bun build` child and create no binary, as this launch rule states. The engine owns the direct children of its own process, and in generate and --check each one is one of four kinds, started from argv the configuration supplies: (1) an openrpc-discover input's `command` with its `argv_prefix`; (2) a module input's `command`, sent a request with `release: false`; (3) in --check only, a module-reported service `command` with its `argv_prefix`, run by TASK-02's conformance probes; (4) in generate only, a `[hooks]` argv as written, plus the written path for after_one_file_write. The one allowed rewrite is the documented one in openrpc-discover.ts: an executable that is `bun`, the running Bun or a `#!/usr/bin/env bun` script starts as `<running Bun> --no-env-file <script> <args>`. Every other direct child is forbidden, whatever API or path starts it, so the engine never starts `bun build` itself. No file that begins with Mach-O or ELF magic appears in the project directory or the engine's TMPDIR. Not promised: processes an owned child starts (a configured hook or module may run a build of its own), launches that do not go through the C library's posix_spawn, posix_spawnp, execve, fork or vfork, files written outside the project directory and the engine's TMPDIR, and launches by loaders that later tasks add (each states its own).
- [ ] AC-4: --watch stays one process (same PID) (unchanged): after editing the OpenRPC file of one input, its event line lists only that input and another input is not re-run; editing the config reloads every input; its own writes trigger no event within 1 s; SIGINT and SIGTERM exit 0.
- [ ] AC-5: Bar line 6 (unchanged): a test registers 1 custom loader and 2 ordered output plugins through createGenerator() with zero edits under src/; outputs appear in prepend/content/append order. [hooks] before_all_write, after_one_file_write (given the path) and after_all_write run in order as argv with no shell, and a failing hook fails the run.
- [ ] AC-6: Every run prints one JSON summary with elapsed_ms in total and per input; the test prints a TIMING line for generate and for --check (unchanged).

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | rex-codegen.toml is read with Bun.TOML.parse and a closed Zod schema. | AC-1 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-1"` | [ ] TRUE [ ] FALSE |
| 2 | Presets from one config (unchanged): near-source writes per-input Lua next to each client dir (../ siblings allowed, paths escaping the target refused); bundle stacks inputs (and an optional base_lua) in Lua 5.1-safe IIFEs (;(function() ... | AC-2 | `REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-2"` | [ ] TRUE [ ] FALSE |
| 3 | --check exits 1 naming the file on Lua drift, on drift a module reports, or when a module CLI's rpc.discover result does not deep-equal its committed document. | AC-3 | `bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-3"` | [ ] TRUE [ ] FALSE |
| 4 | --watch stays one process (same PID) (unchanged): after editing the OpenRPC file of one input, its event line lists only that input and another input is not re-run; editing the config reloads every input; its own writes trigger no event wit… | AC-4 | `bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-4"` | [ ] TRUE [ ] FALSE |
| 5 | Bar line 6 (unchanged): a test registers 1 custom loader and 2 ordered output plugins through createGenerator() with zero edits under src/; outputs appear in prepend/content/append order. | AC-5 | `bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-5"` | [ ] TRUE [ ] FALSE |
| 6 | Every run prints one JSON summary with elapsed_ms in total and per input; the test prints a TIMING line for generate and for --check (unchanged). | AC-6 | `bun test packages/rex-codegen/test/engine.e2e.test.ts -t "AC-6"` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "TASK-03",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "After T2: the rex-lua plugin, both runners, the preflight validator and conformance.ts exist under packages/rex-codegen; the engine (config/selection/presets/watch/cli, the openrpc and openrpc-discover loaders) does not.",
   "seed_method": "cli",
   "records": [
    "`test -f packages/rex-codegen/src/conformance.ts` exits 0",
    "`test -f packages/rex-codegen/src/engine.ts` exits 1",
    "`test -f packages/rex-codegen/src/loaders/openrpc.ts` exits 1",
    "fixture-cli.ts answers rpc.discover and a product method as a real child process"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   "packages/rex-codegen/src/config.ts",
   "packages/rex-codegen/src/selection.ts",
   "packages/rex-codegen/src/engine.ts",
   "packages/rex-codegen/src/presets.ts",
   "packages/rex-codegen/src/watch.ts",
   "packages/rex-codegen/src/cli.ts",
   "packages/rex-codegen/src/registry.ts",
   "packages/rex-codegen/src/plugins/rex-lua/index.ts",
   "packages/rex-codegen/src/index.ts",
   "packages/rex-codegen/src/loaders/openrpc.ts",
   "packages/rex-codegen/src/loaders/openrpc-discover.ts",
   "packages/rex-codegen/test/engine.e2e.test.ts",
   "packages/rex-codegen/test/fixtures/launch-trace.c"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-1\"",
   "test_tier": "e2e",
   "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts",
   "scenario": {
    "id": "TASK-03.AC-1",
    "test_tier": "e2e",
    "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts",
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
        "implement the criterion in the task's named files, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-1\"` against rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) + fixture-cli.ts",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "The openrpc loader reads files only through T1's reader.",
        "The openrpc-discover loader runs the CLI with an EMPTY allowlisted env (no credential vars), writes exactly one `{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"rpc.discover\"}` line, and accepts only one newline-ended line with exit 0",
        "It refuses everything else: an error reply, extra lines, a non-zero exit, or a timeout (default 10 s), naming the input.",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-1\"` exits 0 (written first as a failing check)"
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
   "text": "rex-codegen.toml is read with Bun.TOML.parse and a closed Zod schema. An unknown key, a bad env-ref name, an env ref given as a literal string, or a credential-bearing URL is refused, naming the key path. Relative paths resolve against the config dir. The generator never reads an env value or a token file. The openrpc loader reads files only through T1's reader. The openrpc-discover loader runs the CLI with an EMPTY allowlisted env (no credential vars), writes exactly one `{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"rpc.discover\"}` line, and accepts only one newline-ended line with exit 0, id 1 and a result that passes T1's reader. It refuses everything else: an error reply, extra lines, a non-zero exit, or a timeout (default 10 s), naming the input. Actions from both loaders run in Rex."
  },
  {
   "id": "AC-2",
   "verify": "REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-2\"",
   "test_tier": "e2e",
   "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
   "scenario": {
    "id": "TASK-03.AC-2",
    "test_tier": "e2e",
    "verification_service": "rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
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
        "implement the criterion in the task's named files, then run `REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-2\"` against rex 1.0.1 isolated server (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched)",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Presets from one config (unchanged): near-source writes per-input Lua next to each client dir (../ siblings allowed, paths escaping the target refused); bundle stacks inputs (and an optional base_lua) in Lua 5.1-safe IIF",
        "end)()) with more than 200 locals in total, refuses duplicate action names, returns { actions = {...} }, and runs both via `rex server run --config <bundle>` and via two require() calls (idempotent); per-input and per-gr",
        "Base collision (needs no Rex, never skipped): in a temp project whose bundle holds input `live` (generated action `live_health`) and a base_lua that returns an action written `name = \"live_health\"`, generate exits 1 with stderr naming `live_health` and the base_lua path, the bundle file does not exist, and a configured before_all_write hook left no marker file.",
        "After a clean generate with a non-colliding base_lua, rewriting base_lua to `name = \"live\\95health\"` (an escape that decodes to live_health) makes --check exit 1 naming `live_health` and the base_lua path with the bundle's hash and mtime unchanged, and makes generate exit 1 with the bundle unchanged.",
        "A base_lua that has `name = \"live_health\"` only inside a `--` line comment and a `--[[ ]]` block comment generates with exit 0.",
        "Declared plugin collision (needs no Rex, never skipped): a plugin `custom-actions` registered through createGenerator() returns Lua that registers `review_prepend` in prepend with `rex.action { ... }`, `review_health` in content with `(rex.action)({ ... })` and `review_append` in append through a local alias of `rex.action`, and declares `actions: [\"review_prepend\", \"review_health\", \"review_append\"]`. With a base_lua that returns an action written `name = \"review_health\"`, generate with check false and with check true both reject naming `review_health` and the base_lua path, the bundle file does not exist, and a configured before_all_write hook left no marker file. After a clean generate with a base_lua written `name = \"base_health\"`, rewriting base_lua to each of the three declared names makes both modes reject naming that name and the base_lua path, with the bundle's hash and mtime unchanged and no hook marker.",
        "Duplicate declarations (needs no Rex, never skipped): a second registered plugin in the same bundle that declares `review_health` makes both modes reject naming `review_health`, input `live` with plugin `custom-actions`, and input `live` with the second plugin, with no bundle written and no hook marker. A plugin that declares `actions: [\"\"]` makes both modes reject naming that plugin.",
        "Declared registrations load (Rex): the clean custom-actions bundle loads in the isolated Rex 1.0.1 server, and `rex do` runs `review_prepend`, `review_health`, `review_append` and `base_health` with exit 0. The 105-input bundle above, whose rex-lua parts declare their 420 names, loads with all 421 actions.",
        "Load-time refusal (Rex): when custom-actions also registers `review_extra` under a name built at run time (`\"review_\" .. \"extra\"`) without declaring it, generate exits 0 (outside the before-write promise), and `rex --autostart=false config check <bundle>`, run by the rex 1.0.1 binary under the isolation terms (temp HOME, REX_AUTOSTART=0, ~/.config/rex untouched; no server needed), exits 1 and prints `Undeclared Rex action name: review_extra`. When custom-actions declares `review_ghost` and never registers it, the same command exits 1 and prints `Declared Rex action name not registered: review_ghost`.",
        "`REX_AUTOSTART=0 bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-2\"` exits 0 (written first as a failing check)"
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
   "text": "Presets from one config (unchanged): near-source writes per-input Lua next to each client dir (../ siblings allowed, paths escaping the target refused); bundle stacks inputs (and an optional base_lua) in Lua 5.1-safe IIFEs (;(function() ... end)()) with more than 200 locals in total, refuses duplicate action names, returns { actions = {...} }, and runs both via `rex server run --config <bundle>` and via two require() calls (idempotent); per-input and per-group expand in sorted order; outputs are byte-identical across runs. The duplicate refusal includes base_lua: when a base action name equals a generated action name, generate and --check both exit 1 naming that name and the base_lua path, and when two generated action names in one bundle are equal, both exit 1 naming that name and both origins (input id and plugin name). Either way generate writes no file and runs no hook, and --check compares no file. A generated action name is a string in the `actions` list that a plugin declares in its PluginOutput (registry.ts), beside its Lua, for an input of the bundle. Nothing else is one: the engine reads no generated name from Lua text. `actions`, when present, holds only non-empty strings; anything else fails the same way, naming the plugin. The built-in rex-lua plugin declares every name it registers. When Rex loads the bundle, each input's Lua registers through a `rex` whose `action` fails with `Undeclared Rex action name: <name>` for a name that input's plugins did not declare, and after that Lua runs, the bundle fails with `Declared Rex action name not registered: <name>` for a declared name it did not register. Either failure stops the whole bundle loading. A base action name is the value of a Lua 5.1 string literal written as the field `name = <string literal>` (the identifier `name`, then `=`, then a quoted or long-bracket string, outside comments, its value decoded by Lua 5.1 escape rules) anywhere in the base_lua file. Not promised before any write: base action names written any other way (for example `[\"name\"] = ...` or a name built at run time) and duplicates among base actions themselves; the bundle's load-time assert names those when Rex loads it. Not promised at all: a registration that does not call the `rex` the bundle gives the input's Lua (for example `_G.rex.action`, because Rex 1.0.1 itself keeps one action per name and refuses no duplicate), a registration that runs after the bundle finishes loading, and duplicate names across plugins in near-source, per-input and per-group outputs."
  },
  {
   "id": "AC-3",
   "verify": "bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-3\"",
   "test_tier": "integration",
   "verification_service": "real filesystem + fixture-cli.ts child processes + DYLD launch tracer built from test/fixtures/launch-trace.c (macOS)",
   "scenario": {
    "id": "TASK-03.AC-3",
    "test_tier": "integration",
    "verification_service": "real filesystem + fixture-cli.ts child processes + DYLD launch tracer built from test/fixtures/launch-trace.c (macOS)",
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-3\"` against real filesystem + fixture-cli.ts child processes + DYLD launch tracer built from test/fixtures/launch-trace.c (macOS)",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "--check exits 1 naming the file on Lua drift, on drift a module reports, or when a module CLI's rpc.discover result does not deep-equal its committed document.",
        "It exits 0 and writes nothing when clean (file hashes and mtimes unchanged).",
        "generate and --check start no `bun build` child and create no binary.",
        "Launch trace (macOS): the test compiles packages/rex-codegen/test/fixtures/launch-trace.c with `xcrun clang -dynamiclib` into a temp dir that is neither the project directory nor the engine's TMPDIR, and starts every traced generate and --check process with DYLD_INSERT_LIBRARIES set to that library, LAUNCH_TRACE_FILE set to a trace file, and TMPDIR set to an empty test-owned dir. The library interposes posix_spawn, posix_spawnp, execve, fork and vfork, writes `<pid>\\t<call>\\t<path>\\t<argv joined by 0x1F>` before it makes the real call, and aborts the process when it cannot write the line. The lines whose pid equals the engine process's pid are every direct child that process started.",
        "Trace fixture and positive controls: one openrpc-discover input, one module input that reports services `one` and `two`, and one after_all_write hook; every configured executable is a file in the project that is neither bare `bun` nor the Bun runtime. The clean generate trace holds the discover child, the module child and the hook child; the clean --check trace holds the discover child, the module child and conformance children for both selectors, and no hook child. Every engine line is owned: its path is absolute, and its executable (argv[2] when the path is the running Bun and argv[1] is `--no-env-file`, otherwise the path) resolves to a configured executable. Outside that Bun form, argv[0] is the configured command as AC-1 resolves it: a command that contains `/` becomes its absolute path against the config dir, and a bare name stays exactly as written while the traced path is the file PATH finds for it. A line with any other argv[0] is forbidden. A fork or vfork line from the engine is forbidden. The module child's request has `release: false`.",
        "Failing controls: the clean run is repeated in each mode with a `--preload` file in the engine process that starts `bun build --help` one way each: Bun.spawnSync with the PATH name `bun`, Bun.spawnSync with process.execPath, and Bun.$ with process.execPath (six runs). Each run's engine lines hold exactly one forbidden line, its argv contains `build`, and the test asserts the classifier reports it.",
        "Bare-name control: an openrpc-discover input whose `command` is the bare name `cat`, with `argv_prefix` holding one path to a file that contains one valid discover reply line, makes generate and --check exit 0, and in each mode that input's engine line has the path PATH resolves `cat` to and argv[0] exactly `cat`. The test also gives the classifier that line with argv[0] replaced by its path and asserts the classifier reports it forbidden.",
        "Binary scan: after each clean mode, no file in the project directory tree or the engine's TMPDIR begins with Mach-O magic (FE ED FA CE, FE ED FA CF, CE FA ED FE, CF FA ED FE, CA FE BA BE) or ELF magic (7F 45 4C 46); the real network module case (compile = true) asserts the same for its project directory after generate and --check.",
        "The launch-trace case is skipped only when CI=true and the platform is not macOS. Anywhere else a missing `xcrun clang`, a library that fails to build, or a clean run with no engine line fails it.",
        "`bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-3\"` exits 0 (written first as a failing check)"
       ],
       "must_not_observe": [
        "the start state is unchanged: the probe files of fixture reproduction still read as listed (nothing ran)",
        "a stub or canned reply from a fake CLI is accepted as the real service's answer (0 real invocations)",
        "fixture-cli's call-count file stays at 0 after a call that should have executed (the call never reached the real CLI)",
        "a clean generate or --check trace with no engine line (the tracer saw nothing, so the run proves nothing)",
        "a forbidden engine line in a clean generate or --check run"
       ]
      }
     }
    ]
   },
   "text": "--check exits 1 naming the file on Lua drift, on drift a module reports, or when a module CLI's rpc.discover result does not deep-equal its committed document. Discover runs per service with the bundled selector and with no credential env vars, so --check needs no secrets. It exits 0 and writes nothing when clean (file hashes and mtimes unchanged). generate and --check start no `bun build` child and create no binary, as this launch rule states. The engine owns the direct children of its own process, and in generate and --check each one is one of four kinds, started from argv the configuration supplies: (1) an openrpc-discover input's `command` with its `argv_prefix`; (2) a module input's `command`, sent a request with `release: false`; (3) in --check only, a module-reported service `command` with its `argv_prefix`, run by TASK-02's conformance probes; (4) in generate only, a `[hooks]` argv as written, plus the written path for after_one_file_write. The one allowed rewrite is the documented one in openrpc-discover.ts: an executable that is `bun`, the running Bun or a `#!/usr/bin/env bun` script starts as `<running Bun> --no-env-file <script> <args>`. Every other direct child is forbidden, whatever API or path starts it, so the engine never starts `bun build` itself. No file that begins with Mach-O or ELF magic appears in the project directory or the engine's TMPDIR. Not promised: processes an owned child starts (a configured hook or module may run a build of its own), launches that do not go through the C library's posix_spawn, posix_spawnp, execve, fork or vfork, files written outside the project directory and the engine's TMPDIR, and launches by loaders that later tasks add (each states its own)."
  },
  {
   "id": "AC-4",
   "verify": "bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-4\"",
   "test_tier": "integration",
   "verification_service": "real node:fs events on a temp project + fixture-cli.ts",
   "scenario": {
    "id": "TASK-03.AC-4",
    "test_tier": "integration",
    "verification_service": "real node:fs events on a temp project + fixture-cli.ts",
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-4\"` against real node:fs events on a temp project + fixture-cli.ts",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "--watch stays one process (same PID) (unchanged): after editing the OpenRPC file of one input, its event line lists only that input and another input is not re-run; editing the config reloads every input; its own writes ",
        "`bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-4\"` exits 0 (written first as a failing check)"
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
   "text": "--watch stays one process (same PID) (unchanged): after editing the OpenRPC file of one input, its event line lists only that input and another input is not re-run; editing the config reloads every input; its own writes trigger no event within 1 s; SIGINT and SIGTERM exit 0."
  },
  {
   "id": "AC-5",
   "verify": "bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-5\"",
   "test_tier": "integration",
   "verification_service": "real generate runs on temp files and real hook processes",
   "scenario": {
    "id": "TASK-03.AC-5",
    "test_tier": "integration",
    "verification_service": "real generate runs on temp files and real hook processes",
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-5\"` against real generate runs on temp files and real hook processes",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "Bar line 6 (unchanged): a test registers 1 custom loader and 2 ordered output plugins through createGenerator() with zero edits under src/; outputs appear in prepend/content/append order.",
        "`bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-5\"` exits 0 (written first as a failing check)"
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
   "text": "Bar line 6 (unchanged): a test registers 1 custom loader and 2 ordered output plugins through createGenerator() with zero edits under src/; outputs appear in prepend/content/append order. [hooks] before_all_write, after_one_file_write (given the path) and after_all_write run in order as argv with no shell, and a failing hook fails the run."
  },
  {
   "id": "AC-6",
   "verify": "bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-6\"",
   "test_tier": "integration",
   "verification_service": "real generate and --check runs",
   "scenario": {
    "id": "TASK-03.AC-6",
    "test_tier": "integration",
    "verification_service": "real generate and --check runs",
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
        "implement the criterion in the task's named files, then run `bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-6\"` against real generate and --check runs",
        "run the same command a second time and confirm the output is unchanged (deterministic)"
       ]
      },
      "end_state": {
       "must_observe": [
        "`bun test packages/rex-codegen/test/engine.e2e.test.ts -t \"AC-6\"` exits 0 (written first as a failing check)"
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
   "text": "Every run prints one JSON summary with elapsed_ms in total and per input; the test prints a TIMING line for generate and for --check (unchanged)."
  }
 ]
}
-->

## Agent instructions

Reading list, in this order:

1. [PRIMARY PATTERN] `packages/rex-codegen/test/engine.e2e.test.ts` at 3cc7754: `customActionBundle` and the two registered-plugin AC-2 cases (lines 355-445), which the declared-name cases replace, and `classifyLaunch` (lines 666-678), whose `launch.argv[0] !== launch.path` test the bare-name rule in AC-3 replaces.
2. `packages/rex-codegen/src/engine.ts` at 3cc7754: `render` (lines 183-253), where the bundle check moves from scanned Lua to declared names, and `run` (every file renders before any hook, write or comparison).
3. `packages/rex-codegen/src/presets.ts` at 3cc7754: `baseActionNames` (line 144, keep), `emittedActionNames` (line 198, delete) and `wrapBundle` (line 226).
4. `packages/rex-codegen/src/registry.ts`: `PluginOutput` (line 17).
5. `packages/rex-codegen/src/plugins/rex-lua/index.ts`: `buildRexLuaParts` (lines 252-342). Its `seenActions` map holds exactly the names its content registers.
6. `packages/rex-codegen/src/loaders/openrpc-discover.ts` at 3cc7754: `credentialFreeArgv` (lines 17-40). Every engine launch kind goes through it.
7. `packages/rex-codegen/test/helpers.ts`: `luaToolSkip`, `runCmd`, `makeShortTempDir` and `startIsolatedRex`. Read only: TASK-07 owns this file.

Coding standards: `AGENTS.md` at the repository root (section "Verification gates"), with the root Biome 2.6.9 and TypeScript 7.0.2 configuration.

Work notes:

- Start from candidate 3cc7754. If `git cat-file -t 3cc7754632212e6287d00ab6fe13d4002b43a42f` prints `commit`, check out every `> Files:` path from it. At 3cc7754, F-TASK-03-1 to F-TASK-03-7 are fixed, all six verify commands exit 0 and the root suite passed 144 tests. Two findings are open: F-TASK-03-8 (AC-2) and F-TASK-03-9 (AC-3).
- AC-2, before any write: add `readonly actions?: readonly string[]` to `PluginOutput`. In rex-lua, return `actions: [...seenActions.keys()]` and change nothing else in that file. In a bundle, check each declared list, then compare the declared names with the base action names and with each other, before any hook, write or file comparison. Delete `emittedActionNames` and the scan-only test cases built on it. The engine must not scan plugin Lua for names.
- AC-2, at load: in `wrapBundle`, give each input's Lua a `rex` built from that input's declared names, as in the probed Lua in the ask-36 amendment below. base_lua keeps the bundle-level `rex`, which refuses duplicates but has no declared list. Write the declared names into the bundle as Lua string literals (`luaString` in `plugins/rex-lua/escape.ts`), so the bundle stays byte-identical across runs.
- A registered plugin is reachable only through createGenerator(), so its AC-2 cases call `generate(config, { check })` with check false and true. The ask-32 base-collision cases keep using the CLI.
- AC-3 (F-TASK-03-9): in `credentialFreeArgv`, return argv[0] as `resolveExecutable` gives it for every non-Bun command. Keep the Bun rewrite as it is. Bun.spawn finds a bare name through PATH even with `env: {}` and keeps argv[0] as written (probed). Fix it once in that function, because every launch kind goes through it. Then update `classifyLaunch` to the rule in AC-3's must_observe.
- AC-1, AC-4, AC-5 and AC-6 passed review. Keep their tests and assertions as they are. Keep the ask-32 base-collision cases, the six AC-3 failing controls and the binary scan.
- Keep `packages/rex-codegen/test/fixtures/launch-trace.c` as committed at 3cc7754: the ask-32 source plus its abort on a failed or short write, which review cycle 3 accepted. Build it once per test run, and start each traced engine process so the test knows its pid.
- Keep the skip gate inline in engine.e2e.test.ts (`process.env.CI === "true" && process.platform !== "darwin"`). Do not add it to helpers.ts.
- The before-write cases (base collision, declared plugin collision, duplicate declarations) need no Rex. Do not wrap them in `luaToolSkip`. The Rex cases (declared registrations load, load-time refusal) use `luaToolSkip(REX_BIN)`.
- `rex config check` takes the bundle as a positional PATH: `rex --autostart=false config check <bundle>`. It has no `--file` flag.
- Do not edit `conformance.ts`, `helpers.ts` or any network module file. Other tasks own them.
- Run the full root suite once before handoff, attach its log, and report any failure as you find it, with no edit outside this task's files.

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
- The launch tracer relies on Bun's signature keeping `com.apple.security.cs.allow-dyld-environment-variables` (Bun 1.4.2 has it). A Bun build without it ignores DYLD_INSERT_LIBRARIES; the clean runs then trace no engine line and the case fails, not passes. CI (ubuntu-24.04) skips the case, so the launch rule's proof is the local macOS receipt.
- Rex 1.0.1 keeps one action per name and refuses no duplicate itself (probed 2026-12-04, ask-36). Only the bundle's own `rex` refuses a duplicate at load, so a registration that bypasses it, such as `_G.rex.action`, can replace another action without an error. AC-2 states this as not promised.

## Verification posture

Per the Supreme Rule: this task is complete only when every AC is verified against the REAL service its row names — real child processes, a real isolated Rex server, real loopback servers, real linter binaries, real filesystem checks. A criterion whose proof is a stub, a skip, or a mocked service is not met. Attach one proof row per AC (command verbatim, exit code, RED and GREEN artifact paths, the line showing the real service was hit).

## Amendments

### 2026-12-04: Rex pin moved to the installed 1.0.1 (ask-28, owner amendment q-01-09)

Authorized by the owner's answer to q-01-09, "Pin 1.0.1, auto-updates off" (answered 2026-12-04T19:53:38Z; amendment `0fcfc2628a702ad6ac8afd42d67c4877fc59c1091bfb5adac9cffae6513ffbad`, item 0; ask ask-28, kind revise). It replaces the earlier pin to 0.1.0-preview.27 in this file, and it supersedes ask-26, which asked for 1.0.0-preview.1. Rex updated itself to 1.0.1 on 2026-12-04, no 1.0.0-preview.1 build is left on this Mac, and Rex automatic updates are now off until the sprint ends.

What changed:

- **verification_service and action steps.** AC-1 and AC-2 now name `rex 1.0.1 isolated server` in place of the old pin: 6 places, at the requirement, its scenario, and its action step. The isolation terms (REX_AUTOSTART=0, temp HOME and socket, ~/.config/rex untouched) are unchanged.
- **Reproduction fixture and prose.** Neither named a Rex build, so nothing moved there.

Checked 2026-12-04 on this Mac. `/opt/homebrew/bin/rex` is on PATH. `rex version` exits 0 and prints `rex 1.0.1` (commit fd6318a2a8b1, built 2026-12-03T16:21:45Z, api revision 31). `rex --version` is not a valid flag, so no check may use it. On trunk commit 1c77e95, after `bun install --frozen-lockfile`, `REX_AUTOSTART=0 REQUIRE_REX=1 bun test packages/rex-codegen/test/lua-rex.e2e.test.ts -t "AC-1"` (TASK-02's landed Rex check) exited 0 with 1 pass and 0 fail against an isolated server on a temp socket, so the named service runs under these isolation terms.

Not changed: the objective, AC-1 to AC-6 and their text, every verify command, the test criteria table, the `reproduction` fixture, the 11 write paths, the dependencies on TASK-01 and TASK-02, the AGENT line, and the Risks.

For the next agent: each AC-1 and AC-2 receipt names rex 1.0.1 as its service and records the first line of `rex version`. Do not install, update, replace or reconfigure the installed Rex. If `rex version` prints anything other than `rex 1.0.1`, stop and report it as a blocker.

### 2026-12-04: AC-2 and AC-3 refined after three attempts (ask-32, refine)

Source: the attempts_due decision `attempts_due:TASK-03:2026-12-04T21:58:13.573784Z` (implementer 01a24311-58b5-7131-a4ff-59775bc2b31d, then review cycles 1 and 2, both NEEDS_FIXES, at 9369a81 and b0c67df) and triage-1 (route `contract`, target AC-3 and TC-3).

**Choice: refine.**

- Why not split: a split keeps only code that passed its checks on its own. AC-1 and AC-4 to AC-6 passed at b0c67df, but they run through the same generate and --check entry points (`run` and `render` in engine.ts) that still accept a bundle Rex refuses (F-TASK-03-5). The triage found no slice that lands without those entry points, so there is no seam to split at.
- Why refine: AC-3 failed twice for a contract reason, not a code reason. "Start no `bun build` child" named no set of launches, so each review found a route the test did not watch: PATH lookups in cycle 1 (F-TASK-03-4), then `Bun.$` in cycle 2 (F-TASK-03-6, U-TASK-03-2). Hooking one more API proves only that API. The refined rule lists the launches the engine owns, observes every launch at the C library, and says what it does not promise. The probe below shows the b0c67df engine already starts only the launches the rule allows. AC-2 already required refusing duplicates in a bundle with base_lua; the refinement says what a base action name is and makes both commands' failure part of the check.

What changed:

- AC-3: the last sentence now carries the launch rule: four kinds of engine-owned launch, the one allowed argv rewrite, everything else forbidden, a binary scan, and a stop rule. Its must_observe adds the tracer, the trace fixture with positive controls and the classifier, six failing controls, the binary scan and the skip gate. Its must_not_observe adds an empty clean trace and a forbidden line in a clean run. Its verification_service adds the tracer.
- AC-2: the duplicate refusal includes base_lua, with a closed definition of a base action name and a stop rule. Its must_observe adds three base-collision checks that need no Rex.
- Write paths: added `packages/rex-codegen/test/fixtures/launch-trace.c` (the tracer source) to `> Files:` and `guardrails.write_allowed`.
- Added `## Agent instructions` and one risk.

How a reviewer judges a launch finding against AC-3: the finding must show either a direct child of the engine process that the trace records and the classifier calls owned although the rule forbids it, or a launch through posix_spawn, posix_spawnp, execve, fork or vfork that the trace misses. A route the trace records is already judged by the classifier. A launch by an owned child is outside the rule.

Probe record, 2026-12-04, on this Mac (macOS 26.4.1, build 25E253, an admin user; no sudo, SIP unchanged, nothing installed):

- `codesign -dv --entitlements - ~/.bun/bin/bun` (Bun 1.4.2): hardened runtime with `com.apple.security.cs.allow-dyld-environment-variables` and `com.apple.security.cs.disable-library-validation`, so dyld loads DYLD_INSERT_LIBRARIES into Bun with no SIP change.
- `xcrun --find clang` resolves Xcode's clang. `xcrun clang -dynamiclib -O2 -Wall -o launch-trace.dylib launch-trace.c` built the library below, with one warning that vfork is deprecated.
- Route probe: a Bun script started with the library traced 11 of 11 launches under its own pid: Bun.spawn (absolute path and PATH name), Bun.spawnSync (absolute), Bun.$ (absolute, PATH name, and with `.env({})`), and node:child_process spawnSync, execSync, execFileSync, spawnSync with `shell: true`, and exec. All went through posix_spawn; the shell routes show `/bin/sh -c ...` as the direct child.
- Engine probe against the b0c67df CLI: `bun [--preload <control>] packages/rex-codegen/src/cli.ts generate --config <project>/rex-codegen.toml [--check]`, with one openrpc-discover input, one module input reporting services `one` and `two`, and the classifier in AC-3. Clean generate exited 0 with 2 engine launches (`<bun> --no-env-file <project>/fixture`, `<project>/module`) and 0 forbidden. Clean --check exited 0 with 44 engine launches (the discover child, the module child, and 21 conformance children for each of `one` and `two`) and 0 forbidden. Each failing control (Bun.spawnSync by PATH name, Bun.spawnSync by process.execPath, Bun.$ by process.execPath) added exactly 1 forbidden line, `... build --help`, in generate and in --check: 6 of 6. A rerun with an `after_all_write = ["./hook"]` hook added `<project>/hook` to the clean generate trace (3 engine launches) and nothing to the clean --check trace; both stayed at 0 forbidden. No line came from another pid, because the engine starts its children with an empty environment.
- Not probed: Linux. The trace case skips on CI (ubuntu-24.04) under the gate in AC-3.

Library source as probed (sha256 `342bbef93af1da07e7914438140400aa78a061375dca3c97fa1979214c711306`):

```c
// Records every process-creation call made through the C library by the
// process that loads it (DYLD_INSERT_LIBRARIES). One line per call, written
// before the real call so a failed or denied launch is still recorded:
//   <pid>\t<call>\t<path>\t<argv[0]>\x1f<argv[1]>...\n
#include <fcntl.h>
#include <spawn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define INTERPOSE(replacement, original) \
  __attribute__((used)) static struct { const void *r; const void *o; } \
  interpose_##original __attribute__((section("__DATA,__interpose"))) = { \
    (const void *)(unsigned long)&replacement, (const void *)(unsigned long)&original };

static void record(const char *call, const char *path, char *const argv[]) {
  const char *file = getenv("LAUNCH_TRACE_FILE");
  if (!file) return;
  char line[16384];
  int n = snprintf(line, sizeof line, "%d\t%s\t%s\t", getpid(), call, path ? path : "");
  for (int i = 0; argv && argv[i] && n < (int)sizeof line - 2; i++)
    n += snprintf(line + n, sizeof line - n, "%s%s", i ? "\x1f" : "", argv[i]);
  if (n > (int)sizeof line - 2) n = sizeof line - 2;
  line[n++] = '\n';
  int fd = open(file, O_WRONLY | O_APPEND | O_CREAT | O_CLOEXEC, 0600);
  if (fd < 0) abort(); // an unrecordable launch must not pass silently
  write(fd, line, n);
  close(fd);
}

static int t_posix_spawn(pid_t *pid, const char *path, const posix_spawn_file_actions_t *fa,
                         const posix_spawnattr_t *attr, char *const argv[], char *const envp[]) {
  record("posix_spawn", path, argv);
  return posix_spawn(pid, path, fa, attr, argv, envp);
}
static int t_posix_spawnp(pid_t *pid, const char *file, const posix_spawn_file_actions_t *fa,
                          const posix_spawnattr_t *attr, char *const argv[], char *const envp[]) {
  record("posix_spawnp", file, argv);
  return posix_spawnp(pid, file, fa, attr, argv, envp);
}
static int t_execve(const char *path, char *const argv[], char *const envp[]) {
  record("execve", path, argv);
  return execve(path, argv, envp);
}
static pid_t t_fork(void) {
  record("fork", "", NULL);
  return fork();
}
static pid_t t_vfork(void) {
  record("vfork", "", NULL);
  return fork(); // a wrapper cannot return through vfork safely
}
INTERPOSE(t_posix_spawn, posix_spawn)
INTERPOSE(t_posix_spawnp, posix_spawnp)
INTERPOSE(t_execve, execve)
INTERPOSE(t_fork, fork)
INTERPOSE(t_vfork, vfork)
```

Not changed: the objective; AC-1, AC-4, AC-5 and AC-6 and their checks; the first three sentences of AC-3; every verify command; the test criteria table; the `reproduction` fixture; the Rex 1.0.1 pin and its isolation terms (ask-28); the Rex-on-CI convention (Rex-backed cases use `luaToolSkip(REX_BIN)` from packages/rex-codegen/test/helpers.ts, skipped only when CI=true, Rex is absent and REQUIRE_REX is not 1); the dependencies on TASK-01 and TASK-02; the AGENT line. No assertion that b0c67df proves is lowered: the existing AC-3 cases, `observeLaunches` and the duplicate-prefix check stay.

For the next agent: TASK-04 depends on this task and has not started. Its usage and just loaders will add their own launches; AC-3 does not judge them.

### 2026-12-04: AC-2 generated names come from declared lists, and AC-3's check reads argv[0] (ask-36, refine)

Source: the attempts_due decision `attempts_due:TASK-03:2026-12-04T22:58:12.168587Z`, and triage-3 (route `contract`, target AC-2 at TASK-03.md:30). Its three attempts ran on the ask-32 contract: implementer 01a24348-3b8c-7de2-908b-638e7f97b682 and its review cycle 3 (NEEDS_FIXES at 5919bd1), then implementer 01a243a6-2169-7123-ae8a-d5a50e96a3e7 (blocked at 3819d7e on the root gate, which TASK-13 has since repaired, then review cycle 4, NEEDS_FIXES at 3cc7754). This is TASK-03's second contract rewrite. ask-32 was the first.

**Choice: refine.**

- Why not split: triage-3 found no slice that lands as it is. AC-1 and AC-3 to AC-6 pass at 3cc7754, but they run through the same generate and --check entry points that still accept a colliding bundle (F-TASK-03-8) and rewrite a bare command's argv[0] (F-TASK-03-9). A split would leave both defects reachable.
- Why refine: AC-2 failed three times for a contract reason. ask-32 defined a base action name but left "a generated action name" open, and output plugins hand the engine raw Lua. So the engine had to find names in arbitrary Lua: first it knew only rex-lua's names (F-TASK-03-7), then it scanned for `rex.action` calls and missed `(rex.action)(...)` (F-TASK-03-8). Aliases and names built at run time mean no scan can be complete. Now each plugin declares its names beside its Lua. The engine compares only declared names before any write, and the bundle compares declared names with registered names when Rex loads it.
- F-TASK-03-9 is a code defect under AC-3's rule as written (triage-3), and the rule stays as it is. But AC-3's check never tested argv[0]: the 3cc7754 classifier even required argv[0] to equal the resolved path. The check now reads argv[0] against the rule.

What changed:

- AC-2 text: a generated action name is a string a plugin declares in `PluginOutput.actions`. The engine reads no name from Lua. Both modes refuse a declared name that equals a base action name or another declared name, before any write, hook or file comparison. A malformed `actions` list fails, naming the plugin. rex-lua declares its names. At load, each input's `rex` refuses an undeclared name, and the bundle refuses a declared name that was never registered. The not-promised list adds registrations that bypass the bundle's `rex`, registrations after load, and the non-bundle presets. The base-name definition and its stop rule are ask-32's, unchanged.
- AC-2 must_observe: four new cases. Two need no Rex and are never skipped (declared plugin collision, duplicate declarations). Two run on Rex (declared registrations load, load-time refusal). The ask-32 cases stay.
- AC-3 must_observe: the classifier also checks argv[0] outside the Bun form, and a bare-name control (`cat`) checks argv[0] in both modes. AC-3's text, its launch rule, the tracer and its other checks are unchanged.
- Write paths: added `packages/rex-codegen/src/plugins/rex-lua/index.ts` to `> Files:` and `guardrails.write_allowed`, so rex-lua can declare its names. The binding scope gives this file to chunk T2. TASK-02, which owned it, is complete, and no pending task owns it. Only rex-lua's returned object changes.
- Agent instructions, rewritten for a start from 3cc7754, and one risk.

How a reviewer judges an AC-2 collision finding: the finding must show one of three things.

1. generate or --check accepts a bundle in which a declared name equals a base action name or another declared name.
2. A bundle loads in Rex although an input's Lua, through the `rex` the bundle gives it, registered a name its plugins did not declare, or did not register a name they declared.
3. The engine reads a generated name from Lua text.

A Lua spelling that the declared lists do not cover is judged at load under item 2, not before the write. A registration that bypasses the bundle's `rex` is outside the promise.

Probe record, 2026-12-04, on this Mac: rex 1.0.1 at /opt/homebrew/bin/rex, Bun 1.4.2, and the isolation terms of ask-28 (temp HOME, REX_AUTOSTART=0, temp socket).

- Rex does not refuse duplicate action names. A config that registers `x_dup` twice loaded, and `rex do x_dup` printed `"second"` with exit 0. The bundle's own `rex` is therefore the only load-time duplicate check, which is why a bypass is outside the promise.
- Declared-name wrapper: a hand-built bundle in the 3cc7754 `wrapBundle` shape, plus the per-input check below, registered four declared names in five spellings: `rex.action { ... }`, `(rex.action)({ ... })`, a local alias of `rex.action`, `rex["action"](...)` and a name built at run time (`"review_" .. "append"`). It loaded in an isolated server, and `rex do` ran all four actions and `base_health` with exit 0. A second config that required the bundle twice got the same table, with 5 actions.
- Undeclared name: with `review_health` left out of the declared list, the server started but found no action at all, `base_health` included, because Rex refuses the whole file. `rex --autostart=false config check <bundle>` needs no server. It exited 1 and printed `error undeclared.lua:7: Undeclared Rex action name: review_health`, then `Error: the configuration has errors`.
- Declared name never registered: with `review_ghost` added to the list, the same command exited 1 and printed `Declared Rex action name not registered: review_ghost`.
- Bypass: a part that also called `_G.rex.action` with the name `base_health` loaded with no error, and the bundle's own registration, which runs last, won. This is outside the promise.
- Bare-name launch: under the ask-32 tracer (built from its source, sha256 `342bbef93af1da07e7914438140400aa78a061375dca3c97fa1979214c711306`, with `xcrun clang -dynamiclib -O2 -Wall`), `Bun.spawn(["cat", file], { env: {} })` traced `posix_spawn` with path `/bin/cat` and argv[0] `cat`. `Bun.spawn(["/bin/cat", file], { argv0: "cat" })` traced the same line, and `Bun.spawn(["/bin/cat", file])` traced argv[0] `/bin/cat`. `Bun.spawn(["./rel.sh", file], { cwd })` traced the relative path `./rel.sh`, which is why a command that contains `/` resolves to its absolute path (AC-1) before launch. Review cycle 4's `cat` reproduction (evidence `reviewer-cycle-4-r0/path-trace.log`) shows generate and --check exit 0 with `command = "cat"` and one reply-file argument.
- Not probed: Linux, and the engine with these changes. The probes used hand-built bundles and direct Bun.spawn calls.

Probed Lua, for reference (the check, not a required shape):

```lua
local actions, seen, declared, registered = {}, {}, nil, nil
local runtime = rex
local rex = setmetatable({ action = function(action)
  if declared ~= nil then
    local ok = false
    for _, name in ipairs(declared) do if name == action.name then ok = true end end
    assert(ok, 'Undeclared Rex action name: ' .. tostring(action.name))
    registered[action.name] = true
  end
  assert(not seen[action.name], "Duplicate Rex action name: " .. action.name)
  seen[action.name] = action
  actions[#actions + 1] = action
end }, { __index = runtime })
-- base_lua IIFE here, with declared = nil
declared = { "review_prepend", "review_health", "review_append", "review_key" }
registered = {}
-- that input's IIFE here
for _, name in ipairs(declared) do assert(registered[name], 'Declared Rex action name not registered: ' .. name) end
declared = nil
-- repeat the block from `declared = {` to `declared = nil` for each input
for _, action in ipairs(actions) do runtime.action(action) end
return { actions = actions }
```

Not changed: the objective; AC-1, AC-4, AC-5 and AC-6 and their checks; AC-3's text, its launch rule and the tracer source; every verify command; the test criteria table; the `reproduction` fixture; the Rex 1.0.1 pin and its isolation terms (ask-28); the Rex-on-CI convention (Rex-backed cases use `luaToolSkip(REX_BIN)` from packages/rex-codegen/test/helpers.ts, and skip only when CI=true, Rex is absent and REQUIRE_REX is not 1); the dependencies on TASK-01 and TASK-02; the AGENT line. No assertion that 3cc7754 proves is lowered.

For the next agent: start from 3cc7754 as the Agent instructions say. TASK-04 depends on this task and has not started. It edits engine.ts and adds the usage and just loaders. Loaders return models, not Lua, so they need no `actions` list.

## Handoff

```json
{
  "task": "TASK-03",
  "commit_sha": "c1ac39bd5e8a788f3b5f05ed8b0f02fba5b1bbd1",
  "done": "Implemented ask-36 from 78e88499330dbce01d5e687da9c424d329216b0c. Generate and --check validate bundle action declarations before touching outputs, and isolated Rex 1.0.1 rejects undeclared or missing registrations at load. Bare non-Bun discovery commands preserve argv[0] while Bun resolves the executable through PATH. All six acceptance checks passed twice. Frozen install, lint, typecheck, workflow checks, and the workspace suite passed with 147 tests and zero failures.",
  "deviations": [
    "Retained the original start-state RED logs for AC-1 and AC-4 through AC-6 and captured fresh RED logs for the amended AC-2 and AC-3 on the cycle-6 base.",
    "The workspace log and all four other workspace gate receipts are under implementer-cycle-6/green/."
  ],
  "concerns": [],
  "findings": [
    "F-TASK-03-8 is resolved by declared-name preflight in packages/rex-codegen/src/engine.ts:237 and isolated per-input registration checks in packages/rex-codegen/src/presets.ts:201.",
    "Cycle-6 red/ac-2-edge-cases.log also reproduced a missed collision for a multi-byte Lua decimal escape and a bundle that accepted an undeclared registration after pcall caught the error.",
    "F-TASK-03-9 is resolved at packages/rex-codegen/src/loaders/openrpc-discover.ts:40, and the macOS trace caught all six build controls and classified a rewritten cat argv[0] as forbidden in both modes."
  ],
  "scope_impact": [],
  "feedback": []
}
```
