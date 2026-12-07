# FIX-RH-GATE: Make the Human Testing Gate runnable as written and end it with first contact (T1, T2, T3, T4, T6 rewritten; T9 added)

> Assignee: bun-implementer
> Reviewer: open-rpc-reviewer
AGENT: planner=open-rpc-planner | implementer=bun-implementer | reviewer=open-rpc-reviewer
> Priority: P1
> Type: fix
> Repo: clever-girl
> Repo Root: this sprint's worktree (see > Scope)
> Depends on: none
> Files: .spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md
> Patterns: minimum-diff-discipline, anti-stub
> Scope: /Users/justinrich/.config/brain/improvements/imp-abstraction-translation-layer-rust-1796225683.json (binding; chosen option owner-revised-ts; its brief is the first-contact promise) and the published red-hat report `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/red-hat-report.md` (sha256 `4385d5e9fe7103e43ca7052fc432a1027ab550be39871bec8599b22e23bd356c`), findings F-009 to F-014 and their change CHG-007

## Context

**What this task is.** SPRINT.md's Human Testing Gate is the list of steps a person runs at the end of the sprint to accept it. The red-hat review tried each step on this Mac and found that five could not be run or could not show what they promise, and that the gate never ends with the person using the product on something of their own. The orchestrator recorded one `red_hat` add decision for each HIGH finding, all pointing here, and added F-013 (MEDIUM) because the fix is in the same steps. This task changes only the gate section of SPRINT.md: no product code, no doc.

| Finding | Step | What goes wrong today |
|---|---|---|
| F-009 | T1 | The command is the bare `openrpc-linter`, which is not on PATH after the listed setup (exit 127). It lints one contract, but the expectation speaks for all three. |
| F-010 | T2 | The command prints one framing line, `probes=21/21 calls=0/0 undeclared=0 ok=true`. No method runs, so the promised "one report line per method" and the undeclared-status check cannot be seen. |
| F-011 | T3 | "The example config" (packages/rex-codegen/test/fixtures/e2e.rex-codegen.toml) is full of harness placeholders such as `@JUST@` and fails to generate. `rex config check --json` with no path checks the account's own init.lua, not the generated Lua. |
| F-012 | T4 | The walkthrough it cites ends with direct CLI calls. It never starts a Rex server, calls a generated action, or reads the count after a refused call. |
| F-013 | T6 | It names no command that stages the two packagings, and its "no tRPC numeric code" check needs a real tRPC reply, which framing-only conformance never produces. |
| F-014 | (none) | The last step replays the docs' fixed example. No step has the person use the product on a program of their own choosing. |

**What the fix is.** `## Replacement gate text` gives the new pre-steps and the full step list. T1, T2, T3, T4 and T6 become commands a person pastes in order, each followed by the exact output to look for. A new step 9, first contact, ends the gate. T5, T7 and T8 keep their text exactly, as the ask requires. Each step works only in its own `/tmp/cg-gate-t<N>` folder, which its first command recreates.

**The rules a gate step must follow.** These come from the tools that read and judge the gate:

- A step is one `- [ ] N.` line plus indented continuation lines. `flow_coverage_check.py --emit-gate-steps` (the parser /kb-run-human-tests uses) joins the continuation lines with single spaces, so no command may span two lines.
- A step must not run a test runner. /kb-run-human-tests' D7 blocks a step whose command is a test runner such as `bun test` (kb-improvement-tasks-plan records 17 such steps that kept an improvement from closing, issue #94), so every step drives the product: the CLIs, `rex`, the linter and the loopback fixtures.
- Each command sits in backticks after "Run, in order, from the repo root:" and before "Expect". Labels such as "(a, framing only)" are plain text, so each verify can pull out and run exactly the commands a person sees.
- The last step starts with "First contact" (`is_first_contact`). It launches the product the documented way, on the person's machine as it is, with nothing seeded and no HOME override, and stops before any write unless it names a copy (HUMAN-TESTING-GATE-FIELD-GUIDE.md § First contact).

**First contact, as written.** The improvement's brief says what the product is for: "This tool in clever-girl that reads any command-line program with a strongly typed interface and writes Rex Lua actions that match that interface and run the program through rex.exec(argv[, opts])." The typed programs the owner has on this Mac are justfiles (herdr, herdr-app, herdr-core, exo). Step 9 therefore describes the owner's herdr-app justfile once, in the form docs/how-it-works.md's worked example gives (`loader = "just"`, `command = "just"`), and generates its actions with the documented launch command. It checks the generated file with the person's own `rex`. It then calls the read-only `default` recipe (`@just --list`) through Rex and compares the result with the person's own `just --list`. It calls `notes-check` only with a value the generated Lua refuses, so that recipe, which makes network requests, never runs. A Rex server writes its records under HOME (`$HOME/Library/Application Support/rex/servers/...`; seen in the planner probe), so only the throwaway server and its calls use a named temporary HOME. Generation and the Rex check use the machine as it is. The step stops before the one real write: adding the bundle to the person's `init.lua`. The person can point it at another justfile by changing the path and the two recipe names.

**Planner finding P-1: open, and it blocks step 9.** The `just` and `usage` loaders read a tool's specification through `readTool` (packages/rex-codegen/src/loaders/usage.ts:268), which spawns the tool with `env: {}`. With no PATH in the child's environment, Bun cannot find a bare program name. So `command = "just"`, the form docs/how-it-works.md documents, fails on any machine with `Executable not found in $PATH: "just"`, and `command = "mise"` fails the same way. A full path works. The tests never saw it, because inputs.e2e.test.ts and the e2e config substitute absolute paths (`@JUST@`, `@MISE@`). The `openrpc-discover` loader already resolves a bare name with `Bun.which` before it spawns with an empty environment (packages/rex-codegen/src/loaders/openrpc-discover.ts:21), which points to the fix. This task has no source write path and does not fix it. Step 9 is written the way a person will run it, so today it fails at its generate command, and that is the honest result: first contact exists to catch exactly this. T3, a factory step, names just by its full path (`$(command -v just)`) so that it tests what it is for. **The gate cannot pass until a product task fixes P-1.**

**Two more Rex facts the steps rely on (planner probe).** `rex config check --json` given a missing file exits 0 and reports `"exists": false`, so T3 and step 9 print and read an `exists=… diagnostics=… actions=…` line, never the exit code alone. `rex server run --restore=false` with `--state-dir` and `--config` still writes server records under HOME, which is why T4's and step 9's servers get a temporary HOME.

**Write paths, and why:**

| File | Why |
|---|---|
| .spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md | Its `## Human Testing Gate` section: the pre-steps and the steps between the TESTING-GATE markers. Nothing else in the file changes. |

No doc changes. T4's Rex commands live in the gate, not in docs/building-modules.md, because docs.test.ts pins that walkthrough word for word (`WALKTHROUGH_COMMANDS`, TASK-08's AC-2).

For the pinned decisions and the chunks' full text, read the binding scope named on the `> Scope:` line. That contract is binding. You may NOT touch files outside the `> Files:` list above, or any part of SPRINT.md outside its gate section.

## Replacement gate text

**Block A** replaces everything from the line `Pre-steps (one-time, before step 1):` up to the blank line before `<!-- TESTING-GATE-START -->`:

```markdown
Pre-steps (one-time, before step 1):

- Run every step from the root of the sprint worktree in a terminal on this Mac, with Bun 1.4.2 installed and `bun install --frozen-lockfile` run at the root. Paste each command as written, in order; one command is one line.
- Steps 1, 2, 3, 4, 6 and 9 each work only in their own folder, `/tmp/cg-gate-t1` to `/tmp/cg-gate-t9`, which the step's first command recreates. No step writes anywhere else outside the worktree.
- Steps 3, 4, 7 and 9 need `rex` 1.0.1 on PATH (`rex version` prints `rex 1.0.1`, commit fd6318a2a8b1, api revision 31; `rex --version` is not a valid flag). Steps 4 and 9 start a throwaway Rex server with its own socket, state folder and HOME under that step's `/tmp` folder, and stop it at the end; your own Rex server, sessions and `init.lua` are not touched.
- Steps 1 to 4 and 9 need `python3` (they print reports with it); step 4 also runs the Python example module. Steps 3 and 9 need `just` 1.59.0 on PATH (the just loader refuses any other version).
- Step 7 needs the sibling clone ../home-one (the receipt run fails closed without it) and takes minutes: it starts local wrangler dev Workers with local R2 and D1.
- Step 9 uses `~/Projects/herdr-app/justfile`, a project of yours on this Mac. To use another justfile you work with, change its path and the two recipe names in step 9's commands.
- No step needs a deployed service. If a step stops halfway, run `pkill -f /tmp/cg-gate-t` before you repeat it, to stop a server it left running.
```

**Block B** replaces every line between `<!-- TESTING-GATE-START -->` and `<!-- TESTING-GATE-END -->`; the two marker lines stay. Steps 5, 7 and 8 in it are today's text, unchanged:

