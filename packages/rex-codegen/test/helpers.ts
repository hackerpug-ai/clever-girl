import { createHmac, randomBytes } from "node:crypto";
import { chmod, mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import path from "node:path";
import { readGeneratorConfig } from "../src/config.ts";
import { ModuleRequestSchema, ModuleResponseSchema } from "../src/module-protocol.ts";

export const PACKAGE_ROOT = path.resolve(import.meta.dir, "..");
export const REPO_ROOT = path.resolve(PACKAGE_ROOT, "..", "..");
export const FIXTURE_CLI_PATH = path.join(PACKAGE_ROOT, "test", "fixtures", "fixture-cli.ts");
export const REX_BIN = Bun.which("rex");
export const LUAC_BIN = Bun.which("luac5.1") ?? Bun.which("luac");

export function luaToolSkip(tool: string | null): boolean {
  return tool === null && process.env.CI === "true" && process.env.REQUIRE_REX !== "1";
}

export function requireRexBin(): string {
  if (REX_BIN === null) {
    throw new Error("rex binary is required for E2E verification (set PATH or install rex)");
  }
  return REX_BIN;
}

export type CmdResult = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
};

export async function runCmd(
  cmd: readonly string[],
  options: {
    readonly cwd?: string;
    readonly env?: Record<string, string | undefined>;
    readonly stdinText?: string;
    readonly stdinBytes?: Uint8Array;
    readonly timeoutMs?: number;
  } = {},
): Promise<CmdResult> {
  const controller = new AbortController();
  const env: Record<string, string> = {};
  const sourceEnv = options.env ?? process.env;
  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value !== undefined) {
      env[key] = value;
    }
  }

  let stdin: Uint8Array | "ignore" = "ignore";
  if (options.stdinBytes !== undefined) {
    stdin = options.stdinBytes;
  } else if (options.stdinText !== undefined) {
    stdin = new TextEncoder().encode(options.stdinText);
  }

  const proc = Bun.spawn([...cmd], {
    cwd: options.cwd ?? REPO_ROOT,
    env,
    stdin,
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

/**
 * Creates a short temporary directory under `/tmp` so Unix domain sockets on macOS
 * stay well below the 103-byte `sun_path` limit.
 */
export async function makeShortTempDir(prefix: string): Promise<string> {
  return mkdtemp(path.join("/tmp", prefix));
}

export type RexConfigCheckDiagnostic = {
  readonly severity?: string;
  readonly message?: string;
  readonly line?: number;
};

export type RexConfigCheckAction = {
  readonly name: string;
  readonly kind?: string;
  readonly title?: string;
  readonly description?: string;
  readonly category?: string;
  readonly keywords?: string;
  readonly args?: Record<string, unknown>;
};

export type RexConfigCheckResult = {
  readonly path?: string;
  readonly exists?: boolean;
  readonly actions?: readonly RexConfigCheckAction[];
  readonly diagnostics?: readonly RexConfigCheckDiagnostic[];
};

export async function runRexConfigCheck(
  luaPath: string,
  tempHome?: string,
): Promise<{
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly parsed: RexConfigCheckResult;
}> {
  const rexBin = requireRexBin();
  const env: Record<string, string | undefined> = {
    ...process.env,
    REX_AUTOSTART: "0",
    ...(tempHome !== undefined ? { HOME: tempHome } : {}),
  };
  const res = await runCmd([rexBin, "config", "check", "--json", luaPath], {
    env,
    timeoutMs: 30_000,
  });
  let parsed: RexConfigCheckResult = {};
  if (res.stdout.trim().length > 0) {
    parsed = JSON.parse(res.stdout) as RexConfigCheckResult;
  }
  return {
    exitCode: res.exitCode,
    stdout: res.stdout,
    stderr: res.stderr,
    parsed,
  };
}

export type IsolatedRexServer = {
  readonly socketPath: string;
  readonly stateDir: string;
  readonly homeDir: string;
  readonly configPath: string;
  readonly getLogs: () => string;
  readonly doAction: (
    actionName: string,
    args?: Record<string, unknown>,
    options?: { readonly timeoutMs?: number },
  ) => Promise<CmdResult>;
  readonly doScript: (
    scriptPath: string,
    options?: { readonly timeoutMs?: number; readonly env?: Record<string, string | undefined> },
  ) => Promise<CmdResult>;
  readonly stop: () => Promise<void>;
};

export async function startIsolatedRex(options: {
  readonly configPath: string;
  readonly tempDir: string;
  readonly env?: Record<string, string | undefined>;
  readonly serverTimeoutMs?: number;
}): Promise<IsolatedRexServer> {
  const rexBin = requireRexBin();
  const homeDir = path.join(options.tempDir, "h");
  const stateDir = path.join(options.tempDir, "s");
  const socketPath = path.join(options.tempDir, "r.sock");
  await mkdir(homeDir, { recursive: true, mode: 0o700 });
  await mkdir(stateDir, { recursive: true, mode: 0o700 });

  const serverEnv: Record<string, string> = {};
  const mergedEnv: Record<string, string | undefined> = {
    ...process.env,
    ...(options.env ?? {}),
    HOME: homeDir,
    REX_AUTOSTART: "0",
  };
  for (const [k, v] of Object.entries(mergedEnv)) {
    if (v !== undefined) {
      serverEnv[k] = v;
    }
  }

  const controller = new AbortController();
  const proc = Bun.spawn(
    [
      rexBin,
      "server",
      "run",
      "--listen",
      `unix://${socketPath}`,
      "--state-dir",
      stateDir,
      "--restore=false",
      "--config",
      options.configPath,
    ],
    {
      cwd: path.dirname(options.configPath),
      env: serverEnv,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      signal: controller.signal,
      timeout: options.serverTimeoutMs ?? 180_000,
      killSignal: "SIGKILL",
    },
  );

  let logs = "";
  const drain = async (stream: ReadableStream<Uint8Array> | number | null | undefined) => {
    if (!(stream instanceof ReadableStream)) return;
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          logs += decoder.decode(value, { stream: true });
        }
      }
      logs += decoder.decode();
    } catch {
      // closed on shutdown
    }
  };
  const drainPromise = Promise.all([drain(proc.stdout), drain(proc.stderr)]);

  const stop = async (): Promise<void> => {
    try {
      proc.kill("SIGTERM");
    } catch {
      // already exited
    }
    const exited = await Promise.race([
      proc.exited.then(() => true),
      Bun.sleep(3_000).then(() => false),
    ]);
    if (!exited) {
      controller.abort();
      try {
        proc.kill("SIGKILL");
      } catch {
        // already exited
      }
      await proc.exited.catch(() => {});
    }
    await drainPromise.catch(() => {});
  };

  const deadline = Date.now() + 20_000;
  let ready = false;
  while (Date.now() < deadline) {
    const probe = await runCmd(
      [rexBin, "--autostart=false", "-S", socketPath, "api", "call", "server.status"],
      {
        env: { ...serverEnv, HOME: homeDir, REX_AUTOSTART: "0" },
        timeoutMs: 5_000,
      },
    );
    if (probe.exitCode === 0) {
      ready = true;
      break;
    }
    await Bun.sleep(100);
  }

  if (!ready) {
    await stop();
    throw new Error(`Isolated rex server failed to start:\n${logs}`);
  }

  const clientEnv: Record<string, string | undefined> = {
    ...serverEnv,
    HOME: homeDir,
    REX_AUTOSTART: "0",
  };

  return {
    socketPath,
    stateDir,
    homeDir,
    configPath: options.configPath,
    getLogs: () => logs,
    doAction: async (actionName, args, opts) => {
      const cmd = [rexBin, "--autostart=false", "-S", socketPath, "do", actionName];
      if (args !== undefined) {
        cmd.push("--args", JSON.stringify(args));
      }
      return runCmd(cmd, {
        env: clientEnv,
        timeoutMs: opts?.timeoutMs ?? 30_000,
      });
    },
    doScript: async (scriptPath, opts) => {
      return runCmd([rexBin, "--autostart=false", "-S", socketPath, "do", scriptPath], {
        env: opts?.env ? { ...clientEnv, ...opts.env } : clientEnv,
        timeoutMs: opts?.timeoutMs ?? 30_000,
      });
    },
    stop,
  };
}

