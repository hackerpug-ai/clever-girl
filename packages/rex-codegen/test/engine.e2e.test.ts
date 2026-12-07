import { afterEach, expect, test } from "bun:test";
import { watch } from "node:fs";
import { chmod, lstat, mkdir, readdir, rename, symlink, utimes } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { createGenerator } from "../src/engine.ts";
import { openRpcToCliModel, parseOpenRpcJson } from "../src/index.ts";
import {
  MODULE_PROTOCOL_VERSION,
  parseModuleRequest,
  parseModuleResponse,
} from "../src/module-protocol.ts";
import {
  cleanupTempDir,
  FIXTURE_CLI_PATH,
  type IsolatedRexServer,
  luaToolSkip,
  makeShortTempDir,
  PACKAGE_ROOT,
  REPO_ROOT,
  REX_BIN,
  readCallCount,
  requireRexBin,
  requireTool,
  runCmd,
  startIsolatedRex,
} from "./helpers.ts";

const dirs: string[] = [];
const servers: IsolatedRexServer[] = [];
const cli = join(PACKAGE_ROOT, "src/cli.ts");
const identity = join(REPO_ROOT, "openrpc/fixtures/identity.openrpc.json");
const q = JSON.stringify;

afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop();
  for (const dir of dirs.splice(0)) await cleanupTempDir(dir);
});

async function project() {
  const dir = await makeShortTempDir("cg-engine-");
  dirs.push(dir);
  await mkdir(join(dir, "client"));
  const document = join(dir, "client/doc.json");
  const config = join(dir, "rex-codegen.toml");
  const command = join(dir, "fixture");
  const count = join(dir, "count");
  const discover = join(dir, "discover.jsonl");
  await Bun.write(document, Bun.file(identity));
  await Bun.write(
    command,
    `#!/usr/bin/env bun
const bytes = await Bun.stdin.text();
if (bytes === '{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}\\n') {
  const prior = await Bun.file(${q(discover)}).exists() ? await Bun.file(${q(discover)}).text() : "";
  await Bun.write(${q(discover)}, prior + JSON.stringify({ bytes, env: Object.keys(process.env), selector: Bun.argv.slice(2) }) + "\\n");
}
const fixtureEnv = await Bun.file(${q(join(dir, "fixture-env.json"))}).json();
if (fixtureEnv.delay) {
  const sleep = Bun.spawn(["/bin/sleep", String(fixtureEnv.delay)], {
    stdout: "inherit", stderr: "ignore", timeout: 5000, signal: AbortSignal.timeout(5000)
  });
  await sleep.exited;
}
const child = Bun.spawn([${q(process.execPath)}, "--no-env-file", ${q(FIXTURE_CLI_PATH)}, ...Bun.argv.slice(2)], {
  env: { FIXTURE_DOC: ${q(document)}, FIXTURE_CALL_COUNT_FILE: ${q(count)}, ...fixtureEnv },
  stdin: new Blob([bytes]), stdout: "pipe", stderr: "inherit", timeout: 12000, signal: AbortSignal.timeout(12000)
});
const [exit, stdout] = await Promise.all([child.exited, child.stdout.text()]);
if (exit === 0 && fixtureEnv.invalidVersion) {
  const reply = JSON.parse(stdout);
  reply.result.openrpc = "1.5.0";
  await Bun.write(Bun.stdout, JSON.stringify(reply) + "\\n");
} else if (stdout) {
  await Bun.write(Bun.stdout, stdout);
}
process.exit(exit);
`,
  );
  await chmod(command, 0o700);
  await Bun.write(join(dir, "fixture-env.json"), "{}");
  return { dir, config, document, command, count, discover };
}

function input(id: string, loader = "openrpc", extra = "") {
  return `[inputs.${id}]
loader = "${loader}"
path = "client/doc.json"
command = "./fixture"
${extra}
`;
}

function generate(config: string, ...args: string[]) {
  return runGenerator(config, [], args);
}

function runGenerator(
  config: string,
  runtimeArgs: string[],
  args: string[],
  omitEnv: string[] = [],
) {
  const env = { ...process.env };
  for (const name of omitEnv) delete env[name];
  return runCmd([process.execPath, ...runtimeArgs, cli, "generate", "--config", config, ...args], {
    env: {
      ...env,
      CODEGEN_CREDENTIAL: "discard-me",
    },
    timeoutMs: 25000,
  });
}

async function rex(configPath: string, dir: string) {
  const result = await startIsolatedRex({ configPath, tempDir: dir });
  servers.push(result);
  return result;
}

test.skipIf(luaToolSkip(REX_BIN))(
  "AC-1 validates closed TOML, discovers in isolation and runs both actions in Rex",
  async () => {
    const p = await project();
    await Bun.write(join(p.dir, ".env"), "UNRELATED_CODEGEN_SECRET=do-not-load\n");
    const output = '[generates."actions.lua"]\npreset = "bundle"\n';
    for (const [entry, pointer] of [
      ["typo = true", "/inputs/file/typo"],
      ['auth = "literal"', "/inputs/file/auth"],
      ['auth = { env = "bad-name" }', "/inputs/file/auth/env"],
      ['url = "https://user:secret@example.com"', "/inputs/file/url"],
    ]) {
      await Bun.write(p.config, input("file", "openrpc", entry) + output);
      const run = await generate(p.config);
      expect(run.exitCode).toBe(1);
      expect(run.stderr).toContain(pointer ?? "");
    }
    await Bun.write(p.config, input("file") + input("live", "openrpc-discover") + output);
    expect(await generate(p.config)).toMatchObject({ exitCode: 0, stderr: "" });
    const observed = (await Bun.file(p.discover).text()).trim();
    expect(JSON.parse(observed)).toEqual({
      bytes: '{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}\n',
      env: [],
      selector: [],
    });
    const server = await rex(join(p.dir, "actions.lua"), p.dir);
    for (const id of ["file", "live"]) {
      expect((await server.doAction(`${id}_health`)).exitCode).toBe(0);
    }
    expect(await readCallCount(p.count)).toBe(2);
    console.log(
      `RECEIPT isolated Rex socket=${server.socketPath} fixture-cli health calls=2 discover=${observed}`,
    );
    for (const mode of ["two-lines", "exit-1-after-reply", "both-result-and-error"]) {
      await Bun.write(join(p.dir, "fixture-env.json"), q({ FIXTURE_MISBEHAVE: mode }));
      const failure = await generate(p.config);
      expect(failure.exitCode, mode).toBe(1);
      expect(failure.stderr).toContain("live");
    }
    await Bun.write(join(p.dir, "fixture-env.json"), q({ FIXTURE_SERVICE_ID: "different" }));
    expect(await generate(p.config)).toMatchObject({
      exitCode: 1,
      stderr: expect.stringContaining("input live"),
    });
    await Bun.write(join(p.dir, "fixture-env.json"), q({ delay: 4 }));
    await Bun.write(
      p.config,
      input("file") + input("live", "openrpc-discover", "timeout_ms = 500") + output,
    );
    const timeoutStarted = performance.now();
    expect(await generate(p.config)).toMatchObject({
      exitCode: 1,
      stderr: expect.stringContaining("timed out"),
    });
    expect(performance.now() - timeoutStarted).toBeLessThan(3000);
    await Bun.write(p.config, input("live", "openrpc-discover") + output);
    await Bun.write(join(p.dir, "fixture-env.json"), q({ invalidVersion: true }));
    const invalidDiscovery = await generate(p.config);
    expect(invalidDiscovery.exitCode, "discovery must reject an invalid result version").toBe(1);
    expect(invalidDiscovery.stderr).toContain("input live");
    expect(invalidDiscovery.stderr).toContain("/openrpc: openrpc version");
    console.log(
      `RECEIPT fixture-cli valid discovery envelope with invalid result: ${invalidDiscovery.stderr.trim()}`,
    );

    await Bun.write(p.config, input("file") + output);
    await Bun.write(p.document, '{"openrpc":"1.5.0"}');
    expect(await generate(p.config)).toMatchObject({
      exitCode: 1,
      stderr: expect.stringContaining(p.document),
    });
  },
  30000,
);

