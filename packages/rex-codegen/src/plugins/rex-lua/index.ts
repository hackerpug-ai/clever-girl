import {
  type ArgvFlagSpec,
  type ArgvPositionalSpec,
  type CliAction,
  type CliModel,
  type CommandStrategy,
  type EnvRefGroup,
  REX_EXEC_TIMEOUT_GRACE_MS,
} from "../../model.ts";
import type { JsonSchema } from "../../openrpc.ts";
import type { OutputPlugin, PluginContext, PluginOutput } from "../../registry.ts";
import {
  buildRexActionArgsSchema,
  luaString,
  normalizeActionName,
  toLuaLiteral,
} from "./escape.ts";
import {
  findNullableRequiredParams,
  renderPreflightHelpersLua,
  serializeSchemaForLua,
} from "./preflight.ts";
import {
  renderArgvRunnerLua,
  renderJsonRpcRunnerLua,
  renderSharedRunnerCoreLua,
} from "./runners.ts";

export {
  buildRexActionArgsSchema,
  luaString,
  normalizeActionName,
  type ToLuaLiteralOptions,
  toLuaLiteral,
} from "./escape.ts";
export {
  findNullableRequiredParams,
  renderPreflightHelpersLua,
  schemaAdmitsNull,
  serializeComponentDefsForLua,
  serializeSchemaForLua,
} from "./preflight.ts";
export {
  ALLOWLISTED_ERROR_KEYS,
  LUA_ERROR_CODE_MAPPING,
  type LuaErrorMappingEntry,
  renderArgvRunnerLua,
  renderJsonRpcRunnerLua,
  renderSharedRunnerCoreLua,
} from "./runners.ts";

export class RexLuaGenerationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RexLuaGenerationError";
  }
}

export type RexLuaPluginOptions = {
  /** Optional prefix override applied when generating actions. */
  readonly prefix?: string;
  /** Optional per-inputId prefix map (takes precedence over `prefix`). */
  readonly prefixes?: Readonly<Record<string, string>>;
  /** When true (default), includes the deterministic generated-file header comment. */
  readonly includeHeader?: boolean;
};