export type AllowlistedLuaError = {
  readonly ok: false;
  readonly error: string;
  readonly reason?: string;
  readonly rpc_code?: number;
  readonly status?: number;
  readonly exit_code?: number;
  readonly retryable?: boolean;
  readonly issues?: readonly { readonly field: string; readonly code: string }[];
};

const ALLOWED_ERROR_KEYS = new Set([
  "ok",
  "error",
  "reason",
  "rpc_code",
  "status",
  "exit_code",
  "retryable",
  "issues",
]);

/**
 * Extracts and parses the allowlisted JSON error object from `rex do` stderr output
 * (Rex prefixes thrown Lua error strings with `"Error: "`).
 */
export function parseLuaActionError(stderr: string): AllowlistedLuaError {
  const trimmed = stderr.trim();
  const payload = trimmed.startsWith("Error: ") ? trimmed.slice("Error: ".length).trim() : trimmed;
  const parsed: unknown = JSON.parse(payload);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Expected JSON error object, got: ${payload}`);
  }
  const obj = parsed as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_ERROR_KEYS.has(key)) {
      throw new Error(`Non-allowlisted error key "${key}" in Lua error: ${payload}`);
    }
  }
  if (obj.ok !== false || typeof obj.error !== "string") {
    throw new Error(`Invalid allowlisted error shape: ${payload}`);
  }
  if (obj.issues !== undefined) {
    if (!Array.isArray(obj.issues)) {
      throw new Error(`Expected issues to be an array: ${payload}`);
    }
    for (const issue of obj.issues) {
      if (typeof issue !== "object" || issue === null || Array.isArray(issue)) {
        throw new Error(`Invalid issue item: ${payload}`);
      }
      const issueKeys = Object.keys(issue as Record<string, unknown>).sort();
      if (issueKeys.length !== 2 || issueKeys[0] !== "code" || issueKeys[1] !== "field") {
        throw new Error(
          `Issue item must contain strictly {field, code}, got ${JSON.stringify(issueKeys)}: ${payload}`,
        );
      }
      const rec = issue as Record<string, unknown>;
      if (typeof rec.field !== "string" || typeof rec.code !== "string") {
        throw new Error(`Issue field and code must be strings: ${payload}`);
      }
    }
  }
  return obj as unknown as AllowlistedLuaError;
}

/**
 * Unwraps the JSON string literal printed by `rex do` when a Lua action returns a string.
 */
export function unwrapRexStringStdout(stdout: string): string {
  const parsed: unknown = JSON.parse(stdout.trim());
  if (typeof parsed !== "string") {
    throw new Error(`Expected rex do stdout to be a JSON string, got: ${stdout}`);
  }
  return parsed;
}

export async function readCallCount(countFile: string): Promise<number> {
  const file = Bun.file(countFile);
  if (!(await file.exists())) return 0;
  const text = (await file.text()).trim();
  if (text.length === 0) return 0;
  const parsed = Number.parseInt(text, 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export async function cleanupTempDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
}

export async function requireToolVersion(command: string, args: string[], prefix: string) {
  const result = await runCmd([command, ...args]);
  expectVersion(result, prefix);
  console.log(result.stdout.trim().split("\n")[0]);
}

function expectVersion(result: CmdResult, prefix: string) {
  const first = result.stdout.trim().split("\n")[0];
  if (result.exitCode !== 0 || (first !== prefix && !first?.startsWith(`${prefix} `))) {
    throw new Error(`Expected ${prefix}, got ${first || result.stderr.trim()}`);
  }
}

export const NETWORK_PACKAGE = path.join(REPO_ROOT, "packages/action-network-client-generator");
export const NETWORK_CLI = path.join(NETWORK_PACKAGE, "src/cli.ts");
export const LOOPBACK_MODULE = path.join(NETWORK_PACKAGE, "test/fixtures/loopback-services.ts");

export function requireTool(name: string): string {
  const binary = Bun.which(name);
  if (!binary) throw new Error(`${name} is required for end-to-end verification`);
  return binary;
}

export async function generateActions(config: string, ...args: string[]): Promise<CmdResult> {
  return runCmd(
    [
      process.execPath,
      path.join(PACKAGE_ROOT, "src/cli.ts"),
      "generate",
      "--config",
      config,
      ...args,
    ],
    { cwd: path.dirname(config), timeoutMs: 90_000 },
  );
}

export async function stageChainConfig(dir: string): Promise<string> {
  const mise = requireTool("mise");
  const usagePath = await runCmd([mise, "where", "usage@7.5.0"]);
  if (usagePath.exitCode !== 0) throw new Error("mise could not locate usage@7.5.0");
  const values: Record<string, string> = {
    MISE: mise,
    USAGE: Bun.which("usage") ?? path.join(usagePath.stdout.trim(), "usage"),
    JUST: requireTool("just"),
    BUN: process.execPath,
    FIXTURE: FIXTURE_CLI_PATH,
    PYTHON: requireTool("python3"),
    PYTHON_MODULE: path.join(REPO_ROOT, "examples/python-module/module.py"),
    NETWORK: NETWORK_CLI,
    LOOPBACK: LOOPBACK_MODULE,
  };
  const fixtureDir = path.join(PACKAGE_ROOT, "test/fixtures");
  const template = await Bun.file(path.join(fixtureDir, "e2e.rex-codegen.toml")).text();
  const config = path.join(dir, "e2e.rex-codegen.toml");
  await Bun.write(
    config,
    template.replace(/"@([A-Z_]+)@"/g, (_, key: string) => {
      const value = values[key];
      if (value === undefined) throw new Error(`Unknown template key ${key}`);
      return JSON.stringify(value);
    }),
  );
  await Bun.write(path.join(dir, "justfile"), Bun.file(path.join(fixtureDir, "justfile")));
  const success = (description: string, schema: object) => ({
    description,
    content: { "application/json": { schema } },
  });
  await Bun.write(
    path.join(dir, "session.openapi.json"),
    JSON.stringify({
      openapi: "3.1.0",
      info: { title: "Session lifecycle", version: "1.0.0" },
      paths: {
        "/mint": {
          post: {
            operationId: "mint",
            summary: "Mint a session token",
            description: "Issue a token for the authenticated device.",
            responses: {
              200: success("Issued token", {
                type: "object",
                properties: { token: { type: "string" } },
                required: ["token"],
              }),
            },
          },
        },
        "/use": {
          get: {
            operationId: "use",
            summary: "Use a session token",
            description: "Check the token against the active session.",
            responses: { 200: success("Session accepted", { type: "boolean" }) },
          },
        },
        "/revoke": {
          post: {
            operationId: "revoke",
            summary: "Revoke a session token",
            description: "Close the active session.",
            responses: { 204: { description: "Session revoked" } },
          },
        },
      },
    }),
  );
  const outerRequest = ModuleRequestSchema.parse({
    protocol: "clever-girl-module/v1",
    mode: "generate",
    input_id: "outer",
    config_dir: dir,
    module_config: {
      target: "outer",
      source: { kind: "openapi", path: LOOPBACK_MODULE, export: "honoApp" },
      allow_loopback_http: true,
      url: { env: "CHAIN_HONO_URL" },
      timeout_ms: 8000,
    },
  });
  const outer = await checkedCmd([process.execPath, NETWORK_CLI, "module-run"], {
    cwd: dir,
    env: { PATH: process.env.PATH },
    stdinText: `${JSON.stringify(outerRequest)}\n`,
  });
  const manifest = ModuleResponseSchema.parse(JSON.parse(outer.stdout));
  const service = manifest.services[0];
  if (!service) throw new Error("Outer deadline fixture emitted no CLI");
  const document = await Bun.file(service.openrpc_path).json();
  await Bun.write(
    path.join(dir, "outer/outer.rex.openrpc.json"),
    JSON.stringify({ ...document, "x-rex-timeout-ms": 1500 }),
  );
  return config;
}

export async function checkedCmd(
  argv: readonly string[],
  options?: Parameters<typeof runCmd>[1],
): Promise<CmdResult> {
  const result = await runCmd(argv, options);
  if (result.exitCode !== 0) {
    throw new Error(
      `${argv[0]} ${argv[1] ?? ""} exited ${result.exitCode}: ${result.stderr.trim()}`,
    );
  }
  return result;
}

export async function homeOneSource(): Promise<string> {
  if (process.env.HOME_ONE_DIR !== undefined) return path.resolve(process.env.HOME_ONE_DIR);
  const { stdout } = await checkedCmd([
    "git",
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]);
  return path.resolve(stdout.trim(), "..", "..", "home-one");
}

const HOME_ONE_IDENTITY_PIN = "e36fc5d24ba52e500e6c9ac17d1a642366bb8d42";

export async function cloneHomeOne(dir: string, identityPin = false): Promise<string> {
  const source = await homeOneSource();
  const clone = path.join(dir, "home-one");
  await checkedCmd(["git", "clone", "--shared", source, clone], { timeoutMs: 120_000 });
  if (identityPin) {
    const checkout = await runCmd(
      ["git", "-c", "advice.detachedHead=false", "checkout", "--detach", HOME_ONE_IDENTITY_PIN],
      { cwd: clone, timeoutMs: 60_000 },
    );
    if (checkout.exitCode !== 0) {
      throw new Error(
        `Could not check out Home One Identity at ${HOME_ONE_IDENTITY_PIN} from ${source}; exit=${checkout.exitCode}`,
      );
    }
    const head = await checkedCmd(["git", "rev-parse", "HEAD"], {
      cwd: clone,
      timeoutMs: 60_000,
    });
    if (head.stdout.trim() !== HOME_ONE_IDENTITY_PIN) {
      throw new Error(
        `Home One Identity HEAD is ${head.stdout.trim()}; expected ${HOME_ONE_IDENTITY_PIN}`,
      );
    }
    const files = ["apps/identity/src/contracts.ts", "apps/identity/src/http.ts"];
    const changed = await checkedCmd(
      ["git", "diff", "--name-only", HOME_ONE_IDENTITY_PIN, "--", ...files],
      {
        cwd: clone,
      },
    );
    if (changed.stdout.trim()) {
      throw new Error(
        `Home One Identity differs from ${HOME_ONE_IDENTITY_PIN}: ${changed.stdout.trim()}`,
      );
    }
    console.log(`RECEIPT Home One Identity copy ${clone} HEAD=${head.stdout.trim()}`);
  }
  await checkedCmd([process.execPath, "install", "--frozen-lockfile"], {
    cwd: clone,
    timeoutMs: 120_000,
  });
  return clone;
}

export async function runRpc(
  argv: readonly string[],
  method: string,
  params: Record<string, unknown>,
  env: Record<string, string | undefined>,
): Promise<{ result?: unknown; error?: { code: number; data?: { trpcCode?: string } } }> {
  const result = await checkedCmd(argv, {
    env,
    stdinText: `${JSON.stringify({ jsonrpc: "2.0", id: 19, method, params })}\n`,
    timeoutMs: 15_000,
  });
  const reply = JSON.parse(result.stdout);
  if (reply.jsonrpc !== "2.0" || reply.id !== 19) throw new Error(`Bad RPC response for ${method}`);
  return reply;
}

export async function checkConformance(options: {
  target: string;
  packaging: "bundled" | "unbundled";
  document: string;
  cli: string[];
  calls: string;
  report: string;
  env: Record<string, string | undefined>;
}) {
  const { expect } = await import("bun:test");
  const result = await runCmd(
    [
      process.execPath,
      path.join(PACKAGE_ROOT, "src/conformance.ts"),
      "--document",
      options.document,
      "--calls",
      options.calls,
      "--report",
      options.report,
      "--",
      ...options.cli,
    ],
    { env: options.env, timeoutMs: 90_000 },
  );
  console.log(`CONFORMANCE report=${options.report}`);
  const report = (await Bun.file(
    options.report,
  ).json()) as import("../src/conformance.ts").ConformanceReport;
  for (const method of report.methods) {
    console.log(
      `CONFORMANCE target=${options.target} packaging=${options.packaging} method=${method.method} calls=${method.calls} ok=${method.ok} codes=${method.codes.join(",")}`,
    );
  }
  expect(result.exitCode, result.stderr).toBe(0);
  expect(report.ok).toBe(true);
  expect(report.probes.length).toBeGreaterThan(0);
  expect(report.probes.every((probe) => probe.ok)).toBe(true);
  expect(report.methods.length).toBeGreaterThan(0);
  for (const method of report.methods) expect(method.calls, method.method).toBeGreaterThan(0);
  return report;
}

function allocateLoopbackPort() {
  using listener = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(null),
  });
  return listener.port;
}

async function stopWorkerGroup(proc: Pick<Bun.Subprocess, "pid" | "exitCode" | "exited">) {
  const signalGroup = (signal: "SIGTERM" | "SIGKILL") => {
    try {
      process.kill(-proc.pid, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  };
  if (proc.exitCode === null) signalGroup("SIGTERM");
  const stopped = await Promise.race([
    proc.exited.then(() => true),
    Bun.sleep(3000).then(() => false),
  ]);
  if (!stopped) signalGroup("SIGKILL");
  await proc.exited;
}

export async function startLocalWorker(options: {
  cwd: string;
  wrangler: string;
  persist: string;
  varsFile: string;
  registry?: string;
}) {
  const port = allocateLoopbackPort();
  const url = `http://127.0.0.1:${port}`;
  const proc = Bun.spawn(
    [
      options.wrangler,
      "dev",
      "--local",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--persist-to",
      options.persist,
      "--env-file",
      options.varsFile,
    ],
    {
      cwd: options.cwd,
      env: localWorkerEnv(options.registry),
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      detached: true,
      signal: AbortSignal.timeout(480_000),
      timeout: 480_000,
    },
  );
  let logs = "";
  const drain = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder();
    for await (const chunk of stream) logs += decoder.decode(chunk, { stream: true });
    logs += decoder.decode();
  };
  const drained = Promise.all([drain(proc.stdout), drain(proc.stderr)]);
  const stop = async () => {
    await stopWorkerGroup(proc);
    await drained;
  };
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline && proc.exitCode === null) {
    if (logs.includes(`Ready on ${url}`)) return { url, stop, logs: () => logs };
    await Bun.sleep(100);
  }
  await stop();
  throw new Error(`wrangler dev did not become ready on ${url}; exit=${proc.exitCode}`);
}

