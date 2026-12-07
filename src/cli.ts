#!/usr/bin/env node
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import { z } from "zod";
import { buildRepository, checkTarget, validateTarget } from "./core/build.js";
import { SetupError } from "./core/errors.js";
import { applyPlaceholders, buildPlaceholderValues } from "./core/placeholders.js";
import { checkVariableValue, collectRequires, flattenPlan, planTree, validateRelativePath, type PlanNode } from "./core/plan.js";
import { loadRegistry, type Registry } from "./core/registry.js";
import { findMissingExecutables, formatCommand } from "./core/run.js";
import { planAfterMoveSteps, planBuildSteps, type BuildStep } from "./core/steps.js";
import { treeConfigSchema, type TreeConfig } from "./schema.js";
import { banner, createReporter, failure, header, info, plain, warning } from "./ui/output.js";
import { CancelledError, text } from "./ui/prompts.js";
import { printSteps, printSummary, printTree, review, type ReviewNode, type ReviewStep } from "./ui/review.js";
import { runWizard, type WizardContext } from "./ui/wizard.js";

interface CreateOptions {
  readonly config?: string;
  readonly modules: string[];
  readonly dryRun?: boolean;
}

const packageRoot = fileURLToPath(new URL("..", import.meta.url));
const packageJson = z
  .object({ version: z.string() })
  .parse(JSON.parse(readFileSync(resolve(packageRoot, "package.json"), "utf8")));
const PRODUCT = "setup-tool";

const loadModules = (extra: readonly string[]): Promise<Registry> =>
  loadRegistry([resolve(packageRoot, "modules"), ...extra.map((folder) => resolve(folder))]);

const readConfig = async (file: string): Promise<TreeConfig> => {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    throw new SetupError(`Cannot read config ${file}`, [String(error)]);
  }
  const parsed = treeConfigSchema.safeParse(raw);
  if (!parsed.success) throw new SetupError(`Invalid config ${file}`, [z.prettifyError(parsed.error)]);
  return parsed.data;
};

const wizardContext = (registry: Registry, defaultName: string): WizardContext => ({
  modules: [...registry.values()].filter((module) => !module.abstract),
  defaultName,
  validatePath: validateRelativePath,
  checkVariable: checkVariableValue,
  resolveDefault: (template, name, path) =>
    applyPlaceholders(template, buildPlaceholderValues({ name, path }, new Map()), "a variable default"),
});

const toReviewNode = (node: PlanNode): ReviewNode => ({
  path: node.path,
  name: node.name,
  label: node.module.label,
  children: node.children.map(toReviewNode),
});

const toReviewStep = (step: BuildStep): ReviewStep => {
  const path = step.node.path;
  if (step.kind === "files") {
    const count = `${String(step.entries.length)} file${step.entries.length === 1 ? "" : "s"}`;
    return { path, text: `copy ${count} from ${step.moduleId}`, files: step.entries.map((entry) => entry.target) };
  }
  if (step.kind === "remove") return { path, text: `remove ${step.paths.join(", ")}`, files: [] };
  return { path, text: `$ ${formatCommand(step.command)}`, files: [] };
};

const reviewSteps = async (root: PlanNode, hasGit: boolean): Promise<ReviewStep[]> => [
  ...(await planBuildSteps(root)).map(toReviewStep),
  ...planAfterMoveSteps(root).map((step) => ({ ...toReviewStep(step), text: `$ ${formatCommand(step.command)} (after move)` })),
  { path: ".", text: hasGit ? "keep the existing .git" : "$ git init", files: [] },
];

const checkExecutables = async (root: PlanNode): Promise<void> => {
  const missing = await findMissingExecutables([...collectRequires(root), "git"]);
  if (missing.length > 0) {
    throw new SetupError("Missing required programs on PATH", missing.map((name) => `${name} is not installed`));
  }
};

interface InteractiveChoice {
  readonly dir: string;
  readonly target: string;
  readonly config: TreeConfig;
}

const promptTarget = async (): Promise<{ dir: string; target: string }> => {
  const chosen = await text("Target folder", {
    validate: (value) => (value === "" ? "Enter a target folder (for example my-app)" : validateTarget(resolve(value))),
  });
  return { dir: chosen, target: resolve(chosen) };
};

const resolveInteractiveTarget = async (given: string | undefined): Promise<{ dir: string; target: string }> => {
  if (given === undefined) return promptTarget();
  const trimmed = given.trim();
  if (trimmed === "") {
    warning("Target folder cannot be empty.");
    return promptTarget();
  }
  const target = resolve(trimmed);
  const problem = validateTarget(target);
  if (problem === undefined) return { dir: trimmed, target };
  warning(problem);
  return promptTarget();
};

