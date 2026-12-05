import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";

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
