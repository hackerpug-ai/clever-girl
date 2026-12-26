# HANDOFF — managers-lounge: scope agreed in outline, PRD not started

**Written** 2026-12-26T22:25Z by Claude Code / claude-opus-5-6
**Repo** clever-girl · **Branch** main · **HEAD** 679d979
**How to use this**: read §1–§2, run the checks in §4, then start at §2.
Claims are labeled VERIFIED / CLAIMED / ASSUMED. Re-verify anything not VERIFIED before
you rely on it. Raw evidence is in §10. The owner's own words are in §11.

**This file is public.** The owner approved committing it to this public GitHub repo after
being told it names private projects and local paths. Do not add credentials or anything more
sensitive to it.

## 1. Mission

Write a Product Requirements Document (PRD) for a new package, `managers-lounge`, in this
repo. It is a small service that records which agents manage which projects, where those
projects run, and the mail between managers. "Done" for this phase means a complete PRD
folder at `.spec/prds/managers-lounge/`, written with the workflow named `kb-prd-plan`
(file: `~/.claude/skills/kb-prd-plan/SKILL.md`).

**Out of scope for this phase**: writing any package code, planning sprints, or changing
`packages/rex-codegen`. The product's own out-of-scope list is in §5.

**Terms used here**
- *Rex*: a terminal multiplexer that agents run in. Session > window (tab) > block (pane).
- *hc* / *herdr-core*: a different multiplexer. Most of the owner's agents run in it today.
- *herdr TUI*: an older third product, command `herdr`. Not the same as `hc`.
- *Lounge*: short name for the managers-lounge service.
- *Hub*: the one machine that runs the lounge and the Rex server.
- *Shift*: which live session currently acts as a given manager.

## 2. Start Here

The owner has seen the scope pitch and answered its questions, but has **not** said "go".
Do not start the specialists or write the PRD until these three are answered:

1. Is this objective right? *"Any agent can pick up a manager's shift, see that manager's
   projects and where they run, and coordinate with other managers, without losing anything
   when a session dies."*
2. Are the three remaining defaults fine: SQLite for storage; advocates that run in `hc`
   passing an explicit key; and the lounge typing a one-line "you have mail" notice into a
   manager's pane? The owner asked how that last one works but has not approved it outright.
3. How should the work land? Recommended: straight to `main`, with no pull-request tracking.
   The alternative is one feature branch with a pull request the owner reviews.

If the owner has already answered in the message that gave you this file, skip the questions.

Then, from inside an `hc` terminal (the workflow refuses to run elsewhere):

```bash
cd /home/home-one/Projects/clever-girl
test -n "$HC_TERMINAL_ID" && echo "HC=$HC_TERMINAL_ID" || echo NO_HC
test -d .spec/prds/managers-lounge && echo EXISTS || echo NEW
sed -n '/^\[5\] GATHER CONTEXT/,/^\[7\] DEFINE SCOPE/p' \
  ~/.claude/skills/kb-prd-plan/references/create-workflow.md
```

Steps `[1]` to `[1.1]` of that file are done; results are in §3. Continue at `[3]`, then `[5]`.
Record answer 3 as `pr_sequencing: false` and `base_branches: []` if the owner picks `main`.

Give the specialists §3, §5, §6 and §11 of this file as input. Without them they will redo
this research.

## 3. State of Play

**Landed**: only this handoff file. No PRD and no code from this session.
**In progress**: scope pitch delivered in chat only; its content is preserved in §5.
**Broken**: nothing.

### Workflow setup
- PRD target is local files, `.spec/prds/managers-lounge/` — `VERIFIED`: the `kanban`
  service answered `project not registered: "hackerpug-ai/clever-girl"`, there is no
  `.spec/kanban.json`, and the workflow says not to register automatically.
- `product-manager`, `engineering-manager`, `frontend-designer`, `trpc-planner`,
  `bun-planner`, `rex-planner`, `open-rpc-planner` and `herdr-core-planner` prompts are all
  served — `VERIFIED`: `python3 ~/Projects/brain/tools/kb-config/kb_config.py fetch-agent <name>`
