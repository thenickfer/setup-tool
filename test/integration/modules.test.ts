import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { TreeConfig } from "../../src/schema.js";
import { tempDir } from "../support.js";
import { repo, run, runCli } from "./support.js";

type Check = readonly [string, readonly string[]];

const npmChecks = (build: boolean): Check[] => [["npm", ["test"]], ...(build ? [["npm", ["run", "build"]] as const] : [])];
const pythonChecks: Check[] = [["uv", ["run", "pytest", "-q"]], ["uv", ["build", "-q"]]];
const goChecks: Check[] = [["go", ["test", "./..."]], ["go", ["build", "./..."]]];

const cases: { name: string; config: TreeConfig; checks: Check[]; files: string[] }[] = [
  { name: "python", config: { module: "python" }, checks: pythonChecks, files: [".gitignore", "README.md", "uv.lock"] },
  { name: "health-api", config: { module: "fastapi" }, checks: pythonChecks, files: ["src/health_api/main.py", "tests/test_health.py"] },
  { name: "node-js", config: { module: "node-js" }, checks: npmChecks(false), files: [".gitignore", "package-lock.json"] },
  { name: "node-ts", config: { module: "node-ts" }, checks: npmChecks(true), files: ["tsconfig.json", "package-lock.json"] },
  { name: "go", config: { module: "go", variables: { modulePath: "example.com/go" } }, checks: goChecks, files: ["go.mod", "cmd/go/main.go"] },
  { name: "react-ts", config: { module: "react-vite", variables: { language: "ts" } }, checks: npmChecks(true), files: ["src/App.test.tsx"] },
  { name: "react-js", config: { module: "react-vite", variables: { language: "js" } }, checks: npmChecks(true), files: ["src/App.test.jsx"] },
  { name: "nest-ts", config: { module: "nestjs", variables: { language: "ts" } }, checks: npmChecks(true), files: [".gitignore"] },
  { name: "nest-js", config: { module: "nestjs", variables: { language: "js" } }, checks: npmChecks(false), files: [".gitignore"] },
];

let cli: string;
let root: string;

beforeAll(async () => {
  cli = join(repo, "dist", "cli.mjs");
  if (!existsSync(cli)) throw new Error("Run npm run build first");
  root = await tempDir("setup-tool-integration-");
});

const generate = async (name: string, config: TreeConfig): Promise<string> => {
  const file = join(root, `${name}.json`);
  await writeFile(file, JSON.stringify(config));
  const target = join(root, name);
  runCli(cli, [target, "--config", file], root);
  return target;
};

const releaseFiles = [
  "release-please-config.json",
  ".release-please-manifest.json",
  "CONTRIBUTING.md",
  ".github/workflows/create-dev-pr.yml",
  ".github/workflows/release.yml",
];

describe.each(cases)("module $name", ({ name, config, checks, files }) => {
  it("generates a repository whose tests and build pass", async () => {
    const target = await generate(name, config);
    expect(existsSync(join(target, ".git"))).toBe(true);
    for (const file of ["README.md", ...releaseFiles, ...files]) expect(existsSync(join(target, file)), file).toBe(true);
    for (const [command, args] of checks) run(command, args, target);
  });
});

describe("nested monorepo", () => {
  it("links projects at the root and builds them all through the root Makefile", async () => {
    const target = await generate("acme", {
      name: "acme",
      module: "workspace",
      children: [
        { path: "apps/api", module: "go", variables: { modulePath: "github.com/acme/acme/apps/api" } },
        { path: "apps/service", module: "fastapi" },
        { path: "apps/web", module: "react-vite", variables: { language: "ts" } },
        { path: "pkg/greet", module: "node-ts" },
        { path: "pkg/text", module: "go" },
        { path: "tools", module: "workspace", children: [{ path: "scripts", module: "python" }] },
      ],
    });
    expect(existsSync(join(target, ".git"))).toBe(true);
    for (const file of ["Makefile", "package.json", "package-lock.json", "go.work", "pyproject.toml", "uv.lock", ...releaseFiles]) {
      expect(existsSync(join(target, file)), file).toBe(true);
    }
    for (const child of ["apps/api", "apps/service", "apps/web", "pkg/greet", "tools", "tools/scripts"]) {
      expect(existsSync(join(target, child, ".git")), child).toBe(false);
    }
    for (const lock of ["apps/web/package-lock.json", "pkg/greet/package-lock.json", "apps/service/uv.lock", "tools/scripts/uv.lock"]) {
      expect(existsSync(join(target, lock)), lock).toBe(false);
    }
    run("make", ["install"], target);
    run("make", ["test"], target);
    run("make", ["build"], target);
  });
});

const expectGoBinary = (project: string, name: string, os: string, arch: string): void => {
  const file = join(project, "bin", `${name}-${os}-${arch}${os === "windows" ? ".exe" : ""}`);
  expect(existsSync(file), file).toBe(true);
  const details = run("go", ["version", "-m", file], project);
  expect(details).toContain(`GOOS=${os}`);
  expect(details).toContain(`GOARCH=${arch}`);
  expect(details).toContain("CGO_ENABLED=0");
};

describe("Go build targets", () => {
  it("defaults to the host and builds when a different target is requested", async () => {
    const target = await generate("native-cli", { module: "go" });
    const hostOs = run("go", ["env", "GOHOSTOS"], target).trim();
    const hostArch = run("go", ["env", "GOHOSTARCH"], target).trim();
    run("make", ["build", "CGO_ENABLED=0"], target);
    expectGoBinary(target, "native-cli", hostOs, hostArch);
    run("make", ["build", "GOOS=windows", "GOARCH=amd64", "CGO_ENABLED=0"], target);
    expectGoBinary(target, "native-cli", "windows", "amd64");
  });

  it("keeps member defaults and permits a target override from the workspace", async () => {
    const target = await generate("go-targets", {
      module: "workspace",
      children: [
        { path: "apps/first", module: "go", variables: { buildOs: "windows", buildArch: "amd64" } },
        { path: "apps/second", module: "go", variables: { buildOs: "linux", buildArch: "arm64" } },
      ],
    });
    const first = join(target, "apps", "first");
    const second = join(target, "apps", "second");
    run("make", ["build", "CGO_ENABLED=0"], target);
    expectGoBinary(first, "first", "windows", "amd64");
    expectGoBinary(second, "second", "linux", "arm64");
    run("make", ["build", "GOOS=linux", "GOARCH=amd64", "CGO_ENABLED=0"], target);
    expectGoBinary(first, "first", "linux", "amd64");
    expectGoBinary(second, "second", "linux", "amd64");
  });
});
