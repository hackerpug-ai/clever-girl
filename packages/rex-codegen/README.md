# @hackerpug-ai/rex-codegen

Generate deterministic Lua 5.1 actions for Rex from OpenRPC 1.4.x contracts,
self-describing JSON-RPC executables, typed direct commands, and external modules.

| Source | Configure |
| --- | --- |
| OpenRPC file or self-describing executable | `openrpc` or `openrpc-discover` |
| External module | `module`. The [network module](../action-network-client-generator) translates OpenAPI and tRPC contracts. |
| Typed argv command | `usage` for a usage specification or `just` for recipes. |

From a checkout, invoke `bun packages/rex-codegen/src/cli.ts generate` with a
`rex-codegen.toml` in the project directory, or use `--config` to point to it.
Use `--check` to report drift and `--watch` during development.

- [How it works](../../docs/how-it-works.md) covers inputs, Lua output presets, and each run mode.
- [Build a module](../../docs/building-modules.md) includes the full runnable Python example and the conformance command.
- [Contributing](../../CONTRIBUTING.md) lists the toolchain and verification commands.
