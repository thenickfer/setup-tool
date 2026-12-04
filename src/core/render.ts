import { existsSync } from "node:fs";
import { chmod, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { applyPlaceholders, type PlaceholderValues } from "./placeholders.js";

export interface FileEntry {
  readonly target: string;
  readonly content: Buffer;
  readonly mode: number;
}

type WriteOutcome = "written" | "replaced" | "merged" | "skipped";

export interface WriteResult {
  readonly target: string;
  readonly outcome: WriteOutcome;
}

const GITIGNORE = ".gitignore";
const GITIGNORE_TEMPLATE = "_gitignore";
const BINARY_SNIFF_BYTES = 8000;

const isBinary = (content: Buffer): boolean =>
  content.subarray(0, BINARY_SNIFF_BYTES).includes(0);

const renderSegment = (segment: string, values: PlaceholderValues, where: string): string => {
  const rendered = applyPlaceholders(segment, values, where);
  return rendered === GITIGNORE_TEMPLATE ? GITIGNORE : rendered;
};

const renderEntry = async (
  filesDir: string,
  file: string,
  values: PlaceholderValues,
): Promise<FileEntry> => {
  const where = relative(dirname(filesDir), file);
  const segments = relative(filesDir, file).split(sep);
  const target = segments.map((segment) => renderSegment(segment, values, where)).join("/");
  const raw = await readFile(file);
  const content = isBinary(raw)
    ? raw
    : Buffer.from(applyPlaceholders(raw.toString("utf8"), values, where), "utf8");
  return { target, content, mode: (await stat(file)).mode & 0o777 };
};

export const collectFiles = async (
  filesDir: string,
  values: PlaceholderValues,
): Promise<FileEntry[]> => {
  const entries = await readdir(filesDir, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
  return Promise.all(files.map((file) => renderEntry(filesDir, file, values)));
};

const splitLines = (text: string): string[] => text.split(/\r?\n/);

export const mergeGitignore = (existing: string, incoming: string): string => {
  const lines = splitLines(existing);
  while (lines.at(-1) === "") lines.pop();
  const present = new Set(lines.map((line) => line.trim()));
  const added = splitLines(incoming).filter((line) => {
    const key = line.trim();
    if (key === "" || present.has(key)) return false;
    present.add(key);
    return true;
  });
  return `${[...lines, ...added].join("\n")}\n`;
};

const isGitignore = (target: string): boolean => target.split("/").at(-1) === GITIGNORE;

const writeEntry = async (entry: FileEntry, nodeDir: string, owned: Set<string>): Promise<WriteOutcome> => {
  const destination = join(nodeDir, ...entry.target.split("/"));
  const exists = existsSync(destination);
  if (exists && isGitignore(entry.target)) {
    const merged = mergeGitignore(await readFile(destination, "utf8"), entry.content.toString("utf8"));
    await writeFile(destination, merged);
    return "merged";
  }
  if (exists && !owned.has(entry.target)) return "skipped";
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, entry.content);
  await chmod(destination, entry.mode);
  owned.add(entry.target);
  return exists ? "replaced" : "written";
};

export const writeFiles = async (
  entries: readonly FileEntry[],
  nodeDir: string,
  owned: Set<string>,
): Promise<WriteResult[]> => {
  const results: WriteResult[] = [];
  for (const entry of entries) {
    results.push({ target: entry.target, outcome: await writeEntry(entry, nodeDir, owned) });
  }
  return results;
};
