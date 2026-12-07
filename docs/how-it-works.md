# How Rex code generation works

Rex runs Lua actions. Each generated action validates its arguments, calls one executable
with `rex.exec(argv, opts)`, and returns that program's result. The generator runs on Bun
and emits deterministic Lua 5.1. The network module runs as a separate process and
translates service contracts into OpenRPC documents and executable clients.

## Two call styles

| Input | At generation | When Rex runs the action |
| --- | --- | --- |
| `openrpc`, `openrpc-discover`, or `module` | Read an OpenRPC file, invoke a CLI's `rpc.discover`, or run a module and read its returned OpenRPC paths. | Send one JSON-RPC request on stdin. Read the response and return the original result bytes as text. |
| `usage` or `just` | Read a typed command specification or a Just recipe listing. | Build argv using the command's argument rules and return the program's stdout. |

A loader normalizes the interface into a model. Selection controls which commands
appear as actions. Output plugins consume the model and selection. The default
`rex-lua` plugin renders the actions and shared runners.

## Configuration and run modes

Name the sources in `rex-codegen.toml` under `[inputs.<id>]`. Define outputs under
`[generates."<path>"]` with optional input lists, selection, preset options, and ordered
plugins. Relative configuration paths resolve against the configuration directory.

- `bun packages/rex-codegen/src/cli.ts generate` writes generated artifacts.
- `bun packages/rex-codegen/src/cli.ts --check` compares output bytes and reports drift
  without writing artifacts.
- `bun packages/rex-codegen/src/cli.ts --watch` keeps the process running and reruns
  affected inputs. Module `watch_paths` and the configuration's `[watch]` paths
  supply its dependencies.
- `--release` is available for generate and check. The network module compiles during
  release generation when its configuration enables `compile`. Ordinary generation
  and check avoid compilation.

Use `--config <path>` to select a different configuration.

## Packaging and presets

Network CLI packaging and Lua output placement are independent.

| Network CLI packaging | `near-source` Lua preset | `bundle` Lua preset |
| --- | --- | --- |
| Unbundled | Per-input Lua beside its source or client directory calls the selected service executable with no selector. | One Lua file contains actions targeting the individual executables. |
| Bundled | Per-input Lua calls the shared executable with the appropriate service selector. | One Lua file contains actions that route through selectors on the shared executable. |

The `near-source` default folder is `lua` and the default extension is
`.actions.lua`. The `bundle` target is the path in `generates`. It can include
an existing Lua configuration through `preset_config.base_lua`.

Development network CLIs use `#!/usr/bin/env bun`. Bun must be on the Rex
server's `PATH`, including when the server runs under launchd. For a release
binary, arrange its location with an install prefix or an explicit command strategy.

## Runtime safety

Generated Lua uses decimal byte escapes (`\ddd`) for non-ASCII, validates before
execution, and preserves raw JSON result fields, including null and empty arrays.
It reports structured, allowlisted error data according to the
[pinned error code table](building-modules.md#pinned-error-code-table).
A lost or untrustworthy result from a mutating call can be `unknown_outcome`
and is unsafe to retry automatically.
Configuration carries credential reference names. Credential values resolve in
the emitted runtime at call time.

## Worked examples

- [Build and run the Python counter](building-modules.md#minimal-module-walkthrough)
  to see generation, `--check`, JSON-RPC discovery, a write, and conformance.
- To expose a Just recipe, add an input with `loader = "just"`, `command = "just"`,
  and `path = "justfile"`. An output selected for that input exposes recipes from
  the typed dump as argv calls. The [Just fixture](../packages/rex-codegen/test/fixtures/justfile)
  includes recipes for a nonzero exit, a timeout, and a required positional with a pattern.
- The [end-to-end configuration](../packages/rex-codegen/test/fixtures/e2e.rex-codegen.toml)
  shows the live network modules and direct CLI inputs used in the receipt.

In the landed TASK-07 live receipt, the end-to-end configuration used 456 ms for
generate and 4078 ms for check. The local Home One configuration used 113 ms and
462 ms, respectively. Identity close returned HTTP 204 with zero post-close
refresh requests. The suite reported 168 passes and zero failures.

```text
TIMING config=e2e.rex-codegen.toml mode=generate elapsed_ms=456
TIMING config=e2e.rex-codegen.toml mode=--check elapsed_ms=4078
TIMING config=rex-codegen.toml mode=generate elapsed_ms=113
TIMING config=rex-codegen.toml mode=--check elapsed_ms=462
Ran 168 tests across 14 files. [1075.16s]
```