test.skipIf(luaToolSkip(REX_BIN))(
  "AC-2 writes near-source output and a deterministic Lua bundle runnable directly and via require",
  async () => {
    const p = await project();
    const ids = Array.from({ length: 105 }, (_, i) => `a${String(i).padStart(3, "0")}`);
    await Bun.write(
      join(p.dir, "base.lua"),
      `return { actions = {{
  name = "base_health", title = "Base health",
  run = function() return "base from lua" end
}} }
`,
    );
    const near =
      '[generates."client"]\ninputs = ["a000"]\npreset = "near-source"\npreset_config = { folder = "../lua" }\n';
    const bundle =
      '[generates."bundle.lua"]\npreset = "bundle"\npreset_config = { base_lua = "./base.lua" }\n';
    const config =
      ids
        .toReversed()
        .map((id) => input(id))
        .join("") +
      near +
      bundle;
    await Bun.write(p.config, config);
    expect(await generate(p.config)).toMatchObject({ exitCode: 0, stderr: "" });
    const bundlePath = join(p.dir, "bundle.lua");
    const first = await Bun.file(bundlePath).text();
    expect(first.match(/;\(function\(/g)?.length).toBe(106);
    expect(first.indexOf('name = "a000_health"')).toBeLessThan(
      first.indexOf('name = "a104_health"'),
    );
    expect(await Bun.file(join(p.dir, "lua/a000.actions.lua")).exists()).toBe(true);
    expect((await generate(p.config)).exitCode).toBe(0);
    expect(await Bun.file(bundlePath).text()).toBe(first);

    const nearServer = await rex(join(p.dir, "lua/a000.actions.lua"), p.dir);
    expect((await nearServer.doAction("a000_health")).exitCode).toBe(0);
    await nearServer.stop();
    servers.pop();
    const direct = await rex(bundlePath, p.dir);
    expect((await direct.doAction("a104_health")).exitCode).toBe(0);
    expect((await direct.doAction("base_health")).stdout).toContain("base from lua");
    await direct.stop();
    servers.pop();
    const requirePath = join(p.dir, "require.lua");
    await Bun.write(
      requirePath,
      `package.path = ${q(join(p.dir, "?.lua"))} .. ";" .. package.path
local first = require("bundle")
local second = require("bundle")
assert(first == second and #first.actions == 421)
`,
    );
    const required = await rex(requirePath, p.dir);
    expect((await required.doAction("a000_health")).exitCode).toBe(0);
    expect(await readCallCount(p.count)).toBe(3);
    console.log(
      `RECEIPT isolated Rex socket=${required.socketPath} near-source, direct and double require fixture-cli health calls=3 IIFEs=106 bundle actions=421`,
    );

    const expansion = `${input("z")}${input("a")}
[generates."by-input"]
preset = "per-input"
[generates."by-group"]
preset = "per-group"
preset_config.groups = { z = ["z", "a"], a = ["a"] }
`;
    await Bun.write(p.config, expansion);
    const expanded = await generate(p.config);
    expect(expanded.exitCode).toBe(0);
    expect(
      JSON.parse(expanded.stdout).files.map((path: string) => path.slice(p.dir.length + 1)),
    ).toEqual([
      "by-group/a.actions.lua",
      "by-group/z.actions.lua",
      "by-input/a.actions.lua",
      "by-input/z.actions.lua",
    ]);
    const grouped = await Bun.file(join(p.dir, "by-group/z.actions.lua")).text();
    expect(grouped.indexOf('name = "a_health"')).toBeLessThan(grouped.indexOf('name = "z_health"'));
    const other = await makeShortTempDir("cg-outside-");
    dirs.push(other);
    await symlink(other, join(p.dir, "redirect"));
    await Bun.write(p.config, config.replace('folder = "../lua"', 'folder = "../redirect"'));
    expect((await generate(p.config)).stderr).toContain("escapes output target");
    expect(await readdir(other)).toEqual([]);
    await Bun.write(p.config, config.replace('folder = "../lua"', 'folder = "../../escape"'));
    expect((await generate(p.config)).stderr).toContain("escape");
    await Bun.write(
      p.config,
      config.replace(
        "preset_config = { base_lua",
        'plugins = [{ rex-lua = { prefix = "duplicate" } }]\npreset_config = { base_lua',
      ),
    );
    expect((await generate(p.config)).stderr).toContain("Duplicate Rex action name");
  },
  30000,
);

test("AC-2 rejects literal base collisions before writing or running hooks", async () => {
  const p = await project();
  const base = join(p.dir, "base.lua");
  const bundle = join(p.dir, "actions.lua");
  const hook = join(p.dir, "hook");
  const marker = join(p.dir, "marker");
  await Bun.write(
    hook,
    `#!${process.execPath} --no-env-file
await Bun.write(${q(marker)}, "ran");
`,
  );
  await chmod(hook, 0o700);
  await Bun.write(
    p.config,
    input("live") +
      `[generates."actions.lua"]
preset = "bundle"
preset_config.base_lua = "base.lua"
[hooks]
before_all_write = ["./hook"]
`,
  );
  const baseWith = (literal: string) => `return {actions = {{name = ${literal}}}}\n`;
  const rejectCollision = async (...args: string[]) => {
    const result = await generate(p.config, ...args);
    expect(result.exitCode, result.stderr).toBe(1);
    expect(result.stderr).toContain("live_health");
    expect(result.stderr).toContain(base);
    expect(await Bun.file(marker).exists()).toBe(false);
  };

  await Bun.write(base, baseWith('"live_health"'));
  await rejectCollision();
  expect(await Bun.file(bundle).exists()).toBe(false);

  await Bun.write(
    base,
    `-- name = "live_health"
--[[ name = "live_health" ]]
local description = [==[name = "live_health"]==]
return {actions = {{name = 'base_health', description = description}}}
`,
  );
  expect(await generate(p.config)).toMatchObject({ exitCode: 0, stderr: "" });
  expect(await Bun.file(marker).text()).toBe("ran");
  await Bun.file(marker).delete();
  const bundleState = async () => ({
    hash: Bun.hash(await Bun.file(bundle).text()),
    mtime: Bun.file(bundle).lastModified,
  });
  const before = await bundleState();

  await Bun.write(base, baseWith('"live\\95health"'));
  await rejectCollision("--check");
  expect(await bundleState()).toEqual(before);
  await rejectCollision();
  expect(await bundleState()).toEqual(before);

  await Bun.write(base, baseWith("[=[\nlive_health]=]"));
  await rejectCollision();
  expect(await bundleState()).toEqual(before);
  console.log(
    `RECEIPT base collision=${base} preserved bundle hash=${before.hash} mtime=${before.mtime} with no hook marker`,
  );
});

async function sha256(path: string) {
  return new Bun.CryptoHasher("sha256").update(await Bun.file(path).bytes()).digest("hex");
}

async function customActionBundle(
  options: {
    extraRegistration?: "direct" | "pcall";
    extraDeclaration?: boolean;
    second?: string;
  } = {},
) {
  const p = await project();
  const base = join(p.dir, "base.lua");
  const bundle = join(p.dir, "actions.lua");
  const hook = join(p.dir, "hook.ts");
  const marker = join(p.dir, "marker");
  await Bun.write(hook, `await Bun.write(${q(marker)}, "ran");\n`);
  await Bun.write(
    p.config,
    input("live") +
      `[generates."actions.lua"]
preset = "bundle"
plugins = ${q(["custom-actions", ...(options.second === undefined ? [] : ["second-plugin"])])}
preset_config.base_lua = "base.lua"
[hooks]
before_all_write = ${q([process.execPath, hook])}
`,
  );
  const generator = createGenerator();
  const extra =
    '{ name = "review_" .. "extra", title = "Extra", run = function() return "extra" end }';
  const extraCall =
    options.extraRegistration === "pcall" ? `pcall(register, ${extra})` : `register(${extra})`;
  generator.registerPlugin({
    name: "custom-actions",
    generate: () => ({
      actions: [
        "review_prepend",
        "review_health",
        "review_append",
        ...(options.extraDeclaration ? ["review_ghost"] : []),
      ],
      prepend: `rex.action { name = "review_prepend", title = "Prepend", run = function() return "prepend" end };`,
      content: `(rex.action)({ name = "review_health", title = "Health", run = function() return "health" end })`,
      append: `local register = rex.action
register({ name = "review_append", title = "Append", run = function() return "append" end })
${options.extraRegistration ? extraCall : ""}
`,
    }),
  });
  if (options.second !== undefined) {
    const declared = options.second;
    generator.registerPlugin({
      name: "second-plugin",
      generate: () => ({
        actions: [declared],
        content: `rex.action { name = ${q(declared)}, title = "Second", run = function() return "second" end }`,
      }),
    });
  }
  const writeBase = (name: string) =>
    Bun.write(
      base,
      `return {actions = {{name = ${q(name)}, title = "Base health", run = function() return "base" end}}}\n`,
    );
  return { ...p, base, bundle, generator, marker, writeBase };
}

test("AC-2 rejects declared plugin collisions in every output section", async () => {
  const p = await customActionBundle();
  const rejection = (name: string, check: boolean) =>
    expect(p.generator.generate(p.config, { check })).rejects.toThrow(
      `Duplicate Rex action name "${name}" from ${p.base}`,
    );

  await p.writeBase("review_health");
  await rejection("review_health", true);
  await rejection("review_health", false);
  expect(await Bun.file(p.bundle).exists()).toBe(false);
  expect(await Bun.file(p.marker).exists()).toBe(false);

  await p.writeBase("base_health");
  await p.generator.generate(p.config);
  expect(await Bun.file(p.marker).text()).toBe("ran");
  await Bun.file(p.marker).delete();
  await p.generator.generate(p.config, { check: true });
  const hash = await sha256(p.bundle);
  const mtime = Bun.file(p.bundle).lastModified;
  for (const name of ["review_prepend", "review_health", "review_append"]) {
    await p.writeBase(name);
    await rejection(name, false);
    await rejection(name, true);
    expect(await sha256(p.bundle)).toBe(hash);
    expect(Bun.file(p.bundle).lastModified).toBe(mtime);
    expect(await Bun.file(p.marker).exists()).toBe(false);
  }
  console.log(
    `RECEIPT custom plugin prepend/content/append collisions preserved ${p.bundle} at sha256=${hash} mtime=${mtime} and did not run the hook`,
  );
});

test("AC-2 refuses duplicate and malformed declarations before touching output", async () => {
  for (const [second, error] of [
    [
      "review_health",
      /Duplicate Rex action name "review_health".*input live.*custom-actions.*input live.*second-plugin/,
    ],
    ["", /second-plugin.*actions/],
  ] as const) {
    const p = await customActionBundle({ second });
    await p.writeBase("base_health");
    for (const check of [false, true]) {
      await expect(p.generator.generate(p.config, { check })).rejects.toThrow(error);
      expect(await Bun.file(p.bundle).exists()).toBe(false);
      expect(await Bun.file(p.marker).exists()).toBe(false);
    }
    console.log(
      `RECEIPT both modes refused second-plugin declaration ${q(second)} with no bundle or hook marker at ${p.dir}`,
    );
  }
});

test("AC-2 compares declarations to Lua decimal escapes as UTF-8 bytes", async () => {
  const p = await customActionBundle({ second: "review_é" });
  await Bun.write(p.base, String.raw`return { actions = {{ name = "review_\195\169" }} }`);
  for (const check of [false, true]) {
    await expect(p.generator.generate(p.config, { check })).rejects.toThrow(
      `Duplicate Rex action name "review_é" from ${p.base}`,
    );
    expect(await Bun.file(p.bundle).exists()).toBe(false);
    expect(await Bun.file(p.marker).exists()).toBe(false);
  }
  console.log(`RECEIPT both modes refused review_é from Lua byte escapes in ${p.base}`);
});

test.skipIf(luaToolSkip(REX_BIN))(
  "AC-2 runs declared registrations and the base action in isolated Rex",
  async () => {
    const p = await customActionBundle();
    await p.writeBase("base_health");
    await p.generator.generate(p.config);
    const server = await rex(p.bundle, p.dir);
    for (const [name, value] of [
      ["review_prepend", "prepend"],
      ["review_health", "health"],
      ["review_append", "append"],
      ["base_health", "base"],
    ] as const) {
      const result = await server.doAction(name);
      expect(result.exitCode, result.stderr + server.getLogs()).toBe(0);
      expect(result.stdout.trim()).toBe(q(value));
      console.log(
        `RECEIPT isolated Rex socket=${server.socketPath} ran ${name} and returned ${result.stdout.trim()}`,
      );
    }
  },
);

test.skipIf(luaToolSkip(REX_BIN))(
  "AC-2 Rex config check refuses undeclared and unregistered action names",
  async () => {
    for (const [options, diagnostic] of [
      [{ extraRegistration: "direct" }, "Undeclared Rex action name: review_extra"],
      [{ extraRegistration: "pcall" }, "Undeclared Rex action name: review_extra"],
      [{ extraDeclaration: true }, "Declared Rex action name not registered: review_ghost"],
    ] as const) {
      const p = await customActionBundle(options);
      await p.writeBase("base_health");
      await p.generator.generate(p.config);
      const home = join(p.dir, "home");
      await mkdir(home);
      const cmd = [requireRexBin(), "--autostart=false", "config", "check", p.bundle];
      const result = await runCmd(cmd, {
        env: { ...process.env, HOME: home, REX_AUTOSTART: "0" },
      });
      const output = result.stdout + result.stderr;
      expect(result.exitCode, output).toBe(1);
      expect(output).toContain(diagnostic);
      console.log(
        `RECEIPT HOME=${home} REX_AUTOSTART=0 ${cmd.join(" ")} exited ${result.exitCode}\n${output.trim()}`,
      );
    }
  },
);

// Observe launches after calling Bun's real spawn functions. The preload runs in
// the generator and in the module CLI so executable resolution cannot hide a build.
async function observeLaunches() {
  const dir = await makeShortTempDir("cg-launches-");
  dirs.push(dir);
  const log = join(dir, "launches.jsonl");
  const preload = join(dir, "observe-spawn.ts");
  await Bun.write(log, "");
  await Bun.write(
    preload,
    `
import { appendFileSync, realpathSync } from "node:fs";
const runtime = realpathSync(process.execPath);
for (const api of ["spawn", "spawnSync"]) {
  const launch = Bun[api];
  Bun[api] = function (...args) {
    const child = Reflect.apply(launch, Bun, args);
    const argv = Array.isArray(args[0]) ? args[0] : args[0].cmd;
    const executable = argv[0];
    let path;
    try { path = realpathSync(Bun.which(executable) ?? executable); } catch {}
    const valueOptions = new Set(["-r", "--preload", "--cwd", "--config", "--env-file", "--define"]);
    let index = 1;
    while (argv[index]?.startsWith("-")) {
      if (argv[index] === "--") { index++; break; }
      index += valueOptions.has(argv[index]) ? 2 : 1;
    }
    const subcommand = argv[index];
    const build = (path === runtime || /(?:^|\\/)bun(?:\\.exe)?$/.test(executable)) && subcommand === "build";
    appendFileSync(${q(log)}, JSON.stringify({ argv, build }) + "\\n");
    return child;
  };
}
`,
  );
  return {
    preload,
    async check(mode: string) {
      const raw = (await Bun.file(log).text()).trim();
      const launches = raw ? raw.split("\n").map((line) => JSON.parse(line)) : [];
      expect(launches.length, `${mode} must record real process launches`).toBeGreaterThan(0);
      expect(
        launches.filter(({ build }) => build),
        `${mode} launched bun build`,
      ).toEqual([]);
      console.log(
        `RECEIPT ${mode} observed ${launches.length} subprocess launches and zero bun build launches`,
      );
      await Bun.write(log, "");
    },
  };
}

async function writeTwoServiceModule(p: Awaited<ReturnType<typeof project>>) {
  const modulePath = join(p.dir, "module");
  await Bun.write(
    modulePath,
    `#!${process.execPath} --no-env-file
const request = JSON.parse(await Bun.stdin.text());
if (request.protocol !== "clever-girl-module/v1" || request.release !== false) process.exit(1);
const spec = await Bun.file("client/doc.json").json();
const path = "module-output.ts";
const expected = "export const version = " + JSON.stringify(spec.info.version) + ";\\n";
if (request.mode === "generate") await Bun.write(path, expected);
const drift = request.mode === "check" &&
  (!(await Bun.file(path).exists()) || (await Bun.file(path).text()) !== expected);
await Bun.write(Bun.stdout, JSON.stringify({
 protocol: request.protocol,
 drifted_files: drift ? [path] : [],
 services: ["one", "two"].map(service_id => ({ service_id, command: "./fixture", argv_prefix: [service_id], openrpc_path: "client/doc.json", env_ref_groups: [], watch_paths: [] }))
}) + "\\n");
`,
  );
  // The wrapper selects the fixture's runtime service from its actual argv.
  const wrapper = await Bun.file(p.command).text();
  await Bun.write(
    p.command,
    wrapper.replace("...fixtureEnv", "FIXTURE_SERVICE_ID: Bun.argv[2], ...fixtureEnv"),
  );
  await chmod(modulePath, 0o700);
  return modulePath;
}

test("AC-3 check observes every module selector, detects drift and preserves clean files", async () => {
  const p = await project();
  const trace = await observeLaunches();
  const run = (...args: string[]) => runGenerator(p.config, ["--preload", trace.preload], args);
  const moduleEnv = join(p.dir, "fixture-env.json");
  await writeTwoServiceModule(p);
  await Bun.write(
    p.config,
    '[inputs.module]\nloader = "module"\ncommand = "./module"\nmodule_config.compile = true\n[generates."actions.lua"]\npreset = "bundle"\n',
  );
  expect(await run()).toMatchObject({ exitCode: 0, stderr: "" });
  await trace.check("generate");
  const out = join(p.dir, "actions.lua");
  const filesBefore = await readdir(p.dir, { recursive: true });
  expect(filesBefore.toSorted()).toEqual([
    "actions.lua",
    "client",
    "client/doc.json",
    "fixture",
    "fixture-env.json",
    "module",
    "module-output.ts",
    "rex-codegen.toml",
  ]);
  const before = await Bun.file(out).text();
  const hash = Bun.hash(before);
  const mtime = Bun.file(out).lastModified;
  const moduleOutput = Bun.file(join(p.dir, "module-output.ts"));
  const moduleHash = Bun.hash(await moduleOutput.text());
  const moduleMtime = moduleOutput.lastModified;
  expect(await run("--check")).toMatchObject({ exitCode: 0, stderr: "" });
  expect(Bun.hash(await Bun.file(out).text())).toBe(hash);
  expect((await readdir(p.dir, { recursive: true })).toSorted()).toEqual(
    [...filesBefore, "discover.jsonl"].sort(),
  );
  await trace.check("--check");
  expect(Bun.file(out).lastModified).toBe(mtime);
  expect(Bun.hash(await moduleOutput.text())).toBe(moduleHash);
  expect(Bun.file(moduleOutput.name ?? "").lastModified).toBe(moduleMtime);
  const observed = (await Bun.file(p.discover).text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(observed.map((line) => line.selector)).toEqual([["one"], ["two"]]);
  expect(observed.map((line) => line.env)).toEqual([[], []]);
  await Bun.write(out, "-- drift");
  expect(await run("--check")).toMatchObject({
    exitCode: 1,
    stderr: expect.stringContaining(out),
  });
  await Bun.write(out, before);
  const generated = await moduleOutput.text();
  await Bun.write(moduleOutput, "// drift");
  expect(await run("--check")).toMatchObject({
    exitCode: 1,
    stderr: expect.stringContaining("module-output.ts"),
  });
  await Bun.write(moduleOutput, generated);
  await Bun.write(moduleEnv, q({ FIXTURE_MISBEHAVE: "different-discover-doc" }));
  expect(await run("--check")).toMatchObject({
    exitCode: 1,
    stderr: expect.stringContaining(p.document),
  });
  console.log(
    `RECEIPT fixture-cli selectors=one,two with empty env and unchanged filesystem hash=${hash} mtime=${mtime} path=${out}`,
  );
}, 30000);

test("AC-3 real network module checks module-level and per-service URL refs while unset", async () => {
  const p = await project();
  const trace = await observeLaunches();
  const moduleDir = join(REPO_ROOT, "packages/action-network-client-generator");
  const source = `{ kind = "openapi", path = ${q(join(moduleDir, "test/fixtures/identity.openapi.json"))} }`;
  const envNames = ["LOCAL_FIXTURE_URL", "LOCAL_SERVICE_URL"];
  await Bun.write(
    p.config,
    `
[inputs.network]
loader = "module"
command = ${q([process.execPath, "--preload", trace.preload, join(moduleDir, "src/cli.ts"), "module-run"])}
[inputs.network.module_config]
target = "./network"
packaging = "bundled"
compile = true
url = { env = "${envNames[0]}" }
[inputs.network.module_config.services.inherited]
source = ${source}
[inputs.network.module_config.services.override]
source = ${source}
url = { env = "${envNames[1]}" }
[generates."actions.lua"]
preset = "bundle"
`,
  );
  const run = (...args: string[]) =>
    runGenerator(p.config, ["--preload", trace.preload], args, envNames);
  expect(await run()).toMatchObject({ exitCode: 0, stderr: "" });
  await trace.check("network generate");
  await expectNoBinaries(p.dir);
  const lua = await Bun.file(join(p.dir, "actions.lua")).text();
  for (const name of envNames) expect(lua).toContain(name);
  expect(await run("--check")).toMatchObject({ exitCode: 0, stderr: "" });
  await trace.check("network --check");
  await expectNoBinaries(p.dir);
  expect(await Bun.file(join(p.dir, "network/inherited.openrpc.json")).exists()).toBe(true);
  expect(await Bun.file(join(p.dir, "network/override.openrpc.json")).exists()).toBe(true);
  console.log(
    `RECEIPT real network module generated and checked bundled selectors inherited and override with ${envNames.join(", ")} unset`,
  );
}, 30000);

const executableMagic = new Set([
  "feedface",
  "feedfacf",
  "cefaedfe",
  "cffaedfe",
  "cafebabe",
  "7f454c46",
]);

async function expectNoBinaries(dir: string) {
  for (const entry of await readdir(dir, { recursive: true })) {
    const path = join(dir, entry);
    if (!(await lstat(path)).isFile()) continue;
    const header = Buffer.from(await Bun.file(path).slice(0, 4).arrayBuffer());
    expect(executableMagic.has(header.toString("hex")), path).toBe(false);
  }
  console.log(`RECEIPT no Mach-O or ELF files under ${dir}`);
}

type Launch = { call: string; path: string; argv: string[] };
type OwnedLaunch = {
  kind: string;
  executable: string;
  args: readonly string[];
  bunScript?: true;
  command?: string;
};

function classifyLaunch(launch: Launch, allowed: readonly OwnedLaunch[]) {
  if (!isAbsolute(launch.path) || launch.call === "fork" || launch.call === "vfork") return;
  const [, first, script, ...args] = launch.argv;
  if (launch.path === process.execPath && first === "--no-env-file") {
    if (launch.argv[0] !== process.execPath) return;
    return allowed.find(
      (entry) => entry.bunScript && script === entry.executable && Bun.deepEquals(args, entry.args),
    )?.kind;
  }
  return allowed.find(
    (entry) =>
      entry.executable === launch.path &&
      launch.argv[0] === (entry.command ?? entry.executable) &&
      Bun.deepEquals(launch.argv.slice(1), entry.args),
  )?.kind;
}

async function readEngineLaunches(traceFile: string, enginePid: number) {
  const lines = (await Bun.file(traceFile).text()).split("\n").filter(Boolean);
  return lines.flatMap((line): Launch[] => {
    const [pid, call, path, argv, ...extra] = line.split("\t");
    if (pid !== String(enginePid)) return [];
    if (!call || path === undefined || argv === undefined || extra.length) {
      throw new Error(`Invalid engine trace line: ${line}`);
    }
    return [{ call, path, argv: argv.split("\x1f") }];
  });
}

test.skipIf(process.env.CI === "true" && process.platform !== "darwin")(
  "AC-3 traces direct engine launches and detects build controls in both modes",
  async () => {
    const p = await project();
    const modulePath = await writeTwoServiceModule(p);
    const traceDir = await makeShortTempDir("cg-dyld-");
    dirs.push(traceDir);
    const library = join(traceDir, "launch-trace.dylib");
    const source = join(PACKAGE_ROOT, "test/fixtures/launch-trace.c");
    const build = await runCmd([
      "xcrun",
      "clang",
      "-dynamiclib",
      "-O2",
      "-Wall",
      "-o",
      library,
      source,
    ]);
    expect(build.exitCode, build.stderr).toBe(0);
    console.log(`RECEIPT xcrun clang -dynamiclib built ${library} from ${source}`);

    const hook = join(p.dir, "hook");
    const marker = join(p.dir, "hook-marker");
    await Bun.write(
      hook,
      `#!${process.execPath} --no-env-file
await Bun.write(${q(marker)}, Bun.argv.slice(2).join(" "));
`,
    );
    await chmod(hook, 0o700);
    await Bun.write(
      p.config,
      input("live", "openrpc-discover") +
        `[inputs.module]
loader = "module"
command = "./module"
[generates."actions.lua"]
preset = "bundle"
[hooks]
after_all_write = ["./hook", "after"]
`,
    );

    const base: OwnedLaunch[] = [
      { kind: "discover", executable: p.command, args: [], bunScript: true },
      { kind: "module", executable: modulePath, args: [] },
    ];
    const generateOnly: OwnedLaunch = { kind: "hook", executable: hook, args: ["after"] };
    const checkOnly = ["one", "two"].map(
      (selector): OwnedLaunch => ({
        kind: selector,
        executable: p.command,
        args: [selector],
        bunScript: true,
      }),
    );

    const catPath = Bun.which("cat", { cwd: p.dir });
    if (catPath === null) throw new Error("cat executable not found on PATH");
    const reply = join(p.dir, "discover-reply.jsonl");
    const catConfig = join(p.dir, "cat.toml");
    await Bun.write(
      reply,
      `${q({ jsonrpc: "2.0", id: 1, result: await Bun.file(p.document).json() })}\n`,
    );
    await Bun.write(
      catConfig,
      `[inputs.bare]
loader = "openrpc-discover"
command = "cat"
argv_prefix = [${q(reply)}]
[generates."cat.lua"]
preset = "bundle"
`,
    );
    const cat: OwnedLaunch = {
      kind: "bare",
      executable: catPath,
      command: "cat",
      args: [reply],
    };

    const controls = [
      ["PATH bun", 'Bun.spawnSync(["bun", "build", "--help"], { stdout: "ignore" })'],
      [
        "absolute Bun.spawnSync",
        'Bun.spawnSync([process.execPath, "build", "--help"], { stdout: "ignore" })',
      ],
      ["absolute Bun.$", `await Bun.$\`\${process.execPath} build --help\`.quiet()`],
    ] as const;

    for (const check of [false, true]) {
      const mode = check ? "--check" : "generate";
      const allowed = [...base, ...(check ? checkOnly : [generateOnly])];
      const run = async (preload?: string, config = p.config, owned = allowed) => {
        const tmpDir = await makeShortTempDir("cg-engine-tmp-");
        dirs.push(tmpDir);
        const traceFile = join(traceDir, "engine.trace");
        await Bun.write(traceFile, "");
        const timeout = 15000;
        await using child = Bun.spawn(
          [
            process.execPath,
            ...(preload ? ["--preload", preload] : []),
            cli,
            "generate",
            "--config",
            config,
            ...(check ? ["--check"] : []),
          ],
          {
            cwd: p.dir,
            env: {
              ...process.env,
              DYLD_INSERT_LIBRARIES: library,
              LAUNCH_TRACE_FILE: traceFile,
              TMPDIR: tmpDir,
            },
            stdout: "pipe",
            stderr: "pipe",
            signal: AbortSignal.timeout(timeout),
            timeout,
            killSignal: "SIGKILL",
          },
        );
        const [exitCode, stdout, stderr] = await Promise.all([
          child.exited,
          child.stdout.text(),
          child.stderr.text(),
        ]);
        expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: "" });
        expect(JSON.parse(stdout).pid).toBe(child.pid);
        const launches = await readEngineLaunches(traceFile, child.pid);
        expect(launches.length, `${mode} trace for engine pid ${child.pid}`).toBeGreaterThan(0);
        const kinds = launches.map((launch) => classifyLaunch(launch, owned));
        const forbidden = launches.filter((_, i) => kinds[i] === undefined);
        return { pid: child.pid, launches, kinds, forbidden, tmpDir };
      };

      const clean = await run();
      expect(clean.forbidden, q(clean.launches)).toEqual([]);
      for (const kind of ["discover", "module", ...(check ? [] : ["hook"])]) {
        expect(clean.kinds.filter((found) => found === kind)).toHaveLength(1);
      }
      if (check) {
        expect(clean.kinds).toContain("one");
        expect(clean.kinds).toContain("two");
        expect(await Bun.file(marker).exists()).toBe(false);
      } else {
        expect(await Bun.file(marker).text()).toBe("after");
        await Bun.file(marker).delete();
      }
      const examples = Object.fromEntries(
        allowed.map(({ kind }) => [kind, clean.launches[clean.kinds.indexOf(kind)]]),
      );
      console.log(
        `RECEIPT ${mode} engine pid=${clean.pid} owned=${clean.launches.length} forbidden=[] trace=${q(examples)}; module accepted release:false`,
      );
      await expectNoBinaries(p.dir);
      await expectNoBinaries(clean.tmpDir);

      const cleanOwned = clean.kinds.filter((kind) => kind !== undefined);
      for (const [label, launch] of controls) {
        const preload = join(traceDir, "control.ts");
        await Bun.write(
          preload,
          `const control = ${launch};\nif (control.exitCode !== 0) throw new Error("build help control failed");\n`,
        );
        const control = await run(preload);
        expect(control.kinds.filter((kind) => kind !== undefined)).toEqual(cleanOwned);
        expect(control.forbidden, q(control.launches)).toHaveLength(1);
        expect(control.forbidden[0]?.argv.slice(1)).toEqual(["build", "--help"]);
        console.log(
          `RECEIPT ${mode} ${label} engine pid=${control.pid} forbidden=${q(control.forbidden)}`,
        );
      }
      if (!check) await Bun.file(marker).delete();
      const bare = await run(undefined, catConfig, [cat]);
      expect(bare.launches).toHaveLength(1);
      const [launch] = bare.launches;
      if (!launch) throw new Error("Missing cat launch");
      expect(launch.path).toBe(cat.executable);
      expect(launch.argv).toEqual(["cat", reply]);
      expect(bare.forbidden).toEqual([]);
      const rewritten = { ...launch, argv: [launch.path, ...launch.argv.slice(1)] };
      expect(classifyLaunch(rewritten, [cat])).toBeUndefined();
      console.log(
        `RECEIPT ${mode} engine pid=${bare.pid} cat trace=${q(launch)}; rewritten argv[0] forbidden`,
      );
      await expectNoBinaries(p.dir);
      await expectNoBinaries(bare.tmpDir);
    }
  },
  60000,
);

const EVENT_DEADLINE_MS = 15_000;

async function waitForEvents(events: readonly unknown[], count: number) {
  const deadline = performance.now() + EVENT_DEADLINE_MS;
  while (events.length < count && performance.now() < deadline) await Bun.sleep(20);
  expect(events).toHaveLength(count);
}

test("AC-4 watches only affected inputs under one PID and exits on either signal", async () => {
  const p = await project();
  const config =
    input("file") +
    input("live", "openrpc-discover").replace('path = "client/doc.json"', "") +
    '[generates."actions.lua"]\npreset = "bundle"\n';
  await Bun.write(p.config, config);
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    await Bun.write(join(p.dir, "fixture-env.json"), "{}");
    await using child = Bun.spawn(
      [process.execPath, cli, "generate", "--config", p.config, "--watch"],
      {
        stdout: "pipe",
        stderr: "pipe",
        timeout: 60_000,
        signal: AbortSignal.timeout(60_000),
      },
    );
    const events: { inputs: { id: string }[]; pid: number }[] = [];
    const reading = (async () => {
      let pending = "";
      for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
        const lines = (pending + chunk).split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) events.push(JSON.parse(line));
      }
    })();
    const stderr = child.stderr.text();
    await waitForEvents(events, 1);
    const before = await Bun.file(p.discover).text();
    await Bun.write(p.document, `${await Bun.file(p.document).text()} `);
    await waitForEvents(events, 2);
    expect(events[1]?.inputs.map(({ id }) => id)).toEqual(["file"]);
    expect(await Bun.file(p.discover).text()).toBe(before);
    await Bun.write(join(p.dir, "fixture-env.json"), q({ delay: 4 }));
    const reloadStarted = performance.now();
    await Bun.write(p.config, `${config}# reload\n`);
    await waitForEvents(events, 3);
    expect(performance.now() - reloadStarted).toBeGreaterThanOrEqual(4000);
    expect(events[2]?.inputs.map(({ id }) => id)).toEqual(["file", "live"]);
    const discovered = (await Bun.file(p.discover).text()).trim().split("\n");
    expect(discovered).toHaveLength(before.trim().split("\n").length + 1);
    expect(events.map(({ pid }) => pid)).toEqual([child.pid, child.pid, child.pid]);
    await Bun.sleep(1050);
    expect(events).toHaveLength(3);
    child.kill(signal);
    expect(await child.exited).toBe(0);
    await reading;
    expect(await stderr).toBe("");
    console.log(
      `RECEIPT filesystem watch PID=${child.pid} edits=${JSON.stringify(events.slice(1).map(({ inputs }) => inputs.map(({ id }) => id)))} fixture-cli=${discovered.at(-1)} ${signal} exit 0`,
    );
  }
}, 130_000);