export const AGENT_CALLS = path.join(
  PACKAGE_ROOT,
  "test/fixtures/conformance/agent-content.calls.json",
);

export async function startAgentContent(dir: string, clone: string) {
  const app = path.join(clone, "apps/agent-content");
  const cwd = path.join(app, "worker");
  const wrangler = path.join(cwd, "node_modules/.bin/wrangler");
  const persist = path.join(dir, "r2");
  const stage = path.join(dir, "snapshot");
  const agent = "Agent Content E2E instructions.\n";
  const kb = '{"topic":"Agent Content E2E graph"}';
  const agentPath = "targets/claude/alpha/agent.md";
  const kbPath = "kb/demo/fact-graph.json";
  const snapshotId = "clever-girl-e2e";
  const files = Object.fromEntries(
    await Promise.all(
      Object.entries({ [agentPath]: agent, [kbPath]: kb }).map(async ([name, content]) => {
        await Bun.write(path.join(stage, name), content);
        return [
          name,
          {
            sha256: new Bun.CryptoHasher("sha256").update(content).digest("hex"),
            bytes: Buffer.byteLength(content),
          },
        ];
      }),
    ),
  );
  await Bun.write(
    path.join(stage, "files.json"),
    JSON.stringify({ schema: 1, snapshot_id: snapshotId, files }),
  );
  await Bun.write(
    path.join(stage, "manifest.json"),
    JSON.stringify({
      schema: 1,
      snapshot_id: snapshotId,
      published_at: "2026-12-04T00:00:00Z",
      agents: [
        {
          name: "alpha",
          description: "E2E agent",
          model: "sonnet",
          target: "claude",
          bytes: Buffer.byteLength(agent),
          path: agentPath,
        },
      ],
      kbs: [{ slug: "demo", kb_version: "1.0.0", bytes: Buffer.byteLength(kb), path: kbPath }],
    }),
  );
  await checkedCmd(
    [
      requireTool("python3"),
      path.join(app, "scripts/kb-delivery/publish_snapshot.py"),
      "--stage",
      stage,
      "--r2-bucket",
      "agent-content-mcp-snapshots",
      "--r2-local",
      "--persist-to",
      persist,
      "--wrangler",
      wrangler,
      "--upload-only",
    ],
    { cwd: app, env: localWorkerEnv() },
  );
  const token = crypto.randomUUID();
  const registry = path.join(dir, "agent-registry");
  await mkdir(registry);
  const varsFile = path.join(dir, "agent-content.vars");
  await Bun.write(varsFile, `AGENT_CONTENT_MCP_TOKEN=${token}\n`);
  const worker = await startLocalWorker({ cwd, wrangler, persist, varsFile, registry });
  try {
    const config = path.join(dir, "agent-content.toml");
    await Bun.write(
      config,
      `
[inputs.agent_content]
loader = "module"
command = ${JSON.stringify([process.execPath, NETWORK_CLI, "module-run"])}
[inputs.agent_content.module_config]
target = "agent-generated"
compile = true
url = { env = "CHAIN_AGENT_URL" }
auth = { env = "AGENT_CONTENT_MCP_TOKEN" }
allow_loopback_http = true
source = { kind = "trpc", path = ${JSON.stringify(path.join(cwd, "src/trpc-router.ts"))}, export = "agentContentRouter" }
[generates."agent-content.lua"]
preset = "bundle"
`,
    );
    const result = await generateActions(config);
    if (result.exitCode !== 0) throw new Error(result.stderr);
    console.log(
      `RECEIPT Agent Content wrangler dev --local ${worker.url}; R2 snapshot=${snapshotId}`,
    );
    return {
      agent,
      kb,
      token,
      worker,
      config,
      document: path.join(dir, "agent-generated/agent_content.openrpc.json"),
      cli: [path.join(dir, "agent-generated/cli/index.ts")],
      lua: path.join(dir, "agent-content.lua"),
      env: {
        PATH: process.env.PATH,
        CHAIN_AGENT_URL: `${worker.url}/trpc`,
        AGENT_CONTENT_MCP_TOKEN: token,
      },
    };
  } catch (error) {
    await worker.stop();
    throw error;
  }
}

