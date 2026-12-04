import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { execa } from "execa";
import type { Command } from "../schema.js";
import { applyPlaceholders, type PlaceholderValues } from "./placeholders.js";

const SHELL_SAFE = /^[\w@%+=:,./-]+$/;

/** Shows a command as one shell-ready line, single-quoting arguments with special characters. */
export const formatCommand = (command: readonly string[]): string =>
  command
    .map((argument) => (SHELL_SAFE.test(argument) ? argument : `'${argument.replaceAll("'", "'\\''")}'`))
    .join(" ");

/** Replaces placeholders in every argument of a command. */
export const renderCommand = (command: Command, values: PlaceholderValues, where: string): string[] =>
  command.map((argument) => applyPlaceholders(argument, values, where));

/** Runs a command without a shell, sharing the terminal; rejects with a readable reason on failure or abort. */
export const runCommand = async (command: readonly string[], cwd: string, signal?: AbortSignal): Promise<void> => {
  const [file, ...args] = command;
  if (file === undefined) throw new Error("Empty command");
  const cancel = signal === undefined ? {} : { cancelSignal: signal };
  const result = await execa(file, args, { cwd, stdio: "inherit", reject: false, env: { CI: "1" }, ...cancel });
  if (result.failed) {
    throw new Error(result.exitCode === undefined ? result.shortMessage : `exit code ${String(result.exitCode)}`);
  }
};

const executableNames = (name: string): string[] => {
  if (process.platform !== "win32") return [name];
  const extensions = (process.env["PATHEXT"] ?? ".EXE;.CMD;.BAT;.COM").split(";");
  return [name, ...extensions.map((extension) => `${name}${extension.toLowerCase()}`)];
};

const isExecutable = async (file: string): Promise<boolean> => {
  try {
    await access(file, process.platform === "win32" ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** Resolves whether an executable is reachable through PATH. */
export const isOnPath = async (name: string): Promise<boolean> => {
  const folders = (process.env["PATH"] ?? "").split(delimiter).filter((folder) => folder !== "");
  const candidates = folders.flatMap((folder) => executableNames(name).map((file) => join(folder, file)));
  const found = await Promise.all(candidates.map(isExecutable));
  return found.includes(true);
};

/** Lists the executables that are not on PATH. */
export const findMissingExecutables = async (names: readonly string[]): Promise<string[]> => {
  const present = await Promise.all(names.map(isOnPath));
  return names.filter((_, index) => present[index] !== true);
};
