#!/usr/bin/env bun
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildClient } from "./builder.ts";
import type { CleverGirlConfigInput } from "./config.ts";
import { emitOpenRpcFromFile, type OpenRpcInfoInput } from "./openrpc-emitter.ts";

/**
 * `action-network-client-generator` command.
 *
 *   action-network-client-generator generate --config <file> [--out-dir <dir>]
 *        [--target bun-linux-x64] [--check] [--lua <path>] [--command <path>]
 *
 *   action-network-client-generator emit-openrpc --kind <openapi|trpc> --input <path>
 *        [--export <name>] [--out <path>] [--title <title>] [--doc-version <version>]
 *        [--description <text>] [--auth-scheme <name>]... [--reserved-header <name>]...
 *        [--trpc-openapi] [--check]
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

type CliOptions = GenerateCliOptions | EmitOpenRpcCliOptions;

const USAGE = [
  "Usage: action-network-client-generator generate --config <file> [--out-dir <dir>]",
  "       [--target <bun-target>] [--check] [--lua <path>] [--command <path>]",
  "       action-network-client-generator emit-openrpc --kind <openapi|trpc> --input <path>",
  "       [--export <name>] [--out <path>] [--title <title>] [--doc-version <version>]",
  "       [--description <text>] [--auth-scheme <name>]... [--reserved-header <name>]...",
  "       [--trpc-openapi] [--check]",
].join("\n");

function readFlagValue(args: readonly string[], index: number, flag: string): string {
  const value = args[index + 1];
  if (value === undefined || value.length === 0) {
    throw new Error(`Missing value for ${flag}`);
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
  if (command === "emit-openrpc") return parseEmitOpenRpcArgs(argv);
  throw new Error(`Unknown command: ${command}\n${USAGE}`);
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

async function run(argv: readonly string[]): Promise<number> {
  const options = parseArgs(argv);
  if (options.command === "emit-openrpc") {
    return runEmitOpenRpc(options);
  }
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
