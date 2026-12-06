import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readContractForService, renderRuntimeEntry, toRuntimeOperation } from "./builder.ts";
import {
  type CleverGirlConfigInput,
  type ConfigRefusal,
  DEFAULT_USER_AGENT,
  type ResolvedServiceConfig,
  type ResolvedValueSource,
  refusal,
  validateConfig,
} from "./config.ts";
import type { NormalizedOperation, NormalizedServiceContract } from "./contract.ts";
import { hasAsciiControl } from "./destination-url.ts";
import {
  forwardEnvRefusal,
  generateLua,
  type LuaActionTarget,
  serviceActionPrefix,
} from "./lua-generator.ts";
import { isRexActionName, MAX_ACTION_SEGMENT_LENGTH } from "./rex-action-name.ts";
import type { RuntimeProgramSpec, RuntimeServiceSpec } from "./runtime-cli.ts";

/**
 * Builds one Kamino Rex module folder (`manifest.json`, `<name>.lua`, `<name>.js`)
 * from one or more service configurations.
 *
 * The module rules and caps mirror Kamino's exports (`REX_MODULE_NAME`,
 * `REX_MODULE_ENTRY`, `REX_MODULE_MAX_ACTIONS`, `REX_FILE_MAX_BYTES`,
 * `REX_FOLDER_MAX_BYTES`). All three files are assembled and validated in memory
 * before any of them is written to outDir (bundling uses a temporary entry file
 * under os.tmpdir(), removed afterwards).
 */

export const DEFAULT_KAMINO_BUN_PATH = "/usr/local/libexec/kamino-bun/bun";
export const REX_MODULE_MANIFEST = "manifest.json";
export const REX_MODULE_NAME = /^[a-z0-9_][a-z0-9_-]{0,31}$/;
export const REX_MODULE_ENTRY =
  /^([a-z0-9_][a-z0-9_-]{0,63}\/){0,5}[a-z0-9_][a-z0-9_-]{0,63}\.lua$/;
export const REX_MODULE_MAX_ACTIONS = 128;
export const REX_FILE_MAX_BYTES = 524_288;
export const REX_FOLDER_MAX_BYTES = 786_432;

const REX_MODULE_ACTION_NAME = /^[a-z0-9_]{1,64}$/;
const REX_MODULE_MANAGED_EXTENSIONS = [".lua", ".js", ".mjs", ".json"] as const;

export type RexModuleSource = {
  readonly config: CleverGirlConfigInput;
  /** The folder that this config's relative `module` paths resolve against: its own file's folder. */
  readonly baseDir: string;
};

export type BuildRexModuleInput = {
  readonly name: string;
  readonly sources: readonly RexModuleSource[];
  readonly outDir: string;
  readonly bunPath?: string;
  readonly exclude?: readonly string[];
  readonly reserved?: readonly string[];
  /** Rex environment variables the module's helper may read; see `GenerateLuaModuleOptions`. */
  readonly forwardEnv?: readonly string[];
  readonly write?: boolean;
};

export type BuiltRexModuleFile = {
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly sha256: string;
};

export type BuildRexModuleResult =
  | {
      readonly ok: true;
      readonly files: readonly BuiltRexModuleFile[];
      readonly actions: readonly string[];
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly message: string;
      readonly issues?: readonly ConfigRefusal[];
    };

type ResolvedModuleEntry = {
  readonly service: ResolvedServiceConfig;
  readonly baseDir: string;
};

type PreparedService = {
  readonly service: ResolvedServiceConfig;
  readonly contract: NormalizedServiceContract;
  readonly excludedOperationNames: ReadonlySet<string>;
};

