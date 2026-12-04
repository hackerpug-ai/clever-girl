import crypto from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const PACKAGE_ROOT = path.resolve(import.meta.dir, "..");
const TRPC_SERVER_IMPORT = path.resolve(PACKAGE_ROOT, "node_modules", "@trpc/server");
const ZOD_IMPORT = path.resolve(PACKAGE_ROOT, "node_modules", "zod");

export type ManagedProc = {
  readonly proc: Bun.Subprocess;
  readonly controller: AbortController;
  readonly output: () => string;
};

const tempDirs: string[] = [];
const activeProcs: ManagedProc[] = [];

export async function stopManagedProcs(): Promise<void> {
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
}

export async function removeTempDirs(): Promise<void> {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

export function makeUuidV4(): string {
  return crypto.randomUUID().toLowerCase();
}

export function makeRuntimeToken(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(16).toString("hex")}`;
}

export function sha256Hex(content: string): string {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

export async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

export async function writeManyOpsRouter(dir: string, count: number): Promise<string> {
  const routerPath = path.join(dir, "router.ts");
  const procs = Array.from(
    { length: count },
    (_, i) => `  op_${i + 1}: t.procedure.input(z.object({})).query(() => ({ ok: true })),`,
  ).join("\n");
  await Bun.write(
    routerPath,
    [
      `import { initTRPC } from ${JSON.stringify(TRPC_SERVER_IMPORT)};`,
      `import { z } from ${JSON.stringify(ZOD_IMPORT)};`,
      "const t = initTRPC.create({ isDev: false });",
      "export const router = t.router({",
      procs,
      "});",
      "",
    ].join("\n"),
  );
  return routerPath;
}

export async function runCmd(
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

export function spawnManaged(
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

export async function startIsolatedRex(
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

export function luaToolSkip(tool: string | null): boolean {
  return tool === null && process.env.CI === "true" && process.env.REQUIRE_REX !== "1";
}
