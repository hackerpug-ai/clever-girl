import { type JsonSchema, type JsonSchemaObject, parseComponentRef } from "../../openrpc.ts";

const LUA_BYTE_ESCAPES: Readonly<Record<number, string>> = {
  92: "\\\\",
  34: '\\"',
  10: "\\n",
  13: "\\r",
  9: "\\t",
};

function compareCodePoints(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function escapeLuaByte(byte: number): string {
  const named = LUA_BYTE_ESCAPES[byte];
  if (named !== undefined) return named;
  if (byte >= 0x20 && byte <= 0x7e) return String.fromCharCode(byte);
  return `\\${String(byte).padStart(3, "0")}`;
}

/**
 * Dedicated Lua 5.1 string literal escaper using 3-digit decimal `\ddd` escapes for
 * every control and non-ASCII byte. Never emits `\uXXXX` or `\xXX`.
 */
export function luaString(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let out = '"';
  for (const byte of bytes) {
    out += escapeLuaByte(byte);
  }
  return `${out}"`;
}

export type ToLuaLiteralOptions = {
  readonly nullLiteral?: string;
};

function serializeLuaArray(
  items: readonly unknown[],
  indentLevel: number,
  options: ToLuaLiteralOptions,
): string {
  if (items.length === 0) return "{}";
  const childIndent = "  ".repeat(indentLevel + 1);
  const closeIndent = "  ".repeat(indentLevel);
  const entries = items.map(
    (item) => `${childIndent}${toLuaLiteral(item, indentLevel + 1, options)},`,
  );
  return `{\n${entries.join("\n")}\n${closeIndent}}`;
}

function serializeLuaObject(
  record: Readonly<Record<string, unknown>>,
  indentLevel: number,
  options: ToLuaLiteralOptions,
): string {
  const keys = Object.keys(record).sort(compareCodePoints);
  if (keys.length === 0) return "{}";
  const childIndent = "  ".repeat(indentLevel + 1);
  const closeIndent = "  ".repeat(indentLevel);
  const entries: string[] = [];
  for (const key of keys) {
    const val = record[key];
    if (val === undefined) continue;
    entries.push(
      `${childIndent}[${luaString(key)}] = ${toLuaLiteral(val, indentLevel + 1, options)},`,
    );
  }
  if (entries.length === 0) return "{}";
  return `{\n${entries.join("\n")}\n${closeIndent}}`;
}

/**
 * Deterministically serializes a JSON-compatible value into a Lua 5.1 literal.
 * Object keys are sorted in ASCII code-point order so output is byte-identical.
 */
export function toLuaLiteral(
  value: unknown,
  indentLevel = 0,
  options: ToLuaLiteralOptions = {},
): string {
  if (value === null) {
    if (options.nullLiteral !== undefined) return options.nullLiteral;
    return "nil";
  }
  if (typeof value === "string") return luaString(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("Non-finite number cannot be serialized to Lua");
    }
    return Object.is(value, -0) ? "0" : String(value);
  }
  if (Array.isArray(value)) return serializeLuaArray(value, indentLevel, options);
  if (typeof value === "object") {
    return serializeLuaObject(value as Record<string, unknown>, indentLevel, options);
  }
  throw new Error(`Unsupported Lua literal value of type ${typeof value}`);
}

/**
 * Normalizes an input prefix and method name into a Rex action name:
 * `<prefix>_<method lowercased with every character outside [a-z0-9_] replaced by '_'>`.
 */
export function normalizeActionName(prefix: string, methodName: string): string {
  const normalizedPrefix = prefix.toLowerCase().replace(/[^a-z0-9_]/g, "_");
  const normalizedMethod = methodName.toLowerCase().replace(/[^a-z0-9_]/g, "_");
  if (normalizedPrefix.length === 0) {
    throw new Error(`Action prefix must be non-empty (got ${JSON.stringify(prefix)})`);
  }
  if (normalizedMethod.length === 0) {
    throw new Error(`Method name must be non-empty (got ${JSON.stringify(methodName)})`);
  }
  return `${normalizedPrefix}_${normalizedMethod}`;
}

