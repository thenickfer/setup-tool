import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";
import { noCommentsRule } from "../scripts/no-comments-rule.js";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parser: tseslint.parser } });
const errors = [{ messageId: "comment" }];

tester.run("no-comments", noCommentsRule, {
  valid: [
    "#!/usr/bin/env node\nexport const a = 1;",
    "/** Adds two numbers. */\nexport const add = (a: number, b: number): number => a + b;",
    "/** Doubles. */\nexport function double(a: number): number { return a * 2; }",
    "/** Doubles. */\nfunction double(a: number): number { return a * 2; }",
    "class K {\n  /** Runs it. */\n  run(): void {}\n}",
    "const o = {\n  /** Says hi. */\n  hi() { return 1; },\n};",
    "/** Default export. */\nexport default function main(): void {}",
  ],
  invalid: [
    { code: "// a line comment\nexport const a = 1;", errors },
    { code: "export const a = 1; // trailing", errors },
    { code: "/* a block */\nexport const a = 1;", errors },
    { code: "/** JSDoc on a value. */\nexport const a = 1;", errors },
    { code: "/** JSDoc on a class. */\nexport class K {}", errors },
    { code: "/** Floating. */\n\n/** Doc. */\nexport function f(): void {}", errors },
    { code: "export function f(): void {\n  // inside\n}", errors },
  ],
});
