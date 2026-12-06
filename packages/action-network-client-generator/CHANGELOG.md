# Changelog

## 0.3.0

### Added

- `--forward-env <NAME>` (repeatable) on the `module` command, and a `forwardEnv` option on
  `buildRexModule` and `GenerateLuaModuleOptions`. Each listed Rex environment variable reaches a
  target's helper only when that target's own configuration references it (a service's `url`,
  `auth` or `headers`, or an `operationAuth` entry for a kept operation). The value is read with
  `os.getenv` when an action runs. An unset variable is left out of the helper's environment, so the
  action answers `config_refused` as it does without the flag. `clear_env = true` and
  `BUN_RUNTIME_TRANSPILER_CACHE_PATH = "0"` stay in place.
- Refusal `invalid_forward_env` for a name that does not match `^[A-Z][A-Z0-9_]*$`, a name listed
  twice, the reserved names `PATH`, `HOME`, `TMPDIR`, `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`,
  `NO_PROXY`, `SSL_CERT_FILE` and `SSL_CERT_DIR` (they change proxying, trust or temporary
  files), names starting with `BUN_`, `NODE_`, `LD_` or `DYLD_`, and a name that no generated
  action's `url`, `headers` or `auth` reads (for example one whose only reader was excluded).
  Each message identifies the entry by its position (`--forward-env[2]`) and never echoes the
  value, so a mistyped credential cannot appear in a refusal.
- Internal: `resolveServiceAuthSource` in `config.ts` is exported so the generator applies the
  client's own per-operation auth rule. It is not part of the public `index.ts` API.

### Unchanged

- Without `--forward-env` the module's `<name>.lua`, `<name>.js` and `manifest.json`, and the
  `generate` command's Lua, stay byte-identical to 0.2.0 output.

## 0.2.0

### Added

- `action-network-client-generator module` CLI command and `buildRexModule` public API to generate
  one Kamino Rex module folder from one or more service configurations, each resolving its
  services' relative `module` paths against its own directory.
- Three deterministic module outputs built in memory before writing:
  - `manifest.json` (`{"version": 1, "entry": "<name>.lua", "actions": [...]}` with `1` to `128`
    sorted action names matching `^[a-z0-9_]{1,64}$`).
  - `<name>.lua` starting with `local MODULE_DIR = ...`, refusing load when `MODULE_DIR` is not a
    string, and calling `rex.exec` inside `run_action` with the configured Bun path (default
    `/usr/local/libexec/kamino-bun/bun`), `--no-install`, `cwd = "/"`, `clear_env = true`, and
    `env = { BUN_RUNTIME_TRANSPILER_CACHE_PATH = "0" }`.
  - `<name>.js`, a single self-contained minified Bun bundle with build-only service paths
    (`module`, `exportName`, `binaryName`) stripped, excluded operations omitted, and `--version` /
    `-v` returning `{"name":"<name>","schemaVersion":1}`.
- `--exclude`, `--reserve`, `--bun`, and `--check` (byte-for-byte drift and extra managed file
  detection without writing) flags for `module`.
- Fail-closed module refusals (writing nothing and never quoting credentials) for invalid module
  names, non-absolute `--bun` paths, inline credentials, duplicate service UUIDs across configs,
  duplicate or over-64-character action names, unknown `--exclude` names, `--reserve` conflicts,
  `0` or `> 128` actions, files over `524288` bytes, modules over `786432` bytes combined, and
  unexpected `.lua`, `.js`, `.mjs`, or `.json` files in the target folder.
- Optional `module` option on `generateLua` (`GenerateLuaModuleOptions`) and exported Kamino module
  constants (`DEFAULT_KAMINO_BUN_PATH`, `REX_MODULE_NAME`, `REX_MODULE_ENTRY`,
  `REX_MODULE_MANIFEST`, `REX_MODULE_MAX_ACTIONS`, `REX_FILE_MAX_BYTES`, `REX_FOLDER_MAX_BYTES`).

### Unchanged

- The `generate` command, `buildClient`, and `generateLua` without the `module` option did not
  change; existing compiled-binary and Lua outputs remain byte-for-byte identical.

## 0.1.0

- Initial release of `@hackerpug-ai/action-network-client-generator`.
