import { afterEach, expect, test } from "bun:test";
import { chmod, mkdir, readdir, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createGenerator } from "../src/engine.ts";
import { openRpcToCliModel, parseOpenRpcJson } from "../src/index.ts";
import {
  cleanupTempDir,
  FIXTURE_CLI_PATH,
  type IsolatedRexServer,
  makeShortTempDir,
  PACKAGE_ROOT,
  REPO_ROOT,
  readCallCount,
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
  stdin: new Blob([bytes]), stdout: "inherit", stderr: "inherit", timeout: 12000, signal: AbortSignal.timeout(12000)
});
process.exit(await child.exited);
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
  return runCmd([process.execPath, cli, "generate", "--config", config, ...args], {
    env: {
      ...process.env,
      CODEGEN_CREDENTIAL: "discard-me",
      PATH: `${dirname(config)}/bin:${process.env.PATH ?? ""}`,
    },
    timeoutMs: 25000,
  });
}

async function rex(configPath: string, dir: string) {
  const result = await startIsolatedRex({ configPath, tempDir: dir });
  servers.push(result);
  return result;
}

test("AC-1 validates closed TOML, discovers in isolation and runs both actions in Rex", async () => {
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
  await Bun.write(p.document, '{"openrpc":"1.5.0"}');
  expect(await generate(p.config)).toMatchObject({
    exitCode: 1,
    stderr: expect.stringContaining(p.document),
  });
}, 30000);

test("AC-2 writes near-source output and a deterministic Lua bundle runnable directly and via require", async () => {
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
  expect(first.indexOf('name = "a000_health"')).toBeLessThan(first.indexOf('name = "a104_health"'));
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
}, 30000);

test("AC-3 check observes every module selector, detects drift and preserves clean files", async () => {
  const p = await project();
  await mkdir(join(p.dir, "bin"));
  const bunGuard = join(p.dir, "bin/bun");
  await Bun.write(
    bunGuard,
    `#!/bin/sh
if [ "$1" = "build" ]; then
  touch ${q(join(p.dir, "unexpected-build"))}
  exit 99
fi
exec ${q(process.execPath)} "$@"
`,
  );
  await chmod(bunGuard, 0o700);
  const modulePath = join(p.dir, "module");
  const moduleEnv = join(p.dir, "fixture-env.json");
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
  await Bun.write(
    p.config,
    '[inputs.module]\nloader = "module"\ncommand = "./module"\nmodule_config.compile = true\n[generates."actions.lua"]\npreset = "bundle"\n',
  );
  expect(await generate(p.config)).toMatchObject({ exitCode: 0, stderr: "" });
  const out = join(p.dir, "actions.lua");
  const filesBefore = await readdir(p.dir, { recursive: true });
  expect(filesBefore.toSorted()).toEqual([
    "actions.lua",
    "bin",
    "bin/bun",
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
  expect(await generate(p.config, "--check")).toMatchObject({ exitCode: 0, stderr: "" });
  expect(Bun.hash(await Bun.file(out).text())).toBe(hash);
  expect((await readdir(p.dir, { recursive: true })).toSorted()).toEqual(
    [...filesBefore, "discover.jsonl"].sort(),
  );
  expect(await Bun.file(join(p.dir, "unexpected-build")).exists()).toBe(false);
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
  expect(await generate(p.config, "--check")).toMatchObject({
    exitCode: 1,
    stderr: expect.stringContaining(out),
  });
  await Bun.write(out, before);
  const generated = await moduleOutput.text();
  await Bun.write(moduleOutput, "// drift");
  expect(await generate(p.config, "--check")).toMatchObject({
    exitCode: 1,
    stderr: expect.stringContaining("module-output.ts"),
  });
  await Bun.write(moduleOutput, generated);
  await Bun.write(moduleEnv, q({ FIXTURE_MISBEHAVE: "different-discover-doc" }));
  expect(await generate(p.config, "--check")).toMatchObject({
    exitCode: 1,
    stderr: expect.stringContaining(p.document),
  });
  console.log(
    `RECEIPT fixture-cli selectors=one,two with empty env and unchanged filesystem hash=${hash} mtime=${mtime} path=${out}`,
  );
}, 30000);

async function waitForEvents(events: readonly unknown[], count: number) {
  const deadline = performance.now() + 3000;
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
    await using child = Bun.spawn(
      [process.execPath, cli, "generate", "--config", p.config, "--watch"],
      {
        stdout: "pipe",
        stderr: "pipe",
        timeout: 8000,
        signal: AbortSignal.timeout(8000),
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
    await Bun.write(p.config, `${config}# reload\n`);
    await waitForEvents(events, 3);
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
}, 20000);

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

test("AC-6 emits one timed JSON summary per CLI run", async () => {
  const p = await project();
  await Bun.write(p.config, `${input("live", "openrpc-discover")}[generates."out.lua"]\n`);
  for (const args of [[], ["--check"]]) {
    const run = await generate(p.config, ...args);
    expect(run.exitCode).toBe(0);
    const summary = JSON.parse(run.stdout);
    expect(summary.elapsed_ms).toBeGreaterThanOrEqual(0);
    expect(summary.inputs).toEqual([{ id: "live", elapsed_ms: expect.any(Number) }]);
    console.log(`TIMING ${args[0] ?? "generate"} ${run.stdout.trim()}`);
  }
  expect((await Bun.file(p.discover).text()).trim().split("\n")).toHaveLength(2);
  await Bun.write(join(p.dir, "out.lua"), "-- drift");
  const failed = await generate(p.config, "--check");
  expect(failed.exitCode).toBe(1);
  expect(JSON.parse(failed.stdout)).toMatchObject({
    ok: false,
    elapsed_ms: expect.any(Number),
    inputs: [{ id: "live", elapsed_ms: expect.any(Number) }],
  });
});
