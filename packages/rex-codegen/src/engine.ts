import type { BigIntStats } from "node:fs";
import { mkdir, realpath, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import {
  type GeneratorConfig,
  type InputConfig,
  inputWatchPaths,
  readGeneratorConfig,
  resolveExecutable,
} from "./config.ts";
import { runConformance } from "./conformance.ts";
import { justLoader } from "./loaders/just.ts";
import { modelOptions, readOpenRpcFile } from "./loaders/openrpc.ts";
import { credentialFreeArgv, readChildLine } from "./loaders/openrpc-discover.ts";
import { usageLoader } from "./loaders/usage.ts";
import { type CliModel, openRpcToCliModel } from "./model.ts";
import {
  MODULE_PROTOCOL_VERSION,
  parseModuleRequest,
  parseModuleResponse,
} from "./module-protocol.ts";
import { normalizeActionName } from "./plugins/rex-lua/index.ts";
import { baseActionNames, expandOutputs, type OutputJob, wrapBundle } from "./presets.ts";
import {
  combinePluginOutputs,
  createDefaultRegistry,
  type LoaderContext,
  type PluginOutput,
} from "./registry.ts";
import { selectModels } from "./selection.ts";

type LoadedInput = { models: CliModel[]; watchPaths: string[]; moduleCommands?: string[] };
export type GenerationSummary = {
  mode: "generate" | "check";
  pid: number;
  elapsed_ms: number;
  inputs: { id: string; elapsed_ms: number }[];
  files: string[];
};
type FileReader = (path: string) => Promise<Uint8Array>;
type RunOptions = {
  check?: boolean;
  release?: boolean;
  affected?: ReadonlySet<string>;
  cache?: ReadonlyMap<string, LoadedInput>;
  onInput?: (input: GenerationSummary["inputs"][number]) => void;
  onRead?: (path: string, info: BigIntStats | null, bytes: Uint8Array) => void;
};
const actionDeclarations = z.array(z.string().min(1));
const luaOptions = z.strictObject({
  prefix: z.string().optional(),
  prefixes: z.record(z.string(), z.string()).optional(),
  includeHeader: z.boolean().optional(),
});

async function loadModule(
  config: InputConfig,
  context: LoaderContext,
  check: boolean,
  release: boolean,
  read: FileReader,
) {
  const [executable, ...args] = Array.isArray(config.command) ? config.command : [config.command];
  if (!executable) throw new Error("Expected a module command");
  const request = parseModuleRequest({
    protocol: MODULE_PROTOCOL_VERSION,
    mode: check ? "check" : "generate",
    input_id: context.inputId,
    config_dir: context.configDir,
    release,
    module_config: {
      ...(config.source && { source: config.source }),
      ...config.module_config,
    },
  });
  const label = `module ${context.inputId}`;
  const response = parseModuleResponse(
    await readChildLine(
      [resolveExecutable(context.configDir, executable), ...args],
      `${JSON.stringify(request)}\n`,
      context.configDir,
      config.timeout_ms,
      label,
    ),
  );
  if (response.drifted_files.length) {
    throw new Error(
      `module drift: ${response.drifted_files.map((path) => resolve(context.configDir, path)).join(", ")}`,
    );
  }
  const declared = config.module_config;
  const sources = [declared, ...Object.values(declared?.services ?? {})];
  const names = new Set(
    sources.flatMap((source) => {
      const refs = [
        source?.auth,
        ...Object.values(source?.operation_auth ?? {}),
        ...Object.values(source?.headers ?? {}),
      ];
      return [
        ...refs.flatMap((ref) => [ref?.file_env, ref?.env]),
        ...(typeof source?.url === "object" ? [source.url.env] : []),
        ...(source?.after_success ?? []).map((hook) =>
          hook.kind === "write_file_from_field" ? hook.to_file_env : hook.file_env,
        ),
      ];
    }),
  );
  const models: CliModel[] = [];
  const watchPaths: string[] = [];
  const moduleCommands: string[] = [];
  for (const service of response.services.toSorted((a, b) =>
    a.service_id > b.service_id ? 1 : -1,
  )) {
    const path = resolve(context.configDir, service.openrpc_path);
    const command = resolveExecutable(context.configDir, service.command);
    const methodGroups = service.method_env_ref_groups ?? {};
    const undeclared = [service.env_ref_groups, ...Object.values(methodGroups)]
      .flat(2)
      .find((name) => !names.has(name));
    if (undeclared !== undefined) {
      throw new Error(`${service.service_id}: undeclared environment ref ${undeclared}`);
    }
    moduleCommands.push(command);
    const document = await readOpenRpcFile(path, read);
    const unknown = Object.keys(methodGroups).find(
      (name) => !document.methods.some((method) => method.name === name),
    );
    if (unknown !== undefined) {
      throw new Error(
        `${service.service_id}: method_env_ref_groups names unknown method ${unknown}`,
      );
    }
    if (check) {
      const report = await runConformance({
        documentPath: path,
        cliArgv: await credentialFreeArgv([command, ...service.argv_prefix], context.configDir),
        cwd: context.configDir,
        env: {},
        timeoutMs: config.timeout_ms,
      });
      if (report.failures.length) {
        throw new Error(
          `${path}: CLI conformance failed for service ${service.service_id}: ${report.failures.join("; ")}`,
        );
      }
    }
    const options = modelOptions(
      {
        ...config,
        command,
        argv_prefix: service.argv_prefix,
        env_ref_groups: service.env_ref_groups,
      },
      {
        ...context,
        inputId:
          response.services.length === 1
            ? context.inputId
            : `${context.inputId}_${service.service_id}`,
      },
    );
    models.push(
      openRpcToCliModel(document, {
        ...options,
        methodEnvRefGroups: methodGroups,
        sourceKind: "module",
      }),
    );
    watchPaths.push(path, ...service.watch_paths.map((item) => resolve(context.configDir, item)));
  }
  return { models, watchPaths, moduleCommands };
}

async function runHook(
  name: keyof GeneratorConfig["hooks"],
  hooks: GeneratorConfig["hooks"],
  cwd: string,
  path?: string,
) {
  const argv = hooks[name];
  if (!argv) return;
  const [executable, ...args] = argv;
  if (path !== undefined) args.push(path);
  const timeoutMs = 10000;
  try {
    const child = Bun.spawn(await credentialFreeArgv([executable, ...args], cwd), {
      cwd,
      env: {},
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      signal: AbortSignal.timeout(timeoutMs),
      timeout: timeoutMs,
      killSignal: "SIGKILL",
    });
    if ((await child.exited) === 0) return;
  } catch {
    throw new Error(`hook ${name} could not run`);
  }
  throw new Error(`hook ${name} failed`);
}

export function createGenerator() {
  const registry = createDefaultRegistry();
  registry.registerLoader(usageLoader);
  registry.registerLoader(justLoader);

  async function render(
    job: OutputJob,
    loaded: ReadonlyMap<string, LoadedInput>,
    configDir: string,
    read: FileReader,
  ) {
    const seenNames = new Map<string, string>();
    async function renderPlugins(
      models: CliModel[],
      acceptOutput?: (plugin: string, output: PluginOutput) => void,
    ) {
      const parts: PluginOutput[] = [];
      for (const entry of job.config.plugins) {
        const name = typeof entry === "string" ? entry : Object.keys(entry)[0];
        if (!name) throw new Error(`${job.path}: missing plugin name`);
        const options = typeof entry === "string" ? undefined : entry[name];
        const plugin = registry.getPlugin(name);
        if (!plugin) throw new Error(`${job.path}: unknown plugin ${name}`);
        const parsed = name === "rex-lua" ? luaOptions.parse(options ?? {}) : undefined;
        if (parsed && job.config.preset !== "bundle") {
          for (const model of models) {
            const prefix =
              (parsed.prefixes && Object.hasOwn(parsed.prefixes, model.inputId)
                ? parsed.prefixes[model.inputId]
                : undefined) ??
              parsed.prefix ??
              model.inputId;
            for (const action of model.actions) {
              const name = normalizeActionName(prefix, action.name);
              const origin = `${model.inputId}.${action.name}`;
              const previous = seenNames.get(name);
              if (previous !== undefined)
                throw new Error(
                  `${job.path}: Duplicate Rex action name "${name}" from ${previous} and ${origin}`,
                );
              seenNames.set(name, origin);
            }
          }
        }
        const output = await plugin.generate({ models, outputPath: job.path, configDir }, options);
        acceptOutput?.(name, output);
        parts.push(output);
      }
      return combinePluginOutputs(parts);
    }
    const modelsFor = (ids: readonly string[]) =>
      selectModels(
        ids.flatMap((id) => loaded.get(id)?.models ?? []),
        job.config.selection,
      );
    if (job.config.preset === "bundle") {
      const baseLua = job.baseLua ? new TextDecoder().decode(await read(job.baseLua)) : undefined;
      const baseNames = new Set(baseLua === undefined ? [] : baseActionNames(baseLua));
      const declaredNames = new Map<string, string>();
      const parts = [];
      for (const id of job.ids) {
        const actions: string[] = [];
        const lua = await renderPlugins(modelsFor([id]), (plugin, output) => {
          if (!("actions" in output)) return;
          const origin = `input ${id} plugin ${plugin}`;
          const declarations = actionDeclarations.safeParse(output.actions);
          if (!declarations.success) {
            throw new Error(`${job.path}: ${origin} actions must be an array of non-empty strings`);
          }
          for (const name of declarations.data) {
            const previous = baseNames.has(name) ? job.baseLua : declaredNames.get(name);
            if (previous !== undefined) {
              throw new Error(
                `${job.path}: Duplicate Rex action name "${name}" from ${previous} and ${origin}`,
              );
            }
            declaredNames.set(name, origin);
            actions.push(name);
          }
        });
        parts.push({ lua, actions });
      }
      return wrapBundle(parts, baseLua);
    }
    return renderPlugins(modelsFor(job.ids));
  }

  async function run(configPath: string, config: GeneratorConfig, options: RunOptions = {}) {
    const start = performance.now();
    const dir = dirname(resolve(configPath));
    const read: FileReader = async (path) => {
      if (!options.onRead) return Bun.file(path).bytes();
      const full = resolve(path);
      const info = await stat(full, { bigint: true }).catch(() => null);
      const bytes = await Bun.file(full).bytes();
      options.onRead(full, info, bytes);
      return bytes;
    };
    const jobs = await expandOutputs(config, dir);
    const loaded = new Map<string, LoadedInput>();
    const inputs: GenerationSummary["inputs"] = [];
    for (const id of Object.keys(config.inputs).sort()) {
      const input = config.inputs[id];
      if (!input) continue;
      const cached = options.cache?.get(id);
      if (cached && options.affected && !options.affected.has(id)) {
        loaded.set(id, cached);
        continue;
      }
      const inputStart = performance.now();
      const context = { configDir: dir, cwd: dir, inputId: id, read };
      try {
        const loader = registry.getLoader(input.loader);
        const watchPaths = inputWatchPaths(configPath, input);
        if (input.loader === "just" && !input.path) watchPaths.push(resolve(dir, "justfile"));
        let models: CliModel[];
        let moduleCommands: string[] | undefined;
        if (input.loader === "module") {
          const result = await loadModule(
            input,
            context,
            options.check === true,
            options.release === true,
            read,
          );
          models = result.models;
          moduleCommands = result.moduleCommands;
          watchPaths.push(...result.watchPaths);
        } else {
          if (!loader) throw new Error(`unknown loader ${input.loader}`);
          if (input.loader === "just" && options.onRead) {
            await read(resolve(dir, input.path ?? "justfile")).catch(() => {});
          }
          const result = await loader.load(input, context);
          models = "actions" in result ? [result] : [...result];
        }

        loaded.set(id, {
          models: selectModels(models, input.selection),
          watchPaths,
          ...(moduleCommands && { moduleCommands }),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(
          `input ${id}${input.path ? ` (${resolve(dir, input.path)})` : ""}: ${message}`,
        );
      } finally {
        const timing = { id, elapsed_ms: performance.now() - inputStart };
        inputs.push(timing);
        options.onInput?.(timing);
      }
    }

    const commandOwners = new Map<string, string>();
    for (const [id, input] of loaded) {
      for (const command of input.moduleCommands ?? []) {
        const resolved = command.includes("/")
          ? command
          : (Bun.which(command, { cwd: dir }) ?? resolve(dir, command));
        const canonical = await realpath(resolved).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
          return resolved;
        });
        for (const key of [resolved.toLowerCase(), canonical.toLowerCase()]) {
          const previous = commandOwners.get(key);
          if (previous !== undefined && previous !== id) {
            throw new Error(
              `Duplicate module command "${command}" across inputs ${previous} and ${id}`,
            );
          }
          commandOwners.set(key, id);
        }
      }
    }

    const sourcePaths = [
      resolve(configPath),
      ...config.watch.paths.map((path) => resolve(dir, path)),
      ...[...loaded.values()].flatMap(({ watchPaths }) => watchPaths),
      ...jobs.flatMap(({ baseLua }) => (baseLua ? [baseLua] : [])),
    ];
    const canonical = (path: string) =>
      realpath(path).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return path;
      });
    const protectedPaths = new Set([
      ...sourcePaths,
      ...(await Promise.all(sourcePaths.map(canonical))),
    ]);
    const files = new Map<string, string>();
    const selectedJobs = jobs.filter(
      (job) => !options.affected || job.ids.some((id) => options.affected?.has(id)),
    );
    for (const job of selectedJobs) {
      if (protectedPaths.has(job.path) || protectedPaths.has(await canonical(job.path))) {
        throw new Error(`${job.path}: output overlaps an input`);
      }
      files.set(job.path, await render(job, loaded, dir, read));
    }

    if (options.check) {
      const drift: string[] = [];
      for (const [path, contents] of files) {
        const file = Bun.file(path);
        if (!(await file.exists()) || (await file.text()) !== contents) drift.push(path);
      }
      if (drift.length) throw new Error(`Lua drift: ${drift.join(", ")}`);
    } else if (files.size) {
      await runHook("before_all_write", config.hooks, dir);
      for (const [path, contents] of files) {
        await mkdir(dirname(path), { recursive: true });
        await Bun.write(path, contents);
        await runHook("after_one_file_write", config.hooks, dir, path);
      }
      await runHook("after_all_write", config.hooks, dir);
    }

    const summary: GenerationSummary = {
      mode: options.check ? "check" : "generate",
      pid: process.pid,
      elapsed_ms: performance.now() - start,
      inputs,
      files: [...files.keys()],
    };
    return {
      summary,
      loaded,
      basePaths: jobs.flatMap(({ baseLua }) => (baseLua ? [baseLua] : [])),
    };
  }

  return {
    ...registry,
    run,
    async generate(
      configPath: string,
      options?: Pick<RunOptions, "check" | "release" | "onInput">,
    ): Promise<GenerationSummary> {
      const { summary } = await run(configPath, await readGeneratorConfig(configPath), options);
      return summary;
    },
  };
}
export type Generator = ReturnType<typeof createGenerator>;
