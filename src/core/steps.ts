import type { Command } from "../schema.js";
import { SetupError } from "./errors.js";
import { applyPlaceholders, makeTargetPlaceholderKey } from "./placeholders.js";
import { flattenPlan, type PlanNode } from "./plan.js";
import type { ResolvedMonorepo } from "./registry.js";
import { buildReleaseFiles } from "./release.js";
import { collectFiles, type FileEntry } from "./render.js";
import { renderCommand } from "./run.js";

type ManifestPhase = "generate" | "postCreate" | "afterMove";
type CommandPhase = ManifestPhase | "monorepo";

const MEMBERS = "__MEMBERS__";

export interface CommandStep {
  readonly kind: "command";
  readonly phase: CommandPhase;
  readonly node: PlanNode;
  readonly moduleId: string;
  readonly command: readonly string[];
}

export interface FilesStep {
  readonly kind: "files";
  readonly node: PlanNode;
  readonly moduleId: string;
  readonly entries: readonly FileEntry[];
}

export interface RemoveStep {
  readonly kind: "remove";
  readonly node: PlanNode;
  readonly moduleId: string;
  readonly paths: readonly string[];
}

export type BuildStep = CommandStep | FilesStep | RemoveStep;

const commandSteps = (node: PlanNode, phase: ManifestPhase, moduleIndex: number): CommandStep[] => {
  const loaded = node.module.chain[moduleIndex];
  if (loaded === undefined) return [];
  const where = `module "${loaded.manifest.id}" at ${node.path}`;
  return loaded.manifest[phase].map((command) => ({
    kind: "command",
    phase,
    node,
    moduleId: loaded.manifest.id,
    command: renderCommand(command, node.placeholders, where),
  }));
};

const renderFiles = async (
  node: PlanNode,
  moduleId: string,
  filesDir: string | undefined,
  values: ReadonlyMap<string, string>,
): Promise<FilesStep[]> => {
  if (filesDir === undefined) return [];
  try {
    return [{ kind: "files", node, moduleId, entries: await collectFiles(filesDir, values) }];
  } catch (error) {
    if (error instanceof SetupError) throw new SetupError(`${node.path}: ${error.message}`, error.details);
    throw error;
  }
};

const filesStep = (node: PlanNode, moduleIndex: number): Promise<FilesStep[]> => {
  const loaded = node.module.chain[moduleIndex];
  if (loaded === undefined) return Promise.resolve([]);
  return renderFiles(node, loaded.manifest.id, loaded.filesDir, node.placeholders);
};

interface MonorepoGroup {
  readonly integration: ResolvedMonorepo;
  readonly members: PlanNode[];
}

const monorepoGroups = (root: PlanNode): MonorepoGroup[] => {
  const groups = new Map<string, MonorepoGroup>();
  for (const node of flattenPlan(root).slice(1)) {
    const integration = node.module.monorepo;
    if (integration === undefined) continue;
    const group = groups.get(integration.owner) ?? { integration, members: [] };
    group.members.push(node);
    groups.set(integration.owner, group);
  }
  return [...groups.values()];
};

const expandCommand = (command: Command, entries: readonly string[], values: ReadonlyMap<string, string>, where: string) =>
  command.flatMap((argument) => (argument === MEMBERS ? [...entries] : [applyPlaceholders(argument, values, where)]));

const groupValues = (root: PlanNode, { integration, members }: MonorepoGroup) => {
  const where = `monorepo integration of module "${integration.owner}"`;
  const entries = members.map((member) => applyPlaceholders(integration.member, member.placeholders, where));
  const values = new Map([...root.placeholders, ["MEMBERS", entries.join(integration.separator)]]);
  return { where, entries, values };
};

type MakeRecipes = Map<string, string[]>;

