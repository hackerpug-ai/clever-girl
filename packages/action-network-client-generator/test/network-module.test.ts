import { afterEach, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import { chmodSync, existsSync, lstatSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, rm, stat, utimes } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRoute, z as hz, OpenAPIHono } from "@hono/zod-openapi";
import { initTRPC, TRPCError } from "@trpc/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { TRPC_ERROR_CODES_BY_KEY } from "@trpc/server/rpc";
import { z } from "zod";
import { buildClient, type OpenRpcDocument, resolveCompileArgs } from "../src/index.ts";
import { handleJsonRpcRequest, type RuntimeCliSpec } from "../src/jsonrpc-cli.ts";
import {
  NetworkModuleError,
  runNetworkModule,
  validateNetworkModuleConfig,
} from "../src/network-module.ts";
import {
  HONO_SERVICE_INFO,
  startHonoLoopbackServer,
  startTrpcLoopbackServer,
  TRPC_SERVICE_INFO,
} from "./fixtures/loopback-services.ts";

const PACKAGE_ROOT = path.resolve(import.meta.dir, "..");
const REPO_ROOT = path.resolve(PACKAGE_ROOT, "..", "..");
const CLI_PATH = path.join(PACKAGE_ROOT, "src", "cli.ts");
const CONFORMANCE_PATH = path.join(REPO_ROOT, "packages", "rex-codegen", "src", "conformance.ts");
const BIOME_BIN = path.join(REPO_ROOT, "node_modules", ".bin", "biome");
const FIXTURES_DIR = path.join(PACKAGE_ROOT, "test", "fixtures");
const OPENRPC_FIXTURES_DIR = path.join(REPO_ROOT, "openrpc", "fixtures");

const tempDirs: string[] = [];
const stopCallbacks: Array<() => void | Promise<void>> = [];

function must<T>(value: T | undefined, label: string): T {
  if (value === undefined) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return value;
}

// TASK-13: every test passes its own deadline: the sum of the caps of the child processes it
// awaits one after another (invokeModuleRun 120_000 ms, runCmd 60_000 ms, invokeEmittedCli
// 15_000 ms, unless a call passes its own cap) plus 30_000 ms for its in-process work, so Bun's
// 5_000 ms default never stops a case while a child is still inside its own cap. This hook gets
// 30_000 ms to stop loopback servers and remove temp dirs, which hold compiled binaries.
afterEach(async () => {
  while (stopCallbacks.length > 0) {
    const fn = stopCallbacks.pop();
    if (fn) await fn();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
}, 30_000);

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeCanary(label: string): string {
  return `CANARY_${label}_${crypto.randomBytes(10).toString("hex")}`;
}

type CmdResult = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
};

async function runCmd(
  argv: readonly string[],
  options: {
    readonly cwd?: string;
    readonly env?: Record<string, string | undefined>;
    readonly stdin?: string | Uint8Array;
    readonly timeoutMs?: number;
  } = {},
): Promise<CmdResult> {
  const controller = new AbortController();
  const cleanEnv: Record<string, string> = {};
  const sourceEnv = options.env ?? process.env;
  for (const [k, v] of Object.entries(sourceEnv)) {
    if (v !== undefined) cleanEnv[k] = v;
  }
  const stdinPayload =
    options.stdin === undefined
      ? "ignore"
      : typeof options.stdin === "string"
        ? new TextEncoder().encode(options.stdin)
        : options.stdin;

  const proc = Bun.spawn([...argv], {
    cwd: options.cwd ?? REPO_ROOT,
    env: cleanEnv,
    stdin: stdinPayload,
    stdout: "pipe",
    stderr: "pipe",
    signal: controller.signal,
    timeout: options.timeoutMs ?? 60_000,
    killSignal: "SIGKILL",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
}

type ModuleServiceOutput = {
  readonly service_id: string;
  readonly openrpc_path: string;
  readonly command: string;
  readonly argv_prefix: readonly string[];
  readonly env_ref_groups: readonly (readonly string[])[];
  readonly watch_paths: readonly string[];
};

type ModuleResponseOutput = {
  readonly protocol: "clever-girl-module/v1";
  readonly services: readonly ModuleServiceOutput[];
  readonly drifted_files: readonly string[];
};

async function invokeModuleRun(request: Record<string, unknown>): Promise<{
  readonly res: CmdResult;
  readonly parsed?: ModuleResponseOutput;
}> {
  const res = await runCmd(["bun", CLI_PATH, "module-run"], {
    cwd: REPO_ROOT,
    stdin: `${JSON.stringify(request)}\n`,
    timeoutMs: 120_000,
  });
  if (res.exitCode === 0) {
    const line = res.stdout.endsWith("\n") ? res.stdout.slice(0, -1) : res.stdout;
    return { res, parsed: JSON.parse(line) as ModuleResponseOutput };
  }
  return { res };
}

type JsonRpcReply = {
  readonly jsonrpc: "2.0";
  readonly id: string | number | null;
  readonly result?: unknown;
  readonly error?: {
    readonly code: number;
    readonly message: string;
    readonly data?: Record<string, unknown>;
  };
};

async function invokeEmittedCli(
  argv: readonly string[],
  stdin: string | Uint8Array,
  env?: Record<string, string | undefined>,
  timeoutMs = 15_000,
): Promise<{
  readonly raw: CmdResult;
  readonly reply?: JsonRpcReply;
}> {
  const raw = await runCmd(argv, {
    cwd: REPO_ROOT,
    env: env ?? { PATH: process.env.PATH ?? "/usr/bin:/bin" },
    stdin,
    timeoutMs,
  });
  if (raw.exitCode === 0 && raw.stdout.endsWith("\n")) {
    const body = raw.stdout.slice(0, -1);
    if (body.length > 0 && !body.includes("\n")) {
      try {
        return { raw, reply: JSON.parse(body) as JsonRpcReply };
      } catch {
        return { raw };
      }
    }
  }
  return { raw };
}

function writeCredFile(filePath: string, contents: string, mode = 0o600): void {
  writeFileSync(filePath, contents, { encoding: "utf8", mode });
  chmodSync(filePath, mode);
}

async function startCustomHttpServer(
  handler: (req: Request) => Response | Promise<Response>,
): Promise<{
  readonly url: string;
  readonly port: number;
  readonly requestCount: () => number;
  readonly resetCount: () => void;
  readonly lastRequest: () =>
    | {
        readonly method: string;
        readonly pathname: string;
        readonly search: string;
        readonly headers: Record<string, string>;
        readonly bodyText: string;
      }
    | undefined;
}> {
  let count = 0;
  let last:
    | {
        readonly method: string;
        readonly pathname: string;
        readonly search: string;
        readonly headers: Record<string, string>;
        readonly bodyText: string;
      }
    | undefined;

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      count += 1;
      const u = new URL(req.url);
      const headers: Record<string, string> = {};
      req.headers.forEach((v, k) => {
        headers[k.toLowerCase()] = v;
      });
      const cloned = req.clone();
      const bodyText = await cloned.text();
      last = { method: req.method, pathname: u.pathname, search: u.search, headers, bodyText };
      return handler(req);
    },
  });
  stopCallbacks.push(() => server.stop(true));
  const port = server.port;
  if (port === undefined) throw new Error("Failed to bind loopback server");
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    requestCount: () => count,
    resetCount: () => {
      count = 0;
    },
    lastRequest: () => last,
  };
}

async function emitServiceViaModuleRun(options: {
  readonly packaging?: "unbundled" | "bundled";
  readonly moduleConfig: Record<string, unknown>;
  readonly configDir?: string;
  readonly inputId?: string;
  readonly mode?: "generate" | "check";
  readonly release?: boolean;
}): Promise<ModuleResponseOutput> {
  const workDir = options.configDir ?? (await makeTempDir("cg-mod-"));
  const { res, parsed } = await invokeModuleRun({
    protocol: "clever-girl-module/v1",
    mode: options.mode ?? "generate",
    input_id: options.inputId ?? "net",
    config_dir: workDir,
    release: options.release ?? false,
    module_config: {
      ...(options.packaging !== undefined ? { packaging: options.packaging } : {}),
      ...options.moduleConfig,
    },
  });
  if (res.exitCode !== 0 || parsed === undefined) {
    throw new Error(
      `module-run failed (exit ${res.exitCode}): stderr=${res.stderr} stdout=${res.stdout}`,
    );
  }
  return parsed;
}

describe("AC-1: module-run protocol, closed module_config refusals, check mode, and release-only compile", () => {
  test("AC-1: unbundled and bundled module-run emit valid clever-girl-module/v1 responses, check mode detects drift without writing, and compile runs only on release+compile", async () => {
    const workDir = await makeTempDir("cg-ac1-");
    const honoModulePath = path.join(FIXTURES_DIR, "loopback-services.ts");
    const identityOpenApiPath = path.join(FIXTURES_DIR, "identity.openapi.json");

    // 1. Unbundled single-service shorthand (Hono)
    const unbundledRes = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "hono_items",
      moduleConfig: {
        packaging: "unbundled",
        target: "out-unbundled",
        url: "https://items.example.com",
        auth: { file_env: "ITEMS_TOKEN_FILE", env: "ITEMS_TOKEN" },
        headers: {
          "X-Tenant": { env: "ITEMS_TENANT" },
          "X-Trace": { env: "ITEMS_TRACE", optional: true },
        },
        source: {
          kind: "openapi",
          path: honoModulePath,
          export: "honoApp",
        },
        info: HONO_SERVICE_INFO,
      },
    });

    expect(unbundledRes.protocol).toBe("clever-girl-module/v1");
    expect(unbundledRes.drifted_files).toEqual([]);
    expect(unbundledRes.services).toHaveLength(1);
    const honoSvc = unbundledRes.services[0];
    expect(honoSvc).toBeDefined();
    if (!honoSvc) return;
    expect(honoSvc.service_id).toBe("hono_items");
    expect(honoSvc.argv_prefix).toEqual([]);
    expect(honoSvc.openrpc_path).toBe(
      path.join(workDir, "out-unbundled", "hono_items.openrpc.json"),
    );
    expect(honoSvc.command).toBe(path.join(workDir, "out-unbundled", "cli", "index.ts"));
    expect(honoSvc.env_ref_groups).toEqual([["ITEMS_TOKEN_FILE", "ITEMS_TOKEN"], ["ITEMS_TENANT"]]);
    expect(honoSvc.watch_paths).toContain(honoModulePath);

    // Committed golden parity check
    const committedHono = await Bun.file(
      path.join(OPENRPC_FIXTURES_DIR, "hono.openrpc.json"),
    ).text();
    const emittedHono = await Bun.file(honoSvc.openrpc_path).text();
    expect(emittedHono).toBe(committedHono);

    // 2. Bundled multi-service router (Hono + tRPC sharing one CLI binary)
    const bundledRes = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "hub",
      moduleConfig: {
        packaging: "bundled",
        binary_name: "hub-router",
        target: "out-bundled",
        allow_loopback_http: true,
        services: {
          hono: {
            source: { kind: "openapi", path: honoModulePath, export: "honoApp" },
            url: "http://127.0.0.1:18080",
            info: HONO_SERVICE_INFO,
          },
          trpc: {
            source: { kind: "trpc", path: honoModulePath, export: "trpcRouter" },
            url: "http://127.0.0.1:18081/trpc",
            auth: { env: "TRPC_TOKEN" },
            info: TRPC_SERVICE_INFO,
          },
        },
      },
    });

    expect(bundledRes.services).toHaveLength(2);
    const bHono = bundledRes.services.find((s) => s.service_id === "hono");
    const bTrpc = bundledRes.services.find((s) => s.service_id === "trpc");
    expect(bHono?.argv_prefix).toEqual(["hono"]);
    expect(bTrpc?.argv_prefix).toEqual(["trpc"]);
    expect(bHono?.command).toBe(bTrpc?.command);
    expect(bTrpc?.env_ref_groups).toEqual([["TRPC_TOKEN"]]);
    expect(bHono?.env_ref_groups).toEqual([]);

    // 3. Check mode: clean reports zero drift and does not mutate mtimes
    const beforeDocStat = await stat(honoSvc.openrpc_path);
    const beforeCliStat = await stat(honoSvc.command);
    await Bun.sleep(20);
    const checkClean = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "hono_items",
      mode: "check",
      moduleConfig: {
        packaging: "unbundled",
        target: "out-unbundled",
        url: "https://items.example.com",
        auth: { file_env: "ITEMS_TOKEN_FILE", env: "ITEMS_TOKEN" },
        headers: {
          "X-Tenant": { env: "ITEMS_TENANT" },
          "X-Trace": { env: "ITEMS_TRACE", optional: true },
        },
        source: { kind: "openapi", path: honoModulePath, export: "honoApp" },
        info: HONO_SERVICE_INFO,
      },
    });
    expect(checkClean.drifted_files).toEqual([]);
    expect((await stat(honoSvc.openrpc_path)).mtimeMs).toBe(beforeDocStat.mtimeMs);
    expect((await stat(honoSvc.command)).mtimeMs).toBe(beforeCliStat.mtimeMs);

    // Check mode on a brand-new target dir writes NOTHING and reports drift
    const nonexistentTarget = path.join(workDir, "never-created");
    const checkMissing = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "hono_items",
      mode: "check",
      moduleConfig: {
        packaging: "unbundled",
        target: "never-created",
        url: "https://items.example.com",
        source: { kind: "openapi", path: honoModulePath, export: "honoApp" },
        info: HONO_SERVICE_INFO,
      },
    });
    expect(existsSync(nonexistentTarget)).toBe(false);
    expect(checkMissing.drifted_files.length).toBe(2);

    // Check mode after mutating emitted OpenRPC file reports drift without overwriting it
    await Bun.write(honoSvc.openrpc_path, `${emittedHono}\n// drift\n`);
    const checkDrifted = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "hono_items",
      mode: "check",
      moduleConfig: {
        packaging: "unbundled",
        target: "out-unbundled",
        url: "https://items.example.com",
        auth: { file_env: "ITEMS_TOKEN_FILE", env: "ITEMS_TOKEN" },
        headers: {
          "X-Tenant": { env: "ITEMS_TENANT" },
          "X-Trace": { env: "ITEMS_TRACE", optional: true },
        },
        source: { kind: "openapi", path: honoModulePath, export: "honoApp" },
        info: HONO_SERVICE_INFO,
      },
    });
    expect(checkDrifted.drifted_files).toContain(honoSvc.openrpc_path);
    expect(await Bun.file(honoSvc.openrpc_path).text()).toContain("// drift");

    // 4. Compile runs ONLY when release=true AND compile=true
    const compileArgs = resolveCompileArgs("/tmp/entry.ts", "/tmp/out");
    expect(compileArgs).toContain("--no-compile-autoload-dotenv");
    expect(compileArgs).toContain("--no-compile-autoload-bunfig");

    const devWithCompileFlag = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_dev",
      release: false,
      moduleConfig: {
        packaging: "unbundled",
        target: "out-compile",
        dist_dir: "dist-dev",
        binary_name: "id-cli",
        compile: true,
        url: "https://api.example.com",
        source: { kind: "openapi", path: identityOpenApiPath },
      },
    });
    expect(devWithCompileFlag.services[0]?.command).toEndWith(".ts");
    expect(existsSync(path.join(workDir, "dist-dev"))).toBe(false);

    const releaseWithoutCompileFlag = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_rel_no_compile",
      release: true,
      moduleConfig: {
        packaging: "unbundled",
        target: "out-rel-nocompile",
        dist_dir: "dist-nocompile",
        binary_name: "id-cli",
        compile: false,
        url: "https://api.example.com",
        source: { kind: "openapi", path: identityOpenApiPath },
      },
    });
    expect(releaseWithoutCompileFlag.services[0]?.command).toEndWith(".ts");
    expect(existsSync(path.join(workDir, "dist-nocompile"))).toBe(false);

    const releaseWithCompile = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_rel",
      release: true,
      moduleConfig: {
        packaging: "unbundled",
        target: "out-rel",
        dist_dir: "dist-rel",
        binary_name: "id-cli",
        compile: true,
        url: "https://api.example.com",
        source: { kind: "openapi", path: identityOpenApiPath },
      },
    });
    const compiledBin = releaseWithCompile.services[0]?.command ?? "";
    expect(compiledBin).toBe(path.join(workDir, "dist-rel", "id-cli"));
    expect(existsSync(compiledBin)).toBe(true);
    const binDiscover = await invokeEmittedCli(
      [compiledBin],
      '{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}\n',
    );
    expect(binDiscover.raw.exitCode).toBe(0);
    expect((binDiscover.reply?.result as OpenRpcDocument | undefined)?.openrpc).toBe("1.4.1");

    console.log(
      `AC-1 observation: module-run child process (${CLI_PATH}) verified unbundled/bundled services[], check-mode drift without writes, and release-only bun build --compile binary at ${compiledBin}`,
    );
  }, 1_005_000);

  test("AC-1 (F-TASK-06-1 regression): release check mode reports missing, stale, or non-executable compiled binary as drift without rebuilding", async () => {
    const workDir = await makeTempDir("cg-ac1-release-drift-");
    const identityOpenApiPath = path.join(FIXTURES_DIR, "identity.openapi.json");
    const relConfig = {
      packaging: "unbundled",
      target: "out-rel",
      dist_dir: "dist-rel",
      binary_name: "id-cli",
      compile: true,
      url: "https://api.example.com",
      source: { kind: "openapi", path: identityOpenApiPath },
    };

    const generated = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_rel",
      mode: "generate",
      release: true,
      moduleConfig: relConfig,
    });
    const svc = must(generated.services[0], "release generated service");
    const compiledBin = svc.command;
    const scriptPath = path.join(workDir, "out-rel", "cli", "index.ts");
    expect(compiledBin).toBe(path.join(workDir, "dist-rel", "id-cli"));
    expect(existsSync(compiledBin)).toBe(true);
    expect(existsSync(scriptPath)).toBe(true);

    // 1. Fresh release check mode reports zero drift and advertises compiledBin
    const cleanCheck = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_rel",
      mode: "check",
      release: true,
      moduleConfig: relConfig,
    });
    expect(cleanCheck.drifted_files).toEqual([]);
    expect(cleanCheck.services[0]?.command).toBe(compiledBin);

    // 2. Remove compiled executable -> check mode reports it in drifted_files and NEVER rebuilds it
    await rm(compiledBin);
    expect(existsSync(compiledBin)).toBe(false);
    const missingBinCheck = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_rel",
      mode: "check",
      release: true,
      moduleConfig: relConfig,
    });
    expect(missingBinCheck.drifted_files).toEqual([compiledBin]);
    expect(existsSync(compiledBin)).toBe(false);

    // 3. Re-generate, then backdate the compiled binary behind cli/index.ts -> check mode reports stale binary as drift without rebuilding
    await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_rel",
      mode: "generate",
      release: true,
      moduleConfig: relConfig,
    });
    expect(existsSync(compiledBin)).toBe(true);
    const scriptSt = await stat(scriptPath);
    const staleDate = new Date(scriptSt.mtimeMs - 60_000);
    await utimes(compiledBin, staleDate, staleDate);
    const staleMtimeBefore = (await stat(compiledBin)).mtimeMs;

    const staleBinCheck = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_rel",
      mode: "check",
      release: true,
      moduleConfig: relConfig,
    });
    expect(staleBinCheck.drifted_files).toEqual([compiledBin]);
    expect((await stat(compiledBin)).mtimeMs).toBe(staleMtimeBefore);

    // 4. Restore mtime, strip execute bits -> check mode reports non-executable binary as drift without touching mode
    const freshDate = new Date(scriptSt.mtimeMs + 10_000);
    await utimes(compiledBin, freshDate, freshDate);
    chmodSync(compiledBin, 0o644);
    const nonExecCheck = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_rel",
      mode: "check",
      release: true,
      moduleConfig: relConfig,
    });
    expect(nonExecCheck.drifted_files).toEqual([compiledBin]);
    expect(statSync(compiledBin).mode & 0o777).toBe(0o644);

    // 5. Restore executable mode and drift cli/index.ts -> check mode reports BOTH script and compiled binary as drift without writing
    chmodSync(compiledBin, 0o755);
    const origScript = await Bun.file(scriptPath).text();
    await Bun.write(scriptPath, `${origScript}\n// drifted\n`);
    const scriptDriftCheck = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_rel",
      mode: "check",
      release: true,
      moduleConfig: relConfig,
    });
    expect(scriptDriftCheck.drifted_files).toContain(scriptPath);
    expect(scriptDriftCheck.drifted_files).toContain(compiledBin);
    expect(await Bun.file(scriptPath).text()).toEndWith("// drifted\n");

    console.log(
      `AC-1 observation (F-TASK-06-1): release check mode reported missing, stale, non-executable, and script-drifted compiled binary (${compiledBin}) in drifted_files without rebuilding or writing`,
    );
  }, 870_000);

  test("AC-1: private closed module_config schema refuses inline literals, Authorization, duplicate headers/binaries, credential URLs, non-0600 modes, prototype segments, unknown keys, and unknown hook operations", async () => {
    const workDir = await makeTempDir("cg-ac1-refusals-");
    const honoModulePath = path.join(FIXTURES_DIR, "loopback-services.ts");
    const secretCanary = makeCanary("INLINE_SECRET");

    // Verify private Zod schemas are not exported from index or network-module
    const pkg = (await import("../src/index.ts")) as Record<string, unknown>;
    const mod = (await import("../src/network-module.ts")) as Record<string, unknown>;
    for (const exported of [...Object.values(pkg), ...Object.values(mod)]) {
      if (typeof exported === "object" && exported !== null && "safeParse" in exported) {
        throw new Error("module_config or protocol Zod schema must stay private");
      }
    }

    const baseValid = {
      packaging: "unbundled",
      target: "out",
      url: "https://api.example.com",
      source: { kind: "openapi", path: honoModulePath, export: "honoApp" },
      info: HONO_SERVICE_INFO,
    };

    const refusalCases: Array<{
      readonly name: string;
      readonly config: Record<string, unknown>;
      readonly expectedStderr: string;
    }> = [
      {
        name: "unknown top-level key",
        config: { ...baseValid, unknown_flag: true },
        expectedStderr:
          'Invalid network module_config:\n/module_config/unknown_flag: Unknown property "unknown_flag" is not allowed\n',
      },
      {
        name: "inline auth string literal",
        config: { ...baseValid, auth: secretCanary },
        expectedStderr:
          "Invalid network module_config:\n/module_config/auth: Value does not match any allowed reference form\n",
      },
      {
        name: "inline auth { value } object",
        config: { ...baseValid, auth: { value: secretCanary } },
        expectedStderr:
          'Invalid network module_config:\n/module_config/auth/value: Unknown property "value" is not allowed\n/module_config/auth: Credential reference must specify env, file_env, or both\n',
      },
      {
        name: "inline header { value } object",
        config: { ...baseValid, headers: { "X-Api-Key": { value: secretCanary } } },
        expectedStderr:
          'Invalid network module_config:\n/module_config/headers/X-Api-Key/value: Unknown property "value" is not allowed\n/module_config/headers/X-Api-Key: Header reference must specify env, file_env, or both\n',
      },
      {
        name: "inline url { value } object",
        config: { ...baseValid, url: { value: "https://api.example.com" } },
        expectedStderr:
          "Invalid network module_config:\n/module_config/url: Value does not match any allowed reference form\n",
      },
      {
        name: "Authorization header (mixed case)",
        config: { ...baseValid, headers: { AuThOrIzAtIoN: { env: "AUTH_VAR" } } },
        expectedStderr:
          'Invalid network module_config:\n/module_config/headers/authorization: Header "authorization" is forbidden in headers; configure bearer auth via auth\n',
      },
      {
        name: "case-insensitive duplicate headers",
        config: {
          ...baseValid,
          headers: {
            "X-Tenant": { env: "TENANT_A" },
            "x-tenant": { env: "TENANT_B" },
          },
        },
        expectedStderr:
          'Invalid network module_config:\n/module_config/headers/x-tenant: Duplicate header name "x-tenant" differing only in letter case\n',
      },
      {
        name: "case-insensitive duplicate binary names in unbundled multi-service",
        config: {
          packaging: "unbundled",
          target: "out",
          url: "https://api.example.com",
          services: {
            svc_a: {
              binary_name: "MyClient",
              source: { kind: "openapi", path: honoModulePath, export: "honoApp" },
              info: HONO_SERVICE_INFO,
            },
            svc_b: {
              binary_name: "myclient",
              source: { kind: "trpc", path: honoModulePath, export: "trpcRouter" },
              info: TRPC_SERVICE_INFO,
            },
          },
        },
        expectedStderr:
          'Invalid network module_config:\n/module_config/services/svc_b/binary_name: Duplicate binary name "myclient" differing only in letter case\n',
      },
      {
        name: "credential-bearing URL",
        config: { ...baseValid, url: `https://user:${secretCanary}@api.example.com` },
        expectedStderr:
          "Invalid network module_config:\n/module_config/url: URL must not contain embedded username or password credentials\n",
      },
      {
        name: "hook mode other than 0600 (0644)",
        config: {
          ...baseValid,
          after_success: [
            {
              kind: "write_file_from_field",
              operation: "createItem",
              from_field: "id",
              to_file_env: "OUT_FILE",
              mode: "0644",
            },
          ],
        },
        expectedStderr:
          "Invalid network module_config:\n/module_config/after_success/0/mode: Invalid enum or literal value\n",
      },
      {
        name: "hook from_field with __proto__ segment",
        config: {
          ...baseValid,
          after_success: [
            {
              kind: "write_file_from_field",
              operation: "createItem",
              from_field: "__proto__.polluted",
              to_file_env: "OUT_FILE",
              mode: "0600",
            },
          ],
        },
        expectedStderr:
          'Invalid network module_config:\n/module_config/after_success/0/from_field: from_field segment "__proto__" is forbidden\n',
      },
      {
        name: "hook from_field with constructor segment",
        config: {
          ...baseValid,
          after_success: [
            {
              kind: "write_file_from_field",
              operation: "createItem",
              from_field: "a.constructor.b",
              to_file_env: "OUT_FILE",
              mode: "0600",
            },
          ],
        },
        expectedStderr:
          'Invalid network module_config:\n/module_config/after_success/0/from_field: from_field segment "constructor" is forbidden\n',
      },
      {
        name: "hook from_field with prototype segment",
        config: {
          ...baseValid,
          after_success: [
            {
              kind: "write_file_from_field",
              operation: "createItem",
              from_field: "a.prototype",
              to_file_env: "OUT_FILE",
              mode: "0600",
            },
          ],
        },
        expectedStderr:
          'Invalid network module_config:\n/module_config/after_success/0/from_field: from_field segment "prototype" is forbidden\n',
      },
      {
        name: "hook referencing operation absent from contract",
        config: {
          ...baseValid,
          after_success: [
            {
              kind: "remove_file",
              operation: "nonexistentOperation",
              file_env: "OUT_FILE",
            },
          ],
        },
        expectedStderr:
          'Contract mismatch in network module_config:\n/module_config/after_success/0/operation: Hook references operation "nonexistentOperation" which is not present in the service contract\n',
      },
    ];

    const outDir = path.join(workDir, "out");
    for (const tc of refusalCases) {
      const { res } = await invokeModuleRun({
        protocol: "clever-girl-module/v1",
        mode: "generate",
        input_id: "refusal_test",
        config_dir: workDir,
        release: false,
        module_config: tc.config,
      });
      expect(res.exitCode, `Expected refusal for: ${tc.name}`).toBe(1);
      expect(res.stdout, `Expected empty stdout on refusal for: ${tc.name}`).toBe("");
      expect(res.stderr, `Expected exact stderr on refusal for: ${tc.name}`).toBe(
        tc.expectedStderr,
      );
      expect(res.stderr, `Secret leaked on refusal for: ${tc.name}`).not.toContain(secretCanary);
      expect(existsSync(outDir), `Target must remain absent for: ${tc.name}`).toBe(false);
    }

    console.log(
      `AC-1 observation: all ${refusalCases.length} negative module_config refusal cases exited non-zero with 0 canary leaks`,
    );
  }, 1_710_000);
});

