import { z } from "zod";

export const OPENRPC_VERSION_PATTERN = /^1\.4\.\d+$/;
export const METHOD_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)*$/;
export const RESERVED_RPC_PREFIX = "rpc.";
export const DRAFT07_SCHEMA_URI = "http://json-schema.org/draft-07/schema#";

export const COMPONENT_KINDS = [
  "schemas",
  "contentDescriptors",
  "errors",
  "tags",
  "examples",
  "examplePairings",
  "links",
] as const;

export type ComponentKind = (typeof COMPONENT_KINDS)[number];

export const FORBIDDEN_SCHEMA_KEYWORDS: readonly string[] = [
  "definitions",
  "$defs",
  "prefixItems",
  "unevaluatedProperties",
  "unevaluatedItems",
  "dependentRequired",
  "dependentSchemas",
  "$dynamicRef",
  "$dynamicAnchor",
  "$anchor",
  "$recursiveRef",
  "nullable",
  "discriminator",
  "xml",
  "example",
  "$id",
] as const;

const FORBIDDEN_SCHEMA_KEYWORD_SET = new Set<string>(FORBIDDEN_SCHEMA_KEYWORDS);

export const ALLOWED_DRAFT07_SCHEMA_KEYWORDS: readonly string[] = [
  "$schema",
  "$comment",
  "title",
  "description",
  "default",
  "readOnly",
  "writeOnly",
  "examples",
  "multipleOf",
  "maximum",
  "exclusiveMaximum",
  "minimum",
  "exclusiveMinimum",
  "maxLength",
  "minLength",
  "pattern",
  "items",
  "additionalItems",
  "maxItems",
  "minItems",
  "uniqueItems",
  "contains",
  "maxProperties",
  "minProperties",
  "required",
  "properties",
  "patternProperties",
  "additionalProperties",
  "dependencies",
  "propertyNames",
  "const",
  "enum",
  "type",
  "format",
  "contentMediaType",
  "contentEncoding",
  "if",
  "then",
  "else",
  "allOf",
  "anyOf",
  "oneOf",
  "not",
] as const;

const ALLOWED_DRAFT07_KEYWORD_SET = new Set<string>(ALLOWED_DRAFT07_SCHEMA_KEYWORDS);

const JSON_SCHEMA_PRIMITIVE_TYPES = new Set([
  "null",
  "boolean",
  "object",
  "array",
  "number",
  "string",
  "integer",
]);

const RFC6901_TOKEN_PATTERN = /^(?:[^~/]|~[01])+$/;
const REF_POINTER_PATTERN =
  /^#\/components\/(schemas|contentDescriptors|errors|tags|examples|examplePairings|links)\/([^/]+)$/;
const URL_USERINFO_PATTERN = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*@/;

export interface OpenRpcIssue {
  readonly pointer: string;
  readonly code: string;
  readonly message: string;
}

export class OpenRpcValidationError extends Error {
  readonly issues: readonly OpenRpcIssue[];

  constructor(issues: readonly OpenRpcIssue[]) {
    const formatted = issues
      .map((issue) => `${issue.pointer}: ${issue.message} [${issue.code}]`)
      .join("\n");
    super(`Invalid OpenRPC document:\n${formatted}`);
    this.name = "OpenRpcValidationError";
    this.issues = issues;
  }
}

export type JsonSchema = boolean | JsonSchemaObject;

export interface JsonSchemaObject {
  readonly $ref?: string;
  readonly $schema?: string;
  readonly $comment?: string;
  readonly title?: string;
  readonly description?: string;
  readonly default?: unknown;
  readonly readOnly?: boolean;
  readonly writeOnly?: boolean;
  readonly examples?: readonly unknown[];
  readonly multipleOf?: number;
  readonly maximum?: number;
  readonly exclusiveMaximum?: number;
  readonly minimum?: number;
  readonly exclusiveMinimum?: number;
  readonly maxLength?: number;
  readonly minLength?: number;
  readonly pattern?: string;
  readonly items?: JsonSchema | readonly JsonSchema[];
  readonly additionalItems?: JsonSchema;
  readonly maxItems?: number;
  readonly minItems?: number;
  readonly uniqueItems?: boolean;
  readonly contains?: JsonSchema;
  readonly maxProperties?: number;
  readonly minProperties?: number;
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  readonly patternProperties?: Readonly<Record<string, JsonSchema>>;
  readonly additionalProperties?: JsonSchema;
  readonly dependencies?: Readonly<Record<string, JsonSchema | readonly string[]>>;
  readonly propertyNames?: JsonSchema;
  readonly const?: unknown;
  readonly enum?: readonly unknown[];
  readonly type?: string | readonly string[];
  readonly format?: string;
  readonly contentMediaType?: string;
  readonly contentEncoding?: string;
  readonly if?: JsonSchema;
  readonly then?: JsonSchema;
  readonly else?: JsonSchema;
  readonly allOf?: readonly JsonSchema[];
  readonly anyOf?: readonly JsonSchema[];
  readonly oneOf?: readonly JsonSchema[];
  readonly not?: JsonSchema;
}

export interface ReferenceObject {
  readonly $ref: string;
}

export interface ContactObject {
  readonly name?: string;
  readonly url?: string;
  readonly email?: string;
  readonly [extension: `x-${string}`]: unknown;
}

export interface LicenseObject {
  readonly name: string;
  readonly url?: string;
  readonly [extension: `x-${string}`]: unknown;
}

export interface InfoObject {
  readonly title: string;
  readonly version: string;
  readonly description?: string;
  readonly termsOfService?: string;
  readonly contact?: ContactObject;
  readonly license?: LicenseObject;
  readonly [extension: `x-${string}`]: unknown;
}

export interface ServerVariableObject {
  readonly default: string;
  readonly enum?: readonly string[];
  readonly description?: string;
  readonly [extension: `x-${string}`]: unknown;
}

export interface ServerObject {
  readonly name: string;
  readonly url: string;
  readonly summary?: string;
  readonly description?: string;
  readonly variables?: Readonly<Record<string, ServerVariableObject>>;
  readonly [extension: `x-${string}`]: unknown;
}

export interface ExternalDocumentationObject {
  readonly url: string;
  readonly description?: string;
  readonly [extension: `x-${string}`]: unknown;
}

export interface TagObject {
  readonly name: string;
  readonly summary?: string;
  readonly description?: string;
  readonly externalDocs?: ExternalDocumentationObject;
  readonly [extension: `x-${string}`]: unknown;
}

