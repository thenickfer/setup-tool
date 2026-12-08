import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import ts from "typescript";
import { SetupError } from "../src/core/errors.js";
import { listVariablePlaceholders, variablePlaceholderKey } from "../src/core/placeholders.js";
import { loadRegistry, type ResolvedModule } from "../src/core/registry.js";
import { MODULE_KINDS } from "../src/schema.js";

const ROOT_ENTRIES = new Set([
  ".claude",
  ".dependency-cruiser.json",
  ".editorconfig",
  ".git",
  ".github",
  ".gitignore",
  ".release-please-manifest.json",
  "AGENTS.md",
  "CHANGELOG.md",
  "CLAUDE.md",
  "CONTRIBUTING.md",
  "LICENSE",
  "README.md",
  "dist",
  "eslint.config.ts",
  "knip.json",
  "lefthook.yml",
  "modules",
  "node_modules",
  "package-lock.json",
  "package.json",
  "release-please-config.json",
  "scripts",
  "src",
  "test",
  "tsconfig.json",
  "tsdown.config.ts",
  "vitest.config.ts",
]);
const SRC_ENTRIES = new Set(["cli.ts", "schema.ts", "core", "ui"]);
const FLAT_TS_FOLDERS = ["src/core", "src/ui", "scripts"];
const KEBAB_SEGMENT = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MODULE_ENTRIES = new Set(["module.json", "files", "monorepo-files"]);

/** Tells whether a file or folder name is kebab-case, allowing dotted parts such as name.test.ts. */
export const isKebabName = (name: string): boolean => name.split(".").every((part) => KEBAB_SEGMENT.test(part));

const listDir = async (dir: string) => (existsSync(dir) ? readdir(dir, { withFileTypes: true }) : []);

const walk = async (dir: string, skip: (path: string) => boolean): Promise<string[]> => {
  const found: string[] = [];
  for (const entry of await listDir(dir)) {
    const path = join(dir, entry.name);
    if (skip(path)) continue;
    found.push(path);
    if (entry.isDirectory()) found.push(...(await walk(path, skip)));
  }
  return found;
};

/** Checks that files and folders sit only where the layout allows, with kebab-case names. */
export const checkLayout = async (root: string): Promise<string[]> => {
  const problems: string[] = [];
  for (const entry of await listDir(root)) {
    if (!ROOT_ENTRIES.has(entry.name)) problems.push(`${entry.name}: not allowed at the repository root`);
  }
  for (const entry of await listDir(join(root, "src"))) {
    if (!SRC_ENTRIES.has(entry.name)) problems.push(`src/${entry.name}: src holds only cli.ts, schema.ts, core/ and ui/`);
  }
  for (const entry of await listDir(join(root, ".github"))) {
    const allowed =
      (entry.isDirectory() && entry.name === "workflows") ||
      (entry.isFile() && entry.name === "dependabot.yml");
    if (!allowed) {
      problems.push(`.github/${entry.name}: .github holds only dependabot.yml and workflows/`);
    }
  }
  for (const entry of await listDir(join(root, ".github", "workflows"))) {
    if (!entry.isFile() || !entry.name.endsWith(".yml")) {
      problems.push(`.github/workflows/${entry.name}: only .yml files belong here`);
    } else if (!isKebabName(entry.name)) {
      problems.push(`.github/workflows/${entry.name}: names must be kebab-case`);
    }
  }
  for (const folder of FLAT_TS_FOLDERS) {
    for (const entry of await listDir(join(root, folder))) {
      if (!entry.isFile() || !entry.name.endsWith(".ts")) problems.push(`${folder}/${entry.name}: only .ts files belong here`);
    }
  }
  const fixtures = join(root, "test", "fixtures");
  for (const top of ["src", "scripts", "test"]) {
    for (const path of await walk(join(root, top), (candidate) => candidate === fixtures)) {
      const name = path.split(/[\\/]/).at(-1) ?? "";
      if (!isKebabName(name)) problems.push(`${relative(root, path)}: names must be kebab-case`);
    }
  }
  return problems;
};

const stringLiterals = (file: string, text: string): { text: string; line: number }[] => {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: { text: string; line: number }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      found.push({ text: node.text, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

/** Finds string literals in src/ equal to a module id; module kinds are contract vocabulary, not ids. */
export const checkModuleIdsInSource = async (root: string, ids: readonly string[]): Promise<string[]> => {
  const kinds: readonly string[] = MODULE_KINDS;
  const watched = new Set(ids.filter((id) => !kinds.includes(id)));
  const files = (await walk(join(root, "src"), () => false)).filter((path) => path.endsWith(".ts"));
  const problems: string[] = [];
  for (const file of files) {
    for (const literal of stringLiterals(file, await readFile(file, "utf8"))) {
      if (watched.has(literal.text)) {
        problems.push(`${relative(root, file)}:${String(literal.line)}: module id "${literal.text}" in source`);
      }
    }
  }
  return problems;
};

const declaredPlaceholders = (module: ResolvedModule): Set<string> => {
  const names = module.variables.flatMap((variable) => [
    variable.name,
    ...(variable.choices ?? []).flatMap((choice) => Object.keys(choice.vars)),
  ]);
  return new Set(names.map(variablePlaceholderKey));
};

const undeclaredPlaceholders = async (dir: string, declared: ReadonlySet<string>, label: string): Promise<string[]> => {
  const problems: string[] = [];
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    const path = join(entry.parentPath, entry.name);
    const name = relative(dir, path);
    const content = entry.isFile() ? await readFile(path) : Buffer.alloc(0);
    const text = content.includes(0) ? "" : content.toString("utf8");
    for (const key of new Set([...listVariablePlaceholders(name), ...listVariablePlaceholders(text)])) {
      if (!declared.has(key)) problems.push(`${label}/${name}: __${key}__ has no matching variable`);
    }
  }
  return problems;
};

const checkModulePlaceholders = async (module: ResolvedModule): Promise<string[]> => {
  const self = module.chain.at(-1);
  if (self === undefined) return [];
  const problems: string[] = [];
  if (self.filesDir !== undefined) {
    problems.push(...(await undeclaredPlaceholders(self.filesDir, declaredPlaceholders(module), `modules/${module.id}/files`)));
  }
  if (self.monorepoFilesDir !== undefined) {
    if (self.manifest.monorepo === undefined && self.manifest.kind !== "workspace") {
      problems.push(`modules/${module.id}/monorepo-files: only a workspace or a module with a "monorepo" section may have it`);
    }
    problems.push(...(await undeclaredPlaceholders(self.monorepoFilesDir, new Set(), `modules/${module.id}/monorepo-files`)));
  }
  return problems;
};

/** Validates every module folder against the module contract. */
export const checkModules = async (modulesDir: string): Promise<{ problems: string[]; ids: string[] }> => {
  const problems: string[] = [];
  for (const folder of await listDir(modulesDir)) {
    if (!folder.isDirectory()) {
      problems.push(`modules/${folder.name}: only module folders belong in modules/`);
      continue;
    }
    for (const entry of await listDir(join(modulesDir, folder.name))) {
      if (!MODULE_ENTRIES.has(entry.name)) problems.push(`modules/${folder.name}/${entry.name}: a module holds only module.json, files/ and monorepo-files/`);
    }
  }
  try {
    const registry = await loadRegistry([modulesDir]);
    for (const module of registry.values()) problems.push(...(await checkModulePlaceholders(module)));
    return { problems, ids: [...registry.keys()] };
  } catch (error) {
    if (!(error instanceof SetupError)) throw error;
    return { problems: [...problems, [error.message, ...error.details].join("\n  ")], ids: [] };
  }
};
