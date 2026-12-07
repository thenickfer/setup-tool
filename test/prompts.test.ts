import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { text } from "../src/ui/prompts.js";

const wait = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 10);
  });

const pressKey = async (
  input: PassThrough,
  ch: string | undefined,
  key: { name: string; ctrl?: boolean },
): Promise<void> => {
  await wait();
  input.emit("keypress", ch, key);
};

const typeText = async (input: PassThrough, value: string): Promise<void> => {
  for (const ch of value) await pressKey(input, ch, { name: ch });
};

describe("text prompt retry validation", () => {
  it("retries without crashing on repeated empty submissions, backspace, and whitespace, then resolves trimmed input", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const result = text("Path inside the workspace", {
      input,
      output,
      validate: (value) => (value === "" ? "Enter a folder path" : undefined),
    });

    await pressKey(input, "\r", { name: "return" });
    await pressKey(input, undefined, { name: "backspace" });
    await pressKey(input, "\r", { name: "return" });
    await typeText(input, "   ");
    await pressKey(input, "\r", { name: "return" });
    await typeText(input, "  apps/api  ");
    await pressKey(input, "\r", { name: "return" });
    await expect(result).resolves.toBe("apps/api");
  });

  it("retries when non-empty input fails validation until valid input is entered", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const result = text("Path inside the workspace", {
      input,
      output,
      validate: (value) => (value.endsWith("/") ? "Remove trailing slash" : undefined),
    });

    await typeText(input, "apps/");
    await pressKey(input, "\r", { name: "return" });
    await typeText(input, "api");
    await pressKey(input, "\r", { name: "return" });
    await expect(result).resolves.toBe("apps/api");
  });

  it("falls back to defaultValue when blank or whitespace is submitted", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const result = text("Repository name", {
      defaultValue: "fallback-app",
      input,
      output,
      validate: (value) => (value === "" ? "Required" : undefined),
    });

    await typeText(input, "   ");
    await pressKey(input, "\r", { name: "return" });
    await expect(result).resolves.toBe("fallback-app");
  });
});
