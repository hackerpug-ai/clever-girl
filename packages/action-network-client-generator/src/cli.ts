#!/usr/bin/env bun
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildClient } from "./builder.ts";
import type { CleverGirlConfigInput } from "./config.ts";
import { runNetworkModule } from "./network-module.ts";
import { emitOpenRpcFromFile, type OpenRpcInfoInput } from "./openrpc-emitter.ts";
import { buildRexModule, findExtraManagedModuleFiles, type RexModuleSource } from "./rex-module.ts";

/**
 * `action-network-client-generator` command.
 *
 *   action-network-client-generator generate --config <file> [--out-dir <dir>]
 *        [--target bun-linux-x64] [--check] [--lua <path>] [--command <path>]
 *
 *   action-network-client-generator module --name <name> --config <file> [--config <file> ...]
 *        --out-dir <dir> [--bun <absolute path>] [--exclude <action> ...]
 *        [--reserve <action> ...] [--forward-env <NAME> ...] [--check]
 *
 *   action-network-client-generator emit-openrpc --kind <openapi|trpc> --input <path>
 *        [--export <name>] [--out <path>] [--title <title>] [--doc-version <version>]
 *        [--description <text>] [--auth-scheme <name>]... [--reserved-header <name>]...
 *        [--trpc-openapi] [--check]
 *
 *   action-network-client-generator module-run
 *        Reads one `clever-girl-module/v1` JSON request on stdin and writes one
 *        `clever-girl-module/v1` JSON response line on stdout.
 *
 * The config module default-exports `defineConfig({...})` (or exports `config`). Each
 * service names the module that holds its tRPC router or OpenAPI app.
 */

type GenerateCliOptions = {
  readonly command: "generate";
  readonly configPath: string;
  readonly outDir: string;
  readonly target?: string;
  readonly check: boolean;
  readonly luaPath?: string;
  readonly commandPath?: string;
};

type ModuleCliOptions = {
  readonly command: "module";
  readonly name: string;
  readonly configPaths: readonly string[];
  readonly outDir: string;
  readonly bunPath?: string;
  readonly exclude: readonly string[];
  readonly reserved: readonly string[];
  readonly forwardEnv: readonly string[];
  readonly check: boolean;
};

type EmitOpenRpcCliOptions = {
  readonly command: "emit-openrpc";
  readonly kind: "openapi" | "trpc";
  readonly inputPath: string;
  readonly exportName?: string;
  readonly outPath?: string;
  readonly title?: string;
  readonly docVersion?: string;
  readonly description?: string;
  readonly authSchemes: readonly string[];
  readonly reservedHeaderNames: readonly string[];
  readonly trpcOpenApi: boolean;
  readonly check: boolean;
};

type ModuleRunCliOptions = {
  readonly command: "module-run";
};

type CliOptions =
  | GenerateCliOptions
  | ModuleCliOptions
  | EmitOpenRpcCliOptions
  | ModuleRunCliOptions;

const MAX_MODULE_REQUEST_BYTES = 16 * 1024 * 1024;

const USAGE = [
  "Usage: action-network-client-generator generate --config <file> [--out-dir <dir>]",
  "         [--target <bun-target>] [--check] [--lua <path>] [--command <path>]",
  "       action-network-client-generator module --name <name> --config <file> [--config <file> ...]",
  "         --out-dir <dir> [--bun <absolute path>] [--exclude <action> ...] [--reserve <action> ...]",
  "         [--forward-env <NAME> ...] [--check]",
  "       action-network-client-generator emit-openrpc --kind <openapi|trpc> --input <path>",
  "       [--export <name>] [--out <path>] [--title <title>] [--doc-version <version>]",
  "       [--description <text>] [--auth-scheme <name>]... [--reserved-header <name>]...",
  "       [--trpc-openapi] [--check]",
  "       action-network-client-generator module-run",
].join("\n");

class ModuleArgError extends Error {}

