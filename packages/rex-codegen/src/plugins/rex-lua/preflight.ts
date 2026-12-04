import type { CliAction } from "../../model.ts";
import { type JsonSchema, parseComponentRef } from "../../openrpc.ts";
import { luaString, toLuaLiteral } from "./escape.ts";

const NULL_SENTINEL_EXPR = "R.NULL";

function compareCodePoints(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Evaluates Draft-07 JSON Schema semantics to determine whether the JSON value `null`
 * is accepted by `schema`.
 */
export function schemaAdmitsNull(
  schema: JsonSchema,
  defs: Readonly<Record<string, JsonSchema>> = {},
  seenRefs: ReadonlySet<string> = new Set(),
): boolean {
  if (typeof schema === "boolean") {
    return schema;
  }
  if (schema.$ref !== undefined) {
    const parsed = parseComponentRef(schema.$ref);
    if (parsed === null || parsed.kind !== "schemas") return false;
    if (seenRefs.has(parsed.name)) return false;
    const target = defs[parsed.name];
    if (target === undefined) return false;
    const nextSeen = new Set(seenRefs);
    nextSeen.add(parsed.name);
    return schemaAdmitsNull(target, defs, nextSeen);
  }

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.includes("null")) return false;
  }
  if (Object.hasOwn(schema, "const") && schema.const !== null) {
    return false;
  }
  if (schema.enum !== undefined && !schema.enum.includes(null)) {
    return false;
  }
  if (schema.allOf !== undefined) {
    if (!schema.allOf.every((sub) => schemaAdmitsNull(sub, defs, seenRefs))) {
      return false;
    }
  }
  if (schema.anyOf !== undefined) {
    if (!schema.anyOf.some((sub) => schemaAdmitsNull(sub, defs, seenRefs))) {
      return false;
    }
  }
  if (schema.oneOf !== undefined) {
    let matches = 0;
    for (const sub of schema.oneOf) {
      if (schemaAdmitsNull(sub, defs, seenRefs)) matches += 1;
    }
    if (matches !== 1) return false;
  }
  if (schema.not !== undefined) {
    if (schemaAdmitsNull(schema.not, defs, seenRefs)) return false;
  }
  if (schema.if !== undefined) {
    if (schemaAdmitsNull(schema.if, defs, seenRefs)) {
      if (schema.then !== undefined && !schemaAdmitsNull(schema.then, defs, seenRefs)) {
        return false;
      }
    } else if (schema.else !== undefined && !schemaAdmitsNull(schema.else, defs, seenRefs)) {
      return false;
    }
  }
  return true;
}

/**
 * Returns the names of any required params on `action` whose Draft-07 schema admits `null`.
 */
export function findNullableRequiredParams(
  action: CliAction,
  defs: Readonly<Record<string, JsonSchema>> = {},
): readonly string[] {
  const offending: string[] = [];
  for (const param of action.params) {
    if (param.required && schemaAdmitsNull(param.schema, defs)) {
      offending.push(param.name);
    }
  }
  return offending;
}

function serializePreflightValue(value: unknown, indentLevel: number): string {
  if (Array.isArray(value)) {
    if (value.length === 0) return "R.EMPTY_ARR";
    const childIndent = "  ".repeat(indentLevel + 1);
    const closeIndent = "  ".repeat(indentLevel);
    const entries = value.map(
      (item) => `${childIndent}${serializePreflightValue(item, indentLevel + 1)},`,
    );
    return `{\n${entries.join("\n")}\n${closeIndent}}`;
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Readonly<Record<string, unknown>>;
    const keys = Object.keys(record).sort(compareCodePoints);
    if (keys.length === 0) return "R.EMPTY_OBJ";
    const childIndent = "  ".repeat(indentLevel + 1);
    const closeIndent = "  ".repeat(indentLevel);
    const entries: string[] = [];
    for (const key of keys) {
      const val = record[key];
      if (val === undefined) continue;
      entries.push(
        `${childIndent}[${luaString(key)}] = ${serializePreflightValue(val, indentLevel + 1)},`,
      );
    }
    if (entries.length === 0) return "R.EMPTY_OBJ";
    return `{\n${entries.join("\n")}\n${closeIndent}}`;
  }
  return toLuaLiteral(value, indentLevel, { nullLiteral: NULL_SENTINEL_EXPR });
}

/**
 * Serializes a Draft-07 `JsonSchema` into a deterministic Lua 5.1 table consumed by the
 * generated preflight validator and schema-aware JSON encoder.
 *
 * Intentionally omits ECMA-262 `pattern` / `patternProperties` regex strings because those
 * are checked by the CLI (-32602), not Lua 5.1, while recording `_has_pattern` and
 * `_has_pattern_props` markers so Lua delegates combinators (`oneOf`, `anyOf`, `not`,
 * `if`/`then`/`else`, `contains`, `additionalProperties`) whenever an omitted pattern
 * could change the outcome.
 */
