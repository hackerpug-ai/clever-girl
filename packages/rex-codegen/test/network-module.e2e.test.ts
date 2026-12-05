import { afterEach, expect, test } from "bun:test";
import { chmod, lstat, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import {
  cleanupTempDir,
  luaToolSkip,
  makeShortTempDir,
  PACKAGE_ROOT,
  parseLuaActionError,
  REPO_ROOT,
  REX_BIN,
  requireRexBin,
  requireToolVersion,
  runCmd,
  runRexConfigCheck,
  startIsolatedRex,
  unwrapRexStringStdout,
} from "./helpers.ts";

const dirs: string[] = [];
const servers: { stop: (force?: boolean) => unknown }[] = [];
const cli = join(PACKAGE_ROOT, "src/cli.ts");
const networkCli = join(REPO_ROOT, "packages/action-network-client-generator/src/cli.ts");
const identityOpenApi = join(
  REPO_ROOT,
  "packages/action-network-client-generator/test/fixtures/identity.openapi.json",
);
const json = JSON.stringify;
const GENERATE_CAP_MS = 150_000;
const BIND_ARGS = { role: "reviewer", roleVersion: "abcdef0" };

// TASK-14: every test passes its own deadline: the sum of the caps of the child processes it
// awaits one after another (generate 150_000 ms, module-run 120_000 ms, runCmd 60_000 ms, an
// isolated Rex start and stop 60_000 ms, rex do and rex config check 30_000 ms) plus 30_000 ms
// for its in-process work. This hook gets 30_000 ms to stop loopback servers and remove temp dirs.
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop(true);
  for (const dir of dirs.splice(0)) await cleanupTempDir(dir);
}, 30_000);

/** Loopback HTTP for Identity's routes: GET /health answers {"ok":true}; anything else 401. */
function identityServer() {
  const seen: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const { pathname } = new URL(request.url);
      seen.push(`${request.method} ${pathname}`);
      return pathname === "/health"
        ? Response.json({ ok: true })
        : Response.json({ error: "unauthorized" }, { status: 401 });
    },
  });
  servers.push(server);
  return { url: `http://127.0.0.1:${server.port}`, seen };
}

const IDENTITY_MODULE_CONFIG = (compile: boolean) => ({
  target: "generated",
  dist_dir: "dist",
  compile,
  url: { env: "CHAIN_IDENTITY_URL" },
  source: { kind: "openapi", path: "identity.openapi.json" },
  allow_loopback_http: true,
  operation_auth: {
    bind: { file_env: "IDENTITY_DEVICE_SECRET_FILE" },
    close: { file_env: "IDENTITY_BADGE_FILE" },
    refresh: { file_env: "IDENTITY_REFRESH_TOKEN_FILE" },
  },
  after_success: [
    {
      kind: "write_file_from_field",
      operation: "bind",
      from_field: "badge",
      to_file_env: "IDENTITY_BADGE_FILE",
      mode: "0600",
    },
    {
      kind: "write_file_from_field",
      operation: "bind",
      from_field: "refreshToken",
      to_file_env: "IDENTITY_REFRESH_TOKEN_FILE",
      mode: "0600",
    },
    { kind: "remove_file", operation: "close", file_env: "IDENTITY_BADGE_FILE" },
    { kind: "remove_file", operation: "close", file_env: "IDENTITY_REFRESH_TOKEN_FILE" },
  ],
});

async function identityProject(compile: boolean) {
  const dir = await makeShortTempDir("cg-t14-");
  dirs.push(dir);
  await Bun.write(join(dir, "identity.openapi.json"), Bun.file(identityOpenApi));
  const config = join(dir, "rex-codegen.toml");
  // TOML inline tables and arrays are written as JSON-compatible literals.
  const moduleConfig = Object.entries(IDENTITY_MODULE_CONFIG(compile))
    .map(([key, value]) => `${key} = ${toToml(value)}`)
    .join("\n");
  await Bun.write(
    config,
    `[inputs.identity]
loader = "module"
command = ${json([process.execPath, networkCli, "module-run"])}
timeout_ms = 120000

[inputs.identity.module_config]
${moduleConfig}

[generates."actions.lua"]
preset = "bundle"
`,
  );
  return {
    dir,
    config,
    lua: join(dir, "actions.lua"),
    dist: join(dir, "dist"),
    generate: (args: string[] = []) =>
      runCmd([process.execPath, cli, "generate", "--config", config, ...args], {
        timeoutMs: GENERATE_CAP_MS,
      }),
  };
}

