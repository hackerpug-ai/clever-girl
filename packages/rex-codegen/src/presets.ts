import { lstat, realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import type { GeneratorConfig, OutputConfig } from "./config.ts";

export type OutputJob = {
  path: string;
  ids: string[];
  config: OutputConfig;
  baseLua?: string;
};

async function projectedRealPath(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const existing = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (existing?.isSymbolicLink()) throw new Error(`${path}: dangling symlink`);
    const parent = dirname(path);
    if (parent === path) throw error;
    return resolve(await projectedRealPath(parent), relative(parent, path));
  }
}

function within(target: string, path: string): boolean {
  const child = relative(target, path);
  return child !== ".." && !child.startsWith("../") && !isAbsolute(child);
}

async function confined(target: string, path: string): Promise<void> {
  if (
    !within(target, path) ||
    !within(await projectedRealPath(target), await projectedRealPath(path))
  ) {
    throw new Error(`${path}: escapes output target ${target}`);
  }
}

export async function expandOutputs(
  config: GeneratorConfig,
  configDir: string,
): Promise<OutputJob[]> {
  const jobs: OutputJob[] = [];
  for (const output of Object.keys(config.generates).sort()) {
    const spec = config.generates[output];
    if (!spec) continue;
    const ids = [...new Set(spec.inputs ?? Object.keys(config.inputs))].sort();
    const target = resolve(configDir, output);
    const options = spec.preset_config;
    const extension = options?.extension ?? ".actions.lua";

    for (const id of ids) {
      if (!Object.hasOwn(config.inputs, id)) throw new Error(`${output}: unknown input ${id}`);
    }
    if (spec.preset === "near-source" || spec.preset === "per-input") {
      for (const id of ids) {
        const input = config.inputs[id];
        const clientDir = input?.client_dir ?? (input?.path ? dirname(input.path) : target);
        const directory =
          spec.preset === "near-source"
            ? resolve(configDir, clientDir, options?.folder ?? "lua")
            : resolve(target, options?.folder ?? ".");
        const boundary =
          spec.preset === "near-source" ? resolve(configDir, options?.target ?? ".") : target;
        const path = resolve(directory, `${id}${extension}`);
        await confined(boundary, path);
        jobs.push({ path, ids: [id], config: spec });
      }
    } else if (spec.preset === "per-group") {
      if (!options?.groups || Object.keys(options.groups).length === 0) {
        throw new Error(`${output}: per-group requires preset_config.groups`);
      }
      for (const group of Object.keys(options.groups).sort()) {
        const members = [...new Set(options.groups[group])].sort();
        for (const id of members) {
          if (!ids.includes(id))
            throw new Error(`${output}: group ${group} contains unselected input ${id}`);
        }
        const path = resolve(target, options.folder ?? ".", `${group}${extension}`);
        await confined(target, path);
        jobs.push({ path, ids: members, config: spec });
      }
    } else {
      jobs.push({
        path: target,
        ids,
        config: spec,
        ...(options?.base_lua && { baseLua: resolve(configDir, options.base_lua) }),
      });
    }
  }
  const seen = new Set<string>();
  for (const job of jobs) {
    const canonical = await projectedRealPath(job.path);
    if (seen.has(canonical)) throw new Error(`${job.path}: duplicate output path`);
    seen.add(canonical);
  }
  return jobs;
}

function scopedLua(chunk: string): string {
  // The do/end boundary prevents Lua 5.1 from treating the next IIFE as a call argument.
  return `do end\n;(function()\n${chunk}\nend)()`;
}

const luaEscapes: Readonly<Record<string, string>> = {
  a: "\x07",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
};

function decodeLuaQuotedString(token: string): string {
  return token.slice(1, -1).replace(/\\(\d{1,3}|\r\n|\n\r|[\s\S])/g, (_, escaped: string) => {
    if (/^\d/.test(escaped)) return String.fromCharCode(Number(escaped));
    if (escaped.startsWith("\r") || escaped.startsWith("\n")) return "\n";
    return luaEscapes[escaped] ?? escaped;
  });
}

export function* baseActionNames(source: string): Iterable<string> {
  // Tokenize comments and complete strings first, so their contents never look like fields.
  const tokens =
    /(--)?\[(=*)\[([\s\S]*?)\]\2\]|--[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[a-zA-Z_][a-zA-Z_0-9]*|==|[^ \t\n\r\v\f]/g;
  let previous = "";
  let beforePrevious = "";
  for (const [token, , , longString] of source.matchAll(tokens)) {
    if (token.startsWith("--")) continue;
    if (beforePrevious === "name" && previous === "=") {
      if (longString !== undefined) {
        yield longString.replace(/\r\n|\n\r|\r/g, "\n").replace(/^\n/, "");
      } else if (token.startsWith('"') || token.startsWith("'")) {
        yield decodeLuaQuotedString(token);
      }
    }
    beforePrevious = previous;
    previous = token;
  }
}

export function wrapBundle(parts: readonly string[], baseLua?: string): string {
  const base =
    baseLua === undefined
      ? []
      : [
          scopedLua(
            [
              `local base = (function()\n${baseLua}\nend)()`,
              "if type(base) == 'table' and type(base.actions) == 'table' then",
              "  for _, action in ipairs(base.actions) do",
              "    if seen[action.name] ~= action then rex.action(action) end",
              "  end",
              "end",
            ].join("\n"),
          ),
        ];
  return [
    "local actions, seen = {}, {}",
    "local runtime = rex",
    "local rex = setmetatable({ action = function(action)",
    '  assert(not seen[action.name], "Duplicate Rex action name: " .. action.name)',
    "  seen[action.name] = action",
    "  actions[#actions + 1] = action",
    "end }, { __index = runtime })",
    ...base,
    ...parts.map(scopedLua),
    "for _, action in ipairs(actions) do runtime.action(action) end",
    "return { actions = actions }",
    "",
  ].join("\n");
}