export interface ErrorObject {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export interface ContentDescriptorObject {
  readonly name: string;
  readonly schema: JsonSchema;
  readonly summary?: string;
  readonly description?: string;
  readonly required?: boolean;
  readonly deprecated?: boolean;
  readonly [extension: `x-${string}`]: unknown;
}

export interface ExampleObject {
  readonly name?: string;
  readonly summary?: string;
  readonly description?: string;
  readonly value?: unknown;
  readonly externalValue?: string;
  readonly [extension: `x-${string}`]: unknown;
}

export interface ExamplePairingObject {
  readonly name: string;
  readonly description?: string;
  readonly summary?: string;
  readonly params: readonly (ExampleObject | ReferenceObject)[];
  readonly result?: ExampleObject | ReferenceObject;
  readonly [extension: `x-${string}`]: unknown;
}

export interface ResolvedExamplePairingObject {
  readonly name: string;
  readonly description?: string;
  readonly summary?: string;
  readonly params: readonly ExampleObject[];
  readonly result?: ExampleObject;
  readonly [extension: `x-${string}`]: unknown;
}

export interface LinkObject {
  readonly name: string;
  readonly description?: string;
  readonly summary?: string;
  readonly method?: string;
  readonly params?: Readonly<Record<string, unknown>>;
  readonly server?: ServerObject;
  readonly [extension: `x-${string}`]: unknown;
}

export interface ComponentsObject {
  readonly contentDescriptors?: Readonly<Record<string, ContentDescriptorObject | ReferenceObject>>;
  readonly schemas?: Readonly<Record<string, JsonSchema>>;
  readonly examples?: Readonly<Record<string, ExampleObject | ReferenceObject>>;
  readonly links?: Readonly<Record<string, LinkObject | ReferenceObject>>;
  readonly errors?: Readonly<Record<string, ErrorObject | ReferenceObject>>;
  readonly examplePairings?: Readonly<Record<string, ExamplePairingObject | ReferenceObject>>;
  readonly tags?: Readonly<Record<string, TagObject | ReferenceObject>>;
}

export interface MethodObject {
  readonly name: string;
  readonly summary: string;
  readonly description: string;
  readonly params: readonly (ContentDescriptorObject | ReferenceObject)[];
  readonly result: ContentDescriptorObject | ReferenceObject;
  readonly paramStructure?: "by-name" | "either";
  readonly tags?: readonly (TagObject | ReferenceObject)[];
  readonly externalDocs?: ExternalDocumentationObject;
  readonly deprecated?: boolean;
  readonly servers?: readonly ServerObject[];
  readonly errors?: readonly (ErrorObject | ReferenceObject)[];
  readonly links?: readonly (LinkObject | ReferenceObject)[];
  readonly examples?: readonly (ExamplePairingObject | ReferenceObject)[];
  readonly "x-rex-mutating": boolean;
  readonly "x-rex-timeout-ms"?: number;
  readonly "x-rex-keywords"?: readonly string[];
  readonly "x-rex-category"?: string;
  readonly "x-rex-auth"?: readonly string[];
  readonly [extension: `x-${string}`]: unknown;
}

export interface ResolvedMethodObject {
  readonly name: string;
  readonly summary: string;
  readonly description: string;
  readonly params: readonly ContentDescriptorObject[];
  readonly result: ContentDescriptorObject;
  readonly paramStructure?: "by-name" | "either";
  readonly tags?: readonly TagObject[];
  readonly externalDocs?: ExternalDocumentationObject;
  readonly deprecated?: boolean;
  readonly servers?: readonly ServerObject[];
  readonly errors?: readonly ErrorObject[];
  readonly links?: readonly LinkObject[];
  readonly examples?: readonly ResolvedExamplePairingObject[];
  readonly "x-rex-mutating": boolean;
  readonly "x-rex-timeout-ms"?: number;
  readonly "x-rex-keywords"?: readonly string[];
  readonly "x-rex-category"?: string;
  readonly "x-rex-auth"?: readonly string[];
  readonly [extension: `x-${string}`]: unknown;
}

export interface ResolvedOpenRpcDocument {
  readonly openrpc: string;
  readonly info: InfoObject;
  readonly servers?: readonly ServerObject[];
  readonly methods: readonly ResolvedMethodObject[];
  readonly components?: {
    readonly schemas?: Readonly<Record<string, JsonSchema>>;
  };
  readonly externalDocs?: ExternalDocumentationObject;
  readonly "x-rex-timeout-ms"?: number;
  readonly "x-rex-keywords"?: readonly string[];
  readonly "x-rex-category"?: string;
  readonly [extension: `x-${string}`]: unknown;
}

export function escapeJsonPointerSegment(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

export function unescapeJsonPointerSegment(segment: string): string {
  return segment.replace(/~1/g, "/").replace(/~0/g, "~");
}

export function appendPointer(base: string, segment: string | number): string {
  const encoded = escapeJsonPointerSegment(String(segment));
  return base === "" || base === "/" ? `/${encoded}` : `${base}/${encoded}`;
}

export function pathToJsonPointer(segments: readonly PropertyKey[]): string {
  if (segments.length === 0) return "/";
  return `/${segments.map((segment) => escapeJsonPointerSegment(String(segment))).join("/")}`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasReferenceKey(value: unknown): value is Record<string, unknown> & { $ref: unknown } {
  return isPlainRecord(value) && Object.hasOwn(value, "$ref");
}

export interface ParsedComponentRef {
  readonly kind: ComponentKind;
  readonly name: string;
  readonly canonical: string;
}

export function parseComponentRef(ref: string): ParsedComponentRef | null {
  const match = REF_POINTER_PATTERN.exec(ref);
  if (match === null) return null;
  const kind = match[1] as ComponentKind;
  const rawToken = match[2];
  if (rawToken === undefined || rawToken.length === 0) return null;
  if (!RFC6901_TOKEN_PATTERN.test(rawToken)) return null;
  const name = unescapeJsonPointerSegment(rawToken);
  return {
    kind,
    name,
    canonical: `#/components/${kind}/${escapeJsonPointerSegment(name)}`,
  };
}

function hasUrlUserinfo(rawUrl: string): boolean {
  if (URL_USERINFO_PATTERN.test(rawUrl)) return true;
  const substituted = rawUrl.replace(/\{[^{}]+\}/g, "placeholder");
  try {
    const parsed = new URL(substituted);
    return parsed.username.length > 0 || parsed.password.length > 0;
  } catch {
    return false;
  }
}

function defineOwnProperty(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function forwardZodIssues(
  ctx: z.RefinementCtx,
  issues: readonly z.ZodIssue[],
  prefixPath: readonly PropertyKey[] = [],
): void {
  for (const issue of issues) {
    if (issue.code === "unrecognized_keys") {
      for (const key of issue.keys) {
        ctx.addIssue({
          code: "custom",
          path: [...prefixPath, ...issue.path, key],
          message: `Unknown property "${key}" is not allowed`,
          params: { issueCode: "unknown_key" },
        });
      }
      continue;
    }

    const issueCode =
      issue.code === "custom" && typeof issue.params?.issueCode === "string"
        ? issue.params.issueCode
        : issue.code;
    ctx.addIssue({
      code: "custom",
      path: [...prefixPath, ...issue.path],
      message: issue.message,
      params: { issueCode },
    });
  }
}

/**
 * Record schema that iterates and preserves every own enumerable key from the original input
 * (including `"__proto__"`), preventing Zod's `z.record` from silently dropping own `"__proto__"`
 * entries before key/value validation or downstream schema inspection.
 */
function preservedRecord<ValueSchema extends z.ZodTypeAny>(valueSchema: ValueSchema) {
  return z.unknown().transform((raw, ctx): Record<string, z.output<ValueSchema>> => {
    if (!isPlainRecord(raw)) {
      ctx.addIssue({
        code: "custom",
        message: "Expected object record",
        params: { issueCode: "invalid_type" },
      });
      return z.NEVER;
    }

    const out: Record<string, z.output<ValueSchema>> = {};
    let hasError = false;
    for (const key of Object.keys(raw)) {
      const parsed = valueSchema.safeParse(raw[key]);
      if (!parsed.success) {
        hasError = true;
        forwardZodIssues(ctx, parsed.error.issues, [key]);
        continue;
      }
      defineOwnProperty(out, key, parsed.data);
    }

    if (hasError) {
      return z.NEVER;
    }
    return out;
  });
}

/**
 * Create a closed Zod object schema that allows `x-*` specification extensions
 * while refusing every unknown non-`x-` own property (including `"__proto__"`)
 * on the original input before Zod's `z.looseObject` can drop it.
 */
function extensibleClosedObject<Shape extends z.ZodRawShape>(shape: Shape) {
  const allowed = new Set<string>(Object.keys(shape));
  const inner = z.looseObject(shape);
  return z.unknown().transform((raw, ctx): z.output<typeof inner> => {
    if (!isPlainRecord(raw)) {
      ctx.addIssue({
        code: "custom",
        message: "Expected object",
        params: { issueCode: "invalid_type" },
      });
      return z.NEVER;
    }

    let hasError = false;
    for (const key of Object.keys(raw)) {
      if (allowed.has(key) || key.startsWith("x-")) continue;
      hasError = true;
      ctx.addIssue({
        code: "custom",
        path: [key],
        message: `Unknown property "${key}" is not allowed`,
        params: { issueCode: "unknown_key" },
      });
    }

    const parsed = inner.safeParse(raw);
    if (!parsed.success) {
      hasError = true;
      forwardZodIssues(ctx, parsed.error.issues);
    }

    if (hasError || !parsed.success) {
      return z.NEVER;
    }
    return parsed.data;
  });
}

function validateRexExtensions(
  value: Record<string, unknown>,
  ctx: z.RefinementCtx,
  requireMutating: boolean,
): void {
  if (requireMutating) {
    if (!Object.hasOwn(value, "x-rex-mutating")) {
      ctx.addIssue({
        code: "custom",
        path: ["x-rex-mutating"],
        message: "x-rex-mutating is required and must be a boolean",
        params: { issueCode: "missing_x_rex_mutating" },
      });
    } else if (typeof value["x-rex-mutating"] !== "boolean") {
      ctx.addIssue({
        code: "custom",
        path: ["x-rex-mutating"],
        message: "x-rex-mutating must be a boolean",
        params: { issueCode: "invalid_x_rex_mutating" },
      });
    }
  }

  if (Object.hasOwn(value, "x-rex-timeout-ms")) {
    const timeout = value["x-rex-timeout-ms"];
    if (typeof timeout !== "number" || !Number.isSafeInteger(timeout) || timeout <= 0) {
      ctx.addIssue({
        code: "custom",
        path: ["x-rex-timeout-ms"],
        message: "x-rex-timeout-ms must be a positive integer",
        params: { issueCode: "invalid_x_rex_timeout_ms" },
      });
    }
  }

  if (Object.hasOwn(value, "x-rex-keywords")) {
    const keywords = value["x-rex-keywords"];
    if (!Array.isArray(keywords) || !keywords.every((item) => typeof item === "string")) {
      ctx.addIssue({
        code: "custom",
        path: ["x-rex-keywords"],
        message: "x-rex-keywords must be a string array",
        params: { issueCode: "invalid_x_rex_keywords" },
      });
    }
  }

  if (Object.hasOwn(value, "x-rex-category")) {
    const category = value["x-rex-category"];
    if (typeof category !== "string" || category.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["x-rex-category"],
        message: "x-rex-category must be a non-empty string",
        params: { issueCode: "invalid_x_rex_category" },
      });
    }
  }

  if (Object.hasOwn(value, "x-rex-auth")) {
    const auth = value["x-rex-auth"];
    if (!Array.isArray(auth) || !auth.every((item) => typeof item === "string")) {
      ctx.addIssue({
        code: "custom",
        path: ["x-rex-auth"],
        message: "x-rex-auth must be a string array",
        params: { issueCode: "invalid_x_rex_auth" },
      });
    }
  }
}

export const ReferenceObjectSchema = z.strictObject({
  $ref: z.string().min(1),
});

export const ContactObjectSchema = extensibleClosedObject({
  name: z.string().optional(),
  url: z.string().optional(),
  email: z.string().optional(),
});

export const LicenseObjectSchema = extensibleClosedObject({
  name: z.string().min(1),
  url: z.string().optional(),
});

export const InfoObjectSchema = extensibleClosedObject({
  title: z.string().min(1),
  version: z.string().min(1),
  description: z.string().optional(),
  termsOfService: z.string().optional(),
  contact: ContactObjectSchema.optional(),
  license: LicenseObjectSchema.optional(),
});

export const ServerVariableObjectSchema = extensibleClosedObject({
  default: z.string(),
  enum: z.array(z.string()).optional(),
  description: z.string().optional(),
});

export const ServerObjectSchema = extensibleClosedObject({
  name: z.string().min(1),
  url: z.string().min(1),
  summary: z.string().optional(),
  description: z.string().optional(),
  variables: preservedRecord(ServerVariableObjectSchema).optional(),
}).superRefine((server, ctx) => {
  if (hasUrlUserinfo(server.url)) {
    ctx.addIssue({
      code: "custom",
      path: ["url"],
      message: "servers[].url must not contain userinfo",
      params: { issueCode: "server_url_userinfo" },
    });
  }
});

export const ExternalDocumentationObjectSchema = extensibleClosedObject({
  url: z.string().min(1),
  description: z.string().optional(),
});

export const TagObjectSchema = extensibleClosedObject({
  name: z.string().min(1),
  summary: z.string().optional(),
  description: z.string().optional(),
  externalDocs: ExternalDocumentationObjectSchema.optional(),
});

/** Closed ErrorObject: OpenRPC 1.4.1 forbids x-* and unknown keys on ErrorObject. */
export const ErrorObjectSchema = z.strictObject({
  code: z.number().int(),
  message: z.string(),
  data: z.unknown().optional(),
});

const RawSchemaValueSchema = z.union([z.boolean(), preservedRecord(z.unknown())]);

export const ContentDescriptorObjectSchema = extensibleClosedObject({
  name: z.string().min(1),
  schema: RawSchemaValueSchema,
  summary: z.string().optional(),
  description: z.string().optional(),
  required: z.boolean().optional(),
  deprecated: z.boolean().optional(),
});

export const ExampleObjectSchema = extensibleClosedObject({
  name: z.string().optional(),
  summary: z.string().optional(),
  description: z.string().optional(),
  value: z.unknown().optional(),
  externalValue: z.string().optional(),
});

function objectOrRefSchema<T extends z.ZodTypeAny>(objectSchema: T) {
  return z.unknown().superRefine((value, ctx) => {
    if (hasReferenceKey(value)) {
      const parsed = ReferenceObjectSchema.safeParse(value);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          if (issue.code === "unrecognized_keys") {
            for (const key of issue.keys) {
              ctx.addIssue({
                code: "custom",
                path: [key],
                message: `$ref object must not have sibling key "${key}"`,
                params: { issueCode: "ref_sibling_key" },
              });
            }
          } else {
            ctx.addIssue({
              code: "custom",
              path: issue.path,
              message: issue.message,
              params: { issueCode: "invalid_ref" },
            });
          }
        }
      }
      return;
    }

    const parsed = objectSchema.safeParse(value);
    if (!parsed.success) {
      forwardZodIssues(ctx, parsed.error.issues);
    }
  });
}

