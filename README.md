# clever-girl

clever-girl is a repository of Rex packages. Rex is the action runtime that loads a Lua 5.1 action
file and runs the actions it declares. Each package here builds a piece of a Rex action network:
the actions themselves and the program that serves them.

The repository is a Bun workspace. Package sources live under `packages/`, and each package has
its own `src/`, `test/` and `package.json`.

## Packages

| Package | Path | What it does |
| --- | --- | --- |
| `@hackerpug-ai/action-network-client-generator` | `packages/action-network-client-generator` | Reads a tRPC v11 router through its fetch adapter (the default) or, as an alternative, an OpenAPI app built with `@hono/zod-openapi`. Writes a compiled Bun client and a deterministic Lua file of Rex actions. |

Start with the [generator README](packages/action-network-client-generator/README.md) to install it
and run the quickstart. Read [CONTRIBUTING.md](CONTRIBUTING.md) to add a package.

## Requirements

- Bun 1.4 or newer.
- Rex, to load and run the generated Lua actions.

## License

MIT. See [LICENSE](LICENSE).
