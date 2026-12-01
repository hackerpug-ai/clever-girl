import { afterEach, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer, type Server as HttpServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import zlib from "node:zlib";
import { z } from "zod";
import {
  buildClient,
  callServiceOperation,
  createClientRegistry,
  DEFAULT_USER_AGENT,
  inspectTrpcRouter,
  type NormalizedServiceContract,
  validateConfig,
} from "../src/index.ts";
import {
  inspectOpenApiApp,
  inspectOpenApiDocument,
  type OpenApiDocumentLike,
} from "../src/openapi.ts";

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
const activeHttpServers: HttpServer[] = [];
const activeProcs: ManagedProc[] = [];

afterEach(async () => {
  while (activeHttpServers.length > 0) {
    const server = activeHttpServers.pop();
    server?.closeAllConnections();
    server?.close();
  }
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

type RecordedHeaderFixtureRequest = {
  readonly method: string;
  readonly pathname: string;
  readonly authorization: string | null;
  readonly xTenant: string | null;
};

type HeaderFixtureRoute = {
  readonly route: number;
  readonly spelling: string;
  readonly required: boolean;
};

const HEADER_FIXTURE_ROUTES: readonly HeaderFixtureRoute[] = [
  { route: 1, spelling: "Authorization", required: false },
  { route: 2, spelling: "Authorization", required: true },
  { route: 3, spelling: "authorization", required: false },
  { route: 4, spelling: "authorization", required: true },
  { route: 5, spelling: "AUTHORIZATION", required: false },
  { route: 6, spelling: "AUTHORIZATION", required: true },
];

async function writeOpenApiHeaderFixtureModule(dir: string, filename: string): Promise<string> {
  const modulePath = path.join(dir, filename);
  const honoOpenApiImport = path.resolve(PACKAGE_ROOT, "node_modules", "@hono/zod-openapi");
  const source = [
    `import { createRoute, OpenAPIHono, z } from ${JSON.stringify(honoOpenApiImport)};`,
    "",
    "export const app = new OpenAPIHono();",
    `const routes = ${JSON.stringify(HEADER_FIXTURE_ROUTES)};`,
    "for (const entry of routes) {",
    "  const route = createRoute({",
    '    method: "get",',
    `    path: \`/echo/\${entry.route}\`,`,
    `    operationId: \`echo\${entry.route}\`,`,
    `    summary: \`Echo route \${entry.route}\`,`,
    "    request: {",
    "      headers: z.object({",
    "        [entry.spelling]: entry.required ? z.string() : z.string().optional(),",
    '        "x-tenant": z.string().optional(),',
    "      }),",
    "    },",
    "    responses: {",
    "      200: {",
    '        description: "Echo reply",',
    "        content: {",
    '          "application/json": {',
    "            schema: z.object({ ok: z.literal(true), route: z.number() }),",
    "          },",
    "        },",
    "      },",
    "    },",
    "  });",
    "  app.openapi(route, (c) => c.json({ ok: true, route: entry.route }, 200));",
    "}",
    "",
  ].join("\n");
  await Bun.write(modulePath, source);
  return modulePath;
}

async function startHeaderFixtureServer(modulePath: string): Promise<{
  readonly server: Bun.Server<undefined>;
  readonly port: number;
  readonly requests: RecordedHeaderFixtureRequest[];
  readonly app: Parameters<typeof inspectOpenApiApp>[0];
}> {
  const moduleRecord = (await import(pathToFileURL(modulePath).href)) as {
    app: Parameters<typeof inspectOpenApiApp>[0] & {
      fetch: (request: Request) => Response | Promise<Response>;
    };
  };
  const requests: RecordedHeaderFixtureRequest[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      requests.push({
        method: req.method,
        pathname: new URL(req.url).pathname,
        authorization: req.headers.get("authorization"),
        xTenant: req.headers.get("x-tenant"),
      });
      return moduleRecord.app.fetch(req);
    },
  });
  const port = server.port;
  if (port === undefined) {
    server.stop(true);
    throw new Error("Bun.serve did not bind a loopback port for the header fixture");
  }
  activeServers.push(server);
  return { server, port, requests, app: moduleRecord.app };
}

/** The fixture's environment: process env plus the service token, never SVC_TENANT. */
function headerFixtureEnv(overrides: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  delete env.SVC_TENANT;
  delete env.NODE_TLS_REJECT_UNAUTHORIZED;
  return { ...env, ...overrides };
}

function sliceLuaTable(text: string, openIndex: number): string {
  if (text[openIndex] !== "{") {
    throw new Error(`expected a Lua table at index ${openIndex}`);
  }
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"') {
      i += 1;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === "\\") i += 1;
        i += 1;
      }
      continue;
    }
    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(openIndex, i + 1);
    }
  }
  throw new Error("unterminated Lua table");
}

function luaTableTopLevelKeys(table: string): string[] {
  const keys: string[] = [];
  let depth = 0;
  for (let i = 0; i < table.length; i += 1) {
    const char = table[i];
    if (char === '"') {
      i += 1;
      while (i < table.length && table[i] !== '"') {
        if (table[i] === "\\") i += 1;
        i += 1;
      }
      continue;
    }
    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
    } else if (char === "[" && depth === 1) {
      const match = /^\["((?:[^"\\]|\\.)*)"\]\s*=/.exec(table.slice(i));
      if (match !== null) keys.push(JSON.parse(`"${match[1]}"`) as string);
    }
  }
  return keys;
}

/** Reads each generated action's argument names from its Rex `args` JSON Schema table. */
function readLuaActionArguments(content: string): Map<string, readonly string[]> {
  const actions = new Map<string, readonly string[]>();
  for (const block of content.split("rex.action({").slice(1)) {
    const nameMatch = /^\n {2}name = "((?:[^"\\]|\\.)*)",/.exec(block);
    if (nameMatch === null) {
      throw new Error(`Lua action block has no name: ${block.slice(0, 120)}`);
    }
    const name = JSON.parse(`"${nameMatch[1]}"`) as string;
    const argsMatch = /\n {2}args = (\{)/.exec(block);
    if (argsMatch === null) {
      throw new Error(`Lua action ${name} has no args table`);
    }
    const argsTable = sliceLuaTable(block, argsMatch.index + argsMatch[0].length - 1);
    const propertiesMatch = /\["properties"\] = (\{)/.exec(argsTable);
    const properties =
      propertiesMatch === null
        ? []
        : luaTableTopLevelKeys(
            sliceLuaTable(argsTable, propertiesMatch.index + propertiesMatch[0].length - 1),
          );
    actions.set(name, properties);
  }
  return actions;
}