- There is no Lua agent and no Drizzle or SQLite agent — `VERIFIED` by searching the served
  agent list. Use the `rex-*` agents for Lua and the `bun-*` agents for SQLite.
- `.spec/kb-config.json` lists bun, open-rpc, rex, clean-code and security agents, but **no**
  `trpc-*` or `herdr-core-*` — `VERIFIED`. The owner asked for the tRPC agents by name, so
  they need adding before implementation. Whether the PRD-phase launcher needs them listed
  there is unknown.
- `AGENTS.md` has no "Local Domain Experts" section — `VERIFIED`. The workflow would
  therefore default its engineering lens to `engineering-manager` alone. To honor the owner's
  request, add the tRPC, Bun, Rex, OpenRPC and herdr-core planners to the architecture phase.

### The code generator (this repo)
- The emitted JSON-RPC command-line tool sits under every generated Lua action, so callers
  outside Rex can use that directly — `VERIFIED` by reading `docs/how-it-works.md`.
- Generated actions throw away the caller context Rex passes in — `VERIFIED` at
  `packages/rex-codegen/src/plugins/rex-lua/index.ts:245` (`run = function(_ctx, args)`).
  The lounge needs the caller's pane ID, so this package needs a small opt-in change.
- The network module reads tRPC v11 routers and permits plain HTTP only on loopback, with
  `allowLoopbackHttp: true`. It skips tRPC subscriptions — `VERIFIED` by reading
  `packages/action-network-client-generator/docs/configuration.md` and `docs/interfaces.md`.

### Rex push and pull (tested on two throwaway Rex servers, both since stopped)
All `VERIFIED` on Rex `0.1.0-preview.23`:
- **Agent calls Lua**: `rex do <action>` runs a custom action and prints JSON.
- **Lua pushes to an agent**: an action typed a notice plus Enter into an idle Claude Code
  agent in another session. The agent woke, ran `rex do lounge_inbox`, and replied with the
  codeword from the returned mail. 4.6 s for the whole round trip, with the Haiku model.
- **Caller identity**: an action run from a pane receives that pane's ID in `ctx.block_id`.
  A child process of the pane reports the same ID.
- **Events**: a script run with `rex do <file> --all` received
  `terminal.program_status_changed` for `working` and `idle`, then pushed into another pane.
- **Agent status**: Claude Code reported `idle` before and `done` after, read with the
  terminal's `program_status` method.
- **Calls from another server**: `rex -S <hub address> do <action>` ran the hub's action, but
  the action got **no pane ID**. This simulated a child device with a second server on the
  same machine over a Unix socket.

Not tested: a real second device over SSH or Tailscale; pushing back to a device's pane;
pushing while a person has half-typed text; pushing while the agent waits on a permission
prompt; agents other than Claude Code; a long run.

### Multiplexer addresses
- Rex IDs are type-prefixed UUIDs that never change and are never reused — `CLAIMED` by
  https://www.superlogical.com/rex/docs/automate/cli.md (format seen in the tests)
- Live agents on this machine run in `hc` 0.1.21. The herdr TUI is installed but its server is
  not running. Rex is running with no sessions and no custom actions — `VERIFIED` 22:26Z.
- `hc` uses terminal addresses such as `t15zs`, plus space and tab labels such as `sp…` and
  `tb…` — `VERIFIED` with `hc get "$HC_TERMINAL_ID" --json`. An address survives a reboot only
  for kept terminals, and the program in it is not restarted — `CLAIMED` by the herdr-core
  knowledge base.
- `hc` terminals carry no `REX_BLOCK` variable, and `rex do` from one reports no pane —
  `VERIFIED`.

## 4. Perishable — Check Before Touching Anything

Observed 2026-12-26 22:25–22:27Z.

- **Nothing is running from this session.** Both throwaway Rex servers are stopped and no
  helper terminals exist. Check: `pgrep -af 'scratchpad/rx'`
- **The owner's live Rex server** is pid 3857262 at `unix:///run/user/1000/rex/server.sock`.
  Never test against it. Use an isolated server as in §9.
- **Test files** in `/tmp/claude-1000/s/030356059446/scratchpad/rx` may vanish on reboot. The
  part worth keeping is in §6. Nothing depends on them.
