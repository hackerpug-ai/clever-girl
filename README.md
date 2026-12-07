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

Generate Rex actions from typed commands and service contracts.

## Packages

| Package | What it does |
| --- | --- |
| [`@hackerpug-ai/rex-codegen`](packages/rex-codegen) | Generates deterministic Lua 5.1 actions from OpenRPC contracts, external modules, and typed command interfaces. |
| [`@hackerpug-ai/action-network-client-generator`](packages/action-network-client-generator) | Translates OpenAPI and tRPC services into OpenRPC and emits executable JSON-RPC network clients. Also provides the legacy standalone generator. |

See [How it works](docs/how-it-works.md) for the architecture or follow the
[Python module walkthrough](docs/building-modules.md#minimal-module-walkthrough).

## Requirements

- Bun 1.4 or newer.
- Rex, to load and run the generated Lua actions.

## Contributing

The repository is a Bun workspace. Each package lives under `packages/` and has its own `src/`,
`test/` and `package.json`. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the toolchain, verification
gates, and extension points.

## License

MIT. See [LICENSE](LICENSE).

clever-girl is an independent project. Superlogical makes Rex. It does not make or endorse
clever-girl.