function sanitizeRexSchema(
  schema: JsonSchema,
  defs: Readonly<Record<string, JsonSchema>>,
  refDepth: ReadonlyMap<string, number>,
): Record<string, unknown> {
  if (typeof schema === "boolean") {
    return schema ? {} : { not: {} };
  }
  if (schema.$ref !== undefined) {
    const parsed = parseComponentRef(schema.$ref);
    if (parsed !== null && parsed.kind === "schemas") {
      const target = defs[parsed.name];
      if (target !== undefined) {
        const seen = refDepth.get(parsed.name) ?? 0;
        if (seen >= 1) {
          // Stop recursion cleanly in Rex's declarative args metadata table.
          return { type: "object" };
        }
        const nextDepth = new Map(refDepth);
        nextDepth.set(parsed.name, seen + 1);
        return sanitizeRexSchema(target, defs, nextDepth);
      }
    }
    return {};
  }

  const out: Record<string, unknown> = {};
  const record = schema as Readonly<Record<string, unknown>>;
  for (const key of Object.keys(record).sort(compareCodePoints)) {
    if (key === "$schema" || key === "$comment") continue;
    const val = record[key];
    if (val === undefined || val === null) continue;

    if (
      key === "items" &&
      (typeof val === "boolean" || (typeof val === "object" && !Array.isArray(val)))
    ) {
      out[key] = sanitizeRexSchema(val as JsonSchema, defs, refDepth);
      continue;
    }
    if (key === "items" && Array.isArray(val)) {
      out[key] = val.map((item) => sanitizeRexSchema(item as JsonSchema, defs, refDepth));
      continue;
    }
    if (
      (key === "additionalItems" ||
        key === "additionalProperties" ||
        key === "contains" ||
        key === "propertyNames" ||
        key === "if" ||
        key === "then" ||
        key === "else" ||
        key === "not") &&
      (typeof val === "boolean" || typeof val === "object")
    ) {
      out[key] =
        typeof val === "boolean" ? val : sanitizeRexSchema(val as JsonSchema, defs, refDepth);
      continue;
    }
    if ((key === "allOf" || key === "anyOf" || key === "oneOf") && Array.isArray(val)) {
      out[key] = val.map((item) => sanitizeRexSchema(item as JsonSchema, defs, refDepth));
      continue;
    }
    if (
      (key === "properties" || key === "patternProperties") &&
      typeof val === "object" &&
      !Array.isArray(val)
    ) {
      const mapped: Record<string, unknown> = {};
      const mapRec = val as Record<string, JsonSchema>;
      for (const propKey of Object.keys(mapRec).sort(compareCodePoints)) {
        const propSchema = mapRec[propKey];
        if (propSchema !== undefined) {
          mapped[propKey] = sanitizeRexSchema(propSchema, defs, refDepth);
        }
      }
      out[key] = mapped;
      continue;
    }
    if (key === "enum" && Array.isArray(val)) {
      // Rex's Lua table args metadata omits nil entries; preserve non-null enum values.
      const filtered = val.filter((entry) => entry !== null && entry !== undefined);
      if (filtered.length > 0) {
        out[key] = filtered;
      }
      continue;
    }
    out[key] = stripNullsForLua(val);
  }
  return out;
}

function stripNullsForLua(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.filter((item) => item !== null && item !== undefined).map(stripNullsForLua);
  }
  if (typeof value === "object" && value !== null) {
    const rec = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(rec).sort(compareCodePoints)) {
      const v = rec[k];
      if (v !== null && v !== undefined) {
        out[k] = stripNullsForLua(v);
      }
    }
    return out;
  }
  return value;
}

/**
 * Builds the declarative `args` JSON Schema object passed to `rex.action({ args = ... })`.
 */
export function buildRexActionArgsSchema(
  params: readonly {
    readonly name: string;
    readonly required: boolean;
    readonly schema: JsonSchema;
  }[],
  componentsSchemas: Readonly<Record<string, JsonSchema>> = {},
): JsonSchemaObject {
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  for (const param of params) {
    properties[param.name] = sanitizeRexSchema(
      param.schema,
      componentsSchemas,
      new Map(),
    ) as JsonSchemaObject;
    if (param.required) {
      required.push(param.name);
    }
  }
  return {
    type: "object",
    properties,
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false,
  };
}