export const ExamplePairingObjectSchema = extensibleClosedObject({
  name: z.string().min(1),
  description: z.string().optional(),
  summary: z.string().optional(),
  params: z.array(objectOrRefSchema(ExampleObjectSchema)),
  result: objectOrRefSchema(ExampleObjectSchema).optional(),
});

export const LinkObjectSchema = extensibleClosedObject({
  name: z.string().min(1),
  description: z.string().optional(),
  summary: z.string().optional(),
  method: z.string().optional(),
  params: preservedRecord(z.unknown()).optional(),
  server: ServerObjectSchema.optional(),
});

/** Strictly closed ComponentsObject: rejects both x-* and unknown keys. */
export const ComponentsObjectSchema = z.strictObject({
  contentDescriptors: preservedRecord(objectOrRefSchema(ContentDescriptorObjectSchema)).optional(),
  schemas: preservedRecord(RawSchemaValueSchema).optional(),
  examples: preservedRecord(objectOrRefSchema(ExampleObjectSchema)).optional(),
  links: preservedRecord(objectOrRefSchema(LinkObjectSchema)).optional(),
  errors: preservedRecord(objectOrRefSchema(ErrorObjectSchema)).optional(),
  examplePairings: preservedRecord(objectOrRefSchema(ExamplePairingObjectSchema)).optional(),
  tags: preservedRecord(objectOrRefSchema(TagObjectSchema)).optional(),
});

export const MethodObjectSchema = extensibleClosedObject({
  name: z
    .string()
    .regex(
      METHOD_NAME_PATTERN,
      "Method name must match ^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)*$",
    )
    .refine(
      (name) => !name.startsWith(RESERVED_RPC_PREFIX),
      'Method name must not start with "rpc."',
    ),
  summary: z.string().min(1),
  description: z.string().min(1),
  params: z.array(objectOrRefSchema(ContentDescriptorObjectSchema)),
  result: objectOrRefSchema(ContentDescriptorObjectSchema),
  paramStructure: z
    .enum(["by-name", "either"], {
      message:
        'paramStructure must be "by-name", "either", or omitted ("by-position" is forbidden)',
    })
    .optional(),
  tags: z.array(objectOrRefSchema(TagObjectSchema)).optional(),
  externalDocs: ExternalDocumentationObjectSchema.optional(),
  deprecated: z.boolean().optional(),
  servers: z.array(ServerObjectSchema).optional(),
  errors: z.array(objectOrRefSchema(ErrorObjectSchema)).optional(),
  links: z.array(objectOrRefSchema(LinkObjectSchema)).optional(),
  examples: z.array(objectOrRefSchema(ExamplePairingObjectSchema)).optional(),
}).superRefine((method, ctx) => {
  validateRexExtensions(method as Record<string, unknown>, ctx, true);
});