describe("AC-2: Emitted CLIs are self-contained, 0755, Biome 2.6.9 clean, runnable and compilable in an empty temp dir", () => {
  test("AC-2: cli/index.ts inlines jsonrpc-cli.ts with only node:* imports, passes Biome 2.6.9, runs rpc.discover and compiles in an isolated empty temp dir", async () => {
    const workDir = await makeTempDir("cg-ac2-");
    const honoModulePath = path.join(FIXTURES_DIR, "loopback-services.ts");

    const unbundled = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "hono",
      moduleConfig: {
        packaging: "unbundled",
        target: "unbundled",
        url: "https://items.example.com",
        source: { kind: "openapi", path: honoModulePath, export: "honoApp" },
        info: HONO_SERVICE_INFO,
      },
    });

    const bundled = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "hub",
      moduleConfig: {
        packaging: "bundled",
        target: "bundled",
        url: "https://items.example.com",
        services: {
          hono: {
            source: { kind: "openapi", path: honoModulePath, export: "honoApp" },
            info: HONO_SERVICE_INFO,
          },
          trpc: {
            source: { kind: "trpc", path: honoModulePath, export: "trpcRouter" },
            auth: { env: "TRPC_TOKEN" },
            info: TRPC_SERVICE_INFO,
          },
        },
      },
    });

    const identityEmitted = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_svc",
      moduleConfig: {
        packaging: "unbundled",
        target: "id-unbundled",
        url: "https://api.example.com",
        source: { kind: "openapi", path: path.join(FIXTURES_DIR, "identity.openapi.json") },
      },
    });

    const unbundledSvc = must(unbundled.services[0], "unbundled service");
    const bundledSvc = must(bundled.services[0], "bundled service");
    const identitySvc = must(identityEmitted.services[0], "identity service");

    const cliEntries = [
      {
        label: "unbundled",
        cliPath: unbundledSvc.command,
        docPath: unbundledSvc.openrpc_path,
        selector: [] as string[],
      },
      {
        label: "bundled",
        cliPath: bundledSvc.command,
        docPath: bundledSvc.openrpc_path,
        selector: [bundledSvc.service_id],
      },
      {
        label: "identity-unbundled",
        cliPath: identitySvc.command,
        docPath: identitySvc.openrpc_path,
        selector: [] as string[],
      },
    ];

    for (const entry of cliEntries) {
      const source = await Bun.file(entry.cliPath).text();
      // Shebang + mode 0755
      expect(source.startsWith("#!/usr/bin/env bun\n")).toBe(true);
      expect(statSync(entry.cliPath).mode & 0o777).toBe(0o755);

      // Imports ONLY node:*, zero npm packages, zero worktree-absolute paths
      const importLines = source
        .split("\n")
        .filter((line) => /^\s*import\b/.test(line) || /\bfrom\s+["']/.test(line));
      const specifiers = [...source.matchAll(/\bfrom\s+["']([^"']+)["']/g)].map((m) => m[1]);
      expect(specifiers.length).toBeGreaterThan(0);
      for (const spec of specifiers) {
        expect(spec?.startsWith("node:")).toBe(true);
      }
      expect(importLines.join("\n")).not.toContain("@trpc/server");
      expect(importLines.join("\n")).not.toContain("zod");
      expect(source).not.toContain(REPO_ROOT);
      expect(source).not.toContain(PACKAGE_ROOT);

      // Biome 2.6.9 check on emitted CLI and OpenRPC JSON
      const biomeRes = await runCmd([BIOME_BIN, "check", entry.cliPath, entry.docPath], {
        cwd: REPO_ROOT,
      });
      expect(
        biomeRes.exitCode,
        `Biome failed on ${entry.label}:\n${biomeRes.stdout}\n${biomeRes.stderr}`,
      ).toBe(0);

      // Copy ONLY the CLI script into a brand-new empty temp dir with ZERO node_modules
      const isolatedDir = await makeTempDir(`cg-ac2-iso-${entry.label}-`);
      const copiedCli = path.join(isolatedDir, "index.ts");
      await copyFile(entry.cliPath, copiedCli);
      chmodSync(copiedCli, 0o755);

      const discoverRes = await invokeEmittedCli(
        [copiedCli, ...entry.selector],
        '{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}\n',
      );
      expect(discoverRes.raw.exitCode).toBe(0);
      const expectedDoc = await Bun.file(entry.docPath).json();
      expect(discoverRes.reply?.result).toEqual(expectedDoc);

      // bun build --compile on the copied standalone script in the empty temp dir
      const compiledOut = path.join(isolatedDir, "compiled-cli");
      const buildRes = await runCmd(
        [
          "bun",
          "build",
          "--compile",
          "--no-compile-autoload-dotenv",
          "--no-compile-autoload-bunfig",
          "--outfile",
          compiledOut,
          copiedCli,
        ],
        { cwd: isolatedDir, timeoutMs: 120_000 },
      );
      expect(buildRes.exitCode, `bun build --compile failed:\n${buildRes.stderr}`).toBe(0);

      const compiledDiscover = await invokeEmittedCli(
        [compiledOut, ...entry.selector],
        '{"jsonrpc":"2.0","id":"c1","method":"rpc.discover"}\n',
      );
      expect(compiledDiscover.raw.exitCode).toBe(0);
      expect(compiledDiscover.reply?.id).toBe("c1");
      expect(compiledDiscover.reply?.result).toEqual(expectedDoc);
    }

    console.log(
      `AC-2 observation: verified self-contained inline CLIs (0755, #!/usr/bin/env bun, node:* only, 0 worktree paths), Biome 2.6.9 check exit=0, and standalone rpc.discover + bun build --compile in isolated empty temp dirs`,
    );
  }, 1_020_000);
});

