import { join } from "node:path";
import { checkLayout, checkModuleIdsInSource, checkModules } from "./structure-checks.js";

const root = process.cwd();
const modules = await checkModules(join(root, "modules"));
const problems = [
  ...(await checkLayout(root)),
  ...modules.problems,
  ...(await checkModuleIdsInSource(root, modules.ids)),
];

if (problems.length > 0) {
  process.stderr.write(`Structure check failed:\n${problems.map((problem) => `  ${problem}`).join("\n")}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write("Structure check passed.\n");
}
