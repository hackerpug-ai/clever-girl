import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readdir, readlink, realpath, symlink } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  type BuildRexModuleInput,
  buildRexModule,
  DEFAULT_USER_AGENT,
  type inspectTrpcRouter,
} from "../src/index.ts";
import {
  luaToolSkip,
  makeRuntimeToken,
  makeTempDir,
  makeUuidV4,
  removeTempDirs,
  runCmd,
  sha256Hex,
  startIsolatedRex,
  stopManagedProcs,
  writeManyOpsRouter,
} from "./e2e-helpers.ts";

const PACKAGE_ROOT = path.resolve(import.meta.dir, "..");
const CLI_PATH = path.resolve(PACKAGE_ROOT, "src", "cli.ts");
const TRPC_SERVER_IMPORT = path.resolve(PACKAGE_ROOT, "node_modules", "@trpc/server");
const ZOD_IMPORT = path.resolve(PACKAGE_ROOT, "node_modules", "zod");
const LUAC_BIN = Bun.which("luac5.1") ?? Bun.which("luac");
const REX_BIN = Bun.which("rex");

const DEFAULT_KAMINO_BUN = "/usr/local/libexec/kamino-bun/bun";
const MAX_FILE_BYTES = 524_288;
const MAX_FOLDER_BYTES = 786_432;

/** Kamino's module loader. */
const KAMINO_MODULE_LOADER_LUA = `-- Kamino module loader. Kamino writes this file because the configuration lists
-- rex.modules. The rex.folder's own init.lua is folder-init.lua beside it, unchanged.
local root = debug.getinfo(1, "S").source:match("^@?(.+)/init%.lua$")
if root == nil then error("kamino: cannot find the folder of init.lua", 0) end
local function read_json(path)
  local fh = io.open(path, "r")
  if fh == nil then error("kamino: cannot read " .. path, 0) end
  local text = fh:read("*a")
  fh:close()
  return rex.json.decode(text)
end
dofile(root .. "/folder-init.lua")
for _, name in ipairs(read_json(root .. "/modules/index.json").modules) do
  local dir = root .. "/modules/" .. name
  local chunk, err = loadfile(dir .. "/" .. read_json(dir .. "/manifest.json").entry)
  if chunk == nil then error(err, 0) end
  chunk(dir)
end
`;

const EXPECTED_MODULE_ACTIONS = [
  "alpha_echo",
  "alpha_ping",
  "beta_admin_get",
  "beta_admin_list",
  "beta_get",
  "beta_list",
  "identity_close",
  "identity_refresh",
] as const;

type RecordedRequest = {
  readonly method: string;
  readonly pathname: string;
  readonly authorization: string | null;
  readonly userAgent: string | null;
};

type LiveFixtureServer = {
  readonly server: Bun.Server<undefined>;
  readonly port: number;
  readonly requests: RecordedRequest[];
  readonly setOnRequest: (hook: (() => Promise<void> | void) | null) => void;
};

type ObservedLiveProcess = {
  readonly pid: number;
  readonly cwd: string;
  readonly command: string;
};

async function inspectLiveProcessCwd(
  requiredSubstrings: readonly string[],
): Promise<ObservedLiveProcess | null> {
  if (process.platform === "linux") {
    const entries = await readdir("/proc");
    for (const entry of entries) {
      if (!/^\d+$/.test(entry)) continue;
      const pid = Number(entry);
      if (pid === process.pid) continue;
      try {
        const rawCmd = await Bun.file(`/proc/${entry}/cmdline`).text();
        const command = rawCmd.replace(/\0+/g, " ").trim();
        if (requiredSubstrings.every((part) => command.includes(part))) {
          const cwd = await readlink(`/proc/${entry}/cwd`);
          return { pid, cwd, command };
        }
      } catch {
        // process exited or unreadable
      }
    }
    return null;
  }

  const psRes = await runCmd(["ps", "-axww", "-o", "pid=,command="]);
  if (psRes.exitCode !== 0) return null;
  for (const line of psRes.stdout.split("\n")) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (match === null) continue;
    const pid = Number(match[1]);
    const command = match[2] ?? "";
    if (pid === process.pid) continue;
    if (!requiredSubstrings.every((part) => command.includes(part))) continue;
    const lsofRes = await runCmd(["lsof", "-a", "-p", String(pid), "-d", "cwd", "-Fn"]);
    if (lsofRes.exitCode !== 0) continue;
    const cwdLine = lsofRes.stdout.split("\n").find((entry) => entry.startsWith("n"));
    if (cwdLine === undefined) continue;
    return { pid, cwd: cwdLine.slice(1), command };
  }
  return null;
}

const activeServers: Bun.Server<undefined>[] = [];

afterEach(async () => {
  await stopManagedProcs();
  while (activeServers.length > 0) {
    activeServers.pop()?.stop(true);
  }
  await removeTempDirs();
});

function sha256BytesHex(bytes: Uint8Array): string {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(bytes);
  return hasher.digest("hex");
}

function renderAlphaRouterSource(extraOptionalField = false): string {
  const extraInputLine = extraOptionalField ? "      note: z.string().optional()," : "";
  return [
    `import { initTRPC } from ${JSON.stringify(TRPC_SERVER_IMPORT)};`,
    `import { z } from ${JSON.stringify(ZOD_IMPORT)};`,
    "",
    "const t = initTRPC.create({ isDev: false });",
    "",
    "export const router = t.router({",
    "  ping: t.procedure",
    '    .meta({ title: "Alpha ping", description: "Ping alpha service", keywords: "alpha ping" })',
    "    .input(z.object({",
    "      name: z.string(),",
    ...(extraInputLine.length > 0 ? [extraInputLine] : []),
    "    }))",
    "    .output(z.object({",
    "      pong: z.string(),",
    "      items: z.array(z.string()),",
    "    }))",
    "    .query(({ input }) => ({ pong: input.name, items: [] })),",
    "  echo: t.procedure",
    '    .meta({ title: "Alpha echo", description: "Echo text through alpha", keywords: "alpha echo" })',
    "    .input(z.object({ text: z.string().min(1) }))",
    "    .output(z.object({ echoed: z.string() }))",
    "    .mutation(({ input }) => ({ echoed: input.text })),",
    "});",
    "",
  ].join("\n");
}

function renderBetaRouterSource(): string {
  return [
    `import { initTRPC } from ${JSON.stringify(TRPC_SERVER_IMPORT)};`,
    `import { z } from ${JSON.stringify(ZOD_IMPORT)};`,
    "",
    "const t = initTRPC.create({ isDev: false });",
    "",
    "export const router = t.router({",
    "  list: t.procedure",
    '    .meta({ title: "Beta list", description: "List beta entries", keywords: "beta list" })',
    "    .input(z.object({ prefix: z.string().optional() }))",
    "    .output(z.object({ service: z.string(), items: z.array(z.string()) }))",
    '    .query(({ input }) => ({ service: "beta", items: input.prefix ? [input.prefix] : ["one", "two"] })),',
    "  get: t.procedure",
    '    .meta({ title: "Beta get", description: "Get one beta entry", keywords: "beta get" })',
    "    .input(z.object({ id: z.string().min(1) }))",
    "    .output(z.object({ id: z.string(), found: z.literal(true) }))",
    "    .query(({ input }) => ({ id: input.id, found: true as const })),",
    "});",
    "",
  ].join("\n");
}

function renderIdentityRouterSource(): string {
  return [
    `import { initTRPC } from ${JSON.stringify(TRPC_SERVER_IMPORT)};`,
    `import { z } from ${JSON.stringify(ZOD_IMPORT)};`,
    "",
    "const t = initTRPC.create({ isDev: false });",
    "",
    "export const router = t.router({",
    "  health: t.procedure",
    '    .meta({ title: "Identity health", description: "Check identity health", keywords: "identity health" })',
    "    .input(z.object({}))",
    "    .output(z.object({ ok: z.literal(true) }))",
    "    .query(() => ({ ok: true as const })),",
    "  bind: t.procedure",
    '    .meta({ title: "Identity bind", description: "Bind identity session", keywords: "identity bind" })',
    "    .input(z.object({ role: z.string().optional() }))",
    "    .output(z.object({ bound: z.literal(true) }))",
    "    .mutation(() => ({ bound: true as const })),",
    "  close: t.procedure",
    '    .meta({ title: "Identity close", description: "Close identity session", keywords: "identity close" })',
    "    .input(z.object({ instance: z.string().optional() }))",
    "    .output(z.object({ closed: z.literal(true) }))",
    "    .mutation(() => ({ closed: true as const })),",
    "  refresh: t.procedure",
    '    .meta({ title: "Identity refresh", description: "Refresh identity token", keywords: "identity refresh" })',
    "    .input(z.object({}))",
    "    .output(z.object({ refreshed: z.literal(true) }))",
    "    .mutation(() => ({ refreshed: true as const })),",
    "});",
    "",
  ].join("\n");
}