const addRecipes = (recipes: MakeRecipes, root: PlanNode, group: MonorepoGroup): void => {
  const { where, values } = groupValues(root, group);
  const add = (target: string, lines: readonly string[]) => {
    recipes.set(target, [...(recipes.get(target) ?? []), ...lines]);
  };
  for (const [target, lines] of Object.entries(group.integration.make)) {
    add(target, lines.map((line) => applyPlaceholders(line, values, where)));
  }
  for (const [target, lines] of Object.entries(group.integration.makeEachMember)) {
    add(target, group.members.flatMap((member) => lines.map((line) => applyPlaceholders(line, member.placeholders, where))));
  }
};

const rootFilesValues = (root: PlanNode, groups: readonly MonorepoGroup[]): Map<string, string> => {
  const recipes: MakeRecipes = new Map();
  for (const group of groups) addRecipes(recipes, root, group);
  const values = new Map(root.placeholders);
  for (const [target, lines] of recipes) {
    values.set(makeTargetPlaceholderKey(target), lines.map((line) => `\t${line}`).join("\n"));
  }
  return values;
};

const rootFilesSteps = async (root: PlanNode, groups: readonly MonorepoGroup[]): Promise<BuildStep[]> => {
  const values = rootFilesValues(root, groups);
  const steps: BuildStep[] = [];
  for (const loaded of root.module.chain) {
    steps.push(...(await renderFiles(root, loaded.manifest.id, loaded.monorepoFilesDir, values)));
  }
  return steps;
};

const groupSteps = async (root: PlanNode, group: MonorepoGroup): Promise<BuildStep[]> => {
  const { integration, members } = group;
  const { where, entries, values } = groupValues(root, group);
  const removals: RemoveStep[] =
    integration.removeFromMembers.length === 0
      ? []
      : members.map((node) => ({ kind: "remove", node, moduleId: integration.owner, paths: integration.removeFromMembers }));
  const commands = integration.postCreate.map((command): CommandStep => ({
    kind: "command",
    phase: "monorepo",
    node: root,
    moduleId: integration.owner,
    command: expandCommand(command, entries, values, where),
  }));
  return [...removals, ...(await renderFiles(root, integration.owner, integration.filesDir, values)), ...commands];
};

const monorepoSteps = async (root: PlanNode): Promise<BuildStep[]> => {
  if (root.module.kind !== "workspace") return [];
  const groups = monorepoGroups(root);
  const steps: BuildStep[] = [];
  for (const group of groups) steps.push(...(await groupSteps(root, group)));
  return [...steps, ...(await rootFilesSteps(root, groups))];
};

const moduleIndexes = (node: PlanNode): number[] => node.module.chain.map((_, index) => index);

const releaseSteps = (root: PlanNode): FilesStep[] => {
  const entries = buildReleaseFiles(root);
  return entries.length === 0
    ? []
    : [{ kind: "files", node: root, moduleId: root.module.id, entries }];
};

const nodeSteps = async (node: PlanNode, isRoot: boolean): Promise<BuildStep[]> => {
  const steps: BuildStep[] = [];
  for (const index of moduleIndexes(node)) {
    steps.push(...commandSteps(node, "generate", index), ...(await filesStep(node, index)));
  }
  for (const child of node.children) steps.push(...(await nodeSteps(child, false)));
  if (isRoot) steps.push(...(await monorepoSteps(node)), ...releaseSteps(node));
  for (const index of moduleIndexes(node)) steps.push(...commandSteps(node, "postCreate", index));
  return steps;
};

/** Lists, in execution order, everything a build does in staging: generators, files, monorepo integration, postCreate. */
export const planBuildSteps = (root: PlanNode): Promise<BuildStep[]> => nodeSteps(root, true);

/** Lists the commands to run in the final target after the move. */
export const planAfterMoveSteps = (root: PlanNode): CommandStep[] =>
  flattenPlan(root).flatMap((node) => moduleIndexes(node).flatMap((index) => commandSteps(node, "afterMove", index)));