- No stashes, no extra worktrees, level with `origin/main` as of the last fetch.

**Uncommitted work**: none. This handoff was the only change, and it was committed to `main`.
Check: `git status --porcelain=v1`

## 5. Decisions — Do Not Undo Without Reading

### Settled by the owner
- **Pitch a scope with tradeoffs before writing the PRD.** Done; approval pending (§2).
- **Multiplexers are `hc` and Rex.** The owner's brief linked the herdr TUI docs, but the
  owner confirmed "yes i meant hc and rex". The TUI is out for v1.
- **A manager is a Rex pane** and works through the lounge's Lua actions. Lua and Rex are the
  primary consumers. A manager may start `hc` or Rex subprocesses.
- **One machine is enough**, ideally running on the Rex server with its actions exposed to
  child devices.
- **Advocates may read managers' mail.** The owner answered "why not", which I read as yes.
- **Honor system for v1.** No real security. Agents are kept honest by prompts.

### Recommended, not yet approved
| Choice | Pick | Reason |
|---|---|---|
| Storage | SQLite with Drizzle, in the Bun service | One process and one file. See SpacetimeDB below. |
| Messaging | Our own mail table, behind one interface | Store first, then notify the pane. |
| Lua | Our existing generator | See TypeScriptToLua below. |
| Identity | A plug-in slot with only a local provider in v1 | See home-one Identity below. |
| Shift takeover | Open to anyone; claiming ends the old shift | Stops two sessions acting as one manager by accident. The shift is whichever pane holds it. |
| Callers with no pane ID (`hc`, devices) | Pass the manager's or advocate's key explicitly | Rex cannot identify them. |
| Advocate prompt | Point to the owner's advocate skill by path, with a generic default | This repo is public; copying the skill in would publish it. |
| Child devices | Standard: devices view manager sessions that live on the hub. Also allowed: a device pane calling the hub's actions, calls only | On the hub everything tested works. |

### Proposed scope
**In**
- *Managers*: register (UUID, unique key, optional name), look up, take over a shift.
- *Projects*: assign one or more to a manager; record UUID, multiplexer, machine and address;
  relink when an address changes. The project UUID is ours; the address is replaceable.
- *Places*: read sessions, spaces, tabs and panes live; attach free-form notes to any of them.
- *Mail*: manager to manager. Stored first, then a one-line notice typed into the pane.
- *Search*: by project name, keyword, manager key or ID. Returns the manager's mail contact,
  never a project ID or a multiplexer address.
- *Advocates*: read everything, hidden from search, may message only other advocates.
- *`rex-codegen` change*: opt-in passing of the caller's pane ID.

**Out**
- Starting, stopping or typing into project terminals on a manager's behalf. A manager gets
  its own projects' addresses and uses `rex` or `hc` itself.
- Real security, a user interface, automatic project discovery, the herdr TUI adapter,
  managers on several machines.

A smaller version was offered: managers, projects and mail only. It ships sooner, but loses
advocate reading and notes attached to live panes.

### Alternatives rejected, and why
- **SpacetimeDB** (the owner asked). Rejected for v1 because:
  - Rex's Lua has no HTTP or WebSocket calls, only commands, so live updates cannot reach a
    manager directly.
  - Its server code cannot run `rex` commands, so a Bun helper would still be needed.
  - It would replace tRPC and Drizzle, and our generator would need a new module.
  - Its license is source-available, with one production instance allowed.
  - Reconsider if managers must run on several machines, or for a live dashboard. It fits
    those better than Buzz. Lua action names and arguments could stay the same.
- **Buzz** (github.com/block/buzz). Needs Postgres and Redis, plus S3-style storage for
  media. Its architecture document describes no way to wake an agent already sitting in a
  terminal, and waking is the hard part. `CLAIMED`: from its README and `ARCHITECTURE.md`.
- **TypeScriptToLua**. Cannot use ordinary npm packages, so the tRPC client, validation and
  storage would stay outside Lua anyway, and it adds a second toolchain. Reconsider only for
  logic that must run inside Rex, such as event handlers. `CLAIMED`: from its docs.
