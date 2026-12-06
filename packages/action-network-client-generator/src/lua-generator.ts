import type { ResolvedServiceConfig } from "./config.ts";
import type { NormalizedOperation, NormalizedServiceContract } from "./contract.ts";
import { toProgramJsonSchema } from "./json-schema.ts";
import { actionNameSegment, isRexActionName } from "./rex-action-name.ts";

/**
 * @deprecated Direct Lua generation from `action-network-client-generator` is deprecated.
 * Use `@hackerpug-ai/rex-codegen` with `action-network-client-generator module-run` to
 * generate OpenRPC 1.4.1 contracts, self-contained JSON-RPC 2.0 CLIs, and Rex Lua actions.
 *
 * Deterministic Lua 5.1 generator for Rex actions.
 *
 * Every action starts the compiled Bun program through `rex.exec` with the service's
 * uuid and the operation's name, passes the arguments as JSON on stdin, and returns the
 * program's reply as text so nulls and empty lists survive. A lost reply from a
 * state-changing call is `unknown_outcome`.
 */

/** @deprecated Use `@hackerpug-ai/rex-codegen` with `module-run` instead. */
export type LuaActionTarget = {
  readonly service: ResolvedServiceConfig;
  readonly contract: NormalizedServiceContract;
  readonly command: readonly string[];
};

export type GenerateLuaModuleOptions = {
  readonly bunPath: string;
  readonly bundleFile: string;
};

/** @deprecated Use `@hackerpug-ai/rex-codegen` with `module-run` instead. */
export type GenerateLuaOptions = {
  readonly category?: string;
  readonly module?: GenerateLuaModuleOptions;
};

const DEFAULT_CATEGORY = "Action network";
const MAX_TIMEOUT_SECONDS = 300;

const LUA_BYTE_ESCAPES: Readonly<Record<number, string>> = {
  92: "\\\\",
  34: '\\"',
  10: "\\n",
  13: "\\r",
  9: "\\t",
};

function escapeLuaByte(byte: number): string {
  const named = LUA_BYTE_ESCAPES[byte];
  if (named !== undefined) return named;
  if (byte >= 0x20 && byte <= 0x7e) return String.fromCharCode(byte);
  return `\\${String(byte).padStart(3, "0")}`;
}

/**
 * @deprecated Use `@hackerpug-ai/rex-codegen` instead.
 *
 * Dedicated Lua 5.1 string literal escaper using 3-digit decimal `\ddd` escapes for
 * control and non-ASCII bytes. Never uses `JSON.stringify` (`\uXXXX` is invalid in Lua
 * 5.1 and silently corrupts bytes in gopher-lua).
 */
export function luaString(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let out = '"';
  for (const byte of bytes) out += escapeLuaByte(byte);
  return `${out}"`;
}

function serializeLuaArray(items: readonly unknown[], indentLevel: number): string {
  if (items.length === 0) return "{}";
  const childIndent = "  ".repeat(indentLevel + 1);
  const closeIndent = "  ".repeat(indentLevel);
  const entries = items.map((item) => `${childIndent}${toLuaLiteral(item, indentLevel + 1)},`);
  return `{\n${entries.join("\n")}\n${closeIndent}}`;
}

function serializeLuaObject(record: Record<string, unknown>, indentLevel: number): string {
  const keys = Object.keys(record).sort();
  if (keys.length === 0) return "{}";
  const childIndent = "  ".repeat(indentLevel + 1);
  const closeIndent = "  ".repeat(indentLevel);
  const entries = keys.map(
    (key) => `${childIndent}[${luaString(key)}] = ${toLuaLiteral(record[key], indentLevel + 1)},`,
  );
  return `{\n${entries.join("\n")}\n${closeIndent}}`;
}

function toLuaLiteral(value: unknown, indentLevel: number): string {
  if (typeof value === "string") return luaString(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Non-finite number cannot be serialized to Lua");
    return String(value);
  }
  if (Array.isArray(value)) return serializeLuaArray(value, indentLevel);
  if (typeof value === "object" && value !== null) {
    return serializeLuaObject(value as Record<string, unknown>, indentLevel);
  }
  throw new Error(`Unsupported Lua literal value of type ${typeof value}`);
}

