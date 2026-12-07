# @hackerpug-ai/action-network-client-generator

Generate a compiled Bun network client and a deterministic Lua 5.1 file of Rex actions from a
tRPC v11 router. An app built with `@hono/zod-openapi` is supported as an alternative interface.

The generator reads the contract at build time, so the operation list is fixed in the generated
program. At call time the program resolves the destination URL and credentials, validates input and
output with Zod when the operation's schemas can be rebuilt from the embedded JSON Schema, and prints
the service's reply as JSON. See [the limits of the compiled
program](docs/interfaces.md#limits-of-the-compiled-program) for the cases where a schema is left
unconstrained and not validated.

## Install

The package is not published to npm. Use it from a checkout of
[clever-girl](https://github.com/hackerpug-ai/clever-girl):

```sh
git clone https://github.com/hackerpug-ai/clever-girl.git
cd clever-girl
bun install --frozen-lockfile
cd packages/action-network-client-generator
```

All commands after installation run from `packages/action-network-client-generator`.

The package declares these peer dependencies:

| Package | Version | Needed for |
| --- | --- | --- |
| `zod` | `^4.0.0` | every interface |
| `@hono/zod-openapi` | `^1.6.0` | the OpenAPI interface only |
| `hono` | `^4.10.0` | the OpenAPI interface only |

`@trpc/server` `^11.0.0` is a regular dependency.

## Quickstart

This tutorial creates a tRPC router with one query, a configuration file, and a bundled client.
It starts the router on `127.0.0.1:3210`, calls the generated program for the `greet` operation,
and stops the router. The `call` command prints the service's reply.

The first two commands clear and recreate the `.quickstart` directory that this tutorial uses.
Every file the tutorial writes stays inside that directory. The example service listens on port
3210; stop any process that already uses that port before you start.

```sh
rm -rf .quickstart
mkdir -p .quickstart
cat > .quickstart/router.ts <<'TS'
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { initTRPC } from "@trpc/server";
import { z } from "zod";

const t = initTRPC.create({ isDev: false });

export const router = t.router({
  greet: t.procedure
    .input(z.object({ name: z.string() }))
    .output(z.object({ greeting: z.string() }))
    .query(({ input }) => ({ greeting: `Hello, ${input.name}!` })),
});

if (import.meta.main) {
  Bun.serve({
    hostname: "127.0.0.1",
    port: 3210,
    fetch: (request) => fetchRequestHandler({ endpoint: "/trpc", req: request, router }),
  });
  console.log("Example tRPC service listening on http://127.0.0.1:3210/trpc");
}
TS
cat > .quickstart/config.ts <<'TS'
export default {
  mode: "bundled",
  url: "http://127.0.0.1:3210/trpc",
  allowLoopbackHttp: true,
  services: [
    {
      uuid: "0b7f3a52-8c1d-4f6e-9a2b-3c4d5e6f7a8b",
      name: "example",
      module: "./router.ts",
    },
  ],
};
TS
bun src/cli.ts generate --config .quickstart/config.ts --out-dir .quickstart/dist
bun .quickstart/router.ts > .quickstart/server.log 2>&1 &
echo $! > .quickstart/server.pid
for _ in $(seq 1 50); do
  if grep -q "Example tRPC service listening" .quickstart/server.log; then break; fi
  sleep 0.1
done
printf '{"name":"Ada"}\n' | ./.quickstart/dist/bin/action-network-client call 0b7f3a52-8c1d-4f6e-9a2b-3c4d5e6f7a8b greet
kill "$(cat .quickstart/server.pid)"
```

The generate command prints the paths it wrote as JSON. The compiled program is
`.quickstart/dist/bin/action-network-client`, and the Rex actions are
`.quickstart/dist/lua/actions.lua`. The call prints:

```json
{"greeting":"Hello, Ada!"}
```

The router module starts its server only when Bun runs the module directly. The generator imports
the same module to read the router, so the `import.meta.main` guard keeps the build side free of a
listening server.

## Programs: bundled or one per service

`mode` decides how many programs the generator compiles.

| Mode | Programs | Default program name |
| --- | --- | --- |
| `bundled` | one program for every declared service | `action-network-client` |
| `unbundled` | one program for each service | `action-network-client-` plus the service `name`, or the first 8 characters of its UUID |

Set `binaryName` to replace the base name. In unbundled mode a service's own `binaryName` replaces
its generated name.

Each program selects a service by UUID. Run it with the uuid and the operation name, and pass the
operation's arguments as JSON on stdin. The quickstart stops its example service, so start the
service again before you call the program a second time:

```sh
bun .quickstart/router.ts > .quickstart/server.log 2>&1 &
echo $! > .quickstart/server.pid
for _ in $(seq 1 50); do
  if grep -q "Example tRPC service listening" .quickstart/server.log; then break; fi
  sleep 0.1
done
printf '{"name":"Ada"}\n' | ./.quickstart/dist/bin/action-network-client call 0b7f3a52-8c1d-4f6e-9a2b-3c4d5e6f7a8b greet
kill "$(cat .quickstart/server.pid)"
```

The program prints the service's reply as JSON on stdout and exits `0`. When it reports an error, it
exits `1`, and its last line on stderr is one JSON error object. If the process itself fails, for
example because the reader closes stdout before the whole reply is written, stderr may contain no
JSON. The `call` word is optional.

`actions.lua` declares one Rex action for every operation. Each action runs the program for its
service with the same arguments, so the Lua file and the program must stay together.

## Rex modules

The `module` command and the `buildRexModule` API build one Kamino Rex module folder from one or
more service configuration files. Each configuration resolves its services' relative `module` paths
against its own directory.

```sh
bun src/cli.ts module \
  --name my-actions \
  --config services/alpha/config.ts \
  --config services/beta/config.ts \
  --out-dir libs/my-actions \
  --exclude alpha_internal \
  --reserve identity
```

A build writes exactly three files into `--out-dir`:

- `manifest.json`: `{"version": 1, "entry": "<name>.lua", "actions": [...]}` with `1` to `128`
  sorted action names (`^[a-z0-9_]{1,64}$`).
- `<name>.lua`: starts with `local MODULE_DIR = ...` and runs the bundled client through
  `rex.exec` using Kamino's Bun (`/usr/local/libexec/kamino-bun/bun` by default, overrideable with
  `--bun`), `--no-install`, `cwd = "/"`, `clear_env = true`, and
  `BUN_RUNTIME_TRANSPILER_CACHE_PATH = "0"`. The helper's environment is otherwise empty; pass
  `--forward-env <NAME>` to forward one Rex variable that a target's config references, read when
  an action runs. A forwarded value reaches every action of that target, so never forward a
  per-agent badge (such as `AGENT_TOKEN`) from a shared server environment. See
  [docs/configuration.md](docs/configuration.md#forwarding-environment-variables).
- `<name>.js`: one self-contained minified Bun bundle serving every configured service (minus any
  `--exclude` operations), answering `--version` / `-v` with
  `{"name":"<name>","schemaVersion":1}`.

Pass `--check` to build in memory and verify that the module folder matches byte for byte with no
extra `.lua`, `.js`, `.mjs` or `.json` files. Programmatic callers can import `buildRexModule` from
`@hackerpug-ai/action-network-client-generator`. See
[docs/configuration.md](docs/configuration.md#generating-a-rex-module) for all flags, size caps
(`524288` bytes per file, `786432` bytes combined) and refusals.

## Addresses

Every service needs an absolute URL. The generator accepts `https://` URLs, and `http://` URLs on
loopback hosts (`127.0.0.1`, `localhost`, `::1`) only when the configuration opts in with
`allowLoopbackHttp: true`. A URL may contain a path prefix, but no credentials, query string or
fragment, and its path must not contain dot segments.

A URL can be written as a literal string, as `{ value: "https://..." }`, or as `{ ref: "VAR_NAME" }`.
A reference is resolved from the environment immediately before each call, so one build can point
at different deployments. See [docs/configuration.md](docs/configuration.md) for the full URL rules.

## Credentials and headers

Bearer credentials are configured with `auth`:

```ts
export default {
  mode: "bundled",
  url: "https://api.example.com/trpc",
  auth: { ref: "EXAMPLE_SERVICE_TOKEN" },
  services: [{ uuid: "0b7f3a52-8c1d-4f6e-9a2b-3c4d5e6f7a8b", module: "./router.ts" }],
};
```

- `{ ref: "EXAMPLE_SERVICE_TOKEN" }` reads the value from the environment when a call starts and
  sends `Authorization: Bearer <value>`. The build records only the variable name, so the credential
  is never written into the generated entry file or the compiled program. A missing or empty
  variable refuses the call with `missing_env_var`; no request is sent.
- `{ value: "..." }` is a literal credential. Builds refuse it with `inline_auth_forbidden` unless
  the configuration also sets `allowInlineAuthValues: true`. The guard exists because the generator
  writes a literal into the generated entry file and the compiled program; a committed
  configuration or a shared build artifact would then carry the credential. Keep literals out of
  committed configurations; name the environment variable instead.
- `auth: null` on a service opts that service out of the shared top-level `auth`.
- `operationAuth` overrides `auth` for one operation, by the operation's own name. `null` removes
  the header for that operation.

`Authorization` is reserved. It cannot be written under `headers`, because the runtime resolver
owns that header; a configuration that lists it is refused with `authorization_header_forbidden`.

Other headers use the same `{ value }` or `{ ref }` forms. A header reference can set
`optional: true` to send nothing when the variable is unset:

```ts
headers: {
  "X-Tenant": { ref: "EXAMPLE_TENANT", optional: true },
  "X-Client-Version": { value: "2026-11" },
},
```

Per-service headers override top-level headers with the same name, compared without case. See
[docs/configuration.md](docs/configuration.md) for the header rules and every refusal.

## Interfaces

tRPC through its fetch adapter is the default interface. Set `interface: "trpc"` or leave it out,
and point `module` at the file that exports the router. The generator reads the router's procedures,
their input and output schemas, and their metadata.

`interface: "openapi"` is the alternative. It reads an `OpenAPIHono` app through the app's own
OpenAPI document. See [docs/interfaces.md](docs/interfaces.md) for how each interface is read and
called, and for the limits of the compiled program.

## Use as a rex-codegen module

`@hackerpug-ai/action-network-client-generator` also acts as an external `clever-girl-module/v1`
module for `@hackerpug-ai/rex-codegen` via the `module-run` subcommand:

```sh
action-network-client-generator module-run
```

- Reads one closed `clever-girl-module/v1` JSON request from `stdin` and writes one JSON response
  line containing `services[]` (`service_id`, `openrpc_path`, `command`, `argv_prefix`,
  `env_ref_groups`, and `watch_paths`) and `drifted_files` to `stdout`.
- Translates OpenAPI 3.0/3.1 (`@hono/zod-openapi`, `@trpc/openapi`) documents and tRPC v11 routers
  into OpenRPC 1.4.1 contracts (also available standalone via `emit-openrpc`).
- Emits self-contained, executable (`0755`) JSON-RPC 2.0 CLIs in `unbundled` (`argv_prefix = []`)
  or `bundled` (`argv_prefix = [service_id]`) packaging. Compiled binaries (`bun build --compile`
  with `--no-compile-autoload-dotenv --no-compile-autoload-bunfig`) are built only when both
  `release: true` and `compile: true` are set; `mode: "check"` writes nothing and reports drift.
- Rejects inline secret literals in `module_config`: credentials and headers must use `{ env }`,
  `{ file_env }` (owner-only `0600` regular file), or `{ file_env, env }`, and post-2xx file
  lifecycle behavior is expressed declaratively via `after_success` hooks
  (`write_file_from_field` with mode `"0600"`, and `remove_file`).
- Legacy `buildClient` and `runtime-cli` remain supported for existing callers; direct Lua
  generation in `lua-generator.ts` is `@deprecated` in favor of `@hackerpug-ai/rex-codegen`.

## Reference

- [docs/configuration.md](docs/configuration.md): every configuration field, its default, the CLI
  flags, and every refusal code.
- [docs/interfaces.md](docs/interfaces.md): tRPC and OpenAPI request shapes, naming, and limits.
- [Repository README](../../README.md): the other packages and the repository layout.
- [CONTRIBUTING.md](../../CONTRIBUTING.md): the repository layout, toolchain, checks to run, and
  how to extend the generator.