export const IDENTITY_CALLS = path.join(
  PACKAGE_ROOT,
  "test/fixtures/conformance/identity.calls.json",
);

export async function stageIdentityConfig(clone: string) {
  const cwd = path.join(clone, "apps/identity");
  const config = path.join(cwd, "rex-codegen.toml");
  const template = await Bun.file(
    path.join(PACKAGE_ROOT, "test/fixtures/home-one/identity.rex-codegen.toml"),
  ).text();
  await Bun.write(
    config,
    template
      .replace('"@BUN@"', () => JSON.stringify(process.execPath))
      .replace('"@NETWORK@"', () => JSON.stringify(NETWORK_CLI)),
  );
  await Bun.write(
    path.join(cwd, "generated/identity.openapi.json"),
    Bun.file(path.join(NETWORK_PACKAGE, "test/fixtures/identity.openapi.json")),
  );
  // The CLI embeds Clever Girl's runtime. Audit Home One's source in its own gate.
  await Bun.write(
    path.join(cwd, ".fallowrc.json"),
    '{\n  "ignorePatterns": ["generated/cli/index.ts"]\n}\n',
  );
  return {
    cwd,
    config,
    document: path.join(cwd, "generated/identity.openrpc.json"),
    cli: [path.join(cwd, "generated/cli/index.ts")],
    lua: path.join(cwd, "generated/lua/identity.actions.lua"),
  };
}

