# Contributing to clever-girl

clever-girl is a Bun workspace of Rex packages. Each package lives under `packages/`, is named under
the `@hackerpug-ai` scope, and produces actions or supporting code for a Rex action network. The
existing generator reads a tRPC v11 router (the default) or, as an alternative, an OpenAPI app
built with `@hono/zod-openapi`.

## Add a Rex package

1. Create the package directory and its `package.json`.

   ```sh
   mkdir -p packages/my-package/src packages/my-package/test
   ```

   Use the existing package as the template: copy `packages/action-network-client-generator/package.json`
   and `packages/action-network-client-generator/tsconfig.json`, then change `name`, `description`,
   `exports` and `bin`. Keep the following:

   - `"name": "@hackerpug-ai/my-package"`
   - `"license": "MIT"`
   - `"type": "module"`
   - `"scripts": { "typecheck": "tsc --noEmit", "test": "bun test" }`

2. Add the package path to the root `package.json`:

   ```json
   "workspaces": ["packages/action-network-client-generator", "packages/my-package"]
   ```

3. Put implementation in `src/` and tests in `test/*.test.ts`. Export the public surface from
   `src/index.ts`, and keep modules free of relative imports that leave the package.

4. If the package emits Rex actions, follow the generator's conventions:

   - tRPC through its fetch adapter is the default interface. OpenAPI through
     `@hono/zod-openapi` is the alternative.
   - Lua output is deterministic, is valid Lua 5.1, and uses `\ddd` byte escapes for non-ASCII text.
   - Actions call a compiled program with the service UUID and the operation name, pass arguments
     as JSON on stdin, and return the service's reply as text.
   - Credentials are named by environment variable. Never commit a token, and never bake a literal
     credential into generated output.
   - A failed call is an error, never a made-up success. Tests make their tokens at run time and
     talk to real loopback services.

5. Run the checks from the repository root.

   ```sh
   bun install --frozen-lockfile
   bun run typecheck
   bun run lint
   bun run test
   ```

   | Command | What it runs |
   | --- | --- |
   | `bun run typecheck` | `tsc --noEmit` in every workspace package |
   | `bun run lint` | `biome check .` with the root `biome.json` |
   | `bun run test` | `bun test` in every workspace package |

   The test suite compiles Bun programs and starts loopback tRPC and OpenAPI services. It checks
   generated Lua with `luac` and runs actions through `rex`, so install Lua 5.1 (`luac`) and Rex
   locally to run the full suite.

6. Commit the package, its tests and the root `package.json` change together. Do not commit
   credentials, generated binaries or anything under `.kb-run-sprint/`.