/**
 * Puts each route's `Authorization` header parameter back into a contract the fixed
 * reader produced, in the route's own spelling and required flag, taken from the app's
 * own OpenAPI document. That is the list of header parameters `21c96d7`'s reader returned.
 */
function restoreAuthorizationParameters(
  contract: NormalizedServiceContract,
  document: OpenApiDocumentLike,
): NormalizedServiceContract {
  const operations = contract.operations.map((operation) => {
    const transport = operation.transport;
    if (transport.interface !== "openapi") return operation;
    const rawRoute = document.paths?.[transport.path]?.[transport.method.toLowerCase()];
    if (typeof rawRoute !== "object" || rawRoute === null) return operation;
    const parameters = (rawRoute as { parameters?: unknown }).parameters;
    if (!Array.isArray(parameters)) return operation;
    const headerNames = [...(transport.parameterLocations?.header ?? [])];
    let inputSchema = operation.inputSchema;
    let restored = false;
    for (const rawParameter of parameters) {
      if (typeof rawParameter !== "object" || rawParameter === null) continue;
      const parameter = rawParameter as { name?: unknown; in?: unknown; required?: unknown };
      if (typeof parameter.name !== "string" || parameter.in !== "header") continue;
      const name = parameter.name;
      if (name.toLowerCase() !== "authorization") continue;
      if (headerNames.some((existing) => existing.toLowerCase() === name.toLowerCase())) continue;
      headerNames.push(name);
      const schema = parameter.required === true ? z.string() : z.string().optional();
      const extendable = inputSchema as unknown as {
        extend(shape: Record<string, z.ZodType>): z.ZodType;
      };
      inputSchema = extendable.extend({ [name]: schema });
      restored = true;
    }
    if (!restored) return operation;
    return {
      ...operation,
      inputSchema,
      transport: {
        ...transport,
        parameterLocations: { ...transport.parameterLocations, header: headerNames },
      },
    };
  });
  return { ...contract, operations };
}

type HeaderFixtureCall = {
  readonly route: HeaderFixtureRoute;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly authorization: string | null;
  readonly xTenant: string | null;
};

