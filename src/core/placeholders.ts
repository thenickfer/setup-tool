import { SetupError } from "./errors.js";

export type PlaceholderValues = ReadonlyMap<string, string>;

const PLACEHOLDER = /__(NAME|SNAKE_NAME|DIR|PROJECTS|MEMBERS|MAKE_[A-Z0-9_]+|VAR_[A-Z0-9_]+)__/g;
const UNRESOLVED_VARIABLE = /__VAR_[A-Z0-9_]+__/;

export const variablePlaceholderKey = (name: string): string =>
  `VAR_${name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase()}`;

export const makeTargetPlaceholderKey = (target: string): string => `MAKE_${target.replaceAll("-", "_").toUpperCase()}`;

const toSnakeName = (name: string): string => name.replaceAll("-", "_");

export interface NodeIdentity {
  readonly name: string;
  readonly path: string;
  readonly projects?: readonly string[];
}

export const buildPlaceholderValues = (
  identity: NodeIdentity,
  variables: ReadonlyMap<string, string>,
): PlaceholderValues => {
  const values = new Map<string, string>([
    ["NAME", identity.name],
    ["SNAKE_NAME", toSnakeName(identity.name)],
    ["DIR", identity.path],
    ["PROJECTS", (identity.projects ?? []).join(" ")],
  ]);
  for (const [name, value] of variables) values.set(variablePlaceholderKey(name), value);
  return values;
};

export const applyPlaceholders = (text: string, values: PlaceholderValues, where: string): string => {
  const result = text.replace(
    PLACEHOLDER,
    (match, key: string) => values.get(key) ?? (key.startsWith("MAKE_") ? "" : match),
  );
  const unresolved = UNRESOLVED_VARIABLE.exec(result);
  if (unresolved !== null) {
    throw new SetupError(`Unresolved placeholder ${unresolved[0]} in ${where}`);
  }
  return result;
};

export const listVariablePlaceholders = (text: string): string[] =>
  [...text.matchAll(PLACEHOLDER)].map((match) => match[1] ?? "").filter((key) => key.startsWith("VAR_"));
