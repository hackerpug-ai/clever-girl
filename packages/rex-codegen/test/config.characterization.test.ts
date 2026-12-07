import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { readGeneratorConfig } from "../src/config.ts";
import { cleanupTempDir, makeShortTempDir } from "./helpers.ts";

const dirs: string[] = [];

afterEach(async () => {
  for (const dir of dirs.splice(0)) await cleanupTempDir(dir);
});

const VALID_INPUT = `[inputs.a]
loader = "openrpc"
path = "doc.json"
command = "./cli"
`;

const VALID_MODULE_INPUT = `[inputs.m]
loader = "module"
command = ["./mod", "--flag"]
`;

const VALID_OUTPUT = `[generates."out.lua"]
preset = "bundle"
`;

async function expectConfigRejection(toml: string, expectedSuffix: string) {
  const dir = await makeShortTempDir("cg-cfg-");
  dirs.push(dir);
  const file = join(dir, "rex-codegen.toml");
  await Bun.write(file, toml);
  try {
    await readGeneratorConfig(file);
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(`${file}: ${expectedSuffix}`);
    return;
  }
  throw new Error(
    `Expected ${file} to reject with ${JSON.stringify(expectedSuffix)}, but it parsed`,
  );
}

async function expectConfigValid(toml: string) {
  const dir = await makeShortTempDir("cg-cfg-");
  dirs.push(dir);
  const file = join(dir, "rex-codegen.toml");
  await Bun.write(file, toml);
  return readGeneratorConfig(file);
}

test("characterization: refuses missing files, invalid TOML, empty sections, unknown keys, and escapes JSON Pointers", async () => {
  const dir = await makeShortTempDir("cg-cfg-");
  dirs.push(dir);
  const missing = join(dir, "does-not-exist.toml");
  try {
    await readGeneratorConfig(missing);
    throw new Error("Expected missing config to reject");
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(`${missing}: could not read TOML`);
  }

  await expectConfigRejection("[inputs.a\nbad =", "could not read TOML");
  await expectConfigRejection(VALID_OUTPUT, "/inputs: invalid_type");
  await expectConfigRejection(VALID_INPUT, "/generates: invalid_type");
  await expectConfigRejection(`[inputs]\n${VALID_OUTPUT}`, "/inputs: custom");
  await expectConfigRejection(`${VALID_INPUT}[generates]\n`, "/generates: custom");
  await expectConfigRejection("[inputs]\n[generates]\n", "/inputs: custom; /generates: custom");
  await expectConfigRejection(
    `alpha = 1\nbeta = 2\n${VALID_INPUT}${VALID_OUTPUT}`,
    "/alpha: unknown key; /beta: unknown key",
  );

  for (const key of ["-bad", ".bad", "bad id", "a/b", ""]) {
    const escaped = key.replaceAll("~", "~0").replaceAll("/", "~1");
    await expectConfigRejection(
      `[inputs.${JSON.stringify(key)}]\nloader = "custom"\n${VALID_OUTPUT}`,
      `/inputs/${escaped}: invalid_key`,
    );
  }

  await expectConfigRejection(`${VALID_INPUT}[generates.""]\n`, "/generates/: invalid_key");
  for (const badOutput of ['"out\\n.lua"', '"out\\r.lua"', '"out\\u0000.lua"']) {
    const parsedKey = JSON.parse(badOutput) as string;
    await expectConfigRejection(
      `${VALID_INPUT}[generates.${badOutput}]\n`,
      `/generates/${parsedKey}: invalid_key`,
    );
  }

  // RFC 6901 escaping for "/" (~1) and "~" (~0) in unknown key paths.
  await expectConfigRejection(
    `${VALID_INPUT}[generates."a/b~c.lua"]\n"x/y~z" = true\n`,
    "/generates/a~1b~0c.lua/x~1y~0z: unknown key",
  );
});

