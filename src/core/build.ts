import { existsSync, readdirSync, statSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { CommandError, SetupError } from "./errors.js";
import { hasGitFolder, initRepository, isInsideWorkTree } from "./git.js";
import type { PlanNode } from "./plan.js";
import { writeFiles } from "./render.js";
import { formatCommand, runCommand } from "./run.js";
import {
  planAfterMoveSteps,
  planBuildSteps,
  type BuildStep,
  type CommandStep,
  type FilesStep,
  type RemoveStep,
} from "./steps.js";

export interface BuildReporter {
  step(text: string): void;
  success(text: string): void;
  failure(text: string): void;
  warning(text: string): void;
}

const nodeDir = (root: string, node: PlanNode): string =>
  node.path === "." ? root : join(root, ...node.path.split("/"));

const targetDetails = (target: string): { message: string; details: string[] } | undefined => {
  let info;
  try {
    if (!existsSync(target)) return undefined;
    info = statSync(target);
  } catch (error) {
    return { message: `Cannot use target ${target}`, details: [error instanceof Error ? error.message : String(error)] };
  }
  if (!info.isDirectory()) return { message: `Target ${target} exists and is not a folder`, details: [] };
  const others = readdirSync(target).filter((entry) => entry !== ".git");
  if (others.length > 0) {
    return { message: `Target ${target} is not empty`, details: [`Found: ${others.slice(0, 5).join(", ")}`] };
  }
  return undefined;
};

/** Returns a single-line problem description unless the target is missing, empty, or contains only .git. */
export const validateTarget = (target: string): string | undefined => {
  const problem = targetDetails(target);
  if (problem === undefined) return undefined;
  return problem.details.length > 0 ? `${problem.message} (${problem.details.join("; ")})` : problem.message;
};

/** Fails unless the target is missing, empty, or contains only .git. */
export const checkTarget = (target: string): Promise<void> => {
  const problem = targetDetails(target);
  if (problem !== undefined) return Promise.reject(new SetupError(problem.message, problem.details));
  return Promise.resolve();
};

const describeCommand = (step: CommandStep): string => `${step.node.path}: ${formatCommand(step.command)}`;

interface BuildContext {
  readonly root: string;
  readonly owned: Map<string, Set<string>>;
  readonly reporter: BuildReporter;
  readonly signal: AbortSignal | undefined;
}

const stopIfCancelled = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted === true) throw new SetupError("Cancelled", ["The target was left unchanged."]);
};

const runFilesStep = async (step: FilesStep, dir: string, { owned, reporter }: BuildContext): Promise<void> => {
  const set = owned.get(step.node.path) ?? new Set<string>();
  owned.set(step.node.path, set);
  const results = await writeFiles(step.entries, dir, set);
  const skipped = results.filter((result) => result.outcome === "skipped").length;
  const kept = skipped > 0 ? `, kept ${String(skipped)} generated` : "";
  reporter.success(`${step.node.path}: ${step.moduleId} files (${String(results.length - skipped)} written${kept})`);
};

const runRemoveStep = async (step: RemoveStep, dir: string, { reporter }: BuildContext): Promise<void> => {
  for (const path of step.paths) await rm(join(dir, ...path.split("/")), { recursive: true, force: true });
  reporter.success(`${step.node.path}: removed ${step.paths.join(", ")} (replaced at the root by ${step.moduleId})`);
};

const runStep = async (step: BuildStep, context: BuildContext) => {
  const { root, reporter, signal } = context;
  stopIfCancelled(signal);
  const dir = nodeDir(root, step.node);
  await mkdir(dir, { recursive: true });
  if (step.kind === "files") {
    await runFilesStep(step, dir, context);
    return;
  }
  if (step.kind === "remove") {
    await runRemoveStep(step, dir, context);
    return;
  }
  reporter.step(describeCommand(step));
  try {
    await runCommand(step.command, dir, signal);
  } catch (error) {
    stopIfCancelled(signal);
    reporter.failure(describeCommand(step));
    throw new CommandError(formatCommand(step.command), step.node.path, error instanceof Error ? error.message : String(error));
  }
  reporter.success(describeCommand(step));
};

const moveEntries = async (from: string, to: string): Promise<void> => {
  const entries = await readdir(from);
  if (entries.includes(".git")) throw new SetupError("A generator created a .git folder; refusing to overwrite the target's");
  const moved: string[] = [];
  try {
    for (const entry of entries) {
      await rename(join(from, entry), join(to, entry));
      moved.push(entry);
    }
  } catch (error) {
    for (const entry of moved.reverse()) await rename(join(to, entry), join(from, entry));
    throw new SetupError(`Could not move the result into ${to}`, [String(error)]);
  }
};

const moveIntoTarget = async (staging: string, target: string): Promise<void> => {
  if (existsSync(target)) await moveEntries(staging, target);
  else await rename(staging, target);
};

const runAfterMove = async (root: PlanNode, target: string, reporter: BuildReporter): Promise<void> => {
  for (const step of planAfterMoveSteps(root)) {
    reporter.step(describeCommand(step));
    try {
      await runCommand(step.command, nodeDir(target, step.node));
      reporter.success(describeCommand(step));
    } catch {
      reporter.warning(`${describeCommand(step)} failed; run it yourself in ${step.node.path}`);
    }
  }
};

const setUpGit = async (target: string, reporter: BuildReporter): Promise<void> => {
  if (hasGitFolder(target)) {
    reporter.success("Kept the existing .git");
    return;
  }
  if (await isInsideWorkTree(target)) {
    reporter.warning(`${target} is inside another git work tree; creating a nested repository`);
  }
  await initRepository(target);
  reporter.success("git init");
};

/** Builds the tree in a staging folder next to the target, then moves it in; the target is untouched on failure. */
export const buildRepository = async (
  root: PlanNode,
  target: string,
  reporter: BuildReporter,
  signal?: AbortSignal,
): Promise<void> => {
  const steps = await planBuildSteps(root);
  const createdParent = await mkdir(dirname(target), { recursive: true });
  const staging = await mkdtemp(join(dirname(target), ".setup-tool-staging-"));
  const stagingRoot = join(staging, basename(target));
  const context: BuildContext = { root: stagingRoot, owned: new Map(), reporter, signal };
  try {
    for (const step of steps) await runStep(step, context);
    await moveIntoTarget(stagingRoot, target);
  } catch (error) {
    if (createdParent !== undefined && !existsSync(target)) await rm(createdParent, { recursive: true, force: true });
    throw error;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  await runAfterMove(root, target, reporter);
  await setUpGit(target, reporter);
};