describe("AC-11 (OpenAPI header parameters): action input never supplies or overrides a reserved header", () => {
  test("bundled program: Authorization is reserved on every route and each service's own header names are reserved for it", async () => {
    const tmp = await makeTempDir("cg-openapi-headers-");
    const modulePath = await writeOpenApiHeaderFixtureModule(tmp, "openapi-header-app.ts");
    const fixture = await startHeaderFixtureServer(modulePath);
    const baseUrl = `http://127.0.0.1:${fixture.port}`;

    const uuidA = makeUuidV4();
    const uuidB = makeUuidV4();
    const uuidC = makeUuidV4();
    const uuidD = makeUuidV4();
    const serviceToken = `svc-${crypto.randomBytes(18).toString("base64url")}`;
    const inputToken = `input-${crypto.randomBytes(18).toString("base64url")}`;
    const env = headerFixtureEnv({ SVC_TOKEN: serviceToken });

    const config = {
      mode: "bundled" as const,
      interface: "openapi" as const,
      allowLoopbackHttp: true,
      binaryName: "openapi-header-client",
      services: [
        {
          uuid: uuidA,
          name: "hdr-alpha",
          actionPrefix: "hdr_alpha",
          url: baseUrl,
          module: modulePath,
          exportName: "app",
        },
        {
          uuid: uuidB,
          name: "hdr-beta",
          actionPrefix: "hdr_beta",
          url: baseUrl,
          module: modulePath,
          exportName: "app",
          auth: { ref: "SVC_TOKEN" },
        },
        {
          uuid: uuidC,
          name: "hdr-gamma",
          actionPrefix: "hdr_gamma",
          url: baseUrl,
          module: modulePath,
          exportName: "app",
          headers: { "X-Tenant": { value: "acme" } },
        },
        {
          uuid: uuidD,
          name: "hdr-delta",
          actionPrefix: "hdr_delta",
          url: baseUrl,
          module: modulePath,
          exportName: "app",
          headers: { "X-Tenant": { ref: "SVC_TENANT", optional: true } },
        },
      ],
    };

    const outDir = path.join(tmp, "bundled");
    const built = await buildClient({ config, outDir });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.binaries).toHaveLength(1);
    const program = built.binaries[0]?.path;
    const luaFile = built.luaFiles[0];
    expect(program).toBeDefined();
    expect(luaFile).toBeDefined();
    if (program === undefined || luaFile === undefined) return;

    // The generated Lua: 24 actions, no Authorization argument in any case, and an
    // x-tenant argument only where the service's own headers do not reserve it.
    const luaActions = readLuaActionArguments(luaFile.content);
    expect(luaActions.size).toBe(24);
    const authorizationArguments = [...luaActions]
      .filter(([, args]) => args.some((arg) => arg.toLowerCase() === "authorization"))
      .map(([name]) => name)
      .sort();
    expect(authorizationArguments).toEqual([]);
    const tenantArgumentNames = [...luaActions]
      .filter(([, args]) => args.some((arg) => arg.toLowerCase() === "x-tenant"))
      .map(([name]) => name)
      .sort();
    const expectedTenantArgumentNames = [
      ...HEADER_FIXTURE_ROUTES.map((route) => `hdr_alpha_echo${route.route}`),
      ...HEADER_FIXTURE_ROUTES.map((route) => `hdr_beta_echo${route.route}`),
    ].sort();
    expect(tenantArgumentNames).toEqual(expectedTenantArgumentNames);

    const callRoute = async (
      uuid: string,
      route: HeaderFixtureRoute,
      input: unknown,
    ): Promise<HeaderFixtureCall> => {
      const before = fixture.requests.length;
      const result = await runCmd([program, "call", uuid, `echo${route.route}`], {
        stdinText: JSON.stringify(input),
        env,
      });
      expect(fixture.requests.length).toBe(before + 1);
      const recorded = fixture.requests[before];
      if (recorded === undefined) {
        throw new Error("the counting server recorded no request for the call");
      }
      return {
        route,
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
        authorization: recorded.authorization,
        xTenant: recorded.xTenant,
      };
    };

    const callsA: HeaderFixtureCall[] = [];
    for (const route of HEADER_FIXTURE_ROUTES) {
      callsA.push(
        await callRoute(uuidA, route, {
          [route.spelling]: `Bearer ${inputToken}`,
          "x-tenant": "other",
        }),
      );
    }
    expect(callsA.map((call) => call.authorization)).toEqual([null, null, null, null, null, null]);
    expect(callsA.map((call) => call.xTenant)).toEqual([
      "other",
      "other",
      "other",
      "other",
      "other",
      "other",
    ]);
    expect(callsA.map((call) => call.exitCode)).toEqual([0, 1, 0, 1, 0, 1]);
    expect(
      callsA.filter((call) => !call.route.required).map((call) => JSON.parse(call.stdout)),
    ).toEqual([
      { ok: true, route: 1 },
      { ok: true, route: 3 },
      { ok: true, route: 5 },
    ]);
    expect(
      callsA
        .filter((call) => call.route.required)
        .map((call) => {
          const error = JSON.parse(call.stderr) as { ok?: unknown; status?: unknown };
          return { ok: error.ok, status: error.status };
        }),
    ).toEqual([
      { ok: false, status: 400 },
      { ok: false, status: 400 },
      { ok: false, status: 400 },
    ]);

    const callsB: HeaderFixtureCall[] = [];
    for (const route of HEADER_FIXTURE_ROUTES) {
      callsB.push(
        await callRoute(uuidB, route, {
          [route.spelling]: `Bearer ${inputToken}`,
          "x-tenant": "other",
        }),
      );
    }
    expect(callsB.map((call) => call.authorization)).toEqual(
      HEADER_FIXTURE_ROUTES.map(() => `Bearer ${serviceToken}`),
    );
    expect(callsB.map((call) => call.xTenant)).toEqual(HEADER_FIXTURE_ROUTES.map(() => "other"));
    expect(callsB.map((call) => call.exitCode)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(callsB.map((call) => JSON.parse(call.stdout))).toEqual(
      HEADER_FIXTURE_ROUTES.map((route) => ({ ok: true, route: route.route })),
    );

    const recordC = await callRoute(uuidC, HEADER_FIXTURE_ROUTES[0] as HeaderFixtureRoute, {
      "x-tenant": "other",
    });
    const recordD = await callRoute(uuidD, HEADER_FIXTURE_ROUTES[0] as HeaderFixtureRoute, {
      "x-tenant": "other",
    });
    expect(recordC.xTenant).toBe("acme");
    expect(recordD.xTenant).toBeNull();
    expect(recordC.authorization).toBeNull();
    expect(recordD.authorization).toBeNull();
    expect(recordC.exitCode).toBe(0);
    expect(recordD.exitCode).toBe(0);
    expect(JSON.parse(recordC.stdout)).toEqual({ ok: true, route: 1 });
    expect(JSON.parse(recordD.stdout)).toEqual({ ok: true, route: 1 });

    expect(fixture.requests).toHaveLength(14);
    expect(
      fixture.requests.filter((record) => record.authorization?.includes(inputToken) === true),
    ).toEqual([]);

    console.log(
      `AC-11 observation: OpenAPI header fixture on port ${fixture.port} recorded ${fixture.requests.length} request(s) from the compiled program; A authorization=${JSON.stringify(callsA.map((call) => call.authorization))} exits=${JSON.stringify(callsA.map((call) => call.exitCode))}; B authorization=${JSON.stringify(callsB.map((call) => (call.authorization === `Bearer ${serviceToken}` ? "Bearer <service token>" : call.authorization)))} exits=${JSON.stringify(callsB.map((call) => call.exitCode))}; C x-tenant=${JSON.stringify(recordC.xTenant)}; D x-tenant=${JSON.stringify(recordD.xTenant)}; Lua actions=${luaActions.size} authorization-arg=${JSON.stringify(authorizationArguments)} x-tenant-arg=${tenantArgumentNames.length}`,
    );
  }, 180_000);

  test("client alone: a contract that still lists Authorization header parameters cannot supply or override the resolver's headers", async () => {
    const tmp = await makeTempDir("cg-openapi-headers-client-");
    const modulePath = await writeOpenApiHeaderFixtureModule(tmp, "openapi-header-app.ts");
    const fixture = await startHeaderFixtureServer(modulePath);
    const baseUrl = `http://127.0.0.1:${fixture.port}`;

    const uuidA = makeUuidV4();
    const uuidB = makeUuidV4();
    const uuidC = makeUuidV4();
    const uuidD = makeUuidV4();
    const serviceToken = `svc-${crypto.randomBytes(18).toString("base64url")}`;
    const inputToken = `input-${crypto.randomBytes(18).toString("base64url")}`;
    const env = headerFixtureEnv({ SVC_TOKEN: serviceToken });

    const config = {
      mode: "bundled" as const,
      interface: "openapi" as const,
      allowLoopbackHttp: true,
      binaryName: "openapi-header-client",
      services: [
        {
          uuid: uuidA,
          name: "hdr-alpha",
          actionPrefix: "hdr_alpha",
          url: baseUrl,
          module: modulePath,
          exportName: "app",
        },
        {
          uuid: uuidB,
          name: "hdr-beta",
          actionPrefix: "hdr_beta",
          url: baseUrl,
          module: modulePath,
          exportName: "app",
          auth: { ref: "SVC_TOKEN" },
        },
        {
          uuid: uuidC,
          name: "hdr-gamma",
          actionPrefix: "hdr_gamma",
          url: baseUrl,
          module: modulePath,
          exportName: "app",
          headers: { "X-Tenant": { value: "acme" } },
        },
        {
          uuid: uuidD,
          name: "hdr-delta",
          actionPrefix: "hdr_delta",
          url: baseUrl,
          module: modulePath,
          exportName: "app",
          headers: { "X-Tenant": { ref: "SVC_TENANT", optional: true } },
        },
      ],
    };

    const validated = validateConfig(config);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const document = fixture.app.getOpenAPIDocument?.({
      openapi: "3.1.0",
      info: { title: "OpenAPI Header Fixture", version: "1.0.0" },
    });
    expect(document).toBeDefined();
    if (document === undefined) return;

    const readerContract = inspectOpenApiApp(fixture.app);
    expect(readerContract.operations).toHaveLength(6);
    for (const operation of readerContract.operations) {
      if (operation.transport.interface !== "openapi") continue;
      const headerNames = operation.transport.parameterLocations?.header ?? [];
      expect(headerNames.some((name) => name.toLowerCase() === "authorization")).toBe(false);
    }

    // The client is given exactly the header parameters `21c96d7`'s reader returned.
    const contract = restoreAuthorizationParameters(readerContract, document);
    for (const route of HEADER_FIXTURE_ROUTES) {
      const operation = contract.operations.find((entry) => entry.name === `echo${route.route}`);
      expect(operation).toBeDefined();
      if (operation === undefined || operation.transport.interface !== "openapi") continue;
      expect(operation.transport.parameterLocations?.header ?? []).toContain(route.spelling);
    }

    const registry = createClientRegistry({
      services: validated.config.services.map((service) => ({ config: service, contract })),
    });

    const callRoute = async (
      uuid: string,
      route: HeaderFixtureRoute,
      input: unknown,
    ): Promise<{ readonly authorization: string | null; readonly xTenant: string | null }> => {
      const before = fixture.requests.length;
      await callServiceOperation(registry, uuid, `echo${route.route}`, input, { env });
      expect(fixture.requests.length).toBe(before + 1);
      const recorded = fixture.requests[before];
      if (recorded === undefined) {
        throw new Error("the counting server recorded no request for the call");
      }
      return { authorization: recorded.authorization, xTenant: recorded.xTenant };
    };

    const recordsA: Array<{ authorization: string | null; xTenant: string | null }> = [];
    for (const route of HEADER_FIXTURE_ROUTES) {
      recordsA.push(
        await callRoute(uuidA, route, {
          [route.spelling]: `Bearer ${inputToken}`,
          "x-tenant": "other",
        }),
      );
    }
    expect(recordsA.map((record) => record.authorization)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(recordsA.map((record) => record.xTenant)).toEqual([
      "other",
      "other",
      "other",
      "other",
      "other",
      "other",
    ]);

    const recordsB: Array<{ authorization: string | null; xTenant: string | null }> = [];
    for (const route of HEADER_FIXTURE_ROUTES) {
      recordsB.push(
        await callRoute(uuidB, route, {
          [route.spelling]: `Bearer ${inputToken}`,
          "x-tenant": "other",
        }),
      );
    }
    expect(recordsB.map((record) => record.authorization)).toEqual(
      HEADER_FIXTURE_ROUTES.map(() => `Bearer ${serviceToken}`),
    );
    expect(recordsB.map((record) => record.xTenant)).toEqual(
      HEADER_FIXTURE_ROUTES.map(() => "other"),
    );

    const recordC = await callRoute(uuidC, HEADER_FIXTURE_ROUTES[0] as HeaderFixtureRoute, {
      "x-tenant": "other",
    });
    const recordD = await callRoute(uuidD, HEADER_FIXTURE_ROUTES[0] as HeaderFixtureRoute, {
      "x-tenant": "other",
    });
    expect(recordC.xTenant).toBe("acme");
    expect(recordD.xTenant).toBeNull();
    expect(recordC.authorization).toBeNull();

    expect(fixture.requests).toHaveLength(14);
    expect(
      fixture.requests.filter((record) => record.authorization?.includes(inputToken) === true),
    ).toEqual([]);
    expect(
      fixture.requests.filter((record) => record.xTenant?.includes("other") === true).length,
    ).toBe(12);

    console.log(
      `AC-11 observation: OpenAPI header fixture on port ${fixture.port} recorded ${fixture.requests.length} request(s) through callServiceOperation; A authorization=${JSON.stringify(recordsA.map((record) => record.authorization))}; B authorization=${JSON.stringify(recordsB.map((record) => (record.authorization === `Bearer ${serviceToken}` ? "Bearer <service token>" : record.authorization)))}; C x-tenant=${JSON.stringify(recordC.xTenant)}; D x-tenant=${JSON.stringify(recordD.xTenant)}`,
    );
  }, 120_000);
});

type OpenApiFixtureApp = Parameters<typeof inspectOpenApiApp>[0] & {
  fetch: (request: Request) => Response | Promise<Response>;
};
type TrpcFixtureRouter = Parameters<typeof inspectTrpcRouter>[0];

async function writeServiceModule(dir: string, filename: string, body: string): Promise<string> {
  const modulePath = path.join(dir, filename);
  const dependency = (name: string) =>
    JSON.stringify(path.resolve(PACKAGE_ROOT, "node_modules", name));
  await Bun.write(
    modulePath,
    [
      `import { initTRPC } from ${dependency("@trpc/server")};`,
      `import { createRoute, OpenAPIHono, z as oz } from ${dependency("@hono/zod-openapi")};`,
      `import { z } from ${dependency("zod")};`,
      "const t = initTRPC.create({ isDev: false });",
      body,
    ].join("\n"),
  );
  return modulePath;
}

async function trpcHandler(
  router: TrpcFixtureRouter,
): Promise<(req: Request) => Promise<Response>> {
  const { fetchRequestHandler } = await import("@trpc/server/adapters/fetch");
  return (req) =>
    fetchRequestHandler({
      endpoint: "/trpc",
      req,
      router: router as never,
      createContext: (() => ({})) as never,
      allowBatching: false,
    });
}

function serve(fetch: (req: Request) => Response | Promise<Response>): number {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });
  activeServers.push(server);
  if (server.port === undefined) throw new Error("Bun.serve did not bind a loopback port");
  return server.port;
}

