import { afterEach, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildClient, DEFAULT_USER_AGENT, validateConfig } from "../src/index.ts";
import { inspectOpenApiApp, inspectOpenApiDocument } from "../src/openapi.ts";

const PACKAGE_ROOT = path.resolve(import.meta.dir, "..");
const LUAC_BIN = Bun.which("luac5.1") ?? Bun.which("luac");
const REX_BIN = Bun.which("rex");

type ManagedProc = {
  readonly proc: Bun.Subprocess;
  readonly controller: AbortController;
  readonly output: () => string;
};

const tempDirs: string[] = [];
const activeServers: Bun.Server<undefined>[] = [];
const activeProcs: ManagedProc[] = [];

afterEach(async () => {
  while (activeProcs.length > 0) {
    const managed = activeProcs.pop();
    if (!managed) continue;
    try {
      managed.proc.kill("SIGTERM");
    } catch {
      // already exited
    }
    const exited = await Promise.race([
      managed.proc.exited.then(() => true),
      Bun.sleep(3_000).then(() => false),
    ]);
    if (!exited) {
      managed.controller.abort();
      try {
        managed.proc.kill("SIGKILL");
      } catch {
        // already exited
      }
      await managed.proc.exited.catch(() => {});
    }
  }
  while (activeServers.length > 0) {
    activeServers.pop()?.stop(true);
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

function makeUuidV4(): string {
  return crypto.randomUUID().toLowerCase();
}

function sha256Hex(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function runCmd(
  cmd: string[],
  options: {
    readonly cwd?: string;
    readonly env?: Record<string, string>;
    readonly stdinText?: string;
    readonly timeoutMs?: number;
  } = {},
): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
  const controller = new AbortController();
  const proc = Bun.spawn(cmd, {
    cwd: options.cwd ?? PACKAGE_ROOT,
    env: options.env ?? (process.env as Record<string, string>),
    stdin: options.stdinText !== undefined ? new TextEncoder().encode(options.stdinText) : "ignore",
    stdout: "pipe",
    stderr: "pipe",
    signal: controller.signal,
    timeout: options.timeoutMs ?? 120_000,
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
}

function spawnManaged(
  cmd: string[],
  options: { readonly cwd: string; readonly env?: Record<string, string> },
): ManagedProc {
  const controller = new AbortController();
  const proc = Bun.spawn(cmd, {
    cwd: options.cwd,
    env: options.env ?? (process.env as Record<string, string>),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    signal: controller.signal,
    timeout: 60_000,
    killSignal: "SIGKILL",
  });
  let combined = "";
  const drain = async (stream: ReadableStream<Uint8Array> | number | null | undefined) => {
    if (!(stream instanceof ReadableStream)) return;
    const reader = stream.getReader();
    const dec = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) combined += dec.decode(value, { stream: true });
      }
    } catch {
      // closed on teardown
    }
  };
  void drain(proc.stdout);
  void drain(proc.stderr);
  const managed: ManagedProc = { proc, controller, output: () => combined };
  activeProcs.push(managed);
  return managed;
}

async function startIsolatedRex(
  rexBin: string,
  options: {
    readonly socketPath: string;
    readonly stateDir: string;
    readonly configPath: string;
    readonly env: Record<string, string>;
  },
): Promise<ManagedProc> {
  await mkdir(options.stateDir, { recursive: true, mode: 0o700 });
  const managed = spawnManaged(
    [
      rexBin,
      "server",
      "run",
      "--listen",
      `unix://${options.socketPath}`,
      "--state-dir",
      options.stateDir,
      "--restore=false",
      "--config",
      options.configPath,
    ],
    { cwd: path.dirname(options.configPath), env: options.env },
  );
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const probe = await runCmd(
      [rexBin, "--autostart=false", "-S", options.socketPath, "api", "call", "server.status"],
      { timeoutMs: 5_000 },
    );
    if (probe.exitCode === 0) return managed;
    await Bun.sleep(150);
  }
  throw new Error(`isolated rex server never started: ${managed.output()}`);
}

type RecordedOpenApiRequest = {
  readonly method: string;
  readonly pathname: string;
  readonly search: string;
  readonly userAgent: string | null;
  readonly authorization: string | null;
};

async function writeOpenApiFixtureModule(dir: string, filename: string): Promise<string> {
  const modulePath = path.join(dir, filename);
  const honoOpenApiImport = path.resolve(PACKAGE_ROOT, "node_modules", "@hono/zod-openapi");
  const source = [
    `import { createRoute, OpenAPIHono, z } from ${JSON.stringify(honoOpenApiImport)};`,
    "",
    "export const app = new OpenAPIHono();",
    "const statusRoute = createRoute({",
    '  method: "get",',
    '  path: "/status",',
    '  operationId: "getStatus",',
    '  summary: "Read service status",',
    '  description: "Returns the single-endpoint OpenAPI fixture status",',
    "  request: {",
    "    query: z.object({",
    "      detail: z.string().optional(),",
    "    }),",
    "  },",
    "  responses: {",
    "    200: {",
    '      description: "Status payload",',
    "      content: {",
    '        "application/json": {',
    "          schema: z.object({",
    "            ok: z.literal(true),",
    "            service: z.string(),",
    "            detail: z.string().nullable(),",
    "            items: z.array(z.string()),",
    "          }),",
    "        },",
    "      },",
    "    },",
    "  },",
    "});",
    "app.openapi(statusRoute, (c) => {",
    '  const { detail } = c.req.valid("query");',
    '  return c.json({ ok: true as const, service: "contract", detail: detail ?? null, items: [] }, 200);',
    "});",
    "",
  ].join("\n");
  await Bun.write(modulePath, source);
  return modulePath;
}

async function startOpenApiServer(
  modulePath: string,
  serviceTag: string,
): Promise<{
  readonly server: Bun.Server<undefined>;
  readonly port: number;
  readonly requests: RecordedOpenApiRequest[];
  readonly app: Parameters<typeof inspectOpenApiApp>[0];
}> {
  const moduleRecord = (await import(pathToFileURL(modulePath).href)) as {
    app: Parameters<typeof inspectOpenApiApp>[0] & {
      fetch: (request: Request) => Response | Promise<Response>;
    };
  };
  const requests: RecordedOpenApiRequest[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const parsedUrl = new URL(req.url);
      requests.push({
        method: req.method,
        pathname: parsedUrl.pathname,
        search: parsedUrl.search,
        userAgent: req.headers.get("user-agent"),
        authorization: req.headers.get("authorization"),
      });
      // The fixture app is the same contract for both services; the response tag comes
      // from the module's fixed contract value, so both servers answer identically.
      void serviceTag;
      return moduleRecord.app.fetch(req);
    },
  });
  const port = server.port;
  if (port === undefined) {
    server.stop(true);
    throw new Error("Bun.serve did not bind a loopback port");
  }
  activeServers.push(server);
  return { server, port, requests, app: moduleRecord.app };
}

