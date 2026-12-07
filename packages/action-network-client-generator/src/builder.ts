import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  type CleverGirlConfigInput,
  type ConfigRefusal,
  type ResolvedConfig,
  type ResolvedServiceConfig,
  refusal,
  validateConfig,
} from "./config.ts";
import type { NormalizedOperation, NormalizedServiceContract } from "./contract.ts";
import type { JsonSchemaLike } from "./from-lua.ts";
import { toProgramJsonSchema } from "./json-schema.ts";
import { generateLua, type LuaActionTarget } from "./lua-generator.ts";
import type { RuntimeOperationSpec, RuntimeProgramSpec } from "./runtime-cli.ts";
import { inspectTrpcRouter } from "./trpc.ts";

/**
 * Builds one or more compiled client programs and the Lua actions that start them.
 *
 * `bundled` writes one program for every service; `unbundled` writes one program per
 * service. Both modes read each service's router or OpenAPI app from the module named
 * in the config, then embed the normalized contract in the program.
 */

export type BuildClientInput = {
  readonly config: CleverGirlConfigInput;
  readonly outDir: string;
  /**
   * When false, skip `bun build --compile`; entry files are still written and `binaries`
   * lists the paths the programs would have.
   */
  readonly compile?: boolean;
  /** Overrides the program path written into the Lua command. */
  readonly commandPath?: string;
  /** Cross-compile target for `bun build --compile`, e.g. `bun-linux-x64`. */
  readonly target?: string;
  /** Base directory for relative service module paths; defaults to the process cwd. */
  readonly baseDir?: string;
  /** When false, return the Lua content without writing it; used by `--check`. */
  readonly writeLua?: boolean;
};

export type BuiltBinary = {
  readonly name: string;
  readonly path: string;
  readonly serviceUuids: readonly string[];
};

export type BuiltLuaFile = {
  readonly path: string;
  readonly content: string;
  readonly sha256: string;
};

export type BuildClientResult =
  | {
      readonly ok: true;
      readonly binaries: readonly BuiltBinary[];
      readonly luaFiles: readonly BuiltLuaFile[];
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly message: string;
      readonly issues?: readonly ConfigRefusal[];
    };

const DEFAULT_BINARY_NAME = "action-network-client";
const MAX_COMPILE_MS = 180_000;

/** The exact argv used for `bun build --compile`; exported so callers can inspect it. */
export function resolveCompileArgs(entryPath: string, outfile: string, target?: string): string[] {
  return [
    "bun",
    "build",
    "--compile",
    "--no-compile-autoload-dotenv",
    "--no-compile-autoload-bunfig",
    ...(target !== undefined ? [`--target=${target}`] : []),
    "--outfile",
    outfile,
    entryPath,
  ];
}

function sha256Hex(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function sanitizeBinaryName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]/g, "-");
  // Trim by index: a regex such as /-+$/ takes quadratic time on a long run of dashes.
  let start = 0;
  let end = cleaned.length;
  while (cleaned[start] === "-") start += 1;
  while (end > start && cleaned[end - 1] === "-") end -= 1;
  return end > start ? cleaned.slice(start, Math.min(end, start + 128)) : DEFAULT_BINARY_NAME;
}

async function loadServiceExport(
  service: ResolvedServiceConfig,
  baseDir: string,
): Promise<unknown> {
  if (service.module === undefined) {
    throw new Error(`Service ${service.uuid} needs a module to read its contract`);
  }
  const modulePath = path.isAbsolute(service.module)
    ? service.module
    : path.resolve(baseDir, service.module);
  const moduleRecord = (await import(pathToFileURL(modulePath).href)) as Record<string, unknown>;
  const exportName = service.exportName ?? "default";
  if (Object.hasOwn(moduleRecord, exportName)) return moduleRecord[exportName];
  if (moduleRecord.router !== undefined) return moduleRecord.router;
  if (moduleRecord.app !== undefined) return moduleRecord.app;
  throw new Error(`Module ${modulePath} has no export "${exportName}"`);
}

export async function readContractForService(
  service: ResolvedServiceConfig,
  baseDir: string,
): Promise<NormalizedServiceContract> {
  const exported = await loadServiceExport(service, baseDir);
  if (service.interface === "openapi") {
    const { inspectOpenApiApp } = await import("./openapi.ts");
    // The service's own header names are reserved for it alone: a route's header
    // parameter with one of those names is never an action argument.
    return inspectOpenApiApp(exported as never, {
      reservedHeaderNames: Object.getOwnPropertyNames(service.headers),
    });
  }
  return inspectTrpcRouter(exported as never);
}