test("AC-4 reloads only for watched files whose size, mtime or content changed since they were loaded", async () => {
  const p = await project();
  const elsewhere = await makeShortTempDir("cg-engine-link-");
  dirs.push(elsewhere);
  const target = join(elsewhere, "doc.json");
  const loaded = await Bun.file(p.document).text();
  const stamp = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
  await Bun.write(target, loaded);
  await utimes(target, stamp, stamp);
  const linkedDir = join(p.dir, "linked");
  await mkdir(linkedDir);
  const watchedDoc = join(linkedDir, "doc.json");
  await symlink(target, watchedDoc);
  // Advance the folder's OS file-event cursor strictly past the symlink creation before spawning
  // the CLI so no delayed setup event can wake the watcher during the missed-event edit.
  const flushPath = join(linkedDir, ".flush");
  let sawFlush = false;
  const barrier = watch(linkedDir, (_event, name) => {
    if (name === ".flush") sawFlush = true;
  });
  try {
    const flushDeadline = performance.now() + EVENT_DEADLINE_MS;
    let attempt = 0;
    while (!sawFlush && performance.now() < flushDeadline) {
      await Bun.write(flushPath, String(++attempt));
      const next = Math.min(performance.now() + 300, flushDeadline);
      while (!sawFlush && performance.now() < next) await Bun.sleep(20);
    }
  } finally {
    barrier.close();
  }
  expect(sawFlush).toBe(true);
  expect((await lstat(watchedDoc)).isSymbolicLink()).toBe(true);
  const config =
    input("file").replace('path = "client/doc.json"', 'path = "linked/doc.json"') +
    input("live", "openrpc-discover").replace('path = "client/doc.json"', "") +
    '[generates."actions.lua"]\npreset = "bundle"\n';
  await Bun.write(p.config, config);
  await Bun.write(join(p.dir, "fixture-env.json"), q({ delay: 2 }));
  await utimes(p.config, stamp, stamp);
  await using child = Bun.spawn(
    [process.execPath, cli, "generate", "--config", p.config, "--watch"],
    { stdout: "pipe", stderr: "pipe", timeout: 80_000, signal: AbortSignal.timeout(80_000) },
  );
  const events: { inputs: { id: string }[]; pid: number }[] = [];
  const reading = (async () => {
    let pending = "";
    for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
      const lines = (pending + chunk).split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) events.push(JSON.parse(line));
    }
  })();
  const stderr = child.stderr.text();
  const deadline = performance.now() + EVENT_DEADLINE_MS;
  while (!(await Bun.file(p.discover).exists()) && performance.now() < deadline)
    await Bun.sleep(20);
  expect(await Bun.file(p.discover).exists()).toBe(true);
  expect(events).toHaveLength(0);
  await Bun.write(p.config, config);
  await utimes(p.config, stamp, stamp);
  const contentOnly = `${loaded.slice(0, -1)} `;
  expect(contentOnly).toHaveLength(loaded.length);
  await Bun.write(target, contentOnly);
  await utimes(target, stamp, stamp);
  await waitForEvents(events, 1);
  expect(events[0]?.inputs.map(({ id }) => id)).toEqual(["file", "live"]);
  await waitForEvents(events, 2);
  expect(events[1]?.inputs.map(({ id }) => id)).toEqual(["file"]);
  const nextTarget = join(elsewhere, "doc.next.json");
  await Bun.write(nextTarget, `${contentOnly}\n`);
  await rename(nextTarget, target);
  await waitForEvents(events, 3);
  expect(events[2]?.inputs.map(({ id }) => id)).toEqual(["file"]);
  await Bun.sleep(3000);
  expect(events).toHaveLength(3);
  expect(events.map(({ pid }) => pid)).toEqual([child.pid, child.pid, child.pid]);
  child.kill("SIGTERM");
  expect(await child.exited).toBe(0);
  await reading;
  expect(await stderr).toBe("");
  console.log(
    `RECEIPT watch identity PID=${child.pid} events=${q(events.map(({ inputs }) => inputs.map(({ id }) => id)))} SIGTERM exit 0`,
  );
}, 90_000);