/** The exact text one call printed on each stream. */
function callProgram(program: string, uuid: string, operation: string, input: unknown) {
  return runCmd([program, "call", uuid, operation], {
    stdinText: JSON.stringify(input),
    env: headerFixtureEnv({}),
  });
}

/** What a call must print: one JSON line on one stream, and no bytes at all on the other. */
function printsOnly(reply: Readonly<Record<string, unknown>>) {
  const line = `${JSON.stringify(reply)}\n`;
  return reply.ok === false
    ? { exitCode: 1, stdout: "", stderr: line }
    : { exitCode: 0, stdout: line, stderr: "" };
}

const ITEM_SERVICES = `
export const applied = { trpc: 0, openapi: 0 };
const item = (pad: number) => ({ ok: true as const, pad: "x".repeat(pad) });

const input = z.object({ pad: z.number().int() });
const output = z.object({ ok: z.literal(true), pad: z.string() });
export const router = t.router({
  readItem: t.procedure.input(input).output(output).query(({ input }) => item(input.pad)),
  removeItem: t.procedure.input(input).output(output).mutation(({ input }) => {
    applied.trpc += 1;
    return item(input.pad);
  }),
});

const route = (method: "get" | "delete", operationId: string) =>
  createRoute({
    method,
    path: "/item",
    operationId,
    request: { query: oz.object({ pad: oz.string() }) },
    responses: {
      200: {
        description: "Item",
        content: {
          "application/json": { schema: oz.object({ ok: oz.literal(true), pad: oz.string() }) },
        },
      },
    },
  });
export const app = new OpenAPIHono();
app.openapi(route("get", "readItem"), (c) =>
  c.json(item(Number(c.req.valid("query").pad)), 200),
);
app.openapi(route("delete", "removeItem"), (c) => {
  applied.openapi += 1;
  return c.json(item(Number(c.req.valid("query").pad)), 200);
});
`;