function compareCodePoint(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sha256HexBytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isManagedModuleFile(name: string): boolean {
  const lower = name.toLowerCase();
  return REX_MODULE_MANAGED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * Lists every `.lua`, `.js`, `.mjs` or `.json` file under `outDir` whose relative
 * POSIX path is not in `expectedRelativePaths`, sorted by UTF-16 code unit
 * (JavaScript string `<`).
 */
export async function findExtraManagedModuleFiles(
  outDir: string,
  expectedRelativePaths: ReadonlySet<string>,
): Promise<string[]> {
  let rootStat: Awaited<ReturnType<typeof lstat>>;
  try {
    rootStat = await lstat(outDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  if (!rootStat.isDirectory()) {
    throw new Error(`Module output path ${outDir} exists and is not a directory`);
  }

  const extras: string[] = [];
  const walk = async (dir: string, prefix: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const rel = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(path.join(dir, entry.name), rel);
      } else if (isManagedModuleFile(entry.name) && !expectedRelativePaths.has(rel)) {
        extras.push(rel);
      }
    }
  };
  await walk(outDir, "");
  return extras.sort(compareCodePoint);
}

function stripBuildOnlyServiceFields(
  service: ResolvedServiceConfig,
  excludedOperationNames: ReadonlySet<string>,
): ResolvedServiceConfig {
  const {
    module: _module,
    exportName: _exportName,
    binaryName: _binaryName,
    operationAuth,
    ...rest
  } = service;
  if (operationAuth === undefined) return rest;
  const keptAuth: Record<string, ResolvedValueSource | null> = {};
  let count = 0;
  for (const [opName, source] of Object.entries(operationAuth)) {
    if (excludedOperationNames.has(opName)) continue;
    keptAuth[opName] = source;
    count += 1;
  }
  return count > 0 ? { ...rest, operationAuth: keptAuth } : rest;
}

function validateModuleInputs(input: BuildRexModuleInput):
  | {
      readonly ok: true;
      readonly bunPath: string;
      readonly entryFile: string;
      readonly bundleFile: string;
    }
  | { readonly ok: false; readonly error: string; readonly message: string } {
  if (typeof input.name !== "string" || !REX_MODULE_NAME.test(input.name)) {
    return {
      ok: false,
      error: "invalid_module_name",
      message: `Module name ${JSON.stringify(input.name)} must match ${REX_MODULE_NAME.source}`,
    };
  }
  const entryFile = `${input.name}.lua`;
  if (!REX_MODULE_ENTRY.test(entryFile)) {
    return {
      ok: false,
      error: "invalid_module_name",
      message: `Module entry ${entryFile} must match ${REX_MODULE_ENTRY.source}`,
    };
  }
  const bunPath = input.bunPath ?? DEFAULT_KAMINO_BUN_PATH;
  if (typeof bunPath !== "string" || !bunPath.startsWith("/") || hasAsciiControl(bunPath)) {
    return {
      ok: false,
      error: "invalid_bun_path",
      message: `--bun path must be an absolute path: ${JSON.stringify(bunPath)}`,
    };
  }
  if (!Array.isArray(input.sources) || input.sources.length === 0) {
    return {
      ok: false,
      error: "empty_sources",
      message: "At least one --config source is required",
    };
  }
  if (typeof input.outDir !== "string" || input.outDir.trim().length === 0) {
    return {
      ok: false,
      error: "invalid_out_dir",
      message: "--out-dir must be a non-empty directory path",
    };
  }
  return { ok: true, bunPath, entryFile, bundleFile: `${input.name}.js` };
}

function withoutInlineAuthOptIn(raw: CleverGirlConfigInput): CleverGirlConfigInput {
  const copy: Record<string, unknown> = {};
  for (const key of Object.getOwnPropertyNames(raw)) {
    copy[key] = (raw as Record<string, unknown>)[key];
  }
  copy.allowInlineAuthValues = false;
  return copy as unknown as CleverGirlConfigInput;
}

function collectResolvedInlineAuthIssues(
  services: readonly ResolvedServiceConfig[],
): ConfigRefusal[] {
  const issues: ConfigRefusal[] = [];
  for (const [serviceIndex, service] of services.entries()) {
    if (service.auth?.kind === "value") {
      issues.push(refusal("inline_auth_forbidden", `services[${serviceIndex}].auth`));
    }
    if (service.operationAuth !== undefined) {
      for (const [opName, opAuth] of Object.entries(service.operationAuth)) {
        if (opAuth !== null && opAuth.kind === "value") {
          issues.push(
            refusal("inline_auth_forbidden", `services[${serviceIndex}].operationAuth.${opName}`),
          );
        }
      }
    }
  }
  return issues;
}

function refusedSource(
  sourceIndex: number,
  issues: readonly ConfigRefusal[],
): {
  readonly ok: false;
  readonly error: "invalid_config";
  readonly message: string;
  readonly issues: readonly ConfigRefusal[];
} {
  const detail = issues.map((issue) => `${issue.code} at ${issue.field}`).join("; ");
  return {
    ok: false,
    error: "invalid_config",
    message: `Configuration at source[${sourceIndex}] was refused: ${detail}`,
    issues,
  };
}

function validateAndCollectServices(sources: readonly RexModuleSource[]):
  | { readonly ok: true; readonly entries: readonly ResolvedModuleEntry[] }
  | {
      readonly ok: false;
      readonly error: string;
      readonly message: string;
      readonly issues?: readonly ConfigRefusal[];
    } {
  const seenUuids = new Set<string>();
  const entries: ResolvedModuleEntry[] = [];
  for (const [sourceIndex, source] of sources.entries()) {
    const validated = validateConfig(source.config);
    if (!validated.ok) {
      return refusedSource(sourceIndex, validated.issues);
    }
    // Rex modules never embed literal bearer values, even when a config opts into
    // `allowInlineAuthValues` for `generate`.
    const inlineIssues: ConfigRefusal[] = [];
    if (validated.config.allowInlineAuthValues) {
      const strictCheck = validateConfig(withoutInlineAuthOptIn(source.config));
      if (!strictCheck.ok) {
        inlineIssues.push(...strictCheck.issues);
      }
    }
    if (inlineIssues.length === 0) {
      inlineIssues.push(...collectResolvedInlineAuthIssues(validated.config.services));
    }
    if (inlineIssues.length > 0) {
      return refusedSource(sourceIndex, inlineIssues);
    }
    for (const service of validated.config.services) {
      if (seenUuids.has(service.uuid)) {
        return {
          ok: false,
          error: "duplicate_service_uuid",
          message: `Duplicate service uuid across configs: ${service.uuid}`,
        };
      }
      seenUuids.add(service.uuid);
      entries.push({ service, baseDir: source.baseDir });
    }
  }
  return { ok: true, entries };
}

function filterAndValidateActions(
  entries: readonly ResolvedModuleEntry[],
  contracts: ReadonlyMap<string, NormalizedServiceContract>,
  exclude: readonly string[],
  reserved: readonly string[],
):
  | {
      readonly ok: true;
      readonly prepared: readonly PreparedService[];
      readonly actions: readonly string[];
    }
  | { readonly ok: false; readonly error: string; readonly message: string } {
  const seenGenerated = new Set<string>();
  const excludeSet = new Set(exclude);
  const reservedSet = new Set(reserved);
  const prepared: PreparedService[] = [];
  const keptActions: string[] = [];

  for (const { service } of entries) {
    const contract = contracts.get(service.uuid);
    if (contract === undefined) {
      return {
        ok: false,
        error: "contract_read_failed",
        message: `No contract was read for service ${service.uuid}`,
      };
    }
    const prefix = serviceActionPrefix(service);
    const keptOps: NormalizedOperation[] = [];
    const excludedOpNames = new Set<string>();

    for (const operation of contract.operations) {
      const actionName = `${prefix}_${operation.actionName}`;
      if (seenGenerated.has(actionName)) {
        return {
          ok: false,
          error: "duplicate_action_name",
          message: `Duplicate Rex action name: ${actionName}`,
        };
      }
      seenGenerated.add(actionName);

      if (reservedSet.has(actionName)) {
        return {
          ok: false,
          error: "reserved_action_conflict",
          message: `Generated action ${actionName} conflicts with reserved action ${actionName}`,
        };
      }
      if (
        actionName.length > MAX_ACTION_SEGMENT_LENGTH ||
        !REX_MODULE_ACTION_NAME.test(actionName) ||
        !isRexActionName(actionName)
      ) {
        return {
          ok: false,
          error: "invalid_action_name",
          message: `Action name ${actionName} is invalid or longer than ${MAX_ACTION_SEGMENT_LENGTH} characters (${actionName.length})`,
        };
      }
      if (excludeSet.has(actionName)) {
        excludedOpNames.add(operation.name);
        continue;
      }
      keptOps.push(operation);
      keptActions.push(actionName);
    }

    prepared.push({
      service,
      contract: { interface: contract.interface, operations: keptOps },
      excludedOperationNames: excludedOpNames,
    });
  }

  for (const excluded of exclude) {
    if (!seenGenerated.has(excluded)) {
      return {
        ok: false,
        error: "unknown_excluded_action",
        message: `Excluded action ${excluded} is not generated by any configured service`,
      };
    }
  }

  if (keptActions.length === 0) {
    return {
      ok: false,
      error: "empty_actions",
      message: "Module defines 0 actions; at least 1 action is required",
    };
  }
  if (keptActions.length > REX_MODULE_MAX_ACTIONS) {
    return {
      ok: false,
      error: "too_many_actions",
      message: `Module defines ${keptActions.length} actions, over the ${REX_MODULE_MAX_ACTIONS}-action limit`,
    };
  }

  keptActions.sort(compareCodePoint);
  return { ok: true, prepared, actions: keptActions };
}

export async function bundleRuntimeModule(
  spec: RuntimeProgramSpec,
  moduleName: string,
  runtimeModulePath: string = fileURLToPath(import.meta.resolve("./runtime-cli.ts")),
): Promise<
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly error: string; readonly message: string }
> {
  const entrySource = renderRuntimeEntry(spec, runtimeModulePath, moduleName);
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "cg-rex-module-"));
  try {
    const entryPath = path.join(tempDir, "entry.ts");
    await Bun.write(entryPath, entrySource);
    const buildOutput = await Bun.build({
      entrypoints: [entryPath],
      target: "bun",
      minify: true,
    });
    if (!buildOutput.success) {
      const detail = buildOutput.logs
        .map((log) => log.message)
        .filter((msg) => msg.length > 0)
        .join("; ");
      return {
        ok: false,
        error: "bundle_failed",
        message: detail.length > 0 ? detail : "Bun.build failed for module bundle",
      };
    }
    if (buildOutput.outputs.length !== 1 || buildOutput.outputs[0] === undefined) {
      return {
        ok: false,
        error: "bundle_failed",
        message: `Expected 1 bundle output from Bun.build, got ${buildOutput.outputs.length}`,
      };
    }
    const bytes = new Uint8Array(await buildOutput.outputs[0].arrayBuffer());
    const text = new TextDecoder().decode(bytes);
    const externalImports = new Bun.Transpiler({ loader: "js" })
      .scanImports(text)
      .filter((imp) => !imp.path.startsWith("node:") && !imp.path.startsWith("bun:"));
    if (externalImports.length > 0) {
      return {
        ok: false,
        error: "bundle_failed",
        message: `Module bundle retained external package import(s): ${externalImports.map((imp) => imp.path).join(", ")}`,
      };
    }
    return { ok: true, bytes };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

function checkModuleSizeCaps(
  moduleName: string,
  candidates: readonly { readonly fileName: string; readonly bytes: Uint8Array }[],
):
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string; readonly message: string } {
  let totalBytes = 0;
  for (const file of candidates) {
    if (file.bytes.byteLength > REX_FILE_MAX_BYTES) {
      return {
        ok: false,
        error: "file_too_large",
        message: `Generated file ${file.fileName} is ${file.bytes.byteLength} bytes, over the ${REX_FILE_MAX_BYTES}-byte per-file limit`,
      };
    }
    totalBytes += file.bytes.byteLength;
  }
  if (totalBytes > REX_FOLDER_MAX_BYTES) {
    return {
      ok: false,
      error: "module_too_large",
      message: `Generated module ${moduleName} is ${totalBytes} bytes across ${candidates.length} files, over the ${REX_FOLDER_MAX_BYTES}-byte limit`,
    };
  }
  return { ok: true };
}