test("AC-4 reloads watched base Lua edited during startup", async () => {
  const p = await project();
  const baseDir = join(p.dir, "base");
  await mkdir(baseDir);
  const baseLua = join(baseDir, "source.lua");
  const marker = join(p.dir, "edited.marker");
  const hook = join(p.dir, "edit-base.ts");
  await Bun.write(
    baseLua,
    'return { actions = {{ name = "base_health", title = "Base health", run = function() return "before-hook" end }} }\n',
  );
  await Bun.write(
    hook,
    `import { rename } from "node:fs/promises";
if (!(await Bun.file(${q(marker)}).exists())) {
  const next = ${q(join(baseDir, "replacement.lua"))};
  await Bun.write(next, 'return { actions = {{ name = "base_health", title = "Base health", run = function() return "after-hook" end }} }\\n');
  await rename(next, ${q(baseLua)});
  await Bun.write(${q(marker)}, "done\\n");
}
`,
  );
  await Bun.write(
    p.config,
    `${input("file")}[generates."actions.lua"]
preset = "bundle"
preset_config = { base_lua = "base/source.lua" }
[hooks]
after_all_write = ${q([process.execPath, hook])}
`,
  );
  await using child = Bun.spawn(
    [process.execPath, cli, "generate", "--config", p.config, "--watch"],
    { stdout: "pipe", stderr: "pipe", timeout: 60_000, signal: AbortSignal.timeout(60_000) },
  );
  const events: { inputs: { id: string }[]; pid: number }[] = [];
  const reading = (async () => {
    let pending = "";
    for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
      const lines = (pending + chunk).split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) events.push(JSON.parse(line));
    }
  })();
  const stderr = child.stderr.text();
  await waitForEvents(events, 1);
  expect(await Bun.file(marker).exists()).toBe(true);
  expect(await Bun.file(baseLua).text()).toContain("after-hook");
  await waitForEvents(events, 2);
  expect(events[1]?.inputs.map(({ id }) => id)).toEqual(["file"]);
  const bundle = await Bun.file(join(p.dir, "actions.lua")).text();
  expect(bundle).toContain("after-hook");
  expect(bundle).not.toContain("before-hook");
  await Bun.sleep(1500);
  expect(events).toHaveLength(2);
  expect(events.map(({ pid }) => pid)).toEqual([child.pid, child.pid]);
  child.kill("SIGTERM");
  expect(await child.exited).toBe(0);
  await reading;
  expect(await stderr).toBe("");
  console.log(
    `RECEIPT watch base_lua PID=${child.pid} events=${q(events.map(({ inputs }) => inputs.map(({ id }) => id)))} after-hook=true SIGTERM exit 0`,
  );
}, 70_000);