/**
 * @deprecated Use `@hackerpug-ai/rex-codegen` instead.
 * Builds the Rex arguments table from the operation's Zod input schema.
 */
export function actionArgsJsonSchema(
  operation: NormalizedOperation,
  io: "input" | "output" = "input",
): Record<string, unknown> {
  return toProgramJsonSchema(operation.inputSchema, io);
}

export function serviceActionPrefix(service: ResolvedServiceConfig): string {
  return actionNameSegment(service.actionPrefix ?? service.name ?? service.uuid.slice(0, 8));
}

function timeoutSeconds(service: ResolvedServiceConfig): number {
  return Math.min(MAX_TIMEOUT_SECONDS, Math.max(1, Math.ceil(service.timeoutMs / 1000)));
}

function renderActionBlock(
  target: LuaActionTarget,
  commandVar: string,
  timeoutVar: string,
  category: string,
): string {
  const { service, contract } = target;
  const prefix = serviceActionPrefix(service);
  const blocks = contract.operations.map((operation) => {
    const actionName = `${prefix}_${operation.actionName}`;
    if (!isRexActionName(actionName)) {
      throw new Error(`Invalid Rex action name for operation ${operation.name}: ${actionName}`);
    }
    if (operation.keywords.trim().length === 0) {
      throw new Error(`Operation ${operation.name} needs non-empty keywords`);
    }
    const argsTable = toLuaLiteral(actionArgsJsonSchema(operation), 1);
    return [
      "rex.action({",
      `  name = ${luaString(actionName)},`,
      `  title = ${luaString(operation.title)},`,
      `  description = ${luaString(operation.description)},`,
      `  category = ${luaString(category)},`,
      `  keywords = ${luaString(operation.keywords)},`,
      `  args = ${argsTable},`,
      "  run = function(_ctx, args)",
      `    return run_action(${commandVar}, ${luaString(service.uuid)}, ${luaString(operation.name)}, args, ${timeoutVar}, ${operation.mutating ? "true" : "false"})`,
      "  end,",
      "})",
    ].join("\n");
  });
  return blocks.join("\n\n");
}

function renderRunActionHelper(moduleMode: boolean): string {
  const execLine = moduleMode
    ? '  local r = rex.exec(argv, { stdin = payload, timeout = timeout_sec, cwd = "/", clear_env = true, env = { BUN_RUNTIME_TRANSPILER_CACHE_PATH = "0" } })'
    : "  local r = rex.exec(argv, { stdin = payload, timeout = timeout_sec })";
  return [
    "local function run_action(cmd, uuid, op, args, timeout_sec, uncertain_on_lost_output)",
    "  local argv = {}",
    "  for i = 1, #cmd do",
    "    argv[#argv + 1] = cmd[i]",
    "  end",
    '  argv[#argv + 1] = "call"',
    "  argv[#argv + 1] = uuid",
    "  argv[#argv + 1] = op",
    '  local payload = rex.json.encode(args or {}) .. "\\n"',
    execLine,
    "  if r == nil then",
    `    error(${luaString('{"ok":false,"error":"service_unavailable","reason":"exec_failed"}')}, 0)`,
    "  end",
    "  if r.timed_out then",
    "    if uncertain_on_lost_output then",
    `      error(${luaString('{"ok":false,"error":"unknown_outcome","reason":"timeout","retryable":false}')}, 0)`,
    "    end",
    `    error(${luaString('{"ok":false,"error":"service_unavailable","reason":"timeout"}')}, 0)`,
    "  end",
    "  if not r.ok then",
    '    local msg = ""',
    '    if type(r.stderr) == "string" then',
    '      msg = r.stderr:gsub("[\\r\\n]+", " "):gsub("^%s+", ""):gsub("%s+$", "")',
    "    end",
    '    if msg == "" then',
    "      if uncertain_on_lost_output then",
    `        msg = ${luaString('{"ok":false,"error":"unknown_outcome","reason":"empty_stderr","retryable":false}')}`,
    "      else",
    `        msg = ${luaString('{"ok":false,"error":"service_unavailable","reason":"empty_stderr"}')}`,
    "      end",
    "    end",
    "    error(msg, 0)",
    "  end",
    '  if type(r.stdout) ~= "string" or r.stdout:gsub("%s+$", "") == "" then',
    "    if uncertain_on_lost_output then",
    `      error(${luaString('{"ok":false,"error":"unknown_outcome","reason":"empty_stdout","retryable":false}')}, 0)`,
    "    end",
    `    error(${luaString('{"ok":false,"error":"service_unavailable","reason":"empty_stdout"}')}, 0)`,
    "  end",
    '  return (r.stdout:gsub("%s+$", ""))',
    "end",
  ].join("\n");
}