function luaToolSkip(tool: string | null): boolean {
  return tool === null && process.env.CI === "true" && process.env.REQUIRE_REX !== "1";
}

describe("AC-2 (OpenAPI alternative): single-endpoint GET @hono/zod-openapi fixture", () => {
  test("inspects OpenAPIHono createRoute + OpenAPI document and executes bundled and unbundled GET actions", async () => {
    const tmp = await makeTempDir("cg-openapi-");
    const modulePath = await writeOpenApiFixtureModule(tmp, "openapi-app.ts");

    const svcA = await startOpenApiServer(modulePath, "oa-alpha");
    const svcB = await startOpenApiServer(modulePath, "oa-beta");

    // The OpenAPI document is generated from the createRoute registration.
    const document = svcA.app.getOpenAPIDocument?.({
      openapi: "3.1.0",
      info: { title: "OpenAPI Fixture", version: "1.0.0" },
    });
    expect(document?.paths?.["/status"]).toBeDefined();
    const documentContract = inspectOpenApiDocument(document ?? {});
    expect(documentContract.operations).toHaveLength(1);
    expect(documentContract.operations[0]?.transport).toMatchObject({
      interface: "openapi",
      method: "GET",
      path: "/status",
    });

    const contract = inspectOpenApiApp(svcA.app, { actionPrefix: "oa" });
    expect(contract.interface).toBe("openapi");
    expect(contract.operations).toHaveLength(1);
    expect(contract.operations[0]?.name).toBe("getStatus");
    expect(contract.operations[0]?.actionName).toBe("oa_get_status");
    expect(contract.operations[0]?.transport).toMatchObject({
      interface: "openapi",
      method: "GET",
      path: "/status",
    });
    expect(contract.operations[0]?.inputSchema.safeParse({ detail: "x" }).success).toBe(true);
    expect(
      contract.operations[0]?.outputSchema?.safeParse({
        ok: true,
        service: "a",
        detail: null,
        items: [],
      }).success,
    ).toBe(true);

    const uuidA = makeUuidV4();
    const uuidB = makeUuidV4();
    const unknownUuid = makeUuidV4();

    // 1. Bundled build with 2 OpenAPI services -> 1 binary.
    const bundledConfig = {
      mode: "bundled" as const,
      interface: "openapi" as const,
      allowLoopbackHttp: true,
      binaryName: "openapi-bundled-client",
      services: [
        {
          uuid: uuidA,
          name: "oa-alpha",
          actionPrefix: "oa_alpha",
          url: `http://127.0.0.1:${svcA.port}`,
          module: modulePath,
          exportName: "app",
        },
        {
          uuid: uuidB,
          name: "oa-beta",
          actionPrefix: "oa_beta",
          url: `http://127.0.0.1:${svcB.port}`,
          module: modulePath,
          exportName: "app",
        },
      ],
    };

    const validatedBundled = validateConfig(bundledConfig);
    expect(validatedBundled.ok).toBe(true);
    if (!validatedBundled.ok) return;
    expect(validatedBundled.config.interface).toBe("openapi");

    const bundledOut1 = path.join(tmp, "bundled-1");
    const bundledOut2 = path.join(tmp, "bundled-2");
    const builtBundled = await buildClient({
      config: bundledConfig,
      outDir: bundledOut1,
      commandPath: path.join(bundledOut1, "bin", "openapi-bundled-client"),
    });
    expect(builtBundled.ok).toBe(true);
    if (!builtBundled.ok) return;

    expect(builtBundled.binaries).toHaveLength(1);
    expect(builtBundled.binaries[0]?.serviceUuids).toEqual([uuidA, uuidB]);
    expect(await readdir(path.join(bundledOut1, "bin"))).toEqual(["openapi-bundled-client"]);

    // Deterministic Lua across two runs.
    const builtBundled2 = await buildClient({
      config: bundledConfig,
      outDir: bundledOut2,
      compile: false,
      commandPath: path.join(bundledOut1, "bin", "openapi-bundled-client"),
    });
    expect(builtBundled2.ok).toBe(true);
    if (!builtBundled2.ok) return;
    const luaFile = builtBundled.luaFiles[0];
    const luaFile2 = builtBundled2.luaFiles[0];
    expect(luaFile).toBeDefined();
    expect(luaFile2).toBeDefined();
    if (luaFile === undefined || luaFile2 === undefined) return;
    expect(luaFile.content).toBe(luaFile2.content);
    expect(luaFile.sha256).toBe(luaFile2.sha256);
    expect(luaFile.sha256).toBe(sha256Hex(luaFile.content));

    const bundledBin = builtBundled.binaries[0]?.path;
    expect(bundledBin).toBeDefined();
    if (bundledBin === undefined) return;

    const callA = await runCmd([bundledBin, "call", uuidA, "getStatus"], {
      stdinText: JSON.stringify({ detail: "hello" }),
    });
    expect(callA.exitCode).toBe(0);
    expect(JSON.parse(callA.stdout)).toEqual({
      ok: true,
      service: "contract",
      detail: "hello",
      items: [],
    });
    console.log(
      `AC-2 observation: OpenAPI fixture on port ${svcA.port} recorded ${svcA.requests.length} request(s): ${svcA.requests[0]?.method ?? "none"} ${svcA.requests[0]?.pathname ?? "none"}${svcA.requests[0]?.search ?? ""}`,
    );
    expect(svcA.requests).toHaveLength(1);
    expect(svcA.requests[0]?.method).toBe("GET");
    expect(svcA.requests[0]?.pathname).toBe("/status");
    expect(svcA.requests[0]?.search).toBe("?detail=hello");
    expect(svcA.requests[0]?.userAgent).toBe(DEFAULT_USER_AGENT);
    expect(svcA.requests[0]?.authorization).toBeNull();

    const callB = await runCmd([bundledBin, "call", uuidB, "getStatus"], {
      stdinText: "{}",
    });
    expect(callB.exitCode).toBe(0);
    expect(JSON.parse(callB.stdout)).toEqual({
      ok: true,
      service: "contract",
      detail: null,
      items: [],
    });
    expect(svcB.requests).toHaveLength(1);

    const callUnknown = await runCmd([bundledBin, "call", unknownUuid, "getStatus"], {
      stdinText: "{}",
    });
    expect(callUnknown.exitCode).toBe(1);
    const errUnknown = JSON.parse(callUnknown.stderr.trim()) as { ok?: unknown; error?: unknown };
    expect(errUnknown.ok).toBe(false);
    expect(errUnknown.error).toBe("unknown_service");

    // 2. Unbundled build -> 1 binary per service.
    const unbundledConfig = {
      mode: "unbundled" as const,
      interface: "openapi" as const,
      allowLoopbackHttp: true,
      services: [
        {
          uuid: uuidA,
          name: "oa-single",
          actionPrefix: "oa_single",
          binaryName: "oa-single-client",
          url: `http://127.0.0.1:${svcA.port}`,
          module: modulePath,
          exportName: "app",
        },
      ],
    };
    const unbundledOut = path.join(tmp, "unbundled");
    const builtUnbundled = await buildClient({ config: unbundledConfig, outDir: unbundledOut });
    expect(builtUnbundled.ok).toBe(true);
    if (!builtUnbundled.ok) return;
    expect(builtUnbundled.binaries).toHaveLength(1);
    const unbundledBin = builtUnbundled.binaries[0]?.path;
    expect(unbundledBin).toBeDefined();
    if (unbundledBin === undefined) return;

    const callUnbundled = await runCmd([unbundledBin, "call", uuidA, "getStatus"], {
      stdinText: JSON.stringify({ detail: "unbundled" }),
    });
    expect(callUnbundled.exitCode).toBe(0);
    expect(JSON.parse(callUnbundled.stdout)).toEqual({
      ok: true,
      service: "contract",
      detail: "unbundled",
      items: [],
    });

    // 3. luac -p and rex config check --json + rex do on the laptop.
    if (!luaToolSkip(LUAC_BIN)) {
      if (LUAC_BIN === null)
        throw new Error("luac binary required for OpenAPI AC-2 Lua syntax check");
      const luacCheck = await runCmd([LUAC_BIN, "-p", luaFile.path]);
      console.log(
        `AC-2 observation: luac -p ${luaFile.path} exit=${luacCheck.exitCode} stderr=${JSON.stringify(luacCheck.stderr)}`,
      );
      expect(luacCheck.exitCode).toBe(0);
    }

    if (!luaToolSkip(REX_BIN)) {
      if (REX_BIN === null) throw new Error("rex binary required for OpenAPI AC-2 Lua check");
      const checkRes = await runCmd([REX_BIN, "config", "check", "--json", luaFile.path]);
      console.log(
        `AC-2 observation: rex config check --json exit=${checkRes.exitCode} actions=${JSON.stringify((JSON.parse(checkRes.stdout) as { actions?: Array<{ name?: string }> }).actions?.map((a) => a.name))}`,
      );
      expect(checkRes.exitCode).toBe(0);
      const parsedCheck = JSON.parse(checkRes.stdout) as {
        actions?: Array<{ name?: string }>;
      };
      expect((parsedCheck.actions ?? []).map((a) => a.name).sort()).toEqual([
        "oa_alpha_get_status",
        "oa_beta_get_status",
      ]);

      const rexSock = path.join(tmp, "rex-openapi.sock");
      const rexState = path.join(tmp, "rex-openapi-state");
      await startIsolatedRex(REX_BIN, {
        socketPath: rexSock,
        stateDir: rexState,
        configPath: luaFile.path,
        env: process.env as Record<string, string>,
      });

      const rexCall = await runCmd([
        REX_BIN,
        "--autostart=false",
        "-S",
        rexSock,
        "do",
        "oa_alpha_get_status",
        "--args",
        JSON.stringify({ detail: "via-rex" }),
      ]);
      console.log(
        `AC-2 observation: rex do oa_alpha_get_status exit=${rexCall.exitCode} stdout=${rexCall.stdout.trim().slice(0, 200)}`,
      );
      expect(rexCall.exitCode).toBe(0);
      const rexCallText = JSON.parse(rexCall.stdout.trim()) as unknown;
      expect(typeof rexCallText).toBe("string");
      expect(JSON.parse(rexCallText as string)).toEqual({
        ok: true,
        service: "contract",
        detail: "via-rex",
        items: [],
      });
    }
  }, 180_000);
});