const justTool = Bun.which("just");

async function reloadsAfterFirstRead(
  kind: "config" | "module" | "justfile",
  from: string,
  to: string,
  mark: string,
) {
  const p = await project();
  const bundle = '[generates."actions.lua"]\npreset = "bundle"\n';
  const marker = join(p.dir, "edited.marker");
  const hook = join(p.dir, "edit-once.ts");
  let id = "file";
  let file = p.document;
  let inputs = input("file");
  if (kind === "module") {
    id = "counter";
    file = join(p.dir, "out/counter.openrpc.json");
    inputs = `[inputs.counter]\nloader = "module"\ncommand = ${q([requireTool("python3"), join(REPO_ROOT, "examples/python-module/module.py")])}\nmodule_config = { target = "out" }\n`;
  } else if (kind === "justfile") {
    id = "tasks";
    file = join(p.dir, "justfile");
    await Bun.write(file, Bun.file(join(PACKAGE_ROOT, "test/fixtures/justfile")));
    inputs = `[inputs.tasks]\nloader = "just"\ncommand = ${q(requireTool("just"))}\n`;
  }
  // The hook edits the input once, after the startup run has read it.
  await Bun.write(
    hook,
    `import { rename } from "node:fs/promises";
if (!(await Bun.file(${q(marker)}).exists())) {
  const text = await Bun.file(${q(file)}).text();
  if (!text.includes(${q(from)})) process.exit(4);
  await Bun.write(${q(`${file}.next`)}, text.replaceAll(${q(from)}, ${q(to)}));
  await rename(${q(`${file}.next`)}, ${q(file)});
  await Bun.write(${q(marker)}, text);
}
`,
  );
  await Bun.write(
    p.config,
    `${inputs}${bundle}[hooks]\nafter_all_write = ${q([process.execPath, hook])}\n`,
  );
  const output = join(p.dir, "actions.lua");
  await using child = Bun.spawn(
    [process.execPath, cli, "generate", "--config", p.config, "--watch"],
    { stdout: "pipe", stderr: "pipe", timeout: 60_000, signal: AbortSignal.timeout(60_000) },
  );
  const events: { inputs: { id: string }[]; pid: number }[] = [];
  const reading = (async () => {
    let pending = "";
    for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
      const lines = (pending + chunk).split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) events.push(JSON.parse(line));
    }
  })();
  const stderr = child.stderr.text();
  await waitForEvents(events, 1);
  const original = await Bun.file(marker).text();
  const edited = original.replaceAll(from, to);
  expect(edited).not.toBe(original);
  expect(await Bun.file(file).text()).toBe(edited);
  expect(await Bun.file(output).text()).not.toContain(mark);
  await waitForEvents(events, 2);
  expect(events[1]?.inputs.map(({ id }) => id)).toEqual([id]);
  if (kind === "module") {
    // The rerun module writes its own document back, and the reload reads those bytes.
    expect(await Bun.file(file).text()).toBe(original);
    expect(await Bun.file(output).text()).not.toContain(mark);
  } else {
    expect(await Bun.file(file).text()).toBe(edited);
    expect(await Bun.file(output).text()).toContain(mark);
  }
  await Bun.sleep(1500);
  expect(events).toHaveLength(2);
  expect(events.map(({ pid }) => pid)).toEqual([child.pid, child.pid]);
  child.kill("SIGTERM");
  expect(await child.exited).toBe(0);
  await reading;
  expect(await stderr).toBe("");
  console.log(
    `RECEIPT watch consumed kind=${kind} PID=${child.pid} events=${q(events.map(({ inputs }) => inputs.map(({ id }) => id)))} SIGTERM exit 0`,
  );
}

