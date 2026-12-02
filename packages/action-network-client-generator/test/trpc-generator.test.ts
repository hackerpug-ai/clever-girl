import { afterEach, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  buildClient,
  callServiceOperation,
  createClientRegistry,
  DEFAULT_USER_AGENT,
  fromLua,
  generateServiceLua,
  inspectTrpcRouter,
  luaString,
  resolveCompileArgs,
  validateConfig,
} from "../src/index.ts";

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

function makeRuntimeToken(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(16).toString("hex")}`;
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

type RecordedTrpcRequest = {
  readonly method: string;
  readonly pathname: string;
  readonly search: string;
  readonly authorization: string | null;
  readonly userAgent: string | null;
  readonly headers: Readonly<Record<string, string>>;
};

async function writeFixtureRouterModule(dir: string, filename: string): Promise<string> {
  const modulePath = path.join(dir, filename);
  const trpcServerImport = path.resolve(PACKAGE_ROOT, "node_modules", "@trpc/server");
  const zodImport = path.resolve(PACKAGE_ROOT, "node_modules", "zod");
  const source = [
    `import { initTRPC } from ${JSON.stringify(trpcServerImport)};`,
    `import { z } from ${JSON.stringify(zodImport)};`,
    "",
    "const t = initTRPC.create({ isDev: false });",
    "",
    "type FixtureContext = { tag?: string };",
    "",
    "export const router = t.router({",
    "  listItems: t.procedure",
    '    .meta({ title: "List items — café", description: "List fixture items with tags", keywords: "list items query" })',
    "    .input(z.object({",
    "      filter: z.string().optional(),",
    "      tags: z.array(z.string()).optional(),",
    "      payloadBytes: z.number().int().min(0).optional(),",
    "    }))",
    "    .output(z.object({",
    "      service: z.string(),",
    "      items: z.array(z.string()),",
    "      note: z.string().nullable(),",
    "      echoTags: z.array(z.string()),",
    "      blob: z.string().optional(),",
    "    }))",
    "    .query(({ input, ctx }) => {",
    '      const tag = (ctx as FixtureContext).tag ?? "fixture";',
    "      return {",
    "        service: tag,",
    "        items: [],",
    "        note: null,",
    "        echoTags: input.tags ?? [],",
    "        ...(input.payloadBytes !== undefined && input.payloadBytes > 0",
    '          ? { blob: "x".repeat(input.payloadBytes) }',
    "          : {}),",
    "      };",
    "    }),",
    "  createItem: t.procedure",
    '    .meta({ title: "Create item", description: "Create fixture item", keywords: "create item mutation" })',
    "    .input(z.object({",
    "      name: z.string().min(1),",
    "      tags: z.array(z.string()),",
    "    }))",
    "    .output(z.object({",
    "      service: z.string(),",
    "      created: z.literal(true),",
    "      id: z.string(),",
    "      name: z.string(),",
    "      tags: z.array(z.string()),",
    "      extra: z.string().nullable(),",
    "    }))",
    "    .mutation(({ input, ctx }) => {",
    '      const tag = (ctx as FixtureContext).tag ?? "fixture";',
    "      return {",
    "        service: tag,",
    "        created: true as const,",
    '        id: "item-" + input.name,',
    "        name: input.name,",
    "        tags: input.tags,",
    "        extra: null,",
    "      };",
    "    }),",
    "});",
    "",
  ].join("\n");
  await Bun.write(modulePath, source);
  return modulePath;
}

async function startTrpcFixtureServer(
  modulePath: string,
  serviceTag: string,
): Promise<{
  readonly server: Bun.Server<undefined>;
  readonly port: number;
  readonly requests: RecordedTrpcRequest[];
}> {
  const moduleRecord = (await import(pathToFileURL(modulePath).href)) as {
    router: Parameters<typeof inspectTrpcRouter>[0];
  };
  const { fetchRequestHandler } = await import("@trpc/server/adapters/fetch");
  const requests: RecordedTrpcRequest[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const parsedUrl = new URL(req.url);
      const headerMap: Record<string, string> = {};
      req.headers.forEach((v, k) => {
        headerMap[k] = v;
      });
      requests.push({
        method: req.method,
        pathname: parsedUrl.pathname,
        search: parsedUrl.search,
        authorization: req.headers.get("authorization"),
        userAgent: req.headers.get("user-agent"),
        headers: headerMap,
      });
      return fetchRequestHandler({
        endpoint: "/trpc",
        req,
        router: moduleRecord.router as never,
        createContext: (() => ({ tag: serviceTag })) as never,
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
  return { server, port, requests };
}

function luaToolSkip(tool: string | null): boolean {
  return tool === null && process.env.CI === "true" && process.env.REQUIRE_REX !== "1";
}

/**
 * Returns the text of the first fenced `sh` block that appears under the first
 * Markdown heading containing `headingNeedle` (case-insensitive), exactly as the
 * README writes it.
 */
function readFencedShBlock(markdown: string, headingNeedle: string): string {
  const lines = markdown.split(/\r?\n/);
  const needle = headingNeedle.toLowerCase();
  const headingIndex = lines.findIndex(
    (line) => /^#{1,6}\s/.test(line) && line.toLowerCase().includes(needle),
  );
  if (headingIndex === -1) {
    throw new Error(`README has no heading containing "${headingNeedle}"`);
  }
  let openIndex = -1;
  for (let index = headingIndex + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (/^#{1,6}\s/.test(line)) break;
    if (/^```sh\s*$/.test(line)) {
      openIndex = index;
      break;
    }
  }
  if (openIndex === -1) {
    throw new Error(`README has no fenced sh block under the "${headingNeedle}" heading`);
  }
  const block: string[] = [];
  for (let index = openIndex + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (/^```\s*$/.test(line)) return block.join("\n");
    block.push(line);
  }
  throw new Error("README quickstart fenced block is not closed");
}

describe("AC-2 (tRPC default): bundled and unbundled generation, compilation, Lua 5.1, and client guarantees", () => {
  test("bundled mode builds 1 compiled binary serving 2 UUID services with shared and per-service urls/auth/headers, plus unknown-uuid error and deterministic Lua", async () => {
    const tmp = await makeTempDir("cg-trpc-bundled-");
    const modulePath = await writeFixtureRouterModule(tmp, "fixture-router.ts");

    const alphaServer = await startTrpcFixtureServer(modulePath, "alpha");
    const betaServer = await startTrpcFixtureServer(modulePath, "beta");
    const uuidAlpha = makeUuidV4();
    const uuidBeta = makeUuidV4();
    const unknownUuid = makeUuidV4();
    const alphaToken = makeRuntimeToken("alpha-tok");
    const betaToken = makeRuntimeToken("beta-tok");

    // Interface omitted -> defaults to "trpc".
    const rawConfig = {
      mode: "bundled" as const,
      url: `http://127.0.0.1:${alphaServer.port}/trpc`,
      allowLoopbackHttp: true,
      auth: { ref: "ALPHA_TOKEN" },
      headers: {
        "X-Shared": { value: "shared-val" },
        "X-Override": { value: "from-root" },
      },
      binaryName: "fixture-bundled-client",
      services: [
        {
          uuid: uuidAlpha,
          name: "alpha",
          actionPrefix: "alpha",
          module: modulePath,
          exportName: "router",
        },
        {
          uuid: uuidBeta,
          name: "beta",
          actionPrefix: "beta",
          url: `http://127.0.0.1:${betaServer.port}/trpc`,
          auth: { ref: "BETA_TOKEN" },
          headers: {
            "X-Override": { value: "from-beta" },
            "X-Beta-Only": { value: "beta-only" },
          },
          maxResponseBytes: 10 * 1024 * 1024,
          module: modulePath,
          exportName: "router",
        },
      ],
    };

    const validated = validateConfig(rawConfig);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.config.interface).toBe("trpc");
    expect(validated.config.services[0]?.interface).toBe("trpc");
    expect(validated.config.services[1]?.interface).toBe("trpc");

    const outDir1 = path.join(tmp, "out1");
    const outDir2 = path.join(tmp, "out2");

    const build1 = await buildClient({
      config: rawConfig,
      outDir: outDir1,
      commandPath: path.join(outDir1, "bin", "fixture-bundled-client"),
    });
    expect(build1.ok).toBe(true);
    if (!build1.ok) return;

    // Bundled mode writes exactly 1 binary for 2 UUIDs.
    expect(build1.binaries).toHaveLength(1);
    expect(build1.binaries[0]?.serviceUuids).toEqual([uuidAlpha, uuidBeta]);
    const binEntries = await readdir(path.join(outDir1, "bin"));
    expect(binEntries).toEqual(["fixture-bundled-client"]);

    // Second generation with the same command path writes byte-identical Lua (same SHA-256).
    const build2 = await buildClient({
      config: rawConfig,
      outDir: outDir2,
      compile: false,
      commandPath: path.join(outDir1, "bin", "fixture-bundled-client"),
    });
    expect(build2.ok).toBe(true);
    if (!build2.ok) return;
    expect(build1.luaFiles).toHaveLength(1);
    expect(build2.luaFiles).toHaveLength(1);
    const luaFile = build1.luaFiles[0];
    const luaFile2 = build2.luaFiles[0];
    expect(luaFile).toBeDefined();
    expect(luaFile2).toBeDefined();
    if (luaFile === undefined || luaFile2 === undefined) return;
    expect(luaFile.content).toBe(luaFile2.content);
    expect(luaFile.sha256).toBe(luaFile2.sha256);
    expect(luaFile.sha256).toBe(sha256Hex(luaFile.content));

    // Lua 5.1 escaping invariants (\ddd decimal, never \uXXXX, no $schema, no token values).
    expect(luaFile.content).not.toContain("\\u00");
    expect(luaFile.content).not.toContain("$schema");
    expect(luaFile.content).toContain("\\226\\128\\148"); // em-dash —
    expect(luaFile.content).toContain("\\195\\169"); // é in café
    expect(luaFile.content).not.toContain(alphaToken);
    expect(luaFile.content).not.toContain(betaToken);
    expect(luaFile.content).toContain('"call"');
    expect(luaFile.content).toContain(luaString(uuidAlpha));
    expect(luaFile.content).toContain(luaString("listItems"));

    const binaryPath = build1.binaries[0]?.path;
    expect(binaryPath).toBeDefined();
    if (binaryPath === undefined) return;

    const childEnv: Record<string, string> = {
      ...(process.env as Record<string, string>),
      ALPHA_TOKEN: alphaToken,
      BETA_TOKEN: betaToken,
    };

    // 1. Alpha GET query (Lua empty table {} for the array `tags` -> repaired to [] by fromLua).
    const alphaQuery = await runCmd([binaryPath, "call", uuidAlpha, "listItems"], {
      env: childEnv,
      stdinText: JSON.stringify({ tags: {} }),
    });
    expect(alphaQuery.exitCode).toBe(0);
    expect(alphaQuery.stderr).toBe("");
    expect(JSON.parse(alphaQuery.stdout)).toEqual({
      service: "alpha",
      items: [],
      note: null,
      echoTags: [],
    });
    console.log(
      `AC-2 observation: tRPC fixture alpha on port ${alphaServer.port} recorded ${alphaServer.requests.length} request(s): ${alphaServer.requests[0]?.method ?? "none"} ${alphaServer.requests[0]?.pathname ?? "none"}`,
    );
    expect(alphaServer.requests).toHaveLength(1);
    expect(alphaServer.requests[0]?.method).toBe("GET");
    expect(alphaServer.requests[0]?.pathname).toBe("/trpc/listItems");
    expect(alphaServer.requests[0]?.search).not.toContain("batch=1");
    expect(alphaServer.requests[0]?.authorization).toBe(`Bearer ${alphaToken}`);
    expect(alphaServer.requests[0]?.userAgent).toBe(DEFAULT_USER_AGENT);
    expect(alphaServer.requests[0]?.headers["x-shared"]).toBe("shared-val");
    expect(alphaServer.requests[0]?.headers["x-override"]).toBe("from-root");

    // 2. Alpha POST mutation.
    const alphaMut = await runCmd([binaryPath, "call", uuidAlpha, "createItem"], {
      env: childEnv,
      stdinText: JSON.stringify({ name: "raptor", tags: {} }),
    });
    expect(alphaMut.exitCode).toBe(0);
    expect(JSON.parse(alphaMut.stdout)).toEqual({
      service: "alpha",
      created: true,
      id: "item-raptor",
      name: "raptor",
      tags: [],
      extra: null,
    });
    console.log(
      `AC-2 observation: tRPC fixture alpha recorded ${alphaServer.requests.length} request(s) after the mutation: ${alphaServer.requests[1]?.method ?? "none"} ${alphaServer.requests[1]?.pathname ?? "none"}`,
    );
    expect(alphaServer.requests).toHaveLength(2);
    expect(alphaServer.requests[1]?.method).toBe("POST");
    expect(alphaServer.requests[1]?.pathname).toBe("/trpc/createItem");
    expect(alphaServer.requests[1]?.search).not.toContain("batch=1");

    // 3. Beta GET query through the SAME single bundled binary (different UUID, URL, token, headers).
    const betaQuery = await runCmd([binaryPath, "call", uuidBeta, "listItems"], {
      env: childEnv,
      stdinText: JSON.stringify({ tags: ["clever"] }),
    });
    expect(betaQuery.exitCode).toBe(0);
    expect(JSON.parse(betaQuery.stdout)).toEqual({
      service: "beta",
      items: [],
      note: null,
      echoTags: ["clever"],
    });
    expect(betaServer.requests).toHaveLength(1);
    expect(betaServer.requests[0]?.method).toBe("GET");
    expect(betaServer.requests[0]?.pathname).toBe("/trpc/listItems");
    expect(betaServer.requests[0]?.authorization).toBe(`Bearer ${betaToken}`);
    expect(betaServer.requests[0]?.headers["x-shared"]).toBe("shared-val");
    expect(betaServer.requests[0]?.headers["x-override"]).toBe("from-beta");
    expect(betaServer.requests[0]?.headers["x-beta-only"]).toBe("beta-only");

    // 4. Unknown UUID exits status 1 with a single JSON error { ok: false, ... } on stderr.
    const unknownCall = await runCmd([binaryPath, "call", unknownUuid, "listItems"], {
      env: childEnv,
      stdinText: "{}",
    });
    expect(unknownCall.exitCode).toBe(1);
    expect(unknownCall.stdout).toBe("");
    const unknownErr = JSON.parse(unknownCall.stderr.trim()) as {
      ok?: unknown;
      error?: unknown;
    };
    expect(unknownErr.ok).toBe(false);
    expect(unknownErr.error).toBe("unknown_service");

    // 5. Configurable reply size cap: Alpha (default 64 KiB) refuses 80 KiB; Beta (10 MiB) accepts >8 MiB.
    const alphaTooLarge = await runCmd([binaryPath, "call", uuidAlpha, "listItems"], {
      env: childEnv,
      stdinText: JSON.stringify({ payloadBytes: 80_000 }),
    });
    expect(alphaTooLarge.exitCode).toBe(1);
    const alphaLargeErr = JSON.parse(alphaTooLarge.stderr.trim()) as {
      ok?: unknown;
      reason?: unknown;
    };
    expect(alphaLargeErr.ok).toBe(false);
    expect(alphaLargeErr.reason).toBe("response_too_large");

    const betaLargeBytes = 8 * 1024 * 1024 + 1024;
    const betaLarge = await runCmd([binaryPath, "call", uuidBeta, "listItems"], {
      env: childEnv,
      stdinText: JSON.stringify({ payloadBytes: betaLargeBytes }),
    });
    expect(betaLarge.exitCode).toBe(0);
    const betaLargeData = JSON.parse(betaLarge.stdout) as { blob?: string };
    expect(betaLargeData.blob?.length).toBe(betaLargeBytes);

    // 6. An error reply from the isDev: false tRPC fixture has no stack trace.
    const errorReply = await fetch(
      `http://127.0.0.1:${alphaServer.port}/trpc/listItems?input=${encodeURIComponent(JSON.stringify({ payloadBytes: -1 }))}`,
    );
    expect(errorReply.status).toBe(400);
    const errorBody = await errorReply.text();
    expect(errorBody).not.toContain("stack");

    // 7. Batching is refused by fetchRequestHandler with allowBatching: false.
    const batchReply = await fetch(
      `http://127.0.0.1:${alphaServer.port}/trpc/listItems?batch=1&input=${encodeURIComponent(JSON.stringify({ "0": {} }))}`,
    );
    expect(batchReply.status).toBe(400);

    // 8. luac -p check (skipped only in CI when luac is absent and REQUIRE_REX is unset).
    if (!luaToolSkip(LUAC_BIN)) {
      if (LUAC_BIN === null) throw new Error("luac binary required for AC-2 Lua syntax check");
      const luacCheck = await runCmd([LUAC_BIN, "-p", luaFile.path]);
      console.log(
        `AC-2 observation: luac -p ${luaFile.path} exit=${luacCheck.exitCode} stderr=${JSON.stringify(luacCheck.stderr)}`,
      );
      expect(luacCheck.exitCode).toBe(0);
    }

    // 9. rex config check --json + rex do against the live loopback tRPC fixture.
    if (!luaToolSkip(REX_BIN)) {
      if (REX_BIN === null) throw new Error("rex binary required for AC-2 Lua action check");
      const checkRes = await runCmd([REX_BIN, "config", "check", "--json", luaFile.path]);
      console.log(
        `AC-2 observation: rex config check --json exit=${checkRes.exitCode} actions=${JSON.stringify((JSON.parse(checkRes.stdout) as { actions?: Array<{ name?: string }> }).actions?.map((a) => a.name))}`,
      );
      expect(checkRes.exitCode).toBe(0);
      const parsedCheck = JSON.parse(checkRes.stdout) as {
        actions?: Array<{ name?: string }>;
      };
      const actionNames = (parsedCheck.actions ?? []).map((a) => a.name).sort();
      expect(actionNames).toEqual([
        "alpha_create_item",
        "alpha_list_items",
        "beta_create_item",
        "beta_list_items",
      ]);

      const rexSock = path.join(tmp, "rex-trpc.sock");
      const rexState = path.join(tmp, "rex-trpc-state");
      await startIsolatedRex(REX_BIN, {
        socketPath: rexSock,
        stateDir: rexState,
        configPath: luaFile.path,
        env: childEnv,
      });

      const rexQuery = await runCmd([
        REX_BIN,
        "--autostart=false",
        "-S",
        rexSock,
        "do",
        "alpha_list_items",
        "--args",
        JSON.stringify({ tags: [] }),
      ]);
      console.log(
        `AC-2 observation: rex do alpha_list_items exit=${rexQuery.exitCode} stdout=${rexQuery.stdout.trim().slice(0, 200)}`,
      );
      expect(rexQuery.exitCode).toBe(0);
      const rexQueryText = JSON.parse(rexQuery.stdout.trim()) as unknown;
      expect(typeof rexQueryText).toBe("string");
      expect(JSON.parse(rexQueryText as string)).toEqual({
        service: "alpha",
        items: [],
        note: null,
        echoTags: [],
      });

      const rexMut = await runCmd([
        REX_BIN,
        "--autostart=false",
        "-S",
        rexSock,
        "do",
        "beta_create_item",
        "--args",
        JSON.stringify({ name: "muldoon", tags: ["warden"] }),
      ]);
      console.log(
        `AC-2 observation: rex do beta_create_item exit=${rexMut.exitCode} stdout=${rexMut.stdout.trim().slice(0, 200)}`,
      );
      expect(rexMut.exitCode).toBe(0);
      const rexMutText = JSON.parse(rexMut.stdout.trim()) as unknown;
      expect(typeof rexMutText).toBe("string");
      expect(JSON.parse(rexMutText as string)).toEqual({
        service: "beta",
        created: true,
        id: "item-muldoon",
        name: "muldoon",
        tags: ["warden"],
        extra: null,
      });
    }
  }, 180_000);

  test("unbundled mode builds 1 compiled binary per service and isolates UUID routing", async () => {
    const tmp = await makeTempDir("cg-trpc-unbundled-");
    const modulePath = await writeFixtureRouterModule(tmp, "fixture-router.ts");

    const svcOne = await startTrpcFixtureServer(modulePath, "one");
    const svcTwo = await startTrpcFixtureServer(modulePath, "two");
    const uuidOne = makeUuidV4();
    const uuidTwo = makeUuidV4();

    const rawConfig = {
      mode: "unbundled" as const,
      allowLoopbackHttp: true,
      services: [
        {
          uuid: uuidOne,
          name: "svc-one",
          actionPrefix: "one",
          binaryName: "svc-one-client",
          url: `http://127.0.0.1:${svcOne.port}/trpc`,
          module: modulePath,
          exportName: "router",
        },
        {
          uuid: uuidTwo,
          name: "svc-two",
          actionPrefix: "two",
          binaryName: "svc-two-client",
          url: `http://127.0.0.1:${svcTwo.port}/trpc`,
          module: modulePath,
          exportName: "router",
        },
      ],
    };

    const outDir = path.join(tmp, "out");
    const built = await buildClient({ config: rawConfig, outDir });
    expect(built.ok).toBe(true);
    if (!built.ok) return;

    expect(built.binaries).toHaveLength(2);
    const binEntries = (await readdir(path.join(outDir, "bin"))).sort();
    expect(binEntries).toEqual(["svc-one-client", "svc-two-client"]);

    const binOne = built.binaries.find((b) => b.name === "svc-one-client");
    const binTwo = built.binaries.find((b) => b.name === "svc-two-client");
    expect(binOne?.serviceUuids).toEqual([uuidOne]);
    expect(binTwo?.serviceUuids).toEqual([uuidTwo]);
    if (binOne === undefined || binTwo === undefined) return;

    const resOne = await runCmd([binOne.path, "call", uuidOne, "listItems"], {
      stdinText: "{}",
    });
    expect(resOne.exitCode).toBe(0);
    expect(JSON.parse(resOne.stdout)).toEqual({
      service: "one",
      items: [],
      note: null,
      echoTags: [],
    });

    const resTwo = await runCmd([binTwo.path, "call", uuidTwo, "createItem"], {
      stdinText: JSON.stringify({ name: "amber", tags: [] }),
    });
    expect(resTwo.exitCode).toBe(0);
    expect(JSON.parse(resTwo.stdout)).toEqual({
      service: "two",
      created: true,
      id: "item-amber",
      name: "amber",
      tags: [],
      extra: null,
    });

    // Cross-UUID call on an unbundled binary exits 1 with a JSON error.
    const crossCall = await runCmd([binOne.path, "call", uuidTwo, "listItems"], {
      stdinText: "{}",
    });
    expect(crossCall.exitCode).toBe(1);
    const crossErr = JSON.parse(crossCall.stderr.trim()) as { ok?: unknown; error?: unknown };
    expect(crossErr.ok).toBe(false);
    expect(crossErr.error).toBe("unknown_service");
  }, 180_000);

  test("supports a per-operation local transport hook, refuses redirects, accepts a bun-linux-x64 target, and has no MCP transport", async () => {
    const tmp = await makeTempDir("cg-trpc-hook-");
    const modulePath = await writeFixtureRouterModule(tmp, "fixture-router.ts");
    const fixture = await startTrpcFixtureServer(modulePath, "hooked");
    const moduleRecord = (await import(pathToFileURL(modulePath).href)) as {
      router: Parameters<typeof inspectTrpcRouter>[0];
    };
    const contract = inspectTrpcRouter(moduleRecord.router);
    const uuid = makeUuidV4();

    const validated = validateConfig({
      mode: "bundled",
      allowLoopbackHttp: true,
      services: [
        {
          uuid,
          url: `http://127.0.0.1:${fixture.port}/trpc`,
        },
      ],
    });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const svc = validated.config.services[0];
    expect(svc).toBeDefined();
    if (svc === undefined) return;

    // 1. A redirect is refused by `redirect: "error"` and the target is never reached.
    let redirectTargetHits = 0;
    const redirectTarget = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        redirectTargetHits += 1;
        return Response.json({ shouldNotBeReached: true });
      },
    });
    activeServers.push(redirectTarget);
    const redirector = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        return Response.redirect(`http://127.0.0.1:${redirectTarget.port}/x`, 302);
      },
    });
    activeServers.push(redirector);

    const redirectValidated = validateConfig({
      mode: "bundled",
      allowLoopbackHttp: true,
      services: [{ uuid, url: `http://127.0.0.1:${redirector.port}/trpc` }],
    });
    expect(redirectValidated.ok).toBe(true);
    if (!redirectValidated.ok) return;
    const redirectSvc = redirectValidated.config.services[0];
    expect(redirectSvc).toBeDefined();
    if (redirectSvc === undefined) return;
    const redirectRegistry = createClientRegistry({
      services: [{ config: redirectSvc, contract }],
    });
    const redirectRes = await callServiceOperation(
      redirectRegistry,
      uuid,
      "listItems",
      {},
      {
        env: {},
      },
    );
    expect(redirectRes.ok).toBe(false);
    if (!redirectRes.ok) {
      expect(redirectRes.reason).toBe("redirect_refused");
    }
    expect(redirectTargetHits).toBe(0);

    // 2. A per-operation local hook replaces the network call with 0 HTTP requests.
    let hookCalled = 0;
    const hookedRegistry = createClientRegistry({
      services: [
        {
          config: svc,
          contract,
          hooks: {
            listItems: ({ input }) => {
              hookCalled += 1;
              return {
                ok: true,
                data: {
                  service: "local-hook",
                  items: ["from-hook"],
                  note: null,
                  echoTags: (input as { tags?: string[] }).tags ?? [],
                },
              };
            },
          },
        },
      ],
    });
    const hookRes = await callServiceOperation(
      hookedRegistry,
      uuid,
      "listItems",
      { tags: {} },
      { env: {} },
    );
    expect(hookCalled).toBe(1);
    expect(fixture.requests).toHaveLength(0);
    expect(hookRes).toEqual({
      ok: true,
      data: {
        service: "local-hook",
        items: ["from-hook"],
        note: null,
        echoTags: [],
      },
    });

    // 3. The builder accepts a bun-linux-x64 cross-compile target.
    const linuxArgs = resolveCompileArgs("/tmp/entry.ts", "/tmp/out", "bun-linux-x64");
    expect(linuxArgs).toContain("--compile");
    expect(linuxArgs).toContain("--target=bun-linux-x64");

    // 4. The Lua string escaper uses \ddd decimal bytes and never \uXXXX.
    expect(luaString('a\x1b0—quote"slash\\')).toBe('"a\\0270\\226\\128\\148quote\\"slash\\\\"');
    expect(
      fromLua({ tags: {} }, { type: "object", properties: { tags: { type: "array" } } }),
    ).toEqual({ tags: [] });

    // 5. Generating Lua twice directly is byte-identical.
    const luaA = generateServiceLua({
      service: svc,
      contract,
      command: ["clever-girl-client"],
    });
    const luaB = generateServiceLua({
      service: svc,
      contract,
      command: ["clever-girl-client"],
    });
    expect(luaA).toBe(luaB);

    // 6. Zero MCP transport in src/client.ts.
    const clientSource = await Bun.file(path.join(PACKAGE_ROOT, "src", "client.ts")).text();
    expect(clientSource.toLowerCase()).not.toContain("mcp");
  }, 120_000);
});

