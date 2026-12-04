import type { ActionSelection } from "./config.ts";
import type { CliModel } from "./model.ts";

export function selectModels(models: readonly CliModel[], selection?: ActionSelection): CliModel[] {
  if (!selection) return [...models];
  const include = selection.include?.map((pattern) => new Bun.Glob(pattern));
  const exclude = selection.exclude?.map((pattern) => new Bun.Glob(pattern));
  return models.map((model) => ({
    ...model,
    actions: model.actions.filter(
      ({ name }) =>
        (include?.some((pattern) => pattern.match(name)) ?? true) &&
        !exclude?.some((pattern) => pattern.match(name)),
    ),
  }));
}