test("characterization: refuses invalid urls, auth, operation_auth, and headers on inputs, module_config, and services", async () => {
  const scopes: ReadonlyArray<readonly [string, (body: string) => string]> = [
    ["/inputs/a", (body) => `${VALID_INPUT}${body}\n${VALID_OUTPUT}`],
    [
      "/inputs/m/module_config",
      (body) => `${VALID_MODULE_INPUT}[inputs.m.module_config]\n${body}\n${VALID_OUTPUT}`,
    ],
    [
      "/inputs/m/module_config/services/svc",
      (body) =>
        `${VALID_MODULE_INPUT}[inputs.m.module_config.services.svc]\n${body}\n${VALID_OUTPUT}`,
    ],
  ];

  for (const [prefix, build] of scopes) {
    for (const [badUrl, suffix] of [
      ['"ftp://example.com"', `${prefix}/url: custom`],
      ['"file:///etc/passwd"', `${prefix}/url: custom`],
      ['"not-a-url"', `${prefix}/url: custom`],
      ['"https://user:secret@example.com"', `${prefix}/url: custom`],
      ['"https://user@example.com"', `${prefix}/url: custom`],
      ['"https://:secret@example.com"', `${prefix}/url: custom`],
      ["{}", `${prefix}/url: invalid_union`],
      ['{ env = "bad-name" }', `${prefix}/url/env: invalid_format`],
      ['{ env = "1BAD" }', `${prefix}/url/env: invalid_format`],
      ['{ env = "API_URL", extra = true }', `${prefix}/url/extra: unknown key`],
    ] as const) {
      await expectConfigRejection(build(`url = ${badUrl}`), suffix);
    }

    await expectConfigRejection(build('auth = "literal"'), `${prefix}/auth: invalid_type`);
    await expectConfigRejection(build("auth = {}"), `${prefix}/auth: custom`);
    await expectConfigRejection(
      build('auth = { env = "bad-name" }'),
      `${prefix}/auth/env: invalid_format`,
    );
    await expectConfigRejection(
      build('auth = { file_env = "bad-file" }'),
      `${prefix}/auth/file_env: invalid_format`,
    );
    await expectConfigRejection(
      build('auth = { env = "TOKEN", optional = true }'),
      `${prefix}/auth/optional: unknown key`,
    );

    await expectConfigRejection(
      build("operation_auth.op = {}"),
      `${prefix}/operation_auth/op: custom`,
    );
    await expectConfigRejection(
      build('operation_auth.op = { env = "lower" }'),
      `${prefix}/operation_auth/op/env: invalid_format`,
    );
    await expectConfigRejection(
      build('operation_auth.op = { env = "TOK", extra = 1 }'),
      `${prefix}/operation_auth/op/extra: unknown key`,
    );

    await expectConfigRejection(build('headers."X-Test" = {}'), `${prefix}/headers/X-Test: custom`);
    await expectConfigRejection(
      build('headers."X-Test" = { env = "bad-name" }'),
      `${prefix}/headers/X-Test/env: invalid_format`,
    );
    await expectConfigRejection(
      build('headers."X-Test" = { file_env = "bad-file" }'),
      `${prefix}/headers/X-Test/file_env: invalid_format`,
    );
    await expectConfigRejection(
      build('headers."X-Test" = { env = "HDR", optional = "yes" }'),
      `${prefix}/headers/X-Test/optional: invalid_type`,
    );
    await expectConfigRejection(
      build('headers."X-Test" = { env = "HDR", value = "literal" }'),
      `${prefix}/headers/X-Test/value: unknown key`,
    );

    for (const reserved of ["authorization", "Authorization", "AUTHORIZATION"]) {
      await expectConfigRejection(
        build(`headers.${JSON.stringify(reserved)} = { env = "TOK" }`),
        `${prefix}/headers/${reserved}: custom`,
      );
    }
    await expectConfigRejection(
      build('headers."X-Api-Key" = { env = "KEY_A" }\nheaders."x-api-key" = { env = "KEY_B" }'),
      `${prefix}/headers/x-api-key: custom`,
    );
    for (const badHeader of ["X Bad", "X:Colon", "X/Slash", "", "X-É"]) {
      const escaped = badHeader.replaceAll("~", "~0").replaceAll("/", "~1");
      await expectConfigRejection(
        build(`headers.${JSON.stringify(badHeader)} = { env = "TOK" }`),
        `${prefix}/headers/${escaped}: custom`,
      );
    }
  }
});