function compareCodePoints(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function fallbackKeywordsFromName(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .map((word) => word.toLowerCase())
    .filter((word) => word.length > 0);
  return words.join(" ");
}

function resolveActionKeywords(action: CliAction, model: CliModel): string {
  if (action.keywords.length > 0) {
    return action.keywords.join(" ");
  }
  if (
    model.sourceKind === "openrpc" ||
    model.sourceKind === "openrpc-discover" ||
    model.sourceKind === "module"
  ) {
    return "";
  }
  return fallbackKeywordsFromName(action.name);
}

function resolvePrefix(model: CliModel, options: RexLuaPluginOptions): string {
  const mapped = options.prefixes?.[model.inputId];
  if (mapped !== undefined) return mapped;
  if (options.prefix !== undefined) return options.prefix;
  return model.inputId;
}

function serializeCommandSpecLua(command: string, strategy?: CommandStrategy): string {
  if (strategy === undefined) {
    return `{ kind = "explicit", command = ${luaString(command)} }`;
  }
  switch (strategy.kind) {
    case "explicit":
      return `{ kind = "explicit", command = ${luaString(strategy.command)} }`;
    case "path-lookup":
      return `{ kind = "path-lookup", command = ${luaString(command)} }`;
    case "install-prefix":
      return `{ kind = "install-prefix", prefix = ${luaString(strategy.prefix)}, command = ${luaString(command)} }`;
    case "relative-to-lua":
      return `{ kind = "relative-to-lua", relativePath = ${luaString(strategy.relativePath)} }`;
  }
}

function serializeEnvGroupsLua(groups: readonly EnvRefGroup[]): string {
  if (groups.length === 0) return "{}";
  const rendered = groups.map((grp) => `{ ${grp.map((name) => luaString(name)).join(", ")} }`);
  return `{ ${rendered.join(", ")} }`;
}

function serializeParamSpecsLua(action: CliAction): string {
  if (action.params.length === 0) return "{}";
  const entries = action.params.map((p) => {
    const schemaLua = serializeSchemaForLua(p.schema, 3);
    return `      { name = ${luaString(p.name)}, required = ${p.required ? "true" : "false"}, schema = ${schemaLua} },`;
  });
  return `{\n${entries.join("\n")}\n    }`;
}

function isKeyValueSchema(schema: JsonSchema): boolean {
  return (
    typeof schema === "object" && (schema.format === "key=value" || schema.format === "key-value")
  );
}

function serializeFlagSpecsLua(flags: readonly ArgvFlagSpec[]): string {
  if (flags.length === 0) return "{}";
  const entries = flags.map((f) => {
    const parts: string[] = [
      `name = ${luaString(f.name)}`,
      `style = ${luaString(f.style)}`,
      `repeatable = ${f.repeatable ? "true" : "false"}`,
      `is_kv = ${isKeyValueSchema(f.schema) ? "true" : "false"}`,
    ];
    if (f.long !== undefined) parts.push(`long = ${luaString(f.long)}`);
    if (f.short !== undefined) parts.push(`short = ${luaString(f.short)}`);
    if (f.negate !== undefined) parts.push(`negate = ${luaString(f.negate)}`);
    return `      { ${parts.join(", ")} },`;
  });
  return `{\n${entries.join("\n")}\n    }`;
}

function serializePositionalSpecsLua(positionals: readonly ArgvPositionalSpec[]): string {
  if (positionals.length === 0) return "{}";
  const entries = positionals.map((p) => {
    const parts: string[] = [
      `name = ${luaString(p.name)}`,
      `variadic = ${p.variadic ? "true" : "false"}`,
      `is_kv = ${isKeyValueSchema(p.schema) ? "true" : "false"}`,
    ];
    return `      { ${parts.join(", ")} },`;
  });
  return `{\n${entries.join("\n")}\n    }`;
}

function serializeModelsDefsLua(models: readonly CliModel[]): string {
  const modelEntries: string[] = [];
  for (let i = 0; i < models.length; i += 1) {
    const model = models[i];
    if (model === undefined) continue;
    const keys = Object.keys(model.componentsSchemas).sort(compareCodePoints);
    if (keys.length === 0) {
      modelEntries.push(`  [${i + 1}] = {},`);
      continue;
    }
    const schemaLines = keys.map((k) => {
      const schema = model.componentsSchemas[k];
      if (schema === undefined) return "";
      return `    [${luaString(k)}] = ${serializeSchemaForLua(schema, 2)},`;
    });
    modelEntries.push(`  [${i + 1}] = {\n${schemaLines.filter(Boolean).join("\n")}\n  },`);
  }
  return `local DEFS = {\n${modelEntries.join("\n")}\n}`;
}

function renderActionBlockLua(
  model: CliModel,
  modelIndex: number,
  action: CliAction,
  actionName: string,
): string {
  const title = action.summary;
  const description = action.description;
  const keywords = resolveActionKeywords(action, model);
  const category = action.category ?? model.category ?? model.inputId;
  const argsSchema = buildRexActionArgsSchema(action.params, model.componentsSchemas);
  const argsLua = toLuaLiteral(argsSchema, 1);
  const paramSpecsLua = serializeParamSpecsLua(action);
  const envGroupsLua = serializeEnvGroupsLua(action.envRefGroups);
  const timeoutSec = (action.timeoutMs + REX_EXEC_TIMEOUT_GRACE_MS) / 1000;
  const mutatingLua = action.mutating ? "true" : "false";
  const defsRef = `DEFS[${modelIndex + 1}]`;

  let callLine: string;
  if (action.protocol.kind === "jsonrpc-stdio") {
    const cmdSpec = serializeCommandSpecLua(
      action.protocol.command,
      action.protocol.commandStrategy,
    );
    const argvPrefixLua =
      action.protocol.argvPrefix.length === 0
        ? "{}"
        : `{ ${action.protocol.argvPrefix.map((tok) => luaString(tok)).join(", ")} }`;
    callLine = `    return R.run_jsonrpc_action(${cmdSpec}, ${argvPrefixLua}, ${luaString(action.protocol.methodName)}, args, ${paramSpecsLua}, ${envGroupsLua}, ${timeoutSec}, ${mutatingLua}, ${defsRef})`;
  } else {
    const cmdSpec = serializeCommandSpecLua(
      action.protocol.command,
      action.protocol.commandStrategy,
    );
    const subPathLua =
      action.protocol.subcommandPath.length === 0
        ? "{}"
        : `{ ${action.protocol.subcommandPath.map((tok) => luaString(tok)).join(", ")} }`;
    const flagSpecsLua = serializeFlagSpecsLua(action.protocol.flags);
    const posSpecsLua = serializePositionalSpecsLua(action.protocol.positionals);
    const doubleDashLua = action.protocol.doubleDash ? "true" : "false";
    const stdinModeLua = luaString(action.protocol.stdinMode);
    const stdoutIsJsonLua = action.protocol.stdoutIsJson ? "true" : "false";
    callLine = `    return R.run_argv_action(${cmdSpec}, ${subPathLua}, ${flagSpecsLua}, ${posSpecsLua}, ${doubleDashLua}, ${stdinModeLua}, ${stdoutIsJsonLua}, args, ${paramSpecsLua}, ${envGroupsLua}, ${timeoutSec}, ${mutatingLua}, ${defsRef})`;
  }

  return [
    "rex.action({",
    `  name = ${luaString(actionName)},`,
    `  title = ${luaString(title)},`,
    `  description = ${luaString(description)},`,
    `  category = ${luaString(category)},`,
    `  keywords = ${luaString(keywords)},`,
    `  args = ${argsLua},`,
    "  run = function(_ctx, args)",
    callLine,
    "  end,",
    "})",
  ].join("\n");
}

function buildRexLuaParts(
  models: readonly CliModel[],
  options: RexLuaPluginOptions = {},
): PluginOutput {
  if (models.length === 0) {
    throw new RexLuaGenerationError("rex-lua plugin requires at least one CliModel");
  }

  const seenActions = new Map<string, string>();
  const actionBlocks: string[] = [];
  let needsJsonRpcRunner = false;
  let needsArgvRunner = false;

  for (let mIdx = 0; mIdx < models.length; mIdx += 1) {
    const model = models[mIdx];
    if (model === undefined) continue;
    const prefix = resolvePrefix(model, options);

    for (const action of model.actions) {
      const actionName = normalizeActionName(prefix, action.name);
      const existing = seenActions.get(actionName);
      if (existing !== undefined) {
        throw new RexLuaGenerationError(
          `Duplicate Rex action name "${actionName}" generated by methods "${existing}" and "${action.name}"`,
        );
      }
      seenActions.set(actionName, action.name);

      // AC-2: Refuse any method with a REQUIRED param whose schema admits null.
      const nullableRequired = findNullableRequiredParams(action, model.componentsSchemas);
      if (nullableRequired.length > 0) {
        throw new RexLuaGenerationError(
          `Method "${action.name}" has required parameter "${nullableRequired[0]}" whose schema admits null; Lua cannot transmit JSON null`,
        );
      }

      if (action.protocol.kind === "jsonrpc-stdio") {
        needsJsonRpcRunner = true;
        if (action.protocol.command.length === 0) {
          throw new RexLuaGenerationError(
            `Method "${action.name}" has empty jsonrpc-stdio command`,
          );
        }
        if (action.protocol.argvPrefix.length > 1) {
          throw new RexLuaGenerationError(
            `Method "${action.name}" jsonrpc-stdio argvPrefix must be [] or [service_id], got length ${action.protocol.argvPrefix.length}`,
          );
        }
        for (const tok of action.protocol.argvPrefix) {
          if (tok.length === 0 || tok.startsWith("-")) {
            throw new RexLuaGenerationError(
              `Method "${action.name}" jsonrpc-stdio argvPrefix token "${tok}" must be a non-flag service selector`,
            );
          }
        }
      } else {
        needsArgvRunner = true;
        if (
          action.protocol.command.length === 0 &&
          action.protocol.commandStrategy?.kind !== "explicit"
        ) {
          throw new RexLuaGenerationError(`Method "${action.name}" has empty argv command`);
        }
      }

      actionBlocks.push(renderActionBlockLua(model, mIdx, action, actionName));
    }
  }

  const prependParts: string[] = [];
  if (options.includeHeader !== false) {
    prependParts.push(
      "-- Generated by @hackerpug-ai/rex-codegen (rex-lua plugin). Do not edit by hand.",
    );
  }
  prependParts.push("local R = {}");
  prependParts.push(serializeModelsDefsLua(models));
  prependParts.push(renderPreflightHelpersLua());
  prependParts.push(renderSharedRunnerCoreLua());
  if (needsJsonRpcRunner) {
    prependParts.push(renderJsonRpcRunnerLua());
  }
  if (needsArgvRunner) {
    prependParts.push(renderArgvRunnerLua());
  }

  return {
    prepend: `${prependParts.join("\n\n")}\n`,
    content: `${actionBlocks.join("\n\n")}\n`,
    actions: [...seenActions.keys()],
  };
}

/**
 * Generates one deterministic Lua 5.1 Rex action module for the given normalized models.
 */
export function generateRexLua(
  models: readonly CliModel[],
  options: RexLuaPluginOptions = {},
): string {
  const parts = buildRexLuaParts(models, options);
  const chunks = [parts.prepend, parts.content, parts.append].filter(
    (s): s is string => s !== undefined && s.length > 0,
  );
  return chunks.join("\n");
}

/**
 * Built-in `rex-lua` OutputPlugin registered by default in `createDefaultRegistry()`.
 */
export const rexLuaPlugin: OutputPlugin<RexLuaPluginOptions> = {
  name: "rex-lua",
  generate(ctx: PluginContext, options?: RexLuaPluginOptions): PluginOutput {
    const mergedOptions: RexLuaPluginOptions = {
      ...(ctx.options as RexLuaPluginOptions | undefined),
      ...(options ?? {}),
    };
    return buildRexLuaParts(ctx.models, mergedOptions);
  },
};
