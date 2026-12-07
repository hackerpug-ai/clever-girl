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
- **`shared.ts`** owns small pure helpers shared across `src/` modules: `isPlainObject`
  (used by `config.ts`, `client.ts`, `openapi.ts`, `from-lua.ts`, `network-module.ts`,
  `openrpc-emitter.ts`, and `trpc-openapi.ts`) and `formatFieldPath`
  (shared by config refusals in `config.ts` and validation issues in `client.ts`).
- `jsonrpc-cli.ts` keeps its own private `isPlainObject` on purpose: `network-module.ts`
  inlines `jsonrpc-cli.ts` verbatim into emitted standalone CLIs (`runtime_import: "inline"`),
  so `jsonrpc-cli.ts` imports only `node:*` built-ins and never `./shared.ts`.
- **`destination-url.ts`** owns destination URL parsing, canonicalization, size cap, and loopback transport rules (split from `config.ts`).
- **`client-transport.ts`** owns HTTP `fetch`, timeout, redirect refusal, bounded reply reading, and lost-reply classification (split from `client.ts`).
- **`rex-action-name.ts`** owns Rex action-name normalization (`actionNameSegment`, `MAX_ACTION_SEGMENT_LENGTH`) and pattern validation (`isRexActionName`) for both readers (`trpc.ts`, `openapi.ts`), `lua-generator.ts`, and `rex-module.ts` (its module action-name check); `trpc.ts` re-exports `actionNameSegment` for `./trpc` and `index.ts` without owning the rule.
- **`rex-module.ts`** owns the Kamino Rex module contract (`REX_MODULE_NAME`, `REX_MODULE_ENTRY`, `REX_MODULE_MAX_ACTIONS`, `REX_FILE_MAX_BYTES`, `REX_FOLDER_MAX_BYTES`, `REX_MODULE_MANIFEST`, `DEFAULT_KAMINO_BUN_PATH`) and `findExtraManagedModuleFiles`, the one managed-file listing used by both `buildRexModule`'s write and `cli.ts module --check`.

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
- **One home for shared plain-object and field-path helpers.** Refuse a private copy of
  `isPlainObject`, `formatFieldPath`, or `formatIssuePath` anywhere in
  `packages/action-network-client-generator/src/` outside `shared.ts` (the sole intentional
  exception is `jsonrpc-cli.ts`, which `network-module.ts` inlines verbatim into standalone
  emitted CLIs and therefore imports only `node:*` built-ins). Why: config refusals and
  client validation issues share the field-path format (project rule P-1 in
  `docs/code-quality/profile.md`), and seven `src/` modules rely on the same plain-object guard;
  keeping one home prevents copies from drifting apart when either rule changes. Check:
  `rg -n "function (isPlainObject|formatFieldPath|formatIssuePath)\b" packages/action-network-client-generator/src/`
  (expect matches only in `packages/action-network-client-generator/src/shared.ts` and
  `packages/action-network-client-generator/src/jsonrpc-cli.ts`) and
  `cd packages/action-network-client-generator && bun test test/from-lua.characterization.test.ts test/openapi-reader.characterization.test.ts test/client-replies.characterization.test.ts test/config-validation.characterization.test.ts test/network-module.test.ts test/openrpc-emitter.test.ts`.
- **One home for Rex action-name rules.** Refuse a second copy of `actionNameSegment`,
  `isRexActionName`, or the `/^[a-z0-9]+(?:_[a-z0-9]+)*$/` pattern anywhere in
  `packages/action-network-client-generator/src/` outside `rex-action-name.ts`, or any import of
  `actionNameSegment` from `./trpc.ts` outside `index.ts`. Why: both contract readers and
  `lua-generator.ts` share Rex's action-name contract
  (`packages/action-network-client-generator/docs/interfaces.md`); duplicating the pattern lets
  reader and generator validation drift, and keeping the helper in `trpc.ts` couples `openapi.ts`
  and `lua-generator.ts` to the tRPC reader. Check:
  `rg -n "function (actionNameSegment|isRexActionName)\b|\[a-z0-9\]\+\(\?:_\[a-z0-9\]\+\)\*" packages/action-network-client-generator/src/*.ts`
  (expect matches only in `packages/action-network-client-generator/src/rex-action-name.ts`) and
  `cd packages/action-network-client-generator && bun test test/trpc-reader.characterization.test.ts test/lua-generator.characterization.test.ts`.