- **home-one Identity**. Badges last at most 24 hours, and a manager outlives many sessions.
  Worth copying: its split between a lasting role and a short-lived instance, and its display
  form `<project>/<role>@<version>#<instance>`. See `~/Projects/home-one/apps/identity/AGENTS.md`.

## 6. Dead Ends & Traps

- **Trap: pushing from an action fails across sessions.** Symptom:
  `stream is not attached to session session:…`. Cause: the action's connection is attached
  only to its own session. Fix that worked, from a Rex config file:

  ```lua
  rex.call("session.attach", { session_id = sid })
  rex.call("block.event", { session_id = sid, block_id = bid,
    event = { type = "paste", payload = { text = notice } } })
  rex.call("block.method", { session_id = sid, block_id = bid,
    method = "write", args = { data = "\r" } })
  ```

- **Trap: the online Rex docs are newer than the installed Rex.** The documented one-step
  `input` method does not exist in preview.23. Check with
  `rex api describe com.superlogical.terminal.<method>` before relying on any doc page.
- **Trap: `rex send` types text without pressing Enter.** Append `$'\r'`.
- **Trap: event handlers do not run from the Rex config file.** `rex.on` only works in a
  script started with `rex do`, so something must keep a listener running. The plan is for
  the Bun service to run it. `CLAIMED` by the Rex docs.
- **Trap: a push is typed input.** The agent cannot tell it from the person typing. Two rules
  follow, both `ASSUMED` and untested:
  - Push only when status is `idle` or `done`. Enter on a permission prompt could approve it.
  - A half-typed draft in the pane would mix with the notice.
- **Trap: a subagent inside the manager's own pane looks like the manager**, because the pane
  ID is inherited. Accepted for v1 under the honor system.
- **Trap: `.spec/` is gitignored** here as private planning, though older sprint files were
  force-added. The PRD will be local-only unless someone decides otherwise.
- **Trap: `.tmp/` is not gitignored.** The PRD workflow stages files in
  `.tmp/kb-prd-plan/managers-lounge/`, which will show as untracked in a public repo.
- **Conflict: an earlier manager design.** `~/Projects/brain/docs/MANAGER-NODE-PROTOCOL.md`
  (design only, 2026-08-14) says managers observe, never drive work, and never read
  terminals. Recommendation: keep the lounge neutral and let each manager's prompt decide.
  The owner was told and has not commented.
- **Conflict: advocate rules.** The current advocate skill and seat rules forbid sending
  anything. Advocate-to-advocate mail needs a small edit there, outside this package.

## 7. Blockers

Waiting on the owner for the three answers in §2. Nothing else blocks.

## 8. Map — Pointers, Not Payloads

| What | Where |
|---|---|
| PRD workflow | `~/.claude/skills/kb-prd-plan/SKILL.md`, then `references/create-workflow.md` |
| PRD templates | `~/.claude/skills/kb-prd-plan/references/templates-and-errors.md` |
| Scope-writing rules | `~/Projects/brain/docs/PRD-SCOPE.md` |
| Specialist launch rules | `~/Projects/brain/docs/PLANNER-HANDOFF-CONTRACT.md` |
| Project rules and JSON-RPC contract | `AGENTS.md` |
| How generation works | `docs/how-it-works.md`, `docs/building-modules.md` |
| Lua runner that calls the tool | `packages/rex-codegen/src/plugins/rex-lua/runners.ts:548` |
| Discarded caller context | `packages/rex-codegen/src/plugins/rex-lua/index.ts:245` |
| Advocate prompt (the source) | `~/Projects/home-one/lib/brain/skills/advocate/SKILL.md` |
| Advocate seat rules | `~/Projects/home-one/mods/chief-of-staff/AGENTS.md` |
| Rex docs | https://www.superlogical.com/rex/docs/automate/lua-scripts.md, `lua-events.md`, `customize/actions.md`, `reference/lua.md` |
| hc manual | `hc --skill` |
| SpacetimeDB self-hosting | https://spacetimedb.com/docs/how-to/deploy/self-hosting |

## 9. Environment & Bootstrap