test("characterization: refuses invalid input primitives, command_strategy, selection, and source", async () => {
  await expectConfigRejection(
    `${VALID_INPUT}typo = true\n${VALID_OUTPUT}`,
    "/inputs/a/typo: unknown key",
  );
  await expectConfigRejection(
    `[inputs.a]\nloader = "-bad"\n${VALID_OUTPUT}`,
    "/inputs/a/loader: invalid_format",
  );
  await expectConfigRejection(
    `[inputs.a]\nloader = "openrpc"\npath = ""\ncommand = "./cli"\n${VALID_OUTPUT}`,
    "/inputs/a/path: too_small; /inputs/a/path: invalid_format; /inputs/a/path: custom",
  );
  await expectConfigRejection(
    `[inputs.a]\nloader = "openrpc"\npath = "doc\\n.json"\ncommand = "./cli"\n${VALID_OUTPUT}`,
    "/inputs/a/path: invalid_format",
  );

  // command: scalar token vs argv tuple (first arg cannot start with "-", rest args may).
  await expectConfigValid(`${VALID_MODULE_INPUT}${VALID_OUTPUT}`);
  for (const [badCommand, expected] of [
    ['"-cli"', "/inputs/m/command: custom"],
    [
      '""',
      "/inputs/m/command: too_small; /inputs/m/command: invalid_format; /inputs/m/command: custom",
    ],
    ['"cli\\n"', "/inputs/m/command: invalid_format"],
    ["[]", "/inputs/m/command: invalid_union"],
    ['["-cli", "arg"]', "/inputs/m/command/0: custom"],
    ['["./cli", ""]', "/inputs/m/command/1: too_small; /inputs/m/command/1: invalid_format"],
    ['["./cli", "a\\nb"]', "/inputs/m/command/1: invalid_format"],
  ] as const) {
    await expectConfigRejection(
      `[inputs.m]\nloader = "module"\ncommand = ${badCommand}\n${VALID_OUTPUT}`,
      expected,
    );
  }

  await expectConfigRejection(
    `${VALID_INPUT}argv_prefix = ["one", "two"]\n${VALID_OUTPUT}`,
    "/inputs/a/argv_prefix: too_big",
  );
  await expectConfigRejection(
    `${VALID_INPUT}argv_prefix = ["-flag"]\n${VALID_OUTPUT}`,
    "/inputs/a/argv_prefix/0: custom",
  );
  await expectConfigRejection(
    `${VALID_INPUT}client_dir = ""\n${VALID_OUTPUT}`,
    "/inputs/a/client_dir: too_small; /inputs/a/client_dir: invalid_format",
  );
  await expectConfigRejection(
    `${VALID_INPUT}watch_paths = [""]\n${VALID_OUTPUT}`,
    "/inputs/a/watch_paths/0: too_small; /inputs/a/watch_paths/0: invalid_format",
  );
  await expectConfigRejection(
    `${VALID_INPUT}watch_paths = ["a\\nb"]\n${VALID_OUTPUT}`,
    "/inputs/a/watch_paths/0: invalid_format",
  );

  for (const [value, code] of [
    ["0", "too_small"],
    ["-1", "too_small"],
    ["1.5", "invalid_type"],
    ["2147483648", "too_big"],
    ['"100"', "invalid_type"],
  ] as const) {
    await expectConfigRejection(
      `${VALID_INPUT}timeout_ms = ${value}\n${VALID_OUTPUT}`,
      `/inputs/a/timeout_ms: ${code}`,
    );
  }

  await expectConfigRejection(
    `${VALID_INPUT}env_ref_groups = [[]]\n${VALID_OUTPUT}`,
    "/inputs/a/env_ref_groups/0: too_small",
  );
  await expectConfigRejection(
    `${VALID_INPUT}env_ref_groups = [["bad-env"]]\n${VALID_OUTPUT}`,
    "/inputs/a/env_ref_groups/0/0: invalid_format",
  );

  // command_strategy discriminated union.
  for (const [strategy, expected] of [
    ['{ kind = "magic" }', "/inputs/a/command_strategy/kind: invalid_union"],
    ['{ kind = "explicit" }', "/inputs/a/command_strategy/command: invalid_type"],
    ['{ kind = "explicit", command = "-bad" }', "/inputs/a/command_strategy/command: custom"],
    [
      '{ kind = "explicit", command = "cli", extra = 1 }',
      "/inputs/a/command_strategy/extra: unknown key",
    ],
    ['{ kind = "path-lookup", extra = 1 }', "/inputs/a/command_strategy/extra: unknown key"],
    ['{ kind = "relative-to-lua" }', "/inputs/a/command_strategy/relative_path: invalid_type"],
    [
      '{ kind = "relative-to-lua", relative_path = "" }',
      "/inputs/a/command_strategy/relative_path: too_small; /inputs/a/command_strategy/relative_path: invalid_format",
    ],
    [
      '{ kind = "relative-to-lua", relative_path = "./cli", extra = 1 }',
      "/inputs/a/command_strategy/extra: unknown key",
    ],
    ['{ kind = "install-prefix" }', "/inputs/a/command_strategy/prefix: invalid_type"],
    [
      '{ kind = "install-prefix", prefix = "" }',
      "/inputs/a/command_strategy/prefix: too_small; /inputs/a/command_strategy/prefix: invalid_format",
    ],
    [
      '{ kind = "install-prefix", prefix = "/usr/local", extra = 1 }',
      "/inputs/a/command_strategy/extra: unknown key",
    ],
  ] as const) {
    await expectConfigRejection(
      `${VALID_INPUT}command_strategy = ${strategy}\n${VALID_OUTPUT}`,
      expected,
    );
  }

  // selection on input and output.
  for (const [prefix, build] of [
    ["/inputs/a/selection", (s: string) => `${VALID_INPUT}selection = ${s}\n${VALID_OUTPUT}`],
    [
      "/generates/out.lua/selection",
      (s: string) => `${VALID_INPUT}${VALID_OUTPUT}selection = ${s}\n`,
    ],
  ] as const) {
    await expectConfigRejection(build('{ only = ["x"] }'), `${prefix}/only: unknown key`);
    await expectConfigRejection(
      build('{ include = [""] }'),
      `${prefix}/include/0: too_small; ${prefix}/include/0: invalid_format`,
    );
    await expectConfigRejection(
      build('{ exclude = ["a\\nb"] }'),
      `${prefix}/exclude/0: invalid_format`,
    );
  }

  // contractSource on input, module_config, and module_config.services.svc.
  for (const [prefix, build] of [
    ["/inputs/a/source", (s: string) => `${VALID_INPUT}source = ${s}\n${VALID_OUTPUT}`],
    [
      "/inputs/m/module_config/source",
      (s: string) => `${VALID_MODULE_INPUT}module_config.source = ${s}\n${VALID_OUTPUT}`,
    ],
    [
      "/inputs/m/module_config/services/svc/source",
      (s: string) =>
        `${VALID_MODULE_INPUT}module_config.services.svc.source = ${s}\n${VALID_OUTPUT}`,
    ],
  ] as const) {
    await expectConfigRejection(
      build('{ kind = "graphql", path = "a.json" }'),
      `${prefix}/kind: invalid_value`,
    );
    await expectConfigRejection(build('{ kind = "openapi" }'), `${prefix}/path: invalid_type`);
    await expectConfigRejection(
      build('{ kind = "openapi", path = "" }'),
      `${prefix}/path: too_small; ${prefix}/path: invalid_format`,
    );
    await expectConfigRejection(
      build('{ kind = "trpc", path = "a.ts", export = "-bad" }'),
      `${prefix}/export: invalid_format`,
    );
    await expectConfigRejection(
      build('{ kind = "trpc", path = "a.ts", export_name = "bad name" }'),
      `${prefix}/export_name: invalid_format`,
    );
    await expectConfigRejection(
      build('{ kind = "trpc", path = "a.ts", trpc_openapi = "yes" }'),
      `${prefix}/trpc_openapi: invalid_type`,
    );
    await expectConfigRejection(
      build('{ kind = "openapi", path = "a.json", extra = true }'),
      `${prefix}/extra: unknown key`,
    );
  }
});