const RUN_ACTION_HELPER = renderRunActionHelper(false);
const MODULE_RUN_ACTION_HELPER = renderRunActionHelper(true);

/**
 * @deprecated Use `@hackerpug-ai/rex-codegen` with `action-network-client-generator module-run`.
 *
 * Generates one Lua 5.1 file of Rex actions for every target. Output depends only on
 * the targets and options, so two runs of the same input are byte-identical.
 */
export function generateLua(
  targets: readonly LuaActionTarget[],
  options: GenerateLuaOptions = {},
): string {
  if (targets.length === 0) throw new Error("generateLua needs at least one target");
  const category = options.category ?? DEFAULT_CATEGORY;
  const moduleOptions = options.module;
  if (moduleOptions !== undefined) {
    if (moduleOptions.bunPath.length === 0 || moduleOptions.bundleFile.length === 0) {
      throw new Error("Lua module options require non-empty bunPath and bundleFile");
    }
  }

  const varLines: string[] = [];
  if (moduleOptions !== undefined) {
    varLines.push(
      `local MODULE_CMD = { ${luaString(moduleOptions.bunPath)}, "--no-install", MODULE_DIR .. ${luaString(`/${moduleOptions.bundleFile}`)} }`,
    );
  }
  const seenActionNames = new Set<string>();
  const blocks: string[] = [];

  targets.forEach((target, index) => {
    const commandVar = moduleOptions !== undefined ? "MODULE_CMD" : `CMD_${index + 1}`;
    const timeoutVar = `TIMEOUT_${index + 1}`;
    if (moduleOptions === undefined) {
      if (target.command.length === 0 || target.command.some((part) => part.length === 0)) {
        throw new Error("Lua action command must be a non-empty argv");
      }
      const commandLiteral = target.command.map((part) => luaString(part)).join(", ");
      varLines.push(`local ${commandVar} = { ${commandLiteral} }`);
    }
    varLines.push(`local ${timeoutVar} = ${timeoutSeconds(target.service)}`);
    const prefix = serviceActionPrefix(target.service);
    for (const operation of target.contract.operations) {
      const actionName = `${prefix}_${operation.actionName}`;
      if (seenActionNames.has(actionName)) {
        throw new Error(`Duplicate Rex action name: ${actionName}`);
      }
      seenActionNames.add(actionName);
    }
    blocks.push(renderActionBlock(target, commandVar, timeoutVar, category));
  });

  const prelude =
    moduleOptions !== undefined
      ? [
          "local MODULE_DIR = ...",
          'if type(MODULE_DIR) ~= "string" or MODULE_DIR == "" then error("kamino rex module requires its folder path as argument 1", 0) end',
        ]
      : [];

  const header = [
    ...prelude,
    "-- Generated by @hackerpug-ai/action-network-client-generator. Do not edit by hand.",
    `-- Targets: ${targets.length}.`,
    "",
    ...varLines,
    "",
    moduleOptions !== undefined ? MODULE_RUN_ACTION_HELPER : RUN_ACTION_HELPER,
  ].join("\n");

  return `${header}\n\n${blocks.join("\n\n")}\n`;
}

/**
 * @deprecated Use `@hackerpug-ai/rex-codegen` with `action-network-client-generator module-run`.
 * Convenience wrapper for one service.
 */
export function generateServiceLua(
  target: LuaActionTarget,
  options: GenerateLuaOptions = {},
): string {
  return generateLua([target], options);
}
