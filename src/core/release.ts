import { flattenPlan, type PlanNode } from "./plan.js";
import type { FileEntry } from "./render.js";

const RELEASE_PLEASE_SCHEMA = "https://raw.githubusercontent.com/googleapis/release-please/main/schemas/config.json";

const CREATE_DEV_PR_WORKFLOW = [
  "name: create-dev-pr",
  "",
  "on:",
  "  push:",
  "    branches: [dev]",
  "",
  "permissions:",
  "  contents: write",
  "  pull-requests: write",
  "",
  "jobs:",
  "  create-pr:",
  "    runs-on: ubuntu-latest",
  "    steps:",
  "      - uses: actions/checkout@v6",
  "        with:",
  "          fetch-depth: 0",
  "",
  "      - name: Open release PR",
  "        id: release",
  "        uses: thenickfer/release-action/open-pr@v1.2.0",
  "        with:",
  "          token: ${{ secrets.GITHUB_TOKEN }}",
  "          source-branch: dev",
  "          release-branch: main",
].join("\n");

const RELEASE_WORKFLOW = [
  "name: Release",
  "",
  "on:",
  "  push:",
  "    branches:",
  "      - main",
  "",
  "permissions:",
  "  contents: write",
  "  pull-requests: write",
  "",
  "jobs:",
  "  release:",
  "    runs-on: ubuntu-latest",
  "    outputs:",
  "      released: ${{ steps.release.outputs.released }}",
  "      tags: ${{ steps.release.outputs.tags }}",
  "",
  "    steps:",
  "      - uses: actions/checkout@v6",
  "        with:",
  "          fetch-depth: 0",
  "          ssh-key: ${{ secrets.RELEASE_SSH_PRIVATE_KEY }}",
  "",
  "      - name: Create release",
  "        id: release",
  "        uses: thenickfer/release-action/create-release@v1.2.0",
  "        with:",
  "          token: ${{ secrets.RELEASE_GITHUB_TOKEN }}",
  "          release-branch: main",
  "",
  "      - name: Update major tag",
  "        if: ${{ steps.release.outputs.released == 'true' }}",
  "        env:",
  "          TAGS: ${{ steps.release.outputs.tags }}",
  "        run: |",
  '          TAG="${TAGS%%,*}"',
  '          MAJOR="${TAG%%.*}"',
  "",
  '          git tag -f "$MAJOR" "$TAG"',
  '          git push origin "$MAJOR" --force',
  "",
  "  sync:",
  "    runs-on: ubuntu-latest",
  "    needs: release",
  "    if: ${{ needs.release.outputs.released == 'true' }}",
  "",
  "    steps:",
  "      - uses: actions/checkout@v6",
  "        with:",
  "          ref: dev",
  "          fetch-depth: 0",
  "          token: ${{ secrets.GITHUB_TOKEN }}",
  "",
  "      - name: Configure Git",
  "        run: |",
  '          git config user.name "github-actions[bot]"',
  '          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"',
  "",
  "      - name: Merge main into dev",
  "        run: |",
  "          git fetch origin main dev",
  "          git checkout dev",
  "          git merge origin/main --no-edit",
  "",
  "      - name: Push changes",
  "        run: git push origin dev",
  "",
  "  targets:",
  "    runs-on: ubuntu-latest",
  "    needs: release",
  "    if: ${{ needs.release.outputs.released == 'true' }}",
  "    outputs:",
  "      targets: ${{ steps.targets.outputs.targets }}",
  "",
  "    steps:",
  "      - uses: actions/checkout@v6",
  "",
  "      - id: targets",
  "        run: |",
  `          targets=$(make lstargets | jq -R -s -c 'split("\\n") | map(select(length > 0))')`,
  '          echo "targets=$targets" >> "$GITHUB_OUTPUT"',
].join("\n");