export const IDENTITY_PROJECT = "hackerpug-ai/clever-girl-e2e";

async function startEnrollHelper(dir: string, cwd: string, registry: string) {
  const helperDir = await mkdtemp(path.join(dir, "enroll-helper-"));
  await chmod(helperDir, 0o700);
  const envFile = path.join(helperDir, "helper.env");
  const enrollToken = randomBytes(32).toString("base64url");
  const enrollReadyProof = randomBytes(32).toString("base64url");
  await Bun.write(envFile, `ENROLL_TOKEN=${enrollToken}\nENROLL_READY_PROOF=${enrollReadyProof}\n`);
  await chmod(envFile, 0o600);

  const port = allocateLoopbackPort();
  const url = `http://127.0.0.1:${port}`;
  const proc = Bun.spawn(
    [
      "node",
      "tools/enroll-worker/dev.mjs",
      "--config",
      "tools/enroll-worker/wrangler.jsonc",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--env-file",
      envFile,
      "--local",
    ],
    {
      cwd,
      env: {
        ...localWorkerEnv(registry),
        CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: "true",
        CLOUDFLARE_INCLUDE_PROCESS_ENV: "false",
      },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      detached: true,
      signal: AbortSignal.timeout(480_000),
      timeout: 480_000,
    },
  );
  const stop = () => stopWorkerGroup(proc);
  const deadline = performance.now() + 90_000;
  try {
    while (performance.now() < deadline && proc.exitCode === null) {
      const challenge = randomBytes(32).toString("base64url");
      const expected = createHmac("sha256", enrollReadyProof).update(challenge).digest("hex");
      const remaining = Math.max(1, Math.ceil(deadline - performance.now()));
      const response = await fetch(`${url}/ready`, {
        headers: { "X-Enroll-Challenge": challenge },
        redirect: "manual",
        signal: AbortSignal.timeout(Math.min(1_000, remaining)),
      }).catch(() => undefined);
      if (response?.status === 204 && response.headers.get("X-Enroll-Ready") === expected) {
        console.log(
          "RECEIPT enroll helper launcher=tools/enroll-worker/dev.mjs ready=204 hmac=match",
        );
        return { url, stop, enrollToken, enrollReadyProof };
      }
      await response?.body?.cancel();
      await Bun.sleep(Math.min(100, Math.max(0, deadline - performance.now())));
    }
    throw new Error(
      `Enrollment helper tools/enroll-worker/dev.mjs did not prove readiness; exit=${proc.exitCode}`,
    );
  } catch (error) {
    await stop();
    throw error;
  }
}