type ReplyMode = "whole" | "stall" | "drop";
type ReplyEncoder = (body: Buffer) => { readonly encoding: string; readonly body: Buffer };

/**
 * A real HTTP server in front of a real handler. The handler always runs to the end;
 * `stall` and `drop` then send the headers and half of its reply's body.
 */
async function startCutOffServer(handle: (req: Request) => Response | Promise<Response>) {
  const state = {
    port: 0,
    mode: "whole" as ReplyMode,
    encode: undefined as ReplyEncoder | undefined,
    requests: 0,
  };
  const server = createServer(async (req, res) => {
    state.requests += 1;
    const chunks: Uint8Array[] = [];
    for await (const chunk of req) chunks.push(chunk as Uint8Array);
    const reply = await handle(
      new Request(`http://127.0.0.1${req.url}`, {
        method: req.method ?? "GET",
        headers: req.headers as Record<string, string>,
        ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
      }),
    );
    const plain = Buffer.from(await reply.arrayBuffer());
    const encoded = state.encode?.(plain);
    const body = encoded?.body ?? plain;
    res.writeHead(reply.status, {
      "content-type": "application/json",
      "content-length": String(body.length),
      ...(encoded === undefined ? {} : { "content-encoding": encoded.encoding }),
    });
    if (state.mode === "whole") {
      res.end(body);
      return;
    }
    res.write(body.subarray(0, Math.floor(body.length / 2)));
    if (state.mode === "drop") setTimeout(() => res.socket?.destroy(), 50);
  });
  activeHttpServers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("node:http did not bind a loopback port");
  }
  state.port = address.port;
  return state;
}

/** Both item services behind cut-off servers, with one compiled program and the Lua that calls them. */
async function startItemServices() {
  const tmp = await makeTempDir("cg-cut-off-");
  const modulePath = await writeServiceModule(tmp, "items.ts", ITEM_SERVICES);
  const items = (await import(pathToFileURL(modulePath).href)) as {
    applied: { trpc: number; openapi: number };
    router: TrpcFixtureRouter;
    app: OpenApiFixtureApp;
  };
  const trpc = await startCutOffServer(await trpcHandler(items.router));
  const openapi = await startCutOffServer((req) => items.app.fetch(req));
  const targets = [
    { kind: "trpc" as const, server: trpc, uuid: makeUuidV4(), pad: (n: number) => n },
    { kind: "openapi" as const, server: openapi, uuid: makeUuidV4(), pad: (n: number) => `${n}` },
  ];
  const built = await buildClient({
    config: {
      mode: "bundled",
      allowLoopbackHttp: true,
      timeoutMs: 1_000,
      maxResponseBytes: 4_096,
      services: targets.map(({ kind, server, uuid }) => ({
        uuid,
        name: `items-${kind}`,
        interface: kind,
        url: `http://127.0.0.1:${server.port}${kind === "trpc" ? "/trpc" : ""}`,
        module: modulePath,
        exportName: kind === "trpc" ? "router" : "app",
      })),
    },
    outDir: path.join(tmp, "dist"),
  });
  if (!built.ok) throw new Error(`the item services did not build: ${built.message}`);
  const program = built.binaries[0]?.path ?? "";
  const luaPath = built.luaFiles[0]?.path ?? "";

  /** Makes one call and records all it printed, its requests and the changes it applied. */
  const call = async (
    { kind, server, uuid, pad }: (typeof targets)[number],
    operation: "readItem" | "removeItem",
    size: number,
  ) => {
    const before = { requests: server.requests, applied: items.applied[kind] };
    const printed = await callProgram(program, uuid, operation, { pad: pad(size) });
    return {
      ...printed,
      requests: server.requests - before.requests,
      applied: items.applied[kind] - before.applied,
    };
  };
  return { targets, call, luaPath, modulePath };
}

const LOST_REPLY = {
  readItem: {
    stall: { ok: false, error: "service_unavailable", reason: "timeout" },
    drop: { ok: false, error: "service_unavailable", reason: "network_error" },
  },
  removeItem: {
    stall: { ok: false, error: "unknown_outcome", reason: "timeout_after_send" },
    drop: { ok: false, error: "unknown_outcome", reason: "connection_lost_after_send" },
  },
} as const;
const REPLY_TOO_LARGE = {
  ok: false,
  error: "response_too_large",
  reason: "response_too_large",
  status: 200,
} as const;
const wholeItem = (pad: number) => ({ ok: true, pad: "x".repeat(pad) });