export const RawOpenRpcDocumentSchema = extensibleClosedObject({
  openrpc: z
    .string()
    .regex(OPENRPC_VERSION_PATTERN, 'openrpc version must match 1.4.x ("^1\\.4\\.\\d+$")'),
  info: InfoObjectSchema,
  servers: z.array(ServerObjectSchema).optional(),
  methods: z.array(MethodObjectSchema),
  components: ComponentsObjectSchema.optional(),
  externalDocs: ExternalDocumentationObjectSchema.optional(),
}).superRefine((doc, ctx) => {
  validateRexExtensions(doc as Record<string, unknown>, ctx, false);
});

function collectZodIssues(error: z.ZodError, issues: OpenRpcIssue[]): void {
  for (const issue of error.issues) {
    if (issue.code === "unrecognized_keys") {
      for (const key of issue.keys) {
        issues.push({
          pointer: pathToJsonPointer([...issue.path, key]),
          code: "unknown_key",
          message: `Unknown property "${key}" is not allowed`,
        });
      }
      continue;
    }

    const customCode =
      issue.code === "custom" && typeof issue.params?.issueCode === "string"
        ? issue.params.issueCode
        : issue.code;
    issues.push({
      pointer: pathToJsonPointer(issue.path),
      code: customCode,
      message: issue.message,
    });
  }
}

function getComponentBucket(
  components: Record<string, unknown> | undefined,
  kind: ComponentKind,
): Record<string, unknown> | undefined {
  if (components === undefined || !Object.hasOwn(components, kind)) return undefined;
  const bucket = components[kind];
  return isPlainRecord(bucket) ? bucket : undefined;
}

function validateAndResolveComponentRefPointer(
  refValue: unknown,
  expectedKind: ComponentKind,
  components: Record<string, unknown> | undefined,
  pointer: string,
  issues: OpenRpcIssue[],
): ParsedComponentRef | null {
  if (typeof refValue !== "string") {
    issues.push({
      pointer: appendPointer(pointer, "$ref"),
      code: "invalid_ref",
      message: "$ref must be a string",
    });
    return null;
  }

  const parsed = parseComponentRef(refValue);
  if (parsed === null) {
    issues.push({
      pointer: appendPointer(pointer, "$ref"),
      code: "invalid_ref_target",
      message:
        '$ref must target "#/components/{schemas|contentDescriptors|errors|tags|examples|examplePairings|links}/<name>" (RFC 6901 unescaped)',
    });
    return null;
  }

  if (parsed.kind !== expectedKind) {
    issues.push({
      pointer: appendPointer(pointer, "$ref"),
      code: "wrong_ref_kind",
      message: `$ref must target "#/components/${expectedKind}/<name>", got "#/components/${parsed.kind}/..."`,
    });
    return null;
  }

  const bucket = getComponentBucket(components, parsed.kind);
  if (bucket === undefined || !Object.hasOwn(bucket, parsed.name)) {
    issues.push({
      pointer: appendPointer(pointer, "$ref"),
      code: "unresolved_ref",
      message: `Unresolved $ref "${refValue}"`,
    });
    return null;
  }

  return parsed;
}

function canonicalJsonKey(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") {
    if (typeof value === "number" && Object.is(value, -0)) return "0";
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonKey(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJsonKey(record[key])}`).join(",")}}`;
}

const RE2_MAX_REPEAT = 1000;
const RE2_MAX_PATTERN_LENGTH = 1000;
const RE2_NAMED_GROUP_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Exact intersection of Unicode `\p{...}` / `\P{...}` class names accepted by both
 * Go RE2 (`regexp/syntax`, used by `openrpc-linter validate`) and JS `RegExp(..., "u")`.
 */
const RE2_JS_UNICODE_CATEGORIES = new Set<string>([
  "Any",
  "C",
  "Cc",
  "Cf",
  "Co",
  "Cs",
  "L",
  "Ll",
  "Lm",
  "Lo",
  "Lt",
  "Lu",
  "M",
  "Mc",
  "Me",
  "Mn",
  "N",
  "Nd",
  "Nl",
  "No",
  "P",
  "Pc",
  "Pd",
  "Pe",
  "Pf",
  "Pi",
  "Po",
  "Ps",
  "S",
  "Sc",
  "Sk",
  "Sm",
  "So",
  "Z",
  "Zl",
  "Zp",
  "Zs",
]);

function validateDraft07Pattern(pattern: string, pointer: string, issues: OpenRpcIssue[]): void {
  try {
    new RegExp(pattern, "u");
  } catch (error) {
    issues.push({
      pointer,
      code: "invalid_schema_pattern",
      message: `Invalid regular expression "${pattern}": ${error instanceof Error ? error.message : String(error)}`,
    });
    return;
  }

  if (pattern.length > RE2_MAX_PATTERN_LENGTH) {
    issues.push({
      pointer,
      code: "invalid_schema_pattern",
      message: `Pattern length ${pattern.length} exceeds maximum of ${RE2_MAX_PATTERN_LENGTH} UTF-16 code units`,
    });
    return;
  }

  const groupStack: Array<{ maxRepeat: number; lastAtomRepeat: number }> = [
    { maxRepeat: 1, lastAtomRepeat: 1 },
  ];
  const topFrame = () =>
    groupStack[groupStack.length - 1] as { maxRepeat: number; lastAtomRepeat: number };

  let inCharClass = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "\\") {
      const next = pattern[i + 1];
      if (next === undefined) {
        issues.push({
          pointer,
          code: "invalid_schema_pattern",
          message: `Trailing escape in regular expression "${pattern}"`,
        });
        return;
      }
      if ((next === "p" || next === "P") && pattern[i + 2] === "{") {
        const closeBrace = pattern.indexOf("}", i + 3);
        const propName = closeBrace > i + 3 ? pattern.slice(i + 3, closeBrace) : "";
        if (!RE2_JS_UNICODE_CATEGORIES.has(propName)) {
          issues.push({
            pointer,
            code: "invalid_schema_pattern",
            message: `Unicode property escape "\\${next}{${propName}}" in pattern "${pattern}" is not supported by RE2`,
          });
          return;
        }
        i = closeBrace;
        if (!inCharClass) {
          topFrame().lastAtomRepeat = 1;
        }
        continue;
      }
      if (inCharClass && next === "b") {
        issues.push({
          pointer,
          code: "invalid_schema_pattern",
          message: `Backspace escape "\\b" inside character class in pattern "${pattern}" is not supported by RE2`,
        });
        return;
      }
      if (!inCharClass && next >= "1" && next <= "9") {
        issues.push({
          pointer,
          code: "invalid_schema_pattern",
          message: `Backreference "\\${next}" in pattern "${pattern}" is not supported by RE2`,
        });
        return;
      }
      if (!inCharClass && next === "k" && pattern[i + 2] === "<") {
        issues.push({
          pointer,
          code: "invalid_schema_pattern",
          message: `Named backreference "\\k<...>" in pattern "${pattern}" is not supported by RE2`,
        });
        return;
      }
      if (next === "u" || next === "c") {
        issues.push({
          pointer,
          code: "invalid_schema_pattern",
          message: `Escape sequence "\\${next}" in pattern "${pattern}" is not supported by RE2`,
        });
        return;
      }
      i += 1;
      if (!inCharClass) {
        topFrame().lastAtomRepeat = 1;
      }
      continue;
    }

    if (inCharClass) {
      if (ch === "]") {
        inCharClass = false;
        topFrame().lastAtomRepeat = 1;
      }
      continue;
    }

    if (ch === "[") {
      if (pattern[i + 1] === "]" || (pattern[i + 1] === "^" && pattern[i + 2] === "]")) {
        issues.push({
          pointer,
          code: "invalid_schema_pattern",
          message: `Empty character class in pattern "${pattern}" is not supported by RE2`,
        });
        return;
      }
      inCharClass = true;
      continue;
    }

    if (ch === "(") {
      if (pattern[i + 1] === "?") {
        const third = pattern[i + 2];
        if (third === "=" || third === "!") {
          issues.push({
            pointer,
            code: "invalid_schema_pattern",
            message: `Lookahead "(?${third}...)" in pattern "${pattern}" is not supported by RE2`,
          });
          return;
        }
        if (third === "<") {
          if (pattern[i + 3] === "=" || pattern[i + 3] === "!") {
            issues.push({
              pointer,
              code: "invalid_schema_pattern",
              message: `Lookbehind "(?<${pattern[i + 3]}...)" in pattern "${pattern}" is not supported by RE2`,
            });
            return;
          }
          const closeAngle = pattern.indexOf(">", i + 3);
          const groupName = closeAngle > i + 3 ? pattern.slice(i + 3, closeAngle) : "";
          if (!RE2_NAMED_GROUP_PATTERN.test(groupName)) {
            issues.push({
              pointer,
              code: "invalid_schema_pattern",
              message: `Named capture group "(?<${groupName}>...)" in pattern "${pattern}" is not supported by RE2`,
            });
            return;
          }
          i = closeAngle;
          groupStack.push({ maxRepeat: 1, lastAtomRepeat: 1 });
          continue;
        }
        const colonIdx = pattern.indexOf(":", i + 2);
        if (colonIdx >= 0) {
          i = colonIdx;
        }
        groupStack.push({ maxRepeat: 1, lastAtomRepeat: 1 });
        continue;
      }
      groupStack.push({ maxRepeat: 1, lastAtomRepeat: 1 });
      continue;
    }

    if (ch === ")") {
      if (groupStack.length > 1) {
        const closed = groupStack.pop() as { maxRepeat: number; lastAtomRepeat: number };
        const groupFactor = Math.max(closed.maxRepeat, closed.lastAtomRepeat);
        const parent = topFrame();
        parent.lastAtomRepeat = groupFactor;
        parent.maxRepeat = Math.max(parent.maxRepeat, groupFactor);
      }
      continue;
    }

    if (ch === "|") {
      topFrame().lastAtomRepeat = 1;
      continue;
    }

    if (ch === "{") {
      const closeBrace = pattern.indexOf("}", i + 1);
      if (closeBrace > i + 1) {
        const body = pattern.slice(i + 1, closeBrace);
        const repMatch = /^(\d+)(?:,(\d*))?$/.exec(body);
        if (repMatch !== null) {
          const min = Number.parseInt(repMatch[1] ?? "0", 10);
          const hasComma = repMatch[2] !== undefined;
          const max =
            hasComma && (repMatch[2]?.length ?? 0) > 0
              ? Number.parseInt(repMatch[2] ?? "0", 10)
              : undefined;
          if (
            !Number.isSafeInteger(min) ||
            min > RE2_MAX_REPEAT ||
            (max !== undefined && (!Number.isSafeInteger(max) || max > RE2_MAX_REPEAT))
          ) {
            issues.push({
              pointer,
              code: "invalid_schema_pattern",
              message: `Repeat count "{${body}}" in pattern "${pattern}" exceeds RE2 maximum of ${RE2_MAX_REPEAT}`,
            });
            return;
          }
          const factor = max !== undefined ? Math.max(min, max) : min;
          const frame = topFrame();
          const combined = frame.lastAtomRepeat * factor;
          if (combined > RE2_MAX_REPEAT) {
            issues.push({
              pointer,
              code: "invalid_schema_pattern",
              message: `Nested repeat factor ${combined} from "{${body}}" in pattern "${pattern}" exceeds RE2 maximum of ${RE2_MAX_REPEAT}`,
            });
            return;
          }
          frame.lastAtomRepeat = combined;
          frame.maxRepeat = Math.max(frame.maxRepeat, combined);
        }
        i = closeBrace;
        continue;
      }
    }

    if (ch === "*" || ch === "+" || ch === "?") {
      continue;
    }

    topFrame().lastAtomRepeat = 1;
  }
}