export function serializeSchemaForLua(schema: JsonSchema, indentLevel = 0): string {
  const indent = "  ".repeat(indentLevel + 1);
  const closeIndent = "  ".repeat(indentLevel);

  if (typeof schema === "boolean") {
    return `{ _bool = ${schema ? "true" : "false"} }`;
  }
  if (schema.$ref !== undefined) {
    const parsed = parseComponentRef(schema.$ref);
    if (parsed !== null && parsed.kind === "schemas") {
      return `{ _ref = ${luaString(parsed.name)} }`;
    }
    return "{}";
  }

  const fields: string[] = [];

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    fields.push(`type = { ${types.map((t) => luaString(t)).join(", ")} }`);
  }
  if (Object.hasOwn(schema, "const")) {
    fields.push("_has_const = true");
    fields.push(`const_val = ${serializePreflightValue(schema.const, indentLevel + 1)}`);
  }
  if (schema.enum !== undefined) {
    fields.push(`enum_n = ${schema.enum.length}`);
    const entries = schema.enum.map((v) => serializePreflightValue(v, indentLevel + 2));
    fields.push(`enum_vals = { ${entries.join(", ")} }`);
  }
  if (schema.minLength !== undefined) fields.push(`minLength = ${schema.minLength}`);
  if (schema.maxLength !== undefined) fields.push(`maxLength = ${schema.maxLength}`);
  if (schema.pattern !== undefined) fields.push("_has_pattern = true");
  if (schema.minimum !== undefined) fields.push(`minimum = ${schema.minimum}`);
  if (schema.maximum !== undefined) fields.push(`maximum = ${schema.maximum}`);
  if (schema.exclusiveMinimum !== undefined) {
    fields.push(`exclusiveMinimum = ${schema.exclusiveMinimum}`);
  }
  if (schema.exclusiveMaximum !== undefined) {
    fields.push(`exclusiveMaximum = ${schema.exclusiveMaximum}`);
  }
  if (schema.multipleOf !== undefined) fields.push(`multipleOf = ${schema.multipleOf}`);
  if (schema.minItems !== undefined) fields.push(`minItems = ${schema.minItems}`);
  if (schema.maxItems !== undefined) fields.push(`maxItems = ${schema.maxItems}`);
  if (schema.uniqueItems === true) fields.push("uniqueItems = true");
  if (schema.items !== undefined) {
    if (Array.isArray(schema.items)) {
      const tupleList = schema.items as readonly JsonSchema[];
      fields.push(`tuple_n = ${tupleList.length}`);
      const tupleItems = tupleList.map((item) => serializeSchemaForLua(item, indentLevel + 2));
      fields.push(`tuple_items = {\n${indent}  ${tupleItems.join(`,\n${indent}  `)}\n${indent}}`);
    } else {
      fields.push(
        `item_schema = ${serializeSchemaForLua(schema.items as JsonSchema, indentLevel + 1)}`,
      );
    }
  }
  if (schema.additionalItems !== undefined) {
    if (typeof schema.additionalItems === "boolean") {
      fields.push(`additional_items_bool = ${schema.additionalItems ? "true" : "false"}`);
    } else {
      fields.push(
        `additional_items_schema = ${serializeSchemaForLua(schema.additionalItems, indentLevel + 1)}`,
      );
    }
  }
  if (schema.contains !== undefined) {
    fields.push(`contains = ${serializeSchemaForLua(schema.contains, indentLevel + 1)}`);
  }
  if (schema.minProperties !== undefined) fields.push(`minProperties = ${schema.minProperties}`);
  if (schema.maxProperties !== undefined) fields.push(`maxProperties = ${schema.maxProperties}`);
  if (schema.required !== undefined && schema.required.length > 0) {
    fields.push(`required = { ${schema.required.map((k) => luaString(k)).join(", ")} }`);
  }
  if (schema.properties !== undefined) {
    const propKeys = Object.keys(schema.properties).sort(compareCodePoints);
    if (propKeys.length > 0) {
      const propLines = propKeys.map((k) => {
        const ps = schema.properties?.[k];
        if (ps === undefined) return "";
        return `${indent}  [${luaString(k)}] = ${serializeSchemaForLua(ps, indentLevel + 2)},`;
      });
      fields.push(`properties = {\n${propLines.filter(Boolean).join("\n")}\n${indent}}`);
    }
  }
  if (schema.patternProperties !== undefined && Object.keys(schema.patternProperties).length > 0) {
    fields.push("_has_pattern_props = true");
  }
  if (schema.additionalProperties !== undefined) {
    if (typeof schema.additionalProperties === "boolean") {
      fields.push(`additional_props_bool = ${schema.additionalProperties ? "true" : "false"}`);
    } else {
      fields.push(
        `additional_props_schema = ${serializeSchemaForLua(schema.additionalProperties, indentLevel + 1)}`,
      );
    }
  }
  if (schema.propertyNames !== undefined) {
    fields.push(`propertyNames = ${serializeSchemaForLua(schema.propertyNames, indentLevel + 1)}`);
  }
  if (schema.dependencies !== undefined) {
    const depKeys = Object.keys(schema.dependencies).sort(compareCodePoints);
    if (depKeys.length > 0) {
      const depLines: string[] = [];
      for (const dk of depKeys) {
        const dep = schema.dependencies[dk];
        if (dep === undefined) continue;
        if (Array.isArray(dep)) {
          depLines.push(
            `${indent}  [${luaString(dk)}] = { _keys = { ${dep.map((x) => luaString(x)).join(", ")} } },`,
          );
        } else {
          depLines.push(
            `${indent}  [${luaString(dk)}] = { _schema = ${serializeSchemaForLua(dep as JsonSchema, indentLevel + 2)} },`,
          );
        }
      }
      fields.push(`dependencies = {\n${depLines.join("\n")}\n${indent}}`);
    }
  }
  if (schema.allOf !== undefined && schema.allOf.length > 0) {
    const subs = schema.allOf.map((s) => serializeSchemaForLua(s, indentLevel + 2));
    fields.push(`allOf = {\n${indent}  ${subs.join(`,\n${indent}  `)}\n${indent}}`);
  }
  if (schema.anyOf !== undefined && schema.anyOf.length > 0) {
    const subs = schema.anyOf.map((s) => serializeSchemaForLua(s, indentLevel + 2));
    fields.push(`anyOf = {\n${indent}  ${subs.join(`,\n${indent}  `)}\n${indent}}`);
  }
  if (schema.oneOf !== undefined && schema.oneOf.length > 0) {
    const subs = schema.oneOf.map((s) => serializeSchemaForLua(s, indentLevel + 2));
    fields.push(`oneOf = {\n${indent}  ${subs.join(`,\n${indent}  `)}\n${indent}}`);
  }
  if (schema.not !== undefined) {
    fields.push(`not_schema = ${serializeSchemaForLua(schema.not, indentLevel + 1)}`);
  }
  if (schema.if !== undefined) {
    fields.push(`if_schema = ${serializeSchemaForLua(schema.if, indentLevel + 1)}`);
    if (schema.then !== undefined) {
      fields.push(`then_schema = ${serializeSchemaForLua(schema.then, indentLevel + 1)}`);
    }
    if (schema.else !== undefined) {
      fields.push(`else_schema = ${serializeSchemaForLua(schema.else, indentLevel + 1)}`);
    }
  }
  if (schema.format !== undefined) {
    fields.push(`format = ${luaString(schema.format)}`);
  }

  if (fields.length === 0) return "{}";
  return `{\n${fields.map((f) => `${indent}${f},`).join("\n")}\n${closeIndent}}`;
}

