# action-network-client-generator source

Package layout and project rules: [docs/code-quality/profile.md](../../../docs/code-quality/profile.md).

## Local homes

- **`json-schema.ts`** owns the compiled program's Zod <-> JSON Schema round trip:
  `toProgramJsonSchema` serializes operation schemas (stripping `$schema` and sorting keys) for
  both the embedded program spec (`builder.ts`) and Lua action arguments (`lua-generator.ts`), and
  `fromProgramJsonSchema` reconstructs Zod validators at program startup (`runtime-cli.ts`),
  falling back to `z.unknown()` when a schema cannot be converted.
- `client.ts` (`toInputJsonSchema` for `fromLua` empty-table repair) and `openapi.ts`
  (`prepareSchema` for OpenAPI 3.x documents) have different semantics and keep their own calls.

## Review rules

- **One home for program schema round trip.** Refuse any `z.toJSONSchema` or `z.fromJSONSchema`
  call outside `json-schema.ts` for compiled-program specs or Lua action arguments, or any second
  copy of `$schema` stripping or runtime JSON-Schema-to-Zod fallback (the existing `fromLua`
  lookup in `client.ts` and OpenAPI reader in `openapi.ts` are separate). Why: the compiled
  program embeds JSON Schema at build time and rebuilds Zod validators at startup
  (`packages/action-network-client-generator/docs/interfaces.md`); splitting or duplicating the
  round trip lets build-time embedding and runtime validation drift apart, and previously forced
  `builder.ts` to borrow `lua-generator.ts` through a synthetic operation. Check:
  `rg -n "toJSONSchema|fromJSONSchema|stripJsonSchemaMeta" packages/action-network-client-generator/src/`
  and `cd packages/action-network-client-generator && bun test test/builder.characterization.test.ts test/openapi-fixture.test.ts`.