export function toRuntimeOperation(operation: NormalizedOperation): RuntimeOperationSpec {
  const inputJsonSchema = toProgramJsonSchema(operation.inputSchema, "input") as JsonSchemaLike;
  let outputJsonSchema: JsonSchemaLike | undefined;
  if (operation.outputSchema !== undefined) {
    try {
      outputJsonSchema = toProgramJsonSchema(operation.outputSchema, "output") as JsonSchemaLike;
    } catch {
      outputJsonSchema = undefined;
    }
  }
  return {
    name: operation.name,
    actionName: operation.actionName,
    mutating: operation.mutating,
    transport: operation.transport,
    inputJsonSchema,
    ...(outputJsonSchema !== undefined ? { outputJsonSchema } : {}),
  };
}

function runtimeSpecFor(
  config: ResolvedConfig,
  services: readonly ResolvedServiceConfig[],
  contracts: ReadonlyMap<string, NormalizedServiceContract>,
): RuntimeProgramSpec {
  return {
    userAgent: config.userAgent,
    services: services.map((service) => {
      const contract = contracts.get(service.uuid);
      if (contract === undefined) {
        throw new Error(`No contract was read for service ${service.uuid}`);
      }
      return {
        service,
        operations: contract.operations.map(toRuntimeOperation),
      };
    }),
  };
}

export function renderRuntimeEntry(
  spec: RuntimeProgramSpec,
  runtimeModuleUrl: string,
  versionName?: string,
): string {
  if (versionName === undefined) {
    return [
      `import { runRuntimeProgram } from ${JSON.stringify(runtimeModuleUrl)};`,
      "",
      `const spec = ${JSON.stringify(spec)};`,
      "",
      "runRuntimeProgram(spec)",
      "  .then((code) => {",
      "    process.exitCode = code;",
      "  })",
      "  .catch(() => {",
      '    process.stderr.write(JSON.stringify({ ok: false, error: "runtime_failure" }) + "\\n");',
      "    process.exitCode = 1;",
      "  });",
      "",
    ].join("\n");
  }
  const versionLine = `${JSON.stringify({ name: versionName, schemaVersion: 1 })}\n`;
  return [
    `import { runRuntimeProgram } from ${JSON.stringify(runtimeModuleUrl)};`,
    "",
    "const cliArgs = Bun.argv.slice(2);",
    'if (cliArgs.length === 1 && (cliArgs[0] === "--version" || cliArgs[0] === "-v")) {',
    `  process.stdout.write(${JSON.stringify(versionLine)});`,
    "} else {",
    `  const spec = ${JSON.stringify(spec)};`,
    "  runRuntimeProgram(spec)",
    "    .then((code) => {",
    "      process.exitCode = code;",
    "    })",
    "    .catch(() => {",
    '      process.stderr.write(JSON.stringify({ ok: false, error: "runtime_failure" }) + "\\n");',
    "      process.exitCode = 1;",
    "    });",
    "}",
    "",
  ].join("\n");
}