function validateDraft07Schema(
  schema: unknown,
  pointer: string,
  components: Record<string, unknown> | undefined,
  issues: OpenRpcIssue[],
  followSchemaRefs: boolean,
  visitedSchemaNames: Set<string>,
): void {
  if (typeof schema === "boolean") return;
  if (!isPlainRecord(schema)) {
    issues.push({
      pointer,
      code: "invalid_schema",
      message: "Schema Object must be a JSON object or boolean",
    });
    return;
  }

  if (Object.hasOwn(schema, "$ref")) {
    const keys = Object.keys(schema);
    for (const key of keys) {
      if (key !== "$ref") {
        issues.push({
          pointer: appendPointer(pointer, key),
          code: "ref_sibling_key",
          message: `$ref schema object must not have sibling key "${key}"`,
        });
      }
    }
    const parsed = validateAndResolveComponentRefPointer(
      schema.$ref,
      "schemas",
      components,
      pointer,
      issues,
    );
    if (followSchemaRefs && parsed !== null && !visitedSchemaNames.has(parsed.name)) {
      const bucket = getComponentBucket(components, "schemas");
      if (bucket !== undefined && Object.hasOwn(bucket, parsed.name)) {
        visitedSchemaNames.add(parsed.name);
        validateDraft07Schema(
          bucket[parsed.name],
          appendPointer("/components/schemas", parsed.name),
          components,
          issues,
          true,
          visitedSchemaNames,
        );
      }
    }
    return;
  }

  for (const key of Object.keys(schema)) {
    const keyPtr = appendPointer(pointer, key);
    if (FORBIDDEN_SCHEMA_KEYWORD_SET.has(key)) {
      issues.push({
        pointer: keyPtr,
        code: "forbidden_schema_keyword",
        message: `Forbidden Schema Object keyword "${key}"`,
      });
      continue;
    }

    if (key === "$schema") {
      if (schema[key] !== DRAFT07_SCHEMA_URI) {
        issues.push({
          pointer: keyPtr,
          code: "invalid_schema_uri",
          message: `$schema must be "${DRAFT07_SCHEMA_URI}"`,
        });
      }
      continue;
    }

    if (!ALLOWED_DRAFT07_KEYWORD_SET.has(key)) {
      issues.push({
        pointer: keyPtr,
        code: "unsupported_schema_keyword",
        message: `Unsupported Schema Object keyword "${key}" (only Draft-07 keywords are permitted)`,
      });
    }
  }

  if (Object.hasOwn(schema, "type")) {
    const typeVal = schema.type;
    const typePtr = appendPointer(pointer, "type");
    if (typeof typeVal === "string") {
      if (!JSON_SCHEMA_PRIMITIVE_TYPES.has(typeVal)) {
        issues.push({
          pointer: typePtr,
          code: "invalid_schema_type",
          message: `Invalid JSON Schema type "${typeVal}"`,
        });
      }
    } else if (Array.isArray(typeVal) && typeVal.length > 0) {
      const seen = new Set<string>();
      for (let i = 0; i < typeVal.length; i += 1) {
        const entry = typeVal[i];
        if (typeof entry !== "string" || !JSON_SCHEMA_PRIMITIVE_TYPES.has(entry)) {
          issues.push({
            pointer: appendPointer(typePtr, i),
            code: "invalid_schema_type",
            message: "Invalid JSON Schema type entry",
          });
        } else if (seen.has(entry)) {
          issues.push({
            pointer: appendPointer(typePtr, i),
            code: "duplicate_schema_type",
            message: `Duplicate JSON Schema type "${entry}"`,
          });
        } else {
          seen.add(entry);
        }
      }
    } else {
      issues.push({
        pointer: typePtr,
        code: "invalid_schema_type",
        message: "type must be a JSON Schema type name or non-empty array of type names",
      });
    }
  }

  for (const numericBound of [
    "minimum",
    "maximum",
    "exclusiveMinimum",
    "exclusiveMaximum",
  ] as const) {
    if (Object.hasOwn(schema, numericBound)) {
      const val = schema[numericBound];
      if (typeof val !== "number" || !Number.isFinite(val)) {
        issues.push({
          pointer: appendPointer(pointer, numericBound),
          code: "invalid_schema_number",
          message: `${numericBound} must be a finite number in Draft-07`,
        });
      }
    }
  }

  if (Object.hasOwn(schema, "multipleOf")) {
    const val = schema.multipleOf;
    if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) {
      issues.push({
        pointer: appendPointer(pointer, "multipleOf"),
        code: "invalid_schema_number",
        message: "multipleOf must be a finite number greater than 0",
      });
    }
  }

  for (const intBound of [
    "minLength",
    "maxLength",
    "minItems",
    "maxItems",
    "minProperties",
    "maxProperties",
  ] as const) {
    if (Object.hasOwn(schema, intBound)) {
      const val = schema[intBound];
      if (typeof val !== "number" || !Number.isSafeInteger(val) || val < 0) {
        issues.push({
          pointer: appendPointer(pointer, intBound),
          code: "invalid_schema_integer",
          message: `${intBound} must be a non-negative integer`,
        });
      }
    }
  }

  for (const boolKeyword of ["uniqueItems", "readOnly", "writeOnly"] as const) {
    if (Object.hasOwn(schema, boolKeyword) && typeof schema[boolKeyword] !== "boolean") {
      issues.push({
        pointer: appendPointer(pointer, boolKeyword),
        code: "invalid_schema_boolean",
        message: `${boolKeyword} must be a boolean`,
      });
    }
  }

  for (const strKeyword of [
    "format",
    "title",
    "description",
    "$comment",
    "contentMediaType",
    "contentEncoding",
  ] as const) {
    if (Object.hasOwn(schema, strKeyword) && typeof schema[strKeyword] !== "string") {
      issues.push({
        pointer: appendPointer(pointer, strKeyword),
        code: "invalid_schema_string",
        message: `${strKeyword} must be a string`,
      });
    }
  }

  if (Object.hasOwn(schema, "examples") && !Array.isArray(schema.examples)) {
    issues.push({
      pointer: appendPointer(pointer, "examples"),
      code: "invalid_schema_examples",
      message: "examples must be an array",
    });
  }

  if (Object.hasOwn(schema, "pattern")) {
    const patPtr = appendPointer(pointer, "pattern");
    if (typeof schema.pattern !== "string") {
      issues.push({
        pointer: patPtr,
        code: "invalid_schema_pattern",
        message: "pattern must be a string",
      });
    } else {
      validateDraft07Pattern(schema.pattern, patPtr, issues);
    }
  }

  if (Object.hasOwn(schema, "required")) {
    const req = schema.required;
    const reqPtr = appendPointer(pointer, "required");
    if (!Array.isArray(req) || !req.every((item) => typeof item === "string")) {
      issues.push({
        pointer: reqPtr,
        code: "invalid_schema_required",
        message: "required must be a string array",
      });
    } else if (new Set(req).size !== req.length) {
      issues.push({
        pointer: reqPtr,
        code: "duplicate_schema_required",
        message: "required entries must be unique",
      });
    }
  }

  if (Object.hasOwn(schema, "enum")) {
    const en = schema.enum;
    const enumPtr = appendPointer(pointer, "enum");
    if (!Array.isArray(en) || en.length === 0) {
      issues.push({
        pointer: enumPtr,
        code: "invalid_schema_enum",
        message: "enum must be a non-empty array",
      });
    } else {
      const seenEnum = new Set<string>();
      for (const item of en) {
        const key = canonicalJsonKey(item);
        if (seenEnum.has(key)) {
          issues.push({
            pointer: enumPtr,
            code: "duplicate_schema_enum",
            message: "enum entries must be unique",
          });
          break;
        }
        seenEnum.add(key);
      }
    }
  }

  for (const mapKeyword of ["properties", "patternProperties"] as const) {
    if (!Object.hasOwn(schema, mapKeyword)) continue;
    const mapVal = schema[mapKeyword];
    const mapPtr = appendPointer(pointer, mapKeyword);
    if (!isPlainRecord(mapVal)) {
      issues.push({
        pointer: mapPtr,
        code: "invalid_schema_map",
        message: `${mapKeyword} must be an object mapping names to schemas`,
      });
      continue;
    }
    for (const propName of Object.keys(mapVal)) {
      const propPtr = appendPointer(mapPtr, propName);
      if (mapKeyword === "patternProperties") {
        validateDraft07Pattern(propName, propPtr, issues);
      }
      validateDraft07Schema(
        mapVal[propName],
        propPtr,
        components,
        issues,
        followSchemaRefs,
        visitedSchemaNames,
      );
    }
  }

  if (Object.hasOwn(schema, "additionalProperties")) {
    validateDraft07Schema(
      schema.additionalProperties,
      appendPointer(pointer, "additionalProperties"),
      components,
      issues,
      followSchemaRefs,
      visitedSchemaNames,
    );
  }

  if (Object.hasOwn(schema, "items")) {
    const itemsVal = schema.items;
    const itemsPtr = appendPointer(pointer, "items");
    if (Array.isArray(itemsVal)) {
      if (itemsVal.length === 0) {
        issues.push({
          pointer: itemsPtr,
          code: "invalid_schema_items",
          message: "items array must be non-empty",
        });
      }
      for (let i = 0; i < itemsVal.length; i += 1) {
        validateDraft07Schema(
          itemsVal[i],
          appendPointer(itemsPtr, i),
          components,
          issues,
          followSchemaRefs,
          visitedSchemaNames,
        );
      }
    } else {
      validateDraft07Schema(
        itemsVal,
        itemsPtr,
        components,
        issues,
        followSchemaRefs,
        visitedSchemaNames,
      );
    }
  }

  if (Object.hasOwn(schema, "additionalItems")) {
    validateDraft07Schema(
      schema.additionalItems,
      appendPointer(pointer, "additionalItems"),
      components,
      issues,
      followSchemaRefs,
      visitedSchemaNames,
    );
  }

  for (const singleSubschema of [
    "contains",
    "propertyNames",
    "not",
    "if",
    "then",
    "else",
  ] as const) {
    if (!Object.hasOwn(schema, singleSubschema)) continue;
    validateDraft07Schema(
      schema[singleSubschema],
      appendPointer(pointer, singleSubschema),
      components,
      issues,
      followSchemaRefs,
      visitedSchemaNames,
    );
  }

  for (const listKeyword of ["allOf", "anyOf", "oneOf"] as const) {
    if (!Object.hasOwn(schema, listKeyword)) continue;
    const listVal = schema[listKeyword];
    const listPtr = appendPointer(pointer, listKeyword);
    if (!Array.isArray(listVal) || listVal.length === 0) {
      issues.push({
        pointer: listPtr,
        code: "invalid_schema_array",
        message: `${listKeyword} must be a non-empty array of schemas`,
      });
      continue;
    }
    for (let i = 0; i < listVal.length; i += 1) {
      validateDraft07Schema(
        listVal[i],
        appendPointer(listPtr, i),
        components,
        issues,
        followSchemaRefs,
        visitedSchemaNames,
      );
    }
  }

  if (Object.hasOwn(schema, "dependencies")) {
    const deps = schema.dependencies;
    const depsPtr = appendPointer(pointer, "dependencies");
    if (!isPlainRecord(deps)) {
      issues.push({
        pointer: depsPtr,
        code: "invalid_schema_dependencies",
        message: "dependencies must be an object",
      });
    } else {
      for (const depKey of Object.keys(deps)) {
        const depVal = deps[depKey];
        const depPtr = appendPointer(depsPtr, depKey);
        if (Array.isArray(depVal)) {
          if (!depVal.every((item) => typeof item === "string")) {
            issues.push({
              pointer: depPtr,
              code: "invalid_schema_dependencies",
              message: "property dependency array must contain only strings",
            });
          } else if (new Set(depVal).size !== depVal.length) {
            issues.push({
              pointer: depPtr,
              code: "duplicate_schema_dependencies",
              message: "property dependency array entries must be unique",
            });
          }
        } else {
          validateDraft07Schema(
            depVal,
            depPtr,
            components,
            issues,
            followSchemaRefs,
            visitedSchemaNames,
          );
        }
      }
    }
  }
}