function toToml(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(toToml).join(", ")}]`;
  if (value !== null && typeof value === "object") {
    return `{ ${Object.entries(value)
      .map(([key, item]) => `${key} = ${toToml(item)}`)
      .join(", ")} }`;
  }
  return json(value);
}

/** The env groups the generated Lua passes for one action: the literal before its timeout argument. */
function actionGroups(lua: string, method: string): string {
  const start = lua.indexOf(`"${method}", args, {`);
  expect(start, `no run_jsonrpc_action call for ${method}`).toBeGreaterThan(0);
  const line =
    lua
      .slice(start)
      .split("\n")
      .find((text) => text.includes("DEFS[1])")) ?? "";
  const match = /(\{ \{.*\} \}|\{\}), \d+, (?:true|false), DEFS\[1\]\)$/.exec(line);
  expect(match, `no env group literal for ${method}`).not.toBeNull();
  return match?.[1] ?? "";
}

const listDist = async (dist: string) => (await readdir(dist).catch(() => [] as string[])).sort();

test("AC-1 the engine refuses method_env_ref_groups naming an unknown method or an undeclared ref", async () => {
  for (const [label, groups, expected] of [
    [
      "unknown method",
      { nope: [["IDENTITY_TOKEN"]] },
      "method_env_ref_groups names unknown method nope",
    ],
    [
      "prototype key",
      { ["__proto__"]: [["IDENTITY_TOKEN"]] },
      "method_env_ref_groups names unknown method __proto__",
    ],
    [
      "undeclared ref",
      { bind: [["UNDECLARED_TOKEN"]] },
      "undeclared environment ref UNDECLARED_TOKEN",
    ],
  ] as const) {
    const dir = await makeShortTempDir("cg-t14-");
    dirs.push(dir);
    await Bun.write(
      join(dir, "doc.json"),
      Bun.file(join(REPO_ROOT, "openrpc/fixtures/identity.openrpc.json")),
    );
    const modulePath = join(dir, "module");
    await Bun.write(
      modulePath,
      `#!${process.execPath} --no-env-file
const request = JSON.parse(await Bun.stdin.text());
await Bun.write(Bun.stdout, JSON.stringify({
  protocol: request.protocol,
  services: [{ service_id: "identity", command: "./cli", argv_prefix: [], openrpc_path: "doc.json", env_ref_groups: [], method_env_ref_groups: JSON.parse(${json(json(groups))}), watch_paths: [] }],
}) + "\\n");
`,
    );
    await chmod(modulePath, 0o755);
    const config = join(dir, "rex-codegen.toml");
    await Bun.write(
      config,
      `[inputs.identity]
loader = "module"
command = "./module"
timeout_ms = 120000
module_config.auth.env = "IDENTITY_TOKEN"

[generates."actions.lua"]
preset = "bundle"
`,
    );
    for (const args of [[], ["--check"]]) {
      const result = await runCmd(
        [process.execPath, cli, "generate", "--config", config, ...args],
        {
          timeoutMs: GENERATE_CAP_MS,
        },
      );
      console.log(
        `AC-1 ${label} ${args[0] ?? "generate"} exit=${result.exitCode} ${result.stderr.trim()}`,
      );
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(`identity: ${expected}`);
      expect(await Bun.file(join(dir, "actions.lua")).exists()).toBe(false);
    }
  }
}, 930_000);

test.skipIf(luaToolSkip(REX_BIN))(
  "AC-1 per-method credential groups: bind refuses a missing device secret in Lua, health needs none",
  async () => {
    await requireToolVersion(requireRexBin(), ["version"], "rex 1.0.1");
    const identity = identityServer();
    const p = await identityProject(false);
    const generated = await p.generate();
    expect(generated.exitCode, generated.stderr).toBe(0);

    const checked = await runRexConfigCheck(p.lua, p.dir);
    expect(checked.exitCode, checked.stderr).toBe(0);
    expect(checked.parsed.diagnostics).toEqual([]);

    const files = {
      IDENTITY_BADGE_FILE: join(p.dir, "badge"),
      IDENTITY_REFRESH_TOKEN_FILE: join(p.dir, "refresh"),
    };
    for (const [label, env] of [
      ["device secret unset", { ...files, IDENTITY_DEVICE_SECRET_FILE: undefined }],
      ["device secret empty", { ...files, IDENTITY_DEVICE_SECRET_FILE: "" }],
      [
        "no credentials",
        {
          IDENTITY_DEVICE_SECRET_FILE: undefined,
          IDENTITY_BADGE_FILE: undefined,
          IDENTITY_REFRESH_TOKEN_FILE: undefined,
        },
      ],
    ] as const) {
      const tempDir = await makeShortTempDir("cg-t14r-");
      dirs.push(tempDir);
      const rex = await startIsolatedRex({
        configPath: p.lua,
        tempDir,
        env: { CHAIN_IDENTITY_URL: identity.url, ...env },
      });
      try {
        if (label !== "no credentials") {
          const before = identity.seen.length;
          const bind = await rex.doAction("identity_bind", BIND_ARGS);
          const refused = parseLuaActionError(bind.stderr);
          console.log(
            `AC-1 ${label}: identity_bind exit=${bind.exitCode} error=${json(refused)} http=${identity.seen.length - before}`,
          );
          expect(bind.exitCode).not.toBe(0);
          expect(refused).toEqual({
            ok: false,
            error: "config_refused",
            reason: "missing_env_ref",
          });
          expect(identity.seen.length).toBe(before);
        }
        const before = identity.seen.length;
        const health = await rex.doAction("identity_health");
        console.log(
          `AC-1 ${label}: identity_health exit=${health.exitCode} stdout=${health.stdout.trim()} http=${json(identity.seen.slice(before))}`,
        );
        expect(health.exitCode, health.stderr).toBe(0);
        expect(JSON.parse(unwrapRexStringStdout(health.stdout))).toEqual({ ok: true });
        expect(identity.seen.slice(before)).toEqual(["GET /health"]);
      } finally {
        await rex.stop();
      }
    }
    const moduleRun = await runCmd([process.execPath, networkCli, "module-run"], {
      cwd: p.dir,
      stdinText: `${json({
        protocol: "clever-girl-module/v1",
        mode: "check",
        input_id: "identity",
        config_dir: p.dir,
        release: false,
        module_config: IDENTITY_MODULE_CONFIG(false),
      })}\n`,
      timeoutMs: 120_000,
    });
    expect(moduleRun.exitCode, moduleRun.stderr).toBe(0);
    const [service] = JSON.parse(moduleRun.stdout).services;
    console.log(
      `AC-1 module-run env_ref_groups=${json(service.env_ref_groups)} method_env_ref_groups=${json(service.method_env_ref_groups)}`,
    );
    expect(service.env_ref_groups).toEqual([["CHAIN_IDENTITY_URL"]]);
    expect(service.method_env_ref_groups).toEqual({
      bind: [
        ["IDENTITY_DEVICE_SECRET_FILE"],
        ["IDENTITY_BADGE_FILE"],
        ["IDENTITY_REFRESH_TOKEN_FILE"],
      ],
      close: [["IDENTITY_BADGE_FILE"], ["IDENTITY_REFRESH_TOKEN_FILE"]],
      refresh: [["IDENTITY_REFRESH_TOKEN_FILE"]],
    });

    const lua = await Bun.file(p.lua).text();
    const groups = Object.fromEntries(
      ["bind", "close", "health", "refresh"].map((method) => [method, actionGroups(lua, method)]),
    );
    console.log(`AC-1 Lua env groups ${json(groups)}`);
    expect(groups).toEqual({
      bind: '{ { "CHAIN_IDENTITY_URL" }, { "IDENTITY_DEVICE_SECRET_FILE" }, { "IDENTITY_BADGE_FILE" }, { "IDENTITY_REFRESH_TOKEN_FILE" } }',
      close:
        '{ { "CHAIN_IDENTITY_URL" }, { "IDENTITY_BADGE_FILE" }, { "IDENTITY_REFRESH_TOKEN_FILE" } }',
      health: '{ { "CHAIN_IDENTITY_URL" } }',
      refresh: '{ { "CHAIN_IDENTITY_URL" }, { "IDENTITY_REFRESH_TOKEN_FILE" } }',
    });
  },
  720_000,
);

test("AC-2 generate --release forwards release: only an explicit release with compile=true writes binaries", async () => {
  const identity = identityServer();
  const p = await identityProject(true);
  const snapshotProject = async () => {
    const entries = [".", ...(await readdir(p.dir, { recursive: true })).sort()];
    return Promise.all(
      entries.map(async (entry) => {
        const path = join(p.dir, entry);
        const metadata = await lstat(path);
        const { ino, mode, mtimeMs, ctimeMs, size } = metadata;
        const sha256 = metadata.isFile()
          ? new Bun.CryptoHasher("sha256").update(await Bun.file(path).arrayBuffer()).digest("hex")
          : undefined;
        return { entry, ino, mode, mtimeMs, ctimeMs, size, sha256 };
      }),
    );
  };
  const step = async (args: string[], exit: number, stderr = "") => {
    const result = await p.generate(args);
    const lua = await Bun.file(p.lua)
      .text()
      .catch(() => "");
    const command = /command = "([^"]+)"/.exec(lua)?.[1] ?? "";
    console.log(
      `AC-2 ${args.join(" ") || "generate"} exit=${result.exitCode} dist=${json(await listDist(p.dist))} command=${command.replace(p.dir, "<dir>")} ${result.stderr.trim()}`,
    );
    expect(result.exitCode, result.stderr).toBe(exit);
    if (stderr) expect(result.stderr).toBe(stderr);
    return command;
  };
  const script = join(p.dir, "generated/cli/index.ts");
  const binary = join(p.dist, "identity");

  expect(await step([], 0)).toBe(script);
  expect(await listDist(p.dist)).toEqual([]);
  expect(await step(["--check"], 0)).toBe(script);
  expect(await listDist(p.dist)).toEqual([]);
  expect(await step(["--release"], 0)).toBe(binary);
  expect(await listDist(p.dist)).toEqual(["identity", "identity.sha256"]);
  const built = await stat(binary);
  expect(built.mode & 0o777).toBe(0o755);
  expect(await step(["--check", "--release"], 0)).toBe(binary);
  expect((await stat(binary)).mtimeMs).toBe(built.mtimeMs);
  const beforeWatch = await snapshotProject();
  expect(
    await step(
      ["--release", "--watch"],
      1,
      "Use --release with generate or --check, not --watch\n",
    ),
  ).toBe(binary);
  const afterWatch = await snapshotProject();
  expect(afterWatch, "rejected release/watch command changed project files").toEqual(beforeWatch);
  console.log(
    `AC-2 rejected release/watch left project entries unchanged: ${json(afterWatch.map(({ entry }) => entry))}`,
  );

  const discover = await runCmd([binary], {
    env: {},
    stdinText: '{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}\n',
  });
  expect(discover.exitCode, discover.stderr).toBe(0);
  expect(JSON.parse(discover.stdout).result).toEqual(
    await Bun.file(join(p.dir, "generated/identity.openrpc.json")).json(),
  );
  const health = await runCmd([binary], {
    env: { CHAIN_IDENTITY_URL: identity.url },
    stdinText: '{"jsonrpc":"2.0","id":2,"method":"health"}\n',
  });
  console.log(`AC-2 compiled binary health: ${health.stdout.trim()} http=${json(identity.seen)}`);
  expect(JSON.parse(health.stdout).result).toEqual({ ok: true });
  expect(identity.seen).toEqual(["GET /health"]);

  const scriptOnly = await identityProject(false);
  const result = await scriptOnly.generate(["--release"]);
  expect(result.exitCode, result.stderr).toBe(0);
  console.log(`AC-2 compile=false --release dist=${json(await listDist(scriptOnly.dist))}`);
  expect(await listDist(scriptOnly.dist)).toEqual([]);
  expect(await Bun.file(scriptOnly.lua).text()).toContain(
    `command = "${join(scriptOnly.dir, "generated/cli/index.ts")}"`,
  );
}, 1_050_000);