async function startFixtureServer(modulePath: string): Promise<LiveFixtureServer> {
  const loaded = (await import(pathToFileURL(modulePath).href)) as {
    router: Parameters<typeof inspectTrpcRouter>[0];
  };
  const { fetchRequestHandler } = await import("@trpc/server/adapters/fetch");
  const requests: RecordedRequest[] = [];
  let onRequest: (() => Promise<void> | void) | null = null;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const parsed = new URL(req.url);
      requests.push({
        method: req.method,
        pathname: parsed.pathname,
        authorization: req.headers.get("authorization"),
        userAgent: req.headers.get("user-agent"),
      });
      if (onRequest !== null) {
        await onRequest();
      }
      return fetchRequestHandler({
        endpoint: "/trpc",
        req,
        router: loaded.router as never,
        createContext: (() => ({})) as never,
        allowBatching: false,
      });
    },
  });
  const port = server.port;
  if (port === undefined) {
    server.stop(true);
    throw new Error("Bun.serve did not bind a loopback port");
  }
  activeServers.push(server);
  return {
    server,
    port,
    requests,
    setOnRequest: (hook) => {
      onRequest = hook;
    },
  };
}

type ThreeConfigsFixture = {
  readonly rootDir: string;
  readonly configPaths: readonly [string, string, string];
  readonly routerPaths: {
    readonly alpha: string;
    readonly beta: string;
    readonly identity: string;
  };
  readonly uuids: {
    readonly alpha: string;
    readonly beta: string;
    readonly betaAdmin: string;
    readonly identity: string;
  };
  readonly configs: readonly [
    BuildRexModuleInput["sources"][number],
    BuildRexModuleInput["sources"][number],
    BuildRexModuleInput["sources"][number],
  ];
  readonly servers: {
    readonly alpha: LiveFixtureServer;
    readonly beta: LiveFixtureServer;
    readonly identity: LiveFixtureServer;
  };
};

async function writeThreeConfigsIn(
  rootDir: string,
  options: {
    readonly uuids?: {
      readonly alpha: string;
      readonly beta: string;
      readonly betaAdmin: string;
      readonly identity: string;
    };
    readonly ports?: { readonly alpha: number; readonly beta: number; readonly identity: number };
  } = {},
): Promise<
  Omit<ThreeConfigsFixture, "servers"> & { readonly servers?: ThreeConfigsFixture["servers"] }
> {
  const svcADir = path.join(rootDir, "svc-a");
  const svcBDir = path.join(rootDir, "svc-b");
  const svcIDir = path.join(rootDir, "svc-i");
  await mkdir(svcADir, { recursive: true });
  await mkdir(svcBDir, { recursive: true });
  await mkdir(svcIDir, { recursive: true });

  const alphaRouter = path.join(svcADir, "router.ts");
  const betaRouter = path.join(svcBDir, "router.ts");
  const identityRouter = path.join(svcIDir, "router.ts");
  await Bun.write(alphaRouter, renderAlphaRouterSource());
  await Bun.write(betaRouter, renderBetaRouterSource());
  await Bun.write(identityRouter, renderIdentityRouterSource());

  let servers: ThreeConfigsFixture["servers"] | undefined;
  let ports = options.ports;
  if (ports === undefined) {
    const [alphaSrv, betaSrv, identitySrv] = await Promise.all([
      startFixtureServer(alphaRouter),
      startFixtureServer(betaRouter),
      startFixtureServer(identityRouter),
    ]);
    servers = { alpha: alphaSrv, beta: betaSrv, identity: identitySrv };
    ports = { alpha: alphaSrv.port, beta: betaSrv.port, identity: identitySrv.port };
  }

  const uuids = options.uuids ?? {
    alpha: makeUuidV4(),
    beta: makeUuidV4(),
    betaAdmin: makeUuidV4(),
    identity: makeUuidV4(),
  };

  const configA = {
    mode: "bundled" as const,
    url: `http://127.0.0.1:${ports.alpha}/trpc`,
    allowLoopbackHttp: true,
    userAgent: "ignored-alpha-agent/1",
    timeoutMs: 12_000,
    services: [
      {
        uuid: uuids.alpha,
        name: "alpha",
        module: "./router.ts",
        exportName: "router",
      },
    ],
  };

  const configB = {
    mode: "bundled" as const,
    url: `http://127.0.0.1:${ports.beta}/trpc`,
    allowLoopbackHttp: true,
    timeoutMs: 25_000,
    maxResponseBytes: 262_144,
    services: [
      {
        uuid: uuids.beta,
        name: "beta",
        module: "./router.ts",
        exportName: "router",
      },
      {
        uuid: uuids.betaAdmin,
        name: "beta-admin",
        auth: { ref: "CG_MODULE_TOKEN" },
        module: "./router.ts",
        exportName: "router",
      },
    ],
  };

  const configI = {
    mode: "bundled" as const,
    url: `http://127.0.0.1:${ports.identity}/trpc`,
    allowLoopbackHttp: true,
    services: [
      {
        uuid: uuids.identity,
        name: "identity",
        operationAuth: {
          health: { ref: "CG_ID_HEALTH_TOKEN" },
          bind: { ref: "CG_ID_BIND_TOKEN" },
          close: { ref: "CG_ID_CLOSE_TOKEN" },
          refresh: { ref: "CG_ID_REFRESH_TOKEN" },
        },
        module: "./router.ts",
        exportName: "router",
      },
    ],
  };

  const configAPath = path.join(svcADir, "config.ts");
  const configBPath = path.join(svcBDir, "config.ts");
  const configIPath = path.join(svcIDir, "config.ts");
  await Bun.write(configAPath, `export default ${JSON.stringify(configA, null, 2)};\n`);
  await Bun.write(configBPath, `export default ${JSON.stringify(configB, null, 2)};\n`);
  await Bun.write(configIPath, `export default ${JSON.stringify(configI, null, 2)};\n`);

  return {
    rootDir,
    configPaths: [configAPath, configBPath, configIPath],
    routerPaths: { alpha: alphaRouter, beta: betaRouter, identity: identityRouter },
    uuids,
    configs: [
      { config: configA, baseDir: svcADir },
      { config: configB, baseDir: svcBDir },
      { config: configI, baseDir: svcIDir },
    ],
    ...(servers !== undefined ? { servers } : {}),
  };
}

async function createThreeConfigsFixture(prefix: string): Promise<ThreeConfigsFixture> {
  const rootDir = await makeTempDir(prefix);
  const created = await writeThreeConfigsIn(rootDir);
  if (created.servers === undefined) {
    throw new Error("Expected live fixture servers");
  }
  return { ...created, servers: created.servers };
}

async function snapshotDir(dir: string): Promise<Record<string, string>> {
  const entries = (await readdir(dir)).sort();
  const snap: Record<string, string> = {};
  for (const name of entries) {
    const bytes = await Bun.file(path.join(dir, name)).bytes();
    snap[name] = sha256BytesHex(bytes);
  }
  return snap;
}