describe("AC-15: a reply that is cut off while its body is read", () => {
  test("AC-15: a state-changing call is unknown_outcome, a query is service_unavailable, and only an over-limit reply is response_too_large", async () => {
    const { targets, call } = await startItemServices();

    // A plain fetch receives the headers of both cut-off replies, then fails on the body.
    for (const { kind, server } of targets) {
      const item =
        kind === "trpc"
          ? `trpc/readItem?input=${encodeURIComponent('{"pad":2000}')}`
          : "item?pad=2000";
      for (const mode of ["stall", "drop"] as const) {
        server.mode = mode;
        const response = await fetch(`http://127.0.0.1:${server.port}/${item}`, {
          signal: AbortSignal.timeout(1_000),
        });
        const body = await response.text().then(
          () => "whole",
          () => "cut off",
        );
        expect({ kind, mode, status: response.status, body }).toEqual({
          kind,
          mode,
          status: 200,
          body: "cut off",
        });
      }
    }

    const groups = [
      { mode: "whole", pad: 2_000 },
      { mode: "stall", pad: 2_000 },
      { mode: "drop", pad: 2_000 },
      { mode: "whole", pad: 8_000 },
    ] as const;
    const observed: unknown[] = [];
    const expected: unknown[] = [];
    for (const target of targets) {
      for (const operation of ["readItem", "removeItem"] as const) {
        for (const { mode, pad } of groups) {
          const id = `${target.kind} ${operation} ${mode} ${pad}`;
          target.server.mode = mode;
          observed.push({ id, ...(await call(target, operation, pad)) });
          const reply =
            mode !== "whole"
              ? LOST_REPLY[operation][mode]
              : pad === 8_000
                ? REPLY_TOO_LARGE
                : wholeItem(pad);
          expected.push({
            id,
            ...printsOnly(reply),
            requests: 1,
            applied: operation === "removeItem" ? 1 : 0,
          });
        }
      }
    }
    expect(observed).toHaveLength(16);
    expect(observed).toEqual(expected);
  }, 180_000);

  test("AC-15: a compressed reply is decoded under the size limit, prints one line when it is cut off, and is lost when its data is corrupt", async () => {
    const { targets, call } = await startItemServices();
    const codecs: Record<string, (body: Buffer) => Buffer> = {
      gzip: (body) => zlib.gzipSync(body),
      deflate: (body) => zlib.deflateSync(body),
      br: (body) => zlib.brotliCompressSync(body),
      zstd: (body) => zlib.zstdCompressSync(body),
    };
    const badChecksum = (body: Buffer) => {
      const copy = Buffer.from(body);
      copy.writeUInt32LE((copy.readUInt32LE(copy.length - 8) ^ 1) >>> 0, copy.length - 8);
      return copy;
    };
    type Case = {
      readonly name: string;
      readonly encoding: string;
      /** Corrupts a reply that still arrives complete. Bun then prints a line of its own first. */
      readonly damage?: (body: Buffer) => Buffer;
      readonly mode?: ReplyMode;
      readonly pad?: number;
      readonly result: "whole" | "stall" | "drop" | "too large";
    };
    const cases: Case[] = [
      ...Object.keys(codecs).flatMap((encoding): Case[] => [
        { name: "valid", encoding, result: "whole" },
        { name: "stalled", encoding, mode: "stall", result: "stall" },
        { name: "dropped", encoding, mode: "drop", result: "drop" },
        {
          name: "truncated",
          encoding,
          damage: (body) => body.subarray(0, Math.floor(body.length / 2)),
          result: "drop",
        },
        {
          name: "not compressed",
          encoding,
          damage: () => Buffer.from("this is not compressed data"),
          result: "drop",
        },
      ]),
      { name: "bad checksum", encoding: "gzip", damage: badChecksum, result: "drop" },
      { name: "over the limit once decoded", encoding: "gzip", pad: 8_000, result: "too large" },
    ];

    const target = targets[1];
    if (target === undefined) throw new Error("no OpenAPI target");
    const observed: unknown[] = [];
    const expected: unknown[] = [];
    for (const { name, encoding, damage, mode = "whole", pad = 2_000, result } of cases) {
      for (const operation of ["readItem", "removeItem"] as const) {
        const id = `${encoding} ${name} ${operation}`;
        target.server.mode = mode;
        target.server.encode = (body) => {
          const compressed = codecs[encoding]?.(body) ?? body;
          return { encoding, body: damage?.(compressed) ?? compressed };
        };
        const seen = await call(target, operation, pad);
        const lastLine = `${seen.stderr.trimEnd().split("\n").at(-1)}\n`;
        observed.push({ id, ...seen, ...(damage === undefined ? {} : { stderr: lastLine }) });
        const reply =
          result === "whole"
            ? wholeItem(pad)
            : result === "too large"
              ? REPLY_TOO_LARGE
              : LOST_REPLY[operation][result];
        expected.push({
          id,
          ...printsOnly(reply),
          requests: 1,
          applied: operation === "removeItem" ? 1 : 0,
        });
      }
    }
    expect(observed).toHaveLength(44);
    expect(observed).toEqual(expected);
  }, 180_000);

  test("AC-15: through Rex, a corrupt compressed reply's error is only the program's JSON, and any other error keeps all its text", async () => {
    if (luaToolSkip(REX_BIN)) return;
    if (REX_BIN === null) throw new Error("rex binary required for the Rex error check");
    const rexBin = REX_BIN;
    const { targets, call, luaPath, modulePath } = await startItemServices();
    const rexDir = await makeTempDir("cg-rex-");
    const startRex = async (name: string, configPath: string) => {
      const socketPath = path.join(rexDir, `${name}.sock`);
      await startIsolatedRex(rexBin, {
        socketPath,
        stateDir: path.join(rexDir, `${name}-state`),
        configPath,
        env: headerFixtureEnv({}),
      });
      return (action: string, input: unknown) =>
        runCmd(
          [
            rexBin,
            "--autostart=false",
            "-S",
            socketPath,
            "do",
            action,
            "--args",
            JSON.stringify(input),
          ],
          { timeoutMs: 15_000 },
        );
    };

    const throughRex = await startRex("items", luaPath);
    for (const target of targets) {
      for (const encoding of ["gzip", "deflate", "br", "zstd"]) {
        target.server.encode = () => ({
          encoding,
          body: Buffer.from("this is not compressed data"),
        });
        for (const [operation, segment] of [
          ["readItem", "read_item"],
          ["removeItem", "remove_item"],
        ] as const) {
          const error = JSON.stringify(LOST_REPLY[operation].drop);
          // Run without Rex, the program prints Bun's own line first, then its JSON.
          const direct = await call(target, operation, 10);
          expect(direct.stderr.trimEnd().split("\n")).toEqual([
            expect.stringMatching(/^Decompression error: /),
            error,
          ]);
          const before = target.server.requests;
          const seen = await throughRex(`items_${target.kind}_${segment}`, {
            pad: target.pad(10),
          });
          expect({ encoding, ...seen, requests: target.server.requests - before }).toEqual({
            encoding,
            exitCode: 1,
            stdout: "",
            stderr: `Error: ${error}\n`,
            requests: 1,
          });
        }
      }
    }

    // A command that is not the client. It prints the text in `stderr.txt` and fails.
    const stderrPath = path.join(rexDir, "stderr.txt");
    const commandPath = path.join(rexDir, "other-command");
    await Bun.write(commandPath, `#!/bin/sh\ncat '${stderrPath}' >&2\nexit 1\n`);
    await chmod(commandPath, 0o755);
    const other = await buildClient({
      config: {
        mode: "bundled",
        services: [
          {
            uuid: makeUuidV4(),
            name: "other",
            url: "https://items.invalid/trpc",
            module: modulePath,
            exportName: "router",
          },
        ],
      },
      outDir: path.join(rexDir, "other"),
      compile: false,
      commandPath,
    });
    if (!other.ok) throw new Error(`the other command's Lua did not build: ${other.message}`);
    const throughOther = await startRex("other", other.luaFiles[0]?.path ?? "");

    const bunLine = "Decompression error: ZlibError";
    const json = JSON.stringify(LOST_REPLY.removeItem.drop);
    const ofSize = (size: number) => {
      const start = `${bunLine}\n{"ok":false,"error":"`;
      return `${start}${"x".repeat(size - start.length - 3)}"}\n`;
    };
    const atLimit = ofSize(1_024);
    expect(atLimit).toHaveLength(1_024);
    const kept = (text: string) => text.replace(/[\r\n]+/g, " ").trim();
    const onlyJson: readonly string[] = [`${bunLine}\r\n${json}\r\n`, atLimit];
    const keptWhole: readonly string[] = [
      "one\r\ntwo\r\n",
      `${json}\n`,
      'first line\n{"ok":false, not json}\n',
      'first line\n{"ok":false,"other":1}\n',
      `first line\n${json}\n`,
      `first line\n${bunLine}\n${json}\n`,
      `${bunLine}\nsecond line\n${json}\n`,
      `${bunLine}\n${json}\nlast line\n`,
      `${bunLine}\n{"ok":false, not json}\n`,
      `${bunLine}\n{"ok":false,"other":1}\n`,
      `${bunLine}\n`,
      ofSize(1_025),
      `${bunLine}\n{"ok":false,"error":"${"x".repeat(1_000_000)}"}\n`,
      `{"ok":false,"error":"${"x".repeat(1_000_000)}"}\n`,
      `${"\n".repeat(50_000)}diagnostic\n`,
    ];
    for (const [text, message] of [
      ...onlyJson.map((text) => [text, text.trim().split(/[\r\n]+/)[1] ?? ""] as const),
      ...keptWhole.map((text) => [text, kept(text)] as const),
    ]) {
      await Bun.write(stderrPath, text);
      for (const action of ["other_read_item", "other_remove_item"]) {
        const started = performance.now();
        const seen = await throughOther(action, { pad: 10 });
        const inTime = performance.now() - started < 5_000;
        expect({ action, start: text.slice(0, 80), inTime, ...seen }).toEqual({
          action,
          start: text.slice(0, 80),
          inTime: true,
          exitCode: 1,
          stdout: "",
          stderr: `Error: ${message}\n`,
        });
      }
    }
  }, 180_000);
});

