import { resolve } from "node:path";
import { type InputConfig, resolveExecutable } from "../config.ts";
import { type CommandStrategy, type OpenRpcToModelOptions, openRpcToCliModel } from "../model.ts";
import { parseOpenRpcJson } from "../openrpc.ts";
import type { LoaderContext, SpecLoader } from "../registry.ts";

type FileReader = (path: string) => Promise<Uint8Array>;

export async function readOpenRpcFile(
  path: string,
  read: FileReader = (file) => Bun.file(file).bytes(),
) {
  return parseOpenRpcJson(new TextDecoder().decode(await read(path)));
}

export function modelOptions(config: InputConfig, context: LoaderContext): OpenRpcToModelOptions {
  if (typeof config.command !== "string") throw new Error("Expected a CLI executable");
  const command = resolveExecutable(context.configDir, config.command);
  const strategy = config.command_strategy;
  let commandStrategy: CommandStrategy | undefined;
  switch (strategy?.kind) {
    case "relative-to-lua":
      commandStrategy = { kind: strategy.kind, relativePath: strategy.relative_path };
      break;
    case "explicit":
      commandStrategy = {
        kind: strategy.kind,
        command: resolveExecutable(context.configDir, strategy.command),
      };
      break;
    case "install-prefix":
      commandStrategy = {
        kind: strategy.kind,
        prefix: resolve(context.configDir, strategy.prefix),
      };
      break;
    case "path-lookup":
      commandStrategy = strategy;
      break;
  }
  return {
    inputId: context.inputId,
    command,
    argvPrefix: config.argv_prefix,
    envRefGroups: config.env_ref_groups,
    ...(commandStrategy && { commandStrategy }),
  };
}

export const openRpcLoader: SpecLoader<InputConfig> = {
  kind: "openrpc",
  async load(config, context: LoaderContext & { read?: FileReader }) {
    if (!config.path) throw new Error("Expected an OpenRPC file");
    const path = resolve(context.configDir, config.path);
    const document = await readOpenRpcFile(path, context.read);
    return openRpcToCliModel(document, modelOptions(config, context));
  },
};