test("characterization: refuses missing builtin loader fields, array commands on openrpc loaders, and smuggled credentials in options", async () => {
  await expectConfigRejection(
    `[inputs.a]\nloader = "openrpc"\npath = "doc.json"\n${VALID_OUTPUT}`,
    "/inputs/a/command: custom",
  );
  await expectConfigRejection(
    `[inputs.a]\nloader = "openrpc"\ncommand = "./cli"\n${VALID_OUTPUT}`,
    "/inputs/a/path: custom",
  );
  await expectConfigRejection(
    `[inputs.a]\nloader = "openrpc"\n${VALID_OUTPUT}`,
    "/inputs/a/command: custom; /inputs/a/path: custom",
  );
  await expectConfigRejection(
    `[inputs.a]\nloader = "openrpc"\npath = "doc.json"\ncommand = ["./cli", "arg"]\n${VALID_OUTPUT}`,
    "/inputs/a/command: custom",
  );
  await expectConfigRejection(
    `[inputs.a]\nloader = "openrpc-discover"\n${VALID_OUTPUT}`,
    "/inputs/a/command: custom",
  );
  await expectConfigRejection(
    `[inputs.a]\nloader = "openrpc-discover"\ncommand = ["./cli", "arg"]\n${VALID_OUTPUT}`,
    "/inputs/a/command: custom",
  );
  await expectConfigRejection(
    `[inputs.a]\nloader = "module"\n${VALID_OUTPUT}`,
    "/inputs/a/command: custom",
  );

  // Boundary controls: custom loader does not require command/path; module accepts array command.
  await expectConfigValid(`[inputs.c]\nloader = "custom"\n${VALID_OUTPUT}`);

  for (const field of ["auth", "operation_auth", "headers", "url"]) {
    await expectConfigRejection(
      `${VALID_INPUT}[inputs.a.options]\n${field} = "smuggled"\n${VALID_OUTPUT}`,
      `/inputs/a/options/${field}: custom`,
    );
    await expectConfigRejection(
      `${VALID_MODULE_INPUT}[inputs.m.module_config.options]\n${field} = "smuggled"\n${VALID_OUTPUT}`,
      `/inputs/m/module_config/options/${field}: custom`,
    );
  }

  // Combination: all four credential fields smuggled into both options maps at once.
  await expectConfigRejection(
    `${VALID_MODULE_INPUT}
[inputs.m.options]
auth = "a"
operation_auth = "b"
headers = "c"
url = "d"
[inputs.m.module_config.options]
auth = "a"
operation_auth = "b"
headers = "c"
url = "d"
${VALID_OUTPUT}`,
    [
      "/inputs/m/options/auth: custom",
      "/inputs/m/options/operation_auth: custom",
      "/inputs/m/options/headers: custom",
      "/inputs/m/options/url: custom",
      "/inputs/m/module_config/options/auth: custom",
      "/inputs/m/module_config/options/operation_auth: custom",
      "/inputs/m/module_config/options/headers: custom",
      "/inputs/m/module_config/options/url: custom",
    ].join("; "),
  );
});