describe("AC-17: what validateOutput does with a reply", () => {
  test("AC-17: extra keys survive only when the schema allows them, and wire number formatting is not preserved", async () => {
    const tmp = await makeTempDir("cg-validate-output-");
    // The client is built from version 1. The running service is version 2, which adds a field.
    const modulePath = await writeServiceModule(
      tmp,
      "v1.ts",
      `
export const router = t.router({
  closed: t.procedure.output(z.object({ n: z.number() })).query(() => ({ n: 1 })),
  open: t.procedure.output(z.looseObject({ n: z.number() })).query(() => ({ n: 1 })),
  none: t.procedure.query(() => ({ n: 1 })),
});
export const app = new OpenAPIHono();
app.openapi(
  createRoute({
    method: "get",
    path: "/wire",
    operationId: "readWire",
    responses: {
      200: {
        description: "Wire",
        content: { "application/json": { schema: oz.object({ n: oz.number() }) } },
      },
    },
  }),
  (c) => c.body('{"n":1.0,"extra":true}', 200, { "content-type": "application/json" }) as never,
);
`,
    );
    const newerPath = await writeServiceModule(
      tmp,
      "v2.ts",
      `
const reply = () => ({ n: 1, extra: true });
export const router = t.router({
  closed: t.procedure.query(reply),
  open: t.procedure.query(reply),
  none: t.procedure.query(reply),
});
`,
    );
    const v1 = (await import(pathToFileURL(modulePath).href)) as {
      router: TrpcFixtureRouter;
      app: OpenApiFixtureApp;
    };
    const v2 = (await import(pathToFileURL(newerPath).href)) as { router: TrpcFixtureRouter };
    const trpcUuid = makeUuidV4();
    const openapiUuid = makeUuidV4();
    const openapiPort = serve((req) => v1.app.fetch(req));
    const config = {
      mode: "bundled" as const,
      allowLoopbackHttp: true,
      services: [
        {
          uuid: trpcUuid,
          name: "versions",
          url: `http://127.0.0.1:${serve(await trpcHandler(v2.router))}/trpc`,
          module: modulePath,
          exportName: "router",
        },
        {
          uuid: openapiUuid,
          name: "wire",
          interface: "openapi" as const,
          url: `http://127.0.0.1:${openapiPort}`,
          module: modulePath,
          exportName: "app",
        },
      ],
    };
    const built = await buildClient({ config, outDir: path.join(tmp, "dist") });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const program = built.binaries[0]?.path ?? "";

    expect(await (await fetch(`http://127.0.0.1:${openapiPort}/wire`)).text()).toBe(
      '{"n":1.0,"extra":true}',
    );
    expect(await callProgram(program, trpcUuid, "closed", {})).toEqual(
      printsOnly({ ok: false, error: "invalid_response", reason: "output_validation" }),
    );
    for (const [uuid, operation] of [
      [trpcUuid, "open"],
      [trpcUuid, "none"],
      [openapiUuid, "readWire"],
    ] as const) {
      expect({ operation, ...(await callProgram(program, uuid, operation, {})) }).toEqual({
        operation,
        exitCode: 0,
        stdout: '{"n":1,"extra":true}\n',
        stderr: "",
      });
    }

    const validated = validateConfig(config);
    expect(validated.ok).toBe(true);
    const service = validated.ok ? validated.config.services[0] : undefined;
    if (service === undefined) return;
    const registry = createClientRegistry({
      services: [{ config: service, contract: inspectTrpcRouter(v1.router) }],
    });
    expect(await callServiceOperation(registry, trpcUuid, "closed", {})).toEqual({
      ok: true,
      data: { n: 1, extra: true },
    });
  }, 120_000);
});