```markdown
- [ ] 1. (T1) The OpenRPC linter the repository installs passes the three committed contracts and refuses a bad one. Run, in order, from the repo root:
      `for f in identity hono trpc-router; do printf '%s ' $f; node_modules/.bin/openrpc-linter lint openrpc/fixtures/$f.openrpc.json -r openrpc/rules.yml --format json; done`;
      `rm -rf /tmp/cg-gate-t1 && mkdir -p /tmp/cg-gate-t1 && python3 -c 'import json; d=json.load(open("openrpc/fixtures/negative-cases.json")); c=[x for x in d["lint_failures"] if x["id"]=="paramStructure-by-position"][0]; json.dump(c["document"], open("/tmp/cg-gate-t1/by-position.json","w"))'`;
      `node_modules/.bin/openrpc-linter lint /tmp/cg-gate-t1/by-position.json -r openrpc/rules.yml --format json; echo "exit=$?"`.
      Expect: three lines, `identity null`, `hono null` and `trpc-router null` (the linter prints null for a document with zero diagnostics); then, for the committed negative case whose method uses `paramStructure: "by-position"`, one diagnostic with `"ruleId": "rex-method-contract"` and the message `value must be 'by-name'`, then `exit=1`.
      You should NOT see: `command not found` (the bare `openrpc-linter` is not on PATH after the setup, so every command names `node_modules/.bin/openrpc-linter`); any diagnostic for the three committed contracts; `exit=0` for the by-position document.
- [ ] 2. (T2) The conformance command checks framing, then real calls to every method, and fails a misbehaving CLI. Run, in order, from the repo root:
      (a, framing only: no method runs) `bun packages/rex-codegen/src/conformance.ts --document openrpc/fixtures/identity.openrpc.json -- bun packages/rex-codegen/test/fixtures/fixture-cli.ts; echo "exit=$?"`;
      (b) `rm -rf /tmp/cg-gate-t2 && mkdir -p /tmp/cg-gate-t2 && printf '%s\n' '{"calls":[{"method":"health","expect":"ok"},{"method":"bind","params":{"role":"worker","roleVersion":"abcdef1"},"expect":"ok"},{"method":"bind","params":{"role":"worker","roleVersion":"abcdef1","project":"missing-project"},"expect":"error","expectCode":404},{"method":"refresh","expect":"ok"},{"method":"close","expect":"ok"}]}' > /tmp/cg-gate-t2/calls.json`;
      (c) `bun packages/rex-codegen/src/conformance.ts --document openrpc/fixtures/identity.openrpc.json --calls /tmp/cg-gate-t2/calls.json --report /tmp/cg-gate-t2/report.json -- bun packages/rex-codegen/test/fixtures/fixture-cli.ts; echo "exit=$?"`;
      (d, one line per method from the report) `python3 -c 'import json; r=json.load(open("/tmp/cg-gate-t2/report.json")); [print(m["method"], "calls=%d ok=%d errors=%d codes=%s undeclared=%s" % (m["calls"], m["ok"], m["errors"], m["codes"], m["undeclaredCodes"])) for m in r["methods"]]'`;
      (e, a status the contract does not declare) `printf '%s\n' '{"calls":[{"method":"bind","params":{"role":"worker","roleVersion":"abcdef1","project":"undeclared-project"},"expect":"error","expectCode":418}]}' > /tmp/cg-gate-t2/undeclared.json && bun packages/rex-codegen/src/conformance.ts --document openrpc/fixtures/identity.openrpc.json --calls /tmp/cg-gate-t2/undeclared.json --report /tmp/cg-gate-t2/undeclared-report.json -- bun packages/rex-codegen/test/fixtures/fixture-cli.ts`;
      `python3 -c 'import json; [print("undeclared", u["method"], u["code"]) for u in json.load(open("/tmp/cg-gate-t2/undeclared-report.json"))["undeclared"]]'`;
      (f, a CLI that answers a notification) `FIXTURE_MISBEHAVE=answers-notification bun packages/rex-codegen/src/conformance.ts --document openrpc/fixtures/identity.openrpc.json -- bun packages/rex-codegen/test/fixtures/fixture-cli.ts; echo "exit=$?"`.
      Expect: (a) `probes=21/21 calls=0/0 undeclared=0 ok=true` and `exit=0`; (c) `probes=21/21 calls=5/5 undeclared=0 ok=true` and `exit=0`; (d) four lines, `bind calls=2 ok=1 errors=1 codes=[404] undeclared=[]`, `close calls=1 ok=1 errors=0 codes=[] undeclared=[]`, `health calls=1 ok=1 errors=0 codes=[] undeclared=[]` and `refresh calls=1 ok=1 errors=0 codes=[] undeclared=[]`; (e) `calls=1/1 undeclared=1` and then `undeclared bind 418`; (f) `probes=20/21`, `ok=false`, `FAIL probe notification-no-reply: expected exit 2 and empty stdout` and `exit=1`.
      You should NOT see: any `undeclared=` other than 0 in (c); a method line with `calls=0` in (d); `ok=true` or `exit=0` in (f).
- [ ] 3. (T3) Generation is deterministic, `--check` catches drift, and Rex accepts the generated file itself. The config describes the repository's Identity contract (served by the fixture CLI) and its just fixture; it names just by full path, because a bare `command = "just"` is not found today (FIX-RH-GATE's planner finding P-1). Run, in order, from the repo root:
      `rm -rf /tmp/cg-gate-t3 && mkdir -p /tmp/cg-gate-t3 && printf '[inputs.identity]\nloader = "openrpc"\npath = "%s/openrpc/fixtures/identity.openrpc.json"\ncommand = "%s/packages/rex-codegen/test/fixtures/fixture-cli.ts"\n\n[inputs.tasks]\nloader = "just"\ncommand = "%s"\npath = "%s/packages/rex-codegen/test/fixtures/justfile"\n\n[generates."actions.lua"]\npreset = "bundle"\n' "$PWD" "$PWD" "$(command -v just)" "$PWD" > /tmp/cg-gate-t3/rex-codegen.toml`;
      `bun packages/rex-codegen/src/cli.ts generate --config /tmp/cg-gate-t3/rex-codegen.toml; echo "exit=$?"`;
      `cp /tmp/cg-gate-t3/actions.lua /tmp/cg-gate-t3/first.lua && bun packages/rex-codegen/src/cli.ts generate --config /tmp/cg-gate-t3/rex-codegen.toml > /dev/null && cmp /tmp/cg-gate-t3/first.lua /tmp/cg-gate-t3/actions.lua && echo byte-identical`;
      `bun packages/rex-codegen/src/cli.ts --check --config /tmp/cg-gate-t3/rex-codegen.toml; echo "exit=$?"`;
      `rex config check --json /tmp/cg-gate-t3/actions.lua > /tmp/cg-gate-t3/check.json; python3 -c 'import json; d=json.load(open("/tmp/cg-gate-t3/check.json")); print("exists=%s diagnostics=%d actions=%s" % (d["exists"], len(d["diagnostics"]), " ".join(a["name"] for a in d["actions"])))'`;
      `printf '%s\n' '-- local change' >> /tmp/cg-gate-t3/actions.lua && bun packages/rex-codegen/src/cli.ts --check --config /tmp/cg-gate-t3/rex-codegen.toml; echo "exit=$?"`.
      Expect: the first generate prints a JSON summary with `"mode":"generate"`, inputs `identity` and `tasks` and file `/tmp/cg-gate-t3/actions.lua`, then `exit=0`; `byte-identical`; `--check` prints `"mode":"check"` and `exit=0`; Rex, given the generated file by path, prints `exists=True diagnostics=0 actions=identity_bind identity_close identity_health identity_refresh tasks_fail tasks_show tasks_slow`; after the local change, `Lua drift: /tmp/cg-gate-t3/actions.lua` and `exit=1`.
      You should NOT see: `exists=False` (a `rex config check` without a path checks your account's own init.lua, and one given a missing file still exits 0, so read the exists, diagnostics and actions line); any diagnostic; `cmp` reporting a difference; `exit=0` after the local change.
- [ ] 4. (T4) The Python example's generated actions run through an isolated Rex: two adds of 2 make 4, and refused calls change nothing. Run, in order, from the repo root:
      `rm -rf /tmp/cg-gate-t4 && mkdir -p /tmp/cg-gate-t4/h && cp examples/python-module/module.py /tmp/cg-gate-t4/module.py && printf '[inputs.counter]\nloader = "module"\ncommand = ["python3", "./module.py"]\nmodule_config.auth.env = "COUNTER_FILE"\n\n[generates."actions.lua"]\npreset = "bundle"\n' > /tmp/cg-gate-t4/rex-codegen.toml`;
      `bun packages/rex-codegen/src/cli.ts generate --config /tmp/cg-gate-t4/rex-codegen.toml; echo "exit=$?"`;
      (start a throwaway Rex server for these actions, with a fresh counter file) `(COUNTER_FILE=/tmp/cg-gate-t4/count HOME=/tmp/cg-gate-t4/h REX_AUTOSTART=0 rex server run --listen unix:///tmp/cg-gate-t4/r.sock --state-dir /tmp/cg-gate-t4/s --restore=false --config /tmp/cg-gate-t4/actions.lua > /tmp/cg-gate-t4/server.log 2>&1 &) ; for i in 1 2 3 4 5 6 7 8 9 10; do HOME=/tmp/cg-gate-t4/h rex --autostart=false -S /tmp/cg-gate-t4/r.sock server status > /dev/null 2>&1 && break; sleep 1; done`;
      `HOME=/tmp/cg-gate-t4/h rex --autostart=false -S /tmp/cg-gate-t4/r.sock do counter_counter_add by=2`;
      `HOME=/tmp/cg-gate-t4/h rex --autostart=false -S /tmp/cg-gate-t4/r.sock do counter_counter_add by=2`;
      `HOME=/tmp/cg-gate-t4/h rex --autostart=false -S /tmp/cg-gate-t4/r.sock do counter_counter_get`;
      `HOME=/tmp/cg-gate-t4/h rex --autostart=false -S /tmp/cg-gate-t4/r.sock do counter_counter_add by=0; echo "exit=$?"`;
      `HOME=/tmp/cg-gate-t4/h rex --autostart=false -S /tmp/cg-gate-t4/r.sock do counter_counter_add by=abc; echo "exit=$?"`;
      `echo "count file: $(cat /tmp/cg-gate-t4/count)"`;
      `HOME=/tmp/cg-gate-t4/h rex --autostart=false -S /tmp/cg-gate-t4/r.sock do counter_counter_get`;
      `HOME=/tmp/cg-gate-t4/h rex --autostart=false -S /tmp/cg-gate-t4/r.sock server stop`.
      Expect: generate prints a summary naming input `counter` and `exit=0`; the two adds print `"2"` and then `"4"`; the get prints `"4"`; `by=0` is refused by the generated Lua before the CLI runs, with `Error: {"ok":false,"error":"invalid_args","issues":[{"field":"by","code":"minimum"}]}` and `exit=1`; `by=abc` is refused by Rex with `Error: by: expected a number, got "abc"` and `exit=2`; then `count file: 4`, the get prints `"4"` again, and `Rex server stopped.`
      You should NOT see: `config_refused` (-32092) while the server has COUNTER_FILE; a count other than 4 after the refused calls; an action name other than `counter_counter_add` and `counter_counter_get`.
- [ ] 5. (T5) Run the emitter for the Identity fixture and compare its output with openrpc/fixtures/identity.openrpc.json. Expect: byte-identical on two consecutive runs. You should NOT see: a servers[] key in the emitted document; a #/definitions or #/$defs ref surviving the hoist.
- [ ] 6. (T6) The network module's emitted CLIs pass conformance unbundled and bundled, stay silent on a notification, and report a real tRPC error by its HTTP status. Run, in order, from the repo root:
      (start the repository's tRPC fixture as a real loopback server) `rm -rf /tmp/cg-gate-t6 && mkdir -p /tmp/cg-gate-t6 && (bun -e 'const m = await import(process.cwd() + "/packages/action-network-client-generator/test/fixtures/loopback-services.ts"); const s = m.startTrpcLoopbackServer(); await Bun.write("/tmp/cg-gate-t6/trpc-url", s.url); await new Promise(() => {});' > /tmp/cg-gate-t6/trpc.log 2>&1 &) ; for i in 1 2 3 4 5 6 7 8 9 10; do [ -s /tmp/cg-gate-t6/trpc-url ] && break; sleep 1; done; cat /tmp/cg-gate-t6/trpc-url; echo`;
      (input uni packages the tRPC router unbundled; input hub bundles the Hono app and the tRPC router behind the selectors hono and trpc) `printf '[inputs.uni]\nloader = "module"\ncommand = ["bun", "%s/packages/action-network-client-generator/src/cli.ts", "module-run"]\n[inputs.uni.module_config]\npackaging = "unbundled"\ntarget = "uni"\nurl = { env = "CG_TRPC_URL" }\nallow_loopback_http = true\nsource = { kind = "trpc", path = "%s/packages/action-network-client-generator/test/fixtures/loopback-services.ts", export = "trpcRouter" }\n\n[inputs.hub]\nloader = "module"\ncommand = ["bun", "%s/packages/action-network-client-generator/src/cli.ts", "module-run"]\n[inputs.hub.module_config]\npackaging = "bundled"\ntarget = "hub"\nbinary_name = "hub"\nallow_loopback_http = true\n[inputs.hub.module_config.services.hono]\nsource = { kind = "openapi", path = "%s/packages/action-network-client-generator/test/fixtures/loopback-services.ts", export = "honoApp" }\nurl = { env = "CG_HONO_URL" }\n[inputs.hub.module_config.services.trpc]\nsource = { kind = "trpc", path = "%s/packages/action-network-client-generator/test/fixtures/loopback-services.ts", export = "trpcRouter" }\nurl = { env = "CG_TRPC_URL" }\n\n[generates."actions.lua"]\npreset = "bundle"\n' "$PWD" "$PWD" "$PWD" "$PWD" "$PWD" > /tmp/cg-gate-t6/rex-codegen.toml && bun packages/rex-codegen/src/cli.ts generate --config /tmp/cg-gate-t6/rex-codegen.toml; echo "exit=$?"`;
      `bun packages/rex-codegen/src/conformance.ts --document /tmp/cg-gate-t6/uni/uni.openrpc.json -- /tmp/cg-gate-t6/uni/cli/index.ts; echo "exit=$?"`;
      `bun packages/rex-codegen/src/conformance.ts --document /tmp/cg-gate-t6/hub/hono.openrpc.json -- /tmp/cg-gate-t6/hub/cli/index.ts hono; echo "exit=$?"`;
      `bun packages/rex-codegen/src/conformance.ts --document /tmp/cg-gate-t6/hub/trpc.openrpc.json -- /tmp/cg-gate-t6/hub/cli/index.ts trpc; echo "exit=$?"`;
      (a notification: no id) `printf '%s\n' '{"jsonrpc":"2.0","method":"list_agents"}' | /tmp/cg-gate-t6/uni/cli/index.ts > /tmp/cg-gate-t6/notification.out; echo "notification exit=$?"; test -s /tmp/cg-gate-t6/notification.out && echo "notification stdout: some bytes" || echo "notification stdout: empty"`;
      (real tRPC calls) `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"list_agents"}' | CG_TRPC_URL=$(cat /tmp/cg-gate-t6/trpc-url) /tmp/cg-gate-t6/uni/cli/index.ts`;
      `printf '%s\n' '{"jsonrpc":"2.0","id":2,"method":"get_agent","params":{"name":"missing"}}' | CG_TRPC_URL=$(cat /tmp/cg-gate-t6/trpc-url) /tmp/cg-gate-t6/uni/cli/index.ts`;
      `printf '%s\n' '{"jsonrpc":"2.0","id":3,"method":"get_agent","params":{"name":"missing"}}' | CG_TRPC_URL=$(cat /tmp/cg-gate-t6/trpc-url) /tmp/cg-gate-t6/hub/cli/index.ts trpc`;
      `bun packages/rex-codegen/src/cli.ts --check --config /tmp/cg-gate-t6/rex-codegen.toml; echo "exit=$?"`;
      (stop the loopback server) `pkill -f /tmp/cg-gate-t6/trpc-url; echo stopped`.
      Expect: a loopback URL like `http://127.0.0.1:<port>/trpc`; generate `exit=0` with files `/tmp/cg-gate-t6/uni/cli/index.ts`, `/tmp/cg-gate-t6/hub/cli/index.ts`, `uni.openrpc.json`, `hono.openrpc.json` and `trpc.openrpc.json` on disk; three conformance lines, for `uni/cli/index.ts`, for `hub/cli/index.ts` with `"hono"` and with `"trpc"`, each `probes=21/21 calls=0/0 undeclared=0 ok=true` and `exit=0`; `notification exit=2` and `notification stdout: empty`; `list_agents` returns `"count":1` and the agent `bun-implementer`; `get_agent` for `missing` returns `{"code":404,"message":"HTTP 404","data":{"status":404,"trpcCode":"NOT_FOUND"}}` from both the unbundled CLI and the bundled `trpc` selector; `--check` prints `"mode":"check"` and `exit=0`; `stopped`.
      You should NOT see: a tRPC numeric code such as `-32004` in any reply; `notification stdout: some bytes`; `ok=false` for any service.
- [ ] 7. (T7) Run the receipt run CONTRIBUTING.md documents — the full local run with Rex and the home-one copy both required — and read its output. Expect: TIMING lines for generate and for --check, one CONFORMANCE line per method with calls >= 1 for every method, and every canary absent from generated files, logs and reports. You should NOT see: an e2e file skipped for a missing tool; a token or secret anywhere in the output.
- [ ] 8. (T8) Open docs/building-modules.md and run its walkthrough commands yourself, comparing every shown output with what you got. Expect: byte-equal outputs after the doc's fixed temp-dir placeholder, and the AGENTS.md error table matching the CLI's real replies. You should NOT see: a doc command that fails; a table row that disagrees with a real reply.
- [ ] 9. First contact — on this Mac as it is, from your clever-girl checkout, start rex-codegen the way packages/rex-codegen/README.md and docs/how-it-works.md say (`bun packages/rex-codegen/src/cli.ts generate --config <file>`) and describe, once, a justfile you already use, in the form how-it-works.md's worked example gives (`loader = "just"`, `command = "just"`). The commands use your herdr-app justfile and two of its recipes: `default`, which runs `just --list`, and `notes-check version`, which this step only ever calls with a refused value, so it never runs. Generation and the Rex check run on your machine as it is; only the Rex server and calls use a temporary HOME under `/tmp/cg-gate-t9`, because a Rex server writes its records under HOME. Run, in order, from the repo root:
      `rm -rf /tmp/cg-gate-t9 && mkdir -p /tmp/cg-gate-t9/h && printf '[inputs.mine]\nloader = "just"\ncommand = "just"\npath = "%s/Projects/herdr-app/justfile"\nselection.include = ["default", "notes-check"]\n\n[generates."actions.lua"]\npreset = "bundle"\n' "$HOME" > /tmp/cg-gate-t9/rex-codegen.toml`;
      `bun packages/rex-codegen/src/cli.ts generate --config /tmp/cg-gate-t9/rex-codegen.toml; echo "exit=$?"`;
      `rex config check --json /tmp/cg-gate-t9/actions.lua > /tmp/cg-gate-t9/check.json; python3 -c 'import json; d=json.load(open("/tmp/cg-gate-t9/check.json")); print("exists=%s diagnostics=%d actions=%s" % (d["exists"], len(d["diagnostics"]), " ".join(a["name"] for a in d["actions"])))'`;
      `(HOME=/tmp/cg-gate-t9/h REX_AUTOSTART=0 rex server run --listen unix:///tmp/cg-gate-t9/r.sock --state-dir /tmp/cg-gate-t9/s --restore=false --config /tmp/cg-gate-t9/actions.lua > /tmp/cg-gate-t9/server.log 2>&1 &) ; for i in 1 2 3 4 5 6 7 8 9 10; do HOME=/tmp/cg-gate-t9/h rex --autostart=false -S /tmp/cg-gate-t9/r.sock server status > /dev/null 2>&1 && break; sleep 1; done`;
      `HOME=/tmp/cg-gate-t9/h rex --autostart=false -S /tmp/cg-gate-t9/r.sock do mine_default; echo "exit=$?"`;
      (your own read of the same justfile) `just --justfile "$HOME/Projects/herdr-app/justfile" --list`;
      `HOME=/tmp/cg-gate-t9/h rex --autostart=false -S /tmp/cg-gate-t9/r.sock do mine_notes_check version=--list; echo "exit=$?"`;
      `HOME=/tmp/cg-gate-t9/h rex --autostart=false -S /tmp/cg-gate-t9/r.sock server stop`.
      Stop there: adding the bundle to your own `init.lua` is the write this step does not make.
      Promise (brief): "This tool in clever-girl that reads any command-line program with a strongly typed interface and writes Rex Lua actions that match that interface and run the program through rex.exec(argv[, opts])."
      Expect, about this machine: generate prints a JSON summary with `"mode":"generate"` naming input `mine` and file `/tmp/cg-gate-t9/actions.lua`, then `exit=0`; Rex prints `exists=True diagnostics=0 actions=mine_default mine_notes_check`; `mine_default` returns, as one JSON string, the same recipe list that your own `just --list` prints next (it starts `Available recipes:` and names `notes-check version`), then `exit=0`; `mine_notes_check version=--list` is refused by the generated Lua before just runs, with `Error: {"ok":false,"error":"invalid_args","issues":[{"field":"version","code":"dash_value"}]}` and `exit=1`; `Rex server stopped.`
      You should NOT see: `Executable not found in $PATH: "just"` from generate (the documented bare command failing: planner finding P-1, which must be fixed before this step can pass); `exists=False`; a recipe list that differs from your own; any output from the notes-check recipe.
```

## Acceptance Criteria

- [ ] AC-1: (F-009) Gate step T1 runs as written and shows all three committed contracts and a refusal. T1 becomes the text in `## Replacement gate text`. It names the repository's own linter, `node_modules/.bin/openrpc-linter`, because the bare `openrpc-linter` exits 127 after the listed setup. It lints the three contracts under openrpc/fixtures/ in one loop that prints each name, and it lints the committed negative case `paramStructure-by-position`, which must be refused. The verify reads the edited gate from SPRINT.md, takes the commands between "from the repo root:" and "Expect" in that step, runs them in order with `/bin/sh -c` from the worktree's root, prints their output, and requires the listed observations in that order: `identity null`, `hono null`, `trpc-router null`, `"ruleId": "rex-method-contract"` and `exit=1`, with no `command not found` and no Python traceback. Stop rule: this criterion shows T1 runs on this Mac with this checkout; it changes no linter rule and no fixture.
- [ ] AC-2: (F-010) Gate step T2 shows framing, real calls to every method, an undeclared status and a misbehaving CLI, each with a visible result. T2 becomes the replacement text: (a) the old framing command, now labeled framing only; (b, c) a calls file with five Identity calls run with `--calls` and `--report`; (d) one line per method printed from the report; (e) a call whose status 418 the contract does not declare; (f) the fixture's `answers-notification` misbehaviour. The verify reads the edited gate from SPRINT.md, takes the commands between "from the repo root:" and "Expect" in that step, runs them in order with `/bin/sh -c` from the worktree's root, prints their output, and requires the listed observations in that order: `probes=21/21 calls=0/0 undeclared=0 ok=true`, `probes=21/21 calls=5/5 undeclared=0 ok=true`, the four method lines (`bind calls=2 ok=1 errors=1 codes=[404] undeclared=[]`, then close, health and refresh with `calls=1 ok=1`), `calls=1/1 undeclared=1`, `undeclared bind 418`, `probes=20/21`, `ok=false`, `exit=1` and `FAIL probe notification-no-reply: expected exit 2 and empty stdout`. Stop rule: the calls run against the repository's fixture CLI, not a live service; T7 holds the live calls.
- [ ] AC-3: (F-011) Gate step T3 generates from a runnable config twice, compares the bytes, checks drift, and has Rex check the generated file itself. T3 becomes the replacement text: a config written into /tmp/cg-gate-t3 from the repository's Identity contract (served by the fixture CLI) and its just fixture, generate twice with `cmp`, `--check`, `rex config check --json` given the generated file's path and printed as one exists, diagnostics and actions line, and a drift control that appends a line and runs `--check` again. The config names just by its full path because of planner finding P-1. The verify reads the edited gate from SPRINT.md, takes the commands between "from the repo root:" and "Expect" in that step, runs them in order with `/bin/sh -c` from the worktree's root, prints their output, and requires the listed observations in that order: `"mode":"generate"`, `/tmp/cg-gate-t3/actions.lua`, `exit=0`, `byte-identical`, `"mode":"check"`, `exit=0`, `exists=True diagnostics=0 actions=identity_bind identity_close identity_health identity_refresh tasks_fail tasks_show tasks_slow`, `exit=1` and `Lua drift: /tmp/cg-gate-t3/actions.lua`, and never `exists=False`. Stop rule: `rex config check` exits 0 even for a missing file, so the step reads the exists, diagnostics and actions line, not the exit code.
- [ ] AC-4: (F-012) Gate step T4 runs the Python example's generated actions through an isolated Rex and observes the count and the refusals. T4 becomes the replacement text: generate the counter bundle in /tmp/cg-gate-t4; start a throwaway `rex server run` on its own socket, state folder and HOME with a fresh `COUNTER_FILE`; call `counter_counter_add by=2` twice and `counter_counter_get`; call `by=0` (refused by the generated Lua) and `by=abc` (refused by Rex); read the count file; get again; stop the server. The verify reads the edited gate from SPRINT.md, takes the commands between "from the repo root:" and "Expect" in that step, runs them in order with `/bin/sh -c` from the worktree's root, prints their output, and requires the listed observations in that order: `"mode":"generate"`, `exit=0`, `"2"`, `"4"`, `"4"`, `exit=1`, `{"ok":false,"error":"invalid_args","issues":[{"field":"by","code":"minimum"}]}`, `exit=2`, `expected a number, got "abc"`, `count file: 4`, `"4"` and `Rex server stopped.`, and never `config_refused`. Stop rule: the docs' walkthrough and its direct CLI refusal codes stay T8's; T4 is the Rex path.
- [ ] AC-5: (F-013) Gate step T6 stages both packagings with real commands and observes conformance, notification silence and a real tRPC error by HTTP status. T6 becomes the replacement text: start the repository's tRPC fixture as a real loopback server; generate one config whose input `uni` packages the tRPC router unbundled and whose input `hub` bundles the Hono app and the router behind the selectors `hono` and `trpc`; run conformance on all three services; send a notification; call `list_agents` and `get_agent` for a missing name through the unbundled CLI and the bundled `trpc` selector; run `--check`; stop the server. The verify reads the edited gate from SPRINT.md, takes the commands between "from the repo root:" and "Expect" in that step, runs them in order with `/bin/sh -c` from the worktree's root, prints their output, and requires the listed observations in that order: the loopback URL, `"mode":"generate"`, `exit=0`, three conformance lines with `probes=21/21 calls=0/0 undeclared=0 ok=true` (the unbundled CLI, `"hono"` and `"trpc"`), `notification exit=2`, `notification stdout: empty`, `"count":1`, `bun-implementer`, twice `{"code":404,"message":"HTTP 404","data":{"status":404,"trpcCode":"NOT_FOUND"}}`, `"mode":"check"`, `exit=0` and `stopped`, and never `-32004`, `ok=false` or `notification stdout: some bytes`. Stop rule: no step runs a test runner (`bun test`), because /kb-run-human-tests blocks a gate step that does.
- [ ] AC-6: (F-014) The gate ends with a first-contact step, and the rest of the gate is intact. A ninth step follows T8 and starts "First contact". It launches rex-codegen the way packages/rex-codegen/README.md and docs/how-it-works.md say, on this Mac as it is, and describes a justfile the person already uses (herdr-app's, by default) in the documented form, `command = "just"`. Generation and `rex config check` run with no HOME override; only the throwaway Rex server and its calls use the named temporary HOME `/tmp/cg-gate-t9/h`, because a Rex server writes its records under HOME. It calls the read-only `default` recipe and compares its output with the person's own `just --list`, makes one refused call that never runs its recipe, stops before writing the person's `init.lua`, and quotes the improvement's brief as `Promise (brief): "This tool in clever-girl that reads any command-line program with a strongly typed interface and writes Rex Lua actions that match that interface and run the program through rex.exec(argv[, opts])."`. The pre-steps become the replacement text, and T5, T7 and T8 keep their text exactly. The verify parses the edited gate with brain's `flow_coverage_check.py --emit-gate-steps`, the parser /kb-run-human-tests uses, and the planning base 8b3f743's gate the same way, then prints and requires 13 checks: nine steps; only step 9 is first contact; it starts "First contact"; the documented launch; `command = "just"`; the promise word for word; the stop before `init.lua`; no HOME override on generate or the Rex check; every Rex server or call on `/tmp/cg-gate-t9/h`; eight commands; each command passes `/bin/sh -n`; T5, T7 and T8 unchanged; T1, T2, T3, T4 and T6 rewritten. It prints `FIRST-CONTACT-CHECK passed=13 of 13`. Stop rule: this criterion does not make step 9 pass. Today its generate command stops at planner finding P-1, which needs a product fix this task cannot write; step 9's outcome is the gate judge's, on the person's machine.

## Test Criteria

| # | Boolean Statement | Maps To AC | Verify | Status |
|---|-------------------|------------|--------|--------|
| 1 | Gate step T1, run as written, prints `identity null`, `hono null` and `trpc-router null` and refuses the by-position case with rex-method-contract and exit 1. | AC-1 | `python3 -c 'import os, re, subprocess, sys; n = sys.argv[1]; want = [w for w in sys.argv[2:] if not w.startswith("!")]; never = [w[1:] for w in sys.argv[2:] if w.startswith("!")]; b = chr(96); t = open(".spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md").read(); g = t[t.index("<!-- TESTING-GATE-START -->"):t.index("<!-- TESTING-GATE-END -->")] + "\n- [ ] 999. end\n"; m = re.search(r"^- \[ \] " + n + r"\. (.*?)(?=^- \[ \] \d+\. )", g, re.M + re.S); step = " ".join(x.strip() for x in m.group(1).splitlines() if x.strip()); run = step.split(" from the repo root:")[1].split(" Expect")[0].split(" Stop there:")[0]; cmds = re.findall(b + "([^" + b + "]+)" + b, run); sh = os.environ.get("GATE_SHELL", "/bin/sh"); outs = [subprocess.run([sh, "-c", c], capture_output=True, text=True, timeout=900) for c in cmds]; out = "".join(p.stdout + p.stderr for p in outs); print(out); st = [0]; hits = [(lambda i, w: (st.__setitem__(0, i + len(w)) if i >= 0 else None, i >= 0)[1])(out.find(w, st[0]), w) for w in want]; [print("MISSING (in order):", w) for w, h in zip(want, hits) if not h]; seen = [w for w in never if w in out]; [print("PRESENT (must be absent):", w) for w in seen]; bad = out.count("command not found") + out.count("Traceback"); print("GATE-STEP %s shell=%s commands=%d found=%d/%d absent=%d/%d errors=%d" % (n, sh, len(cmds), sum(hits), len(want), len(never) - len(seen), len(never), bad)); sys.exit(0 if (cmds and all(hits) and not seen and bad == 0) else 1)' 1 'identity null' 'hono null' 'trpc-router null' '"ruleId": "rex-method-contract"' 'exit=1'` | [ ] TRUE [ ] FALSE |
| 2 | Gate step T2, run as written, shows framing, five real calls with one line per method, an undeclared 418 and a misbehaving CLI failing. | AC-2 | `python3 -c 'import os, re, subprocess, sys; n = sys.argv[1]; want = [w for w in sys.argv[2:] if not w.startswith("!")]; never = [w[1:] for w in sys.argv[2:] if w.startswith("!")]; b = chr(96); t = open(".spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md").read(); g = t[t.index("<!-- TESTING-GATE-START -->"):t.index("<!-- TESTING-GATE-END -->")] + "\n- [ ] 999. end\n"; m = re.search(r"^- \[ \] " + n + r"\. (.*?)(?=^- \[ \] \d+\. )", g, re.M + re.S); step = " ".join(x.strip() for x in m.group(1).splitlines() if x.strip()); run = step.split(" from the repo root:")[1].split(" Expect")[0].split(" Stop there:")[0]; cmds = re.findall(b + "([^" + b + "]+)" + b, run); sh = os.environ.get("GATE_SHELL", "/bin/sh"); outs = [subprocess.run([sh, "-c", c], capture_output=True, text=True, timeout=900) for c in cmds]; out = "".join(p.stdout + p.stderr for p in outs); print(out); st = [0]; hits = [(lambda i, w: (st.__setitem__(0, i + len(w)) if i >= 0 else None, i >= 0)[1])(out.find(w, st[0]), w) for w in want]; [print("MISSING (in order):", w) for w, h in zip(want, hits) if not h]; seen = [w for w in never if w in out]; [print("PRESENT (must be absent):", w) for w in seen]; bad = out.count("command not found") + out.count("Traceback"); print("GATE-STEP %s shell=%s commands=%d found=%d/%d absent=%d/%d errors=%d" % (n, sh, len(cmds), sum(hits), len(want), len(never) - len(seen), len(never), bad)); sys.exit(0 if (cmds and all(hits) and not seen and bad == 0) else 1)' 2 'probes=21/21 calls=0/0 undeclared=0 ok=true' 'exit=0' 'probes=21/21 calls=5/5 undeclared=0 ok=true' 'exit=0' 'bind calls=2 ok=1 errors=1 codes=[404] undeclared=[]' 'close calls=1 ok=1 errors=0 codes=[] undeclared=[]' 'health calls=1 ok=1 errors=0 codes=[] undeclared=[]' 'refresh calls=1 ok=1 errors=0 codes=[] undeclared=[]' 'calls=1/1 undeclared=1' 'undeclared bind 418' 'probes=20/21' 'ok=false' 'exit=1' 'FAIL probe notification-no-reply: expected exit 2 and empty stdout'` | [ ] TRUE [ ] FALSE |
| 3 | Gate step T3, run as written, generates byte-identical Lua twice, passes --check, has Rex accept the generated file with 7 named actions and 0 diagnostics, and catches drift. | AC-3 | `python3 -c 'import os, re, subprocess, sys; n = sys.argv[1]; want = [w for w in sys.argv[2:] if not w.startswith("!")]; never = [w[1:] for w in sys.argv[2:] if w.startswith("!")]; b = chr(96); t = open(".spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md").read(); g = t[t.index("<!-- TESTING-GATE-START -->"):t.index("<!-- TESTING-GATE-END -->")] + "\n- [ ] 999. end\n"; m = re.search(r"^- \[ \] " + n + r"\. (.*?)(?=^- \[ \] \d+\. )", g, re.M + re.S); step = " ".join(x.strip() for x in m.group(1).splitlines() if x.strip()); run = step.split(" from the repo root:")[1].split(" Expect")[0].split(" Stop there:")[0]; cmds = re.findall(b + "([^" + b + "]+)" + b, run); sh = os.environ.get("GATE_SHELL", "/bin/sh"); outs = [subprocess.run([sh, "-c", c], capture_output=True, text=True, timeout=900) for c in cmds]; out = "".join(p.stdout + p.stderr for p in outs); print(out); st = [0]; hits = [(lambda i, w: (st.__setitem__(0, i + len(w)) if i >= 0 else None, i >= 0)[1])(out.find(w, st[0]), w) for w in want]; [print("MISSING (in order):", w) for w, h in zip(want, hits) if not h]; seen = [w for w in never if w in out]; [print("PRESENT (must be absent):", w) for w in seen]; bad = out.count("command not found") + out.count("Traceback"); print("GATE-STEP %s shell=%s commands=%d found=%d/%d absent=%d/%d errors=%d" % (n, sh, len(cmds), sum(hits), len(want), len(never) - len(seen), len(never), bad)); sys.exit(0 if (cmds and all(hits) and not seen and bad == 0) else 1)' 3 '"mode":"generate"' '/tmp/cg-gate-t3/actions.lua' 'exit=0' 'byte-identical' '"mode":"check"' 'exit=0' 'exists=True diagnostics=0 actions=identity_bind identity_close identity_health identity_refresh tasks_fail tasks_show tasks_slow' 'exit=1' 'Lua drift: /tmp/cg-gate-t3/actions.lua' '!exists=False'` | [ ] TRUE [ ] FALSE |
| 4 | Gate step T4, run as written, gets 2, 4 and 4 from the counter through an isolated Rex, refuses by=0 and by=abc, and leaves the count at 4. | AC-4 | `python3 -c 'import os, re, subprocess, sys; n = sys.argv[1]; want = [w for w in sys.argv[2:] if not w.startswith("!")]; never = [w[1:] for w in sys.argv[2:] if w.startswith("!")]; b = chr(96); t = open(".spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md").read(); g = t[t.index("<!-- TESTING-GATE-START -->"):t.index("<!-- TESTING-GATE-END -->")] + "\n- [ ] 999. end\n"; m = re.search(r"^- \[ \] " + n + r"\. (.*?)(?=^- \[ \] \d+\. )", g, re.M + re.S); step = " ".join(x.strip() for x in m.group(1).splitlines() if x.strip()); run = step.split(" from the repo root:")[1].split(" Expect")[0].split(" Stop there:")[0]; cmds = re.findall(b + "([^" + b + "]+)" + b, run); sh = os.environ.get("GATE_SHELL", "/bin/sh"); outs = [subprocess.run([sh, "-c", c], capture_output=True, text=True, timeout=900) for c in cmds]; out = "".join(p.stdout + p.stderr for p in outs); print(out); st = [0]; hits = [(lambda i, w: (st.__setitem__(0, i + len(w)) if i >= 0 else None, i >= 0)[1])(out.find(w, st[0]), w) for w in want]; [print("MISSING (in order):", w) for w, h in zip(want, hits) if not h]; seen = [w for w in never if w in out]; [print("PRESENT (must be absent):", w) for w in seen]; bad = out.count("command not found") + out.count("Traceback"); print("GATE-STEP %s shell=%s commands=%d found=%d/%d absent=%d/%d errors=%d" % (n, sh, len(cmds), sum(hits), len(want), len(never) - len(seen), len(never), bad)); sys.exit(0 if (cmds and all(hits) and not seen and bad == 0) else 1)' 4 '"mode":"generate"' 'exit=0' '"2"' '"4"' '"4"' 'exit=1' '{"ok":false,"error":"invalid_args","issues":[{"field":"by","code":"minimum"}]}' 'exit=2' 'expected a number, got "abc"' 'count file: 4' '"4"' 'Rex server stopped.' '!config_refused'` | [ ] TRUE [ ] FALSE |
| 5 | Gate step T6, run as written, passes conformance for the unbundled and both bundled services, stays silent on a notification, and returns a live tRPC NOT_FOUND as HTTP 404. | AC-5 | `python3 -c 'import os, re, subprocess, sys; n = sys.argv[1]; want = [w for w in sys.argv[2:] if not w.startswith("!")]; never = [w[1:] for w in sys.argv[2:] if w.startswith("!")]; b = chr(96); t = open(".spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md").read(); g = t[t.index("<!-- TESTING-GATE-START -->"):t.index("<!-- TESTING-GATE-END -->")] + "\n- [ ] 999. end\n"; m = re.search(r"^- \[ \] " + n + r"\. (.*?)(?=^- \[ \] \d+\. )", g, re.M + re.S); step = " ".join(x.strip() for x in m.group(1).splitlines() if x.strip()); run = step.split(" from the repo root:")[1].split(" Expect")[0].split(" Stop there:")[0]; cmds = re.findall(b + "([^" + b + "]+)" + b, run); sh = os.environ.get("GATE_SHELL", "/bin/sh"); outs = [subprocess.run([sh, "-c", c], capture_output=True, text=True, timeout=900) for c in cmds]; out = "".join(p.stdout + p.stderr for p in outs); print(out); st = [0]; hits = [(lambda i, w: (st.__setitem__(0, i + len(w)) if i >= 0 else None, i >= 0)[1])(out.find(w, st[0]), w) for w in want]; [print("MISSING (in order):", w) for w, h in zip(want, hits) if not h]; seen = [w for w in never if w in out]; [print("PRESENT (must be absent):", w) for w in seen]; bad = out.count("command not found") + out.count("Traceback"); print("GATE-STEP %s shell=%s commands=%d found=%d/%d absent=%d/%d errors=%d" % (n, sh, len(cmds), sum(hits), len(want), len(never) - len(seen), len(never), bad)); sys.exit(0 if (cmds and all(hits) and not seen and bad == 0) else 1)' 6 'http://127.0.0.1:' '/trpc' '"mode":"generate"' 'exit=0' 'uni.openrpc.json' 'probes=21/21 calls=0/0 undeclared=0 ok=true' 'exit=0' '"hono"] probes=21/21 calls=0/0 undeclared=0 ok=true' 'exit=0' '"trpc"] probes=21/21 calls=0/0 undeclared=0 ok=true' 'exit=0' 'notification exit=2' 'notification stdout: empty' '"count":1' 'bun-implementer' '{"code":404,"message":"HTTP 404","data":{"status":404,"trpcCode":"NOT_FOUND"}}' '{"code":404,"message":"HTTP 404","data":{"status":404,"trpcCode":"NOT_FOUND"}}' '"mode":"check"' 'exit=0' 'stopped' '!-32004' '!ok=false' '!notification stdout: some bytes'` | [ ] TRUE [ ] FALSE |
| 6 | The gate ends with step 9, first contact, which passes all 13 wording, launch, HOME, promise and syntax checks, while T5, T7 and T8 keep their text. | AC-6 | `python3 -c 'import json, os, re, subprocess, sys; b = chr(96); p = ".spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md"; tool = os.path.expanduser("~/Projects/home-one/lib/brain/tools/flow-coverage/flow_coverage_check.py"); emit = lambda f: json.loads(subprocess.run(["python3", tool, "--emit-gate-steps", f], capture_output=True, text=True, check=True).stdout)["steps"]; base = "/tmp/cg-gate-base-SPRINT.md"; open(base, "w").write(subprocess.run(["git", "show", "8b3f743ec77e13c06f104dd5f0800b76d9458397:" + p], capture_output=True, text=True, check=True).stdout); new = {s["n"]: s for s in emit(p)}; old = {s["n"]: s for s in emit(base)}; t9 = new[9]["text"]; run = t9.split(" from the repo root:")[1].split(" Expect")[0].split(" Stop there:")[0]; cmds = re.findall(b + "([^" + b + "]+)" + b, run); syntax = [subprocess.run(["/bin/sh", "-n", "-c", c]).returncode for c in cmds]; checks = {"nine_steps": sorted(new) == list(range(1, 10)), "last_is_first_contact": new[9]["first_contact"] and not any(new[k]["first_contact"] for k in range(1, 9)), "starts_first_contact": t9.startswith("First contact"), "documented_launch": "bun packages/rex-codegen/src/cli.ts generate --config" in t9, "documented_just_command": "command = " + chr(34) + "just" + chr(34) in t9, "promise_brief_verbatim": "Promise (brief): " + chr(34) + "This tool in clever-girl that reads any command-line program with a strongly typed interface and writes Rex Lua actions that match that interface and run the program through rex.exec(argv[, opts])." + chr(34) in t9, "stops_before_init_write": "Stop there:" in t9 and "init.lua" in t9, "no_home_override_on_generate_or_check": not any("HOME=" in c for c in cmds if " generate " in c or "config check" in c), "rex_on_named_temp_home": all("HOME=/tmp/cg-gate-t9/h" in c for c in cmds if " rex " in " " + c and "config check" not in c), "commands": len(cmds) == 8, "commands_parse": syntax == [0] * len(cmds), "t5_t7_t8_unchanged": all(new[k]["text"] == old[k]["text"] for k in (5, 7, 8)), "t1_t2_t3_t4_t6_rewritten": all(new[k]["text"] != old[k]["text"] for k in (1, 2, 3, 4, 6))}; [print("FIRST-CONTACT", k, v) for k, v in checks.items()]; print("FIRST-CONTACT-CHECK passed=%d of %d" % (sum(map(bool, checks.values())), len(checks))); sys.exit(0 if all(checks.values()) else 1)'` | [ ] TRUE [ ] FALSE |

<!-- REQUIREMENT-CONTRACT v1 -->
<!--
{
 "version": 1,
 "task_id": "FIX-RH-GATE",
 "repo": "clever-girl",
 "fixtures": {
  "reproduction": {
   "description": "The trunk improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust at 8b3f743ec77e13c06f104dd5f0800b76d9458397, whose packages/ tree equals eca2d0b, the candidate the red-hat review checked. Its SPRINT.md Human Testing Gate has eight steps (T1-T8) and no first contact. On this Mac (macOS 26.4.1, Bun 1.4.2, rex 1.0.1, just 1.59.0), F-009 to F-014 reproduce (`## Planner probe`, 2026-12-07). Later trunk commits that leave the gate section unchanged are the same start state.",
   "seed_method": "cli",
   "records": [
    "the text of SPRINT.md from `Pre-steps (one-time, before step 1):` through `<!-- TESTING-GATE-END -->` has sha256 `2e3ed63d872165d9a1deab678e06f1924032b51a98d4334bb76efbe1ba9c72a3` (3404 characters)",
    "`openrpc-linter --help` exits 127 after `bun install --frozen-lockfile`, and `node_modules/.bin/openrpc-linter` exists",
    "`bun --version` prints 1.4.2, the first line of `rex version` prints `rex 1.0.1`, `just --version` prints `just 1.59.0`, and `python3` runs",
    "`~/Projects/herdr-app/justfile` exists, and `just --justfile ~/Projects/herdr-app/justfile --list` lists `default` and `notes-check version`",
    "`~/Projects/home-one/lib/brain/tools/flow-coverage/flow_coverage_check.py --emit-gate-steps` on SPRINT.md lists eight steps, none `\"first_contact\": true`, and `git show 8b3f743:.spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md` prints the same gate"
   ]
  }
 },
 "guardrails": {
  "write_allowed": [
   ".spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md"
  ]
 },
 "requirements": [
  {
   "id": "AC-1",
   "verify": "python3 -c 'import os, re, subprocess, sys; n = sys.argv[1]; want = [w for w in sys.argv[2:] if not w.startswith(\"!\")]; never = [w[1:] for w in sys.argv[2:] if w.startswith(\"!\")]; b = chr(96); t = open(\".spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md\").read(); g = t[t.index(\"<!-- TESTING-GATE-START -->\"):t.index(\"<!-- TESTING-GATE-END -->\")] + \"\\n- [ ] 999. end\\n\"; m = re.search(r\"^- \\[ \\] \" + n + r\"\\. (.*?)(?=^- \\[ \\] \\d+\\. )\", g, re.M + re.S); step = \" \".join(x.strip() for x in m.group(1).splitlines() if x.strip()); run = step.split(\" from the repo root:\")[1].split(\" Expect\")[0].split(\" Stop there:\")[0]; cmds = re.findall(b + \"([^\" + b + \"]+)\" + b, run); sh = os.environ.get(\"GATE_SHELL\", \"/bin/sh\"); outs = [subprocess.run([sh, \"-c\", c], capture_output=True, text=True, timeout=900) for c in cmds]; out = \"\".join(p.stdout + p.stderr for p in outs); print(out); st = [0]; hits = [(lambda i, w: (st.__setitem__(0, i + len(w)) if i >= 0 else None, i >= 0)[1])(out.find(w, st[0]), w) for w in want]; [print(\"MISSING (in order):\", w) for w, h in zip(want, hits) if not h]; seen = [w for w in never if w in out]; [print(\"PRESENT (must be absent):\", w) for w in seen]; bad = out.count(\"command not found\") + out.count(\"Traceback\"); print(\"GATE-STEP %s shell=%s commands=%d found=%d/%d absent=%d/%d errors=%d\" % (n, sh, len(cmds), sum(hits), len(want), len(never) - len(seen), len(never), bad)); sys.exit(0 if (cmds and all(hits) and not seen and bad == 0) else 1)' 1 'identity null' 'hono null' 'trpc-router null' '\"ruleId\": \"rex-method-contract\"' 'exit=1'",
   "test_tier": "e2e",
   "verification_service": "The edited SPRINT.md gate, whose T1 commands the verify runs as written: the repository-installed @open-rpc/openrpc-linter 0.0.30 binary on the three committed contracts and on the committed by-position negative case. No mocked linter or file.",
   "scenario": {
    "id": "FIX-RH-GATE.AC-1",
    "test_tier": "e2e",
    "verification_service": "The edited SPRINT.md gate, whose T1 commands the verify runs as written: the repository-installed @open-rpc/openrpc-linter 0.0.30 binary on the three committed contracts and on the committed by-position negative case. No mocked linter or file.",
    "negative_control": {
     "would_fail_if": [
      "T1 is left unchanged (the trunk): its text has no command section after \"from the repo root:\", so the verify fails with an IndexError before running anything, and the bare `openrpc-linter` it names exits 127 (`command not found`)",
      "the loop omits a contract: `hono null` or `trpc-router null` is missing and the verify prints a MISSING line"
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
        "on the unedited gate (fixture `reproduction`), after `bun install --frozen-lockfile`, run the verify once with `/bin/sh -c` from the task worktree's root and keep the log as the RED",
        "replace the gate section of SPRINT.md with the text in `## Replacement gate text`, exactly as agent instruction 3 says, and commit",
        "on the clean committed candidate sent to review, run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints `GATE-STEP 1 shell=/bin/sh commands=3 found=5/5 absent=0/0 errors=0` and exits 0",
        "the GREEN output holds, in order, `identity null`, `hono null`, `trpc-router null`, `\"ruleId\": \"rex-method-contract\"` and `exit=1`",
        "the GREEN log records, before its command, `git rev-parse HEAD` equal to the commit sent to review and an empty `git status --porcelain`; after it, `pgrep -f /tmp/cg-gate-t` finds no process",
        "the RED, on the unedited gate, exits 1"
       ],
       "must_not_observe": [
        "the start-state signature in the GREEN: an IndexError, `command not found`, or a MISSING line",
        "a gate step that runs `bun test` (a test-runner invocation), and no change outside the gate section of SPRINT.md"
       ]
      }
     }
    ]
   },
   "text": "(F-009) Gate step T1 runs as written and shows all three committed contracts and a refusal. T1 becomes the text in `## Replacement gate text`. It names the repository's own linter, `node_modules/.bin/openrpc-linter`, because the bare `openrpc-linter` exits 127 after the listed setup. It lints the three contracts under openrpc/fixtures/ in one loop that prints each name, and it lints the committed negative case `paramStructure-by-position`, which must be refused. The verify reads the edited gate from SPRINT.md, takes the commands between \"from the repo root:\" and \"Expect\" in that step, runs them in order with `/bin/sh -c` from the worktree's root, prints their output, and requires the listed observations in that order: `identity null`, `hono null`, `trpc-router null`, `\"ruleId\": \"rex-method-contract\"` and `exit=1`, with no `command not found` and no Python traceback. Stop rule: this criterion shows T1 runs on this Mac with this checkout; it changes no linter rule and no fixture."
  },
  {
   "id": "AC-2",
   "verify": "python3 -c 'import os, re, subprocess, sys; n = sys.argv[1]; want = [w for w in sys.argv[2:] if not w.startswith(\"!\")]; never = [w[1:] for w in sys.argv[2:] if w.startswith(\"!\")]; b = chr(96); t = open(\".spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md\").read(); g = t[t.index(\"<!-- TESTING-GATE-START -->\"):t.index(\"<!-- TESTING-GATE-END -->\")] + \"\\n- [ ] 999. end\\n\"; m = re.search(r\"^- \\[ \\] \" + n + r\"\\. (.*?)(?=^- \\[ \\] \\d+\\. )\", g, re.M + re.S); step = \" \".join(x.strip() for x in m.group(1).splitlines() if x.strip()); run = step.split(\" from the repo root:\")[1].split(\" Expect\")[0].split(\" Stop there:\")[0]; cmds = re.findall(b + \"([^\" + b + \"]+)\" + b, run); sh = os.environ.get(\"GATE_SHELL\", \"/bin/sh\"); outs = [subprocess.run([sh, \"-c\", c], capture_output=True, text=True, timeout=900) for c in cmds]; out = \"\".join(p.stdout + p.stderr for p in outs); print(out); st = [0]; hits = [(lambda i, w: (st.__setitem__(0, i + len(w)) if i >= 0 else None, i >= 0)[1])(out.find(w, st[0]), w) for w in want]; [print(\"MISSING (in order):\", w) for w, h in zip(want, hits) if not h]; seen = [w for w in never if w in out]; [print(\"PRESENT (must be absent):\", w) for w in seen]; bad = out.count(\"command not found\") + out.count(\"Traceback\"); print(\"GATE-STEP %s shell=%s commands=%d found=%d/%d absent=%d/%d errors=%d\" % (n, sh, len(cmds), sum(hits), len(want), len(never) - len(seen), len(never), bad)); sys.exit(0 if (cmds and all(hits) and not seen and bad == 0) else 1)' 2 'probes=21/21 calls=0/0 undeclared=0 ok=true' 'exit=0' 'probes=21/21 calls=5/5 undeclared=0 ok=true' 'exit=0' 'bind calls=2 ok=1 errors=1 codes=[404] undeclared=[]' 'close calls=1 ok=1 errors=0 codes=[] undeclared=[]' 'health calls=1 ok=1 errors=0 codes=[] undeclared=[]' 'refresh calls=1 ok=1 errors=0 codes=[] undeclared=[]' 'calls=1/1 undeclared=1' 'undeclared bind 418' 'probes=20/21' 'ok=false' 'exit=1' 'FAIL probe notification-no-reply: expected exit 2 and empty stdout'",
   "test_tier": "e2e",
   "verification_service": "The edited SPRINT.md gate, whose T2 commands the verify runs as written: the real conformance CLI against the real fixture CLI with the Identity contract, a real calls file and report, and the fixture's real misbehaviour mode. No mocked process or file.",
   "scenario": {
    "id": "FIX-RH-GATE.AC-2",
    "test_tier": "e2e",
    "verification_service": "The edited SPRINT.md gate, whose T2 commands the verify runs as written: the real conformance CLI against the real fixture CLI with the Identity contract, a real calls file and report, and the fixture's real misbehaviour mode. No mocked process or file.",
    "negative_control": {
     "would_fail_if": [
      "T2 is left unchanged (the trunk): the verify fails with an IndexError, and the old command alone prints only `calls=0/0`, so no method line appears",
      "the calls file is omitted: `calls=5/5` and the four method lines are missing",
      "the misbehaviour control is removed: `FAIL probe notification-no-reply` is missing"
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
        "on the unedited gate (fixture `reproduction`), after `bun install --frozen-lockfile`, run the verify once with `/bin/sh -c` from the task worktree's root and keep the log as the RED",
        "replace the gate section of SPRINT.md with the text in `## Replacement gate text`, exactly as agent instruction 3 says, and commit",
        "on the clean committed candidate sent to review, run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints `GATE-STEP 2 shell=/bin/sh commands=7 found=14/14 absent=0/0 errors=0` and exits 0",
        "the GREEN output holds `probes=21/21 calls=5/5 undeclared=0 ok=true`, `bind calls=2 ok=1 errors=1 codes=[404] undeclared=[]`, `undeclared bind 418` and `FAIL probe notification-no-reply: expected exit 2 and empty stdout`",
        "the GREEN log records, before its command, `git rev-parse HEAD` equal to the commit sent to review and an empty `git status --porcelain`; after it, `pgrep -f /tmp/cg-gate-t` finds no process",
        "the RED, on the unedited gate, exits 1"
       ],
       "must_not_observe": [
        "the start-state signature in the GREEN: an IndexError, a MISSING line, or `calls=0/0` as the only conformance result",
        "a gate step that runs `bun test`, and no change outside the gate section"
       ]
      }
     }
    ]
   },
   "text": "(F-010) Gate step T2 shows framing, real calls to every method, an undeclared status and a misbehaving CLI, each with a visible result. T2 becomes the replacement text: (a) the old framing command, now labeled framing only; (b, c) a calls file with five Identity calls run with `--calls` and `--report`; (d) one line per method printed from the report; (e) a call whose status 418 the contract does not declare; (f) the fixture's `answers-notification` misbehaviour. The verify reads the edited gate from SPRINT.md, takes the commands between \"from the repo root:\" and \"Expect\" in that step, runs them in order with `/bin/sh -c` from the worktree's root, prints their output, and requires the listed observations in that order: `probes=21/21 calls=0/0 undeclared=0 ok=true`, `probes=21/21 calls=5/5 undeclared=0 ok=true`, the four method lines (`bind calls=2 ok=1 errors=1 codes=[404] undeclared=[]`, then close, health and refresh with `calls=1 ok=1`), `calls=1/1 undeclared=1`, `undeclared bind 418`, `probes=20/21`, `ok=false`, `exit=1` and `FAIL probe notification-no-reply: expected exit 2 and empty stdout`. Stop rule: the calls run against the repository's fixture CLI, not a live service; T7 holds the live calls."
  },
  {
   "id": "AC-3",
   "verify": "python3 -c 'import os, re, subprocess, sys; n = sys.argv[1]; want = [w for w in sys.argv[2:] if not w.startswith(\"!\")]; never = [w[1:] for w in sys.argv[2:] if w.startswith(\"!\")]; b = chr(96); t = open(\".spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md\").read(); g = t[t.index(\"<!-- TESTING-GATE-START -->\"):t.index(\"<!-- TESTING-GATE-END -->\")] + \"\\n- [ ] 999. end\\n\"; m = re.search(r\"^- \\[ \\] \" + n + r\"\\. (.*?)(?=^- \\[ \\] \\d+\\. )\", g, re.M + re.S); step = \" \".join(x.strip() for x in m.group(1).splitlines() if x.strip()); run = step.split(\" from the repo root:\")[1].split(\" Expect\")[0].split(\" Stop there:\")[0]; cmds = re.findall(b + \"([^\" + b + \"]+)\" + b, run); sh = os.environ.get(\"GATE_SHELL\", \"/bin/sh\"); outs = [subprocess.run([sh, \"-c\", c], capture_output=True, text=True, timeout=900) for c in cmds]; out = \"\".join(p.stdout + p.stderr for p in outs); print(out); st = [0]; hits = [(lambda i, w: (st.__setitem__(0, i + len(w)) if i >= 0 else None, i >= 0)[1])(out.find(w, st[0]), w) for w in want]; [print(\"MISSING (in order):\", w) for w, h in zip(want, hits) if not h]; seen = [w for w in never if w in out]; [print(\"PRESENT (must be absent):\", w) for w in seen]; bad = out.count(\"command not found\") + out.count(\"Traceback\"); print(\"GATE-STEP %s shell=%s commands=%d found=%d/%d absent=%d/%d errors=%d\" % (n, sh, len(cmds), sum(hits), len(want), len(never) - len(seen), len(never), bad)); sys.exit(0 if (cmds and all(hits) and not seen and bad == 0) else 1)' 3 '\"mode\":\"generate\"' '/tmp/cg-gate-t3/actions.lua' 'exit=0' 'byte-identical' '\"mode\":\"check\"' 'exit=0' 'exists=True diagnostics=0 actions=identity_bind identity_close identity_health identity_refresh tasks_fail tasks_show tasks_slow' 'exit=1' 'Lua drift: /tmp/cg-gate-t3/actions.lua' '!exists=False'",
   "test_tier": "e2e",
   "verification_service": "The edited SPRINT.md gate, whose T3 commands the verify runs as written: the real rex-codegen CLI with the real just 1.59.0, `cmp`, and the real `rex config check` of Rex 1.0.1 on the generated file. No mocked tool.",
   "scenario": {
    "id": "FIX-RH-GATE.AC-3",
    "test_tier": "e2e",
    "verification_service": "The edited SPRINT.md gate, whose T3 commands the verify runs as written: the real rex-codegen CLI with the real just 1.59.0, `cmp`, and the real `rex config check` of Rex 1.0.1 on the generated file. No mocked tool.",
    "negative_control": {
     "would_fail_if": [
      "T3 is left unchanged (the trunk): the verify fails with an IndexError, and the committed example config it names fails on its harness placeholders",
      "`rex config check` is given no path: it checks the account's own init.lua, the generated actions are absent from the actions line, and the verify prints MISSING",
      "the config uses the bare `command = \"just\"`: generate fails with `Executable not found in $PATH: \"just\"` (planner finding P-1) and `exists=False` appears"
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
        "on the unedited gate (fixture `reproduction`), after `bun install --frozen-lockfile`, run the verify once with `/bin/sh -c` from the task worktree's root and keep the log as the RED",
        "replace the gate section of SPRINT.md with the text in `## Replacement gate text`, exactly as agent instruction 3 says, and commit",
        "on the clean committed candidate sent to review, run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints `GATE-STEP 3 shell=/bin/sh commands=6 found=9/9 absent=1/1 errors=0` and exits 0",
        "the GREEN output holds `byte-identical`, `exists=True diagnostics=0 actions=identity_bind identity_close identity_health identity_refresh tasks_fail tasks_show tasks_slow` and `Lua drift: /tmp/cg-gate-t3/actions.lua`",
        "the GREEN log records, before its command, `git rev-parse HEAD` equal to the commit sent to review and an empty `git status --porcelain`; after it, `pgrep -f /tmp/cg-gate-t` finds no process",
        "the RED, on the unedited gate, exits 1"
       ],
       "must_not_observe": [
        "the start-state signature in the GREEN: an IndexError, `exists=False`, or a MISSING line",
        "a `rex config check` without a path, and no change outside the gate section"
       ]
      }
     }
    ]
   },
   "text": "(F-011) Gate step T3 generates from a runnable config twice, compares the bytes, checks drift, and has Rex check the generated file itself. T3 becomes the replacement text: a config written into /tmp/cg-gate-t3 from the repository's Identity contract (served by the fixture CLI) and its just fixture, generate twice with `cmp`, `--check`, `rex config check --json` given the generated file's path and printed as one exists, diagnostics and actions line, and a drift control that appends a line and runs `--check` again. The config names just by its full path because of planner finding P-1. The verify reads the edited gate from SPRINT.md, takes the commands between \"from the repo root:\" and \"Expect\" in that step, runs them in order with `/bin/sh -c` from the worktree's root, prints their output, and requires the listed observations in that order: `\"mode\":\"generate\"`, `/tmp/cg-gate-t3/actions.lua`, `exit=0`, `byte-identical`, `\"mode\":\"check\"`, `exit=0`, `exists=True diagnostics=0 actions=identity_bind identity_close identity_health identity_refresh tasks_fail tasks_show tasks_slow`, `exit=1` and `Lua drift: /tmp/cg-gate-t3/actions.lua`, and never `exists=False`. Stop rule: `rex config check` exits 0 even for a missing file, so the step reads the exists, diagnostics and actions line, not the exit code."
  },
  {
   "id": "AC-4",
   "verify": "python3 -c 'import os, re, subprocess, sys; n = sys.argv[1]; want = [w for w in sys.argv[2:] if not w.startswith(\"!\")]; never = [w[1:] for w in sys.argv[2:] if w.startswith(\"!\")]; b = chr(96); t = open(\".spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md\").read(); g = t[t.index(\"<!-- TESTING-GATE-START -->\"):t.index(\"<!-- TESTING-GATE-END -->\")] + \"\\n- [ ] 999. end\\n\"; m = re.search(r\"^- \\[ \\] \" + n + r\"\\. (.*?)(?=^- \\[ \\] \\d+\\. )\", g, re.M + re.S); step = \" \".join(x.strip() for x in m.group(1).splitlines() if x.strip()); run = step.split(\" from the repo root:\")[1].split(\" Expect\")[0].split(\" Stop there:\")[0]; cmds = re.findall(b + \"([^\" + b + \"]+)\" + b, run); sh = os.environ.get(\"GATE_SHELL\", \"/bin/sh\"); outs = [subprocess.run([sh, \"-c\", c], capture_output=True, text=True, timeout=900) for c in cmds]; out = \"\".join(p.stdout + p.stderr for p in outs); print(out); st = [0]; hits = [(lambda i, w: (st.__setitem__(0, i + len(w)) if i >= 0 else None, i >= 0)[1])(out.find(w, st[0]), w) for w in want]; [print(\"MISSING (in order):\", w) for w, h in zip(want, hits) if not h]; seen = [w for w in never if w in out]; [print(\"PRESENT (must be absent):\", w) for w in seen]; bad = out.count(\"command not found\") + out.count(\"Traceback\"); print(\"GATE-STEP %s shell=%s commands=%d found=%d/%d absent=%d/%d errors=%d\" % (n, sh, len(cmds), sum(hits), len(want), len(never) - len(seen), len(never), bad)); sys.exit(0 if (cmds and all(hits) and not seen and bad == 0) else 1)' 4 '\"mode\":\"generate\"' 'exit=0' '\"2\"' '\"4\"' '\"4\"' 'exit=1' '{\"ok\":false,\"error\":\"invalid_args\",\"issues\":[{\"field\":\"by\",\"code\":\"minimum\"}]}' 'exit=2' 'expected a number, got \"abc\"' 'count file: 4' '\"4\"' 'Rex server stopped.' '!config_refused'",
   "test_tier": "e2e",
   "verification_service": "The edited SPRINT.md gate, whose T4 commands the verify runs as written: the real rex-codegen CLI and Python example module, and a real isolated Rex 1.0.1 server answering real `rex do` calls that run the generated counter CLI. No mocked Rex, process or file.",
   "scenario": {
    "id": "FIX-RH-GATE.AC-4",
    "test_tier": "e2e",
    "verification_service": "The edited SPRINT.md gate, whose T4 commands the verify runs as written: the real rex-codegen CLI and Python example module, and a real isolated Rex 1.0.1 server answering real `rex do` calls that run the generated counter CLI. No mocked Rex, process or file.",
    "negative_control": {
     "would_fail_if": [
      "T4 is left unchanged (the trunk): the verify fails with an IndexError, and the walkthrough it names ends with direct CLI calls, so no Rex reply `\"4\"` appears",
      "the server starts without COUNTER_FILE: the adds return `config_refused`, which the verify forbids",
      "the refused calls are omitted: the `minimum` refusal and `count file: 4` are missing"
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
        "on the unedited gate (fixture `reproduction`), after `bun install --frozen-lockfile`, run the verify once with `/bin/sh -c` from the task worktree's root and keep the log as the RED",
        "replace the gate section of SPRINT.md with the text in `## Replacement gate text`, exactly as agent instruction 3 says, and commit",
        "on the clean committed candidate sent to review, run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints `GATE-STEP 4 shell=/bin/sh commands=11 found=12/12 absent=1/1 errors=0` and exits 0",
        "the GREEN output holds, in order, `\"2\"`, `\"4\"`, `\"4\"`, the `minimum` refusal, `expected a number, got \"abc\"`, `count file: 4` and `Rex server stopped.`",
        "the GREEN log records, before its command, `git rev-parse HEAD` equal to the commit sent to review and an empty `git status --porcelain`; after it, `pgrep -f /tmp/cg-gate-t` finds no process",
        "the RED, on the unedited gate, exits 1"
       ],
       "must_not_observe": [
        "the start-state signature in the GREEN: an IndexError, `config_refused`, or a MISSING line",
        "a Rex server left running after the step (no `pgrep` match), and no change outside the gate section"
       ]
      }
     }
    ]
   },
   "text": "(F-012) Gate step T4 runs the Python example's generated actions through an isolated Rex and observes the count and the refusals. T4 becomes the replacement text: generate the counter bundle in /tmp/cg-gate-t4; start a throwaway `rex server run` on its own socket, state folder and HOME with a fresh `COUNTER_FILE`; call `counter_counter_add by=2` twice and `counter_counter_get`; call `by=0` (refused by the generated Lua) and `by=abc` (refused by Rex); read the count file; get again; stop the server. The verify reads the edited gate from SPRINT.md, takes the commands between \"from the repo root:\" and \"Expect\" in that step, runs them in order with `/bin/sh -c` from the worktree's root, prints their output, and requires the listed observations in that order: `\"mode\":\"generate\"`, `exit=0`, `\"2\"`, `\"4\"`, `\"4\"`, `exit=1`, `{\"ok\":false,\"error\":\"invalid_args\",\"issues\":[{\"field\":\"by\",\"code\":\"minimum\"}]}`, `exit=2`, `expected a number, got \"abc\"`, `count file: 4`, `\"4\"` and `Rex server stopped.`, and never `config_refused`. Stop rule: the docs' walkthrough and its direct CLI refusal codes stay T8's; T4 is the Rex path."
  },
  {
   "id": "AC-5",
   "verify": "python3 -c 'import os, re, subprocess, sys; n = sys.argv[1]; want = [w for w in sys.argv[2:] if not w.startswith(\"!\")]; never = [w[1:] for w in sys.argv[2:] if w.startswith(\"!\")]; b = chr(96); t = open(\".spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md\").read(); g = t[t.index(\"<!-- TESTING-GATE-START -->\"):t.index(\"<!-- TESTING-GATE-END -->\")] + \"\\n- [ ] 999. end\\n\"; m = re.search(r\"^- \\[ \\] \" + n + r\"\\. (.*?)(?=^- \\[ \\] \\d+\\. )\", g, re.M + re.S); step = \" \".join(x.strip() for x in m.group(1).splitlines() if x.strip()); run = step.split(\" from the repo root:\")[1].split(\" Expect\")[0].split(\" Stop there:\")[0]; cmds = re.findall(b + \"([^\" + b + \"]+)\" + b, run); sh = os.environ.get(\"GATE_SHELL\", \"/bin/sh\"); outs = [subprocess.run([sh, \"-c\", c], capture_output=True, text=True, timeout=900) for c in cmds]; out = \"\".join(p.stdout + p.stderr for p in outs); print(out); st = [0]; hits = [(lambda i, w: (st.__setitem__(0, i + len(w)) if i >= 0 else None, i >= 0)[1])(out.find(w, st[0]), w) for w in want]; [print(\"MISSING (in order):\", w) for w, h in zip(want, hits) if not h]; seen = [w for w in never if w in out]; [print(\"PRESENT (must be absent):\", w) for w in seen]; bad = out.count(\"command not found\") + out.count(\"Traceback\"); print(\"GATE-STEP %s shell=%s commands=%d found=%d/%d absent=%d/%d errors=%d\" % (n, sh, len(cmds), sum(hits), len(want), len(never) - len(seen), len(never), bad)); sys.exit(0 if (cmds and all(hits) and not seen and bad == 0) else 1)' 6 'http://127.0.0.1:' '/trpc' '\"mode\":\"generate\"' 'exit=0' 'uni.openrpc.json' 'probes=21/21 calls=0/0 undeclared=0 ok=true' 'exit=0' '\"hono\"] probes=21/21 calls=0/0 undeclared=0 ok=true' 'exit=0' '\"trpc\"] probes=21/21 calls=0/0 undeclared=0 ok=true' 'exit=0' 'notification exit=2' 'notification stdout: empty' '\"count\":1' 'bun-implementer' '{\"code\":404,\"message\":\"HTTP 404\",\"data\":{\"status\":404,\"trpcCode\":\"NOT_FOUND\"}}' '{\"code\":404,\"message\":\"HTTP 404\",\"data\":{\"status\":404,\"trpcCode\":\"NOT_FOUND\"}}' '\"mode\":\"check\"' 'exit=0' 'stopped' '!-32004' '!ok=false' '!notification stdout: some bytes'",
   "test_tier": "e2e",
   "verification_service": "The edited SPRINT.md gate, whose T6 commands the verify runs as written: the real network module through rex-codegen's module loader, the real conformance CLI, and the repository's tRPC fixture served by the real @trpc/server fetch adapter on loopback. No mocked server or process.",
   "scenario": {
    "id": "FIX-RH-GATE.AC-5",
    "test_tier": "e2e",
    "verification_service": "The edited SPRINT.md gate, whose T6 commands the verify runs as written: the real network module through rex-codegen's module loader, the real conformance CLI, and the repository's tRPC fixture served by the real @trpc/server fetch adapter on loopback. No mocked server or process.",
    "negative_control": {
     "would_fail_if": [
      "T6 is left unchanged (the trunk): the verify fails with an IndexError; its prose names no packaging command and no tRPC call",
      "the step stops at framing-only conformance: the `NOT_FOUND` replies and `\"count\":1` are missing",
      "the bundled service is omitted: the `\"hono\"` and `\"trpc\"` conformance lines are missing"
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
        "on the unedited gate (fixture `reproduction`), after `bun install --frozen-lockfile`, run the verify once with `/bin/sh -c` from the task worktree's root and keep the log as the RED",
        "replace the gate section of SPRINT.md with the text in `## Replacement gate text`, exactly as agent instruction 3 says, and commit",
        "on the clean committed candidate sent to review, run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints `GATE-STEP 6 shell=/bin/sh commands=11 found=20/20 absent=3/3 errors=0` and exits 0",
        "the GREEN output holds three `probes=21/21 calls=0/0 undeclared=0 ok=true` lines, `notification stdout: empty` and two `{\"code\":404,\"message\":\"HTTP 404\",\"data\":{\"status\":404,\"trpcCode\":\"NOT_FOUND\"}}` replies",
        "the GREEN log records, before its command, `git rev-parse HEAD` equal to the commit sent to review and an empty `git status --porcelain`; after it, `pgrep -f /tmp/cg-gate-t` finds no process",
        "the RED, on the unedited gate, exits 1"
       ],
       "must_not_observe": [
        "the start-state signature in the GREEN: an IndexError, `-32004`, `ok=false`, or a MISSING line",
        "a loopback server left running after the step, and no change outside the gate section"
       ]
      }
     }
    ]
   },
   "text": "(F-013) Gate step T6 stages both packagings with real commands and observes conformance, notification silence and a real tRPC error by HTTP status. T6 becomes the replacement text: start the repository's tRPC fixture as a real loopback server; generate one config whose input `uni` packages the tRPC router unbundled and whose input `hub` bundles the Hono app and the router behind the selectors `hono` and `trpc`; run conformance on all three services; send a notification; call `list_agents` and `get_agent` for a missing name through the unbundled CLI and the bundled `trpc` selector; run `--check`; stop the server. The verify reads the edited gate from SPRINT.md, takes the commands between \"from the repo root:\" and \"Expect\" in that step, runs them in order with `/bin/sh -c` from the worktree's root, prints their output, and requires the listed observations in that order: the loopback URL, `\"mode\":\"generate\"`, `exit=0`, three conformance lines with `probes=21/21 calls=0/0 undeclared=0 ok=true` (the unbundled CLI, `\"hono\"` and `\"trpc\"`), `notification exit=2`, `notification stdout: empty`, `\"count\":1`, `bun-implementer`, twice `{\"code\":404,\"message\":\"HTTP 404\",\"data\":{\"status\":404,\"trpcCode\":\"NOT_FOUND\"}}`, `\"mode\":\"check\"`, `exit=0` and `stopped`, and never `-32004`, `ok=false` or `notification stdout: some bytes`. Stop rule: no step runs a test runner (`bun test`), because /kb-run-human-tests blocks a gate step that does."
  },
  {
   "id": "AC-6",
   "verify": "python3 -c 'import json, os, re, subprocess, sys; b = chr(96); p = \".spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md\"; tool = os.path.expanduser(\"~/Projects/home-one/lib/brain/tools/flow-coverage/flow_coverage_check.py\"); emit = lambda f: json.loads(subprocess.run([\"python3\", tool, \"--emit-gate-steps\", f], capture_output=True, text=True, check=True).stdout)[\"steps\"]; base = \"/tmp/cg-gate-base-SPRINT.md\"; open(base, \"w\").write(subprocess.run([\"git\", \"show\", \"8b3f743ec77e13c06f104dd5f0800b76d9458397:\" + p], capture_output=True, text=True, check=True).stdout); new = {s[\"n\"]: s for s in emit(p)}; old = {s[\"n\"]: s for s in emit(base)}; t9 = new[9][\"text\"]; run = t9.split(\" from the repo root:\")[1].split(\" Expect\")[0].split(\" Stop there:\")[0]; cmds = re.findall(b + \"([^\" + b + \"]+)\" + b, run); syntax = [subprocess.run([\"/bin/sh\", \"-n\", \"-c\", c]).returncode for c in cmds]; checks = {\"nine_steps\": sorted(new) == list(range(1, 10)), \"last_is_first_contact\": new[9][\"first_contact\"] and not any(new[k][\"first_contact\"] for k in range(1, 9)), \"starts_first_contact\": t9.startswith(\"First contact\"), \"documented_launch\": \"bun packages/rex-codegen/src/cli.ts generate --config\" in t9, \"documented_just_command\": \"command = \" + chr(34) + \"just\" + chr(34) in t9, \"promise_brief_verbatim\": \"Promise (brief): \" + chr(34) + \"This tool in clever-girl that reads any command-line program with a strongly typed interface and writes Rex Lua actions that match that interface and run the program through rex.exec(argv[, opts]).\" + chr(34) in t9, \"stops_before_init_write\": \"Stop there:\" in t9 and \"init.lua\" in t9, \"no_home_override_on_generate_or_check\": not any(\"HOME=\" in c for c in cmds if \" generate \" in c or \"config check\" in c), \"rex_on_named_temp_home\": all(\"HOME=/tmp/cg-gate-t9/h\" in c for c in cmds if \" rex \" in \" \" + c and \"config check\" not in c), \"commands\": len(cmds) == 8, \"commands_parse\": syntax == [0] * len(cmds), \"t5_t7_t8_unchanged\": all(new[k][\"text\"] == old[k][\"text\"] for k in (5, 7, 8)), \"t1_t2_t3_t4_t6_rewritten\": all(new[k][\"text\"] != old[k][\"text\"] for k in (1, 2, 3, 4, 6))}; [print(\"FIRST-CONTACT\", k, v) for k, v in checks.items()]; print(\"FIRST-CONTACT-CHECK passed=%d of %d\" % (sum(map(bool, checks.values())), len(checks))); sys.exit(0 if all(checks.values()) else 1)'",
   "test_tier": "e2e",
   "verification_service": "The edited SPRINT.md gate parsed by the real brain tool ~/Projects/home-one/lib/brain/tools/flow-coverage/flow_coverage_check.py `--emit-gate-steps`, the planning base read with real `git show`, and every first-contact command checked by the real `/bin/sh -n`. No mocked parser.",
   "scenario": {
    "id": "FIX-RH-GATE.AC-6",
    "test_tier": "e2e",
    "verification_service": "The edited SPRINT.md gate parsed by the real brain tool ~/Projects/home-one/lib/brain/tools/flow-coverage/flow_coverage_check.py `--emit-gate-steps`, the planning base read with real `git show`, and every first-contact command checked by the real `/bin/sh -n`. No mocked parser.",
    "negative_control": {
     "would_fail_if": [
      "no first-contact step is added (the trunk): the verify fails with `KeyError: 9`",
      "the first-contact step sets HOME for generate or uses a fixture justfile: the checks no_home_override_on_generate_or_check or documented_just_command print False",
      "the promise is reworded: promise_brief_verbatim prints False",
      "T5, T7 or T8 are edited: t5_t7_t8_unchanged prints False"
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
        "on the unedited gate (fixture `reproduction`), after `bun install --frozen-lockfile`, run the verify once with `/bin/sh -c` from the task worktree's root and keep the log as the RED",
        "replace the gate section of SPRINT.md with the text in `## Replacement gate text`, exactly as agent instruction 3 says, and commit",
        "on the clean committed candidate sent to review, run the verify once and keep the log as the GREEN"
       ]
      },
      "end_state": {
       "must_observe": [
        "the GREEN prints 13 `FIRST-CONTACT <check> True` lines and `FIRST-CONTACT-CHECK passed=13 of 13`, and exits 0",
        "`flow_coverage_check.py --emit-gate-steps` on the edited SPRINT.md lists steps 1 to 9 with `\"first_contact\": true` only for step 9",
        "the GREEN log records, before its command, `git rev-parse HEAD` equal to the commit sent to review and an empty `git status --porcelain`; after it, `pgrep -f /tmp/cg-gate-t` finds no process",
        "the RED, on the unedited gate, exits 1"
       ],
       "must_not_observe": [
        "the start-state signature in the GREEN: `KeyError: 9` or any `FIRST-CONTACT <check> False` line",
        "a HOME override on generate or the Rex check, a fixture justfile in step 9, and no change to T5, T7, T8 or text outside the gate section"
       ]
      }
     }
    ]
   },
   "text": "(F-014) The gate ends with a first-contact step, and the rest of the gate is intact. A ninth step follows T8 and starts \"First contact\". It launches rex-codegen the way packages/rex-codegen/README.md and docs/how-it-works.md say, on this Mac as it is, and describes a justfile the person already uses (herdr-app's, by default) in the documented form, `command = \"just\"`. Generation and `rex config check` run with no HOME override; only the throwaway Rex server and its calls use the named temporary HOME `/tmp/cg-gate-t9/h`, because a Rex server writes its records under HOME. It calls the read-only `default` recipe and compares its output with the person's own `just --list`, makes one refused call that never runs its recipe, stops before writing the person's `init.lua`, and quotes the improvement's brief as `Promise (brief): \"This tool in clever-girl that reads any command-line program with a strongly typed interface and writes Rex Lua actions that match that interface and run the program through rex.exec(argv[, opts]).\"`. The pre-steps become the replacement text, and T5, T7 and T8 keep their text exactly. The verify parses the edited gate with brain's `flow_coverage_check.py --emit-gate-steps`, the parser /kb-run-human-tests uses, and the planning base 8b3f743's gate the same way, then prints and requires 13 checks: nine steps; only step 9 is first contact; it starts \"First contact\"; the documented launch; `command = \"just\"`; the promise word for word; the stop before `init.lua`; no HOME override on generate or the Rex check; every Rex server or call on `/tmp/cg-gate-t9/h`; eight commands; each command passes `/bin/sh -n`; T5, T7 and T8 unchanged; T1, T2, T3, T4 and T6 rewritten. It prints `FIRST-CONTACT-CHECK passed=13 of 13`. Stop rule: this criterion does not make step 9 pass. Today its generate command stops at planner finding P-1, which needs a product fix this task cannot write; step 9's outcome is the gate judge's, on the person's machine."
  }
 ]
}
-->