type NonSchemaComponentKind = Exclude<ComponentKind, "schemas">;

const NON_SCHEMA_COMPONENT_KINDS: readonly NonSchemaComponentKind[] = [
  "contentDescriptors",
  "errors",
  "tags",
  "examples",
  "examplePairings",
  "links",
];

function resolveNonSchemaRef(
  value: unknown,
  kind: NonSchemaComponentKind,
  components: Record<string, unknown> | undefined,
  pointer: string,
  issues: OpenRpcIssue[],
  activeChain: Set<string> = new Set(),
): unknown {
  let current = value;
  let currentPtr = pointer;

  while (hasReferenceKey(current)) {
    const parsed = validateAndResolveComponentRefPointer(
      current.$ref,
      kind,
      components,
      currentPtr,
      issues,
    );
    if (parsed === null) return null;

    if (activeChain.has(parsed.canonical)) {
      issues.push({
        pointer: appendPointer(currentPtr, "$ref"),
        code: "cyclic_component_ref",
        message: `Cyclic $ref detected among non-schema components at "${parsed.canonical}"`,
      });
      return null;
    }

    activeChain.add(parsed.canonical);
    const bucket = getComponentBucket(components, parsed.kind);
    current = bucket?.[parsed.name];
    currentPtr = appendPointer(appendPointer("/components", parsed.kind), parsed.name);
  }

  return structuredClone(current);
}