describe("AC-16: unbundled program names", () => {
  test("AC-16: refuses two services with one program name before reading a module or writing a file", async () => {
    const tmp = await makeTempDir("cg-program-names-");
    const modulePath = await writeFixtureRouterModule(tmp, "router.ts");
    const servers = [
      await startTrpcFixtureServer(modulePath, "tag-one"),
      await startTrpcFixtureServer(modulePath, "tag-two"),
    ];
    const uuids = [makeUuidV4(), makeUuidV4(), makeUuidV4()];
    const names = ["svc-one", "svc-two", "svc-three"];
    const makeConfig = (options: {
      readonly mode?: "bundled" | "unbundled";
      readonly top?: string;
      readonly own: ReadonlyArray<string | null>;
      readonly module?: string;
    }) => ({
      mode: options.mode ?? ("unbundled" as const),
      allowLoopbackHttp: true,
      ...(options.top !== undefined ? { binaryName: options.top } : {}),
      services: options.own.map((binaryName, i) => ({
        uuid: uuids[i] ?? "",
        name: names[i] ?? "",
        url: `http://127.0.0.1:${servers[i % 2]?.port}/trpc`,
        module: options.module ?? modulePath,
        exportName: "router",
        ...(binaryName !== null ? { binaryName } : {}),
      })),
    });
    const longName = "a".repeat(128);
    const issue = (index: number) => ({
      code: "duplicate_binary_name",
      field: `services[${index}].binaryName`,
      message: "Program name must be unique across unbundled services, ignoring letter case",
    });

    const refused = [
      { own: [null, null], top: longName, issues: [issue(1)] },
      { own: ["client", "client"], issues: [issue(1)] },
      { own: ["Client", "client"], issues: [issue(1)] },
      { own: ["client-", "client"], issues: [issue(1)] },
      { own: [null, "hub-svc-one"], top: "hub", issues: [issue(1)] },
      { own: [null, null, null], top: longName, issues: [issue(1), issue(2)] },
    ];
    const results: unknown[] = [];
    for (const [i, entry] of refused.entries()) {
      const outDir = path.join(tmp, `refused-${i + 1}`);
      const built = await buildClient({ config: makeConfig(entry), outDir });
      results.push({ config: i + 1, built, wroteOutput: existsSync(outDir) });
    }
    expect(results).toEqual(
      refused.map(({ issues }, i) => ({
        config: i + 1,
        built: {
          ok: false,
          error: "invalid_config",
          message: "Configuration was refused",
          issues,
        },
        wroteOutput: false,
      })),
    );

    // The command refuses the names even though the modules do not exist.
    const configPath = path.join(tmp, "config.ts");
    const missing = makeConfig({ own: [null, null], top: longName, module: "./missing.ts" });
    await Bun.write(configPath, `export default ${JSON.stringify(missing)};\n`);
    for (const flags of [[], ["--check"]]) {
      const outDir = path.join(tmp, `cli${flags.join("")}`);
      const result = await runCmd([
        "bun",
        "src/cli.ts",
        "generate",
        "--config",
        configPath,
        "--out-dir",
        outDir,
        ...flags,
      ]);
      expect({ exitCode: result.exitCode, stdout: result.stdout }).toEqual({
        exitCode: 1,
        stdout: "",
      });
      if (flags.length > 0) {
        expect(result.stderr).toBe("Configuration was refused\n");
      } else {
        expect(JSON.parse(result.stderr)).toEqual({
          ok: false,
          error: "invalid_config",
          issues: [issue(1)],
        });
      }
      expect(existsSync(outDir)).toBe(false);
    }

    // Names that still differ after the cut build, and bundled mode ignores service names.
    const stem = "a".repeat(121);
    const controls = [
      {
        config: makeConfig({ own: [null, null], top: stem }),
        files: [`${stem}-svc-on`, `${stem}-svc-tw`],
      },
      {
        config: makeConfig({ mode: "bundled", own: ["client", "client"] }),
        files: ["action-network-client"],
      },
      {
        // Dashes are trimmed from the end of a name and kept inside it.
        config: makeConfig({ own: ["a--b---", "client-"] }),
        files: ["a--b", "client"],
      },
    ];
    for (const [i, control] of controls.entries()) {
      const outDir = path.join(tmp, `control-${i}`);
      const built = await buildClient({ config: control.config, outDir });
      expect(built.ok).toBe(true);
      if (!built.ok) return;
      expect((await readdir(path.join(outDir, "bin"))).sort()).toEqual(control.files);
      for (const [serviceIndex, tag] of ["tag-one", "tag-two"].entries()) {
        const uuid = uuids[serviceIndex] ?? "";
        const program = built.binaries.find((binary) => binary.serviceUuids.includes(uuid));
        const call = await runCmd([program?.path ?? "", "call", uuid, "listItems"], {
          stdinText: "{}",
        });
        expect({ exitCode: call.exitCode, service: JSON.parse(call.stdout).service }).toEqual({
          exitCode: 0,
          service: tag,
        });
      }
    }
  }, 180_000);

  test("refuses names over the length limits before writing a file", async () => {
    const tmp = await makeTempDir("cg-name-limits-");
    const nameOf = (length: number) => `a${"-".repeat(length - 1)}`;
    const service = {
      uuid: makeUuidV4(),
      url: "https://example.com/trpc",
      module: "./missing.ts",
      exportName: "router",
    };
    const cases = [
      {
        field: "binaryName",
        code: "invalid_binary_name",
        limit: 128,
        config: (name: string) => ({ binaryName: name, services: [service] }),
      },
      {
        field: "services[0].binaryName",
        code: "invalid_binary_name",
        limit: 128,
        config: (name: string) => ({ services: [{ ...service, binaryName: name }] }),
      },
      {
        field: "services[0].name",
        code: "invalid_service_name",
        limit: 64,
        config: (name: string) => ({ services: [{ ...service, name }] }),
      },
    ];
    for (const [i, { field, code, limit, config }] of cases.entries()) {
      const build = async (length: number) => {
        const outDir = path.join(tmp, `${i}-${length}`);
        const built = await buildClient({
          config: { mode: "unbundled" as const, ...config(nameOf(length)) },
          outDir,
          baseDir: tmp,
        });
        expect(existsSync(outDir)).toBe(false);
        return built;
      };

      // A name at the limit passes validation, so the build fails later, on the missing module.
      expect(await build(limit)).toMatchObject({ ok: false, error: "contract_read_failed" });
      expect(await build(limit + 1)).toMatchObject({
        ok: false,
        error: "invalid_config",
        issues: [{ code, field }],
      });
    }
  });
});