test("characterization: refuses invalid module_config, services, info, and after_success hooks", async () => {
  const mod = (body: string) =>
    `${VALID_MODULE_INPUT}[inputs.m.module_config]\n${body}\n${VALID_OUTPUT}`;

  await expectConfigRejection(mod("extra = 1"), "/inputs/m/module_config/extra: unknown key");
  await expectConfigRejection(
    mod('service_id = "-bad"'),
    "/inputs/m/module_config/service_id: invalid_format",
  );
  await expectConfigRejection(
    mod('[inputs.m.module_config.services."-bad"]\n'),
    "/inputs/m/module_config/services/-bad: invalid_key",
  );
  await expectConfigRejection(
    `${VALID_MODULE_INPUT}[inputs.m.module_config.services.svc]\noptions = {}\n${VALID_OUTPUT}`,
    "/inputs/m/module_config/services/svc/options: unknown key",
  );
  await expectConfigRejection(
    mod('runtime_import = "external"'),
    "/inputs/m/module_config/runtime_import: invalid_value",
  );
  await expectConfigRejection(
    mod('packaging = "zip"'),
    "/inputs/m/module_config/packaging: invalid_value",
  );
  await expectConfigRejection(
    mod('compile = "yes"'),
    "/inputs/m/module_config/compile: invalid_type",
  );
  await expectConfigRejection(
    mod('command_strategy = "magic"'),
    "/inputs/m/module_config/command_strategy: invalid_value",
  );
  await expectConfigRejection(
    mod('allow_loopback_http = "yes"'),
    "/inputs/m/module_config/allow_loopback_http: invalid_type",
  );

  for (const field of ["target", "dist_dir", "compile_target", "user_agent", "category"]) {
    await expectConfigRejection(
      mod(`${field} = ""`),
      `/inputs/m/module_config/${field}: too_small; /inputs/m/module_config/${field}: invalid_format`,
    );
  }

  for (const [prefix, build] of [
    ["/inputs/m/module_config", mod],
    [
      "/inputs/m/module_config/services/svc",
      (body: string) =>
        `${VALID_MODULE_INPUT}[inputs.m.module_config.services.svc]\n${body}\n${VALID_OUTPUT}`,
    ],
  ] as const) {
    await expectConfigRejection(build('binary_name = "-bin"'), `${prefix}/binary_name: custom`);
    await expectConfigRejection(build('openrpc_file = "-doc"'), `${prefix}/openrpc_file: custom`);
    await expectConfigRejection(build("timeout_ms = 0"), `${prefix}/timeout_ms: too_small`);
    await expectConfigRejection(
      build("max_response_bytes = 0"),
      `${prefix}/max_response_bytes: too_small`,
    );
    await expectConfigRejection(
      build("max_response_bytes = 2147483648"),
      `${prefix}/max_response_bytes: too_big`,
    );
    await expectConfigRejection(
      build("max_response_bytes = 1.5"),
      `${prefix}/max_response_bytes: invalid_type`,
    );
    await expectConfigRejection(
      build('info = { license = "MIT" }'),
      `${prefix}/info/license: unknown key`,
    );
    for (const infoField of ["title", "description", "version"]) {
      await expectConfigRejection(
        build(`info = { ${infoField} = "" }`),
        `${prefix}/info/${infoField}: too_small; ${prefix}/info/${infoField}: invalid_format`,
      );
    }

    // after_success discriminated union.
    await expectConfigRejection(
      build('after_success = [{ kind = "exec_shell" }]'),
      `${prefix}/after_success/0/kind: invalid_union`,
    );
    await expectConfigRejection(
      build(
        'after_success = [{ kind = "write_file_from_field", operation = "-bad", from_field = "tok", to_file_env = "OUT_FILE" }]',
      ),
      `${prefix}/after_success/0/operation: invalid_format`,
    );
    for (const badField of [
      "__proto__",
      "a.__proto__.b",
      "prototype",
      "a.prototype",
      "constructor",
      "a.constructor.b",
      "",
      ".token",
      "token.",
      "a..b",
      "a-b",
      "a/b",
    ]) {
      await expectConfigRejection(
        build(
          `after_success = [{ kind = "write_file_from_field", operation = "bind", from_field = ${JSON.stringify(badField)}, to_file_env = "OUT_FILE" }]`,
        ),
        `${prefix}/after_success/0/from_field: custom`,
      );
    }
    await expectConfigRejection(
      build(
        'after_success = [{ kind = "write_file_from_field", operation = "bind", from_field = "tok", to_file_env = "bad-env" }]',
      ),
      `${prefix}/after_success/0/to_file_env: invalid_format`,
    );
    await expectConfigRejection(
      build(
        'after_success = [{ kind = "write_file_from_field", operation = "bind", from_field = "tok", to_file_env = "OUT_FILE", mode = "0644" }]',
      ),
      `${prefix}/after_success/0/mode: invalid_value`,
    );
    await expectConfigRejection(
      build(
        'after_success = [{ kind = "write_file_from_field", operation = "bind", from_field = "tok", to_file_env = "OUT_FILE", optional_env = "yes" }]',
      ),
      `${prefix}/after_success/0/optional_env: invalid_type`,
    );
    await expectConfigRejection(
      build(
        'after_success = [{ kind = "write_file_from_field", operation = "bind", from_field = "tok", to_file_env = "OUT_FILE", extra = 1 }]',
      ),
      `${prefix}/after_success/0/extra: unknown key`,
    );
    await expectConfigRejection(
      build(
        'after_success = [{ kind = "remove_file", operation = "-bad", file_env = "OUT_FILE" }]',
      ),
      `${prefix}/after_success/0/operation: invalid_format`,
    );
    await expectConfigRejection(
      build(
        'after_success = [{ kind = "remove_file", operation = "close", file_env = "bad-env" }]',
      ),
      `${prefix}/after_success/0/file_env: invalid_format`,
    );
    await expectConfigRejection(
      build(
        'after_success = [{ kind = "remove_file", operation = "close", file_env = "OUT_FILE", ignore_missing = "yes" }]',
      ),
      `${prefix}/after_success/0/ignore_missing: invalid_type`,
    );
    await expectConfigRejection(
      build(
        'after_success = [{ kind = "remove_file", operation = "close", file_env = "OUT_FILE", extra = 1 }]',
      ),
      `${prefix}/after_success/0/extra: unknown key`,
    );
  }
});