## Out of scope

- Fixing P-1 (packages/rex-codegen/src/loaders/usage.ts and just.ts). It needs a product task; step 9 fails until one lands.
- T5, T7 and T8, word for word. T7 still runs `bun test` and needs a Python with `tomllib` first on PATH (the domain review's full run failed on `/usr/bin/python3`); both are outside this ask.
- docs/building-modules.md, docs/how-it-works.md, README files and AGENTS.md.
- Any SPRINT.md text outside `## Human Testing Gate`: the task rows, dependencies and coverage table belong to the planner's insertions.
- Running the gate as the acceptance itself. /kb-run-human-tests does that, on the person's machine, after every task lands.

## Risks

- **Step 9 fails until P-1 is fixed.** This is intended. Report it in the handoff; do not change step 9 to use a full path, which would make first contact pass on a world the person will not see.
- **Servers left behind.** T4, T6 and step 9 start background servers and stop them in their last command. If a run stops halfway, run `pkill -f /tmp/cg-gate-t` before the next run, and check `pgrep -f /tmp/cg-gate-t` after each verify.
- **This Mac's paths.** Step 9 uses `~/Projects/herdr-app/justfile`. AC-6's verify reads brain's `~/Projects/home-one/lib/brain/tools/flow-coverage/flow_coverage_check.py` and the planning base commit `8b3f743`. All three exist on this Mac.
- **Tool versions.** The just loader accepts only `just 1.59.0`, and the steps were written against `rex 1.0.1`. A different version changes the output, and the steps fail loudly rather than pass.
- **Run time.** At planning, the verifies took about 1 s (AC-1), 4 s (AC-2), 1 s (AC-3), 1 s (AC-4), 4 s (AC-5) and 1 s (AC-6), under both `/bin/sh` and zsh, at a load average near 7.

## Verification posture

Per the Supreme Rule, this task is complete only when every rewritten step has been run as written against the real tools it names: the repository's linter, the conformance CLI and fixture CLI, rex-codegen with real just and Python, an isolated real Rex 1.0.1 server, and the real @trpc/server loopback fixture. The verifies do this by extracting each step's commands from the edited SPRINT.md and running them. Step 9 is checked for wording, launch, HOME use, promise and syntax; its outcome belongs to the gate judge on the person's machine, after P-1 is fixed. A proof that edits the commands, skips one, or mocks a tool does not count.

Attach one proof row per criterion: the verify verbatim, its exit code, and the RED and GREEN log paths under `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/FIX-RH-GATE/evidence/implementer-cycle-<n>/` (`red/ac-<n>.log`, `green/ac-<n>.log`). Before its command, each log records `date`, `uptime`, `git rev-parse HEAD`, `git status --porcelain`, `bun --version`, the first line of `rex version` and `just --version`. After it, the log records `EXIT_CODE=<n>` and the output of `pgrep -f /tmp/cg-gate-t` (none).

**The GREEN runs on the exact commit sent to review.** All six verifies run, AC-1 to AC-6 in order and one at a time, on the one clean commit that goes to review. Also attach `git diff --stat $(git merge-base HEAD improvement/imp-abstraction-translation-layer-rust-1796225683-abstraction-translation-layer-rust) HEAD`, which names only SPRINT.md. If a merge or rebase changes the commit, run all six again.

## Agent instructions

1. **Start state.** Check that the gate region's sha256 matches the contract's `reproduction` record:

   ```sh
   python3 -c "import hashlib; s=open('.spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md').read(); print(hashlib.sha256(s[s.index('Pre-steps (one-time, before step 1):'):s.index('<!-- TESTING-GATE-END -->')+25].encode()).hexdigest())"
   ```

   If it differs, another task changed the gate first: stop and report it.
2. **REDs first.** After `bun install --frozen-lockfile`, run the six verifies on the unedited gate, one at a time, with `/bin/sh -c` from the worktree's root, and keep each log as `red/ac-<n>.log`. AC-1 to AC-5 must exit 1 with an `IndexError` (the old steps have no command section), and AC-6 with `KeyError: 9`.
3. **Edit.** In SPRINT.md, replace the pre-steps with Block A and the lines between the TESTING-GATE markers with Block B, byte for byte (copy them; do not retype). Change nothing else in the file. Commit.
4. **GREEN.** On the clean commit sent to review, run the six verifies in order, one at a time, then `pgrep -f /tmp/cg-gate-t` (it must print nothing). Keep the logs.
5. **Step 9 by hand, once.** Run step 9's commands yourself in zsh and attach the log. Today they stop at `Executable not found in $PATH: "just"`; record that under `findings` as P-1, unchanged.
6. **Boundaries.** Change only SPRINT.md's gate section. Do not fix P-1, edit a doc, or change T5, T7 or T8. Do not commit anything a step leaves under /tmp.

## Reading list

1. `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/red-hat-report.md` (sha256 `4385d5e9fe7103e43ca7052fc432a1027ab550be39871bec8599b22e23bd356c`): F-009 to F-014 and CHG-007.
2. `.spec/reviews/review-evidence-20261207T053959Z/test-quality.md`: R-4 to R-8 and R-11, and "Human entry point and receipt commands" (each step's reproduction).
3. SPRINT.md `## Human Testing Gate` [PRIMARY].
4. ~/Projects/home-one/lib/brain/docs/HUMAN-TESTING-GATE-FIELD-GUIDE.md § First contact, and ~/Projects/home-one/lib/brain/skills/kb-run-human-tests/SKILL.md § First contact (the last step).
5. ~/Projects/home-one/lib/brain/tools/flow-coverage/flow_coverage_check.py: `gate_step_texts` and `is_first_contact`.
6. packages/rex-codegen/README.md and docs/how-it-works.md: the launch command and the just worked example step 9 follows.
7. packages/rex-codegen/src/loaders/usage.ts:268-336 (`readTool`, `requireVersion`) and src/loaders/openrpc-discover.ts:15-40: planner finding P-1.
8. This task's `## Planner probe`.

## Coding standards

- Copy Blocks A and B exactly. A changed character in a command changes what the person runs.
- No command in a step spans two lines; no label in a step's command section uses backticks.
- No step runs a test runner.

## Planner probe

Probed 2026-12-07 between about 06:55 and 07:20 UTC on this Mac (macOS 26.4.1, Bun 1.4.2, rex 1.0.1, just 1.59.0, Python 3.15.2, load average 6 to 9), in a `git archive` copy of 8b3f743 in the planner's scratch folder, never in the trunk or a task worktree. Scripts, the applied gate (`SPRINT.gate.md`) and logs are in `.kb-inbox/459c498c-a8fe-4882-86fb-ece68b11e01c/ask-56/` (gitignored; the driver may clear it, so the numbers below are the record).

1. **Each finding reproduced.** The bare `openrpc-linter` exited 127 after `bun install --frozen-lockfile`. T2's command printed only `probes=21/21 calls=0/0 undeclared=0 ok=true`. A config with `command = "just"` failed to generate, both on the repository's just fixture and on herdr-app's justfile, with `Executable not found in $PATH: "just"` (P-1); `command = "mise"` failed the same way, and a full path worked. `rex config check --json` on a missing file exited 0 with `"exists": false`. A `rex server run` with a fresh HOME wrote `Library/Application Support/rex/machine-owner` and `servers/<id>/runtime.json` into it.
2. **Every command of the rewritten T1, T2, T3, T4 and T6 ran** as written, in zsh while drafting and under the runner (T5, T7 and T8 are today's text and were not rerun; step 9 is item 4). T1 printed `identity null`, `hono null`, `trpc-router null`, then the by-position diagnostic and `exit=1`. T2 printed `calls=5/5`, the four method lines, `undeclared bind 418`, and for the misbehaving CLI `FAIL probe notification-no-reply ...` with `exit=1`. T3 printed `byte-identical`, `exists=True diagnostics=0 actions=identity_bind identity_close identity_health identity_refresh tasks_fail tasks_show tasks_slow` and `Lua drift: /tmp/cg-gate-t3/actions.lua`. T4 printed `"2"`, `"4"`, `"4"`, the `minimum` refusal, `expected a number, got "abc"`, `count file: 4` and `Rex server stopped.` T6 printed three passing conformance lines, `notification exit=2`, `notification stdout: empty`, and `{"code":404,"message":"HTTP 404","data":{"status":404,"trpcCode":"NOT_FOUND"}}` from both packagings.
3. **The six verifies, exactly as written above:** on the applied gate, AC-1 to AC-5 exited 0 under both `GATE_SHELL=/bin/sh` and `/bin/zsh` (`GATE-STEP 1 ... found=5/5`, `2 ... 14/14`, `3 ... 9/9`, `4 ... 12/12`, `6 ... 20/20`, each with `errors=0`), and AC-6 printed `FIRST-CONTACT-CHECK passed=13 of 13`. On the unedited gate, AC-1 to AC-5 exited 1 with `IndexError` and AC-6 with `KeyError: 9` (`logs/AC-<n>-new-sh.log`, `-new-zsh.log`, `-old.log`). No server was left running after any run.
4. **Step 9 today** (`logs/T9-current-product.log`): generate stopped at P-1, Rex printed `exists=False diagnostics=0 actions=`, and the runner reported `found=3/8`. With a full path to just standing in for P-1's fix, the same commands printed `exists=True diagnostics=0 actions=mine_default mine_notes_check`. `mine_default` returned herdr-app's recipe list, the same list `just --list` prints, starting `Available recipes:`, and `mine_notes_check version=--list` was refused with `dash_value` and `exit=1`. Nothing ran the notes-check recipe, and herdr-app's `git status` was unchanged.
5. The applied gate parses with `flow_coverage_check.py --emit-gate-steps`: nine steps, `"first_contact": true` only for step 9. Text outside the gate section is unchanged. Every verify string passes `/bin/sh -n` and holds no `|`. The contract block passes `validate_scenario.py` with 6 scenarios and 0 violations.

## Amendments

- **2026-12-07, ask-56 (add), from the published red-hat report** `.kb-run-sprint/imp-abstraction-translation-layer-rust-1796225683/red-hat-report.md` (sha256 `4385d5e9fe7103e43ca7052fc432a1027ab550be39871bec8599b22e23bd356c`) and the orchestrator's `red_hat` add decisions `red_hat:4385d5e9fe7103e43ca7052fc432a1027ab550be39871bec8599b22e23bd356c:F-009`, `red_hat:4385d5e9fe7103e43ca7052fc432a1027ab550be39871bec8599b22e23bd356c:F-010`, `red_hat:4385d5e9fe7103e43ca7052fc432a1027ab550be39871bec8599b22e23bd356c:F-011`, `red_hat:4385d5e9fe7103e43ca7052fc432a1027ab550be39871bec8599b22e23bd356c:F-012` and `red_hat:4385d5e9fe7103e43ca7052fc432a1027ab550be39871bec8599b22e23bd356c:F-014`, each with target FIX-RH-GATE, plus F-013 (MEDIUM), which the ask includes. This entry creates the task; it changes no existing task's acceptance criteria. Choices beyond the ask's words:
  - **First contact uses herdr-app's justfile by default.** Justfiles are the typed programs the owner has on this Mac, `default` only reads, and `notes-check` is only ever refused. The person can change the path and recipes.
  - **First contact keeps the documented `command = "just"`**, so it fails today on planner finding P-1. A full path would make the step pass on a world the person will not see.
  - **T4 starts its own Rex server** inside the step instead of extending docs/building-modules.md, because docs.test.ts pins that walkthrough word for word.
  - **No doc is added.** Every step cites only files that already exist.
  - **AC-6 checks step 9's wording, not its outcome**, because its outcome waits on P-1 and belongs to the gate judge.

## Handoff

```json
{
  "task": "FIX-RH-GATE",
  "commit_sha": "6f28789c07c8fe5125179f41882ebb77ecbdd1f5",
  "done": "Rewrote the Human Testing Gate section of .spec/tasks/imp-abstraction-translation-layer-rust-1796225683/SPRINT.md by copying Block A (pre-steps) and Block B (steps 1-9 between TESTING-GATE markers) byte-for-byte from TASK-FIX-RH-GATE.md, replacing T1, T2, T3, T4, and T6 with pasteable runnable commands and concrete expected outputs, keeping T5, T7, and T8 verbatim, and adding step 9 (First contact) against ~/Projects/herdr-app/justfile using documented `command = \"just\"`. Captured RED receipts for AC-1..AC-6 on the unedited gate (sha256 2e3ed63d872165d9a1deab678e06f1924032b51a98d4334bb76efbe1ba9c72a3), verified `biome check .` and `bun run --filter '*' typecheck`, committed only SPRINT.md as 6f28789c07c8fe5125179f41882ebb77ecbdd1f5 (diff stat saved in implementer-cycle-1/green/diff-stat.log), captured GREEN receipts for AC-1..AC-6 in order on that clean commit with zero leftover /tmp/cg-gate-t processes, and ran step 9 by hand in /bin/zsh (implementer-cycle-1/green/step-9-zsh.log) reproducing planner finding P-1 unchanged.",
  "deviations": [],
  "concerns": [
    "Gate step 9 (First contact) cannot pass human testing until a follow-up product task fixes planner finding P-1 in packages/rex-codegen/src/loaders/usage.ts:268 where readTool spawns bare command names with env: {} (no PATH).",
    "Gate steps T3 and 9 require just 1.59.0 and steps T3, T4, T7, and 9 require rex 1.0.1 on PATH; tool version differences will fail loudly."
  ],
  "findings": [
    "Planner finding P-1 reproduced unchanged when running step 9 by hand in /bin/zsh (implementer-cycle-1/green/step-9-zsh.log): packages/rex-codegen/src/loaders/usage.ts:268 spawns the tool with env: {}, so `command = \"just\"` in /tmp/cg-gate-t9/rex-codegen.toml fails generate with 'input mine (/Users/justinrich/Projects/herdr-app/justfile): Executable not found in $PATH: \"just\"' (exit=1), and `rex config check --json /tmp/cg-gate-t9/actions.lua` prints `exists=False diagnostics=0 actions=`."
  ],
  "scope_impact": [],
  "feedback": []
}
```
