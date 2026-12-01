// Pure JSON Schema walker that repairs Lua JSON encoding artifacts (`{}` where an
// array is expected) across `properties`, `items`, and `anyOf`/`oneOf`.

export type JsonSchemaLike = {
  type?: string | readonly string[];
  properties?: Record<string, JsonSchemaLike | undefined>;
  additionalProperties?: boolean | JsonSchemaLike;
  items?: JsonSchemaLike | readonly JsonSchemaLike[];
  prefixItems?: readonly JsonSchemaLike[];
  anyOf?: readonly JsonSchemaLike[];
  oneOf?: readonly JsonSchemaLike[];
  const?: unknown;
  enum?: readonly unknown[];
  $ref?: string;
  $defs?: Record<string, JsonSchemaLike | undefined>;
  definitions?: Record<string, JsonSchemaLike | undefined>;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveSchemaRef(
  schema: JsonSchemaLike,
  defs: Readonly<Record<string, JsonSchemaLike | undefined>>,
): JsonSchemaLike {
  if (typeof schema.$ref !== "string") return schema;
  for (const prefix of ["#/$defs/", "#/definitions/"]) {
    if (schema.$ref.startsWith(prefix)) {
      return defs[schema.$ref.slice(prefix.length)] ?? schema;
    }
  }
  return schema;
}

function schemaTypes(schema: JsonSchemaLike): readonly string[] {
  if (typeof schema.type === "string") return [schema.type];
  return Array.isArray(schema.type) ? schema.type : [];
}

function isArraySchema(
  schema: JsonSchemaLike,
  defs: Readonly<Record<string, JsonSchemaLike | undefined>>,
): boolean {
  const resolved = resolveSchemaRef(schema, defs);
  return schemaTypes(resolved).includes("array") || resolved.items !== undefined;
}

function isObjectSchema(
  schema: JsonSchemaLike,
  defs: Readonly<Record<string, JsonSchemaLike | undefined>>,
): boolean {
  const resolved = resolveSchemaRef(schema, defs);
  return schemaTypes(resolved).includes("object") || resolved.properties !== undefined;
}

function unionBranches(schema: JsonSchemaLike): readonly JsonSchemaLike[] {
  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) return schema.anyOf;
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) return schema.oneOf;
  return [];
}

function matchesDiscriminator(
  value: Record<string, unknown>,
  branch: JsonSchemaLike,
  defs: Readonly<Record<string, JsonSchemaLike | undefined>>,
): boolean {
  if (branch.properties === undefined) return false;
  let matched = false;
  for (const [key, propRaw] of Object.entries(branch.properties)) {
    if (propRaw === undefined || !Object.hasOwn(value, key)) continue;
    const prop = resolveSchemaRef(propRaw, defs);
    if (prop.const !== undefined) {
      if (value[key] !== prop.const) return false;
      matched = true;
    } else if (Array.isArray(prop.enum) && prop.enum.length > 0) {
      if (!prop.enum.includes(value[key])) return false;
      matched = true;
    }
  }
  return matched;
}

function countMatchingKeys(value: Record<string, unknown>, branch: JsonSchemaLike): number {
  const props = branch.properties;
  if (props === undefined) return 0;
  return Object.keys(props).filter((key) => Object.hasOwn(value, key)).length;
}

function pickObjectBranch(
  value: Record<string, unknown>,
  branches: readonly JsonSchemaLike[],
  defs: Readonly<Record<string, JsonSchemaLike | undefined>>,
): JsonSchemaLike | undefined {
  const objectBranches = branches
    .map((branch) => resolveSchemaRef(branch, defs))
    .filter((branch) => isObjectSchema(branch, defs));
  if (objectBranches.length <= 1) return objectBranches[0];

  const byDiscriminant = objectBranches.find((branch) => matchesDiscriminator(value, branch, defs));
  if (byDiscriminant !== undefined) return byDiscriminant;

  return objectBranches.reduce((best, candidate) =>
    countMatchingKeys(value, candidate) > countMatchingKeys(value, best) ? candidate : best,
  );
}

function shouldRepairEmptyTableToArray(
  schema: JsonSchemaLike,
  branches: readonly JsonSchemaLike[],
  defs: Readonly<Record<string, JsonSchemaLike | undefined>>,
): boolean {
  if (isArraySchema(schema, defs) && !isObjectSchema(schema, defs)) return true;
  if (branches.length === 0) return false;
  const hasArray = branches.some((branch) => isArraySchema(branch, defs));
  const hasObject = branches.some((branch) => isObjectSchema(branch, defs));
  return hasArray && !hasObject;
}

function repairArray(
  value: readonly unknown[],
  schema: JsonSchemaLike,
  branches: readonly JsonSchemaLike[],
  defs: Readonly<Record<string, JsonSchemaLike | undefined>>,
): unknown[] {
  let target = schema;
  if (!isArraySchema(target, defs) && branches.length > 0) {
    target =
      branches.map((b) => resolveSchemaRef(b, defs)).find((b) => isArraySchema(b, defs)) ?? target;
  }
  const itemSchema =
    target.items !== undefined && !Array.isArray(target.items)
      ? (target.items as JsonSchemaLike)
      : undefined;
  return value.map((entry, idx) => {
    const entrySchema = target.prefixItems?.[idx] ?? itemSchema;
    return fromLuaWithDefs(entry, entrySchema, defs);
  });
}

function repairObject(
  value: Record<string, unknown>,
  schema: JsonSchemaLike,
  branches: readonly JsonSchemaLike[],
  defs: Readonly<Record<string, JsonSchemaLike | undefined>>,
): Record<string, unknown> {
  const target =
    schema.properties === undefined && branches.length > 0
      ? (pickObjectBranch(value, branches, defs) ?? schema)
      : schema;
  const props = target.properties;
  const additional =
    typeof target.additionalProperties === "object" && target.additionalProperties !== null
      ? target.additionalProperties
      : undefined;
  const repaired: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    const propSchema = props !== undefined && Object.hasOwn(props, key) ? props[key] : additional;
    repaired[key] = fromLuaWithDefs(entry, propSchema, defs);
  }
  return repaired;
}

function fromLuaWithDefs(
  value: unknown,
  rawSchema: JsonSchemaLike | undefined,
  defs: Readonly<Record<string, JsonSchemaLike | undefined>>,
): unknown {
  if (rawSchema === undefined) return value;
  const schema = resolveSchemaRef(rawSchema, defs);
  const branches = unionBranches(schema);

  if (isPlainObject(value) && Object.keys(value).length === 0) {
    if (shouldRepairEmptyTableToArray(schema, branches, defs)) return [];
  }
  if (Array.isArray(value)) return repairArray(value, schema, branches, defs);
  if (isPlainObject(value)) return repairObject(value, schema, branches, defs);
  return value;
}

/**
 * Recursively repairs Lua JSON encoding artifacts (`{}` where an array is expected) across
 * `properties`, `items`, and `anyOf`/`oneOf` without mutating input or dropping bad fields.
 */
export function fromLua(value: unknown, schema: JsonSchemaLike): unknown {
  const defs: Record<string, JsonSchemaLike | undefined> = {
    ...(schema.definitions ?? {}),
    ...(schema.$defs ?? {}),
  };
  return fromLuaWithDefs(value, schema, defs);
}
