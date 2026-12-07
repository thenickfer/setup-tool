import {
  NAME_PATTERN,
  type ChildNodeConfig,
  type ModuleKind,
  type ModuleLocation,
  type ModuleVariable,
  type TreeConfig,
} from "../schema.js";
import { header, info } from "./output.js";
import { checklist, select, text, type Option } from "./prompts.js";

interface ModuleOption {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly kind: ModuleKind;
  readonly variables: readonly ModuleVariable[];
  readonly locations: readonly ModuleLocation[];
}

export interface WizardContext {
  readonly modules: readonly ModuleOption[];
  readonly defaultName: string;
  readonly validatePath: (path: string) => string | undefined;
  readonly checkVariable: (variable: ModuleVariable, value: string) => string | undefined;
  readonly resolveDefault: (template: string, name: string, path: string) => string;
}

interface DraftNode {
  path: string;
  name: string;
  module: ModuleOption;
  variables: Record<string, string>;
  children: DraftNode[];
}

const validateName = (value: string): string | undefined => {
  if (value === "") return "Enter a name (for example my-app)";
  return NAME_PATTERN.test(value) ? undefined : "Use lowercase letters, digits and '-', starting with a letter";
};

const toOptions = (modules: readonly ModuleOption[]): Option<string>[] =>
  modules.map((module) => ({ value: module.id, label: module.label, description: module.description }));

const pickModule = async (context: WizardContext, kind: ModuleKind, message: string): Promise<ModuleOption> => {
  const candidates = context.modules.filter((module) => module.kind === kind);
  const id = await select(message, toOptions(candidates));
  const chosen = candidates.find((module) => module.id === id);
  if (chosen === undefined) throw new Error(`Unknown module ${id}`);
  return chosen;
};

const askVariable = async (context: WizardContext, node: DraftNode, variable: ModuleVariable): Promise<string> => {
  const fallback =
    variable.default === undefined ? undefined : context.resolveDefault(variable.default, node.name, node.path);
  const message = context.resolveDefault(variable.message, node.name, node.path);
  if (variable.choices !== undefined) {
    const options = variable.choices.map((choice) => ({ ...choice }));
    return select(message, options, fallback);
  }
  return text(message, {
    defaultValue: fallback,
    validate: (value) => (value === "" ? "A value is required" : context.checkVariable(variable, value)),
  });
};

const askVariables = async (context: WizardContext, node: DraftNode, onlyRequired: boolean): Promise<void> => {
  const variables = node.module.variables.filter((variable) => !onlyRequired || variable.default === undefined);
  if (variables.length === 0) return;
  info(nodeLabel(node));
  for (const variable of variables) node.variables[variable.name] = await askVariable(context, node, variable);
};

const pathValidator = (context: WizardContext, siblings: readonly string[]) => (value: string) => {
  if (value === "") return "Enter a folder path (for example apps/api)";
  const problem = context.validatePath(value);
  if (problem !== undefined) return `Path ${problem}`;
  const clash = siblings.find(
    (other) => other === value || value.startsWith(`${other}/`) || other.startsWith(`${value}/`),
  );
  if (clash !== undefined) return `Overlaps ${clash}`;
  return validateName(value.split("/").at(-1) ?? "") === undefined ? undefined : "The last segment must be a valid name";
};

const CUSTOM_LOCATION = "custom";

const askLocation = async (parent: DraftNode): Promise<string | undefined> => {
  if (parent.module.locations.length === 0) return undefined;
  const choice = await select("Where should it go?", [
    ...parent.module.locations.map((location, index) => ({
      value: String(index),
      label: `${location.path}/<name>`,
      description: location.description,
    })),
    { value: CUSTOM_LOCATION, label: "Custom path", description: "any folder inside the workspace" },
  ]);
  return choice === CUSTOM_LOCATION ? undefined : parent.module.locations[Number(choice)]?.path;
};

const askChildPath = async (context: WizardContext, parent: DraftNode): Promise<string> => {
  const validatePath = pathValidator(context, parent.children.map((child) => relativeTo(parent, child)));
  const location = await askLocation(parent);
  if (location === undefined) return text("Path inside the workspace", { validate: validatePath });
  const name = await text(`Name (created in ${location}/)`, {
    validate: (value) => validateName(value) ?? validatePath(`${location}/${value}`),
  });
  return `${location}/${name}`;
};

const addChild = async (context: WizardContext, parent: DraftNode, kind: ModuleKind): Promise<DraftNode> => {
  const module = await pickModule(context, kind, kind === "project" ? "Project type" : "Workspace type");
  const relative = await askChildPath(context, parent);
  const path = parent.path === "." ? relative : `${parent.path}/${relative}`;
  const child: DraftNode = { path, name: relative.split("/").at(-1) ?? relative, module, variables: {}, children: [] };
  parent.children.push(child);
  return child;
};