test("characterization: refuses invalid generates, plugins, preset_config, hooks, and watch sections", async () => {
  const out = (body: string) => `${VALID_INPUT}[generates."out.lua"]\n${body}\n`;

  await expectConfigRejection(out("typo = true"), "/generates/out.lua/typo: unknown key");
  await expectConfigRejection(out("inputs = []"), "/generates/out.lua/inputs: too_small");
  await expectConfigRejection(
    out('inputs = ["-bad"]'),
    "/generates/out.lua/inputs/0: invalid_format",
  );
  await expectConfigRejection(out("plugins = []"), "/generates/out.lua/plugins: too_small");
  for (const [badPlugin, expected] of [
    ['"-bad"', "/generates/out.lua/plugins/0: invalid_format"],
    ["{}", "/generates/out.lua/plugins/0: custom"],
    ["{ first = {}, second = {} }", "/generates/out.lua/plugins/0: custom"],
    ['{ "-bad" = {} }', "/generates/out.lua/plugins/0: invalid_union"],
    ['{ "rex-lua" = "not-an-object" }', "/generates/out.lua/plugins/0: invalid_union"],
  ] as const) {
    await expectConfigRejection(out(`plugins = [${badPlugin}]`), expected);
  }
  await expectConfigRejection(
    out('preset = "invalid"'),
    "/generates/out.lua/preset: invalid_value",
  );
  await expectConfigRejection(
    out("preset_config.extra = 1"),
    "/generates/out.lua/preset_config/extra: unknown key",
  );
  for (const field of ["folder", "target", "base_lua"]) {
    await expectConfigRejection(
      out(`preset_config.${field} = ""`),
      `/generates/out.lua/preset_config/${field}: too_small; /generates/out.lua/preset_config/${field}: invalid_format`,
    );
  }
  for (const badExt of ["lua", ".", ".a/b", ".a b"]) {
    await expectConfigRejection(
      out(`preset_config.extension = ${JSON.stringify(badExt)}`),
      "/generates/out.lua/preset_config/extension: invalid_format",
    );
  }
  await expectConfigRejection(
    out('preset_config.groups = { "-bad" = ["a"] }'),
    "/generates/out.lua/preset_config/groups/-bad: invalid_key",
  );
  await expectConfigRejection(
    out("preset_config.groups = { g = [] }"),
    "/generates/out.lua/preset_config/groups/g: too_small",
  );
  await expectConfigRejection(
    out('preset_config.groups = { g = ["-bad"] }'),
    "/generates/out.lua/preset_config/groups/g/0: invalid_format",
  );

  // hooks: strict keys and argv tuple (rest args may start with "-").
  await expectConfigValid(
    `${VALID_INPUT}${VALID_OUTPUT}[hooks]\nbefore_all_write = ["./hook", "--flag"]\n`,
  );
  await expectConfigRejection(
    `${VALID_INPUT}${VALID_OUTPUT}[hooks]\non_error = ["./hook"]\n`,
    "/hooks/on_error: unknown key",
  );
  for (const hook of ["before_all_write", "after_one_file_write", "after_all_write"]) {
    await expectConfigRejection(
      `${VALID_INPUT}${VALID_OUTPUT}[hooks]\n${hook} = []\n`,
      `/hooks/${hook}/0: invalid_type`,
    );
    await expectConfigRejection(
      `${VALID_INPUT}${VALID_OUTPUT}[hooks]\n${hook} = ["--bad"]\n`,
      `/hooks/${hook}/0: custom`,
    );
    await expectConfigRejection(
      `${VALID_INPUT}${VALID_OUTPUT}[hooks]\n${hook} = ["./hook", ""]\n`,
      `/hooks/${hook}/1: too_small; /hooks/${hook}/1: invalid_format`,
    );
    await expectConfigRejection(
      `${VALID_INPUT}${VALID_OUTPUT}[hooks]\n${hook} = ["./hook", "a\\nb"]\n`,
      `/hooks/${hook}/1: invalid_format`,
    );
    await expectConfigRejection(
      `${VALID_INPUT}${VALID_OUTPUT}[hooks]\n${hook} = "./hook"\n`,
      `/hooks/${hook}: invalid_type`,
    );
  }

  // watch: strict keys, paths, debounce_ms.
  await expectConfigRejection(
    `${VALID_INPUT}${VALID_OUTPUT}[watch]\npoll = true\n`,
    "/watch/poll: unknown key",
  );
  await expectConfigRejection(
    `${VALID_INPUT}${VALID_OUTPUT}[watch]\npaths = [""]\n`,
    "/watch/paths/0: too_small; /watch/paths/0: invalid_format",
  );
  await expectConfigRejection(
    `${VALID_INPUT}${VALID_OUTPUT}[watch]\npaths = ["a\\nb"]\n`,
    "/watch/paths/0: invalid_format",
  );
  for (const [value, code] of [
    ["0", "too_small"],
    ["-5", "too_small"],
    ["1.5", "invalid_type"],
    ["2147483648", "too_big"],
  ] as const) {
    await expectConfigRejection(
      `${VALID_INPUT}${VALID_OUTPUT}[watch]\ndebounce_ms = ${value}\n`,
      `/watch/debounce_ms: ${code}`,
    );
  }
});