**Install**: `bun install --frozen-lockfile` · **Lint**: `bun run lint` ·
**Typecheck**: `bun run typecheck` · **Test**: `bun run test`
None were run this session (`UNVERIFIED`); no code changed.

**Isolated Rex server for tests** — `VERIFIED` working:

```bash
S=$(mktemp -d); mkdir -p $S/run $S/cfg/rex $S/state; chmod 700 $S/run
t(){ env -u HC_TERMINAL_ID XDG_RUNTIME_DIR=$S/run XDG_CONFIG_HOME=$S/cfg \
     XDG_STATE_HOME=$S/state REX_AUTOSTART=0 rex "$@"; }
t server start --state-dir $S/state --config $S/cfg/rex/init.lua --restore=false
# put rex.action{...} in $S/cfg/rex/init.lua, then: t config reload
t server stop
```

Constraints:
- Specialists must be started with the workflow's own launcher in `hc` terminals, not as
  sub-sessions of your harness.
- Use they/them for the owner and other people.

## 10. Evidence Appendix

```text
$ date -Iseconds                       2026-12-26T22:25:54+00:00
$ git rev-parse --short HEAD           679d979
$ git branch --show-current            main
$ git status --porcelain=v1            (empty, before this file was written)
$ git diff --stat; git diff --cached --stat   (empty)
$ git stash list                       (empty)
$ git worktree list                    /home/home-one/Projects/clever-girl  679d979 [main]
$ git rev-list --left-right --count origin/main...HEAD    0  0
$ git log --oneline -15
679d979 fix(action-network-client-generator): typecheck under older @types/bun
391f07f release(action-network-client-generator): 0.4.0
7fbb69c chore(prd-state): imp-abstraction-translation-layer-rust-1796225683 completed (gate)
8792077 plan(sprint): enroll the legacy sprint in the integration schedule
8d0220e fix(rex-codegen): resolve a bare tool command with PATH in readTool
5b05301 plan(ask-59): publish revise from open-rpc-planner
dad7399 docs(clean-code-plan): log the red-hat fix-delta cleanup
aa7fc9f merge(clean-code-plan/U1): Comment and dead-clause tidy
e4c790e test(U1): pin the document refusals and drop the dead empty-string clause
89ddae7 docs(U1): correct the tRPC input-unwrap comment
002d8ec chore(state): record the red-hat fix landings and completions
a6b62ff task(FIX-RH-GATE): record approved handoff and completion
1f5807d Merge commit '6f28789…' into improvement/imp-abstraction-translation-layer-rust-…
ffff268 task(FIX-RH-ORACLES): record approved handoff and completion
fa2ee48 Merge commit '3c4d11e…' into improvement/imp-abstraction-translation-layer-rust-…
$ gh repo view hackerpug-ai/clever-girl --json visibility    PUBLIC
$ rex whoami    pid 3857262, started 2026-12-26T19:32:03Z, version 0.1.0-preview.23
$ rex ls --json                        {"sessions": []}
$ herdr status                         server: not running
$ hc --version                         hc 0.1.21
```

Rex test output (block IDs shortened):

```text
rex do lounge_whoami, from pane A           {"block":"block:…c9da-75cc…","where":"HUB",…}
same, from a child process of pane A        {"block":"block:…c9da-75cc…","where":"HUB",…}
rex -S <hub> do lounge_whoami, device pane  {"key":"fromdev","origin":"api","where":"HUB"}
push from an action, not attached           Error: stream is not attached to session session:…
push from an action, attached first         {"ok":"attach"}
listener script                             EVENT block:…ba32-7e72… state=working
                                            EVENT block:…ba32-7e72… state=idle
real agent, pushed notice                   ● PELICAN-7421      elapsed ms: 4647
agent status before / after                 idle / done
```

SpacetimeDB license, read from the repo's `LICENSE.txt` for version 2.19.1: Business Source
License 1.1, "no more than one SpacetimeDB instance in production", not for a "Database
Service"; changes to AGPL v3 with a linking exception on 2031-12-17.

## 11. The Owner's Words

These existed only in the chat. Spelling is as typed.

### Original brief