function resolveExamplePairing(
  raw: unknown,
  components: Record<string, unknown> | undefined,
  pointer: string,
  issues: OpenRpcIssue[],
): ResolvedExamplePairingObject | null {
  const resolved = resolveNonSchemaRef(raw, "examplePairings", components, pointer, issues);
  if (!isPlainRecord(resolved)) return null;

  const resolvedParams: ExampleObject[] = [];
  if (Array.isArray(resolved.params)) {
    for (let i = 0; i < resolved.params.length; i += 1) {
      const item = resolveNonSchemaRef(
        resolved.params[i],
        "examples",
        components,
        appendPointer(appendPointer(pointer, "params"), i),
        issues,
      );
      if (isPlainRecord(item)) resolvedParams.push(item as ExampleObject);
    }
  }

  let resolvedResult: ExampleObject | undefined;
  if (Object.hasOwn(resolved, "result") && resolved.result !== undefined) {
    const item = resolveNonSchemaRef(
      resolved.result,
      "examples",
      components,
      appendPointer(pointer, "result"),
      issues,
    );
    if (isPlainRecord(item)) resolvedResult = item as ExampleObject;
  }

  return {
    ...(resolved as unknown as ResolvedExamplePairingObject),
    params: resolvedParams,
    ...(resolvedResult !== undefined ? { result: resolvedResult } : {}),
  };
}

function validateComponentDefinitions(
  components: Record<string, unknown> | undefined,
  issues: OpenRpcIssue[],
): void {
  if (components === undefined) return;

  // Validate all component schemas even if unreferenced.
  const schemasBucket = getComponentBucket(components, "schemas");
  if (schemasBucket !== undefined) {
    for (const name of Object.keys(schemasBucket)) {
      validateDraft07Schema(
        schemasBucket[name],
        appendPointer("/components/schemas", name),
        components,
        issues,
        false,
        new Set<string>(),
      );
    }
  }

  // Validate all non-schema component chains for unresolved refs and cycles (even if unreferenced).
  for (const kind of NON_SCHEMA_COMPONENT_KINDS) {
    const bucket = getComponentBucket(components, kind);
    if (bucket === undefined) continue;
    for (const name of Object.keys(bucket)) {
      const entryPtr = appendPointer(appendPointer("/components", kind), name);
      const canonical = `#/components/${kind}/${escapeJsonPointerSegment(name)}`;
      const activeChain = new Set<string>([canonical]);
      const resolved = resolveNonSchemaRef(
        bucket[name],
        kind,
        components,
        entryPtr,
        issues,
        activeChain,
      );

      if (
        kind === "contentDescriptors" &&
        isPlainRecord(resolved) &&
        Object.hasOwn(resolved, "schema")
      ) {
        validateDraft07Schema(
          resolved.schema,
          appendPointer(entryPtr, "schema"),
          components,
          issues,
          false,
          new Set<string>(),
        );
      }

      if (kind === "examplePairings" && isPlainRecord(resolved)) {
        if (Array.isArray(resolved.params)) {
          for (let i = 0; i < resolved.params.length; i += 1) {
            resolveNonSchemaRef(
              resolved.params[i],
              "examples",
              components,
              appendPointer(appendPointer(entryPtr, "params"), i),
              issues,
            );
          }
        }
        if (Object.hasOwn(resolved, "result") && resolved.result !== undefined) {
          resolveNonSchemaRef(
            resolved.result,
            "examples",
            components,
            appendPointer(entryPtr, "result"),
            issues,
          );
        }
      }
    }
  }
}

const ResolvedContentDescriptorSchema = ContentDescriptorObjectSchema;
const ResolvedErrorSchema = ErrorObjectSchema;
const ResolvedTagSchema = TagObjectSchema;
const ResolvedLinkSchema = LinkObjectSchema;
const ResolvedExampleSchema = ExampleObjectSchema;
const ResolvedExamplePairingSchema = extensibleClosedObject({
  name: z.string().min(1),
  description: z.string().optional(),
  summary: z.string().optional(),
  params: z.array(ResolvedExampleSchema),
  result: ResolvedExampleSchema.optional(),
});

const ResolvedMethodSchema = extensibleClosedObject({
  name: z
    .string()
    .regex(
      METHOD_NAME_PATTERN,
      "Method name must match ^[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)*$",
    )
    .refine(
      (name) => !name.startsWith(RESERVED_RPC_PREFIX),
      'Method name must not start with "rpc."',
    ),
  summary: z.string().min(1),
  description: z.string().min(1),
  params: z.array(ResolvedContentDescriptorSchema),
  result: ResolvedContentDescriptorSchema,
  paramStructure: z
    .enum(["by-name", "either"], {
      message:
        'paramStructure must be "by-name", "either", or omitted ("by-position" is forbidden)',
    })
    .optional(),
  tags: z.array(ResolvedTagSchema).optional(),
  externalDocs: ExternalDocumentationObjectSchema.optional(),
  deprecated: z.boolean().optional(),
  servers: z.array(ServerObjectSchema).optional(),
  errors: z.array(ResolvedErrorSchema).optional(),
  links: z.array(ResolvedLinkSchema).optional(),
  examples: z.array(ResolvedExamplePairingSchema).optional(),
}).superRefine((method, ctx) => {
  validateRexExtensions(method as Record<string, unknown>, ctx, true);
});

const ResolvedOpenRpcDocumentSchema = extensibleClosedObject({
  openrpc: z
    .string()
    .regex(OPENRPC_VERSION_PATTERN, 'openrpc version must match 1.4.x ("^1\\.4\\.\\d+$")'),
  info: InfoObjectSchema,
  servers: z.array(ServerObjectSchema).optional(),
  methods: z.array(ResolvedMethodSchema),
  components: z
    .strictObject({
      schemas: preservedRecord(RawSchemaValueSchema).optional(),
    })
    .optional(),
  externalDocs: ExternalDocumentationObjectSchema.optional(),
}).superRefine((doc, ctx) => {
  validateRexExtensions(doc as Record<string, unknown>, ctx, false);
});

/**
 * Strictly parse, validate, resolve non-schema `$ref`s, and re-validate an OpenRPC 1.4.x document.
 * Throws `OpenRpcValidationError` whose `issues` always carry RFC 6901 JSON pointers.
 */