export async function startIdentity(
  dir: string,
  identity: Awaited<ReturnType<typeof stageIdentityConfig>>,
) {
  const cwd = identity.cwd;
  const wrangler = path.join(cwd, "node_modules/.bin/wrangler");
  const persist = path.join(dir, "d1");
  const registry = path.join(dir, "registry");
  await mkdir(registry);
  const migrate = await checkedCmd(
    [wrangler, "d1", "migrations", "apply", "DB", "--local", "--persist-to", persist],
    { cwd, env: localWorkerEnv(registry) },
  );
  if (!migrate.stdout.includes("0001_init.sql"))
    throw new Error("Identity D1 migrations did not run");
  const varsFile = path.join(dir, "identity.vars");
  await Bun.write(varsFile, "\n");
  const worker = await startLocalWorker({ cwd, wrangler, persist, varsFile, registry });
  try {
    const helper = await startEnrollHelper(dir, cwd, registry);
    let secret: string;
    try {
      const device = "clever-girl-e2e-device";
      const operator = "clever-girl-e2e-operator";
      const enroll = async (operation: string, params: Record<string, string>) => {
        const response = await fetch(`${helper.url}/${operation}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-enroll-token": helper.enrollToken },
          body: JSON.stringify({ device, operator, project: IDENTITY_PROJECT, ...params }),
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok)
          throw new Error(`Identity helper /${operation} returned ${response.status}`);
        return response.json();
      };
      const enrolled = await enroll("enroll", { alias: "clever-girl-e2e" });
      if (
        !enrolled ||
        typeof enrolled !== "object" ||
        !("secret" in enrolled) ||
        typeof enrolled.secret !== "string" ||
        !enrolled.secret
      )
        throw new Error("Local enroll worker did not issue a device secret");
      secret = enrolled.secret;
      await enroll("grant", {});
      console.log(
        `RECEIPT local enroll Worker ${helper.url} granted the enrolled device access to ${IDENTITY_PROJECT}`,
      );
    } finally {
      await helper.stop();
    }
    const secretFile = path.join(dir, "identity-device");
    const badgeFile = path.join(dir, "identity-badge");
    const refreshFile = path.join(dir, "identity-refresh");
    await Bun.write(secretFile, secret);
    await chmod(secretFile, 0o600);
    console.log(
      `RECEIPT Identity wrangler dev --local ${worker.url}; D1 migrations applied at ${persist}`,
    );
    return {
      worker,
      secret,
      enrollToken: helper.enrollToken,
      enrollReadyProof: helper.enrollReadyProof,
      badgeFile,
      refreshFile,
      env: {
        PATH: process.env.PATH,
        CHAIN_IDENTITY_URL: worker.url,
        IDENTITY_DEVICE_SECRET_FILE: secretFile,
        IDENTITY_BADGE_FILE: badgeFile,
        IDENTITY_REFRESH_TOKEN_FILE: refreshFile,
      },
    };
  } catch (error) {
    await worker.stop();
    throw error;
  }
}

function localWorkerEnv(registry?: string) {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    CI: "1",
    FORCE_COLOR: "0",
    WRANGLER_SEND_METRICS: "false",
    CLOUDFLARE_TELEMETRY_DISABLED: "1",
    WRANGLER_REGISTRY_PATH: registry,
  };
}

export async function verifyReleaseTiming(
  config: string,
  dist: string,
  binaries: readonly string[],
  phases: readonly ("generate" | "--check" | "--release")[],
) {
  const files = async () => {
    if (!(await stat(dist).catch(() => undefined))) return [];
    return (await Array.fromAsync(new Bun.Glob("*").scan({ cwd: dist }))).sort();
  };
  for (const phase of phases) {
    const start = performance.now();
    const result = await generateActions(config, ...(phase === "generate" ? [] : [phase]));
    if (result.exitCode !== 0) throw new Error(result.stderr);
    console.log(
      `TIMING config=${path.basename(config)} mode=${phase} elapsed_ms=${Math.round(performance.now() - start)}`,
    );
    const emitted = await files();
    const expected =
      phase === "--release" ? binaries.flatMap((name) => [name, `${name}.sha256`]).sort() : [];
    if (JSON.stringify(emitted) !== JSON.stringify(expected))
      throw new Error(`${phase}: unexpected dist entries at ${dist}: ${emitted.join(",")}`);
    for (const name of phase === "--release" ? binaries : []) {
      const file = await stat(path.join(dist, name));
      if (!file.isFile() || (file.mode & 0o111) === 0 || file.size === 0)
        throw new Error(`Missing executable release artifact ${name}`);
    }
    console.log(
      `RECEIPT config=${path.basename(config)} mode=${phase} dist=${dist} files=${emitted.join(",") || "(empty)"}`,
    );
  }
}

export async function compileNetworkModules(configFile: string): Promise<void> {
  const config = await readGeneratorConfig(configFile);
  const configDir = path.dirname(configFile);
  for (const [id, input] of Object.entries(config.inputs)) {
    if (input.loader !== "module" || input.module_config?.compile !== true) continue;
    const request = ModuleRequestSchema.parse({
      protocol: "clever-girl-module/v1",
      mode: "generate",
      input_id: id,
      config_dir: configDir,
      module_config: input.module_config,
      release: true,
    });
    const result = await checkedCmd([process.execPath, NETWORK_CLI, "module-run"], {
      cwd: configDir,
      env: { PATH: process.env.PATH },
      stdinText: `${JSON.stringify(request)}\n`,
    });
    const manifest = ModuleResponseSchema.parse(JSON.parse(result.stdout));
    for (const entry of manifest.services) {
      const file = await stat(entry.command);
      if (!file.isFile() || (file.mode & 0o111) === 0 || file.size === 0)
        throw new Error(`Missing compiled network module for ${entry.service_id}`);
      const discover = await runRpc([entry.command, ...entry.argv_prefix], "rpc.discover", {}, {});
      const doc = await Bun.file(entry.openrpc_path).json();
      if (!Bun.deepEquals(discover.result, doc))
        throw new Error(`Compiled module discovery drifted for ${id}`);
    }
    console.log(
      `RECEIPT network module release input=${id} compiled discovery matched the emitted document`,
    );
  }
}