const validateSaveFile = (target: string, candidate: string, creating: boolean): string | undefined => {
  const resolved = resolve(candidate);
  if (creating && (resolved === target || resolved.startsWith(`${target}${sep}`))) {
    return "Save the config file outside the target folder";
  }
  try {
    if (existsSync(resolved) && statSync(resolved).isDirectory()) {
      return "Path is a folder; enter a file path";
    }
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return undefined;
};

const saveConfigWithRetry = async (initialPath: string, target: string, creating: boolean, config: TreeConfig): Promise<void> => {
  const payload = `${JSON.stringify(config, null, 2)}\n`;
  let current = initialPath;
  for (;;) {
    try {
      await mkdir(dirname(resolve(current)), { recursive: true });
      await writeFile(resolve(current), payload);
      info(`Saved ${current}; reuse it with --config ${current}`);
      return;
    } catch (error) {
      warning(`Could not write ${current}: ${error instanceof Error ? error.message : String(error)}`);
      current = await text("Config file path", {
        defaultValue: current,
        validate: (value) => (value === "" ? "Enter a file path" : validateSaveFile(target, value, creating)),
      });
    }
  }
};

const collectInteractively = async (
  registry: Registry,
  givenDir: string | undefined,
): Promise<InteractiveChoice | undefined> => {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new SetupError("Interactive setup needs a terminal", ["Pass a tree with --config <file>; see the README."]);
  }
  banner(`${PRODUCT} Setup Wizard`, ["Create a new repository from modules.", "Press Ctrl+C at any time to exit."]);
  const { dir, target } = await resolveInteractiveTarget(givenDir);
  const config = await runWizard(wizardContext(registry, basename(target)));
  const root = planTree(config, registry, basename(target));
  const decision = await review(
    toReviewNode(root),
    await reviewSteps(root, false),
    `${root.name}.setup.json`,
    (candidate, creating) => validateSaveFile(target, candidate, creating),
  );
  if (decision.savePath !== undefined) {
    await saveConfigWithRetry(decision.savePath, target, decision.create, config);
  }
  return decision.create ? { dir, target, config } : undefined;
};

const printDryRun = async (root: PlanNode, target: string): Promise<void> => {
  header(`Dry run for ${target}`);
  printTree(toReviewNode(root));
  plain();
  printSteps(await reviewSteps(root, false), true);
  plain();
  info("Nothing was written.");
};

const nextSteps = (root: PlanNode) =>
  flattenPlan(root)
    .filter((node) => node.module.nextSteps.length > 0)
    .map((node) => ({
      path: node.path,
      lines: node.module.nextSteps.map((line) => applyPlaceholders(line, node.placeholders, "next steps")),
    }));

const create = async (givenDir: string | undefined, options: CreateOptions): Promise<void> => {
  const registry = await loadModules(options.modules);
  let dir: string;
  let target: string;
  let config: TreeConfig;

  if (options.config === undefined) {
    const interactive = await collectInteractively(registry, givenDir);
    if (interactive === undefined) return;
    ({ dir, target, config } = interactive);
  } else {
    const trimmed = givenDir?.trim() ?? "";
    if (trimmed === "") {
      throw new SetupError("Target folder is required", ["Pass <dir> when using --config <file>."]);
    }
    dir = trimmed;
    target = resolve(dir);
    await checkTarget(target);
    config = await readConfig(options.config);
  }

  const root = planTree(config, registry, basename(target));
  await checkTarget(target);
  if (options.dryRun === true) {
    await printDryRun(root, target);
    return;
  }
  await checkExecutables(root);
  header("Creating");
  await buildRepository(root, target, createReporter(), interrupted.signal);
  printSummary(dir, nextSteps(root));
};

const list = async (options: { modules: string[] }): Promise<void> => {
  const registry = await loadModules(options.modules);
  for (const kind of ["project", "workspace"] as const) {
    header(kind === "project" ? "Project modules" : "Workspace modules");
    for (const module of [...registry.values()].filter((entry) => entry.kind === kind && !entry.abstract)) {
      plain(`  ${module.id.padEnd(16)} ${module.label} - ${module.description}`);
    }
  }
};

const collect = (value: string, previous: string[]): string[] => [...previous, value];

const report = (error: unknown): number => {
  if (error instanceof CancelledError) {
    warning("Setup cancelled. Nothing was written.");
    return 130;
  }
  if (error instanceof SetupError) {
    failure(error.message);
    for (const detail of error.details) process.stderr.write(`  ${detail.replaceAll("\n", "\n  ")}\n`);
    return 1;
  }
  failure(error instanceof Error ? (error.stack ?? error.message) : String(error));
  return 1;
};

const program = new Command(PRODUCT)
  .description("Create new repositories, single projects or monorepos, from modules")
  .version(packageJson.version)
  .showHelpAfterError();

program
  .command("create", { isDefault: true })
  .description("create a repository in [dir] (interactive unless --config is given)")
  .argument("[dir]", "target folder: missing, empty, or containing only .git")
  .option("--config <file>", "project tree as JSON; skips the wizard")
  .option("--modules <path>", "extra module folder (repeatable)", collect, [])
  .option("--dry-run", "print files and commands, change nothing")
  .action(create);

program
  .command("list")
  .description("list available modules")
  .option("--modules <path>", "extra module folder (repeatable)", collect, [])
  .action(list);

const interrupted = new AbortController();
process.on("SIGINT", () => {
  interrupted.abort();
});

try {
  await program.parseAsync();
} catch (error) {
  process.exitCode = report(error);
}
