<p align="center">
  <img src="assets/mark.svg" alt="" width="128" height="128">
</p>

<h1 align="center">clever-girl</h1>

<p align="center">
  Add-on packages for <a href="https://www.superlogical.com/">Rex</a>.
</p>

<p align="center">
  <a href="#packages">Packages</a> ·
  <a href="packages/action-network-client-generator/README.md#quickstart">Quickstart</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

Each package makes Rex, the terminal multiplexer from Superlogical, more capable. The first one
turns your API into actions that Rex can run.

## Packages

| Package | What it does |
| --- | --- |
| [`@hackerpug-ai/action-network-client-generator`](packages/action-network-client-generator) | Generates a Lua 5.1 file of Rex actions, and the compiled Bun program those actions call. It reads an exported tRPC v11 router (the default) or an OpenAPI app built with `@hono/zod-openapi`. A tRPC service must serve that router through tRPC's fetch adapter. |

Start with the [generator README](packages/action-network-client-generator/README.md) to install it
and run the quickstart.

## Requirements

- Bun 1.4 or newer.
- Rex, to load and run the generated Lua actions.

## Contributing

The repository is a Bun workspace. Each package lives under `packages/` and has its own `src/`,
`test/` and `package.json`. Read [CONTRIBUTING.md](CONTRIBUTING.md) to add a package.

## License

MIT. See [LICENSE](LICENSE).

clever-girl is an independent project. Superlogical makes Rex. It does not make or endorse
clever-girl.