describe("README quickstart (AC-3)", () => {
  test("README quickstart", async () => {
    const readmePath = path.join(PACKAGE_ROOT, "README.md");
    const quickstartDir = path.join(PACKAGE_ROOT, ".quickstart");
    const pidFile = path.join(quickstartDir, "server.pid");
    const markdown = await Bun.file(readmePath).text();
    const script = readFencedShBlock(markdown, "quickstart");
    expect(script.trim().length).toBeGreaterThan(0);

    // One shell runs the block from the README as written, in order. `set -e` fails
    // the test on a non-zero command, and `set -o pipefail` fails it when any side
    // of a pipeline fails, including a producer that writes valid input and then
    // exits non-zero.
    const proc = Bun.spawn(["bash"], {
      cwd: PACKAGE_ROOT,
      env: { ...(process.env as Record<string, string>), PS1: "" },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    try {
      proc.stdin.write("set -euo pipefail\n");
      proc.stdin.write(`${script}\n`);
      await proc.stdin.end();
      const [exitCode, stdout, stderr] = await Promise.all([
        proc.exited,
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
      ]);
      const stdoutLines = stdout.trim().split(/\r?\n/);
      const lastLine = stdoutLines.at(-1) ?? "";
      console.log(
        `README quickstart observation: bash exit=${exitCode} stdout-lines=${stdoutLines.length} last-line=${JSON.stringify(lastLine)} stderr=${JSON.stringify(stderr.trim().slice(0, 200))}`,
      );
      expect(exitCode).toBe(0);
      expect(JSON.parse(lastLine)).toEqual({ greeting: "Hello, Ada!" });
    } finally {
      // Keep the worktree clean and stop the example service even when the block
      // fails partway; neither step is part of the README instructions.
      try {
        const pid = Number.parseInt((await Bun.file(pidFile).text()).trim(), 10);
        if (Number.isInteger(pid) && pid > 0) process.kill(pid, "SIGTERM");
      } catch {
        // The block never started the example service.
      }
      await rm(quickstartDir, { recursive: true, force: true });
    }
  }, 120_000);
});
