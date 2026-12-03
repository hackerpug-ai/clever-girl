/**
 * Small pure helpers shared across `src/` modules.
 *
 * Keeps object-guard and field-path formatting rules in one place so config
 * refusals and client validation issues share one format (project rule P-1).
 */

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function formatFieldPath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return "$";
  let out = "";
  for (const segment of path) {
    if (typeof segment === "number") {
      out += `[${segment}]`;
    } else {
      const text = typeof segment === "string" ? segment : String(segment);
      out += out.length === 0 ? text : `.${text}`;
    }
  }
  return out;
}
