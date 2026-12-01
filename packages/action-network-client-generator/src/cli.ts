#!/usr/bin/env bun
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildClient } from "./builder.ts";
import type { CleverGirlConfigInput } from "./config.ts";

/**
 * `action-network-client-generator` command.
 *
 *   action-network-client-generator generate --config <file> [--out-dir <dir>]
 *        [--target bun-linux-x64] [--check] [--lua <path>] [--command <path>]
 *
 * The config module default-exports `defineConfig({...})` (or exports `config`). Each
 * service names the module that holds its tRPC router or OpenAPI app.
 */

type CliOptions = {
  readonly command: "generate";
  readonly configPath: string;
  readonly outDir: string;
  readonly target?: string;
  readonly check: boolean;
  readonly luaPath?: string;
  readonly commandPath?: string;
};

const USAGE = [
  "Usage: action-network-client-generator generate --config <file> [--out-dir <dir>]",
  "       [--target <bun-target>] [--check] [--lua <path>] [--command <path>]",
].join("\n");

function readFlagValue(args: readonly string[], index: number, flag: string): string {
  const value = args[index + 1];
  if (value === undefined || value.length === 0) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

function parseArgs(argv: readonly string[]): CliOptions {
  if (argv.length === 0) throw new Error(USAGE);
  const command = argv[0];
  if (command !== "generate") throw new Error(`Unknown command: ${command}\n${USAGE}`);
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