test("AC-4 reloads a watched config input edited after its first read", async () => {
  await reloadsAfterFirstRead(
    "config",
    '"health"',
    '"checked_after_hook"',
    "file_checked_after_hook",
  );
}, 70_000);

test("AC-4 reloads a watched module input edited after its first read", async () => {
  await reloadsAfterFirstRead("module", '"counter_get"', '"counter_peek"', "counter_peek");
}, 70_000);

test.skipIf(luaToolSkip(justTool))(
  "AC-4 reloads a watched justfile input edited after its first read",
  async () => {
    await reloadsAfterFirstRead(
      "justfile",
      "show message:",
      "after_hook message:",
      "tasks_after_hook",
    );
  },
  70_000,
);

test("AC-4 reloads nothing for a watched input edited before its first read", async () => {
  const p = await project();
  const config =
    input("early", "openrpc-discover").replace('path = "client/doc.json"', "") +
    input("file") +
    '[generates."actions.lua"]\npreset = "bundle"\n';
  await Bun.write(p.config, config);
  await Bun.write(join(p.dir, "fixture-env.json"), q({ delay: 2 }));
  await using child = Bun.spawn(
    [process.execPath, cli, "generate", "--config", p.config, "--watch"],
    { stdout: "pipe", stderr: "pipe", timeout: 60_000, signal: AbortSignal.timeout(60_000) },
  );
  const events: { inputs: { id: string }[]; pid: number }[] = [];
  const reading = (async () => {
    let pending = "";
    for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) {
      const lines = (pending + chunk).split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) events.push(JSON.parse(line));
    }
  })();
  const stderr = child.stderr.text();
  const deadline = performance.now() + EVENT_DEADLINE_MS;
  while (!(await Bun.file(p.discover).exists()) && performance.now() < deadline)
    await Bun.sleep(20);
  expect(await Bun.file(p.discover).exists()).toBe(true);
  expect(events).toHaveLength(0);
  await Bun.write(
    p.document,
    (await Bun.file(p.document).text()).replaceAll('"health"', '"checked_before_read"'),
  );
  await waitForEvents(events, 1);
  expect(events[0]?.inputs.map(({ id }) => id)).toEqual(["early", "file"]);
  expect(await Bun.file(join(p.dir, "actions.lua")).text()).toContain("file_checked_before_read");
  await Bun.sleep(3000);
  expect(events).toHaveLength(1);
  child.kill("SIGTERM");
  expect(await child.exited).toBe(0);
  await reading;
  expect(await stderr).toBe("");
  console.log(
    `RECEIPT watch consumed kind=before_read PID=${child.pid} events=${q(events.map(({ inputs }) => inputs.map(({ id }) => id)))} SIGTERM exit 0`,
  );
}, 70_000);

test("AC-5 composes custom plugins and runs ordered argv hooks on written paths", async () => {
  const p = await project();
  const log = join(p.dir, "hooks.jsonl");
  const hook = join(p.dir, "hook.ts");
  await Bun.write(
    hook,
    `const [label, output] = Bun.argv.slice(2);
if (output && !(await Bun.file(output).exists())) process.exit(2);
const log = ${q(log)};
const prior = await Bun.file(log).exists() ? await Bun.file(log).text() : "";
await Bun.write(log, prior + JSON.stringify({ label, output }) + "\\n");
if (label === "fail") process.exit(3);
`,
  );
  const hooks = (last = "after") => `[hooks]
before_all_write = ${q([process.execPath, hook, "before;literal"])}
after_one_file_write = ${q([process.execPath, hook, "one"])}
after_all_write = ${q([process.execPath, hook, last])}
`;
  const config = `${input("custom", "custom")}[generates."out.txt"]\nplugins = ["first", "second"]\n`;
  await Bun.write(p.config, config + hooks());
  const generator = createGenerator();
  generator.registerLoader({
    kind: "custom",
    async load(_config, ctx) {
      return openRpcToCliModel(parseOpenRpcJson(await Bun.file(p.document).text()), {
        inputId: ctx.inputId,
        command: p.command,
      });
    },
  });
  for (const name of ["first", "second"]) {
    generator.registerPlugin({
      name,
      generate: ({ models }) => ({
        prepend: `prepend ${name}`,
        content: `${models[0]?.title} ${name}`,
        append: `append ${name}`,
      }),
    });
  }
  await generator.generate(p.config);
  const lines = (await Bun.file(join(p.dir, "out.txt")).text()).trim().split("\n");
  expect(lines).toEqual([
    "prepend first",
    "prepend second",
    "Identity first",
    "Identity second",
    "append first",
    "append second",
  ]);
  const actual = (await Bun.file(log).text()).trim().split("\n");
  expect(actual.map((line) => JSON.parse(line))).toEqual([
    { label: "before;literal" },
    { label: "one", output: join(p.dir, "out.txt") },
    { label: "after" },
  ]);
  await Bun.write(p.config, config + hooks("fail"));
  await expect(generator.generate(p.config)).rejects.toThrow("after_all_write");
  console.log(`RECEIPT hook subprocesses wrote ${log}: ${actual.join(" ")}`);
});

// Real 1 s discover sleep less 100 ms clock slack catches zeroed per-input timing.
const DISCOVER_DELAY_S = 1;
const INPUT_FLOOR_MS = DISCOVER_DELAY_S * 1000 - 100;

test("AC-6 emits one timed JSON summary per CLI run", async () => {
  const p = await project();
  await Bun.write(p.config, `${input("live", "openrpc-discover")}[generates."out.lua"]\n`);
  await Bun.write(join(p.dir, "fixture-env.json"), q({ delay: DISCOVER_DELAY_S }));
  for (const args of [[], ["--check"]]) {
    const run = await generate(p.config, ...args);
    expect(run.exitCode).toBe(0);
    const summary = JSON.parse(run.stdout);
    expect(summary.inputs).toEqual([{ id: "live", elapsed_ms: expect.any(Number) }]);
    expect(summary.inputs[0].elapsed_ms).toBeGreaterThanOrEqual(INPUT_FLOOR_MS);
    expect(summary.elapsed_ms).toBeGreaterThanOrEqual(summary.inputs[0].elapsed_ms);
    console.log(`TIMING ${args[0] ?? "generate"} ${run.stdout.trim()}`);
  }
  expect((await Bun.file(p.discover).text()).trim().split("\n")).toHaveLength(2);
  await Bun.write(join(p.dir, "out.lua"), "-- drift");
  const failed = await generate(p.config, "--check");
  expect(failed.exitCode).toBe(1);
  // Read timing numbers before toMatchObject, which overwrites matched array values in Bun 1.4.2.
  const failedSummary = JSON.parse(failed.stdout);
  expect(failedSummary.inputs[0].elapsed_ms).toBeGreaterThanOrEqual(INPUT_FLOOR_MS);
  expect(failedSummary.elapsed_ms).toBeGreaterThanOrEqual(failedSummary.inputs[0].elapsed_ms);
  expect(failedSummary).toMatchObject({
    ok: false,
    elapsed_ms: expect.any(Number),
    inputs: [{ id: "live", elapsed_ms: expect.any(Number) }],
  });
  const discoverCalls = (await Bun.file(p.discover).text()).trim().split("\n").length;
  expect(discoverCalls).toBe(3);
  console.log(
    `RECEIPT timing floor_ms=${INPUT_FLOOR_MS} generate=ok check=ok failed_check=ok discover_calls=${discoverCalls}`,
  );
}, 60_000);

async function expectRejectMessage(promise: Promise<unknown>, expected: string) {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(expected);
    return;
  }
  throw new Error(`Expected rejection with ${q(expected)}, but promise resolved`);
}

async function writeGuardHook(dir: string) {
  const hook = join(dir, "guard-hook.ts");
  const marker = join(dir, "guard-hook.marker");
  await Bun.write(hook, `await Bun.write(${q(marker)}, "ran");\n`);
  return {
    marker,
    toml: `[hooks]\nbefore_all_write = ${q([process.execPath, hook])}\n`,
  };
}

