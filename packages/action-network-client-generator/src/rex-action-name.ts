/**
 * Rex action-name normalization and validation rules.
 *
 * Shared by both contract readers (`trpc.ts`, `openapi.ts`) and the Lua generator
 * (`lua-generator.ts`) so Rex's naming pattern and segment normalization live in one
 * place outside any reader.
 */

const REX_ACTION_NAME_PATTERN = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;
export const MAX_ACTION_SEGMENT_LENGTH = 64;

/** Reports whether `name` matches Rex's action-name format (`[a-z0-9]+(?:_[a-z0-9]+)*`). */
export function isRexActionName(name: string): boolean {
  return REX_ACTION_NAME_PATTERN.test(name);
}

/** Deterministic Rex action name segment: lowercase letters, digits and single `_`. */
export function actionNameSegment(name: string): string {
  const slug = name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, MAX_ACTION_SEGMENT_LENGTH)
    .replace(/_+$/g, "");
  return slug.length > 0 ? slug : "operation";
}