async function compileProgram(
  entryPath: string,
  outfile: string,
  target: string | undefined,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> {
  const proc = Bun.spawn(resolveCompileArgs(entryPath, outfile, target), {
    stdout: "pipe",
    stderr: "pipe",
    timeout: MAX_COMPILE_MS,
  });
  const [exitCode, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
  await new Response(proc.stdout).text();
  return exitCode === 0
    ? { ok: true }
    : { ok: false, message: stderr.trim().length > 0 ? stderr.trim() : "bun build failed" };
}

export type ProgramGroup = {
  readonly name: string;
  readonly services: readonly ResolvedServiceConfig[];
};

function planPrograms(config: ResolvedConfig): readonly ProgramGroup[] {
  const baseName = sanitizeBinaryName(config.binaryName ?? DEFAULT_BINARY_NAME);
  if (config.mode === "bundled") {
    return [{ name: baseName, services: config.services }];
  }
  return config.services.map((service) => ({
    name: sanitizeBinaryName(
      service.binaryName ?? `${baseName}-${service.name ?? service.uuid.slice(0, 8)}`,
    ),
    services: [service],
  }));
}

/**
 * Refuses each program whose final name an earlier one already has. Letter case is
 * ignored because two names that differ only by case are one file on some disks. Only
 * unbundled mode has more than one group, and there group `i` is service `i`.
 */
function duplicateProgramNames(groups: readonly ProgramGroup[]): readonly ConfigRefusal[] {
  const seen = new Set<string>();
  const issues: ConfigRefusal[] = [];
  for (const [index, group] of groups.entries()) {
    const name = group.name.toLowerCase();
    if (seen.has(name)) {
      issues.push(refusal("duplicate_binary_name", `services[${index}].binaryName`));
    }
    seen.add(name);
  }
  return issues;
}

function programCommandPath(outDir: string, name: string, commandPath: string | undefined): string {
  return commandPath !== undefined ? commandPath : path.join(outDir, "bin", name);
}

/** Resolves the Lua action targets, pairing each service with its contract and program command. */
export function luaTargetsFor(
  services: readonly ResolvedServiceConfig[],
  groups: readonly ProgramGroup[],
  contracts: ReadonlyMap<string, NormalizedServiceContract>,
  outDir: string,
  commandPath?: string,
): LuaActionTarget[] {
  const commandByService = new Map<string, string>();
  for (const group of groups) {
    const command = programCommandPath(outDir, group.name, commandPath);
    for (const service of group.services) {
      commandByService.set(service.uuid, command);
    }
  }
  return services.map((service) => {
    const contract = contracts.get(service.uuid);
    if (contract === undefined) throw new Error(`No contract for service ${service.uuid}`);
    return {
      service,
      contract,
      command: [
        commandByService.get(service.uuid) ?? path.join(outDir, "bin", DEFAULT_BINARY_NAME),
      ],
    };
  });
}

/**
 * Validates the config, reads every service's contract, builds the client program(s) and
 * writes one deterministic Lua file of Rex actions. Refusals return their codes and
 * fields; they never echo a credential.
 */
export async function buildClient(input: BuildClientInput): Promise<BuildClientResult> {
  const validated = validateConfig(input.config);
  if (!validated.ok) {
    return {
      ok: false,
      error: "invalid_config",
      message: "Configuration was refused",
      issues: validated.issues,
    };
  }
  const config = validated.config;
  const groups = planPrograms(config);
  const duplicateNames = duplicateProgramNames(groups);
  if (duplicateNames.length > 0) {
    return {
      ok: false,
      error: "invalid_config",
      message: "Configuration was refused",
      issues: duplicateNames,
    };
  }
  const baseDir = input.baseDir ?? process.cwd();
  const compile = input.compile !== false;

  const contracts = new Map<string, NormalizedServiceContract>();
  try {
    for (const service of config.services) {
      contracts.set(service.uuid, await readContractForService(service, baseDir));
    }
  } catch (error) {
    return {
      ok: false,
      error: "contract_read_failed",
      message: error instanceof Error ? error.message : String(error),
    };
  }

  try {
    const entryDir = path.join(input.outDir, ".entries");
    const binDir = path.join(input.outDir, "bin");
    await mkdir(entryDir, { recursive: true });
    await mkdir(binDir, { recursive: true });

    const runtimeModulePath = fileURLToPath(import.meta.resolve("./runtime-cli.ts"));
    const builtBinaries: BuiltBinary[] = [];

    for (const group of groups) {
      const programPath = path.join(binDir, group.name);
      const entryPath = path.join(entryDir, `${group.name}.ts`);
      const spec = runtimeSpecFor(config, group.services, contracts);
      await Bun.write(entryPath, renderRuntimeEntry(spec, runtimeModulePath));

      if (compile) {
        const compiled = await compileProgram(entryPath, programPath, input.target);
        if (!compiled.ok) {
          return { ok: false, error: "compile_failed", message: compiled.message };
        }
      }

      builtBinaries.push({
        name: group.name,
        path: programPath,
        serviceUuids: group.services.map((service) => service.uuid),
      });
    }

    const targets = luaTargetsFor(
      config.services,
      groups,
      contracts,
      input.outDir,
      input.commandPath,
    );

    const luaContent = generateLua(targets);
    const luaDir = path.join(input.outDir, "lua");
    const luaPath = path.join(luaDir, "actions.lua");
    if (input.writeLua !== false) {
      await mkdir(luaDir, { recursive: true });
      await Bun.write(luaPath, luaContent);
    }

    return {
      ok: true,
      binaries: builtBinaries,
      luaFiles: [{ path: luaPath, content: luaContent, sha256: sha256Hex(luaContent) }],
    };
  } catch (error) {
    return {
      ok: false,
      error: "generation_failed",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