test("characterization: refuses outputs overlapping config, watch paths, input paths, base_lua, and symlink targets", async () => {
  const p = await project();
  const guard = await writeGuardHook(p.dir);
  const generator = createGenerator();
  const originalDoc = await Bun.file(p.document).text();

  const watchedGlobal = join(p.dir, "watched-global.lua");
  const watchedInput = join(p.dir, "watched-input.lua");
  const baseLua = join(p.dir, "base.lua");
  const realSpec = join(p.dir, "real-spec.json");
  await Bun.write(watchedGlobal, "-- keep global\n");
  await Bun.write(watchedInput, "-- keep input\n");
  await Bun.write(baseLua, "return { actions = {} }\n");
  await Bun.write(realSpec, originalDoc);

  const aliasDoc = join(p.dir, "alias-doc.lua");
  const clientAlias = join(p.dir, "client-alias");
  const linkedSpec = join(p.dir, "client/linked-spec.json");
  await symlink(p.document, aliasDoc);
  await symlink(join(p.dir, "client"), clientAlias);
  await symlink(realSpec, linkedSpec);

  const expectOverlap = async (
    toml: string,
    expectedPath: string,
    preserved: ReadonlyArray<readonly [string, string]>,
    absent: readonly string[] = [],
  ) => {
    const configBody = `${toml}${guard.toml}`;
    await Bun.write(p.config, configBody);
    const expected = `${expectedPath}: output overlaps an input`;
    for (const check of [false, true]) {
      await expectRejectMessage(generator.generate(p.config, { check }), expected);
      expect(await Bun.file(guard.marker).exists()).toBe(false);
      expect(await Bun.file(p.config).text()).toBe(configBody);
      for (const [path, text] of preserved) {
        expect(await Bun.file(path).text()).toBe(text);
      }
      for (const path of absent) {
        expect(await Bun.file(path).exists()).toBe(false);
      }
    }
  };

  // Config file itself (also check CLI exit code + exact stderr once).
  const selfOverlapToml = `${input("file")}[generates."rex-codegen.toml"]\npreset = "bundle"\n`;
  await expectOverlap(selfOverlapToml, p.config, []);
  const cliResult = await generate(p.config);
  expect(cliResult.exitCode).toBe(1);
  expect(cliResult.stderr).toBe(`${p.config}: output overlaps an input\n`);
  expect(await Bun.file(guard.marker).exists()).toBe(false);

  // Global [watch].paths: both an existing file and a non-existent path.
  await expectOverlap(
    `${input("file")}[watch]\npaths = ["watched-global.lua"]\n[generates."watched-global.lua"]\npreset = "bundle"\n`,
    watchedGlobal,
    [[watchedGlobal, "-- keep global\n"]],
  );
  const futureWatch = join(p.dir, "future-watch.lua");
  await expectOverlap(
    `${input("file")}[watch]\npaths = ["future-watch.lua"]\n[generates."future-watch.lua"]\npreset = "bundle"\n`,
    futureWatch,
    [],
    [futureWatch],
  );

  // Input path and input watch_paths.
  await expectOverlap(
    `${input("file")}[generates."client/doc.json"]\npreset = "bundle"\n`,
    p.document,
    [[p.document, originalDoc]],
  );
  await expectOverlap(
    `${input("file", "openrpc", 'watch_paths = ["watched-input.lua"]')}[generates."watched-input.lua"]\npreset = "bundle"\n`,
    watchedInput,
    [[watchedInput, "-- keep input\n"]],
  );

  // preset_config.base_lua: same bundle job, cross-job with clean sibling, and omitted-preset job.
  await expectOverlap(
    `${input("file")}[generates."base.lua"]\npreset = "bundle"\npreset_config.base_lua = "base.lua"\n`,
    baseLua,
    [[baseLua, "return { actions = {} }\n"]],
  );
  const cleanSibling = join(p.dir, "actions.lua");
  await expectOverlap(
    `${input("file")}[generates."actions.lua"]\npreset = "bundle"\npreset_config.base_lua = "base.lua"\n[generates."base.lua"]\npreset = "bundle"\n`,
    baseLua,
    [[baseLua, "return { actions = {} }\n"]],
    [cleanSibling],
  );
  await expectOverlap(
    `${input("file")}[generates."actions.lua"]\npreset_config.base_lua = "base.lua"\n[generates."base.lua"]\n`,
    baseLua,
    [[baseLua, "return { actions = {} }\n"]],
    [cleanSibling],
  );

  // Symlinked output file -> input, symlinked output dir -> input dir, symlinked input -> output.
  await expectOverlap(
    `${input("file")}[generates."alias-doc.lua"]\npreset = "bundle"\n`,
    aliasDoc,
    [[p.document, originalDoc]],
  );
  await expectOverlap(
    `${input("file")}[generates."client-alias/doc.json"]\npreset = "bundle"\n`,
    join(p.dir, "client-alias/doc.json"),
    [[p.document, originalDoc]],
  );
  await expectOverlap(
    `[inputs.file]\nloader = "openrpc"\npath = "client/linked-spec.json"\ncommand = "./fixture"\n[generates."real-spec.json"]\npreset = "bundle"\n`,
    realSpec,
    [[realSpec, originalDoc]],
  );
});

test("characterization: refuses outputs overlapping a module openrpc_path or watch_paths", async () => {
  const p = await project();
  const guard = await writeGuardHook(p.dir);
  const generator = createGenerator();
  const moduleDir = join(REPO_ROOT, "packages/action-network-client-generator");
  const sourcePath = join(p.dir, "identity.openapi.json");
  const originalSource = await Bun.file(
    join(moduleDir, "test/fixtures/identity.openapi.json"),
  ).text();
  await Bun.write(sourcePath, originalSource);

  const moduleCli = join(moduleDir, "src/cli.ts");
  const moduleInput = `[inputs.network]
loader = "module"
command = ${q([process.execPath, moduleCli, "module-run"])}
[inputs.network.module_config]
target = "./network"
url = { env = "LOCAL_FIXTURE_URL" }
[inputs.network.module_config.services.identity]
source = { kind = "openapi", path = "identity.openapi.json" }
`;
  const parsedInput = Bun.TOML.parse(moduleInput) as {
    inputs: { network: { module_config: Record<string, unknown> } };
  };
  const initialRequest = parseModuleRequest({
    protocol: MODULE_PROTOCOL_VERSION,
    mode: "generate",
    input_id: "network",
    config_dir: p.dir,
    release: false,
    module_config: parsedInput.inputs.network.module_config,
  });
  const initialRun = await runCmd([process.execPath, "--no-env-file", moduleCli, "module-run"], {
    cwd: p.dir,
    env: {},
    stdinText: `${JSON.stringify(initialRequest)}\n`,
  });
  expect(initialRun.exitCode).toBe(0);
  expect(initialRun.stderr).toBe("");
  const moduleResponse = parseModuleResponse(JSON.parse(initialRun.stdout));
  expect(moduleResponse.drifted_files).toEqual([]);
  expect(moduleResponse.services).toHaveLength(1);
  const [service] = moduleResponse.services;
  if (!service) throw new Error("Expected network module to return one service");

  const openrpcPath = resolve(p.dir, service.openrpc_path);
  const watchedPaths = service.watch_paths.map((item) => resolve(p.dir, item));
  expect(openrpcPath).toBe(join(p.dir, "network/identity.openrpc.json"));
  expect(watchedPaths).toEqual([sourcePath]);
  const [watchedSourcePath] = watchedPaths;
  if (!watchedSourcePath) throw new Error("Expected network module to report source watch_path");
  const emittedDoc = await Bun.file(openrpcPath).text();

  for (const [target, expectedPath, preservedText] of [
    [relative(p.dir, openrpcPath), openrpcPath, emittedDoc],
    [relative(p.dir, watchedSourcePath), watchedSourcePath, originalSource],
  ] as const) {
    await Bun.write(
      p.config,
      `${moduleInput}[generates.${q(target)}]\npreset = "bundle"\n${guard.toml}`,
    );
    for (const check of [false, true]) {
      await expectRejectMessage(
        generator.generate(p.config, { check }),
        `${expectedPath}: output overlaps an input`,
      );
      expect(await Bun.file(guard.marker).exists()).toBe(false);
      expect(await Bun.file(expectedPath).text()).toBe(preservedText);
    }
  }
}, 30000);

test.skipIf(luaToolSkip(justTool))(
  "characterization: refuses output overlapping implicit justfile for just loader",
  async () => {
    const p = await project();
    const guard = await writeGuardHook(p.dir);
    const generator = createGenerator();
    const justfile = join(p.dir, "justfile");
    const fixtureJustfile = await Bun.file(join(PACKAGE_ROOT, "test/fixtures/justfile")).text();
    await Bun.write(justfile, fixtureJustfile);
    await Bun.write(
      p.config,
      `[inputs.tasks]
loader = "just"
command = ${q(requireTool("just"))}
[generates."justfile"]
preset = "bundle"
${guard.toml}`,
    );
    for (const check of [false, true]) {
      await expectRejectMessage(
        generator.generate(p.config, { check }),
        `${justfile}: output overlaps an input`,
      );
      expect(await Bun.file(guard.marker).exists()).toBe(false);
      expect(await Bun.file(justfile).text()).toBe(fixtureJustfile);
    }
  },
);

test("characterization: refuses dangling symlinks on output paths and output ancestors", async () => {
  const p = await project();
  const guard = await writeGuardHook(p.dir);
  const generator = createGenerator();

  const danglingFile = join(p.dir, "dangling.lua");
  const danglingDir = join(p.dir, "broken-dir");
  const groupsDir = join(p.dir, "groups-dir");
  await mkdir(groupsDir);
  const danglingGroupLeaf = join(groupsDir, "g1.actions.lua");
  await symlink(join(p.dir, "missing.lua"), danglingFile);
  await symlink(join(p.dir, "missing-dir"), danglingDir);
  await symlink(join(p.dir, "missing-leaf.lua"), danglingGroupLeaf);

  const cases: ReadonlyArray<readonly [string, string]> = [
    ['[generates."dangling.lua"]\npreset = "bundle"\n', `${danglingFile}: dangling symlink`],
    ['[generates."broken-dir/out.lua"]\npreset = "bundle"\n', `${danglingDir}: dangling symlink`],
    [
      '[generates."client"]\npreset = "near-source"\npreset_config.folder = "../broken-dir"\n',
      `${danglingDir}: dangling symlink`,
    ],
    ['[generates."broken-dir"]\npreset = "per-input"\n', `${danglingDir}: dangling symlink`],
    [
      '[generates."groups-dir"]\npreset = "per-group"\npreset_config.groups = { g1 = ["file"] }\n',
      `${danglingGroupLeaf}: dangling symlink`,
    ],
  ];

  for (const [generatesToml, expected] of cases) {
    await Bun.write(p.config, `${input("file")}${generatesToml}${guard.toml}`);
    for (const check of [false, true]) {
      await expectRejectMessage(generator.generate(p.config, { check }), expected);
      expect(await Bun.file(guard.marker).exists()).toBe(false);
    }
  }
});