function readFlagValue(args: readonly string[], index: number, flag: string): string {
  const value = args[index + 1];
  if (value === undefined || value.length === 0) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

function readModuleFlagValue(args: readonly string[], index: number, flag: string): string {
  const value = args[index + 1];
  if (value === undefined || value.length === 0) {
    throw new ModuleArgError(`Missing value for ${flag}`);
  }
  return value;
}

function parseGenerateArgs(argv: readonly string[]): GenerateCliOptions {
  let configPath: string | undefined;
  let outDir = "dist";
  let target: string | undefined;
  let check = false;
  let luaPath: string | undefined;
  let commandPath: string | undefined;

  for (let index = 1; index < argv.length; index += 1) {
    const token = argv[index] ?? "";
    switch (token) {
      case "--config":
        configPath = readFlagValue(argv, index, token);
        index += 1;
        break;
      case "--out-dir":
        outDir = readFlagValue(argv, index, token);
        index += 1;
        break;
      case "--target":
        target = readFlagValue(argv, index, token);
        index += 1;
        break;
      case "--lua":
        luaPath = readFlagValue(argv, index, token);
        index += 1;
        break;
      case "--command":
        commandPath = readFlagValue(argv, index, token);
        index += 1;
        break;
      case "--check":
        check = true;
        break;
      default:
        throw new Error(`Unknown flag: ${token}\n${USAGE}`);
    }
  }

  if (configPath === undefined) throw new Error(`Missing --config\n${USAGE}`);
  return {
    command: "generate",
    configPath,
    outDir,
    ...(target !== undefined ? { target } : {}),
    check,
    ...(luaPath !== undefined ? { luaPath } : {}),
    ...(commandPath !== undefined ? { commandPath } : {}),
  };
}

function parseModuleArgs(argv: readonly string[]): ModuleCliOptions {
  let name: string | undefined;
  const configPaths: string[] = [];
  let outDir: string | undefined;
  let bunPath: string | undefined;
  const exclude: string[] = [];
  const reserved: string[] = [];
  const forwardEnv: string[] = [];
  let check = false;

  for (let index = 1; index < argv.length; index += 1) {
    const token = argv[index] ?? "";
    switch (token) {
      case "--name":
        name = readModuleFlagValue(argv, index, token);
        index += 1;
        break;
      case "--config":
        configPaths.push(readModuleFlagValue(argv, index, token));
        index += 1;
        break;
      case "--out-dir":
        outDir = readModuleFlagValue(argv, index, token);
        index += 1;
        break;
      case "--bun":
        bunPath = readModuleFlagValue(argv, index, token);
        index += 1;
        break;
      case "--exclude":
        exclude.push(readModuleFlagValue(argv, index, token));
        index += 1;
        break;
      case "--reserve":
        reserved.push(readModuleFlagValue(argv, index, token));
        index += 1;
        break;
      case "--forward-env":
        forwardEnv.push(readModuleFlagValue(argv, index, token));
        index += 1;
        break;
      case "--check":
        check = true;
        break;
      default:
        throw new ModuleArgError(`Unknown flag: ${token}`);
    }
  }

  if (name === undefined) throw new ModuleArgError("Missing --name");
  if (configPaths.length === 0) throw new ModuleArgError("Missing --config");
  if (outDir === undefined) throw new ModuleArgError("Missing --out-dir");

  return {
    command: "module",
    name,
    configPaths,
    outDir,
    ...(bunPath !== undefined ? { bunPath } : {}),
    exclude,
    reserved,
    forwardEnv,
    check,
  };
}

function parseEmitOpenRpcArgs(argv: readonly string[]): EmitOpenRpcCliOptions {
  let kind: "openapi" | "trpc" | undefined;
  let inputPath: string | undefined;
  let exportName: string | undefined;
  let outPath: string | undefined;
  let title: string | undefined;
  let docVersion: string | undefined;
  let description: string | undefined;
  const authSchemes: string[] = [];
  const reservedHeaderNames: string[] = [];
  let trpcOpenApi = false;
  let check = false;

  for (let index = 1; index < argv.length; index += 1) {
    const token = argv[index] ?? "";
    switch (token) {
      case "--kind": {
        const rawKind = readFlagValue(argv, index, token);
        if (rawKind !== "openapi" && rawKind !== "trpc") {
          throw new Error(`Invalid --kind: expected "openapi" or "trpc"\n${USAGE}`);
        }
        kind = rawKind;
        index += 1;
        break;
      }
      case "--input":
        inputPath = readFlagValue(argv, index, token);
        index += 1;
        break;
      case "--export":
        exportName = readFlagValue(argv, index, token);
        index += 1;
        break;
      case "--out":
        outPath = readFlagValue(argv, index, token);
        index += 1;
        break;
      case "--title":
        title = readFlagValue(argv, index, token);
        index += 1;
        break;
      case "--doc-version":
        docVersion = readFlagValue(argv, index, token);
        index += 1;
        break;
      case "--description":
        description = readFlagValue(argv, index, token);
        index += 1;
        break;
      case "--auth-scheme":
        authSchemes.push(readFlagValue(argv, index, token));
        index += 1;
        break;
      case "--reserved-header":
        reservedHeaderNames.push(readFlagValue(argv, index, token));
        index += 1;
        break;
      case "--trpc-openapi":
        trpcOpenApi = true;
        break;
      case "--check":
        check = true;
        break;
      default:
        throw new Error(`Unknown flag: ${token}\n${USAGE}`);
    }
  }

  if (inputPath === undefined) throw new Error(`Missing --input\n${USAGE}`);
  if (kind === undefined) {
    const ext = path.extname(inputPath).toLowerCase();
    if (ext === ".json" || ext === ".yaml" || ext === ".yml") {
      kind = "openapi";
    } else {
      throw new Error(`Missing --kind\n${USAGE}`);
    }
  }
  if (trpcOpenApi && kind !== "openapi") {
    throw new Error(`--trpc-openapi requires --kind openapi\n${USAGE}`);
  }
  if (check && outPath === undefined) {
    throw new Error(`--check requires --out <path>\n${USAGE}`);
  }

  return {
    command: "emit-openrpc",
    kind,
    inputPath,
    ...(exportName !== undefined ? { exportName } : {}),
    ...(outPath !== undefined ? { outPath } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(docVersion !== undefined ? { docVersion } : {}),
    ...(description !== undefined ? { description } : {}),
    authSchemes,
    reservedHeaderNames,
    trpcOpenApi,
    check,
  };
}

function parseArgs(argv: readonly string[]): CliOptions {
  if (argv.length === 0) throw new Error(USAGE);
  const command = argv[0];
  if (command === "generate") return parseGenerateArgs(argv);
  if (command === "module") return parseModuleArgs(argv);
  if (command === "emit-openrpc") return parseEmitOpenRpcArgs(argv);
  if (command === "module-run") {
    if (argv.length > 1) {
      throw new Error(`module-run accepts no arguments\n${USAGE}`);
    }
    return { command: "module-run" };
  }
  throw new Error(`Unknown command: ${command}\n${USAGE}`);
}

async function readBoundedStdinUtf8(maxBytes: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of Bun.stdin.stream()) {
    total += chunk.byteLength;
    if (total > maxBytes) {
      throw new Error("module-run request exceeds maximum allowed stdin size");
    }
    chunks.push(chunk);
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(combined);
}

async function runModuleRun(): Promise<number> {
  const rawText = await readBoundedStdinUtf8(MAX_MODULE_REQUEST_BYTES);
  const trimmed = rawText.trim();
  if (trimmed.length === 0) {
    throw new Error("module-run requires a clever-girl-module/v1 JSON request on stdin");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error("module-run stdin was not valid JSON");
  }
  const response = await runNetworkModule(parsed);
  await Bun.write(Bun.stdout, `${JSON.stringify(response)}\n`);
  return 0;
}

async function runEmitOpenRpc(options: EmitOpenRpcCliOptions): Promise<number> {
  const infoOverride: Partial<OpenRpcInfoInput> = {
    ...(options.title !== undefined ? { title: options.title } : {}),
    ...(options.docVersion !== undefined ? { version: options.docVersion } : {}),
    ...(options.description !== undefined ? { description: options.description } : {}),
  };

  const emitted = await emitOpenRpcFromFile(options.inputPath, {
    kind: options.kind,
    ...(options.exportName !== undefined ? { exportName: options.exportName } : {}),
    ...(Object.keys(infoOverride).length > 0 ? { info: infoOverride } : {}),
    ...(options.authSchemes.length > 0 ? { authSchemes: options.authSchemes } : {}),
    ...(options.reservedHeaderNames.length > 0
      ? { reservedHeaderNames: options.reservedHeaderNames }
      : {}),
    ...(options.trpcOpenApi ? { trpcOpenApi: true } : {}),
  });

  if (options.check && options.outPath !== undefined) {
    const targetFile = Bun.file(options.outPath);
    if (!(await targetFile.exists()) || (await targetFile.text()) !== emitted.json) {
      process.stderr.write(`OpenRPC drift detected: ${options.outPath}\n`);
      return 1;
    }
    process.stdout.write(`${JSON.stringify({ ok: true, checked: options.outPath })}\n`);
    return 0;
  }

  if (options.outPath !== undefined) {
    await mkdir(path.dirname(path.resolve(options.outPath)), { recursive: true });
    await Bun.write(options.outPath, emitted.json);
    return 0;
  }

  process.stdout.write(emitted.json);
  return 0;
}
async function loadConfig(configPath: string): Promise<CleverGirlConfigInput> {
  const moduleRecord = (await import(pathToFileURL(path.resolve(configPath)).href)) as Record<
    string,
    unknown
  >;
  const candidate =
    moduleRecord.default ?? moduleRecord.config ?? moduleRecord.cleverGirl ?? undefined;
  if (candidate === undefined) {
    throw new Error(`Config module ${configPath} must export default, config or cleverGirl`);
  }
  return candidate as CleverGirlConfigInput;
}

function writeModuleRefusal(
  error: string,
  message: string,
  issues?: readonly { readonly code: string; readonly field: string; readonly message: string }[],
): void {
  process.stderr.write(
    `${JSON.stringify({
      ok: false,
      error,
      message,
      ...(issues !== undefined ? { issues } : {}),
    })}\n`,
  );
}

async function runGenerate(options: GenerateCliOptions): Promise<number> {
  const config = await loadConfig(options.configPath);
  const configDir = path.dirname(path.resolve(options.configPath));

  if (options.check) {
    const built = await buildClient({
      config,
      outDir: options.outDir,
      compile: false,
      writeLua: false,
      baseDir: configDir,
      ...(options.commandPath !== undefined ? { commandPath: options.commandPath } : {}),
    });
    if (!built.ok) {
      process.stderr.write(`${built.message}\n`);
      return 1;
    }
    const luaFile = built.luaFiles[0];
    if (luaFile === undefined) return 1;
    const targetPath = options.luaPath ?? luaFile.path;
    const file = Bun.file(targetPath);
    if (!(await file.exists()) || (await file.text()) !== luaFile.content) {
      process.stderr.write(`generated Lua drift detected: ${targetPath}\n`);
      return 1;
    }
    process.stdout.write(`${JSON.stringify({ ok: true, checked: targetPath })}\n`);
    return 0;
  }

  const built = await buildClient({
    config,
    outDir: options.outDir,
    baseDir: configDir,
    ...(options.target !== undefined ? { target: options.target } : {}),
    ...(options.commandPath !== undefined ? { commandPath: options.commandPath } : {}),
  });
  if (!built.ok) {
    process.stderr.write(
      `${JSON.stringify({ ok: false, error: built.error, issues: built.issues })}\n`,
    );
    return 1;
  }

  if (options.luaPath !== undefined) {
    const luaFile = built.luaFiles[0];
    if (luaFile !== undefined) await Bun.write(options.luaPath, luaFile.content);
  }

  process.stdout.write(
    `${JSON.stringify({
      ok: true,
      binaries: built.binaries.map((binary) => ({
        name: binary.name,
        path: binary.path,
        serviceUuids: binary.serviceUuids,
      })),
      lua: built.luaFiles.map((file) => ({
        path: options.luaPath ?? file.path,
        sha256: file.sha256,
      })),
    })}\n`,
  );
  return 0;
}

async function runModule(options: ModuleCliOptions): Promise<number> {
  const sources: RexModuleSource[] = [];
  for (const configPath of options.configPaths) {
    let config: CleverGirlConfigInput;
    try {
      config = await loadConfig(configPath);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      writeModuleRefusal("config_load_failed", message);
      return 1;
    }
    sources.push({ config, baseDir: path.dirname(path.resolve(configPath)) });
  }

  const built = await buildRexModule({
    name: options.name,
    sources,
    outDir: options.outDir,
    ...(options.bunPath !== undefined ? { bunPath: options.bunPath } : {}),
    exclude: options.exclude,
    reserved: options.reserved,
    forwardEnv: options.forwardEnv,
    write: !options.check,
  });
  if (!built.ok) {
    writeModuleRefusal(built.error, built.message, built.issues);
    return 1;
  }

  if (options.check) {
    const drifted: string[] = [];
    for (const file of built.files) {
      const onDisk = Bun.file(file.path);
      if (!(await onDisk.exists())) {
        drifted.push(file.path);
        continue;
      }
      let diskBytes: Uint8Array;
      try {
        diskBytes = await onDisk.bytes();
      } catch {
        drifted.push(file.path);
        continue;
      }
      if (Buffer.compare(diskBytes, file.bytes) !== 0) {
        drifted.push(file.path);
      }
    }
    const expectedNames = new Set(built.files.map((file) => path.basename(file.path)));
    let extras: string[];
    try {
      extras = await findExtraManagedModuleFiles(options.outDir, expectedNames);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      writeModuleRefusal("check_failed", message);
      return 1;
    }
    for (const rel of extras) {
      drifted.push(path.join(options.outDir, rel));
    }
    if (drifted.length > 0) {
      for (const driftedPath of drifted) {
        process.stderr.write(`generated module drift detected: ${driftedPath}\n`);
      }
      return 1;
    }
  }

  process.stdout.write(
    `${JSON.stringify({
      ok: true,
      module: options.name,
      actions: built.actions.length,
      files: built.files.map((file) => ({
        path: file.path,
        sha256: file.sha256,
        bytes: file.bytes.byteLength,
      })),
    })}\n`,
  );
  return 0;
}

async function run(argv: readonly string[]): Promise<number> {
  let options: CliOptions;
  try {
    options = parseArgs(argv);
  } catch (error) {
    if (error instanceof ModuleArgError) {
      writeModuleRefusal("invalid_arguments", error.message);
      return 1;
    }
    throw error;
  }
  if (options.command === "emit-openrpc") {
    return runEmitOpenRpc(options);
  }
  if (options.command === "module-run") {
    return runModuleRun();
  }
  return options.command === "module" ? runModule(options) : runGenerate(options);
}

if (import.meta.main) {
  run(process.argv.slice(2))
    .then((code) => {
      process.exit(code);
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`${message}\n`);
      process.exit(1);
    });
}