describe("User-Agent and JSON Content-Type", () => {
  test("the client's value is the only one sent, whatever it replaces, and other headers are still merged", async () => {
    const tmp = await makeTempDir("cg-own-headers-");
    const modulePath = await writeServiceModule(
      tmp,
      "echo.ts",
      `
const ok = () => ({ ok: true as const });
export const router = t.router({
  read: t.procedure.query(ok),
  write: t.procedure.input(z.object({ text: z.string() })).mutation(ok),
});
const common = {
  path: "/echo",
  responses: {
    200: {
      description: "Echo",
      content: { "application/json": { schema: oz.object({ ok: oz.literal(true) }) } },
    },
  },
};
const text = oz.string().optional();
const headers = oz.object({
  "User-Agent": text,
  "CONTENT-TYPE": text,
  "X-Label": text,
  "x-label": text,
});
export const app = new OpenAPIHono();
app.openapi(
  createRoute({ ...common, method: "get", operationId: "read", request: { headers } }),
  (c) => c.json(ok(), 200),
);
app.openapi(
  createRoute({
    ...common,
    method: "post",
    operationId: "write",
    request: {
      headers,
      body: {
        required: true,
        content: { "application/json": { schema: oz.object({ text: oz.string() }) } },
      },
    },
  }),
  (c) => c.json(ok(), 200),
);
`,
    );
    const echo = (await import(pathToFileURL(modulePath).href)) as {
      router: TrpcFixtureRouter;
      app: OpenApiFixtureApp;
    };
    const sent: Array<Record<"userAgent" | "contentType" | "label", string | null>> = [];
    const recorded = (handle: (req: Request) => Response | Promise<Response>) =>
      serve((req) => {
        sent.push({
          userAgent: req.headers.get("user-agent"),
          contentType: req.headers.get("content-type"),
          label: req.headers.get("x-label"),
        });
        return handle(req);
      });
    const urls = {
      trpc: `http://127.0.0.1:${recorded(await trpcHandler(echo.router))}/trpc`,
      openapi: `http://127.0.0.1:${recorded((req) => echo.app.fetch(req))}`,
    };

    const spellings = [
      ["User-Agent", "Content-Type"],
      ["USER-AGENT", "Content-type"],
      ["user-agent", "content-type"],
      null,
    ] as const;
    const targets = (["trpc", "openapi"] as const).flatMap((kind) =>
      spellings.map((names, index) => ({
        kind,
        names,
        uuid: makeUuidV4(),
        name: `${kind}-${index}`,
      })),
    );
    const built = await buildClient({
      config: {
        mode: "bundled",
        allowLoopbackHttp: true,
        services: targets.map(({ kind, names, uuid, name }) => ({
          uuid,
          name,
          interface: kind,
          url: urls[kind],
          module: modulePath,
          exportName: kind === "trpc" ? "router" : "app",
          ...(names === null
            ? {}
            : { headers: { [names[0]]: { value: "cfg-ua" }, [names[1]]: { value: "text/cfg" } } }),
        })),
      },
      outDir: path.join(tmp, "dist"),
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const program = built.binaries[0]?.path ?? "";

    const observed: unknown[] = [];
    const expected: unknown[] = [];
    for (const { kind, names, uuid, name } of targets) {
      for (const operation of ["read", "write"] as const) {
        const call = `${name} ${names?.join(" ") ?? "no configured headers"} ${operation}`;
        const body = { text: "hello" };
        const input =
          kind === "trpc"
            ? operation === "write"
              ? body
              : {}
            : {
                // A header cannot hold this value, so it must be dropped before it is checked.
                "User-Agent": "Жук",
                "CONTENT-TYPE": operation === "write" ? "Жук" : "text/from-input",
                "X-Label": "One",
                "x-label": "Two",
                ...(operation === "write" ? { body } : {}),
              };
        const ownContentType = kind === "openapi" ? "text/from-input" : null;
        const before = sent.length;
        const result = await callProgram(program, uuid, operation, input);
        observed.push({ call, ...result, sent: sent.slice(before) });
        expected.push({
          call,
          ...printsOnly({ ok: true }),
          sent: [
            {
              userAgent: DEFAULT_USER_AGENT,
              contentType:
                operation === "write"
                  ? "application/json"
                  : names === null
                    ? ownContentType
                    : "text/cfg",
              label: kind === "openapi" ? "One, Two" : null,
            },
          ],
        });
      }
    }
    expect(observed).toHaveLength(16);
    expect(observed).toEqual(expected);
  }, 120_000);
});
