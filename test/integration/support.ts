import { execFileSync } from "node:child_process";
import { join } from "node:path";

export const repo = join(import.meta.dirname, "..", "..");

export const run = (command: string, args: readonly string[], cwd: string): string =>
  execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NO_COLOR: "1" } });

export const runCli = (cli: string, args: readonly string[], cwd: string): string =>
  run(process.execPath, [cli, ...args], cwd);