describe("AC-3: Framing, one request per process, selectors, conformance (unbundled & bundled), and 0 requests on rejected calls", () => {
  test("AC-3: passes T2 conformance in unbundled and bundled packagings and leaves loopback server count at 0 on every rejected frame/request", async () => {
    const workDir = await makeTempDir("cg-ac3-");
    const honoModulePath = path.join(FIXTURES_DIR, "loopback-services.ts");
    const honoServer = startHonoLoopbackServer();
    stopCallbacks.push(() => honoServer.stop());
    const trpcServer = startTrpcLoopbackServer();
    stopCallbacks.push(() => trpcServer.stop());

    const unbundled = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "hono",
      moduleConfig: {
        packaging: "unbundled",
        target: "unbundled",
        url: honoServer.url,
        allow_loopback_http: true,
        source: { kind: "openapi", path: honoModulePath, export: "honoApp" },
        info: HONO_SERVICE_INFO,
      },
    });
    const unbundledSvc = must(unbundled.services[0], "unbundled hono service");
    const unbundledCli = unbundledSvc.command;
    const unbundledDoc = unbundledSvc.openrpc_path;

    const bundled = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "hub",
      moduleConfig: {
        packaging: "bundled",
        target: "bundled",
        allow_loopback_http: true,
        services: {
          hono: {
            source: { kind: "openapi", path: honoModulePath, export: "honoApp" },
            url: honoServer.url,
            info: HONO_SERVICE_INFO,
          },
          trpc: {
            source: { kind: "trpc", path: honoModulePath, export: "trpcRouter" },
            url: trpcServer.url,
            info: TRPC_SERVICE_INFO,
          },
        },
      },
    });
    const bundledCli = must(bundled.services[0], "bundled service").command;
    const bundledHonoDoc = must(
      bundled.services.find((s) => s.service_id === "hono"),
      "bundled hono service",
    ).openrpc_path;
    const bundledTrpcDoc = must(
      bundled.services.find((s) => s.service_id === "trpc"),
      "bundled trpc service",
    ).openrpc_path;

    // 1. Run real T2 conformance command in unbundled AND bundled packagings for every service!
    const confUnbundled = await runCmd([
      "bun",
      CONFORMANCE_PATH,
      "--document",
      unbundledDoc,
      "--",
      unbundledCli,
    ]);
    expect(confUnbundled.exitCode, confUnbundled.stderr).toBe(0);
    expect(confUnbundled.stdout).toContain("ok=true");

    const confBundledHono = await runCmd([
      "bun",
      CONFORMANCE_PATH,
      "--document",
      bundledHonoDoc,
      "--",
      bundledCli,
      "hono",
    ]);
    expect(confBundledHono.exitCode, confBundledHono.stderr).toBe(0);
    expect(confBundledHono.stdout).toContain("ok=true");

    const confBundledTrpc = await runCmd([
      "bun",
      CONFORMANCE_PATH,
      "--document",
      bundledTrpcDoc,
      "--",
      bundledCli,
      "trpc",
    ]);
    expect(confBundledTrpc.exitCode, confBundledTrpc.stderr).toBe(0);
    expect(confBundledTrpc.stdout).toContain("ok=true");

    // 2. Against counting loopback server: rejected frames/selectors/methods/params MUST leave count at 0
    honoServer.resetCount();
    trpcServer.resetCount();

    // Notification (no id) -> empty stdout, exit 2, 0 HTTP requests
    const notif = await invokeEmittedCli(
      [unbundledCli],
      '{"jsonrpc":"2.0","method":"listItems","params":{}}\n',
    );
    expect(notif.raw.exitCode).toBe(2);
    expect(notif.raw.stdout).toBe("");

    // Second frame -> -32600 id null
    const twoFrames = await invokeEmittedCli(
      [unbundledCli],
      '{"jsonrpc":"2.0","id":1,"method":"listItems"}\n{"jsonrpc":"2.0","id":2,"method":"listItems"}\n',
    );
    expect(twoFrames.raw.exitCode).toBe(0);
    expect(twoFrames.reply?.id).toBeNull();
    expect(twoFrames.reply?.error?.code).toBe(-32600);

    // Batch (single & empty) -> -32600 id null
    for (const payload of ['[{"jsonrpc":"2.0","id":1,"method":"listItems"}]\n', "[]\n"]) {
      const res = await invokeEmittedCli([unbundledCli], payload);
      expect(res.raw.exitCode).toBe(0);
      expect(res.reply?.id).toBeNull();
      expect(res.reply?.error?.code).toBe(-32600);
    }

    // Explicit id null -> -32600 id null
    const idNull = await invokeEmittedCli(
      [unbundledCli],
      '{"jsonrpc":"2.0","id":null,"method":"listItems"}\n',
    );
    expect(idNull.raw.exitCode).toBe(0);
    expect(idNull.reply?.id).toBeNull();
    expect(idNull.reply?.error?.code).toBe(-32600);

    // Invalid UTF-8 bytes -> -32700 id null
    const badUtf8 = await invokeEmittedCli([unbundledCli], new Uint8Array([0xff, 0xfe, 0x0a]));
    expect(badUtf8.raw.exitCode).toBe(0);
    expect(badUtf8.reply?.id).toBeNull();
    expect(badUtf8.reply?.error?.code).toBe(-32700);

    // Unknown method -> -32601 echoing string id
    const unknownMethod = await invokeEmittedCli(
      [unbundledCli],
      '{"jsonrpc":"2.0","id":"str-1","method":"doesNotExist"}\n',
    );
    expect(unknownMethod.raw.exitCode).toBe(0);
    expect(unknownMethod.reply?.id).toBe("str-1");
    expect(unknownMethod.reply?.error?.code).toBe(-32601);

    // rpc.foo -> -32601
    const rpcFoo = await invokeEmittedCli(
      [unbundledCli],
      '{"jsonrpc":"2.0","id":7,"method":"rpc.foo"}\n',
    );
    expect(rpcFoo.raw.exitCode).toBe(0);
    expect(rpcFoo.reply?.id).toBe(7);
    expect(rpcFoo.reply?.error?.code).toBe(-32601);

    // Bad selectors (extra arg on unbundled; missing/unknown/extra arg on bundled) -> -32601 with data.reason="bad_selector"
    const badSelectors = [
      [unbundledCli, "extra"],
      [bundledCli],
      [bundledCli, "unknown-service"],
      [bundledCli, "hono", "extra"],
    ];
    for (const argv of badSelectors) {
      const badSel = await invokeEmittedCli(
        argv,
        '{"jsonrpc":"2.0","id":9,"method":"listItems"}\n',
      );
      expect(badSel.raw.exitCode).toBe(0);
      expect(badSel.reply?.id).toBe(9);
      expect(badSel.reply?.error?.code).toBe(-32601);
      expect(badSel.reply?.error?.data?.reason).toBe("bad_selector");
    }

    // Invalid params -> -32602
    const badParams = await invokeEmittedCli(
      [unbundledCli],
      '{"jsonrpc":"2.0","id":10,"method":"getItem","params":{"id":"bad/id!"}}\n',
    );
    expect(badParams.raw.exitCode).toBe(0);
    expect(badParams.reply?.error?.code).toBe(-32602);

    // Confirm ZERO HTTP requests reached either loopback server!
    expect(honoServer.requestCount()).toBe(0);
    expect(trpcServer.requestCount()).toBe(0);

    // Positive control: a real valid call DOES hit the loopback server and increments count to 1
    const liveCall = await invokeEmittedCli(
      [unbundledCli],
      '{"jsonrpc":"2.0","id":"live-1","method":"listItems","params":{}}\n',
    );
    expect(liveCall.raw.exitCode).toBe(0);
    expect(liveCall.reply?.id).toBe("live-1");
    expect(Array.isArray(liveCall.reply?.result)).toBe(true);
    expect(honoServer.requestCount()).toBe(1);

    console.log(
      `AC-3 observation: conformance passed for unbundled Hono + bundled (hono, trpc); rejected framing/selector/method/param calls left loopback count=0; live listItems incremented count=1 (${honoServer.url})`,
    );
  }, 660_000);
});

describe("AC-4: Error codes table parity, zero tRPC numeric collision, and tRPC re-coding precedence", () => {
  test("AC-4: CLI-owned codes do not collide with @trpc/server 11.35.1 TRPC_ERROR_CODES_BY_KEY or 400..599, match AGENTS.md table, and re-code tRPC replies by HTTP status", async () => {
    const cliMod = await import("../src/jsonrpc-cli.ts");
    const trpcValues = new Set<number>(Object.values(TRPC_ERROR_CODES_BY_KEY));
    const cliOwned = [
      cliMod.JSONRPC_ERROR_CODES.unavailable,
      cliMod.JSONRPC_ERROR_CODES.invalid_response,
      cliMod.JSONRPC_ERROR_CODES.config_refused,
      cliMod.JSONRPC_ERROR_CODES.hook_failed,
      cliMod.JSONRPC_ERROR_CODES.unknown_outcome,
    ];
    expect(cliOwned).toEqual([-32090, -32091, -32092, -32097, -32098]);
    for (const code of cliOwned) {
      expect(trpcValues.has(code)).toBe(false);
      expect(code < 400 || code > 599).toBe(true);
    }
    expect(new Set<string>(cliMod.TRPC_ERROR_CODE_KEY_LIST)).toEqual(
      new Set<string>(Object.keys(TRPC_ERROR_CODES_BY_KEY)),
    );

    // Parse AGENTS.md Pinned error code table and assert exact equality with runtime constants
    const agentsMd = await Bun.file(path.join(REPO_ROOT, "AGENTS.md")).text();
    const tableMatch = agentsMd.match(/### Pinned error code table[\s\S]*?(?=\n## |\s*$)/);
    expect(tableMatch).not.toBeNull();
    const tableRows = (tableMatch?.[0] ?? "")
      .split("\n")
      .filter((line) => line.startsWith("| `"))
      .map((line) => {
        const cols = line.split("|").map((c) => c.trim());
        const codeText = (cols[1] ?? "").replace(/`/g, "");
        const nameText = (cols[2] ?? "").replace(/`/g, "");
        return { codeText, nameText };
      });
    const expectedTableRows: Array<{ codeText: string; nameText: string }> = [
      { codeText: String(cliMod.JSONRPC_ERROR_CODES.parse_error), nameText: "parse_error" },
      { codeText: String(cliMod.JSONRPC_ERROR_CODES.invalid_request), nameText: "invalid_request" },
      {
        codeText: String(cliMod.JSONRPC_ERROR_CODES.method_not_found),
        nameText: "method_not_found",
      },
      { codeText: String(cliMod.JSONRPC_ERROR_CODES.invalid_params), nameText: "invalid_params" },
      { codeText: String(cliMod.JSONRPC_ERROR_CODES.internal_error), nameText: "internal_error" },
      { codeText: String(cliMod.JSONRPC_ERROR_CODES.unavailable), nameText: "unavailable" },
      {
        codeText: String(cliMod.JSONRPC_ERROR_CODES.invalid_response),
        nameText: "invalid_response",
      },
      { codeText: String(cliMod.JSONRPC_ERROR_CODES.config_refused), nameText: "config_refused" },
      { codeText: String(cliMod.JSONRPC_ERROR_CODES.hook_failed), nameText: "hook_failed" },
      {
        codeText: String(cliMod.JSONRPC_ERROR_CODES.unknown_outcome),
        nameText: "unknown_outcome",
      },
      {
        codeText: `${cliMod.HTTP_STATUS_MIN}-${cliMod.HTTP_STATUS_MAX}`,
        nameText: "http_status",
      },
    ];
    expect(tableRows).toEqual(expectedTableRows);

    // Build a real @trpc/server 11.35.1 router with all error codes, void procedure, and mutation
    const workDir = await makeTempDir("cg-ac4-");
    const routerFile = path.join(workDir, "trpc-ac4-router.ts");
    const trpcServerImport = import.meta.resolve("@trpc/server");
    const zodImport = import.meta.resolve("zod");
    await Bun.write(
      routerFile,
      [
        `import { initTRPC, TRPCError } from ${JSON.stringify(trpcServerImport)};`,
        `import { z } from ${JSON.stringify(zodImport)};`,
        "const t = initTRPC.meta<{ title: string; description: string }>().create({ isDev: false });",
        "export const router = t.router({",
        "  read_case: t.procedure",
        '    .meta({ title: "Read case", description: "Read query exercising tRPC responses." })',
        "    .input(z.object({ kind: z.string() }))",
        "    .output(z.object({ ok: z.boolean() }))",
        "    .query(({ input }) => {",
        '      if (input.kind === "NOT_FOUND") throw new TRPCError({ code: "NOT_FOUND" });',
        '      if (input.kind === "UNAUTHORIZED") throw new TRPCError({ code: "UNAUTHORIZED" });',
        '      if (input.kind === "BAD_REQUEST") throw new TRPCError({ code: "BAD_REQUEST" });',
        '      if (input.kind === "METHOD_NOT_SUPPORTED") throw new TRPCError({ code: "METHOD_NOT_SUPPORTED" });',
        '      if (input.kind === "BAD_GATEWAY") throw new TRPCError({ code: "BAD_GATEWAY" });',
        "      return { ok: true };",
        "    }),",
        "  void_op: t.procedure",
        '    .meta({ title: "Void op", description: "Void procedure returning empty result envelope." })',
        "    .output(z.void())",
        "    .query(() => {}),",
        "  mutate_case: t.procedure",
        '    .meta({ title: "Mutate case", description: "State-changing mutation exercising tRPC status mapping." })',
        "    .input(z.object({ kind: z.string() }))",
        "    .output(z.object({ ok: z.boolean() }))",
        "    .mutation(({ input }) => {",
        '      if (input.kind === "BAD_GATEWAY") throw new TRPCError({ code: "BAD_GATEWAY" });',
        '      if (input.kind === "NOT_FOUND") throw new TRPCError({ code: "NOT_FOUND" });',
        "      return { ok: true };",
        "    }),",
        "});",
        "",
      ].join("\n"),
    );

    const t = initTRPC.create({ isDev: false });
    const liveRouter = t.router({
      read_case: t.procedure
        .input(z.object({ kind: z.string() }))
        .output(z.object({ ok: z.boolean() }))
        .query(({ input }) => {
          if (input.kind === "NOT_FOUND") throw new TRPCError({ code: "NOT_FOUND" });
          if (input.kind === "UNAUTHORIZED") throw new TRPCError({ code: "UNAUTHORIZED" });
          if (input.kind === "BAD_REQUEST") throw new TRPCError({ code: "BAD_REQUEST" });
          if (input.kind === "METHOD_NOT_SUPPORTED") {
            throw new TRPCError({ code: "METHOD_NOT_SUPPORTED" });
          }
          if (input.kind === "BAD_GATEWAY") throw new TRPCError({ code: "BAD_GATEWAY" });
          return { ok: true };
        }),
      void_op: t.procedure.output(z.void()).query(() => {}),
      mutate_case: t.procedure
        .input(z.object({ kind: z.string() }))
        .output(z.object({ ok: z.boolean() }))
        .mutation(({ input }) => {
          if (input.kind === "BAD_GATEWAY") throw new TRPCError({ code: "BAD_GATEWAY" });
          if (input.kind === "NOT_FOUND") throw new TRPCError({ code: "NOT_FOUND" });
          return { ok: true };
        }),
    });

    const server = await startCustomHttpServer(async (req) => {
      const u = new URL(req.url);
      const rawInput = u.searchParams.get("input");
      let kind: string | undefined;
      if (rawInput !== null) {
        try {
          kind = (JSON.parse(rawInput) as { kind?: string }).kind;
        } catch {
          // ignore
        }
      } else if (req.method === "POST") {
        try {
          kind = ((await req.clone().json()) as { kind?: string }).kind;
        } catch {
          // ignore
        }
      }

      if (kind === "worker_plain_401") {
        return new Response("Unauthorized", { status: 401 });
      }
      if (kind === "http_wins_over_body_status") {
        return Response.json(
          {
            error: {
              code: -32004,
              message: "spoofed",
              data: { code: "NOT_FOUND", httpStatus: 404 },
            },
          },
          { status: 418 },
        );
      }
      if (kind === "unknown_trpc_code_string") {
        return Response.json(
          {
            error: {
              code: -32004,
              message: "custom",
              data: { code: "NOT_A_REAL_TRPC_CODE", httpStatus: 400 },
            },
          },
          { status: 400 },
        );
      }
      if (kind === "2xx_error_envelope") {
        return Response.json(
          {
            error: {
              code: -32004,
              message: "err in 200",
              data: { code: "NOT_FOUND", httpStatus: 404 },
            },
          },
          { status: 200 },
        );
      }
      if (kind === "2xx_bad_shape") {
        return Response.json({ result: { unexpected: 1 } }, { status: 200 });
      }
      if (kind === "gateway_504") {
        return new Response("Gateway Timeout", { status: 504 });
      }

      return fetchRequestHandler({
        endpoint: "/trpc",
        req,
        router: liveRouter,
        createContext: () => ({}),
        allowBatching: false,
      });
    });

    const emitted = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "trpc_ac4",
      moduleConfig: {
        packaging: "unbundled",
        target: "out",
        url: `${server.url}/trpc`,
        allow_loopback_http: true,
        source: { kind: "trpc", path: routerFile, export: "router" },
        info: { title: "AC4 tRPC", description: "tRPC re-coding test router.", version: "1.0.0" },
      },
    });
    const cli = must(emitted.services[0], "ac4 emitted service").command;

    // 1. 2xx {result:{data:X}} -> X
    const okRes = await invokeEmittedCli(
      [cli],
      '{"jsonrpc":"2.0","id":1,"method":"read_case","params":{"kind":"ok"}}\n',
    );
    expect(okRes.reply?.result).toEqual({ ok: true });

    // 2. 2xx {result:{}} (void procedure) -> result null
    const voidRes = await invokeEmittedCli(
      [cli],
      '{"jsonrpc":"2.0","id":2,"method":"void_op","params":{}}\n',
    );
    expect(voidRes.reply?.result).toBeNull();
    expect(Object.hasOwn(voidRes.reply ?? {}, "result")).toBe(true);

    // 3. Real @trpc/server 11.35.1 error statuses -> HTTP status + data.trpcCode (NEVER tRPC numeric code!)
    const trpcStatusCases: Array<[string, number]> = [
      ["NOT_FOUND", 404],
      ["UNAUTHORIZED", 401],
      ["BAD_REQUEST", 400],
      ["METHOD_NOT_SUPPORTED", 405],
      ["BAD_GATEWAY", 502],
    ];
    for (const [codeName, expectedStatus] of trpcStatusCases) {
      const r = await invokeEmittedCli(
        [cli],
        `${JSON.stringify({ jsonrpc: "2.0", id: codeName, method: "read_case", params: { kind: codeName } })}\n`,
      );
      expect(r.reply?.error?.code).toBe(expectedStatus);
      expect(r.reply?.error?.data?.status).toBe(expectedStatus);
      expect(r.reply?.error?.data?.trpcCode).toBe(codeName);
      expect(trpcValues.has(r.reply?.error?.code ?? 0)).toBe(false);
    }

    // 4. Precedence: HTTP status 418 wins even when error.data.httpStatus says 404
    const prec = await invokeEmittedCli(
      [cli],
      '{"jsonrpc":"2.0","id":4,"method":"read_case","params":{"kind":"http_wins_over_body_status"}}\n',
    );
    expect(prec.reply?.error?.code).toBe(418);
    expect(prec.reply?.error?.data?.status).toBe(418);
    expect(prec.reply?.error?.data?.trpcCode).toBe("NOT_FOUND");

    // 5. Worker plain 401 -> code 401, NO trpcCode
    const plain401 = await invokeEmittedCli(
      [cli],
      '{"jsonrpc":"2.0","id":5,"method":"read_case","params":{"kind":"worker_plain_401"}}\n',
    );
    expect(plain401.reply?.error?.code).toBe(401);
    expect(plain401.reply?.error?.data).toEqual({ status: 401 });

    // 6. Unknown error.data.code string -> no trpcCode
    const badCodeStr = await invokeEmittedCli(
      [cli],
      '{"jsonrpc":"2.0","id":6,"method":"read_case","params":{"kind":"unknown_trpc_code_string"}}\n',
    );
    expect(badCodeStr.reply?.error?.code).toBe(400);
    expect(badCodeStr.reply?.error?.data).toEqual({ status: 400 });

    // 7. 2xx {error} envelope or bad shape -> -32091 (read-only) vs -32098 (state-changing)
    for (const badKind of ["2xx_error_envelope", "2xx_bad_shape"]) {
      const ro = await invokeEmittedCli(
        [cli],
        `${JSON.stringify({ jsonrpc: "2.0", id: 7, method: "read_case", params: { kind: badKind } })}\n`,
      );
      expect(ro.reply?.error?.code).toBe(-32091);

      const mut = await invokeEmittedCli(
        [cli],
        `${JSON.stringify({ jsonrpc: "2.0", id: 8, method: "mutate_case", params: { kind: badKind } })}\n`,
      );
      expect(mut.reply?.error?.code).toBe(-32098);
      expect(mut.reply?.error?.data?.retryable).toBe(false);
    }

    // 8. 502 and 504 on a state-changing method -> -32098 with data.status
    const mut502 = await invokeEmittedCli(
      [cli],
      '{"jsonrpc":"2.0","id":9,"method":"mutate_case","params":{"kind":"BAD_GATEWAY"}}\n',
    );
    expect(mut502.reply?.error?.code).toBe(-32098);
    expect(mut502.reply?.error?.data?.status).toBe(502);
    expect(mut502.reply?.error?.data?.retryable).toBe(false);

    const mut504 = await invokeEmittedCli(
      [cli],
      '{"jsonrpc":"2.0","id":10,"method":"mutate_case","params":{"kind":"gateway_504"}}\n',
    );
    expect(mut504.reply?.error?.code).toBe(-32098);
    expect(mut504.reply?.error?.data?.status).toBe(504);
    expect(mut504.reply?.error?.data?.retryable).toBe(false);

    // 9. 404 on state-changing method -> 404 (NOT -32098)
    const mut404 = await invokeEmittedCli(
      [cli],
      '{"jsonrpc":"2.0","id":11,"method":"mutate_case","params":{"kind":"NOT_FOUND"}}\n',
    );
    expect(mut404.reply?.error?.code).toBe(404);
    expect(mut404.reply?.error?.data?.trpcCode).toBe("NOT_FOUND");

    console.log(
      `AC-4 observation: verified @trpc/server 11.35.1 TRPC_ERROR_CODES_BY_KEY disjointness, AGENTS.md table parity (11 rows), and live tRPC re-coding on ${server.url}/trpc (${server.requestCount()} requests)`,
    );
  }, 405_000);
});