test("characterization: reports multiple config refusals across sections in deterministic order", async () => {
  await expectConfigRejection(
    `stray = true

[inputs.bad]
loader = "openrpc"
timeout_ms = 0
headers.Authorization = { env = "TOK" }
[inputs.bad.options]
auth = "literal"

[inputs.mod]
loader = "module"
[inputs.mod.module_config]
after_success = [{ kind = "write_file_from_field", operation = "bind", from_field = "__proto__", to_file_env = "OUT" }]
[inputs.mod.module_config.options]
url = "https://example.com"

[generates."out.lua"]
preset_config.extension = "lua"
unknown_output_key = 1

[hooks]
before_all_write = []
unknown_hook = ["./h"]

[watch]
debounce_ms = 0
unknown_watch = true
`,
    [
      "/inputs/bad/headers/Authorization: custom",
      "/inputs/bad/timeout_ms: too_small",
      "/inputs/bad/command: custom",
      "/inputs/bad/path: custom",
      "/inputs/bad/options/auth: custom",
      "/inputs/mod/module_config/after_success/0/from_field: custom",
      "/inputs/mod/command: custom",
      "/inputs/mod/module_config/options/url: custom",
      "/generates/out.lua/preset_config/extension: invalid_format",
      "/generates/out.lua/unknown_output_key: unknown key",
      "/hooks/before_all_write/0: invalid_type",
      "/hooks/unknown_hook: unknown key",
      "/watch/debounce_ms: too_small",
      "/watch/unknown_watch: unknown key",
      "/stray: unknown key",
    ].join("; "),
  );
});
