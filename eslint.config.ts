import js from "@eslint/js";
import type { ESLint, Linter } from "eslint";
import { defineConfig } from "eslint/config";
import boundaries from "eslint-plugin-boundaries";
import tseslint from "typescript-eslint";
import { noCommentsRule } from "./scripts/no-comments-rule.js";

const processModules = ["execa", "child_process", "node:child_process"];

const restrictedImports = (allowProcesses: boolean): Linter.RuleEntry => [
  "error",
  {
    paths: allowProcesses
      ? []
      : processModules.map((name) => ({
          name,
          message: "Processes run only from src/core/run.ts and src/core/git.ts.",
        })),
    patterns: [{ group: ["../../*"], message: "Deep relative imports are not allowed." }],
  },
];

const toElements = (...types: string[]) => ({ to: { element: { types } } });
const toSchema = { to: { file: { categories: "schema" } } };

export default defineConfig(
  { ignores: ["dist/**", "modules/**", "test/fixtures/**", "node_modules/**"] },
  { linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: "error" } },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/ban-ts-comment": [
        "error",
        {
          "ts-expect-error": true,
          "ts-ignore": true,
          "ts-nocheck": true,
          "ts-check": true,
        },
      ],
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
    },
  },
  {
    files: ["src/**/*.ts", "scripts/**/*.ts"],
    plugins: { local: { rules: { "no-comments": noCommentsRule } } },
    rules: {
      "local/no-comments": "error",
      "no-restricted-imports": restrictedImports(false),
      "no-restricted-syntax": [
        "error",
        {
          selector: "Property[key.name='shell']",
          message: "Commands run without a shell.",
        },
      ],
    },
  },
  {
    files: ["src/core/run.ts", "src/core/git.ts"],
    rules: { "no-restricted-imports": restrictedImports(true) },
  },
  {
    files: ["src/**/*.ts", "scripts/**/*.ts"],
    plugins: { boundaries: boundaries as ESLint.Plugin },
    settings: {
      "import/resolver": { typescript: { project: "./tsconfig.json" } },
      "boundaries/elements": [
        { type: "core", pattern: "src/core" },
        { type: "ui", pattern: "src/ui" },
        { type: "scripts", pattern: "scripts" },
      ],
      "boundaries/files": [
        { pattern: "src/cli.ts", category: "cli" },
        { pattern: "src/schema.ts", category: "schema" },
      ],
    },
    rules: {
      "boundaries/dependencies": [
        "error",
        {
          default: "disallow",
          policies: [
            { from: { file: { categories: "cli" } }, allow: [toElements("core", "ui"), toSchema] },
            { from: { element: { type: "core" } }, allow: [toElements("core"), toSchema] },
            { from: { element: { type: "ui" } }, allow: [toElements("ui"), toSchema] },
            { from: { element: { type: "scripts" } }, allow: [toElements("scripts", "core"), toSchema] },
            { allow: { to: { module: { origin: ["external", "core"] } } } },
          ],
        },
      ],
    },
  },
);
