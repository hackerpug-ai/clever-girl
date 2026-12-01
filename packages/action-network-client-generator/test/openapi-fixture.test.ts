import { afterEach, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import {
  buildClient,
  callServiceOperation,
  createClientRegistry,
  DEFAULT_USER_AGENT,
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
