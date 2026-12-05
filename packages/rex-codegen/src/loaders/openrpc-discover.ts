import { stat } from "node:fs/promises";
import { z } from "zod";
import { type InputConfig, resolveExecutable } from "../config.ts";
import { openRpcToCliModel } from "../model.ts";
import { parseOpenRpcDocument } from "../openrpc.ts";
import type { SpecLoader } from "../registry.ts";
import { modelOptions } from "./openrpc.ts";

const discoverResponse = z.strictObject({
  jsonrpc: z.literal("2.0"),
  id: z.literal(1),
  result: z.unknown(),
});
const discoverRequest = '{"jsonrpc":"2.0","id":1,"method":"rpc.discover"}\n';
const maxResponseBytes = 16 * 1024 * 1024;

export async function credentialFreeArgv(argv: readonly string[], cwd: string): Promise<string[]> {
  const [command, ...args] = argv;
  if (!command) throw new Error("Expected a child executable");
  const local = resolveExecutable(cwd, command);
  const executable = local.includes("/") ? local : (Bun.which(local, { cwd }) ?? local);
  if (command === "bun" || executable === process.execPath) {
    return [process.execPath, "--no-env-file", ...args];
  }

  // Generated Bun scripts use env(1) to find Bun. Use this runtime explicitly so
  // the child can start with an empty environment and without loading dotenv.
  const file = await stat(executable).catch(() => undefined);
  if (file?.isFile() && (file.mode & 0o111) !== 0) {
    const header = await Bun.file(executable)
      .slice(0, 128)
      .text()
      .catch(() => "");
    const shebang = header.split("\n", 1)[0]?.trim() ?? "";
    if (/^#!\s*\/usr\/bin\/env\s+bun$/.test(shebang)) {
      return [process.execPath, "--no-env-file", executable, ...args];
    }
  }
  // Bun resolves bare names through PATH while preserving the original argv[0].
  return [local, ...args];
}

export async function readChildLine(
  argv: readonly string[],
  stdin: string,
  cwd: string,
  timeoutMs: number,
  label: string,
): Promise<unknown> {
  const controller = new AbortController();
  try {
    const child = Bun.spawn(await credentialFreeArgv(argv, cwd), {
      cwd,
      env: {},
      stdin: new Blob([stdin]),
      stdout: "pipe",
      stderr: "ignore",
      signal: controller.signal,
      timeout: timeoutMs,
      killSignal: "SIGKILL",
    });
    const reader = child.stdout.getReader();
    let timedOut = false;
    const deadline = setTimeout(() => {
      timedOut = true;
      controller.abort();
      // A descendant can retain stdout after the direct child has exited.
      void reader.cancel().catch(() => undefined);
    }, timeoutMs);
    let bytes = 0;
    let stdout = "";
    const decoder = new TextDecoder("utf-8", { fatal: true });
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxResponseBytes) throw new Error("response exceeds 16 MiB");
        stdout += decoder.decode(value, { stream: true });
      }
      stdout += decoder.decode();
    } catch {
      controller.abort();
      await reader.cancel().catch(() => undefined);
      throw new Error("failed to read bounded UTF-8 response");
    } finally {
      await child.exited;
      clearTimeout(deadline);
      reader.releaseLock();
    }
    if (timedOut || child.exitCode !== 0) {
      throw new Error("child exited unsuccessfully or timed out");
    }
    if (!stdout.endsWith("\n") || /[\r\n]/.test(stdout.slice(0, -1))) {
      throw new Error("expected exactly one newline-ended response");
    }
    try {
      return JSON.parse(stdout);
    } catch {
      throw new Error("invalid JSON response");
    }
  } catch (error) {
    if (error instanceof Error && !("code" in error)) {
      throw new Error(`${label}: ${error.message}`);
    }
    throw new Error(`${label}: could not start child`);
  }
}

export async function discoverOpenRpc(
  argv: readonly string[],
  cwd: string,
  timeoutMs: number,
  label: string,
) {
  const raw = await readChildLine(argv, discoverRequest, cwd, timeoutMs, label);
  const envelope = discoverResponse.safeParse(raw);
  if (!envelope.success || !Object.hasOwn(envelope.data, "result")) {
    throw new Error(`${label}: expected a JSON-RPC 2.0 result with id 1`);
  }
  return parseOpenRpcDocument(envelope.data.result);
}

export const openRpcDiscoverLoader: SpecLoader<InputConfig> = {
  kind: "openrpc-discover",
  async load(config, context) {
    const options = modelOptions(config, context);
    const document = await discoverOpenRpc(
      [options.command, ...(options.argvPrefix ?? [])],
      context.configDir,
      config.timeout_ms,
      "rpc.discover",
    );
    return openRpcToCliModel(document, { ...options, sourceKind: "openrpc-discover" });
  },
};