test("characterization: refuses output paths escaping target across near-source, per-input, and per-group presets", async () => {
  const p = await project();
  const guard = await writeGuardHook(p.dir);
  const generator = createGenerator();
  const outside = await makeShortTempDir("cg-outside-");
  dirs.push(outside);

  const outsideSentinel = join(outside, "sentinel.lua");
  await Bun.write(outsideSentinel, "-- keep outside\n");
  await mkdir(join(p.dir, "client/lua"), { recursive: true });
  await mkdir(join(p.dir, "by-input"), { recursive: true });
  await mkdir(join(p.dir, "by-group"), { recursive: true });

  await symlink(outside, join(p.dir, "redirect"));
  await symlink(outside, join(p.dir, "by-input/link"));
  await symlink(outside, join(p.dir, "by-group/link"));
  await symlink(outsideSentinel, join(p.dir, "client/lua/file.actions.lua"));
  await symlink(join(p.dir, "missing-outside"), join(p.dir, "dangling-outside"));

  const cases: ReadonlyArray<readonly [string, string]> = [
    // near-source: lexical traversal outside default configDir target.
    [
      `${input("file")}[generates."client"]\npreset = "near-source"\npreset_config.folder = "../../escape"\n`,
      `${resolve(p.dir, "../escape/file.actions.lua")}: escapes output target ${p.dir}`,
    ],
    // near-source: symlinked folder escaping default configDir target.
    [
      `${input("file")}[generates."client"]\npreset = "near-source"\npreset_config.folder = "../redirect"\n`,
      `${join(p.dir, "redirect/file.actions.lua")}: escapes output target ${p.dir}`,
    ],
    // near-source: custom preset_config.target narrows boundary to client/.
    [
      `${input("file")}[generates."client"]\npreset = "near-source"\npreset_config = { target = "client", folder = "../lua" }\n`,
      `${join(p.dir, "lua/file.actions.lua")}: escapes output target ${join(p.dir, "client")}`,
    ],
    // near-source: sibling with shared path prefix (client-other vs client).
    [
      `${input("file")}[generates."client"]\npreset = "near-source"\npreset_config = { target = "client", folder = "../client-other" }\n`,
      `${join(p.dir, "client-other/file.actions.lua")}: escapes output target ${join(p.dir, "client")}`,
    ],
    // near-source: input client_dir escaping default target.
    [
      `${input("file", "openrpc", 'client_dir = "../outside"')}[generates."client"]\npreset = "near-source"\n`,
      `${resolve(p.dir, "../outside/lua/file.actions.lua")}: escapes output target ${p.dir}`,
    ],
    // near-source: existing leaf symlink inside target pointing outside target.
    [
      `${input("file")}[generates."client"]\npreset = "near-source"\n`,
      `${join(p.dir, "client/lua/file.actions.lua")}: escapes output target ${p.dir}`,
    ],
    // per-input: lexical escape and symlink escape.
    [
      `${input("file")}[generates."by-input"]\npreset = "per-input"\npreset_config.folder = "../outside"\n`,
      `${join(p.dir, "outside/file.actions.lua")}: escapes output target ${join(p.dir, "by-input")}`,
    ],
    [
      `${input("file")}[generates."by-input"]\npreset = "per-input"\npreset_config.folder = "link"\n`,
      `${join(p.dir, "by-input/link/file.actions.lua")}: escapes output target ${join(p.dir, "by-input")}`,
    ],
    // per-group: lexical escape and symlink escape.
    [
      `${input("file")}[generates."by-group"]\npreset = "per-group"\npreset_config.folder = "../outside"\npreset_config.groups = { g1 = ["file"] }\n`,
      `${join(p.dir, "outside/g1.actions.lua")}: escapes output target ${join(p.dir, "by-group")}`,
    ],
    [
      `${input("file")}[generates."by-group"]\npreset = "per-group"\npreset_config.folder = "link"\npreset_config.groups = { g1 = ["file"] }\n`,
      `${join(p.dir, "by-group/link/g1.actions.lua")}: escapes output target ${join(p.dir, "by-group")}`,
    ],
    // Combination: lexical escape to a dangling symlink short-circuits before dangling-symlink check.
    [
      `${input("file")}[generates."client"]\npreset = "near-source"\npreset_config = { target = "client", folder = "../dangling-outside" }\n`,
      `${join(p.dir, "dangling-outside/file.actions.lua")}: escapes output target ${join(p.dir, "client")}`,
    ],
  ];

  for (const [toml, expected] of cases) {
    await Bun.write(p.config, `${toml}${guard.toml}`);
    for (const check of [false, true]) {
      await expectRejectMessage(generator.generate(p.config, { check }), expected);
      expect(await Bun.file(guard.marker).exists()).toBe(false);
    }
  }
  expect(await readdir(outside)).toEqual(["sentinel.lua"]);
  expect(await Bun.file(outsideSentinel).text()).toBe("-- keep outside\n");
});

test("characterization: refuses duplicate output paths across spellings, symlinks, and presets", async () => {
  const p = await project();
  const guard = await writeGuardHook(p.dir);
  const generator = createGenerator();

  const realDir = join(p.dir, "real-dir");
  const aliasDir = join(p.dir, "alias-dir");
  await mkdir(realDir);
  await symlink(realDir, aliasDir);

  const realFile = join(p.dir, "real.lua");
  const aliasFile = join(p.dir, "alias.lua");
  await Bun.write(realFile, "-- keep real\n");
  await symlink(realFile, aliasFile);

  const cleanSibling = join(p.dir, "clean.lua");
  const cases: ReadonlyArray<readonly [string, string]> = [
    // Different relative spellings resolving to the same path (with a clean sibling).
    [
      '[generates."./actions.lua"]\npreset = "bundle"\n[generates."actions.lua"]\npreset = "bundle"\n[generates."clean.lua"]\npreset = "bundle"\n',
      `${join(p.dir, "actions.lua")}: duplicate output path`,
    ],
    // Symlinked parent directory for outputs that do not exist yet.
    [
      '[generates."alias-dir/actions.lua"]\npreset = "bundle"\n[generates."real-dir/actions.lua"]\npreset = "bundle"\n',
      `${join(p.dir, "real-dir/actions.lua")}: duplicate output path`,
    ],
    // Symlinked existing file colliding with its target path.
    [
      '[generates."alias.lua"]\npreset = "bundle"\n[generates."real.lua"]\npreset = "bundle"\n',
      `${realFile}: duplicate output path`,
    ],
    // Cross-preset: per-input colliding with explicit bundle file.
    [
      '[generates."out"]\npreset = "per-input"\n[generates."out/file.actions.lua"]\npreset = "bundle"\n',
      `${join(p.dir, "out/file.actions.lua")}: duplicate output path`,
    ],
    // Two near-source targets expanding to the same input output file.
    [
      '[generates."first"]\npreset = "near-source"\n[generates."second"]\npreset = "near-source"\n',
      `${join(p.dir, "client/lua/file.actions.lua")}: duplicate output path`,
    ],
    // Cross-preset: per-group colliding with per-input in the same folder.
    [
      '[generates."./shared"]\npreset = "per-group"\npreset_config.groups = { file = ["file"] }\n[generates."shared"]\npreset = "per-input"\n',
      `${join(p.dir, "shared/file.actions.lua")}: duplicate output path`,
    ],
  ];

  for (const [generatesToml, expected] of cases) {
    await Bun.write(p.config, `${input("file")}${generatesToml}${guard.toml}`);
    for (const check of [false, true]) {
      await expectRejectMessage(generator.generate(p.config, { check }), expected);
      expect(await Bun.file(guard.marker).exists()).toBe(false);
    }
  }
  expect(await Bun.file(cleanSibling).exists()).toBe(false);
  expect(await Bun.file(realFile).text()).toBe("-- keep real\n");

  // Also pin CLI stderr for duplicate output path.
  await Bun.write(
    p.config,
    `${input("file")}[generates."./actions.lua"]\n[generates."actions.lua"]\n${guard.toml}`,
  );
  const cliResult = await generate(p.config);
  expect(cliResult.exitCode).toBe(1);
  expect(cliResult.stderr).toBe(`${join(p.dir, "actions.lua")}: duplicate output path\n`);
  expect(await Bun.file(guard.marker).exists()).toBe(false);
});

test("characterization: refuses unknown output inputs and invalid per-group selections before loading inputs", async () => {
  const p = await project();
  const guard = await writeGuardHook(p.dir);
  const generator = createGenerator();
  const liveInputs = `${input("a", "openrpc-discover")}${input("b", "openrpc-discover")}`;

  const cases: ReadonlyArray<readonly [string, string]> = [
    ['[generates."actions.lua"]\ninputs = ["missing"]\n', "actions.lua: unknown input missing"],
    ['[generates."actions.lua"]\ninputs = ["toString"]\n', "actions.lua: unknown input toString"],
    [
      '[generates."by-group"]\npreset = "per-group"\n',
      "by-group: per-group requires preset_config.groups",
    ],
    [
      '[generates."by-group"]\npreset = "per-group"\npreset_config.groups = {}\n',
      "by-group: per-group requires preset_config.groups",
    ],
    [
      '[generates."by-group"]\ninputs = ["a"]\npreset = "per-group"\npreset_config.groups = { g = ["a", "b"] }\n',
      "by-group: group g contains unselected input b",
    ],
    [
      '[generates."by-group"]\npreset = "per-group"\npreset_config.groups = { g = ["ghost"] }\n',
      "by-group: group g contains unselected input ghost",
    ],
  ];

  for (const [generatesToml, expected] of cases) {
    await Bun.write(p.config, `${liveInputs}${generatesToml}${guard.toml}`);
    for (const check of [false, true]) {
      await expectRejectMessage(generator.generate(p.config, { check }), expected);
      expect(await Bun.file(p.discover).exists()).toBe(false);
      expect(await Bun.file(guard.marker).exists()).toBe(false);
    }
  }
});
