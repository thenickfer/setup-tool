import { existsSync } from "node:fs";
import { join } from "node:path";
import { execa } from "execa";

export const hasGitFolder = (dir: string): boolean => existsSync(join(dir, ".git"));

/** Tells whether a folder sits inside an existing git work tree. */
export const isInsideWorkTree = async (dir: string): Promise<boolean> => {
  const result = await execa("git", ["rev-parse", "--is-inside-work-tree"], { cwd: dir, reject: false });
  return !result.failed && result.stdout.trim() === "true";
};

/** Creates an empty git repository; never commits. */
export const initRepository = async (dir: string): Promise<void> => {
  await execa("git", ["init", "--quiet"], { cwd: dir });
};