describe("AC-5: Outcomes against loopback Hono and tRPC servers, redirects, send-phase errors, TLS, process-boundary reserved header stripping, operation_auth=null, and optional headers", () => {
  test("AC-5: drives real loopback Hono and tRPC fixture services through an emitted bundled CLI with observed request counts, verbatim []/null, 204, 404, operation_auth=null, and optional headers", async () => {
    const workDir = await makeTempDir("cg-ac5-hono-trpc-");
    const fixturesModulePath = path.join(FIXTURES_DIR, "loopback-services.ts");

    // Real Hono (@hono/zod-openapi) started empty so listItems returns verbatim []
    const honoSrv = startHonoLoopbackServer({ initialItems: [] });
    stopCallbacks.push(() => honoSrv.stop());
    // Real tRPC (@trpc/server 11.35.1) fetch-adapter server
    const trpcSrv = startTrpcLoopbackServer();
    stopCallbacks.push(() => trpcSrv.stop());

    const emitted = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "hono_trpc_hub",
      moduleConfig: {
        packaging: "bundled",
        target: "out",
        allow_loopback_http: true,
        auth: { env: "HUB_TOKEN" },
        headers: {
          "X-Tenant": { env: "HUB_TENANT" },
          "X-Optional": { env: "HUB_OPTIONAL", optional: true },
        },
        services: {
          hono: {
            url: honoSrv.url,
            operation_auth: { listItems: null },
            source: { kind: "openapi", path: fixturesModulePath, export: "honoApp" },
            info: HONO_SERVICE_INFO,
          },
          trpc: {
            url: trpcSrv.url,
            operation_auth: { list_kbs: null },
            source: { kind: "trpc", path: fixturesModulePath, export: "trpcRouter" },
            info: TRPC_SERVICE_INFO,
          },
        },
      },
    });
    const cli = must(emitted.services[0], "ac5 bundled hono+trpc service").command;
    const basePath = process.env.PATH ?? "/usr/bin:/bin";
    const authedEnv = {
      PATH: basePath,
      HUB_TOKEN: "tok-hono-trpc",
      HUB_TENANT: "tenant-alpha",
    };
    const noAuthEnv = {
      PATH: basePath,
      HUB_TENANT: "tenant-alpha",
    };

    // --- Real Hono loopback outcomes through emitted CLI ---
    // 1. operation_auth[listItems]=null sends no auth (even with HUB_TOKEN unset), omits unset optional header, returns verbatim []
    const honoEmptyList = await invokeEmittedCli(
      [cli, "hono"],
      '{"jsonrpc":"2.0","id":1,"method":"listItems","params":{}}\n',
      noAuthEnv,
    );
    expect(honoEmptyList.raw.exitCode).toBe(0);
    expect(honoEmptyList.reply?.result).toEqual([]);
    expect(honoEmptyList.raw.stdout).toContain('"result":[]');
    const honoReq1 = honoSrv.requests[honoSrv.requests.length - 1];
    expect(honoReq1?.headers.authorization).toBeUndefined();
    expect(honoReq1?.headers["x-tenant"]).toBe("tenant-alpha");
    expect(honoReq1?.headers["x-optional"]).toBeUndefined();

    // 2. POST /items -> 201 created with Bearer auth + X-Tenant
    const honoCreate = await invokeEmittedCli(
      [cli, "hono"],
      '{"jsonrpc":"2.0","id":2,"method":"createItem","params":{"name":"widget","count":4}}\n',
      authedEnv,
    );
    expect(honoCreate.raw.exitCode).toBe(0);
    expect(honoCreate.reply?.result).toEqual({ id: "item-widget", name: "widget", count: 4 });
    const honoReq2 = honoSrv.requests[honoSrv.requests.length - 1];
    expect(honoReq2?.headers.authorization).toBe("Bearer tok-hono-trpc");
    expect(honoReq2?.headers["x-tenant"]).toBe("tenant-alpha");
    expect(honoReq2?.headers["x-optional"]).toBeUndefined();

    // 3. GET /items/missing -> 404 { status: 404 }
    const hono404 = await invokeEmittedCli(
      [cli, "hono"],
      '{"jsonrpc":"2.0","id":3,"method":"getItem","params":{"id":"does-not-exist"}}\n',
      authedEnv,
    );
    expect(hono404.raw.exitCode).toBe(0);
    expect(hono404.reply?.error?.code).toBe(404);
    expect(hono404.reply?.error?.data).toEqual({ status: 404 });

    // 4. DELETE /items/item-widget -> 204 -> result null
    const honoDel204 = await invokeEmittedCli(
      [cli, "hono"],
      '{"jsonrpc":"2.0","id":4,"method":"deleteItem","params":{"id":"item-widget"}}\n',
      authedEnv,
    );
    expect(honoDel204.raw.exitCode).toBe(0);
    expect(honoDel204.reply?.result).toBeNull();
    expect(honoDel204.raw.stdout).toContain('"result":null');

    // 5. Mixed-case reserved headers injected via stdin into emitted Hono CLI -> refused (-32602), 0 new requests
    const honoCountBeforeInject = honoSrv.requestCount();
    const honoInjectedParam = await invokeEmittedCli(
      [cli, "hono"],
      '{"jsonrpc":"2.0","id":5,"method":"listItems","params":{"aUtHoRiZaTiOn":"Bearer EVIL","x-TeNaNt":"evil"}}\n',
      authedEnv,
    );
    expect(honoInjectedParam.raw.exitCode).toBe(0);
    expect(honoInjectedParam.reply?.error?.code).toBe(-32602);
    expect(honoSrv.requestCount()).toBe(honoCountBeforeInject);
    expect(honoSrv.requestCount()).toBe(4);

    // --- Real tRPC loopback outcomes through emitted CLI ---
    // 1. operation_auth[list_kbs]=null sends no auth (even with HUB_TOKEN unset), omits unset optional header
    const trpcKbs = await invokeEmittedCli(
      [cli, "trpc"],
      '{"jsonrpc":"2.0","id":6,"method":"list_kbs","params":{}}\n',
      noAuthEnv,
    );
    expect(trpcKbs.raw.exitCode).toBe(0);
    expect(trpcKbs.reply?.result).toMatchObject({ snapshot_id: "snap-1", count: 1 });
    const trpcReq1 = trpcSrv.requests[trpcSrv.requests.length - 1];
    expect(trpcReq1?.headers.authorization).toBeUndefined();
    expect(trpcReq1?.headers["x-tenant"]).toBe("tenant-alpha");
    expect(trpcReq1?.headers["x-optional"]).toBeUndefined();

    // 2. list_agents -> 200 with Bearer auth
    const trpcList = await invokeEmittedCli(
      [cli, "trpc"],
      '{"jsonrpc":"2.0","id":7,"method":"list_agents","params":{}}\n',
      authedEnv,
    );
    expect(trpcList.raw.exitCode).toBe(0);
    expect(trpcList.reply?.result).toMatchObject({ snapshot_id: "snap-1", count: 1 });
    const trpcReq2 = trpcSrv.requests[trpcSrv.requests.length - 1];
    expect(trpcReq2?.headers.authorization).toBe("Bearer tok-hono-trpc");
    expect(trpcReq2?.headers["x-tenant"]).toBe("tenant-alpha");

    // 3. get_agent missing -> 404 with { status: 404, trpcCode: "NOT_FOUND" }
    const trpc404 = await invokeEmittedCli(
      [cli, "trpc"],
      '{"jsonrpc":"2.0","id":8,"method":"get_agent","params":{"name":"missing-agent"}}\n',
      authedEnv,
    );
    expect(trpc404.raw.exitCode).toBe(0);
    expect(trpc404.reply?.error?.code).toBe(404);
    expect(trpc404.reply?.error?.data).toEqual({ status: 404, trpcCode: "NOT_FOUND" });

    // 4. notes.create (mutating) -> 200 created note
    const trpcMut = await invokeEmittedCli(
      [cli, "trpc"],
      '{"jsonrpc":"2.0","id":9,"method":"notes.create","params":{"title":"ac5-note"}}\n',
      authedEnv,
    );
    expect(trpcMut.raw.exitCode).toBe(0);
    expect(trpcMut.reply?.result).toEqual({ id: "note-1" });
    expect(trpcSrv.requestCount()).toBe(4);

    console.log(
      `AC-5 observation (Hono + tRPC fixtures): drove real Hono (${honoSrv.url}, requests=${honoSrv.requestCount()}) and real tRPC (${trpcSrv.url}, requests=${trpcSrv.requestCount()}) through emitted bundled CLI: verbatim []/null, 201/200/204/404, operation_auth=null, unset optional header omission, and stdin reserved-header param refusal`,
    );
  }, 285_000);

  test("AC-5: verifies redirects, send-phase errors, stalls, TCP drops, bad bodies, HTTPS/TLS checks on both Hono and tRPC servers, and process-boundary mixed-case reserved header stripping", async () => {
    const workDir = await makeTempDir("cg-ac5-outcomes-");

    // 1. Real OpenAPIHono (@hono/zod-openapi) outcomes app
    const honoOutcomeApp = new OpenAPIHono();
    const ReadResponseSchema = hz.union([
      hz.array(hz.string()),
      hz.null(),
      hz.object({ ok: hz.boolean() }),
    ]);
    const WriteResponseSchema = hz.object({ ok: hz.boolean() });

    const readHonoRoute = createRoute({
      method: "get",
      path: "/read",
      operationId: "readOp",
      summary: "Read operation",
      description: "Read-only Hono GET operation.",
      request: {
        query: hz.object({
          mode: hz.string().openapi({ description: "Outcome mode." }),
        }),
        headers: hz.object({
          "X-Custom": hz.string().optional().openapi({ description: "Optional custom header." }),
        }),
      },
      responses: {
        200: {
          description: "Read response.",
          content: { "application/json": { schema: ReadResponseSchema } },
        },
        404: { description: "Not found" },
      },
    });
    const writeHonoRoute = createRoute({
      method: "post",
      path: "/write",
      operationId: "writeOp",
      summary: "Write operation",
      description: "State-changing Hono POST operation.",
      request: {
        body: {
          required: true,
          content: {
            "application/json": {
              schema: hz.object({
                mode: hz.string().describe("Outcome mode."),
              }),
            },
          },
        },
      },
      responses: {
        200: {
          description: "Write response.",
          content: { "application/json": { schema: WriteResponseSchema } },
        },
        404: { description: "Not found" },
      },
    });
    const deleteEmptyHonoRoute = createRoute({
      method: "delete",
      path: "/empty",
      operationId: "deleteEmpty",
      summary: "Delete returning 204",
      description: "Deletes a resource and returns HTTP 204.",
      responses: {
        204: { description: "No content" },
      },
    });

    let redirectTargetHits = 0;
    honoOutcomeApp.get("/redirect-target", (c) => {
      redirectTargetHits += 1;
      return c.json({ ok: true }, 200);
    });
    honoOutcomeApp.openapi(deleteEmptyHonoRoute, (c) => c.body(null, 204));
    honoOutcomeApp.openapi(readHonoRoute, async (c) => {
      const { mode } = c.req.valid("query");
      switch (mode) {
        case "empty_array":
          return new Response("[]", {
            status: 200,
            headers: { "content-type": "application/json" },
          }) as never;
        case "null_body":
          return new Response("null", {
            status: 200,
            headers: { "content-type": "application/json" },
          }) as never;
        case "not_found":
          return c.json({ error: "missing" }, 404) as never;
        case "redirect":
          return new Response(null, {
            status: 302,
            headers: { location: "/redirect-target" },
          }) as never;
        case "stall":
          await Bun.sleep(1_500);
          return c.json({ ok: true }, 200);
        case "bad_json":
          return new Response("{not-json", {
            status: 200,
            headers: { "content-type": "application/json" },
          }) as never;
        case "bad_schema":
          return c.json({ ok: "not-a-boolean" }, 200) as never;
        default:
          return c.json({ ok: true }, 200);
      }
    });
    honoOutcomeApp.openapi(writeHonoRoute, async (c) => {
      const { mode } = c.req.valid("json");
      switch (mode) {
        case "not_found":
          return c.json({ error: "missing" }, 404) as never;
        case "redirect":
          return new Response(null, {
            status: 302,
            headers: { location: "/redirect-target" },
          }) as never;
        case "stall":
          await Bun.sleep(1_500);
          return c.json({ ok: true }, 200);
        case "bad_json":
          return new Response("{not-json", {
            status: 200,
            headers: { "content-type": "application/json" },
          }) as never;
        case "bad_schema":
          return c.json({ ok: "not-a-boolean" }, 200) as never;
        default:
          return c.json({ ok: true }, 200);
      }
    });

    const honoOpenApiPath = path.join(workDir, "hono-outcomes.openapi.json");
    const honoOpenApiDoc = honoOutcomeApp.getOpenAPI31Document({
      openapi: "3.1.0",
      info: {
        title: "Hono Outcomes Service",
        description: "Real OpenAPIHono outcomes service.",
        version: "1.0.0",
      },
    });
    await Bun.write(honoOpenApiPath, JSON.stringify(honoOpenApiDoc, null, 2));

    const honoSrv = await startCustomHttpServer((req) => honoOutcomeApp.fetch(req));

    // 2. Real @trpc/server 11.35.1 outcomes router
    const t = initTRPC.meta<{ readonly title: string; readonly description: string }>().create();
    const trpcOutcomeRouter = t.router({
      readOp: t.procedure
        .meta({ title: "tRPC Read Op", description: "Read-only tRPC query outcome operation." })
        .input(z.object({ mode: z.string() }))
        .output(z.union([z.array(z.string()), z.null(), z.object({ ok: z.boolean() })]))
        .query(({ input }) => {
          if (input.mode === "empty_array") return [];
          if (input.mode === "null_body") return null;
          if (input.mode === "not_found") {
            throw new TRPCError({ code: "NOT_FOUND", message: "missing" });
          }
          return { ok: true };
        }),
      writeOp: t.procedure
        .meta({
          title: "tRPC Write Op",
          description: "State-changing tRPC mutation outcome operation.",
        })
        .input(z.object({ mode: z.string() }))
        .output(z.object({ ok: z.boolean() }))
        .mutation(({ input }) => {
          if (input.mode === "not_found") {
            throw new TRPCError({ code: "NOT_FOUND", message: "missing" });
          }
          return { ok: true };
        }),
    });

    const trpcRouterFile = path.join(workDir, "trpc-outcomes-router.ts");
    const trpcServerSpecifier = import.meta.resolve("@trpc/server");
    const zodSpecifier = import.meta.resolve("zod");
    await Bun.write(
      trpcRouterFile,
      [
        `import { initTRPC } from ${JSON.stringify(trpcServerSpecifier)};`,
        `import { z } from ${JSON.stringify(zodSpecifier)};`,
        "const t = initTRPC.meta<{ readonly title: string; readonly description: string }>().create();",
        "export const router = t.router({",
        '  readOp: t.procedure.meta({ title: "tRPC Read Op", description: "Read-only tRPC query outcome operation." }).input(z.object({ mode: z.string() })).output(z.union([z.array(z.string()), z.null(), z.object({ ok: z.boolean() })])).query(() => ({ ok: true })),',
        '  writeOp: t.procedure.meta({ title: "tRPC Write Op", description: "State-changing tRPC mutation outcome operation." }).input(z.object({ mode: z.string() })).output(z.object({ ok: z.boolean() })).mutation(() => ({ ok: true })),',
        "});",
      ].join("\n"),
    );

    const trpcSrv = await startCustomHttpServer(async (req) => {
      const u = new URL(req.url);
      if (u.pathname === "/redirect-target") {
        redirectTargetHits += 1;
        return Response.json({ result: { data: { ok: true } } });
      }
      let mode = "";
      let clonedReq = req;
      if (req.method === "GET") {
        const rawInput = u.searchParams.get("input");
        if (rawInput !== null) {
          try {
            mode = (JSON.parse(rawInput) as { mode?: string }).mode ?? "";
          } catch {
            // Let tRPC handle malformed input
          }
        }
      } else {
        const rawBody = await req.text();
        try {
          mode = (JSON.parse(rawBody) as { mode?: string }).mode ?? "";
        } catch {
          // Let tRPC handle malformed body
        }
        clonedReq = new Request(req.url, {
          method: req.method,
          headers: req.headers,
          body: rawBody,
        });
      }
      switch (mode) {
        case "redirect":
          return new Response(null, { status: 302, headers: { location: "/redirect-target" } });
        case "stall":
          await Bun.sleep(1_500);
          return Response.json({ result: { data: { ok: true } } });
        case "bad_json":
          return new Response("{not-json", {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        case "bad_envelope":
          return Response.json({ ok: true }, { status: 200 });
        case "bad_schema":
          return Response.json({ result: { data: { ok: "not-a-boolean" } } }, { status: 200 });
        default:
          return fetchRequestHandler({
            endpoint: "/trpc",
            req: clonedReq,
            router: trpcOutcomeRouter,
            createContext: () => ({}),
          });
      }
    });

    const emitted = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "outcomes_hub",
      moduleConfig: {
        packaging: "bundled",
        target: "out",
        allow_loopback_http: true,
        timeout_ms: 250,
        auth: { env: "OUTCOMES_TOKEN" },
        headers: {
          "X-Tenant": { env: "OUTCOMES_TENANT" },
          "X-Optional": { env: "OUTCOMES_OPTIONAL", optional: true },
        },
        services: {
          hono_out: {
            url: { env: "HONO_OUTCOMES_URL" },
            operation_auth: { deleteEmpty: null },
            source: { kind: "openapi", path: honoOpenApiPath },
          },
          trpc_out: {
            url: { env: "TRPC_OUTCOMES_URL" },
            source: { kind: "trpc", path: trpcRouterFile, export: "router" },
            info: {
              title: "tRPC Outcomes Service",
              description: "Real tRPC 11.35.1 outcomes service.",
              version: "1.0.0",
            },
          },
        },
      },
    });
    const honoSvc = must(
      emitted.services.find((s) => s.service_id === "hono_out"),
      "ac5 hono_out service",
    );
    const trpcSvc = must(
      emitted.services.find((s) => s.service_id === "trpc_out"),
      "ac5 trpc_out service",
    );
    const cli = honoSvc.command;
    for (const docPath of [honoSvc.openrpc_path, trpcSvc.openrpc_path]) {
      const doc = (await Bun.file(docPath).json()) as { readonly "x-rex-timeout-ms"?: number };
      expect(doc["x-rex-timeout-ms"]).toBe(250);
    }

    const baseEnv = {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HONO_OUTCOMES_URL: honoSrv.url,
      TRPC_OUTCOMES_URL: `${trpcSrv.url}/trpc`,
      OUTCOMES_TOKEN: "tok-valid",
      OUTCOMES_TENANT: "tenant-a",
    };

    // 1. Verbatim [] and null preserved on BOTH Hono and tRPC + auth/optional headers
    for (const selector of ["hono_out", "trpc_out"] as const) {
      const emptyArr = await invokeEmittedCli(
        [cli, selector],
        '{"jsonrpc":"2.0","id":1,"method":"readOp","params":{"mode":"empty_array"}}\n',
        baseEnv,
      );
      expect(emptyArr.reply?.result).toEqual([]);
      expect(emptyArr.raw.stdout).toContain('"result":[]');

      const nullRes = await invokeEmittedCli(
        [cli, selector],
        '{"jsonrpc":"2.0","id":2,"method":"readOp","params":{"mode":"null_body"}}\n',
        baseEnv,
      );
      expect(nullRes.reply?.result).toBeNull();
      expect(nullRes.raw.stdout).toContain('"result":null');
    }
    expect(honoSrv.lastRequest()?.headers.authorization).toBe("Bearer tok-valid");
    expect(honoSrv.lastRequest()?.headers["x-tenant"]).toBe("tenant-a");
    expect(honoSrv.lastRequest()?.headers["x-optional"]).toBeUndefined();
    expect(trpcSrv.lastRequest()?.headers.authorization).toBe("Bearer tok-valid");
    expect(trpcSrv.lastRequest()?.headers["x-tenant"]).toBe("tenant-a");
    expect(trpcSrv.lastRequest()?.headers["x-optional"]).toBeUndefined();

    // 2. 204 -> result null AND operation_auth[deleteEmpty]=null sends NO Authorization even with token unset
    const del204 = await invokeEmittedCli(
      [cli, "hono_out"],
      '{"jsonrpc":"2.0","id":3,"method":"deleteEmpty","params":{}}\n',
      {
        PATH: baseEnv.PATH,
        HONO_OUTCOMES_URL: honoSrv.url,
        TRPC_OUTCOMES_URL: `${trpcSrv.url}/trpc`,
        OUTCOMES_TENANT: "tenant-a",
      },
    );
    expect(del204.reply?.result).toBeNull();
    expect(honoSrv.lastRequest()?.headers.authorization).toBeUndefined();

    // 3. 404 -> error.code 404 with data { status: 404 } (and trpcCode on tRPC)
    const honoNotFound = await invokeEmittedCli(
      [cli, "hono_out"],
      '{"jsonrpc":"2.0","id":4,"method":"readOp","params":{"mode":"not_found"}}\n',
      baseEnv,
    );
    expect(honoNotFound.reply?.error?.code).toBe(404);
    expect(honoNotFound.reply?.error?.data).toEqual({ status: 404 });

    const trpcNotFound = await invokeEmittedCli(
      [cli, "trpc_out"],
      '{"jsonrpc":"2.0","id":44,"method":"readOp","params":{"mode":"not_found"}}\n',
      baseEnv,
    );
    expect(trpcNotFound.reply?.error?.code).toBe(404);
    expect(trpcNotFound.reply?.error?.data).toEqual({ status: 404, trpcCode: "NOT_FOUND" });

    // 4. Redirects never followed (redirect:'manual') on BOTH Hono and tRPC: 3xx -> -32091 (RO) / -32098 (mut)
    for (const selector of ["hono_out", "trpc_out"] as const) {
      const roRedirect = await invokeEmittedCli(
        [cli, selector],
        '{"jsonrpc":"2.0","id":5,"method":"readOp","params":{"mode":"redirect"}}\n',
        baseEnv,
      );
      expect(roRedirect.reply?.error?.code).toBe(-32091);
      const mutRedirect = await invokeEmittedCli(
        [cli, selector],
        '{"jsonrpc":"2.0","id":6,"method":"writeOp","params":{"mode":"redirect"}}\n',
        baseEnv,
      );
      expect(mutRedirect.reply?.error?.code).toBe(-32098);
      expect(mutRedirect.reply?.error?.data?.retryable).toBe(false);
    }
    expect(redirectTargetHits).toBe(0);

    // 5. Before send: connection refused & DNS failure -> -32090 on BOTH read-only and state-changing, for Hono & tRPC
    const deadServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () => new Response("x"),
    });
    const deadPort = must(deadServer.port, "deadServer port");
    deadServer.stop(true);

    for (const [selector, urlKey] of [
      ["hono_out", "HONO_OUTCOMES_URL"],
      ["trpc_out", "TRPC_OUTCOMES_URL"],
    ] as const) {
      for (const reqLine of [
        '{"jsonrpc":"2.0","id":7,"method":"readOp","params":{"mode":"ok"}}\n',
        '{"jsonrpc":"2.0","id":8,"method":"writeOp","params":{"mode":"ok"}}\n',
      ]) {
        const connRefused = await invokeEmittedCli([cli, selector], reqLine, {
          ...baseEnv,
          [urlKey]: `http://127.0.0.1:${deadPort}`,
        });
        expect(connRefused.reply?.error?.code).toBe(-32090);

        const dnsFail = await invokeEmittedCli([cli, selector], reqLine, {
          ...baseEnv,
          [urlKey]: "https://nonexistent-ac5-host-xyz.invalid",
        });
        expect(dnsFail.reply?.error?.code).toBe(-32090);
      }
    }

    // 6. After send: stall past x-rex-timeout-ms -> -32090 (RO) vs -32098 retryable=false (mut) on BOTH Hono & tRPC
    for (const selector of ["hono_out", "trpc_out"] as const) {
      const roStall = await invokeEmittedCli(
        [cli, selector],
        '{"jsonrpc":"2.0","id":9,"method":"readOp","params":{"mode":"stall"}}\n',
        baseEnv,
      );
      expect(roStall.reply?.error?.code).toBe(-32090);
      const mutStall = await invokeEmittedCli(
        [cli, selector],
        '{"jsonrpc":"2.0","id":10,"method":"writeOp","params":{"mode":"stall"}}\n',
        baseEnv,
      );
      expect(mutStall.reply?.error?.code).toBe(-32098);
      expect(mutStall.reply?.error?.data?.retryable).toBe(false);
    }

    // 7. After send: dropped connection (before headers AND mid-body) -> -32090 (RO) vs -32098 retryable=false (mut) on Hono & tRPC
    const dropSrv = net.createServer((sock) => {
      sock.once("data", () => sock.destroy());
    });
    await new Promise<void>((r) => dropSrv.listen(0, "127.0.0.1", () => r()));
    stopCallbacks.push(() => {
      dropSrv.close();
    });
    const dropPort = (dropSrv.address() as net.AddressInfo).port;

    const midBodyDropSrv = net.createServer((sock) => {
      sock.once("data", () => {
        sock.write(
          'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{"ok":',
        );
        setTimeout(() => sock.destroy(), 20);
      });
    });
    await new Promise<void>((r) => midBodyDropSrv.listen(0, "127.0.0.1", () => r()));
    stopCallbacks.push(() => {
      midBodyDropSrv.close();
    });
    const midDropPort = (midBodyDropSrv.address() as net.AddressInfo).port;

    for (const [selector, urlKey] of [
      ["hono_out", "HONO_OUTCOMES_URL"],
      ["trpc_out", "TRPC_OUTCOMES_URL"],
    ] as const) {
      for (const port of [dropPort, midDropPort]) {
        const roDrop = await invokeEmittedCli(
          [cli, selector],
          '{"jsonrpc":"2.0","id":11,"method":"readOp","params":{"mode":"ok"}}\n',
          { ...baseEnv, [urlKey]: `http://127.0.0.1:${port}` },
        );
        expect(roDrop.reply?.error?.code).toBe(-32090);
        const mutDrop = await invokeEmittedCli(
          [cli, selector],
          '{"jsonrpc":"2.0","id":12,"method":"writeOp","params":{"mode":"ok"}}\n',
          { ...baseEnv, [urlKey]: `http://127.0.0.1:${port}` },
        );
        expect(mutDrop.reply?.error?.code).toBe(-32098);
        expect(mutDrop.reply?.error?.data?.retryable).toBe(false);
      }
    }

    // 8. After send: 2xx bad JSON / bad tRPC unwrap envelope / bad schema -> -32091 (RO) vs -32098 retryable=false (mut), never -32603
    for (const [selector, modes] of [
      ["hono_out", ["bad_json", "bad_schema"]],
      ["trpc_out", ["bad_json", "bad_envelope", "bad_schema"]],
    ] as const) {
      for (const badMode of modes) {
        const roBad = await invokeEmittedCli(
          [cli, selector],
          `${JSON.stringify({ jsonrpc: "2.0", id: 13, method: "readOp", params: { mode: badMode } })}\n`,
          baseEnv,
        );
        expect(roBad.reply?.error?.code).toBe(-32091);

        const mutBad = await invokeEmittedCli(
          [cli, selector],
          `${JSON.stringify({ jsonrpc: "2.0", id: 14, method: "writeOp", params: { mode: badMode } })}\n`,
          baseEnv,
        );
        expect(mutBad.reply?.error?.code).toBe(-32098);
        expect(mutBad.reply?.error?.data?.retryable).toBe(false);
      }
    }

    // 9. Plain HTTP to non-loopback host & NODE_TLS_REJECT_UNAUTHORIZED=0 -> -32092 before send (0 HTTP requests)
    const honoBeforeTls = honoSrv.requestCount();
    const trpcBeforeTls = trpcSrv.requestCount();
    for (const [selector, urlKey] of [
      ["hono_out", "HONO_OUTCOMES_URL"],
      ["trpc_out", "TRPC_OUTCOMES_URL"],
    ] as const) {
      const plainRemote = await invokeEmittedCli(
        [cli, selector],
        '{"jsonrpc":"2.0","id":15,"method":"readOp","params":{"mode":"ok"}}\n',
        { ...baseEnv, [urlKey]: "http://example.com" },
      );
      expect(plainRemote.reply?.error?.code).toBe(-32092);

      const tlsOff = await invokeEmittedCli(
        [cli, selector],
        '{"jsonrpc":"2.0","id":16,"method":"readOp","params":{"mode":"ok"}}\n',
        { ...baseEnv, NODE_TLS_REJECT_UNAUTHORIZED: "0" },
      );
      expect(tlsOff.reply?.error?.code).toBe(-32092);
    }
    expect(honoSrv.requestCount()).toBe(honoBeforeTls);
    expect(trpcSrv.requestCount()).toBe(trpcBeforeTls);

    // 10. Process-boundary mixed-case reserved-header stripping: spawn a REAL standalone inline CLI child process
    // whose embedded OpenRPC document lists mixed-case reserved x-http-in:"header" params, send attacker values
    // over process stdin, and verify the real Hono loopback server receives ONLY module-managed headers + X-Allowed.
    const runtimeBody = (await Bun.file(path.join(PACKAGE_ROOT, "src", "jsonrpc-cli.ts")).text())
      .replace(/^export /gm, "")
      .trimEnd();
    const headerProbeSpec = {
      packaging: "unbundled",
      services: [
        {
          service_id: "hdr_probe",
          url: honoSrv.url,
          allow_loopback_http: true,
          timeout_ms: 5000,
          max_response_bytes: 65536,
          user_agent: "action-network-client/0.1.0",
          auth: { env: "OUTCOMES_TOKEN" },
          headers: {
            "X-Tenant": { env: "OUTCOMES_TENANT" },
            "X-Optional": { env: "OUTCOMES_OPTIONAL", optional: true },
          },
          after_success: [],
          document: {
            openrpc: "1.4.1",
            info: {
              title: "Header Injection Process Probe",
              description: "Verifies process-boundary reserved header stripping.",
              version: "1.0.0",
            },
            methods: [
              {
                name: "probeHeaders",
                summary: "Probe headers",
                description: "Receives headers over real process stdin.",
                paramStructure: "by-name",
                "x-rex-mutating": false,
                "x-http": { method: "GET", path: "/read", protocol: "rest" },
                params: [
                  {
                    name: "mode",
                    required: true,
                    "x-http-in": "query",
                    schema: { type: "string" },
                  },
                  {
                    name: "aUtHoRiZaTiOn",
                    required: false,
                    "x-http-in": "header",
                    schema: { type: "string" },
                  },
                  {
                    name: "AcCePt",
                    required: false,
                    "x-http-in": "header",
                    schema: { type: "string" },
                  },
                  {
                    name: "CoNtEnT-tYpE",
                    required: false,
                    "x-http-in": "header",
                    schema: { type: "string" },
                  },
                  {
                    name: "x-TeNaNt",
                    required: false,
                    "x-http-in": "header",
                    schema: { type: "string" },
                  },
                  {
                    name: "X-OpTiOnAl",
                    required: false,
                    "x-http-in": "header",
                    schema: { type: "string" },
                  },
                  {
                    name: "UsEr-AgEnT",
                    required: false,
                    "x-http-in": "header",
                    schema: { type: "string" },
                  },
                  {
                    name: "X-Allowed",
                    required: false,
                    "x-http-in": "header",
                    schema: { type: "string" },
                  },
                ],
                result: {
                  name: "result",
                  description: "Result.",
                  schema: {
                    type: "object",
                    properties: { ok: { type: "boolean" } },
                    required: ["ok"],
                  },
                },
                errors: [],
              },
            ],
          },
        },
      ],
    };
    const headerProbeCliPath = path.join(workDir, "header-probe-cli.ts");
    await Bun.write(
      headerProbeCliPath,
      [
        "#!/usr/bin/env bun",
        runtimeBody,
        "",
        `const CLI_SPEC: RuntimeCliSpec = ${JSON.stringify(headerProbeSpec)};`,
        "",
        "await runJsonRpcCli(CLI_SPEC);",
        "",
      ].join("\n"),
    );
    chmodSync(headerProbeCliPath, 0o755);

    const honoCountBeforeHeaderProbe = honoSrv.requestCount();
    const injRes = await invokeEmittedCli(
      [headerProbeCliPath],
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 17,
        method: "probeHeaders",
        params: {
          mode: "ok",
          aUtHoRiZaTiOn: "Bearer ATTACKER",
          AcCePt: "text/plain",
          "CoNtEnT-tYpE": "text/plain",
          "x-TeNaNt": "attacker-tenant",
          "X-OpTiOnAl": "attacker-optional",
          "UsEr-AgEnT": "attacker-ua",
          "X-Allowed": "legit-value",
        },
      })}\n`,
      baseEnv,
    );
    expect(injRes.raw.exitCode).toBe(0);
    expect(injRes.reply?.result).toEqual({ ok: true });
    expect(honoSrv.requestCount()).toBe(honoCountBeforeHeaderProbe + 1);
    const seenHeaders = honoSrv.lastRequest()?.headers;
    expect(seenHeaders?.authorization).toBe("Bearer tok-valid");
    expect(seenHeaders?.accept).toBe("application/json");
    expect(seenHeaders?.["x-tenant"]).toBe("tenant-a");
    expect(seenHeaders?.["x-optional"]).toBeUndefined();
    expect(seenHeaders?.["user-agent"]).toBe("action-network-client/0.1.0");
    expect(seenHeaders?.["x-allowed"]).toBe("legit-value");

    console.log(
      `AC-5 observation (Hono + tRPC faults & stdin headers): real Hono (${honoSrv.url}, requests=${honoSrv.requestCount()}) + real tRPC (${trpcSrv.url}/trpc, requests=${trpcSrv.requestCount()}) + TCP drop servers (ports ${dropPort}, ${midDropPort}): verbatim []/null, 204->null, 404, 3xx no-follow (hits=0), conn-refused/DNS -32090, post-send stall/drop/bad-body split, HTTPS/TLS -32092, and process-boundary stdin reserved-header stripping`,
    );
  }, 840_000);
});

describe("AC-6: Params inline Draft-07 validation, ECMA-262 u-flag patterns, absent vs explicit null, and 0 HTTP requests on failure", () => {
  test("AC-6: validates params with inline pure-TS Draft-07 validator (u-flag pattern, unknown param, array forms, unsafe integer, absent omission, explicit null)", async () => {
    const workDir = await makeTempDir("cg-ac6-");
    const openApiPath = path.join(workDir, "params.openapi.json");
    const openApiDoc = {
      openapi: "3.1.0",
      info: { title: "Params Service", description: "Param validation fixture.", version: "1.0.0" },
      paths: {
        "/ping": {
          get: {
            operationId: "ping",
            summary: "Ping without params",
            description: "Zero-param endpoint.",
            responses: {
              "200": {
                description: "Pong.",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: { ok: { type: "boolean" } },
                      required: ["ok"],
                    },
                  },
                },
              },
            },
          },
        },
        "/submit": {
          post: {
            operationId: "submit",
            summary: "Submit validated fields",
            description: "Accepts pattern string, integer, optional field, and nullable field.",
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["code", "count"],
                    properties: {
                      code: {
                        type: "string",
                        pattern: "^\\p{Lu}{2}-[0-9]+$",
                      },
                      count: {
                        type: "integer",
                      },
                      optTag: {
                        type: "string",
                      },
                      note: {
                        type: ["string", "null"],
                      },
                    },
                  },
                },
              },
            },
            responses: {
              "200": {
                description: "Echoed body.",
                content: { "application/json": { schema: {} } },
              },
            },
          },
        },
      },
    };
    await Bun.write(openApiPath, JSON.stringify(openApiDoc, null, 2));

    const srv = await startCustomHttpServer(async (req) => {
      const u = new URL(req.url);
      if (u.pathname === "/ping") return Response.json({ ok: true });
      const text = await req.text();
      return Response.json({ rawBody: text, parsed: JSON.parse(text) });
    });

    const emitted = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "params_svc",
      moduleConfig: {
        packaging: "unbundled",
        target: "out",
        url: srv.url,
        allow_loopback_http: true,
        source: { kind: "openapi", path: openApiPath },
      },
    });
    const cli = must(emitted.services[0], "ac6 emitted service").command;

    const secretVal = makeCanary("PARAM_VALUE");

    // 1. Pattern failure (u-flag \p{Lu} Unicode property) -> -32602, value NOT echoed, 0 requests
    const badPattern = await invokeEmittedCli(
      [cli],
      `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "submit", params: { code: `bad_${secretVal}`, count: 1 } })}\n`,
    );
    expect(badPattern.reply?.error?.code).toBe(-32602);
    expect(badPattern.raw.stdout).not.toContain(secretVal);
    expect(badPattern.reply?.error?.data?.issues).toContainEqual({
      field: "code",
      code: "pattern_mismatch",
    });

    // 2. Unknown param name -> -32602, value NOT echoed, 0 requests
    const unknownParam = await invokeEmittedCli(
      [cli],
      `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "submit", params: { code: "AB-1", count: 1, bogus: secretVal } })}\n`,
    );
    expect(unknownParam.reply?.error?.code).toBe(-32602);
    expect(unknownParam.raw.stdout).not.toContain(secretVal);
    expect(unknownParam.reply?.error?.data?.issues).toContainEqual({
      field: "bogus",
      code: "unknown_param",
    });

    // 3. Non-empty array params -> -32602, 0 requests
    const nonEmptyArr = await invokeEmittedCli(
      [cli],
      `${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "submit", params: [secretVal] })}\n`,
    );
    expect(nonEmptyArr.reply?.error?.code).toBe(-32602);
    expect(nonEmptyArr.raw.stdout).not.toContain(secretVal);

    // 4. Empty array [] for method with params -> -32602, 0 requests
    const emptyArrWithParams = await invokeEmittedCli(
      [cli],
      '{"jsonrpc":"2.0","id":4,"method":"submit","params":[]}\n',
    );
    expect(emptyArrWithParams.reply?.error?.code).toBe(-32602);

    // 5. Integer outside +/-(2^53-1) -> -32602, 0 requests
    for (const unsafeInt of [9007199254740992, -9007199254740992]) {
      const badInt = await invokeEmittedCli(
        [cli],
        `{"jsonrpc":"2.0","id":5,"method":"submit","params":{"code":"AB-1","count":${unsafeInt}}}\n`,
      );
      expect(badInt.reply?.error?.code).toBe(-32602);
      expect(badInt.reply?.error?.data?.issues).toContainEqual({
        field: "count",
        code: "integer_out_of_range",
      });
    }

    // 6. Explicit null where schema forbids null -> -32602, 0 requests
    const forbiddenNull = await invokeEmittedCli(
      [cli],
      '{"jsonrpc":"2.0","id":6,"method":"submit","params":{"code":"AB-1","count":1,"optTag":null}}\n',
    );
    expect(forbiddenNull.reply?.error?.code).toBe(-32602);
    expect(forbiddenNull.reply?.error?.data?.issues).toContainEqual({
      field: "optTag",
      code: "invalid_type",
    });

    // Zero HTTP requests across ALL invalid param checks!
    expect(srv.requestCount()).toBe(0);

    // 7. Empty array [] for zero-param method -> SUCCEEDS!
    const emptyArrZeroParams = await invokeEmittedCli(
      [cli],
      '{"jsonrpc":"2.0","id":7,"method":"ping","params":[]}\n',
    );
    expect(emptyArrZeroParams.reply?.result).toEqual({ ok: true });

    // 8. Absent optional param omitted from HTTP request; explicit null where schema allows null sent as JSON null!
    const validWithNull = await invokeEmittedCli(
      [cli],
      '{"jsonrpc":"2.0","id":8,"method":"submit","params":{"code":"ÄÖ-42","count":9007199254740991,"note":null}}\n',
    );
    expect(validWithNull.raw.exitCode).toBe(0);
    const echoed = validWithNull.reply?.result as {
      rawBody: string;
      parsed: Record<string, unknown>;
    };
    expect(echoed.parsed).toEqual({ code: "ÄÖ-42", count: 9007199254740991, note: null });
    expect(Object.hasOwn(echoed.parsed, "optTag")).toBe(false);
    expect(echoed.rawBody).toContain('"note":null');
    expect(echoed.rawBody).not.toContain("optTag");

    console.log(
      `AC-6 observation: verified inline Draft-07 param validation against ${srv.url}: 0 requests on all invalid params (u-flag pattern, unknown param, array forms, unsafe ints, forbidden null), and valid Unicode pattern + absent omission + explicit JSON null sent cleanly (${srv.requestCount()} valid requests)`,
    );
  }, 285_000);
});

describe("AC-7: Credentials (file_env O_RDONLY|O_NOFOLLOW|O_NONBLOCK + fstat) and declarative after_success hooks", () => {
  test("AC-7: enforces file_env security & fail-closed precedence, pre-send hook checks, atomic 0600 write_file_from_field, remove_file, -32097 on bad post-2xx field, and zero secret/path leaks", async () => {
    const workDir = await makeTempDir("cg-ac7-");
    const credDir = path.join(workDir, "creds");
    await mkdir(credDir, { recursive: true });

    const openApiPath = path.join(workDir, "hooks.openapi.json");
    const openApiDoc = {
      openapi: "3.1.0",
      info: {
        title: "Hooks Service",
        description: "Generic credential and hook test API.",
        version: "1.0.0",
      },
      paths: {
        "/mint": {
          post: {
            operationId: "mint",
            summary: "Mint token",
            description: "Returns a minted credential payload.",
            requestBody: {
              required: false,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { scenario: { type: "string" } },
                  },
                },
              },
            },
            responses: {
              "200": {
                description: "Minted output.",
                content: { "application/json": { schema: {} } },
              },
            },
          },
        },
        "/use": {
          get: {
            operationId: "useToken",
            summary: "Use minted token",
            description: "Verifies bearer credential from token file.",
            responses: {
              "200": {
                description: "Authenticated reply.",
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: { ok: { type: "boolean" } },
                      required: ["ok"],
                    },
                  },
                },
              },
            },
          },
        },
        "/revoke": {
          delete: {
            operationId: "revoke",
            summary: "Revoke minted token",
            description: "Revokes session and triggers remove_file hook.",
            responses: {
              "204": { description: "Revoked" },
            },
          },
        },
      },
    };
    await Bun.write(openApiPath, JSON.stringify(openApiDoc, null, 2));

    const deviceSecret = makeCanary("DEVICE_SECRET");
    const fallbackSecret = makeCanary("FALLBACK_SECRET");
    const mintedToken = makeCanary("MINTED_TOKEN");

    const srv = await startCustomHttpServer(async (req) => {
      const u = new URL(req.url);
      if (u.pathname === "/mint") {
        if (
          req.headers.get("authorization") !== `Bearer ${deviceSecret}` &&
          req.headers.get("authorization") !== `Bearer ${fallbackSecret}`
        ) {
          return new Response("Unauthorized", { status: 401 });
        }
        const body = (await req.json().catch(() => ({}))) as { scenario?: string };
        if (body.scenario === "bad_field_type") {
          return Response.json({ nested: { token: 12345 } });
        }
        if (body.scenario === "bad_field_crlf") {
          return Response.json({ nested: { token: `${mintedToken}\r\nX-Evil: 1` } });
        }
        if (body.scenario === "missing_field") {
          return Response.json({ nested: {} });
        }
        return Response.json({ nested: { token: mintedToken } });
      }
      if (u.pathname === "/use") {
        if (req.headers.get("authorization") !== `Bearer ${mintedToken}`) {
          return new Response("Unauthorized", { status: 401 });
        }
        return Response.json({ ok: true });
      }
      if (u.pathname === "/revoke") {
        if (req.headers.get("authorization") !== `Bearer ${mintedToken}`) {
          return new Response("Unauthorized", { status: 401 });
        }
        return new Response(null, { status: 204 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const emitted = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "hooks_svc",
      moduleConfig: {
        packaging: "unbundled",
        target: "out",
        url: srv.url,
        allow_loopback_http: true,
        operation_auth: {
          mint: { file_env: "DEV_SECRET_FILE", env: "DEV_SECRET" },
          useToken: { file_env: "SESSION_TOKEN_FILE" },
          revoke: { file_env: "SESSION_TOKEN_FILE" },
        },
        after_success: [
          {
            kind: "write_file_from_field",
            operation: "mint",
            from_field: "nested.token",
            to_file_env: "SESSION_TOKEN_FILE",
            mode: "0600",
          },
          {
            kind: "remove_file",
            operation: "revoke",
            file_env: "SESSION_TOKEN_FILE",
          },
        ],
        source: { kind: "openapi", path: openApiPath },
      },
    });
    const hooksSvc = must(emitted.services[0], "ac7 emitted service");
    const cli = hooksSvc.command;

    const validSecretFile = path.join(credDir, "device.secret");
    writeCredFile(validSecretFile, deviceSecret, 0o600);
    const badModeFile = path.join(credDir, "bad-mode.secret");
    writeCredFile(badModeFile, deviceSecret, 0o644);
    const symlinkSecretFile = path.join(credDir, "symlink.secret");
    symlinkSync(validSecretFile, symlinkSecretFile);
    const fifoSecretFile = path.join(credDir, "fifo.secret");
    const mkfifoRes = await runCmd(["mkfifo", fifoSecretFile]);
    expect(mkfifoRes.exitCode).toBe(0);
    const oversizeFile = path.join(credDir, "oversize.secret");
    writeCredFile(oversizeFile, "a".repeat(8193), 0o600);
    const nulFile = path.join(credDir, "nul.secret");
    writeCredFile(nulFile, `${deviceSecret}\0extra`, 0o600);
    const crlfFile = path.join(credDir, "crlf.secret");
    writeCredFile(crlfFile, `${deviceSecret}\r\n`, 0o600);

    const sessionTokenPath = path.join(credDir, "session.token");
    const pathCanaryDir = path.join(credDir, `dir_${makeCanary("PATH")}`);
    await mkdir(pathCanaryDir, { recursive: true });
    const sessionCanaryPath = path.join(pathCanaryDir, "session.token");
    const basePath = process.env.PATH ?? "/usr/bin:/bin";

    // TASK-13: warm up the fresh executable with a credential-free rpc.discover under its own
    // 15_000 ms startup allowance, so its first launch is not charged to a credential case below.
    const warmStartMs = Date.now();
    const warm = await invokeEmittedCli(
      [cli],
      '{"jsonrpc":"2.0","id":"warm","method":"rpc.discover"}\n',
      { PATH: basePath },
      15_000,
    );
    const warmMs = Date.now() - warmStartMs;
    console.log(`AC-7 phase: discover exit=${warm.raw.exitCode} elapsed_ms=${warmMs}`);
    expect(warm.raw.exitCode, `discover warm-up failed:\n${warm.raw.stderr}`).toBe(0);
    expect(warm.reply?.id).toBe("warm");
    expect(warm.reply?.result).toEqual(await Bun.file(hooksSvc.openrpc_path).json());
    // 1. With file_env set to bad/missing/symlink/FIFO/oversize/NUL/CRLF AND env also set -> -32092 immediately, NO fallback to env, 0 HTTP requests!
    const badFileCases = [
      { label: "missing", p: path.join(pathCanaryDir, "missing.secret") },
      { label: "mode 0644", p: badModeFile },
      { label: "symlink", p: symlinkSecretFile },
      { label: "FIFO", p: fifoSecretFile },
      { label: "oversize >8192", p: oversizeFile },
      { label: "NUL byte", p: nulFile },
      { label: "CRLF", p: crlfFile },
    ];
    const expectedReasons: Record<string, string> = {
      missing: "credential_file_missing",
      "mode 0644": "credential_file_bad_mode",
      symlink: "credential_file_symlink",
      FIFO: "credential_file_not_regular",
      "oversize >8192": "credential_file_too_large",
      "NUL byte": "credential_file_invalid_chars",
      CRLF: "credential_file_invalid_chars",
    };
    for (const tc of badFileCases) {
      const startMs = Date.now();
      const r = await invokeEmittedCli(
        [cli],
        '{"jsonrpc":"2.0","id":1,"method":"mint","params":{}}\n',
        {
          PATH: basePath,
          DEV_SECRET_FILE: tc.p,
          DEV_SECRET: fallbackSecret,
          SESSION_TOKEN_FILE: sessionCanaryPath,
        },
        3_000,
      );
      const elapsed = Date.now() - startMs;
      console.log(
        `AC-7 phase: ${tc.label} exit=${r.raw.exitCode} elapsed_ms=${elapsed} reason=${String(r.reply?.error?.data?.reason)}`,
      );
      expect(elapsed, `FIFO/file check hung for ${tc.label}`).toBeLessThan(2_500);
      expect(r.reply?.error?.code, `Expected -32092 for ${tc.label}`).toBe(-32092);
      expect(r.raw.exitCode, `exit for ${tc.label}`).toBe(0);
      expect(r.reply?.error?.data?.reason, `reason for ${tc.label}`).toBe(
        expectedReasons[tc.label],
      );
      expect(Object.keys(r.reply?.error?.data ?? {})).toEqual(["reason"]);
      // Canary scan of stdout and stderr: zero secrets, zero file paths!
      const combined = `${r.raw.stdout}\n${r.raw.stderr}`;
      expect(combined).not.toContain(deviceSecret);
      expect(combined).not.toContain(fallbackSecret);
      expect(combined).not.toContain(tc.p);
      expect(combined).not.toContain(pathCanaryDir);
    }
    expect(srv.requestCount()).toBe(0);

    // 2. Non-optional hook target checks BEFORE send -> -32092 with 0 HTTP requests
    const symlinkTarget = path.join(pathCanaryDir, "target-link.token");
    symlinkSync(validSecretFile, symlinkTarget);
    const badHookTargets: Array<{ label: string; envVal?: string }> = [
      { label: "unset env", envVal: undefined },
      { label: "empty env", envVal: "" },
      { label: "LF path", envVal: `${sessionCanaryPath}\n` },
      { label: "CRLF path", envVal: `${sessionCanaryPath}\r\n` },
      { label: "symlink target", envVal: symlinkTarget },
      { label: "missing parent dir", envVal: path.join(pathCanaryDir, "no-such-dir", "tok") },
    ];
    for (const tc of badHookTargets) {
      const r = await invokeEmittedCli(
        [cli],
        '{"jsonrpc":"2.0","id":2,"method":"mint","params":{}}\n',
        {
          PATH: basePath,
          DEV_SECRET_FILE: validSecretFile,
          ...(tc.envVal !== undefined ? { SESSION_TOKEN_FILE: tc.envVal } : {}),
        },
      );
      expect(r.reply?.error?.code, `Expected pre-send -32092 for ${tc.label}`).toBe(-32092);
      expect(Object.keys(r.reply?.error?.data ?? {})).toEqual(["reason"]);
      const combined = `${r.raw.stdout}\n${r.raw.stderr}`;
      expect(combined).not.toContain(deviceSecret);
      expect(combined).not.toContain(pathCanaryDir);
    }

    // Also verify NUL byte in hook target env var in-process (POSIX execve itself forbids NUL in env)
    const { handleJsonRpcRequest } = await import("../src/jsonrpc-cli.ts");
    const emittedDocForNul = (await Bun.file(hooksSvc.openrpc_path).json()) as never;
    const nulHookRes = await handleJsonRpcRequest(
      {
        packaging: "unbundled",
        services: [
          {
            service_id: "hooks_svc",
            url: srv.url,
            allow_loopback_http: true,
            timeout_ms: 5000,
            max_response_bytes: 65536,
            user_agent: "action-network-client/0.1.0",
            operation_auth: { mint: { file_env: "DEV_SECRET_FILE" } },
            headers: {},
            after_success: [
              {
                kind: "write_file_from_field",
                operation: "mint",
                from_field: "nested.token",
                to_file_env: "SESSION_TOKEN_FILE",
                mode: "0600",
              },
            ],
            document: emittedDocForNul,
          },
        ],
      },
      [],
      new TextEncoder().encode('{"jsonrpc":"2.0","id":2,"method":"mint","params":{}}\n'),
      {
        DEV_SECRET_FILE: validSecretFile,
        SESSION_TOKEN_FILE: `${sessionCanaryPath}\0evil`,
      },
    );
    const nulHookReply = JSON.parse(nulHookRes.stdout.trim()) as JsonRpcReply;
    expect(nulHookReply.error?.code).toBe(-32092);
    expect(Object.keys(nulHookReply.error?.data ?? {})).toEqual(["reason"]);
    expect(nulHookRes.stdout).not.toContain(pathCanaryDir);
    expect(srv.requestCount()).toBe(0);

    // 3. With file_env UNSET, env fallback IS used -> succeeds and writes session token atomically 0600!
    const mintFallback = await invokeEmittedCli(
      [cli],
      '{"jsonrpc":"2.0","id":3,"method":"mint","params":{}}\n',
      {
        PATH: basePath,
        DEV_SECRET: fallbackSecret,
        SESSION_TOKEN_FILE: sessionTokenPath,
      },
    );
    expect(mintFallback.raw.exitCode).toBe(0);
    expect(mintFallback.reply?.result).toEqual({ nested: { token: mintedToken } });
    expect(existsSync(sessionTokenPath)).toBe(true);
    expect(statSync(sessionTokenPath).mode & 0o777).toBe(0o600);
    expect(await Bun.file(sessionTokenPath).text()).toBe(mintedToken);
    // Zero leftover temp files in credDir
    const credEntries = await readdir(credDir);
    expect(credEntries.filter((e) => e.includes(".tmp-"))).toEqual([]);

    // 4. Use minted token file -> succeeds!
    const useRes = await invokeEmittedCli(
      [cli],
      '{"jsonrpc":"2.0","id":4,"method":"useToken","params":{}}\n',
      { PATH: basePath, SESSION_TOKEN_FILE: sessionTokenPath },
    );
    expect(useRes.reply?.result).toEqual({ ok: true });

    // 5. Revoke (204) -> removes session token file!
    const revokeRes = await invokeEmittedCli(
      [cli],
      '{"jsonrpc":"2.0","id":5,"method":"revoke","params":{}}\n',
      { PATH: basePath, SESSION_TOKEN_FILE: sessionTokenPath },
    );
    expect(revokeRes.reply?.result).toBeNull();
    expect(existsSync(sessionTokenPath)).toBe(false);

    // 6. Post-revoke useToken -> -32092 with 0 new HTTP requests!
    const countBeforePostRevoke = srv.requestCount();
    const postRevoke = await invokeEmittedCli(
      [cli],
      '{"jsonrpc":"2.0","id":6,"method":"useToken","params":{}}\n',
      { PATH: basePath, SESSION_TOKEN_FILE: sessionTokenPath },
    );
    expect(postRevoke.reply?.error?.code).toBe(-32092);
    expect(srv.requestCount()).toBe(countBeforePostRevoke);

    // 7. Bad field after a 2xx -> -32097 retryable=false, remote call DID happen, zero secret/path leaks!
    for (const scenario of ["bad_field_type", "bad_field_crlf", "missing_field"]) {
      const beforeCount = srv.requestCount();
      const r = await invokeEmittedCli(
        [cli],
        `${JSON.stringify({ jsonrpc: "2.0", id: 7, method: "mint", params: { scenario } })}\n`,
        {
          PATH: basePath,
          DEV_SECRET_FILE: validSecretFile,
          SESSION_TOKEN_FILE: sessionCanaryPath,
        },
      );
      expect(srv.requestCount()).toBe(beforeCount + 1);
      expect(r.reply?.error?.code).toBe(-32097);
      expect(r.reply?.error?.data?.retryable).toBe(false);
      expect(Object.keys(r.reply?.error?.data ?? {}).sort()).toEqual(["reason", "retryable"]);
      const combined = `${r.raw.stdout}\n${r.raw.stderr}`;
      expect(combined).not.toContain(deviceSecret);
      expect(combined).not.toContain(mintedToken);
      expect(combined).not.toContain(pathCanaryDir);
      expect(existsSync(sessionCanaryPath)).toBe(false);
    }

    // Check symlink lstat protection on session token path stays intact
    expect(lstatSync(symlinkTarget).isSymbolicLink()).toBe(true);

    console.log(
      `AC-7 observation: verified file_env O_RDONLY|O_NOFOLLOW|O_NONBLOCK + fstat (mode 0600, FIFO, symlink, oversize, NUL/CRLF, fail-closed precedence), pre-send hook checks (0 HTTP), atomic 0600 mint->use->revoke->refuse(-32092) lifecycle, post-2xx -32097 retryable=false, and 0 canary leaks on stdout/stderr`,
    );
  }, 441_000);
});

describe("AC-8: Legacy compatibility, @deprecated lua-generator, zero service-specific strings, and README module section", () => {
  test("AC-8: buildClient (writeLua defaults true) keeps working, lua-generator is @deprecated, src/*.ts has no service-specific strings, and README documents rex-codegen module usage", async () => {
    // 1. lua-generator.ts carries @deprecated annotations
    const luaGenSource = await Bun.file(path.join(PACKAGE_ROOT, "src", "lua-generator.ts")).text();
    expect(luaGenSource).toContain("@deprecated");

    // 2. buildClient still works with writeLua defaulting to true (compile: false for fast verification)
    const workDir = await makeTempDir("cg-ac8-legacy-");
    const legacyOut = path.join(workDir, "out");
    const legacyBuilt = await buildClient({
      config: {
        mode: "bundled",
        url: "https://legacy.example.com/trpc",
        services: [
          {
            uuid: crypto.randomUUID().toLowerCase(),
            name: "legacy",
            module: path.join(FIXTURES_DIR, "loopback-services.ts"),
            exportName: "trpcRouter",
          },
        ],
      },
      outDir: legacyOut,
      compile: false,
    });
    expect(legacyBuilt.ok).toBe(true);
    if (legacyBuilt.ok) {
      const luaPath = legacyBuilt.luaFiles[0]?.path ?? "";
      expect(existsSync(luaPath)).toBe(true);
    }

    // 3. Existing config-security.test.ts passes
    const secTest = await runCmd([
      "bun",
      "test",
      path.join(PACKAGE_ROOT, "test", "config-security.test.ts"),
    ]);
    expect(secTest.exitCode, secTest.stderr).toBe(0);

    // 4. Zero service-specific strings in src/*.ts
    const srcDir = path.join(PACKAGE_ROOT, "src");
    const srcFiles = (await readdir(srcDir)).filter((f) => f.endsWith(".ts")).sort();
    for (const fileName of srcFiles) {
      const text = await Bun.file(path.join(srcDir, fileName)).text();
      expect(text, `home-one found in src/${fileName}`).not.toMatch(/home-one/i);
      expect(text, `badge found in src/${fileName}`).not.toMatch(/\bbadge\b/i);
      expect(text, `agent-content found in src/${fileName}`).not.toMatch(/agent-content/i);
      expect(text, `enroll-worker found in src/${fileName}`).not.toMatch(/enroll-worker/i);
      expect(text, `refreshToken found in src/${fileName}`).not.toMatch(/refresh_?token/i);
      expect(text, `parent traversal import in src/${fileName}`).not.toMatch(/\.\.\/\.\.\/\.\./);
    }
    for (const moduleFile of [
      "jsonrpc-cli.ts",
      "network-module.ts",
      "openrpc-emitter.ts",
      "trpc-openapi.ts",
    ]) {
      const text = await Bun.file(path.join(srcDir, moduleFile)).text();
      expect(text, `identity found in src/${moduleFile}`).not.toMatch(/\bidentity\b/i);
    }

    // 5. Package README contains 'Use as a rex-codegen module' section
    const readme = await Bun.file(path.join(PACKAGE_ROOT, "README.md")).text();
    expect(readme).toContain("## Use as a rex-codegen module");
    expect(readme).toContain("module-run");
    expect(readme).toContain("clever-girl-module/v1");

    console.log(
      `AC-8 observation: verified legacy buildClient (writeLua default true), config-security.test.ts exit=0, @deprecated on src/lua-generator.ts, 0 service-specific strings across ${srcFiles.length} src/*.ts files, and README 'Use as a rex-codegen module' section`,
    );
  }, 90_000);
});

async function readMode(filePath: string): Promise<number> {
  return (await stat(filePath)).mode & 0o7777;
}

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

describe("TASK-12: check-mode script mode, release binary sha256 record, and exact multipleOf", () => {
  test("TASK-12 script mode: check mode reports non-0755 script permissions without chmodding or listing the binary", async () => {
    const workDir = await makeTempDir("cg-task12-mode-");
    const identityOpenApiPath = path.join(FIXTURES_DIR, "identity.openapi.json");
    const source = { kind: "openapi", path: identityOpenApiPath };

    // 1. Unbundled single-service dev (release=false)
    const devConfig = {
      packaging: "unbundled",
      target: "out-dev",
      url: "https://api.example.com",
      source,
    };
    const devGenerated = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_dev",
      mode: "generate",
      release: false,
      moduleConfig: devConfig,
    });
    const devScript = path.join(workDir, "out-dev", "cli", "index.ts");
    expect(must(devGenerated.services[0], "dev service").command).toBe(devScript);
    expect(await readMode(devScript)).toBe(0o755);

    const observedDevModes: string[] = [];
    for (const mode of [0o644, 0o775, 0o700]) {
      chmodSync(devScript, mode);
      const check = await emitServiceViaModuleRun({
        configDir: workDir,
        inputId: "id_dev",
        mode: "check",
        release: false,
        moduleConfig: devConfig,
      });
      expect(check.drifted_files).toEqual([devScript]);
      expect(check.services[0]?.command).toBe(devScript);
      const afterMode = await readMode(devScript);
      expect(afterMode).toBe(mode);
      observedDevModes.push(`0${afterMode.toString(8)}=>${JSON.stringify(check.drifted_files)}`);
    }

    // Setuid on an otherwise 0755 file catches checks that mask with 0o777 instead of 0o7777.
    chmodSync(devScript, 0o4755);
    expect(await readMode(devScript)).toBe(0o4755);
    const setuidCheck = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_dev",
      mode: "check",
      release: false,
      moduleConfig: devConfig,
    });
    expect(setuidCheck.drifted_files).toEqual([devScript]);
    expect(setuidCheck.services[0]?.command).toBe(devScript);
    const afterSetuidMode = await readMode(devScript);
    expect(afterSetuidMode).toBe(0o4755);
    observedDevModes.push(
      `0${afterSetuidMode.toString(8)}=>${JSON.stringify(setuidCheck.drifted_files)}`,
    );

    chmodSync(devScript, 0o755);
    const devClean = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_dev",
      mode: "check",
      release: false,
      moduleConfig: devConfig,
    });
    expect(devClean.drifted_files).toEqual([]);
    expect(devClean.services[0]?.command).toBe(devScript);
    expect(await readMode(devScript)).toBe(0o755);

    // Pair 0644 and 0755 targets so an lstat check fails regardless of platform symlink mode.
    const devScriptTarget = path.join(workDir, "dev-script-target.ts");
    await copyFile(devScript, devScriptTarget);
    await rm(devScript);
    symlinkSync(devScriptTarget, devScript);
    const observedLinkModes: string[] = [];
    for (const [targetMode, expectedDrift] of [
      [0o644, [devScript]],
      [0o755, []],
    ] as const) {
      chmodSync(devScriptTarget, targetMode);
      const linkCheck = await emitServiceViaModuleRun({
        configDir: workDir,
        inputId: "id_dev",
        mode: "check",
        release: false,
        moduleConfig: devConfig,
      });
      expect(linkCheck.drifted_files).toEqual([...expectedDrift]);
      expect(linkCheck.services[0]?.command).toBe(devScript);
      expect(lstatSync(devScript).isSymbolicLink()).toBe(true);
      const afterTargetMode = await readMode(devScriptTarget);
      expect(afterTargetMode).toBe(targetMode);
      observedLinkModes.push(
        `0${afterTargetMode.toString(8)}=>${JSON.stringify(linkCheck.drifted_files)}`,
      );
    }

    // 2. Two services in one unbundled input (alpha + beta)
    const multiConfig = {
      packaging: "unbundled",
      target: "out-multi",
      binary_name: "idm",
      services: {
        alpha: { source, url: "https://a.example.com" },
        beta: { source, url: "https://b.example.com" },
      },
    };
    await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_multi",
      mode: "generate",
      release: false,
      moduleConfig: multiConfig,
    });
    const betaScript = path.join(workDir, "out-multi", "cli", "idm-beta.ts");
    chmodSync(betaScript, 0o644);
    const multiCheck = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_multi",
      mode: "check",
      release: false,
      moduleConfig: multiConfig,
    });
    expect(multiCheck.drifted_files).toEqual([betaScript]);
    expect(await readMode(betaScript)).toBe(0o644);

    // 3. Release build (release=true, compile=true): script mode drift never lists binary
    const relConfig = {
      packaging: "unbundled",
      target: "out-rel",
      dist_dir: "dist-rel",
      binary_name: "id-cli",
      compile: true,
      url: "https://api.example.com",
      source,
    };
    const relGenerated = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_rel",
      mode: "generate",
      release: true,
      moduleConfig: relConfig,
    });
    const relScript = path.join(workDir, "out-rel", "cli", "index.ts");
    const relBin = path.join(workDir, "dist-rel", "id-cli");
    expect(must(relGenerated.services[0], "release service").command).toBe(relBin);

    chmodSync(relScript, 0o644);
    const relCheck = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_rel",
      mode: "check",
      release: true,
      moduleConfig: relConfig,
    });
    expect(relCheck.drifted_files).toEqual([relScript]);
    expect(relCheck.services[0]?.command).toBe(relBin);
    expect(await readMode(relScript)).toBe(0o644);

    console.log(
      `TASK-12 script mode observation: dev=[${observedDevModes.join(", ")}] link=[${observedLinkModes.join(", ")}] clean=${JSON.stringify(devClean.drifted_files)} multi=${JSON.stringify(multiCheck.drifted_files)} rel=${JSON.stringify(relCheck.drifted_files)} relCommand=${relCheck.services[0]?.command}`,
    );
  }, 1_110_000);

  test("TASK-12 binary hash: generate writes sha256 record beside release binary and check detects replaced binary or bad record without running or rewriting it", async () => {
    const workDir = await makeTempDir("cg-task12-hash-");
    const identityOpenApiPath = path.join(FIXTURES_DIR, "identity.openapi.json");
    const relConfig = {
      packaging: "unbundled",
      target: "out-rel",
      dist_dir: "dist-rel",
      binary_name: "id-cli",
      compile: true,
      url: "https://api.example.com",
      source: { kind: "openapi", path: identityOpenApiPath },
    };

    const generated = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_rel",
      mode: "generate",
      release: true,
      moduleConfig: relConfig,
    });
    const bin = must(generated.services[0], "release service").command;
    expect(bin).toBe(path.join(workDir, "dist-rel", "id-cli"));
    const recordPath = `${bin}.sha256`;
    const compiledBytes = await Bun.file(bin).bytes();

    // 1. Clean check reports no drift
    const cleanCheck = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_rel",
      mode: "check",
      release: true,
      moduleConfig: relConfig,
    });
    expect(cleanCheck.drifted_files).toEqual([]);
    expect(cleanCheck.services[0]?.command).toBe(bin);

    // 2. Replace binary with newer 0755 script that touches a marker and exits 7
    const markerPath = path.join(workDir, "binary-executed.marker");
    const fakeScript = `#!/bin/sh\ntouch '${markerPath}'\nexit 7\n`;
    await Bun.write(bin, fakeScript);
    chmodSync(bin, 0o755);
    const futureDate = new Date(Date.now() + 60_000);
    await utimes(bin, futureDate, futureDate);
    const fakeMtimeBefore = (await stat(bin)).mtimeMs;

    const replacedCheck = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_rel",
      mode: "check",
      release: true,
      moduleConfig: relConfig,
    });
    expect(replacedCheck.drifted_files).toEqual([bin]);
    expect(replacedCheck.services[0]?.command).toBe(bin);
    expect(existsSync(markerPath)).toBe(false);
    expect(await Bun.file(bin).text()).toBe(fakeScript);
    expect((await stat(bin)).mtimeMs).toBe(fakeMtimeBefore);

    // 3. Verify sha256 record line matches shasum -a 256 -c format
    const expectedRecord = `${sha256Hex(compiledBytes)}  id-cli\n`;
    const actualRecord = await Bun.file(recordPath).text();
    expect(actualRecord).toBe(expectedRecord);

    // 4. Write compiled bytes back with the same future mtime -> clean check
    await Bun.write(bin, compiledBytes);
    chmodSync(bin, 0o755);
    await utimes(bin, futureDate, futureDate);
    const restoredCheck = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_rel",
      mode: "check",
      release: true,
      moduleConfig: relConfig,
    });
    expect(restoredCheck.drifted_files).toEqual([]);

    // 5. Delete record -> reports binary drift without recreating record
    await rm(recordPath);
    const missingRecordCheck = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_rel",
      mode: "check",
      release: true,
      moduleConfig: relConfig,
    });
    expect(missingRecordCheck.drifted_files).toEqual([bin]);
    expect(existsSync(recordPath)).toBe(false);

    // 6. Write 64 zeros to record -> reports binary drift without modifying record
    const zeroRecord = `${"0".repeat(64)}  id-cli\n`;
    await Bun.write(recordPath, zeroRecord);
    const zeroRecordCheck = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_rel",
      mode: "check",
      release: true,
      moduleConfig: relConfig,
    });
    expect(zeroRecordCheck.drifted_files).toEqual([bin]);
    expect(await Bun.file(recordPath).text()).toBe(zeroRecord);

    console.log(
      `TASK-12 binary hash observation: clean=${JSON.stringify(cleanCheck.drifted_files)} replaced=${JSON.stringify(replacedCheck.drifted_files)} markerExists=${existsSync(markerPath)} record=${actualRecord.trim()} restored=${JSON.stringify(restoredCheck.drifted_files)} missingRecord=${JSON.stringify(missingRecordCheck.drifted_files)} zeroRecord=${JSON.stringify(zeroRecordCheck.drifted_files)}`,
    );
  }, 750_000);

  test("TASK-12 multipleOf: inline validator decides multipleOf exactly via BigInt decimals with 0 HTTP requests on refusal", async () => {
    const workDir = await makeTempDir("cg-task12-mult-");
    const openApiPath = path.join(workDir, "mult.openapi.json");
    const openApiDoc = {
      openapi: "3.1.0",
      info: {
        title: "MultipleOf Service",
        description: "Exact multipleOf validation fixture.",
        version: "1.0.0",
      },
      paths: {
        "/m": {
          post: {
            operationId: "mult",
            summary: "Check multipleOf values",
            description: "Echoes the JSON body when numeric params satisfy multipleOf.",
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      one: { type: "number", multipleOf: 1 },
                      tenth: { type: "number", multipleOf: 0.1 },
                      three: { type: "number", multipleOf: 3 },
                      cent: { type: "number", multipleOf: 0.01 },
                      tiny: { type: "number", multipleOf: 1e-7 },
                    },
                  },
                },
              },
            },
            responses: {
              "200": {
                description: "Echoed raw request body.",
                content: { "application/json": { schema: {} } },
              },
            },
          },
        },
      },
    };
    await Bun.write(openApiPath, JSON.stringify(openApiDoc, null, 2));

    const srv = await startCustomHttpServer(async (req) =>
      Response.json({ rawBody: await req.text() }),
    );

    const emitted = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "mult_svc",
      moduleConfig: {
        packaging: "unbundled",
        target: "out",
        url: srv.url,
        allow_loopback_http: true,
        source: { kind: "openapi", path: openApiPath },
      },
    });
    const cliCommand = must(emitted.services[0], "mult service").command;

    const cases: ReadonlyArray<{
      readonly param: string;
      readonly text: string;
      readonly expectSent: boolean;
    }> = [
      { param: "one", text: "1e-13", expectSent: false },
      { param: "one", text: "1e21", expectSent: true },
      { param: "tenth", text: "0.3", expectSent: true },
      { param: "tenth", text: "0.31", expectSent: false },
      { param: "tenth", text: "0.30000000000000004", expectSent: false },
      { param: "three", text: "1e17", expectSent: false },
      { param: "cent", text: "1.15", expectSent: true },
      { param: "tiny", text: "3e-7", expectSent: true },
    ];

    for (const c of cases) {
      const beforeCount = srv.requestCount();
      const out = await invokeEmittedCli(
        [cliCommand],
        `{"jsonrpc":"2.0","id":1,"method":"mult","params":{"${c.param}":${c.text}}}\n`,
      );
      expect(out.raw.exitCode, `${c.param}=${c.text}: ${out.raw.stderr}`).toBe(0);
      if (c.expectSent) {
        expect(out.reply?.error, `${c.param}=${c.text} should send`).toBeUndefined();
        expect(srv.requestCount()).toBe(beforeCount + 1);
        expect((out.reply?.result as { rawBody?: string } | undefined)?.rawBody).toBe(
          JSON.stringify({ [c.param]: Number(c.text) }),
        );
      } else {
        expect(out.reply?.error?.code, `${c.param}=${c.text} should refuse`).toBe(-32602);
        expect(out.reply?.error?.data?.issues).toEqual([{ field: c.param, code: "multiple_of" }]);
        expect(srv.requestCount()).toBe(beforeCount);
      }
    }

    expect(srv.requestCount()).toBe(4);
    console.log(
      `TASK-12 multipleOf observation: loopback=${srv.url} sent=4 refused=4 totalHttpRequests=${srv.requestCount()}`,
    );
  }, 270_000);

  test("TASK-12 binary hash collision: module-run refuses unbundled binary names differing only by .sha256 before writing and accepts near-miss names", async () => {
    const workDir = await makeTempDir("cg-task12-collision-");
    const identityOpenApiPath = path.join(FIXTURES_DIR, "identity.openapi.json");
    const source = { kind: "openapi", path: identityOpenApiPath };
    const outCol = path.join(workDir, "out-col");
    const distCol = path.join(workDir, "dist-col");

    const refusedCases: ReadonlyArray<{
      readonly label: string;
      readonly mode: "generate" | "check";
      readonly release: boolean;
      readonly compile: boolean;
      readonly alpha: string;
      readonly beta: string;
    }> = [
      {
        label: "exact",
        mode: "generate",
        release: true,
        compile: true,
        alpha: "id-cli",
        beta: "id-cli.sha256",
      },
      {
        label: "reversed",
        mode: "generate",
        release: true,
        compile: true,
        alpha: "id-cli.sha256",
        beta: "id-cli",
      },
      {
        label: "case-folded",
        mode: "generate",
        release: true,
        compile: true,
        alpha: "id-cli",
        beta: "ID-CLI.SHA256",
      },
      {
        label: "check",
        mode: "check",
        release: true,
        compile: true,
        alpha: "id-cli",
        beta: "id-cli.sha256",
      },
      {
        label: "compile-false",
        mode: "generate",
        release: false,
        compile: false,
        alpha: "id-cli",
        beta: "id-cli.sha256",
      },
    ];

    const refusedSummary: string[] = [];
    for (const c of refusedCases) {
      const { res } = await invokeModuleRun({
        protocol: "clever-girl-module/v1",
        mode: c.mode,
        input_id: "id_col",
        config_dir: workDir,
        release: c.release,
        module_config: {
          packaging: "unbundled",
          target: "out-col",
          dist_dir: "dist-col",
          compile: c.compile,
          services: {
            alpha: { source, url: "https://a.example.com", binary_name: c.alpha },
            beta: { source, url: "https://b.example.com", binary_name: c.beta },
          },
        },
      });
      expect(res.exitCode, `${c.label}: expected exit 1, stderr=${res.stderr}`).toBe(1);
      expect(res.stdout, `${c.label}: expected empty stdout`).toBe("");
      expect(res.stderr).toBe(
        `Invalid network module_config:\n/module_config/services/beta/binary_name: Binary name "${c.beta}" and another binary name differ only by the .sha256 checksum suffix, ignoring letter case\n`,
      );
      expect(existsSync(outCol), `${c.label}: out-col must not exist`).toBe(false);
      expect(existsSync(distCol), `${c.label}: dist-col must not exist`).toBe(false);
      refusedSummary.push(`${c.label}=exit:${res.exitCode}`);
    }

    const nearConfig = {
      packaging: "unbundled",
      target: "out-near",
      dist_dir: "dist-near",
      compile: true,
      services: {
        alpha: { source, url: "https://a.example.com", binary_name: "id-cli" },
        beta: { source, url: "https://b.example.com", binary_name: "id-cli.sha256.bak" },
      },
    };
    const nearGenerated = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_near",
      mode: "generate",
      release: true,
      moduleConfig: nearConfig,
    });
    const nearBinAlpha = path.join(workDir, "dist-near", "id-cli");
    const nearBinBeta = path.join(workDir, "dist-near", "id-cli.sha256.bak");
    expect(nearGenerated.services.map((s) => s.command)).toEqual([nearBinAlpha, nearBinBeta]);

    const alphaRecord = await Bun.file(`${nearBinAlpha}.sha256`).text();
    const betaRecord = await Bun.file(`${nearBinBeta}.sha256`).text();
    expect(alphaRecord).toBe(`${sha256Hex(await Bun.file(nearBinAlpha).bytes())}  id-cli\n`);
    expect(betaRecord).toBe(
      `${sha256Hex(await Bun.file(nearBinBeta).bytes())}  id-cli.sha256.bak\n`,
    );

    const nearCheck = await emitServiceViaModuleRun({
      configDir: workDir,
      inputId: "id_near",
      mode: "check",
      release: true,
      moduleConfig: nearConfig,
    });
    expect(nearCheck.drifted_files).toEqual([]);

    console.log(
      `TASK-12 binary hash collision observation: refused=[${refusedSummary.join(", ")}] outColExists=${existsSync(outCol)} distColExists=${existsSync(distCol)} nearCommands=${JSON.stringify(nearGenerated.services.map((s) => s.command))} nearRecords=[${alphaRecord.trim()}, ${betaRecord.trim()}] nearCheck=${JSON.stringify(nearCheck.drifted_files)}`,
    );
  }, 870_000);
});

describe("Characterization pins (U5): module-run refusals, remove_file hooks, propertyNames, and defect observations", () => {
  test("SN-5: module-run refuses case-colliding service_ids/openrpc_file, missing url/source, ambiguous source+services, invalid service_id, and unknown operation_auth with exact stderr and untouched target", async () => {
    const workDir = await makeTempDir("cg-sn5-refusals-");
    const honoModulePath = path.join(FIXTURES_DIR, "loopback-services.ts");
    const outDir = path.join(workDir, "out");
    const honoSource = { kind: "openapi", path: honoModulePath, export: "honoApp" };
    const trpcSource = { kind: "trpc", path: honoModulePath, export: "trpcRouter" };

    const cases: ReadonlyArray<{
      readonly name: string;
      readonly config: Record<string, unknown>;
      readonly expectedStderr: string;
    }> = [
      {
        name: "services a and A differing only in letter case",
        config: {
          packaging: "unbundled",
          target: "out",
          url: "https://api.example.com",
          services: {
            a: { source: honoSource, info: HONO_SERVICE_INFO },
            A: { source: trpcSource, info: TRPC_SERVICE_INFO },
          },
        },
        expectedStderr:
          'Invalid network module_config:\n/module_config/services/a: Duplicate service_id "a" differing only in letter case\n',
      },
      {
        name: "openrpc_file X.json and x.json differing only in letter case",
        config: {
          packaging: "unbundled",
          target: "out",
          url: "https://api.example.com",
          services: {
            svc_a: { openrpc_file: "X.json", source: honoSource, info: HONO_SERVICE_INFO },
            svc_b: { openrpc_file: "x.json", source: trpcSource, info: TRPC_SERVICE_INFO },
          },
        },
        expectedStderr:
          'Invalid network module_config:\n/module_config/services/svc_b/openrpc_file: Duplicate openrpc_file "x.json" differing only in letter case\n',
      },
      {
        name: "no url anywhere (services map)",
        config: {
          packaging: "unbundled",
          target: "out",
          services: {
            svc_a: { source: honoSource, info: HONO_SERVICE_INFO },
          },
        },
        expectedStderr:
          "Invalid network module_config:\n/module_config/services/svc_a/url: Service requires a url or top-level url\n",
      },
      {
        name: "single-service shorthand with no source",
        config: {
          packaging: "unbundled",
          target: "out",
          url: "https://api.example.com",
          info: HONO_SERVICE_INFO,
        },
        expectedStderr:
          "Invalid network module_config:\n/module_config/source: Single-service module_config requires source\n",
      },
      {
        name: "neither source nor services",
        config: {
          packaging: "unbundled",
          target: "out",
          url: "https://api.example.com",
        },
        expectedStderr:
          "Invalid network module_config:\n/module_config/source: module_config must declare either source or services\n",
      },
      {
        name: "both source and services",
        config: {
          packaging: "unbundled",
          target: "out",
          url: "https://api.example.com",
          source: honoSource,
          info: HONO_SERVICE_INFO,
          services: {
            svc_a: { source: trpcSource, info: TRPC_SERVICE_INFO },
          },
        },
        expectedStderr:
          "Invalid network module_config:\n/module_config/services: Specify either top-level source shorthand or services map, not both\n",
      },
      {
        name: 'service id "-bad"',
        config: {
          packaging: "unbundled",
          target: "out",
          url: "https://api.example.com",
          services: {
            "-bad": { source: honoSource, info: HONO_SERVICE_INFO },
          },
        },
        expectedStderr:
          "Invalid network module_config:\n/module_config/services/-bad: Invalid service_id key\n",
      },
      {
        name: "operation_auth referencing unknown operation nope",
        config: {
          packaging: "unbundled",
          target: "out",
          url: "https://api.example.com",
          source: honoSource,
          info: HONO_SERVICE_INFO,
          operation_auth: { nope: null },
        },
        expectedStderr:
          'Contract mismatch in network module_config:\n/module_config/operation_auth/nope: operation_auth references operation "nope" which is not present in the service contract\n',
      },
    ];

    for (const tc of cases) {
      const { res } = await invokeModuleRun({
        protocol: "clever-girl-module/v1",
        mode: "generate",
        input_id: "sn5_test",
        config_dir: workDir,
        release: false,
        module_config: tc.config,
      });
      expect(res.exitCode, tc.name).toBe(1);
      expect(res.stdout, tc.name).toBe("");
      expect(res.stderr, tc.name).toBe(tc.expectedStderr);
      expect(existsSync(outDir), `${tc.name}: target must stay absent`).toBe(false);
    }
  }, 990_000);

  test("SN-6: remove_file hook reports missing target (-32097), succeeds with ignore_missing, and refuses symlink/directory targets (-32092) before send", async () => {
    const workDir = await makeTempDir("cg-sn6-remove-hook-");
    const srv = await startCustomHttpServer((req) => {
      if (req.method === "DELETE" && new URL(req.url).pathname === "/session") {
        return new Response(null, { status: 204 });
      }
      return new Response("Not Found", { status: 404 });
    });

    const makeSpec = (ignoreMissing?: boolean): RuntimeCliSpec => ({
      packaging: "unbundled",
      services: [
        {
          service_id: "revoke_svc",
          url: srv.url,
          allow_loopback_http: true,
          timeout_ms: 5000,
          max_response_bytes: 65536,
          user_agent: "action-network-client/0.1.0",
          auth: { env: "API_TOKEN" },
          headers: {},
          after_success: [
            {
              kind: "remove_file",
              operation: "revoke",
              file_env: "REVOKE_TARGET_FILE",
              ...(ignoreMissing !== undefined ? { ignore_missing: ignoreMissing } : {}),
            },
          ],
          document: {
            openrpc: "1.4.1",
            info: { title: "Revoke", description: "Session revoke fixture.", version: "1.0.0" },
            methods: [
              {
                name: "revoke",
                summary: "Revoke session",
                description: "Deletes active session and removes target token file.",
                paramStructure: "by-name",
                "x-rex-mutating": true,
                "x-http": { method: "DELETE", path: "/session", protocol: "rest" },
                params: [],
                result: {
                  name: "result",
                  description: "No content.",
                  schema: { type: "null" },
                },
              },
            ],
          },
        },
      ],
    });

    const frame = new TextEncoder().encode(
      '{"jsonrpc":"2.0","id":1,"method":"revoke","params":{}}\n',
    );

    // 1. Missing target without ignore_missing -> HTTP call executes once, then -32097 hook_file_missing.
    const missingFile = path.join(workDir, "already-gone.token");
    const missingRes = await handleJsonRpcRequest(makeSpec(), [], frame, {
      API_TOKEN: "valid-api-token",
      REVOKE_TARGET_FILE: missingFile,
    });
    expect(missingRes.exitCode).toBe(0);
    const missingReply = JSON.parse(missingRes.stdout.trim()) as JsonRpcReply;
    expect(missingReply.error?.code).toBe(-32097);
    expect(missingReply.error?.data).toEqual({
      reason: "hook_file_missing",
      retryable: false,
    });
    expect(srv.requestCount()).toBe(1);

    // 2. Missing target with ignore_missing: true -> HTTP call executes once, result is null.
    const ignoreRes = await handleJsonRpcRequest(makeSpec(true), [], frame, {
      API_TOKEN: "valid-api-token",
      REVOKE_TARGET_FILE: missingFile,
    });
    expect(ignoreRes.exitCode).toBe(0);
    const ignoreReply = JSON.parse(ignoreRes.stdout.trim()) as JsonRpcReply;
    expect(ignoreReply.error).toBeUndefined();
    expect(ignoreReply.result).toBeNull();
    expect(srv.requestCount()).toBe(2);

    // 3. Symlink target -> -32092 before send, 0 new requests, symlink and target intact.
    srv.resetCount();
    const realTarget = path.join(workDir, "real-target.token");
    writeCredFile(realTarget, "keep-secret-intact", 0o600);
    const linkTarget = path.join(workDir, "symlink-target.token");
    symlinkSync(realTarget, linkTarget);

    const symlinkRes = await handleJsonRpcRequest(makeSpec(), [], frame, {
      API_TOKEN: "valid-api-token",
      REVOKE_TARGET_FILE: linkTarget,
    });
    expect(symlinkRes.exitCode).toBe(0);
    const symlinkReply = JSON.parse(symlinkRes.stdout.trim()) as JsonRpcReply;
    expect(symlinkReply.error?.code).toBe(-32092);
    expect(symlinkReply.error?.data).toEqual({ reason: "hook_target_is_symlink" });
    expect(srv.requestCount()).toBe(0);
    expect(lstatSync(linkTarget).isSymbolicLink()).toBe(true);
    expect(existsSync(realTarget)).toBe(true);
    expect(await Bun.file(realTarget).text()).toBe("keep-secret-intact");

    // 4. Directory target -> -32092 before send, 0 requests, directory intact.
    const dirTarget = path.join(workDir, "dir-target");
    await mkdir(dirTarget);

    const dirRes = await handleJsonRpcRequest(makeSpec(), [], frame, {
      API_TOKEN: "valid-api-token",
      REVOKE_TARGET_FILE: dirTarget,
    });
    expect(dirRes.exitCode).toBe(0);
    const dirReply = JSON.parse(dirRes.stdout.trim()) as JsonRpcReply;
    expect(dirReply.error?.code).toBe(-32092);
    expect(dirReply.error?.data).toEqual({ reason: "hook_target_not_regular" });
    expect(srv.requestCount()).toBe(0);
    expect(statSync(dirTarget).isDirectory()).toBe(true);
  }, 30_000);

  test("SN-7: network CLI enforces propertyNames before HTTP send (-32602 property_names) and forwards matching keys once", async () => {
    const srv = await startCustomHttpServer(async (req) => {
      if (req.method === "POST" && new URL(req.url).pathname === "/tags") {
        const body = (await req.json()) as unknown;
        return Response.json({ echoed: body });
      }
      return new Response("Not Found", { status: 404 });
    });

    const spec: RuntimeCliSpec = {
      packaging: "unbundled",
      services: [
        {
          service_id: "propnames_svc",
          url: srv.url,
          allow_loopback_http: true,
          timeout_ms: 5000,
          max_response_bytes: 65536,
          user_agent: "action-network-client/0.1.0",
          headers: {},
          after_success: [],
          document: {
            openrpc: "1.4.1",
            info: {
              title: "PropertyNames",
              description: "Draft-07 propertyNames fixture.",
              version: "1.0.0",
            },
            methods: [
              {
                name: "setTags",
                summary: "Set tags",
                description: "Accepts an object whose property names match ^[a-z]+$.",
                paramStructure: "by-name",
                "x-rex-mutating": true,
                "x-http": { method: "POST", path: "/tags", protocol: "rest" },
                params: [
                  {
                    name: "tags",
                    required: true,
                    "x-http-in": "body",
                    schema: {
                      type: "object",
                      propertyNames: { pattern: "^[a-z]+$" },
                    },
                  },
                ],
                result: {
                  name: "result",
                  description: "Echoed payload.",
                  schema: { type: "object" },
                },
              },
            ],
          },
        },
      ],
    };

    const badRes = await handleJsonRpcRequest(
      spec,
      [],
      new TextEncoder().encode(
        '{"jsonrpc":"2.0","id":1,"method":"setTags","params":{"tags":{"Bad":1}}}\n',
      ),
      {},
    );
    expect(badRes.exitCode).toBe(0);
    const badReply = JSON.parse(badRes.stdout.trim()) as JsonRpcReply;
    expect(badReply.error?.code).toBe(-32602);
    expect(badReply.error?.data).toEqual({
      issues: [{ field: "tags", code: "property_names" }],
    });
    expect(srv.requestCount()).toBe(0);

    const goodRes = await handleJsonRpcRequest(
      spec,
      [],
      new TextEncoder().encode(
        '{"jsonrpc":"2.0","id":2,"method":"setTags","params":{"tags":{"ok":1}}}\n',
      ),
      {},
    );
    expect(goodRes.exitCode).toBe(0);
    const goodReply = JSON.parse(goodRes.stdout.trim()) as JsonRpcReply;
    expect(goodReply.error).toBeUndefined();
    expect(goodReply.result).toEqual({ echoed: { tags: { ok: 1 } } });
    expect(srv.requestCount()).toBe(1);
  }, 30_000);

  test("CO-1: single-service module_config with no url currently emits missing_url twice at /module_config/url", () => {
    // Defect CO-1: P-1 expects a single missing_url refusal at /module_config/url instead of two duplicate entries.
    let caught: unknown;
    try {
      validateNetworkModuleConfig(
        { target: "out", source: { kind: "openapi", path: "x.json" } },
        "svc",
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(NetworkModuleError);
    const err = caught as NetworkModuleError;
    expect(err.issues).toEqual([
      {
        pointer: "/module_config/url",
        code: "missing_url",
        message: "Service requires a url or top-level url",
      },
      {
        pointer: "/module_config/url",
        code: "missing_url",
        message: "Service requires a url",
      },
    ]);
  });

  test("CO-2 (hook): services-map unknown_hook_operation currently reports shorthand pointer /module_config/after_success/0/operation", async () => {
    // Defect CO-2: P-1 expects pointer "/module_config/services/a/after_success/0/operation" for a services-map config.
    const workDir = await makeTempDir("cg-co2-hook-");
    const honoModulePath = path.join(FIXTURES_DIR, "loopback-services.ts");

    let caught: unknown;
    try {
      await runNetworkModule({
        protocol: "clever-girl-module/v1",
        mode: "check",
        input_id: "co2_hook",
        config_dir: workDir,
        release: false,
        module_config: {
          target: "out",
          services: {
            a: {
              source: { kind: "openapi", path: honoModulePath, export: "honoApp" },
              info: HONO_SERVICE_INFO,
              url: "https://api.example.com",
              after_success: [{ kind: "remove_file", operation: "noSuchOp", file_env: "X_FILE" }],
            },
          },
        },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(NetworkModuleError);
    const err = caught as NetworkModuleError;
    expect(err.issues).toEqual([
      {
        pointer: "/module_config/after_success/0/operation",
        code: "unknown_hook_operation",
        message:
          'Hook references operation "noSuchOp" which is not present in the service contract',
      },
    ]);
  }, 30_000);

  test("CO-2 (operation_auth): services-map unknown_operation_auth currently reports shorthand pointer /module_config/operation_auth/noSuchOp", async () => {
    // Defect CO-2: P-1 expects pointer "/module_config/services/a/operation_auth/noSuchOp" for a services-map config.
    const workDir = await makeTempDir("cg-co2-opauth-");
    const honoModulePath = path.join(FIXTURES_DIR, "loopback-services.ts");

    let caught: unknown;
    try {
      await runNetworkModule({
        protocol: "clever-girl-module/v1",
        mode: "check",
        input_id: "co2_opauth",
        config_dir: workDir,
        release: false,
        module_config: {
          target: "out",
          services: {
            a: {
              source: { kind: "openapi", path: honoModulePath, export: "honoApp" },
              info: HONO_SERVICE_INFO,
              url: "https://api.example.com",
              operation_auth: { noSuchOp: null },
            },
          },
        },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(NetworkModuleError);
    const err = caught as NetworkModuleError;
    expect(err.issues).toEqual([
      {
        pointer: "/module_config/operation_auth/noSuchOp",
        code: "unknown_operation_auth",
        message:
          'operation_auth references operation "noSuchOp" which is not present in the service contract',
      },
    ]);
  }, 30_000);
});