function extractLuaActionNames(luaText: string): string[] {
  const matches = [...luaText.matchAll(/rex\.action\(\{\s*\n\s*name\s*=\s*"([^"]+)"/g)];
  return matches.map((m) => m[1] ?? "").sort();
}

describe("Kamino Rex modules", () => {
  test("Rex module AC-27: builds manifest, Lua, and minified bundle from three configs via CLI and API", async () => {
    const fixture = await createThreeConfigsFixture("cg-mod-ac27-");
    const runtimeToken = makeRuntimeToken("cg-mod");
    const cliOutDir = path.join(fixture.rootDir, "out-cli");
    const apiOutDir = path.join(fixture.rootDir, "out-api");

    const cliEnv: Record<string, string> = {
      ...(process.env as Record<string, string>),
      CG_MODULE_TOKEN: runtimeToken,
    };

    const cliRes = await runCmd(
      [
        "bun",
        CLI_PATH,
        "module",
        "--name",
        "fixture-actions",
        "--config",
        fixture.configPaths[0],
        "--config",
        fixture.configPaths[1],
        "--config",
        fixture.configPaths[2],
        "--out-dir",
        cliOutDir,
        "--exclude",
        "identity_health",
        "--exclude",
        "identity_bind",
        "--reserve",
        "identity",
      ],
      { env: cliEnv },
    );
    expect({ exitCode: cliRes.exitCode, stderr: cliRes.stderr }).toEqual({
      exitCode: 0,
      stderr: "",
    });

    const cliJson = JSON.parse(cliRes.stdout.trim()) as {
      ok?: unknown;
      module?: unknown;
      actions?: unknown;
      files?: Array<{ path: string; sha256: string; bytes: number }>;
    };
    expect(cliJson.ok).toBe(true);
    expect(cliJson.module).toBe("fixture-actions");
    expect(cliJson.actions).toBe(8);
    expect(cliJson.files).toHaveLength(3);

    const apiRes = await buildRexModule({
      name: "fixture-actions",
      sources: fixture.configs,
      outDir: apiOutDir,
      exclude: ["identity_health", "identity_bind"],
      reserved: ["identity"],
    });
    expect(apiRes.ok).toBe(true);
    if (!apiRes.ok) return;
    expect(apiRes.actions).toEqual([...EXPECTED_MODULE_ACTIONS]);
    expect(apiRes.files).toHaveLength(3);

    const expectedFileOrder = [
      "manifest.json",
      "fixture-actions.lua",
      "fixture-actions.js",
    ] as const;
    const expectedApiFiles = await Promise.all(
      expectedFileOrder.map(async (fileName) => {
        const filePath = path.join(apiOutDir, fileName);
        const diskBytes = await Bun.file(filePath).bytes();
        return { path: filePath, bytes: diskBytes, sha256: sha256BytesHex(diskBytes) };
      }),
    );
    expect(apiRes.files.map((f) => ({ path: f.path, sha256: f.sha256 }))).toEqual(
      expectedApiFiles.map((f) => ({ path: f.path, sha256: f.sha256 })),
    );
    for (const [i, expectedFile] of expectedApiFiles.entries()) {
      const actualFile = apiRes.files[i];
      expect(actualFile).toBeDefined();
      if (actualFile !== undefined) {
        expect(Buffer.compare(actualFile.bytes, expectedFile.bytes)).toBe(0);
      }
    }

    const expectedCliFiles = await Promise.all(
      expectedFileOrder.map(async (fileName) => {
        const filePath = path.join(cliOutDir, fileName);
        const diskBytes = await Bun.file(filePath).bytes();
        return {
          path: filePath,
          sha256: sha256BytesHex(diskBytes),
          bytes: diskBytes.byteLength,
        };
      }),
    );
    expect(cliJson.files).toEqual(expectedCliFiles);

    // Module folder holds exactly 3 files, no .entries or extra file.
    const cliEntries = (await readdir(cliOutDir)).sort();
    const apiEntries = (await readdir(apiOutDir)).sort();
    expect(cliEntries).toEqual(["fixture-actions.js", "fixture-actions.lua", "manifest.json"]);
    expect(apiEntries).toEqual(cliEntries);

    let totalBytes = 0;
    for (const fileName of cliEntries) {
      const cliBytes = await Bun.file(path.join(cliOutDir, fileName)).bytes();
      const apiBytes = await Bun.file(path.join(apiOutDir, fileName)).bytes();
      expect(Buffer.compare(cliBytes, apiBytes)).toBe(0);
      expect(cliBytes.byteLength).toBeGreaterThan(0);
      expect(cliBytes.byteLength).toBeLessThanOrEqual(MAX_FILE_BYTES);
      totalBytes += cliBytes.byteLength;
    }
    expect(totalBytes).toBeLessThanOrEqual(MAX_FOLDER_BYTES);

    // Manifest check.
    const manifestPath = path.join(cliOutDir, "manifest.json");
    const manifestText = await Bun.file(manifestPath).text();
    expect(manifestText.endsWith("\n")).toBe(true);
    const manifest = JSON.parse(manifestText) as Record<string, unknown>;
    expect(Object.keys(manifest).sort()).toEqual(["actions", "entry", "version"]);
    expect(manifest.version).toBe(1);
    expect(manifest.entry).toBe("fixture-actions.lua");
    expect(manifest.actions).toEqual([...EXPECTED_MODULE_ACTIONS]);

    // Lua check.
    const luaPath = path.join(cliOutDir, "fixture-actions.lua");
    const luaText = await Bun.file(luaPath).text();
    const luaLines = luaText.split("\n");
    expect(luaLines[0]).toBe("local MODULE_DIR = ...");
    expect(luaLines[1]).toContain("MODULE_DIR");
    expect(extractLuaActionNames(luaText)).toEqual([...EXPECTED_MODULE_ACTIONS]);
    expect(luaText).not.toContain("identity_health");
    expect(luaText).not.toContain("identity_bind");
    expect(luaText.match(/rex\.exec\(/g)?.length ?? 0).toBe(1);
    const runActionIdx = luaText.indexOf("local function run_action(");
    const execIdx = luaText.indexOf("rex.exec(");
    const firstActionIdx = luaText.indexOf("rex.action({");
    expect(runActionIdx).toBeGreaterThan(-1);
    expect(execIdx).toBeGreaterThan(runActionIdx);
    expect(firstActionIdx).toBeGreaterThan(execIdx);
    expect(luaText).toContain(`"${DEFAULT_KAMINO_BUN}"`);
    expect(luaText).toContain('"--no-install"');
    expect(luaText).toContain('MODULE_DIR .. "/fixture-actions.js"');
    expect(luaText).toContain('cwd = "/"');
    expect(luaText).toContain("clear_env = true");
    expect(luaText).toContain('BUN_RUNTIME_TRANSPILER_CACHE_PATH = "0"');
    expect(luaText).toContain("local TIMEOUT_1 = 12");
    expect(luaText).toContain("local TIMEOUT_2 = 25");

    if (!luaToolSkip(LUAC_BIN)) {
      if (LUAC_BIN === null) throw new Error("luac binary required for AC-27 Lua syntax check");
      const luacRes = await runCmd([LUAC_BIN, "-p", luaPath]);
      expect(luacRes.exitCode).toBe(0);
    }

    // Bundle check: no package import left, no credential value leaked, env ref name present.
    const jsPath = path.join(cliOutDir, "fixture-actions.js");
    const jsText = await Bun.file(jsPath).text();
    const transpiler = new Bun.Transpiler({ loader: "js" });
    expect(transpiler.scanImports(jsText)).toEqual([]);
    expect(manifestText).not.toContain(runtimeToken);
    expect(luaText).not.toContain(runtimeToken);
    expect(jsText).not.toContain(runtimeToken);
    expect(jsText).toContain("CG_MODULE_TOKEN");
    expect(jsText).not.toContain("./router.ts");
    expect(jsText).not.toContain("CG_ID_HEALTH_TOKEN");
    expect(jsText).not.toContain("CG_ID_BIND_TOKEN");
    expect(jsText).toContain("CG_ID_CLOSE_TOKEN");
    expect(jsText).toContain("CG_ID_REFRESH_TOKEN");

    // Bundle execution with real Bun, --no-install, cwd="/", empty env={}.
    const versionRes = await runCmd([process.execPath, "--no-install", jsPath, "--version"], {
      cwd: "/",
      env: {},
    });
    expect(versionRes.exitCode).toBe(0);
    expect(versionRes.stderr).toBe("");
    expect(versionRes.stdout).toBe('{"name":"fixture-actions","schemaVersion":1}\n');

    const shortVersionRes = await runCmd([process.execPath, "--no-install", jsPath, "-v"], {
      cwd: "/",
      env: {},
    });
    expect(shortVersionRes.exitCode).toBe(0);
    expect(shortVersionRes.stdout).toBe('{"name":"fixture-actions","schemaVersion":1}\n');

    const pingRes = await runCmd(
      [process.execPath, "--no-install", jsPath, "call", fixture.uuids.alpha, "ping"],
      { cwd: "/", env: {}, stdinText: JSON.stringify({ name: "ada" }) },
    );
    expect({ exitCode: pingRes.exitCode, stderr: pingRes.stderr }).toEqual({
      exitCode: 0,
      stderr: "",
    });
    expect(JSON.parse(pingRes.stdout)).toEqual({ pong: "ada", items: [] });
    expect(fixture.servers.alpha.requests).toHaveLength(1);
    expect(fixture.servers.alpha.requests[0]?.userAgent).toBe(DEFAULT_USER_AGENT);

    const excludedRes = await runCmd(
      [process.execPath, "--no-install", jsPath, "call", fixture.uuids.identity, "health"],
      { cwd: "/", env: {}, stdinText: "{}" },
    );
    expect(excludedRes.exitCode).toBe(1);
    expect(excludedRes.stdout).toBe("");
    expect(JSON.parse(excludedRes.stderr.trim())).toEqual({
      ok: false,
      error: "unknown_operation",
      reason: "unknown_name",
    });

    const excludedBindRes = await runCmd(
      [process.execPath, "--no-install", jsPath, "call", fixture.uuids.identity, "bind"],
      { cwd: "/", env: {}, stdinText: "{}" },
    );
    expect(excludedBindRes.exitCode).toBe(1);
    expect(JSON.parse(excludedBindRes.stderr.trim())).toEqual({
      ok: false,
      error: "unknown_operation",
      reason: "unknown_name",
    });

    // Ignored files such as README.md in the module folder are allowed and preserved.
    await Bun.write(path.join(cliOutDir, "README.md"), "# Module docs\n");
    const rebuildWithReadme = await runCmd([
      "bun",
      CLI_PATH,
      "module",
      "--name",
      "fixture-actions",
      "--config",
      fixture.configPaths[0],
      "--config",
      fixture.configPaths[1],
      "--config",
      fixture.configPaths[2],
      "--out-dir",
      cliOutDir,
      "--exclude",
      "identity_health",
      "--exclude",
      "identity_bind",
      "--reserve",
      "identity",
    ]);
    expect(rebuildWithReadme.exitCode).toBe(0);
    expect(await Bun.file(path.join(cliOutDir, "README.md")).text()).toBe("# Module docs\n");

    console.log(
      `AC-27 observation: alphaPort=${fixture.servers.alpha.port} alphaReqs=${fixture.servers.alpha.requests.length} totalBytes=${totalBytes} actions=${EXPECTED_MODULE_ACTIONS.length} version=${versionRes.stdout.trim()} ping=${pingRes.stdout.trim()} excludedError=${excludedRes.stderr.trim()}`,
    );
  }, 120_000);

  test("Rex module AC-27: refuses all invalid inputs, caps, and stale module files without writing", async () => {
    const fixture = await createThreeConfigsFixture("cg-mod-ac27-refuse-");
    const baseArgs = [
      "bun",
      CLI_PATH,
      "module",
      "--name",
      "fixture-actions",
      "--config",
      fixture.configPaths[0],
      "--config",
      fixture.configPaths[1],
      "--config",
      fixture.configPaths[2],
    ];

    const assertRefusal = async (
      label: string,
      args: string[],
      outDir: string,
      expectedError: string,
      expectedNeedles: readonly string[],
      initialFiles: readonly string[] = [],
      forbiddenNeedles: readonly string[] = [],
    ) => {
      const res = await runCmd([...args, "--out-dir", outDir]);
      expect({ label, exitCode: res.exitCode, stdout: res.stdout }).toEqual({
        label,
        exitCode: 1,
        stdout: "",
      });
      const parsed = JSON.parse(res.stderr.trim()) as {
        ok?: unknown;
        error?: unknown;
        message?: unknown;
      };
      expect(parsed.ok).toBe(false);
      expect(parsed.error).toBe(expectedError);
      expect(typeof parsed.message).toBe("string");
      const message = String(parsed.message);
      for (const needle of expectedNeedles) {
        expect(message).toContain(needle);
      }
      for (const secret of forbiddenNeedles) {
        expect(res.stderr).not.toContain(secret);
      }
      if (initialFiles.length === 0) {
        expect(existsSync(outDir)).toBe(false);
      } else {
        expect((await readdir(outDir)).sort()).toEqual([...initialFiles].sort());
      }
    };

    // 1. Unknown --exclude name.
    await assertRefusal(
      "exclude-ghost",
      [...baseArgs, "--exclude", "identity_ghost"],
      path.join(fixture.rootDir, "refuse-1"),
      "unknown_excluded_action",
      ["identity_ghost"],
    );

    // 2. --reserve conflict with a generated action.
    await assertRefusal(
      "reserve-conflict",
      [
        ...baseArgs,
        "--exclude",
        "identity_health",
        "--exclude",
        "identity_bind",
        "--reserve",
        "identity_close",
      ],
      path.join(fixture.rootDir, "refuse-2"),
      "reserved_action_conflict",
      ["identity_close"],
    );

    // 3. Router of 129 operations (> 128 action cap).
    const dir129 = path.join(fixture.rootDir, "svc-129");
    await mkdir(dir129, { recursive: true });
    await writeManyOpsRouter(dir129, 129);
    const cfg129Path = path.join(dir129, "config.ts");
    await Bun.write(
      cfg129Path,
      `export default ${JSON.stringify({
        mode: "bundled",
        url: "https://example.com/trpc",
        services: [
          { uuid: makeUuidV4(), name: "many", module: "./router.ts", exportName: "router" },
        ],
      })};\n`,
    );
    await assertRefusal(
      "too-many-actions",
      ["bun", CLI_PATH, "module", "--name", "fixture-actions", "--config", cfg129Path],
      path.join(fixture.rootDir, "refuse-3"),
      "too_many_actions",
      ["129"],
    );

    // 4. Service whose action name is longer than 64 characters.
    const dirLong = path.join(fixture.rootDir, "svc-long");
    await mkdir(dirLong, { recursive: true });
    const longPrefix = "a".repeat(40);
    const longOp = "b".repeat(30);
    const expectedLongAction = `${longPrefix}_${longOp}`;
    await Bun.write(
      path.join(dirLong, "router.ts"),
      [
        `import { initTRPC } from ${JSON.stringify(TRPC_SERVER_IMPORT)};`,
        `import { z } from ${JSON.stringify(ZOD_IMPORT)};`,
        "const t = initTRPC.create({ isDev: false });",
        "export const router = t.router({",
        `  ${longOp}: t.procedure.input(z.object({})).query(() => ({ ok: true })),`,
        "});",
        "",
      ].join("\n"),
    );
    const cfgLongPath = path.join(dirLong, "config.ts");
    await Bun.write(
      cfgLongPath,
      `export default ${JSON.stringify({
        mode: "bundled",
        url: "https://example.com/trpc",
        services: [
          { uuid: makeUuidV4(), name: longPrefix, module: "./router.ts", exportName: "router" },
        ],
      })};\n`,
    );
    await assertRefusal(
      "action-too-long",
      ["bun", CLI_PATH, "module", "--name", "fixture-actions", "--config", cfgLongPath],
      path.join(fixture.rootDir, "refuse-4"),
      "invalid_action_name",
      [expectedLongAction],
    );

    // 5. Invalid module name.
    await assertRefusal(
      "bad-name",
      ["bun", CLI_PATH, "module", "--name", "Bad_Name", "--config", fixture.configPaths[0]],
      path.join(fixture.rootDir, "refuse-5"),
      "invalid_module_name",
      ["Bad_Name"],
    );

    // 6. Relative --bun path.
    await assertRefusal(
      "relative-bun",
      [...baseArgs, "--bun", "bun", "--exclude", "identity_health", "--exclude", "identity_bind"],
      path.join(fixture.rootDir, "refuse-6"),
      "invalid_bun_path",
      ["--bun"],
    );

    // 7. One service UUID in two configs.
    const dirDupUuid = path.join(fixture.rootDir, "svc-dup-uuid");
    await mkdir(dirDupUuid, { recursive: true });
    await Bun.write(path.join(dirDupUuid, "router.ts"), renderAlphaRouterSource());
    const cfgDupUuidPath = path.join(dirDupUuid, "config.ts");
    await Bun.write(
      cfgDupUuidPath,
      `export default ${JSON.stringify({
        mode: "bundled",
        url: "https://example.com/trpc",
        services: [
          { uuid: fixture.uuids.alpha, name: "gamma", module: "./router.ts", exportName: "router" },
        ],
      })};\n`,
    );
    await assertRefusal(
      "duplicate-uuid",
      [
        "bun",
        CLI_PATH,
        "module",
        "--name",
        "fixture-actions",
        "--config",
        fixture.configPaths[0],
        "--config",
        cfgDupUuidPath,
      ],
      path.join(fixture.rootDir, "refuse-7"),
      "duplicate_service_uuid",
      [fixture.uuids.alpha],
    );

    // 8. Inline credential refused without leaking secret.
    const dirInline = path.join(fixture.rootDir, "svc-inline");
    await mkdir(dirInline, { recursive: true });
    const inlineSecret = makeRuntimeToken("inline-secret");
    await Bun.write(path.join(dirInline, "router.ts"), renderAlphaRouterSource());
    const cfgInlinePath = path.join(dirInline, "config.ts");
    await Bun.write(
      cfgInlinePath,
      `export default ${JSON.stringify({
        mode: "bundled",
        url: "https://example.com/trpc",
        services: [
          {
            uuid: makeUuidV4(),
            name: "inline",
            auth: { value: inlineSecret },
            module: "./router.ts",
            exportName: "router",
          },
        ],
      })};\n`,
    );
    await assertRefusal(
      "inline-credential",
      ["bun", CLI_PATH, "module", "--name", "fixture-actions", "--config", cfgInlinePath],
      path.join(fixture.rootDir, "refuse-8"),
      "invalid_config",
      ["inline_auth_forbidden"],
      [],
      [inlineSecret],
    );

    // 9. Lua larger than 524,288 bytes.
    const dirHugeLua = path.join(fixture.rootDir, "svc-huge-lua");
    await mkdir(dirHugeLua, { recursive: true });
    await Bun.write(
      path.join(dirHugeLua, "router.ts"),
      [
        `import { initTRPC } from ${JSON.stringify(TRPC_SERVER_IMPORT)};`,
        `import { z } from ${JSON.stringify(ZOD_IMPORT)};`,
        "const t = initTRPC.create({ isDev: false });",
        "export const router = t.router({",
        "  huge: t.procedure",
        '    .meta({ title: "Huge", description: "x".repeat(530_000), keywords: "huge" })',
        "    .input(z.object({}))",
        "    .query(() => ({ ok: true })),",
        "});",
        "",
      ].join("\n"),
    );
    const cfgHugeLuaPath = path.join(dirHugeLua, "config.ts");
    await Bun.write(
      cfgHugeLuaPath,
      `export default ${JSON.stringify({
        mode: "bundled",
        url: "https://example.com/trpc",
        services: [
          { uuid: makeUuidV4(), name: "huge", module: "./router.ts", exportName: "router" },
        ],
      })};\n`,
    );
    const hugeRes = await runCmd([
      "bun",
      CLI_PATH,
      "module",
      "--name",
      "fixture-actions",
      "--config",
      cfgHugeLuaPath,
      "--out-dir",
      path.join(fixture.rootDir, "refuse-9"),
    ]);
    expect(hugeRes.exitCode).toBe(1);
    const hugeParsed = JSON.parse(hugeRes.stderr.trim()) as {
      ok?: unknown;
      error?: unknown;
      message?: string;
    };
    expect(hugeParsed.ok).toBe(false);
    expect(hugeParsed.error).toBe("file_too_large");
    expect(hugeParsed.message).toContain("fixture-actions.lua");
    const byteMatch = hugeParsed.message?.match(/\b(\d{6,})\b/);
    expect(byteMatch).not.toBeNull();
    expect(Number(byteMatch?.[1])).toBeGreaterThan(MAX_FILE_BYTES);
    expect(existsSync(path.join(fixture.rootDir, "refuse-9"))).toBe(false);

    // 10. Folder that already holds stale.js.
    const staleDir = path.join(fixture.rootDir, "refuse-10");
    await mkdir(staleDir, { recursive: true });
    await Bun.write(path.join(staleDir, "stale.js"), "// stale\n");
    await assertRefusal(
      "stale-file",
      [
        ...baseArgs,
        "--exclude",
        "identity_health",
        "--exclude",
        "identity_bind",
        "--reserve",
        "identity",
      ],
      staleDir,
      "unexpected_module_files",
      ["stale.js"],
      ["stale.js"],
    );

    // 11. Zero remaining actions after exclusions.
    await assertRefusal(
      "zero-actions",
      [
        "bun",
        CLI_PATH,
        "module",
        "--name",
        "fixture-actions",
        "--config",
        fixture.configPaths[0],
        "--exclude",
        "alpha_ping",
        "--exclude",
        "alpha_echo",
      ],
      path.join(fixture.rootDir, "refuse-11"),
      "empty_actions",
      ["0"],
    );

    // 12. Combined 3 files over 786,432 bytes while each single file is <= 524,288 bytes.
    const dirOverFolder = path.join(fixture.rootDir, "svc-over-folder");
    await mkdir(dirOverFolder, { recursive: true });
    await Bun.write(
      path.join(dirOverFolder, "router.ts"),
      [
        `import { initTRPC } from ${JSON.stringify(TRPC_SERVER_IMPORT)};`,
        `import { z } from ${JSON.stringify(ZOD_IMPORT)};`,
        "const t = initTRPC.create({ isDev: false });",
        "export const router = t.router({",
        "  heavy: t.procedure",
        '    .meta({ title: "Heavy", description: "d".repeat(120_000), keywords: "heavy" })',
        '    .input(z.object({ token: z.literal("k".repeat(310_000)) }))',
        "    .query(() => ({ ok: true })),",
        "});",
        "",
      ].join("\n"),
    );
    const cfgOverFolderPath = path.join(dirOverFolder, "config.ts");
    await Bun.write(
      cfgOverFolderPath,
      `export default ${JSON.stringify({
        mode: "bundled",
        url: "https://example.com/trpc",
        services: [
          { uuid: makeUuidV4(), name: "heavy", module: "./router.ts", exportName: "router" },
        ],
      })};\n`,
    );
    await assertRefusal(
      "module-over-folder-cap",
      ["bun", CLI_PATH, "module", "--name", "fixture-actions", "--config", cfgOverFolderPath],
      path.join(fixture.rootDir, "refuse-12"),
      "module_too_large",
      [String(MAX_FOLDER_BYTES)],
    );

    // 13. Duplicate action name across two configs (distinct UUIDs, same action prefix).
    const dirDupAction = path.join(fixture.rootDir, "svc-dup-action");
    await mkdir(dirDupAction, { recursive: true });
    await Bun.write(path.join(dirDupAction, "router.ts"), renderAlphaRouterSource());
    const cfgDupActionPath = path.join(dirDupAction, "config.ts");
    await Bun.write(
      cfgDupActionPath,
      `export default ${JSON.stringify({
        mode: "bundled",
        url: "https://example.com/trpc",
        services: [
          {
            uuid: makeUuidV4(),
            name: "alpha-clone",
            actionPrefix: "alpha",
            module: "./router.ts",
            exportName: "router",
          },
        ],
      })};\n`,
    );
    await assertRefusal(
      "duplicate-action-name",
      [
        "bun",
        CLI_PATH,
        "module",
        "--name",
        "fixture-actions",
        "--config",
        fixture.configPaths[0],
        "--config",
        cfgDupActionPath,
      ],
      path.join(fixture.rootDir, "refuse-13"),
      "duplicate_action_name",
      ["alpha_ping"],
    );

    console.log(
      `AC-27 refusals observation: verified 13 refusals (10 named + 0-actions + combined-cap + duplicate-action), hugeLuaBytes=${byteMatch?.[1] ?? "none"}`,
    );
  }, 120_000);

  test("Rex module AC-27: refuses inline bearer credentials even when allowInlineAuthValues is true", async () => {
    const tmp = await makeTempDir("cg-mod-ac27-inline-optin-");
    await Bun.write(path.join(tmp, "router.ts"), renderAlphaRouterSource());
    const optInAuthSecret = makeRuntimeToken("optin-auth");
    const optInOpSecret = makeRuntimeToken("optin-op");
    const optInTopSecret = makeRuntimeToken("optin-top");

    const inlineOptInConfig = {
      mode: "bundled" as const,
      url: "https://example.com/trpc",
      allowInlineAuthValues: true,
      services: [
        {
          uuid: makeUuidV4(),
          name: "inlineopt",
          auth: { value: optInAuthSecret },
          module: "./router.ts",
          exportName: "router",
        },
      ],
    };
    const cfgInlineOptInPath = path.join(tmp, "config-service-auth.ts");
    await Bun.write(cfgInlineOptInPath, `export default ${JSON.stringify(inlineOptInConfig)};\n`);

    const cliOutDir = path.join(tmp, "out-cli");
    const cliRes = await runCmd([
      "bun",
      CLI_PATH,
      "module",
      "--name",
      "fixture-actions",
      "--config",
      cfgInlineOptInPath,
      "--out-dir",
      cliOutDir,
    ]);
    expect({ exitCode: cliRes.exitCode, stdout: cliRes.stdout }).toEqual({
      exitCode: 1,
      stdout: "",
    });
    const cliParsed = JSON.parse(cliRes.stderr.trim()) as {
      ok?: unknown;
      error?: unknown;
      message?: string;
    };
    expect(cliParsed.ok).toBe(false);
    expect(cliParsed.error).toBe("invalid_config");
    expect(cliParsed.message).toContain("inline_auth_forbidden");
    expect(cliRes.stderr).not.toContain(optInAuthSecret);
    expect(existsSync(cliOutDir)).toBe(false);

    const apiServiceOut = path.join(tmp, "out-api-service");
    const apiServiceRes = await buildRexModule({
      name: "fixture-actions",
      sources: [{ config: inlineOptInConfig, baseDir: tmp }],
      outDir: apiServiceOut,
    });
    expect(apiServiceRes.ok).toBe(false);
    if (!apiServiceRes.ok) {
      expect(apiServiceRes.error).toBe("invalid_config");
      expect(apiServiceRes.message).toContain("inline_auth_forbidden");
      expect(JSON.stringify(apiServiceRes)).not.toContain(optInAuthSecret);
    }
    expect(existsSync(apiServiceOut)).toBe(false);

    const inlineOptInOpConfig = {
      mode: "bundled" as const,
      url: "https://example.com/trpc",
      allowInlineAuthValues: true,
      services: [
        {
          uuid: makeUuidV4(),
          name: "inlineop",
          operationAuth: { ping: { value: optInOpSecret } },
          module: "./router.ts",
          exportName: "router",
        },
      ],
    };
    const apiOpOut = path.join(tmp, "out-api-op");
    const apiOpRes = await buildRexModule({
      name: "fixture-actions",
      sources: [{ config: inlineOptInOpConfig, baseDir: tmp }],
      outDir: apiOpOut,
    });
    expect(apiOpRes.ok).toBe(false);
    if (!apiOpRes.ok) {
      expect(apiOpRes.message).toContain("inline_auth_forbidden");
      expect(JSON.stringify(apiOpRes)).not.toContain(optInOpSecret);
    }
    expect(existsSync(apiOpOut)).toBe(false);

    const inlineOptInTopConfig = {
      mode: "bundled" as const,
      url: "https://example.com/trpc",
      allowInlineAuthValues: true,
      auth: { value: optInTopSecret },
      services: [
        {
          uuid: makeUuidV4(),
          name: "inlinetop",
          auth: null,
          module: "./router.ts",
          exportName: "router",
        },
      ],
    };
    const apiTopOut = path.join(tmp, "out-api-top");
    const apiTopRes = await buildRexModule({
      name: "fixture-actions",
      sources: [{ config: inlineOptInTopConfig, baseDir: tmp }],
      outDir: apiTopOut,
    });
    expect(apiTopRes.ok).toBe(false);
    if (!apiTopRes.ok) {
      expect(apiTopRes.message).toContain("inline_auth_forbidden");
      expect(JSON.stringify(apiTopRes)).not.toContain(optInTopSecret);
    }
    expect(existsSync(apiTopOut)).toBe(false);

    console.log(
      "AC-27 inline-opt-in observation: refused CLI+API service auth, operationAuth, and top-level auth with allowInlineAuthValues:true and 0 files written",
    );
  }, 60_000);

  test("Rex module AC-27: refuses reserved and overlength generated actions even when excluded", async () => {
    const fixture = await createThreeConfigsFixture("cg-mod-ac27-excl-order-");

    // 1. Excluding a generated action that also appears in --reserve still refuses.
    const reserveOutCli = path.join(fixture.rootDir, "refuse-reserve-excl-cli");
    const reserveCliRes = await runCmd([
      "bun",
      CLI_PATH,
      "module",
      "--name",
      "fixture-actions",
      "--config",
      fixture.configPaths[0],
      "--config",
      fixture.configPaths[1],
      "--config",
      fixture.configPaths[2],
      "--exclude",
      "identity_health",
      "--exclude",
      "identity_bind",
      "--exclude",
      "identity_close",
      "--reserve",
      "identity_close",
      "--out-dir",
      reserveOutCli,
    ]);
    expect({ exitCode: reserveCliRes.exitCode, stdout: reserveCliRes.stdout }).toEqual({
      exitCode: 1,
      stdout: "",
    });
    const reserveCliJson = JSON.parse(reserveCliRes.stderr.trim()) as {
      ok?: unknown;
      error?: unknown;
      message?: string;
    };
    expect(reserveCliJson.ok).toBe(false);
    expect(reserveCliJson.error).toBe("reserved_action_conflict");
    expect(reserveCliJson.message).toContain("identity_close");
    expect(existsSync(reserveOutCli)).toBe(false);

    const reserveOutApi = path.join(fixture.rootDir, "refuse-reserve-excl-api");
    const reserveApiRes = await buildRexModule({
      name: "fixture-actions",
      sources: fixture.configs,
      outDir: reserveOutApi,
      exclude: ["identity_health", "identity_bind", "identity_close"],
      reserved: ["identity_close"],
    });
    expect(reserveApiRes.ok).toBe(false);
    if (!reserveApiRes.ok) {
      expect(reserveApiRes.error).toBe("reserved_action_conflict");
      expect(reserveApiRes.message).toContain("identity_close");
    }
    expect(existsSync(reserveOutApi)).toBe(false);

    // 2. Excluding overlength (> 64 char) generated actions while leaving a valid action still refuses.
    const dirLongMixed = path.join(fixture.rootDir, "svc-long-mixed");
    await mkdir(dirLongMixed, { recursive: true });
    const longMixedPrefix = "p".repeat(40);
    const longMixedOp1 = "q".repeat(30);
    const longMixedOp2 = "r".repeat(30);
    const expectedLongMixed1 = `${longMixedPrefix}_${longMixedOp1}`;
    const expectedLongMixed2 = `${longMixedPrefix}_${longMixedOp2}`;
    await Bun.write(
      path.join(dirLongMixed, "router.ts"),
      [
        `import { initTRPC } from ${JSON.stringify(TRPC_SERVER_IMPORT)};`,
        `import { z } from ${JSON.stringify(ZOD_IMPORT)};`,
        "const t = initTRPC.create({ isDev: false });",
        "export const router = t.router({",
        "  ok: t.procedure.input(z.object({})).query(() => ({ ok: true })),",
        `  ${longMixedOp1}: t.procedure.input(z.object({})).query(() => ({ ok: true })),`,
        `  ${longMixedOp2}: t.procedure.input(z.object({})).query(() => ({ ok: true })),`,
        "});",
        "",
      ].join("\n"),
    );
    const longMixedConfig = {
      mode: "bundled" as const,
      url: "https://example.com/trpc",
      services: [
        {
          uuid: makeUuidV4(),
          name: longMixedPrefix,
          module: "./router.ts",
          exportName: "router",
        },
      ],
    };
    const cfgLongMixedPath = path.join(dirLongMixed, "config.ts");
    await Bun.write(cfgLongMixedPath, `export default ${JSON.stringify(longMixedConfig)};\n`);

    const longOutCli = path.join(fixture.rootDir, "refuse-long-excl-cli");
    const longCliRes = await runCmd([
      "bun",
      CLI_PATH,
      "module",
      "--name",
      "fixture-actions",
      "--config",
      cfgLongMixedPath,
      "--exclude",
      expectedLongMixed1,
      "--exclude",
      expectedLongMixed2,
      "--out-dir",
      longOutCli,
    ]);
    expect({ exitCode: longCliRes.exitCode, stdout: longCliRes.stdout }).toEqual({
      exitCode: 1,
      stdout: "",
    });
    const longCliJson = JSON.parse(longCliRes.stderr.trim()) as {
      ok?: unknown;
      error?: unknown;
      message?: string;
    };
    expect(longCliJson.ok).toBe(false);
    expect(longCliJson.error).toBe("invalid_action_name");
    expect(longCliJson.message).toContain(expectedLongMixed1);
    expect(existsSync(longOutCli)).toBe(false);

    const longOutApi = path.join(fixture.rootDir, "refuse-long-excl-api");
    const longApiRes = await buildRexModule({
      name: "fixture-actions",
      sources: [{ config: longMixedConfig, baseDir: dirLongMixed }],
      outDir: longOutApi,
      exclude: [expectedLongMixed1, expectedLongMixed2],
    });
    expect(longApiRes.ok).toBe(false);
    if (!longApiRes.ok) {
      expect(longApiRes.error).toBe("invalid_action_name");
      expect(longApiRes.message).toContain(expectedLongMixed1);
    }
    expect(existsSync(longOutApi)).toBe(false);

    console.log(
      `AC-27 exclude-order observation: refused reserve+exclude (identity_close) and overlength+exclude (${expectedLongMixed1.length} chars) via CLI+API with 0 files written`,
    );
  }, 60_000);

  test("Rex module AC-28: loads and runs in pinned Rex with Kamino module layout and environment isolation", async () => {
    if (luaToolSkip(REX_BIN)) return;
    if (REX_BIN === null) throw new Error("rex binary required for AC-28");

    const fixture = await createThreeConfigsFixture("cgm-");
    const runtimeToken = makeRuntimeToken("cg-rex");
    const root = await makeTempDir("cgm-k-");
    const c1Dir = path.join(root, "c1");
    const modulesDir = path.join(c1Dir, "modules");
    const modDir = path.join(modulesDir, "fixture-actions");
    await mkdir(modulesDir, { recursive: true });

    const buildRes = await runCmd([
      "bun",
      CLI_PATH,
      "module",
      "--name",
      "fixture-actions",
      "--config",
      fixture.configPaths[0],
      "--config",
      fixture.configPaths[1],
      "--config",
      fixture.configPaths[2],
      "--out-dir",
      modDir,
      "--bun",
      process.execPath,
      "--exclude",
      "identity_health",
      "--exclude",
      "identity_bind",
      "--reserve",
      "identity",
    ]);
    expect({ exitCode: buildRes.exitCode, stderr: buildRes.stderr }).toEqual({
      exitCode: 0,
      stderr: "",
    });

    // Lay out Kamino's module commit folder reached through a `current` symlink.
    await Bun.write(path.join(c1Dir, "init.lua"), KAMINO_MODULE_LOADER_LUA);
    await Bun.write(
      path.join(c1Dir, "folder-init.lua"),
      [
        "rex.action({",
        '  name = "identity",',
        '  title = "Identity",',
        '  description = "Base identity action",',
        '  category = "Base",',
        '  keywords = "identity base",',
        "  args = {},",
        "  run = function(_ctx, _args)",
        '    return \'{"ok":true,"source":"base-identity"}\'',
        "  end,",
        "})",
        "",
      ].join("\n"),
    );
    await Bun.write(
      path.join(modulesDir, "index.json"),
      JSON.stringify({ version: 1, modules: ["fixture-actions"] }),
    );

    // Preload trap in c1/bunfig.toml: must NOT run under Rex (`cwd = "/"`), MUST run in direct control.
    const markerPath = path.join(root, "preload-marker.txt");
    await Bun.write(
      path.join(c1Dir, "preload-marker.ts"),
      `await Bun.write(${JSON.stringify(markerPath)}, "preload-ran\\n");\n`,
    );
    await Bun.write(path.join(c1Dir, "bunfig.toml"), 'preload = ["./preload-marker.ts"]\n');
    await symlink("c1", path.join(root, "current"));

    const currentInit = path.join(root, "current", "init.lua");
    const expectedAllActions = ["identity", ...EXPECTED_MODULE_ACTIONS].sort();

    // 1. `rex config check --json` through current/init.lua.
    const checkRes = await runCmd([REX_BIN, "config", "check", "--json", currentInit]);
    expect({ exitCode: checkRes.exitCode, stderr: checkRes.stderr }).toEqual({
      exitCode: 0,
      stderr: "",
    });
    const parsedCheck = JSON.parse(checkRes.stdout) as {
      exists?: boolean;
      diagnostics?: unknown[];
      actions?: Array<{ name: string; source?: string }>;
    };
    expect(parsedCheck.exists).toBe(true);
    expect(parsedCheck.diagnostics ?? []).toEqual([]);
    const checkActions = parsedCheck.actions ?? [];
    expect(checkActions.map((a) => a.name).sort()).toEqual(expectedAllActions);
    expect(checkActions.find((a) => a.name === "identity")?.source).toStartWith("folder-init.lua");
    for (const actionName of EXPECTED_MODULE_ACTIONS) {
      expect(checkActions.find((a) => a.name === actionName)?.source).toStartWith(
        "modules/fixture-actions/fixture-actions.lua",
      );
    }

    // Loading the module entry directly without Kamino's loader fails at line 2.
    const directLuaCheck = await runCmd([
      REX_BIN,
      "config",
      "check",
      "--json",
      path.join(modDir, "fixture-actions.lua"),
    ]);
    expect(directLuaCheck.exitCode).not.toBe(0);

    // 2. Start isolated Rex server with CG_MODULE_TOKEN set in Rex's environment.
    const rexSock = path.join(root, "r.sock");
    const rexState = path.join(root, "st");
    const rexEnv: Record<string, string> = {
      ...(process.env as Record<string, string>),
      CG_MODULE_TOKEN: runtimeToken,
    };
    await startIsolatedRex(REX_BIN, {
      socketPath: rexSock,
      stateDir: rexState,
      configPath: currentInit,
      env: rexEnv,
    });

    // 3. List actions from the live Rex server.
    const listedRes = await runCmd([
      REX_BIN,
      "--autostart=false",
      "-S",
      rexSock,
      "actions",
      "--json",
    ]);
    expect({ exitCode: listedRes.exitCode, stderr: listedRes.stderr }).toEqual({
      exitCode: 0,
      stderr: "",
    });
    const customActions = (
      JSON.parse(listedRes.stdout) as { actions: Array<{ name: string }> }
    ).actions
      .map((a) => a.name)
      .filter((name) => !name.includes("."))
      .sort();
    expect(customActions).toEqual(expectedAllActions);

    // 4. `rex do alpha_ping` calls the real local alpha tRPC server while we inspect the
    //    live Bun child's kernel working directory and flags during the in-flight request.
    let rexChildProc: ObservedLiveProcess | null = null;
    fixture.servers.alpha.setOnRequest(async () => {
      rexChildProc = await inspectLiveProcessCwd([
        path.basename(root),
        "fixture-actions.js",
        fixture.uuids.alpha,
      ]);
    });
    const alphaDo = await runCmd([
      REX_BIN,
      "--autostart=false",
      "-S",
      rexSock,
      "do",
      "alpha_ping",
      "--args",
      JSON.stringify({ name: "zed" }),
    ]);
    fixture.servers.alpha.setOnRequest(null);
    expect({ exitCode: alphaDo.exitCode, stderr: alphaDo.stderr }).toEqual({
      exitCode: 0,
      stderr: "",
    });
    expect(JSON.parse(JSON.parse(alphaDo.stdout.trim()) as string)).toEqual({
      pong: "zed",
      items: [],
    });
    expect(fixture.servers.alpha.requests).toHaveLength(1);
    expect(rexChildProc).not.toBeNull();
    const observedRexChild = rexChildProc as ObservedLiveProcess | null;
    expect(observedRexChild?.cwd).toBe("/");
    expect(observedRexChild?.command).toContain("--no-install");

    // 5. `rex do beta_admin_list` fails with missing_env_var despite CG_MODULE_TOKEN in Rex's env.
    const betaDo = await runCmd([
      REX_BIN,
      "--autostart=false",
      "-S",
      rexSock,
      "do",
      "beta_admin_list",
      "--args",
      "{}",
    ]);
    expect(betaDo.exitCode).not.toBe(0);
    expect(`${betaDo.stdout}\n${betaDo.stderr}`).toContain(
      '{"ok":false,"error":"config_refused","issues":[{"code":"missing_env_var","field":"auth"}]}',
    );
    const rexBearerReqs = fixture.servers.beta.requests.filter(
      (r) => r.authorization === `Bearer ${runtimeToken}`,
    );
    expect(rexBearerReqs).toHaveLength(0);

    // 6. `rex do identity` invokes the base folder-init.lua action.
    const idDo = await runCmd([
      REX_BIN,
      "--autostart=false",
      "-S",
      rexSock,
      "do",
      "identity",
      "--args",
      "{}",
    ]);
    expect({ exitCode: idDo.exitCode, stderr: idDo.stderr }).toEqual({
      exitCode: 0,
      stderr: "",
    });
    expect(JSON.parse(JSON.parse(idDo.stdout.trim()) as string)).toEqual({
      ok: true,
      source: "base-identity",
    });

    // 7. After all Rex actions, bunfig.toml preload marker MUST NOT exist.
    expect(existsSync(markerPath)).toBe(false);

    // 8. Control: running the same bundle directly from c1 with CG_MODULE_TOKEN set reaches beta
    //    with the Bearer token AND executes c1/bunfig.toml preload.
    const bundlePath = path.join(
      root,
      "current",
      "modules",
      "fixture-actions",
      "fixture-actions.js",
    );
    let controlChildProc: ObservedLiveProcess | null = null;
    fixture.servers.beta.setOnRequest(async () => {
      controlChildProc = await inspectLiveProcessCwd([
        path.basename(root),
        "fixture-actions.js",
        fixture.uuids.betaAdmin,
      ]);
    });
    const controlRes = await runCmd(
      [process.execPath, "--no-install", bundlePath, "call", fixture.uuids.betaAdmin, "list"],
      {
        cwd: c1Dir,
        env: rexEnv,
        stdinText: "{}",
      },
    );
    fixture.servers.beta.setOnRequest(null);
    expect({ exitCode: controlRes.exitCode, stderr: controlRes.stderr }).toEqual({
      exitCode: 0,
      stderr: "",
    });
    expect(JSON.parse(controlRes.stdout)).toEqual({ service: "beta", items: ["one", "two"] });
    const controlBearerReqs = fixture.servers.beta.requests.filter(
      (r) => r.authorization === `Bearer ${runtimeToken}`,
    );
    expect(controlBearerReqs).toHaveLength(1);
    expect(existsSync(markerPath)).toBe(true);
    expect(controlChildProc).not.toBeNull();
    const observedControlChild = controlChildProc as ObservedLiveProcess | null;
    expect(observedControlChild?.cwd).toBe(await realpath(c1Dir));

    console.log(
      `AC-28 observation: loaderSha256=${sha256Hex(KAMINO_MODULE_LOADER_LUA)} configCheckActions=${checkActions.length} diagnostics=0 liveActions=${customActions.length} alphaReqs=${fixture.servers.alpha.requests.length} childCwd=${observedRexChild?.cwd ?? "missing"} controlCwd=${observedControlChild?.cwd ?? "missing"} rexBetaBearerReqs=${rexBearerReqs.length} controlBetaBearerReqs=${controlBearerReqs.length} preloadAfterRex=false preloadAfterControl=true`,
    );
  }, 120_000);

  test("Rex module AC-29: builds byte-identical outputs across folders and detects drift with --check", async () => {
    const tmp = await makeTempDir("cg-mod-ac29-");
    const copyADir = path.join(tmp, "copy-alpha-build");
    const copyBDir = path.join(tmp, "copy-beta-build");
    await mkdir(copyADir, { recursive: true });
    await mkdir(copyBDir, { recursive: true });

    const sharedUuids = {
      alpha: makeUuidV4(),
      beta: makeUuidV4(),
      betaAdmin: makeUuidV4(),
      identity: makeUuidV4(),
    };
    const sharedPorts = { alpha: 39101, beta: 39102, identity: 39103 };

    const setA = await writeThreeConfigsIn(copyADir, { uuids: sharedUuids, ports: sharedPorts });
    const setB = await writeThreeConfigsIn(copyBDir, { uuids: sharedUuids, ports: sharedPorts });

    const outA = path.join(copyADir, "out");
    const outB = path.join(copyBDir, "out");

    const buildArgsFor = (configPaths: readonly [string, string, string], outDir: string) => [
      "bun",
      CLI_PATH,
      "module",
      "--name",
      "fixture-actions",
      "--config",
      configPaths[0],
      "--config",
      configPaths[1],
      "--config",
      configPaths[2],
      "--out-dir",
      outDir,
      "--exclude",
      "identity_health",
      "--exclude",
      "identity_bind",
      "--reserve",
      "identity",
    ];

    const resA = await runCmd(buildArgsFor(setA.configPaths, outA));
    const resB = await runCmd(buildArgsFor(setB.configPaths, outB));
    expect({
      exitA: resA.exitCode,
      errA: resA.stderr,
      exitB: resB.exitCode,
      errB: resB.stderr,
    }).toEqual({
      exitA: 0,
      errA: "",
      exitB: 0,
      errB: "",
    });

    const snapA = await snapshotDir(outA);
    const snapB = await snapshotDir(outB);
    expect(snapA).toEqual(snapB);

    // Neither folder path appears in any of the 3 files.
    for (const fileName of Object.keys(snapA)) {
      const text = await Bun.file(path.join(outA, fileName)).text();
      expect(text).not.toContain(copyADir);
      expect(text).not.toContain(copyBDir);
      expect(text).not.toContain(tmp);
    }

    // --check on unchanged folder exits 0 and writes nothing.
    const checkClean = await runCmd([...buildArgsFor(setA.configPaths, outA), "--check"]);
    expect({ exitCode: checkClean.exitCode, stderr: checkClean.stderr }).toEqual({
      exitCode: 0,
      stderr: "",
    });
    expect(await snapshotDir(outA)).toEqual(snapA);

    // Ignored file (README.md) does not trigger drift.
    const readmePath = path.join(outA, "README.md");
    await Bun.write(readmePath, "# Ignored by Kamino\n");
    const checkWithReadme = await runCmd([...buildArgsFor(setA.configPaths, outA), "--check"]);
    expect(checkWithReadme.exitCode).toBe(0);
    await Bun.file(readmePath).delete();

    // Save originals so we restore between the 6 drift scenarios.
    const origFiles = new Map<string, Uint8Array>();
    for (const fileName of ["manifest.json", "fixture-actions.lua", "fixture-actions.js"]) {
      origFiles.set(fileName, await Bun.file(path.join(outA, fileName)).bytes());
    }

    const assertDrift = async (label: string, expectedFiles: readonly string[]) => {
      const before = await snapshotDir(outA);
      const check = await runCmd([...buildArgsFor(setA.configPaths, outA), "--check"]);
      const after = await snapshotDir(outA);
      expect({ label, exitCode: check.exitCode }).toEqual({ label, exitCode: 1 });
      expect(after).toEqual(before);
      const driftLines = check.stderr
        .trim()
        .split("\n")
        .filter((line) => line.length > 0);
      expect(driftLines).toHaveLength(expectedFiles.length);
      for (const fileName of expectedFiles) {
        expect(
          driftLines.some(
            (line) =>
              line.startsWith("generated module drift detected: ") && line.endsWith(`/${fileName}`),
          ),
        ).toBe(true);
      }
    };

    // Drift 1, 2, 3: one-byte edit to each of the 3 files.
    for (const fileName of ["manifest.json", "fixture-actions.lua", "fixture-actions.js"]) {
      const orig = origFiles.get(fileName);
      if (orig === undefined) throw new Error(`Missing original for ${fileName}`);
      const mutated = new Uint8Array(orig);
      const lastIndex = mutated.length - 1;
      mutated[lastIndex] = (mutated[lastIndex] ?? 0) ^ 0x01;
      await Bun.write(path.join(outA, fileName), mutated);
      await assertDrift(`one-byte-${fileName}`, [fileName]);
      await Bun.write(path.join(outA, fileName), orig);
    }

    // Drift 4: extra stale.js added.
    const stalePath = path.join(outA, "stale.js");
    await Bun.write(stalePath, "// extra\n");
    await assertDrift("extra-stale-js", ["stale.js"]);
    await Bun.file(stalePath).delete();

    // Drift 5: missing file detection (writes nothing).
    const origManifest = origFiles.get("manifest.json");
    if (origManifest === undefined) throw new Error("Missing original manifest.json");
    await Bun.file(path.join(outA, "manifest.json")).delete();
    await assertDrift("missing-manifest", ["manifest.json"]);
    await Bun.write(path.join(outA, "manifest.json"), origManifest);

    // Drift 6: router input schema changed without rebuilding -> both .lua and .js drift.
    await Bun.write(setA.routerPaths.alpha, renderAlphaRouterSource(true));
    await assertDrift("schema-change", ["fixture-actions.lua", "fixture-actions.js"]);

    console.log(
      `AC-29 observation: equalSha256=${JSON.stringify(snapA)} cleanCheckExit=0 driftCases=6`,
    );
  }, 120_000);

  test("Rex module forward-env: a forwarded name Rex holds reaches the helper, and a forwarded name Rex lacks answers config_refused", async () => {
    if (luaToolSkip(REX_BIN)) return;
    if (REX_BIN === null) throw new Error("rex binary required for forward-env");
    const rexBin = REX_BIN;

    // Rex holds the forwarded token: the helper gets it and the beta server sees its Bearer header.
    const heldFixture = await createThreeConfigsFixture("cgm-fwd-held-");
    const heldRoot = await makeTempDir("cgm-fwd-held-k-");
    const heldInit = await buildForwardEnvRexFolder(heldFixture, heldRoot, ["CG_MODULE_TOKEN"]);
    const token = makeRuntimeToken("cg-fwd");
    await startIsolatedRex(rexBin, {
      socketPath: path.join(heldRoot, "r.sock"),
      stateDir: path.join(heldRoot, "st"),
      configPath: heldInit,
      env: { ...processEnvWithout(["CG_MODULE_TOKEN"]), CG_MODULE_TOKEN: token },
    });
    const reached = await rexDo(rexBin, path.join(heldRoot, "r.sock"), "beta_admin_list");
    expect({ exitCode: reached.exitCode, stderr: reached.stderr }).toEqual({
      exitCode: 0,
      stderr: "",
    });
    expect(JSON.parse(JSON.parse(reached.stdout.trim()) as string)).toEqual({
      service: "beta",
      items: ["one", "two"],
    });
    expect(
      heldFixture.servers.beta.requests.map((r) =>
        r.authorization === null ? null : sha256Hex(r.authorization),
      ),
    ).toEqual([sha256Hex(`Bearer ${token}`)]);

    // Rex lacks the forwarded token: the same action refuses and no server is contacted.
    const lackingFixture = await createThreeConfigsFixture("cgm-fwd-lack-");
    const lackingRoot = await makeTempDir("cgm-fwd-lack-k-");
    const lackingInit = await buildForwardEnvRexFolder(lackingFixture, lackingRoot, [
      "CG_MODULE_TOKEN",
    ]);
    await startIsolatedRex(rexBin, {
      socketPath: path.join(lackingRoot, "r.sock"),
      stateDir: path.join(lackingRoot, "st"),
      configPath: lackingInit,
      env: processEnvWithout(["CG_MODULE_TOKEN"]),
    });
    const refused = await rexDo(rexBin, path.join(lackingRoot, "r.sock"), "beta_admin_list");
    expect(refused.exitCode).not.toBe(0);
    expect(`${refused.stdout}\n${refused.stderr}`).toContain(
      '{"ok":false,"error":"config_refused","issues":[{"code":"missing_env_var","field":"auth"}]}',
    );
    expect(lackingFixture.servers.beta.requests).toHaveLength(0);
  }, 120_000);

  test("Rex module forward-env: a name Rex holds but the module does not forward never reaches the helper", async () => {
    if (luaToolSkip(REX_BIN)) return;
    if (REX_BIN === null) throw new Error("rex binary required for forward-env");
    const rexBin = REX_BIN;

    const fixture = await createThreeConfigsFixture("cgm-fwd-iso-");
    const root = await makeTempDir("cgm-fwd-iso-k-");
    const currentInit = await buildForwardEnvRexFolder(fixture, root, ["CG_MODULE_TOKEN"]);
    const sock = path.join(root, "r.sock");
    const moduleToken = makeRuntimeToken("cg-fwd");
    const otherToken = makeRuntimeToken("cg-fwd-other");
    await startIsolatedRex(rexBin, {
      socketPath: sock,
      stateDir: path.join(root, "st"),
      configPath: currentInit,
      env: {
        ...processEnvWithout(["CG_MODULE_TOKEN", "CG_ID_HEALTH_TOKEN"]),
        CG_MODULE_TOKEN: moduleToken,
        CG_ID_HEALTH_TOKEN: otherToken,
      },
    });

    // Positive control on the same server: the forwarded name still reaches its helper.
    const allowed = await rexDo(rexBin, sock, "beta_admin_list");
    expect(allowed.exitCode).toBe(0);

    // The identity module reads CG_ID_HEALTH_TOKEN, which is not forwarded: it is refused.
    const notForwarded = await rexDo(rexBin, sock, "identity_health");
    expect(notForwarded.exitCode).not.toBe(0);
    expect(`${notForwarded.stdout}\n${notForwarded.stderr}`).toContain(
      '{"ok":false,"error":"config_refused","issues":[{"code":"missing_env_var","field":"auth"}]}',
    );
    expect(fixture.servers.identity.requests).toHaveLength(0);
  }, 120_000);
});

/** `process.env` without the named variables, for a Rex server's environment. */
function processEnvWithout(names: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !names.includes(key)) out[key] = value;
  }
  return out;
}

/** `rex do <action>` against one isolated Rex server socket. */
async function rexDo(rexBin: string, sock: string, action: string) {
  return runCmd([rexBin, "--autostart=false", "-S", sock, "do", action, "--args", "{}"]);
}

/**
 * Builds the three-config fixture's module with the given `--forward-env` names and lays it out
 * the way Kamino does (`current` -> commit folder with the loader, the base folder and the
 * module). Returns the `init.lua` a Rex server loads through `current`.
 */
async function buildForwardEnvRexFolder(
  fixture: ThreeConfigsFixture,
  root: string,
  forwardEnv: readonly string[],
): Promise<string> {
  const c1Dir = path.join(root, "c1");
  const modulesDir = path.join(c1Dir, "modules");
  const modDir = path.join(modulesDir, "fixture-actions");
  await mkdir(modulesDir, { recursive: true });

  const buildRes = await runCmd([
    "bun",
    CLI_PATH,
    "module",
    "--name",
    "fixture-actions",
    "--config",
    fixture.configPaths[0],
    "--config",
    fixture.configPaths[1],
    "--config",
    fixture.configPaths[2],
    "--out-dir",
    modDir,
    "--bun",
    process.execPath,
    "--reserve",
    "identity",
    ...forwardEnv.flatMap((name) => ["--forward-env", name]),
  ]);
  expect({ exitCode: buildRes.exitCode, stderr: buildRes.stderr }).toEqual({
    exitCode: 0,
    stderr: "",
  });

  await Bun.write(path.join(c1Dir, "init.lua"), KAMINO_MODULE_LOADER_LUA);
  await Bun.write(
    path.join(c1Dir, "folder-init.lua"),
    [
      "rex.action({",
      '  name = "identity",',
      '  title = "Identity",',
      '  description = "Base identity action",',
      '  category = "Base",',
      '  keywords = "identity base",',
      "  args = {},",
      "  run = function(_ctx, _args)",
      '    return \'{"ok":true,"source":"base-identity"}\'',
      "  end,",
      "})",
      "",
    ].join("\n"),
  );
  await Bun.write(
    path.join(modulesDir, "index.json"),
    JSON.stringify({ version: 1, modules: ["fixture-actions"] }),
  );
  await symlink("c1", path.join(root, "current"));
  return path.join(root, "current", "init.lua");
}