const buildContributingGuide = (packagePaths: readonly string[]): string => {
  const monorepoSection =
    packagePaths.length === 1 && packagePaths[0] === "."
      ? []
      : [
          "",
          "## Monorepo packages",
          "",
          `Releasable packages: ${packagePaths.map((path) => `\`${path}\``).join(", ")}.`,
          "",
          "- Commits are matched to packages automatically from the files they touch.",
          "- Use the package name as the optional scope (for example `feat(api): add pagination`) to make history easy to scan.",
        ];

  return [
    "# Contributing & Committing",
    "",
    "This repository uses [Conventional Commits](https://www.conventionalcommits.org/) to automate versioning, changelogs, and GitHub Releases via Release Please.",
    "",
    "## Commit message format",
    "",
    "```text",
    "<type>[optional scope][!]: <description>",
    "",
    "[optional body]",
    "",
    "[optional footer(s)]",
    "```",
    "",
    "- Keep `<description>` imperative, lowercase, and without a trailing period (for example `feat: add health endpoint`).",
    "- Add `!` before `:` or a `BREAKING CHANGE: <details>` footer to mark a breaking change.",
    "",
    "## Commit types and version bumps",
    "",
    "| Type | Purpose | Release bump |",
    "|---|---|---|",
    "| `feat` | New feature or capability | Minor |",
    "| `fix` | Bug fix | Patch |",
    "| `perf` | Performance improvement | Patch |",
    "| `<type>!` / `BREAKING CHANGE` | Incompatible API or behavior change | Major |",
    "| `docs` | Documentation only | None |",
    "| `refactor` | Code change that neither fixes a bug nor adds a feature | None |",
    "| `test` | Adding or updating tests | None |",
    "| `build`, `ci`, `chore`, `style` | Tooling, workflows, maintenance, formatting | None |",
    ...monorepoSection,
    "",
    "## Examples",
    "",
    "```text",
    "feat: support token refresh",
    "fix(auth): handle expired session cookie",
    "feat(api)!: return pagination envelope on list endpoints",
    "",
    "BREAKING CHANGE: list endpoints now return { items, nextCursor } instead of a bare array.",
    "```",
    "",
    "## Release flow (`dev` -> `main`)",
    "",
    "1. Work on feature branches and merge into `dev` using Conventional Commits (or squash-merge PRs with a Conventional Commit title).",
    "2. Pushing to `dev` triggers `.github/workflows/create-dev-pr.yml`, which opens or updates the release PR into `main`.",
    "3. Merging into `main` triggers `.github/workflows/release.yml`, which bumps versions and `CHANGELOG.md`, publishes the GitHub Release and tags (including the floating major tag), and syncs `main` back into `dev`.",
  ].join("\n");
};

const textFile = (target: string, text: string): FileEntry => ({
  target,
  content: Buffer.from(`${text}\n`, "utf8"),
  mode: 0o644,
});

const jsonFile = (target: string, value: unknown): FileEntry => textFile(target, JSON.stringify(value, null, 2));

/** Builds root release-please config, manifest, contributing guide and GitHub Actions workflow files. */
export const buildReleaseFiles = (root: PlanNode): FileEntry[] => {
  const packages: Record<string, unknown> = {};
  const manifest: Record<string, string> = {};

  for (const node of flattenPlan(root)) {
    const release = node.module.release;
    if (node.module.kind !== "project" || release === undefined) continue;

    packages[node.path] = {
      "release-type": release.type,
      "changelog-path": "CHANGELOG.md",
      "include-component-in-tag": node.path !== ".",
    };
    manifest[node.path] = release.version;
  }

  const packagePaths = Object.keys(packages);
  if (packagePaths.length === 0) return [];

  return [
    jsonFile("release-please-config.json", {
      $schema: RELEASE_PLEASE_SCHEMA,
      packages,
    }),
    jsonFile(".release-please-manifest.json", manifest),
    textFile("CONTRIBUTING.md", buildContributingGuide(packagePaths)),
    textFile(".github/workflows/create-dev-pr.yml", CREATE_DEV_PR_WORKFLOW),
    textFile(".github/workflows/release.yml", RELEASE_WORKFLOW),
  ];
};