> OBJECTIVE: organize multiple projects by creating tools that allow agents to keep track of the projects they are managing (usally managing orchastrators for each project). Allow this to be in a flexable and durable way
> I'd like to setup a new clever-girl package that's called managers-lounge with the following requirements:
> - system is able to register managers via trpc function call
> - each function becomes an bun trpc -> lua translated call (see rex-codegen)
> - each manager is registered a uuid, unique key, name (optional)
> - a manager can be assigned to 1:N projects
> - a project should have a uuid, multiplexer: rex, herdr, address: the uuid on the multiplexer it can find the project
> -- herdr: space and tabs/panes there in
> -- rex: session, tabs, pane
> -- each project entity should capture the relevent metadata about the process so the manager can manage operations there. We should also allow flexible space for the manager to record metadata about what's going on in that project and on each session/space/tab/pane
> - there are two types of roles for registered agents: managers, advocates
> -- managers:
> --- can send messages between each other to coordinate
> --- can only see project ids for their own projects, that way other managers can't butt in on their projecects
> --- can search for projects by name, keyword, manager key or id and will get manager messaging identifiers in return (not underlying multiplexer identifiers ... no go arounds)
> -- advocates:
> --- have access to all multiplexer processes
> --- can read anything
> --- can say NOTHING
> --- do not show up in manager searches
> --- can not receive messages from managers or implementation/review or any agent BUT another advocate
> --- CAN message another advocate
> --- IMPORTANT: based prompt and abilitys based on "advocate" system prompt as defined in chief of staff /home/home-one/Projects/home-one/mods/chief-of-staff
>
> technical decisions
> - use bun, trpc for interfaces
> - use drizzle for database orm maintance and sqlite for storage. SQlite should just be within the service on the machine its installed
> - it should uspport both rex and herdr multiplexers as far as cross session reading identification
>   https://www.superlogical.com/rex/docs/what-is-rex
>   https://herdr.dev/tui/docs/
> - manager agents are external agents from this system ... this system just exposes lua generated tools designated managers can use (ex register, list, message, search etc).
>
> Assumptions
> - for mvp we aren't going to make this bullet proof, meaning a bad actor could lookup another agent and assume it but we will rely on prompting and the honor system that an agent will follow instructions to keep them from cheating. We are just going for utility at first and will harden later. Non manager will be kept from cheating by ignorance and the fact that they are not focusd on this. Because of this a new agent session could search for the manager profile and pick up the manager shift or "assume' the role of the dead manager.
>
> QUESTIONS:
> do we leverage buzz to speed up agent messaging: https://github.com/block/buzz
> do we integrate with our identity system? probably not because this is independent from home one ... maybe we add a way to plugin a custom identity system and use identifiers that abide by a shape/standard (see our identity system). Try and consider how to make this as modular and adaptable/standard in our system
>
> AGENTS:
> ensure we utilize our bun, trpc, lua agents and any other agents we have registered on agent-content mcp
>
> consider the tradeoffs between using tslua https://typescripttolua.github.io/docs/external-code and our code generators

### Later messages, in order

> before writing our prd pitch a scope with tradeoffs

> we can presume lua/rex are going to be the primary consumers of this... a manager is a rex pane and operates /coordinates via w its api via lua. That being said a rex process could possibly invoke a hc or rex subprocess.
>
> question
> what if we used spacetime db instead of mysql?
> https://spacetimedb.com/docs/how-to/deploy/self-hosting

(I read "mysql" as SQLite and said so; the owner did not correct it.)

> Question responses:
> 1. yes i meant hc and rex
> 2. one machine is enough... ideally you are running it via rex server that has its actions exposed to its child devices
> 3. what are the push and pull capabilities of rex. I know lua is a tool agents use in rex ... but can lua processes "push" to an agent?
> 4. why not

(The numbers match the first pitch's questions: which Herdr, one machine, may the lounge type
a notice into a manager's terminal, may advocates read managers' mail. Question 3 was
answered with the tests in §3; the owner has not explicitly approved typed notices.)

> can lua commands be called? and communicate to the underlying agent?

> document all of these findings and thought so far in a /handoff
