import { banner, header, info, plain } from "./output.js";
import { select, text } from "./prompts.js";
import { theme } from "./theme.js";

export interface ReviewNode {
  readonly path: string;
  readonly name: string;
  readonly label: string;
  readonly children: readonly ReviewNode[];
}

export interface ReviewStep {
  readonly path: string;
  readonly text: string;
  readonly files: readonly string[];
}

export interface ReviewDecision {
  readonly create: boolean;
  readonly savePath: string | undefined;
}

export interface NextSteps {
  readonly path: string;
  readonly lines: readonly string[];
}

const treeLines = (node: ReviewNode, prefix: string, last: boolean, parent: ReviewNode | undefined): string[] => {
  const { tree } = theme.symbols;
  const root = parent === undefined;
  const title = root ? node.name : parent.path === "." ? node.path : node.path.slice(parent.path.length + 1);
  const branch = root ? "" : last ? tree.last : tree.branch;
  const line = `${prefix}${branch}${theme.bold(title)}  ${theme.dim(node.label)}`;
  const childPrefix = root ? prefix : `${prefix}${last ? tree.space : tree.pipe}`;
  return [
    line,
    ...node.children.flatMap((child, index) =>
      treeLines(child, childPrefix, index === node.children.length - 1, node),
    ),
  ];
};

/** Prints the project tree with each node's module label. */
export const printTree = (root: ReviewNode): void => {
  for (const line of treeLines(root, "  ", true, undefined)) plain(line);
};

/** Prints build steps in order; file steps may list every file. */
export const printSteps = (steps: readonly ReviewStep[], withFiles: boolean): void => {
  for (const step of steps) {
    plain(`  ${theme.cyan(step.path)}  ${step.text}`);
    if (withFiles) for (const file of step.files) info(`    ${file}`);
  }
};

/** Shows the tree and commands, then asks whether to create, save the config, or both. */
export const review = async (
  root: ReviewNode,
  steps: readonly ReviewStep[],
  defaultSavePath: string,
  validateSavePath?: (path: string, creating: boolean) => string | undefined,
): Promise<ReviewDecision> => {
  header("Review");
  printTree(root);
  plain();
  printSteps(steps, false);
  plain();
  const action = await select("Create this repository?", [
    { value: "create", label: "Create", description: "write the repository now" },
    { value: "save-create", label: "Save and create", description: "also save the tree as a --config file" },
    { value: "save", label: "Save only", description: "save the tree as a --config file and stop" },
    { value: "cancel", label: "Cancel", description: "change nothing" },
  ]);
  if (action === "cancel") return { create: false, savePath: undefined };
  const creating = action !== "save";
  const savePath =
    action === "create"
      ? undefined
      : await text("Config file path", {
          defaultValue: defaultSavePath,
          validate: (value) =>
            value === "" ? "Enter a file path" : validateSavePath?.(value, creating),
        });
  return { create: creating, savePath };
};

/** Prints the final box and the next steps for each project. */
export const printSummary = (target: string, nextSteps: readonly NextSteps[]): void => {
  banner(`${theme.symbols.success} Repository created`);
  header("Next steps");
  plain(`  cd ${target}`);
  for (const entry of nextSteps) {
    for (const line of entry.lines) plain(`  ${entry.path === "." ? "" : theme.dim(`(${entry.path}) `)}${line}`);
  }
  plain();
};