/**
 * Serializes all `components.schemas` entries into one sorted Lua 5.1 table `local DEFS = { ... }`.
 */
export function serializeComponentDefsForLua(defs: Readonly<Record<string, JsonSchema>>): string {
  const keys = Object.keys(defs).sort(compareCodePoints);
  if (keys.length === 0) return "local DEFS = {}";
  const lines = keys.map((key) => {
    const schema = defs[key];
    if (schema === undefined) return "";
    return `  [${luaString(key)}] = ${serializeSchemaForLua(schema, 1)},`;
  });
  return `local DEFS = {\n${lines.filter(Boolean).join("\n")}\n}`;
}

/**
 * Emits the pure Lua 5.1 preflight validator, env-ref-group checker, and schema-aware
 * JSON request encoder attached onto the single local runtime table `R`.
 */
export function renderPreflightHelpersLua(): string {
  return [
    "R.NULL = {}",
    "R.EMPTY_ARR = {}",
    "R.EMPTY_OBJ = {}",
    "R.MAX_SAFE_INT = 9007199254740991",
    "",
    "function R.is_finite(n)",
    '  return type(n) == "number" and n == n and n ~= math.huge and n ~= -math.huge',
    "end",
    "",
    "function R.is_safe_int(n)",
    "  return R.is_finite(n) and math.floor(n) == n and n >= -R.MAX_SAFE_INT and n <= R.MAX_SAFE_INT",
    "end",
    "",
    "function R.utf8_len(s)",
    '  local _, count = string.gsub(s, "[^\\128-\\191]", "")',
    "  return count",
    "end",
    "",
    "function R.has_nul(s)",
    '  return type(s) == "string" and string.find(s, "\\000", 1, true) ~= nil',
    "end",
    "",
    "function R.inspect_array(t)",
    "  local n = 0",
    "  local max_i = 0",
    "  for k, _ in pairs(t) do",
    '    if type(k) ~= "number" or not R.is_finite(k) or math.floor(k) ~= k or k < 1 then',
    '      return false, 0, "non_array_key"',
    "    end",
    "    n = n + 1",
    "    if k > max_i then max_i = k end",
    "  end",
    "  if n ~= max_i then",
    '    return false, 0, "sparse_array"',
    "  end",
    "  return true, n, nil",
    "end",
    "",
    "function R.inspect_object(t)",
    "  local n = 0",
    "  for k, _ in pairs(t) do",
    '    if type(k) ~= "string" then',
    '      return false, 0, "non_string_key"',
    "    end",
    "    if R.has_nul(k) then",
    '      return false, 0, "nul_byte"',
    "    end",
    "    n = n + 1",
    "  end",
    "  return true, n, nil",
    "end",
    "",
    "function R.deep_eq(a, b, empty_kind)",
    "  if a == R.NULL or b == R.NULL then return a == b end",
    "  if b == R.EMPTY_ARR then",
    '    if type(a) ~= "table" or next(a) ~= nil then return false end',
    '    return empty_kind == nil or empty_kind == "array"',
    "  end",
    "  if b == R.EMPTY_OBJ then",
    '    if type(a) ~= "table" or next(a) ~= nil then return false end',
    '    return empty_kind == nil or empty_kind == "object"',
    "  end",
    "  if a == R.EMPTY_ARR or a == R.EMPTY_OBJ then",
    "    return a == b",
    "  end",
    "  if type(a) ~= type(b) then return false end",
    '  if type(a) ~= "table" then return a == b end',
    "  local count_a = 0",
    "  for k, v in pairs(a) do",
    "    count_a = count_a + 1",
    "    if not R.deep_eq(v, b[k], nil) then return false end",
    "  end",
    "  local count_b = 0",
    "  for _, _ in pairs(b) do count_b = count_b + 1 end",
    "  return count_a == count_b",
    "end",
    "",
    "local function copy_ref_depth(src)",
    "  local out = {}",
    "  if src ~= nil then",
    "    for k, v in pairs(src) do out[k] = v end",
    "  end",
    "  return out",
    "end",
    "",
    "function R.choose_empty_table_kind(schema, defs, ref_depth)",
    "  local prefers_arr = R.schema_prefers_array(schema, defs, {})",
    '  local first = prefers_arr and "array" or "object"',
    '  local second = prefers_arr and "object" or "array"',
    '  local ok1, unc1 = R.validate_value({}, schema, defs, "", {}, copy_ref_depth(ref_depth), first)',
    "  if ok1 and not unc1 then",
    "    return first, first",
    "  end",
    '  local ok2, unc2 = R.validate_value({}, schema, defs, "", {}, copy_ref_depth(ref_depth), second)',
    "  if ok2 and not unc2 then",
    "    return second, first",
    "  end",
    "  if ok1 then",
    "    return first, first",
    "  end",
    "  if ok2 then",
    "    return second, first",
    "  end",
    "  return nil, first",
    "end",
    "",
    "function R.check_tree_safety(val, field, issues, depth)",
    "  if depth > 64 then return end",
    "  local tv = type(val)",
    '  if tv == "string" then',
    "    if R.has_nul(val) then",
    '      issues[#issues + 1] = { field = field, code = "nul_byte" }',
    "    end",
    '  elseif tv == "number" then',
    "    if not R.is_finite(val) then",
    '      issues[#issues + 1] = { field = field, code = "non_finite" }',
    "    end",
    '  elseif tv == "table" then',
    "    for k, v in pairs(val) do",
    '      if type(k) == "string" then',
    "        if R.has_nul(k) then",
    '          issues[#issues + 1] = { field = field, code = "nul_byte" }',
    "        else",
    '          R.check_tree_safety(v, field .. "." .. k, issues, depth + 1)',
    "        end",
    '      elseif type(k) == "number" then',
    "        if not R.is_finite(k) then",
    '          issues[#issues + 1] = { field = field, code = "non_finite" }',
    "        else",
    '          R.check_tree_safety(v, field .. "[" .. tostring(k - 1) .. "]", issues, depth + 1)',
    "        end",
    "      end",
    "    end",
    "  end",
    "end",
    "",
    "function R.matches_type(val, tname, empty_kind)",
    '  if tname == "string" then return type(val) == "string" end',
    '  if tname == "boolean" then return type(val) == "boolean" end',
    '  if tname == "number" then return R.is_finite(val) end',
    '  if tname == "integer" then return R.is_safe_int(val) end',
    '  if tname == "array" then',
    '    if type(val) ~= "table" then return false end',
    "    if next(val) == nil and empty_kind ~= nil then",
    '      return empty_kind == "array"',
    "    end",
    "    local ok = R.inspect_array(val)",
    "    return ok",
    "  end",
    '  if tname == "object" then',
    '    if type(val) ~= "table" then return false end',
    "    if next(val) == nil and empty_kind ~= nil then",
    '      return empty_kind == "object"',
    "    end",
    "    local ok = R.inspect_object(val)",
    "    return ok",
    "  end",
    '  if tname == "null" then return false end',
    "  return false",
    "end",
    "",
    "function R.validate_value(val, schema, defs, field, issues, ref_depth, empty_kind)",
    "  if schema == nil then return true, false end",
    '  if type(val) == "table" and next(val) == nil and empty_kind == nil then',
    "    local chosen, primary = R.choose_empty_table_kind(schema, defs, ref_depth)",
    "    empty_kind = chosen or primary",
    "  end",
    "  if schema._bool ~= nil then",
    "    if not schema._bool then",
    '      issues[#issues + 1] = { field = field, code = "forbidden_value" }',
    "      return false, false",
    "    end",
    "    return true, false",
    "  end",
    "  if schema._ref ~= nil then",
    "    local rname = schema._ref",
    "    local cur = ref_depth[rname] or 0",
    "    if cur >= 2 then",
    "      return true, true",
    "    end",
    "    local target = defs[rname]",
    "    if target == nil then return true, true end",
    "    ref_depth[rname] = cur + 1",
    "    local ok, unc = R.validate_value(val, target, defs, field, issues, ref_depth, empty_kind)",
    "    ref_depth[rname] = cur",
    "    return ok, unc",
    "  end",
    "",
    "  local ok = true",
    "  local uncertain = false",
    "  if schema.type ~= nil then",
    "    local matched = false",
    "    local wants_int = false",
    "    local wants_arr = false",
    "    local wants_obj = false",
    "    for i = 1, #schema.type do",
    "      local tn = schema.type[i]",
    '      if tn == "integer" then wants_int = true end',
    '      if tn == "array" then wants_arr = true end',
    '      if tn == "object" then wants_obj = true end',
    "      if R.matches_type(val, tn, empty_kind) then",
    "        matched = true",
    "        break",
    "      end",
    "    end",
    "    if not matched then",
    '      local code = "invalid_type"',
    '      if wants_int and type(val) == "number" then',
    "        if not R.is_finite(val) then",
    '          code = "non_finite"',
    "        elseif math.floor(val) ~= val then",
    '          code = "not_integer"',
    "        else",
    '          code = "integer_out_of_range"',
    "        end",
    '      elseif wants_arr and not wants_obj and type(val) == "table" then',
    "        local _, _, acode = R.inspect_array(val)",
    "        if acode ~= nil then code = acode end",
    '      elseif wants_obj and not wants_arr and type(val) == "table" then',
    "        local _, _, ocode = R.inspect_object(val)",
    "        if ocode ~= nil then code = ocode end",
    "      end",
    "      issues[#issues + 1] = { field = field, code = code }",
    "      return false, false",
    "    end",
    "  end",
    "",
    "  if schema._has_const then",
    "    if not R.deep_eq(val, schema.const_val, empty_kind) then",
    '      issues[#issues + 1] = { field = field, code = "const_mismatch" }',
    "      ok = false",
    "    end",
    "  end",
    "",
    "  if schema.enum_n ~= nil then",
    "    local found = false",
    "    for i = 1, schema.enum_n do",
    "      if R.deep_eq(val, schema.enum_vals[i], empty_kind) then",
    "        found = true",
    "        break",
    "      end",
    "    end",
    "    if not found then",
    '      issues[#issues + 1] = { field = field, code = "enum_mismatch" }',
    "      ok = false",
    "    end",
    "  end",
    "",
    '  if type(val) == "string" then',
    "    local slen = R.utf8_len(val)",
    "    if schema.minLength ~= nil and slen < schema.minLength then",
    '      issues[#issues + 1] = { field = field, code = "min_length" }',
    "      ok = false",
    "    end",
    "    if schema.maxLength ~= nil and slen > schema.maxLength then",
    '      issues[#issues + 1] = { field = field, code = "max_length" }',
    "      ok = false",
    "    end",
    "    if schema._has_pattern then",
    "      uncertain = true",
    "    end",
    "  end",
    "",
    '  if type(val) == "number" then',
    "    if not R.is_finite(val) then",
    '      issues[#issues + 1] = { field = field, code = "non_finite" }',
    "      ok = false",
    "    else",
    "      if schema.minimum ~= nil and val < schema.minimum then",
    '        issues[#issues + 1] = { field = field, code = "minimum" }',
    "        ok = false",
    "      end",
    "      if schema.maximum ~= nil and val > schema.maximum then",
    '        issues[#issues + 1] = { field = field, code = "maximum" }',
    "        ok = false",
    "      end",
    "      if schema.exclusiveMinimum ~= nil and val <= schema.exclusiveMinimum then",
    '        issues[#issues + 1] = { field = field, code = "exclusive_minimum" }',
    "        ok = false",
    "      end",
    "      if schema.exclusiveMaximum ~= nil and val >= schema.exclusiveMaximum then",
    '        issues[#issues + 1] = { field = field, code = "exclusive_maximum" }',
    "        ok = false",
    "      end",
    "      if schema.multipleOf ~= nil and schema.multipleOf > 0 then",
    "        local q = val / schema.multipleOf",
    "        if math.abs(q - math.floor(q + 0.5)) > 1e-9 then",
    '          issues[#issues + 1] = { field = field, code = "multiple_of" }',
    "          ok = false",
    "        end",
    "      end",
    "    end",
    "  end",
    "",
    '  if type(val) == "table" then',
    "    local has_arr_rules = schema.minItems ~= nil or schema.maxItems ~= nil or schema.uniqueItems or schema.item_schema ~= nil or schema.tuple_items ~= nil or schema.contains ~= nil",
    '    local has_obj_rules = schema.minProperties ~= nil or schema.maxProperties ~= nil or schema.required ~= nil or schema.properties ~= nil or schema.additional_props_bool ~= nil or schema.additional_props_schema ~= nil or schema.propertyNames ~= nil or schema.dependencies ~= nil or schema.format == "key=value" or schema.format == "key-value"',
    "    local is_empty = (next(val) == nil)",
    "    local is_arr, arr_n, arr_err",
    "    local is_obj, obj_n, obj_err",
    "    if is_empty and empty_kind ~= nil then",
    '      is_arr = (empty_kind == "array")',
    "      arr_n = 0",
    '      arr_err = is_arr and nil or "invalid_type"',
    '      is_obj = (empty_kind == "object")',
    "      obj_n = 0",
    '      obj_err = is_obj and nil or "invalid_type"',
    "    else",
    "      is_arr, arr_n, arr_err = R.inspect_array(val)",
    "      is_obj, obj_n, obj_err = R.inspect_object(val)",
    "    end",
    "",
    "    if has_arr_rules and (is_arr or (not is_empty and not has_obj_rules)) then",
    "      if not is_arr then",
    '        issues[#issues + 1] = { field = field, code = arr_err or "invalid_type" }',
    "        ok = false",
    "      else",
    "        if schema.minItems ~= nil and arr_n < schema.minItems then",
    '          issues[#issues + 1] = { field = field, code = "min_items" }',
    "          ok = false",
    "        end",
    "        if schema.maxItems ~= nil and arr_n > schema.maxItems then",
    '          issues[#issues + 1] = { field = field, code = "max_items" }',
    "          ok = false",
    "        end",
    "        if schema.uniqueItems then",
    "          local dup = false",
    "          for i = 1, arr_n do",
    "            for j = i + 1, arr_n do",
    "              if R.deep_eq(val[i], val[j]) then dup = true; break end",
    "            end",
    "            if dup then break end",
    "          end",
    "          if dup then",
    '            issues[#issues + 1] = { field = field, code = "unique_items" }',
    "            ok = false",
    "          end",
    "        end",
    "        if schema.item_schema ~= nil then",
    "          for i = 1, arr_n do",
    '            local i_ok, i_unc = R.validate_value(val[i], schema.item_schema, defs, field .. "[" .. tostring(i - 1) .. "]", issues, ref_depth)',
    "            if not i_ok then",
    "              ok = false",
    "            elseif i_unc then",
    "              uncertain = true",
    "            end",
    "          end",
    "        elseif schema.tuple_items ~= nil then",
    "          for i = 1, arr_n do",
    "            if i <= schema.tuple_n then",
    '              local t_ok, t_unc = R.validate_value(val[i], schema.tuple_items[i], defs, field .. "[" .. tostring(i - 1) .. "]", issues, ref_depth)',
    "              if not t_ok then",
    "                ok = false",
    "              elseif t_unc then",
    "                uncertain = true",
    "              end",
    "            elseif schema.additional_items_bool == false then",
    '              issues[#issues + 1] = { field = field .. "[" .. tostring(i - 1) .. "]", code = "additional_item" }',
    "              ok = false",
    "            elseif schema.additional_items_schema ~= nil then",
    '              local ai_ok, ai_unc = R.validate_value(val[i], schema.additional_items_schema, defs, field .. "[" .. tostring(i - 1) .. "]", issues, ref_depth)',
    "              if not ai_ok then",
    "                ok = false",
    "              elseif ai_unc then",
    "                uncertain = true",
    "              end",
    "            end",
    "          end",
    "        end",
    "        if schema.contains ~= nil then",
    "          local any_def = false",
    "          local any_unc = false",
    "          for i = 1, arr_n do",
    "            local tmp_issues = {}",
    "            local c_ok, c_unc = R.validate_value(val[i], schema.contains, defs, field, tmp_issues, ref_depth)",
    "            if c_ok and not c_unc then",
    "              any_def = true",
    "              break",
    "            elseif c_ok then",
    "              any_unc = true",
    "            end",
    "          end",
    "          if not any_def then",
    "            if any_unc then",
    "              uncertain = true",
    "            else",
    '              issues[#issues + 1] = { field = field, code = "contains" }',
    "              ok = false",
    "            end",
    "          end",
    "        end",
    "      end",
    "    end",
    "",
    "    if is_obj and schema._has_pattern_props and obj_n > 0 then",
    "      uncertain = true",
    "    end",
    "",
    "    if has_obj_rules and (is_obj or (not is_empty and not has_arr_rules)) then",
    "      if not is_obj then",
    '        issues[#issues + 1] = { field = field, code = obj_err or "invalid_type" }',
    "        ok = false",
    "      else",
    "        if schema.minProperties ~= nil and obj_n < schema.minProperties then",
    '          issues[#issues + 1] = { field = field, code = "min_properties" }',
    "          ok = false",
    "        end",
    "        if schema.maxProperties ~= nil and obj_n > schema.maxProperties then",
    '          issues[#issues + 1] = { field = field, code = "max_properties" }',
    "          ok = false",
    "        end",
    "        if schema.required ~= nil then",
    "          for i = 1, #schema.required do",
    "            local rk = schema.required[i]",
    "            if val[rk] == nil then",
    '              issues[#issues + 1] = { field = field .. "." .. rk, code = "missing_required" }',
    "              ok = false",
    "            end",
    "          end",
    "        end",
    "        for k, v in pairs(val) do",
    '          if (schema.format == "key=value" or schema.format == "key-value") and string.find(k, "=", 1, true) ~= nil then',
    '            issues[#issues + 1] = { field = field, code = "equals_in_key" }',
    "            ok = false",
    "          end",
    "          if schema.propertyNames ~= nil then",
    '            local pn_ok, pn_unc = R.validate_value(k, schema.propertyNames, defs, field .. "." .. k, issues, ref_depth)',
    "            if not pn_ok then",
    "              ok = false",
    "            elseif pn_unc then",
    "              uncertain = true",
    "            end",
    "          end",
    "          local pschema = schema.properties and schema.properties[k] or nil",
    "          if pschema ~= nil then",
    '            local p_ok, p_unc = R.validate_value(v, pschema, defs, field .. "." .. k, issues, ref_depth)',
    "            if not p_ok then",
    "              ok = false",
    "            elseif p_unc then",
    "              uncertain = true",
    "            end",
    "          elseif schema._has_pattern_props then",
    "            uncertain = true",
    "          elseif schema.additional_props_bool == false then",
    '            issues[#issues + 1] = { field = field .. "." .. k, code = "additional_property" }',
    "            ok = false",
    "          elseif schema.additional_props_schema ~= nil then",
    '            local ap_ok, ap_unc = R.validate_value(v, schema.additional_props_schema, defs, field .. "." .. k, issues, ref_depth)',
    "            if not ap_ok then",
    "              ok = false",
    "            elseif ap_unc then",
    "              uncertain = true",
    "            end",
    "          end",
    "        end",
    "        if schema.dependencies ~= nil then",
    "          for dk, dep in pairs(schema.dependencies) do",
    "            if val[dk] ~= nil then",
    "              if dep._keys ~= nil then",
    "                for i = 1, #dep._keys do",
    "                  local reqk = dep._keys[i]",
    "                  if val[reqk] == nil then",
    '                    issues[#issues + 1] = { field = field .. "." .. reqk, code = "missing_dependency" }',
    "                    ok = false",
    "                  end",
    "                end",
    "              elseif dep._schema ~= nil then",
    "                local d_ok, d_unc = R.validate_value(val, dep._schema, defs, field, issues, ref_depth, empty_kind)",
    "                if not d_ok then",
    "                  ok = false",
    "                elseif d_unc then",
    "                  uncertain = true",
    "                end",
    "              end",
    "            end",
    "          end",
    "        end",
    "      end",
    "    end",
    "  end",
    "",
    "  if schema.allOf ~= nil then",
    "    for i = 1, #schema.allOf do",
    "      local s_ok, s_unc = R.validate_value(val, schema.allOf[i], defs, field, issues, ref_depth, empty_kind)",
    "      if not s_ok then",
    "        ok = false",
    "      elseif s_unc then",
    "        uncertain = true",
    "      end",
    "    end",
    "  end",
    "  if schema.anyOf ~= nil then",
    "    local def_passed = false",
    "    local any_unc = false",
    "    for i = 1, #schema.anyOf do",
    "      local tmp_issues = {}",
    "      local s_ok, s_unc = R.validate_value(val, schema.anyOf[i], defs, field, tmp_issues, ref_depth, empty_kind)",
    "      if s_ok and not s_unc then",
    "        def_passed = true",
    "        break",
    "      elseif s_ok then",
    "        any_unc = true",
    "      end",
    "    end",
    "    if not def_passed then",
    "      if any_unc then",
    "        uncertain = true",
    "      else",
    '        issues[#issues + 1] = { field = field, code = "any_of" }',
    "        ok = false",
    "      end",
    "    end",
    "  end",
    "  if schema.oneOf ~= nil then",
    "    local def_matches = 0",
    "    local unc_matches = 0",
    "    for i = 1, #schema.oneOf do",
    "      local tmp_issues = {}",
    "      local s_ok, s_unc = R.validate_value(val, schema.oneOf[i], defs, field, tmp_issues, ref_depth, empty_kind)",
    "      if s_ok then",
    "        if s_unc then",
    "          unc_matches = unc_matches + 1",
    "        else",
    "          def_matches = def_matches + 1",
    "        end",
    "      end",
    "    end",
    "    if def_matches > 1 or (def_matches == 0 and unc_matches == 0) then",
    '      issues[#issues + 1] = { field = field, code = "one_of" }',
    "      ok = false",
    "    elseif unc_matches > 0 then",
    "      uncertain = true",
    "    end",
    "  end",
    "  if schema.not_schema ~= nil then",
    "    local tmp_issues = {}",
    "    local n_ok, n_unc = R.validate_value(val, schema.not_schema, defs, field, tmp_issues, ref_depth, empty_kind)",
    "    if n_ok then",
    "      if n_unc then",
    "        uncertain = true",
    "      else",
    '        issues[#issues + 1] = { field = field, code = "not" }',
    "        ok = false",
    "      end",
    "    end",
    "  end",
    "  if schema.if_schema ~= nil then",
    "    local tmp_issues = {}",
    "    local if_ok, if_unc = R.validate_value(val, schema.if_schema, defs, field, tmp_issues, ref_depth, empty_kind)",
    "    if if_ok and not if_unc then",
    "      if schema.then_schema ~= nil then",
    "        local t_ok, t_unc = R.validate_value(val, schema.then_schema, defs, field, issues, ref_depth, empty_kind)",
    "        if not t_ok then",
    "          ok = false",
    "        elseif t_unc then",
    "          uncertain = true",
    "        end",
    "      end",
    "    elseif not if_ok then",
    "      if schema.else_schema ~= nil then",
    "        local e_ok, e_unc = R.validate_value(val, schema.else_schema, defs, field, issues, ref_depth, empty_kind)",
    "        if not e_ok then",
    "          ok = false",
    "        elseif e_unc then",
    "          uncertain = true",
    "        end",
    "      end",
    "    else",
    "      local t_ok, t_unc = true, false",
    "      if schema.then_schema ~= nil then",
    "        t_ok, t_unc = R.validate_value(val, schema.then_schema, defs, field, {}, ref_depth, empty_kind)",
    "      end",
    "      local e_ok, e_unc = true, false",
    "      if schema.else_schema ~= nil then",
    "        e_ok, e_unc = R.validate_value(val, schema.else_schema, defs, field, {}, ref_depth, empty_kind)",
    "      end",
    "      if not t_ok and not e_ok then",
    '        issues[#issues + 1] = { field = field, code = "if" }',
    "        ok = false",
    "      elseif not (t_ok and not t_unc and e_ok and not e_unc) then",
    "        uncertain = true",
    "      end",
    "    end",
    "  end",
    "  if not ok then return false, false end",
    "  return true, uncertain",
    "end",
    "",
    "function R.validate_action_args(raw_args, param_specs, defs)",
    "  local args = raw_args",
    "  if args == nil then args = {} end",
    '  if type(args) ~= "table" then',
    '    R.fail_err({ ok = false, error = "invalid_args", issues = { { field = "args", code = "invalid_type" } } })',
    "  end",
    "  local issues = {}",
    "  local is_obj, _, obj_err = R.inspect_object(args)",
    "  if not is_obj then",
    '    issues[#issues + 1] = { field = "args", code = obj_err or "invalid_type" }',
    '    R.fail_err({ ok = false, error = "invalid_args", issues = issues })',
    "  end",
    '  R.check_tree_safety(args, "args", issues, 0)',
    "  local known = {}",
    "  for i = 1, #param_specs do",
    "    known[param_specs[i].name] = param_specs[i]",
    "  end",
    "  local arg_keys = {}",
    "  for k, _ in pairs(args) do arg_keys[#arg_keys + 1] = k end",
    "  table.sort(arg_keys)",
    "  for i = 1, #arg_keys do",
    "    local k = arg_keys[i]",
    "    if known[k] == nil then",
    '      issues[#issues + 1] = { field = k, code = "additional_property" }',
    "    end",
    "  end",
    "  for i = 1, #param_specs do",
    "    local p = param_specs[i]",
    "    local v = args[p.name]",
    "    if v == nil then",
    "      if p.required then",
    '        issues[#issues + 1] = { field = p.name, code = "missing_required" }',
    "      end",
    "    else",
    "      R.validate_value(v, p.schema, defs, p.name, issues, {})",
    "    end",
    "  end",
    "  if #issues > 0 then",
    '    R.fail_err({ ok = false, error = "invalid_args", issues = issues })',
    "  end",
    "  return args",
    "end",
    "",
    "function R.check_env_groups(groups)",
    "  if groups == nil or #groups == 0 then return end",
    "  for i = 1, #groups do",
    "    local grp = groups[i]",
    "    local satisfied = false",
    "    for j = 1, #grp do",
    "      local v = os.getenv(grp[j])",
    '      if v ~= nil and v ~= "" then',
    "        satisfied = true",
    "      end",
    "      v = nil",
    "      if satisfied then break end",
    "    end",
    "    if not satisfied then",
    '      R.fail_err({ ok = false, error = "config_refused", reason = "missing_env_ref" })',
    "    end",
    "  end",
    "end",
    "",
    "function R.encode_json_string(s)",
    "  local out = {}",
    '  out[1] = "\\""',
    "  local n = #s",
    "  for i = 1, n do",
    "    local b = string.byte(s, i)",
    "    if b == 34 then",
    '      out[#out + 1] = "\\\\\\""',
    "    elseif b == 92 then",
    '      out[#out + 1] = "\\\\\\\\"',
    "    elseif b == 8 then",
    '      out[#out + 1] = "\\\\b"',
    "    elseif b == 12 then",
    '      out[#out + 1] = "\\\\f"',
    "    elseif b == 10 then",
    '      out[#out + 1] = "\\\\n"',
    "    elseif b == 13 then",
    '      out[#out + 1] = "\\\\r"',
    "    elseif b == 9 then",
    '      out[#out + 1] = "\\\\t"',
    "    elseif b < 32 then",
    '      out[#out + 1] = string.format("\\\\u%04x", b)',
    "    else",
    "      out[#out + 1] = string.char(b)",
    "    end",
    "  end",
    '  out[#out + 1] = "\\""',
    "  return table.concat(out)",
    "end",
    "",
    "function R.schema_prefers_array(schema, defs, seen)",
    "  if schema == nil or schema._bool ~= nil then return false end",
    "  if schema._ref ~= nil then",
    "    if seen[schema._ref] then return false end",
    "    seen[schema._ref] = true",
    "    local res = R.schema_prefers_array(defs[schema._ref], defs, seen)",
    "    seen[schema._ref] = nil",
    "    return res",
    "  end",
    "  local allows_arr = false",
    "  local allows_obj = false",
    "  if schema.type ~= nil then",
    "    for i = 1, #schema.type do",
    '      if schema.type[i] == "array" then allows_arr = true end',
    '      if schema.type[i] == "object" then allows_obj = true end',
    "    end",
    "    if allows_arr and not allows_obj then return true end",
    "    if allows_obj and not allows_arr then return false end",
    "  end",
    "  if (schema.item_schema ~= nil or schema.tuple_items ~= nil or schema.minItems ~= nil or schema.maxItems ~= nil) and not allows_obj then",
    "    return true",
    "  end",
    "  if schema.allOf ~= nil then",
    "    for i = 1, #schema.allOf do",
    "      if R.schema_prefers_array(schema.allOf[i], defs, seen) then return true end",
    "    end",
    "  end",
    "  local branches = schema.anyOf or schema.oneOf",
    "  if branches ~= nil then",
    "    local any_arr = false",
    "    local any_obj = false",
    "    for i = 1, #branches do",
    "      local b = branches[i]",
    "      if R.schema_prefers_array(b, defs, seen) then",
    "        any_arr = true",
    "      elseif b and b.type ~= nil then",
    "        for j = 1, #b.type do",
    '          if b.type[j] == "object" then any_obj = true end',
    "        end",
    "      end",
    "    end",
    "    if any_arr and not any_obj then return true end",
    "  end",
    "  return false",
    "end",
    "",
    "local function select_encoding_branch(value, branches, defs)",
    "  local possible",
    "  for i = 1, #branches do",
    '    local ok, uncertain = R.validate_value(value, branches[i], defs, "", {}, {})',
    "    if ok and not uncertain then return branches[i] end",
    "    if ok and possible == nil then possible = branches[i] end",
    "  end",
    "  return possible",
    "end",
    "",
    "-- Collects every schema that applies to member `key` of `value` (allOf conjuncts, sibling",
    "-- combinators, if/then/else and schema-form dependencies), so the empty-table choice meets them all.",
    "local function collect_child_schemas(value, schema, defs, key, seen, out)",
    "  if schema == nil then return end",
    "  if schema._ref ~= nil then",
    "    if seen[schema._ref] then return end",
    "    seen[schema._ref] = true",
    "    collect_child_schemas(value, defs[schema._ref], defs, key, seen, out)",
    "    seen[schema._ref] = nil",
    "    return",
    "  end",
    '  if type(key) == "number" then',
    "    if schema.item_schema ~= nil then",
    "      out[#out + 1] = schema.item_schema",
    "    elseif schema.tuple_items ~= nil then",
    "      if key <= schema.tuple_n then",
    "        out[#out + 1] = schema.tuple_items[key]",
    "      elseif schema.additional_items_schema ~= nil then",
    "        out[#out + 1] = schema.additional_items_schema",
    "      end",
    "    end",
    "  else",
    "    if schema.properties ~= nil and schema.properties[key] ~= nil then",
    "      out[#out + 1] = schema.properties[key]",
    "    elseif schema.additional_props_schema ~= nil then",
    "      out[#out + 1] = schema.additional_props_schema",
    "    end",
    "    if schema.dependencies ~= nil then",
    "      for dk, dep in pairs(schema.dependencies) do",
    "        if dep._schema ~= nil and value[dk] ~= nil then",
    "          collect_child_schemas(value, dep._schema, defs, key, seen, out)",
    "        end",
    "      end",
    "    end",
    "  end",
    "  if schema.allOf ~= nil then",
    "    for i = 1, #schema.allOf do",
    "      collect_child_schemas(value, schema.allOf[i], defs, key, seen, out)",
    "    end",
    "  end",
    "  -- Use the parent value to choose a branch before looking up its child schema.",
    "  if schema.anyOf ~= nil then",
    "    collect_child_schemas(value, select_encoding_branch(value, schema.anyOf, defs), defs, key, seen, out)",
    "  end",
    "  if schema.oneOf ~= nil then",
    "    collect_child_schemas(value, select_encoding_branch(value, schema.oneOf, defs), defs, key, seen, out)",
    "  end",
    "  if schema.if_schema ~= nil then",
    '    local ok, uncertain = R.validate_value(value, schema.if_schema, defs, "", {}, {})',
    "    if ok and not uncertain then",
    "      collect_child_schemas(value, schema.then_schema, defs, key, seen, out)",
    "    elseif not ok then",
    "      collect_child_schemas(value, schema.else_schema, defs, key, seen, out)",
    "    end",
    "  end",
    "end",
    "",
    "local function resolve_child_schema(value, schema, defs, key, seen)",
    "  local out = {}",
    "  collect_child_schemas(value, schema, defs, key, seen, out)",
    "  if #out <= 1 then return out[1] end",
    "  return { allOf = out }",
    "end",
    "",
    "function R.encode_json_value(val, schema, defs, depth)",
    "  if depth > 64 then",
    '    R.fail_err({ ok = false, error = "invalid_args", reason = "max_depth" })',
    "  end",
    "  local tv = type(val)",
    '  if tv == "string" then return R.encode_json_string(val) end',
    '  if tv == "boolean" then return val and "true" or "false" end',
    '  if tv == "number" then',
    "    if not R.is_finite(val) then",
    '      R.fail_err({ ok = false, error = "invalid_args", issues = { { field = "args", code = "non_finite" } } })',
    "    end",
    "    return rex.json.encode(val)",
    "  end",
    '  if tv == "table" then',
    "    if next(val) == nil then",
    "      local chosen, primary = R.choose_empty_table_kind(schema, defs, {})",
    '      if (chosen or primary) == "array" then',
    '        return "[]"',
    "      end",
    '      return "{}"',
    "    end",
    "    local is_arr, arr_n = R.inspect_array(val)",
    "    if is_arr then",
    "      local parts = {}",
    "      for i = 1, arr_n do",
    "        local isch = resolve_child_schema(val, schema, defs, i, {})",
    "        parts[i] = R.encode_json_value(val[i], isch, defs, depth + 1)",
    "      end",
    '      return "[" .. table.concat(parts, ",") .. "]"',
    "    end",
    "    local keys = {}",
    "    for k, _ in pairs(val) do",
    '      if type(k) == "string" then keys[#keys + 1] = k end',
    "    end",
    "    table.sort(keys)",
    "    local parts = {}",
    "    for i = 1, #keys do",
    "      local k = keys[i]",
    "      local v = val[k]",
    "      if v ~= nil then",
    "        local psch = resolve_child_schema(val, schema, defs, k, {})",
    '        parts[#parts + 1] = R.encode_json_string(k) .. ":" .. R.encode_json_value(v, psch, defs, depth + 1)',
    "      end",
    "    end",
    '    return "{" .. table.concat(parts, ",") .. "}"',
    "  end",
    '  R.fail_err({ ok = false, error = "invalid_args", reason = "unsupported_value" })',
    "end",
    "",
    "function R.encode_params_object(args, param_specs, defs)",
    "  local by_name = {}",
    "  for i = 1, #param_specs do",
    "    by_name[param_specs[i].name] = param_specs[i].schema",
    "  end",
    "  local keys = {}",
    "  for k, _ in pairs(args) do",
    '    if type(k) == "string" and args[k] ~= nil then',
    "      keys[#keys + 1] = k",
    "    end",
    "  end",
    "  table.sort(keys)",
    "  local parts = {}",
    "  for i = 1, #keys do",
    "    local k = keys[i]",
    '    parts[#parts + 1] = R.encode_json_string(k) .. ":" .. R.encode_json_value(args[k], by_name[k], defs, 0)',
    "  end",
    '  return "{" .. table.concat(parts, ",") .. "}"',
    "end",
  ].join("\n");
}
