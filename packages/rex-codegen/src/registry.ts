import { openRpcLoader } from "./loaders/openrpc.ts";
import { openRpcDiscoverLoader } from "./loaders/openrpc-discover.ts";
import type { CliModel } from "./model.ts";
import { rexLuaPlugin } from "./plugins/rex-lua/index.ts";

export type LoaderContext = {
  readonly configDir: string;
  readonly cwd: string;
  readonly inputId: string;
};

export type SpecLoader<TConfig = unknown> = {
  readonly kind: string;
  load(config: TConfig, ctx: LoaderContext): Promise<CliModel | readonly CliModel[]>;
};

export type PluginOutput = {
  readonly prepend?: string;
  readonly content: string;
  readonly append?: string;
  readonly actions?: readonly string[];
};

export type PluginContext = {
  readonly models: readonly CliModel[];
  readonly outputPath?: string;
  readonly configDir?: string;
  readonly options?: Readonly<Record<string, unknown>>;
};

export type OutputPlugin<TOptions = Readonly<Record<string, unknown>>> = {
  readonly name: string;
  generate(ctx: PluginContext, options?: TOptions): PluginOutput | Promise<PluginOutput>;
};

export type CodegenRegistry = {
  registerLoader<TConfig>(loader: SpecLoader<TConfig>): void;
  getLoader(kind: string): SpecLoader | undefined;
  listLoaders(): readonly string[];
  registerPlugin<TOptions = Readonly<Record<string, unknown>>>(
    plugin: OutputPlugin<TOptions>,
  ): void;
  getPlugin(name: string): OutputPlugin<unknown> | undefined;
  listPlugins(): readonly string[];
};

/**
 * Combines ordered plugin outputs in strict GraphQL-Codegen `prepend` -> `content` -> `append` order.
 */
export function combinePluginOutputs(outputs: readonly PluginOutput[]): string {
  const prepends: string[] = [];
  const contents: string[] = [];
  const appends: string[] = [];

  for (const out of outputs) {
    if (out.prepend !== undefined && out.prepend.length > 0) {
      prepends.push(out.prepend);
    }
    if (out.content.length > 0) {
      contents.push(out.content);
    }
    if (out.append !== undefined && out.append.length > 0) {
      appends.push(out.append);
    }
  }

  return [...prepends, ...contents, ...appends].join("\n");
}

/**
 * Creates an empty extensible loader + output-plugin registry.
 */
export function createRegistry(): CodegenRegistry {
  const loaders = new Map<string, SpecLoader>();
  const plugins = new Map<string, OutputPlugin<unknown>>();

  return {
    registerLoader<TConfig>(loader: SpecLoader<TConfig>): void {
      if (loaders.has(loader.kind)) {
        throw new Error(`Loader "${loader.kind}" is already registered`);
      }
      loaders.set(loader.kind, loader as SpecLoader);
    },
    getLoader(kind: string): SpecLoader | undefined {
      return loaders.get(kind);
    },
    listLoaders(): readonly string[] {
      return [...loaders.keys()].sort();
    },
    registerPlugin<TOptions = Readonly<Record<string, unknown>>>(
      plugin: OutputPlugin<TOptions>,
    ): void {
      if (plugins.has(plugin.name)) {
        throw new Error(`Output plugin "${plugin.name}" is already registered`);
      }
      plugins.set(plugin.name, plugin as OutputPlugin<unknown>);
    },
    getPlugin(name: string): OutputPlugin<unknown> | undefined {
      return plugins.get(name);
    },
    listPlugins(): readonly string[] {
      return [...plugins.keys()].sort();
    },
  };
}

/**
 * Creates a registry pre-populated with the OpenRPC loaders and `rex-lua`.
 */
export function createDefaultRegistry(): CodegenRegistry {
  const registry = createRegistry();
  registry.registerLoader(openRpcLoader);
  registry.registerLoader(openRpcDiscoverLoader);
  registry.registerPlugin(rexLuaPlugin);
  return registry;
}