const relativeTo = (parent: DraftNode, child: DraftNode): string =>
  parent.path === "." ? child.path : child.path.slice(parent.path.length + 1);

const collectChildren = async (context: WizardContext, workspace: DraftNode): Promise<void> => {
  header(workspace.path === "." ? "Projects" : `Projects in ${workspace.path}`);
  for (;;) {
    const action = await select("Next", [
      { value: "project", label: "Add a project", description: "a project folder in this workspace" },
      { value: "workspace", label: "Add a workspace", description: "a nested folder that holds more projects" },
      { value: "finish", label: "Finish", description: `done with ${workspace.path === "." ? "the root" : workspace.path}` },
    ]);
    if (action === "finish") return;
    const child = await addChild(context, workspace, action === "project" ? "project" : "workspace");
    if (child.module.kind === "workspace") {
      await collectChildren(context, child);
      header(workspace.path === "." ? "Projects" : `Projects in ${workspace.path}`);
    }
  }
};

const flatten = (node: DraftNode): DraftNode[] => [node, ...node.children.flatMap(flatten)];

const toChildConfig = (parent: DraftNode, node: DraftNode): ChildNodeConfig => ({
  path: relativeTo(parent, node),
  module: node.module.id,
  ...(Object.keys(node.variables).length > 0 ? { variables: node.variables } : {}),
  ...(node.children.length > 0 ? { children: node.children.map((child) => toChildConfig(node, child)) } : {}),
});

const toConfig = (root: DraftNode): TreeConfig => ({
  name: root.name,
  module: root.module.id,
  ...(Object.keys(root.variables).length > 0 ? { variables: root.variables } : {}),
  ...(root.children.length > 0 ? { children: root.children.map((child) => toChildConfig(root, child)) } : {}),
});

const nodeLabel = (node: DraftNode): string => `${node.path === "." ? node.name : node.path} (${node.module.label})`;

const moduleOptions = async (context: WizardContext, root: DraftNode): Promise<void> => {
  const nodes = flatten(root).filter((node) => node.module.variables.length > 0);
  if (nodes.length === 0) return;
  header("Module options");
  const optional = nodes.filter((node) => node.module.variables.some((variable) => variable.default !== undefined));
  const customised =
    optional.length === 0
      ? []
      : await checklist(
          "Change the default options of which projects?",
          optional.map((node) => ({
            value: node.path,
            label: nodeLabel(node),
            description: node.module.variables.map((variable) => variable.name).join(", "),
          })),
        );
  for (const node of nodes) await askVariables(context, node, !customised.includes(node.path));
};

const askRootName = (context: WizardContext): Promise<string> =>
  text("Repository name", { defaultValue: context.defaultName, validate: validateName });

const quickSetup = async (context: WizardContext): Promise<TreeConfig> => {
  header("Project");
  const module = await pickModule(context, "project", "Project type");
  const name = validateName(context.defaultName) === undefined ? context.defaultName : await askRootName(context);
  const root: DraftNode = { path: ".", name, module, variables: {}, children: [] };
  await askVariables(context, root, true);
  return toConfig(root);
};

const fullSetup = async (context: WizardContext): Promise<TreeConfig> => {
  header("Structure");
  const name = await askRootName(context);
  const hasWorkspaces = context.modules.some((module) => module.kind === "workspace");
  const structure = hasWorkspaces
    ? await select("Repository layout", [
        { value: "project", label: "Single project", description: "one project at the repository root" },
        { value: "workspace", label: "Monorepo", description: "a workspace holding several projects" },
      ])
    : "project";
  const kind: ModuleKind = structure === "project" ? "project" : "workspace";
  const module = await pickModule(context, kind, kind === "project" ? "Project type" : "Workspace type");
  const root: DraftNode = { path: ".", name, module, variables: {}, children: [] };
  if (kind === "workspace") await collectChildren(context, root);
  await moduleOptions(context, root);
  return toConfig(root);
};

/** Runs the interactive questions and returns the project tree, in the same shape as a --config file. */
export const runWizard = async (context: WizardContext): Promise<TreeConfig> => {
  header("Setup mode");
  const mode = await select("How do you want to set up the repository?", [
    { value: "quick", label: "Quick setup", description: "one project, default options" },
    { value: "full", label: "Full setup", description: "monorepo and every option" },
  ]);
  return mode === "quick" ? quickSetup(context) : fullSetup(context);
};