/**
 * Validates all source configs, reads every service contract relative to its own config
 * folder, builds `manifest.json`, `<name>.lua` and `<name>.js` in memory, enforces
 * Kamino's naming and size caps, and writes the three files only when every check passes.
 */
export async function buildRexModule(input: BuildRexModuleInput): Promise<BuildRexModuleResult> {
  const checkedInput = validateModuleInputs(input);
  if (!checkedInput.ok) return checkedInput;

  const collected = validateAndCollectServices(input.sources);
  if (!collected.ok) return collected;

  const contracts = new Map<string, NormalizedServiceContract>();
  try {
    for (const entry of collected.entries) {
      contracts.set(entry.service.uuid, await readContractForService(entry.service, entry.baseDir));
    }
  } catch (error) {
    return {
      ok: false,
      error: "contract_read_failed",
      message: error instanceof Error ? error.message : String(error),
    };
  }

  const filtered = filterAndValidateActions(
    collected.entries,
    contracts,
    input.exclude ?? [],
    input.reserved ?? [],
  );
  if (!filtered.ok) return filtered;

  try {
    const encoder = new TextEncoder();
    const manifestText = `${JSON.stringify(
      { version: 1, entry: checkedInput.entryFile, actions: filtered.actions },
      null,
      2,
    )}\n`;
    const manifestBytes = encoder.encode(manifestText);

    const luaTargets: LuaActionTarget[] = filtered.prepared
      .filter((entry) => entry.contract.operations.length > 0)
      .map((entry) => ({
        service: entry.service,
        contract: entry.contract,
        command: [checkedInput.bunPath, "--no-install", checkedInput.bundleFile],
      }));
    const forwardEnv = input.forwardEnv ?? [];
    const forwardRefusal = forwardEnvRefusal(forwardEnv, luaTargets);
    if (forwardRefusal !== null) {
      return { ok: false, error: "invalid_forward_env", message: forwardRefusal };
    }
    const luaText = generateLua(luaTargets, {
      module: {
        bunPath: checkedInput.bunPath,
        bundleFile: checkedInput.bundleFile,
        forwardEnv,
      },
    });
    const luaBytes = encoder.encode(luaText);

    const runtimeServices: RuntimeServiceSpec[] = filtered.prepared.map((entry) => ({
      service: stripBuildOnlyServiceFields(entry.service, entry.excludedOperationNames),
      operations: entry.contract.operations.map(toRuntimeOperation),
    }));
    const runtimeSpec: RuntimeProgramSpec = {
      userAgent: DEFAULT_USER_AGENT,
      services: runtimeServices,
    };

    const bundled = await bundleRuntimeModule(runtimeSpec, input.name);
    if (!bundled.ok) return bundled;

    const candidates = [
      { fileName: REX_MODULE_MANIFEST, bytes: manifestBytes },
      { fileName: checkedInput.entryFile, bytes: luaBytes },
      { fileName: checkedInput.bundleFile, bytes: bundled.bytes },
    ] as const;

    const capCheck = checkModuleSizeCaps(input.name, candidates);
    if (!capCheck.ok) return capCheck;

    const expectedNames = new Set<string>(candidates.map((c) => c.fileName));
    if (input.write !== false) {
      const extraFiles = await findExtraManagedModuleFiles(input.outDir, expectedNames);
      if (extraFiles.length > 0) {
        return {
          ok: false,
          error: "unexpected_module_files",
          message: `Module folder contains unexpected managed file(s): ${extraFiles.join(", ")}`,
        };
      }
      await mkdir(input.outDir, { recursive: true });
      for (const file of candidates) {
        await Bun.write(path.join(input.outDir, file.fileName), file.bytes);
      }
    }

    const files: BuiltRexModuleFile[] = candidates.map((file) => ({
      path: path.join(input.outDir, file.fileName),
      bytes: file.bytes,
      sha256: sha256HexBytes(file.bytes),
    }));

    return { ok: true, files, actions: filtered.actions };
  } catch (error) {
    return {
      ok: false,
      error: "generation_failed",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
