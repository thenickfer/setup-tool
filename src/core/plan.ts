import { NAME_PATTERN, type ChildNodeConfig, type ModuleVariable, type TreeConfig } from "../schema.js";
import { SetupError } from "./errors.js";
import { applyPlaceholders, buildPlaceholderValues, type PlaceholderValues } from "./placeholders.js";
import type { Registry, ResolvedModule } from "./registry.js";

export interface PlanNode {
  readonly name: string;
  readonly path: string;
  readonly module: ResolvedModule;
  readonly variables: ReadonlyMap<string, string>;
  readonly placeholders: PlaceholderValues;
  readonly children: readonly PlanNode[];
}

interface NodeInput {
  readonly name?: string | undefined;
  readonly module: string;
  readonly variables?: Readonly<Record<string, string>> | undefined;
  readonly children?: readonly ChildNodeConfig[] | undefined;
}

const PATH_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export const validateRelativePath = (path: string): string | undefined => {
  if (path.includes("\\")) return "use forward slashes";
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) return "must be relative";
  const segments = path.split("/");
  if (segments.some((segment) => segment === "..")) return "must not contain ..";
  if (segments.some((segment) => !PATH_SEGMENT.test(segment))) {
    return "segments must start with a letter or digit and contain only letters, digits, '.', '_' or '-'";
  }
  return undefined;
};

const overlaps = (a: string, b: string): boolean =>
  a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

const joinPath = (parent: string, child: string): string =>
  parent === "." ? child : `${parent}/${child}`;

const relativeTo = (parent: string, path: string): string =>
  parent === "." ? path : path.slice(parent.length + 1);

class Planner {
  readonly errors: string[] = [];

  constructor(private readonly registry: Registry) {}

  node(input: NodeInput, path: string): PlanNode | undefined {
    const module = this.registry.get(input.module);
    const name = input.name ?? path.split("/").at(-1) ?? "";
    if (!NAME_PATTERN.test(name)) {
      this.errors.push(`${path}: name "${name}" must match ^[a-z][a-z0-9-]*$ (set "name" explicitly)`);
    }
    if (module === undefined) {
      this.errors.push(`${path}: unknown module "${input.module}"`);
      return undefined;
    }
    if (module.abstract) this.errors.push(`${path}: module "${module.id}" is abstract and only meant to be extended`);
    if (module.kind !== "workspace" && (input.children?.length ?? 0) > 0) {
      this.errors.push(`${path}: only workspace modules can have children ("${module.id}" is a ${module.kind})`);
    }
    const variables = this.variables(module, input.variables ?? {}, { name, path });
    const children = this.children(input.children ?? [], path);
    const projects = children.flatMap(flattenPlan).filter((node) => node.module.kind === "project");
    const identity = { name, path, projects: projects.map((node) => relativeTo(path, node.path)) };
    return {
      name,
      path,
      module,
      variables: variables.chosen,
      placeholders: buildPlaceholderValues(identity, variables.all),
      children,
    };
  }

  private children(children: readonly ChildNodeConfig[], parentPath: string): PlanNode[] {
    const seen: string[] = [];
    const planned: PlanNode[] = [];
    for (const child of children) {
      const fullPath = joinPath(parentPath, child.path);
      const problem = validateRelativePath(child.path);
      const clash = seen.find((other) => overlaps(other, child.path));
      if (problem !== undefined) this.errors.push(`${fullPath}: path ${problem}`);
      else if (clash !== undefined) this.errors.push(`${fullPath}: path overlaps sibling "${clash}"`);
      seen.push(child.path);
      const node = this.node(child, fullPath);
      if (node !== undefined) planned.push(node);
    }
    return planned;
  }

  private variables(
    module: ResolvedModule,
    given: Readonly<Record<string, string>>,
    identity: { name: string; path: string },
  ): { chosen: Map<string, string>; all: Map<string, string> } {
    const where = identity.path;
    const known = new Set(module.variables.map((variable) => variable.name));
    for (const key of Object.keys(given)) {
      if (!known.has(key)) this.errors.push(`${where}: module "${module.id}" has no variable "${key}"`);
    }
    const base = buildPlaceholderValues(identity, new Map());
    const chosen = new Map<string, string>();
    const all = new Map<string, string>();
    for (const variable of module.variables) {
      const value = given[variable.name] ?? resolveDefault(variable, base, where);
      if (value === undefined) {
        this.errors.push(`${where}: variable "${variable.name}" is required (${variable.message})`);
        continue;
      }
      const problem = checkVariableValue(variable, value);
      if (problem !== undefined) this.errors.push(`${where}: variable "${variable.name}" ${problem}`);
      chosen.set(variable.name, value);
      all.set(variable.name, value);
      const choice = variable.choices?.find((option) => option.value === value);
      for (const [derived, derivedValue] of Object.entries(choice?.vars ?? {})) all.set(derived, derivedValue);
    }
    return { chosen, all };
  }
}

const resolveDefault = (
  variable: ModuleVariable,
  base: PlaceholderValues,
  where: string,
): string | undefined =>
  variable.default === undefined
    ? undefined
    : applyPlaceholders(variable.default, base, `the default of variable "${variable.name}" in ${where}`);

export const checkVariableValue = (variable: ModuleVariable, value: string): string | undefined => {
  if (variable.choices !== undefined && !variable.choices.some((choice) => choice.value === value)) {
    return `must be one of: ${variable.choices.map((choice) => choice.value).join(", ")}`;
  }
  if (variable.pattern !== undefined && !new RegExp(`^(?:${variable.pattern})$`).test(value)) {
    return `must match ${variable.pattern}`;
  }
  return undefined;
};

export const planTree = (config: TreeConfig, registry: Registry, defaultName: string): PlanNode => {
  const planner = new Planner(registry);
  const root = planner.node({ ...config, name: config.name ?? defaultName }, ".");
  if (root === undefined || planner.errors.length > 0) {
    throw new SetupError("Invalid project tree", planner.errors);
  }
  return root;
};

export const flattenPlan = (node: PlanNode): PlanNode[] => [
  node,
  ...node.children.flatMap((child) => flattenPlan(child)),
];

export const collectRequires = (root: PlanNode): string[] => [
  ...new Set(flattenPlan(root).flatMap((node) => node.module.requires)),
];