export function parseOpenRpcDocument(input: unknown): ResolvedOpenRpcDocument {
  const issues: OpenRpcIssue[] = [];

  // Pass 1: Closed raw structural validation.
  const rawParsed = RawOpenRpcDocumentSchema.safeParse(input);
  if (!rawParsed.success) {
    collectZodIssues(rawParsed.error, issues);
    throw new OpenRpcValidationError(issues);
  }

  const rawDoc = rawParsed.data as Record<string, unknown>;
  const components = isPlainRecord(rawDoc.components)
    ? (rawDoc.components as Record<string, unknown>)
    : undefined;

  // Validate all schemas and component ref chains in components.
  validateComponentDefinitions(components, issues);

  // Pass 2: Resolve all non-schema component $refs in methods while validating inline schemas.
  const rawMethods = rawDoc.methods as Record<string, unknown>[];
  const resolvedMethods: ResolvedMethodObject[] = [];

  for (let mIdx = 0; mIdx < rawMethods.length; mIdx += 1) {
    const rawMethod = rawMethods[mIdx] as Record<string, unknown>;
    const methodPtr = appendPointer("/methods", mIdx);

    const rawParams = rawMethod.params as unknown[];
    const resolvedParams: ContentDescriptorObject[] = [];
    for (let pIdx = 0; pIdx < rawParams.length; pIdx += 1) {
      const paramPtr = appendPointer(appendPointer(methodPtr, "params"), pIdx);
      const resolvedParam = resolveNonSchemaRef(
        rawParams[pIdx],
        "contentDescriptors",
        components,
        paramPtr,
        issues,
      );
      if (isPlainRecord(resolvedParam)) {
        resolvedParams.push(resolvedParam as unknown as ContentDescriptorObject);
      }
    }

    const resultPtr = appendPointer(methodPtr, "result");
    const resolvedResult = resolveNonSchemaRef(
      rawMethod.result,
      "contentDescriptors",
      components,
      resultPtr,
      issues,
    );

    let resolvedErrors: ErrorObject[] | undefined;
    if (Array.isArray(rawMethod.errors)) {
      resolvedErrors = [];
      for (let eIdx = 0; eIdx < rawMethod.errors.length; eIdx += 1) {
        const errPtr = appendPointer(appendPointer(methodPtr, "errors"), eIdx);
        const resolvedErr = resolveNonSchemaRef(
          rawMethod.errors[eIdx],
          "errors",
          components,
          errPtr,
          issues,
        );
        if (isPlainRecord(resolvedErr)) {
          resolvedErrors.push(resolvedErr as unknown as ErrorObject);
        }
      }
    }

    let resolvedTags: TagObject[] | undefined;
    if (Array.isArray(rawMethod.tags)) {
      resolvedTags = [];
      for (let tIdx = 0; tIdx < rawMethod.tags.length; tIdx += 1) {
        const tagPtr = appendPointer(appendPointer(methodPtr, "tags"), tIdx);
        const resolvedTag = resolveNonSchemaRef(
          rawMethod.tags[tIdx],
          "tags",
          components,
          tagPtr,
          issues,
        );
        if (isPlainRecord(resolvedTag)) {
          resolvedTags.push(resolvedTag as unknown as TagObject);
        }
      }
    }

    let resolvedLinks: LinkObject[] | undefined;
    if (Array.isArray(rawMethod.links)) {
      resolvedLinks = [];
      for (let lIdx = 0; lIdx < rawMethod.links.length; lIdx += 1) {
        const linkPtr = appendPointer(appendPointer(methodPtr, "links"), lIdx);
        const resolvedLink = resolveNonSchemaRef(
          rawMethod.links[lIdx],
          "links",
          components,
          linkPtr,
          issues,
        );
        if (isPlainRecord(resolvedLink)) {
          resolvedLinks.push(resolvedLink as unknown as LinkObject);
        }
      }
    }

    let resolvedExamples: ResolvedExamplePairingObject[] | undefined;
    if (Array.isArray(rawMethod.examples)) {
      resolvedExamples = [];
      for (let exIdx = 0; exIdx < rawMethod.examples.length; exIdx += 1) {
        const exPtr = appendPointer(appendPointer(methodPtr, "examples"), exIdx);
        const resolvedEx = resolveExamplePairing(
          rawMethod.examples[exIdx],
          components,
          exPtr,
          issues,
        );
        if (resolvedEx !== null) {
          resolvedExamples.push(resolvedEx);
        }
      }
    }

    if (isPlainRecord(resolvedResult)) {
      const nextMethod: Record<string, unknown> = {
        ...structuredClone(rawMethod),
        params: resolvedParams,
        result: resolvedResult,
      };
      if (resolvedErrors !== undefined) nextMethod.errors = resolvedErrors;
      if (resolvedTags !== undefined) nextMethod.tags = resolvedTags;
      if (resolvedLinks !== undefined) nextMethod.links = resolvedLinks;
      if (resolvedExamples !== undefined) nextMethod.examples = resolvedExamples;
      resolvedMethods.push(nextMethod as unknown as ResolvedMethodObject);
    }
  }

  if (issues.length > 0) {
    throw new OpenRpcValidationError(issues);
  }

  const schemasBucket = getComponentBucket(components, "schemas");
  const candidateResolvedDoc: Record<string, unknown> = {
    ...structuredClone(rawDoc),
    methods: resolvedMethods,
  };
  if (schemasBucket !== undefined) {
    candidateResolvedDoc.components = { schemas: structuredClone(schemasBucket) };
  } else {
    delete candidateResolvedDoc.components;
  }

  // Pass 3: Re-run closed schema, uniqueness, and Draft-07 schema checks on the resolved document.
  const resolvedCheck = ResolvedOpenRpcDocumentSchema.safeParse(candidateResolvedDoc);
  if (!resolvedCheck.success) {
    collectZodIssues(resolvedCheck.error, issues);
    throw new OpenRpcValidationError(issues);
  }

  const verifiedDoc = resolvedCheck.data as unknown as ResolvedOpenRpcDocument;
  const resolvedComponents = verifiedDoc.components as Record<string, unknown> | undefined;

  const resolvedSchemasBucket = getComponentBucket(resolvedComponents, "schemas");
  if (resolvedSchemasBucket !== undefined) {
    for (const name of Object.keys(resolvedSchemasBucket)) {
      validateDraft07Schema(
        resolvedSchemasBucket[name],
        appendPointer("/components/schemas", name),
        resolvedComponents,
        issues,
        false,
        new Set<string>(),
      );
    }
  }

  const seenMethods = new Set<string>();
  for (let mIdx = 0; mIdx < verifiedDoc.methods.length; mIdx += 1) {
    const method = verifiedDoc.methods[mIdx] as ResolvedMethodObject;
    const methodPtr = appendPointer("/methods", mIdx);

    if (seenMethods.has(method.name)) {
      issues.push({
        pointer: appendPointer(methodPtr, "name"),
        code: "duplicate_method_name",
        message: `Duplicate method name "${method.name}"`,
      });
    } else {
      seenMethods.add(method.name);
    }

    const seenParams = new Set<string>();
    for (let pIdx = 0; pIdx < method.params.length; pIdx += 1) {
      const param = method.params[pIdx] as ContentDescriptorObject;
      const paramPtr = appendPointer(appendPointer(methodPtr, "params"), pIdx);

      if (seenParams.has(param.name)) {
        issues.push({
          pointer: appendPointer(paramPtr, "name"),
          code: "duplicate_param_name",
          message: `Duplicate parameter name "${param.name}" in method "${method.name}"`,
        });
      } else {
        seenParams.add(param.name);
      }

      validateDraft07Schema(
        param.schema,
        appendPointer(paramPtr, "schema"),
        resolvedComponents,
        issues,
        true,
        new Set<string>(),
      );
    }

    validateDraft07Schema(
      method.result.schema,
      appendPointer(appendPointer(methodPtr, "result"), "schema"),
      resolvedComponents,
      issues,
      true,
      new Set<string>(),
    );

    if (method.errors !== undefined) {
      const seenErrorCodes = new Set<number>();
      for (let eIdx = 0; eIdx < method.errors.length; eIdx += 1) {
        const errorObj = method.errors[eIdx] as ErrorObject;
        const errPtr = appendPointer(appendPointer(methodPtr, "errors"), eIdx);
        if (seenErrorCodes.has(errorObj.code)) {
          issues.push({
            pointer: appendPointer(errPtr, "code"),
            code: "duplicate_error_code",
            message: `Duplicate error code ${errorObj.code} in method "${method.name}"`,
          });
        } else {
          seenErrorCodes.add(errorObj.code);
        }
      }
    }
  }

  if (issues.length > 0) {
    throw new OpenRpcValidationError(issues);
  }

  return verifiedDoc;
}

/**
 * Parse a JSON string as an OpenRPC 1.4.x document through the strict reader.
 */
export function parseOpenRpcJson(jsonText: string): ResolvedOpenRpcDocument {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (error) {
    throw new OpenRpcValidationError([
      {
        pointer: "/",
        code: "invalid_json",
        message: error instanceof Error ? error.message : "Invalid JSON",
      },
    ]);
  }
  return parseOpenRpcDocument(parsed);
}
