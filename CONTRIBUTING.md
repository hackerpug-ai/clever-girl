# Contributing to clever-girl

## Repository layout

This is a two-package TypeScript workspace managed by Bun.

| Directory | Responsibility |
| --- | --- |
| `packages/rex-codegen` | Load typed interfaces, normalize them, and generate Rex Lua 5.1. |
| `packages/action-network-client-generator` | Translate OpenAPI and tRPC contracts into OpenRPC and emit the network clients Rex calls. |

Each workspace has `src/`, `test/`, and `package.json`. Shared lint rules and
contract fixtures live in `openrpc/`. See [How it works](docs/how-it-works.md)
for the data flow and [Build a module](docs/building-modules.md) for the protocol.

## Toolchain and prerequisites

Use Bun 1.4.2. The workspace installs Biome 2.6.9, TypeScript 7.0.2, and OpenRPC
Linter 0.0.30 from the lockfile. Use Python 3 for the counter example and its
documentation test. The workflow check uses `jq` and Go `yq`.

For the live suite, install Rex 1.0.1 and Lua 5.1, mise with usage 7.5.0,
Just 1.59.0, and Wrangler. Make the local Home One checkout available as described
by the [live test harness](packages/rex-codegen/test/helpers.ts). The suite uses a
disposable clone and starts local Workers, D1, R2, and an isolated Rex server.

## Verification gates

Run these commands from the repository root.

```sh
bun install --frozen-lockfile
bun run lint
bun run typecheck
bun run test
bash scripts/check-workflows.sh
```

`bun run test` runs each package's suite, including OpenRPC validation and linting,
the emitted-CLI conformance checks, and the runnable Python walkthrough. When a
dependency changes, update and commit `bun.lock` before running the frozen install.

Run the live receipt from the same root with the live tools available.

```sh
REQUIRE_REX=1 REQUIRE_HOME_ONE=1 bun test
```

Retain the test summary, the `TIMING` lines for generate and check, and the
observations from the isolated Rex and local services.

## Extend the generator

- **Loader**. Implement `SpecLoader` in rex-codegen and register it on the registry
  passed to `createGenerator`. Validate the source format and normalize it to the
  existing interface model. Test with a real source and executable.
- **Plugin**. Implement `OutputPlugin` and register it by name. Select it in
  `generates.plugins`. Return deterministic content and test the combined output.
- **Module**. Implement `clever-girl-module/v1` in an executable of your choice.
  Configure it as a `module` input and publish its OpenRPC and discovery contract.
  Follow the [module checklist](docs/building-modules.md#conformance-checklist).

## Security and repository invariants

Keep service-specific behavior out of the generator and shared network runtime.
Use config references for credentials and keep secret values out of committed
contracts, generated artifacts, and diagnostics. Run integration tests with real
executables and isolated services. Keep temporary output and local credentials
outside commits.
