import { isCancel, MultiSelectPrompt, SelectPrompt, TextPrompt } from "@clack/core";
import { theme } from "./theme.js";

export class CancelledError extends Error {
  constructor() {
    super("Setup cancelled");
    this.name = "CancelledError";
  }
}

export interface Option<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly description?: string | undefined;
}

const unwrap = <T>(result: T | symbol | undefined): T => {
  if (isCancel(result) || result === undefined || typeof result === "symbol") throw new CancelledError();
  return result;
};

const optionLines = <T extends string>(options: readonly Option<T>[], marker: (index: number) => string, cursor: number) => {
  const width = Math.max(...options.map((option) => option.label.length));
  return options.map((option, index) => {
    const active = index === cursor;
    const pointer = active ? theme.green(theme.symbols.pointer) : " ";
    const label = option.label.padEnd(width);
    const description = option.description === undefined ? "" : theme.dim(` - ${option.description}`);
    const text = `${marker(index)} ${active ? theme.bold(label) : label}`;
    return ` ${pointer} ${active ? theme.green(text) : text}${description}`;
  });
};

const question = (message: string): string => theme.bold(theme.yellow(`? ${message}`));

const settled = (state: string, message: string, answer: string): string | undefined => {
  if (state === "submit") return `${theme.green(theme.symbols.success)} ${message} ${theme.dim(answer)}`;
  if (state === "cancel") return `${theme.red(theme.symbols.failure)} ${message} ${theme.dim("cancelled")}`;
  return undefined;
};

/** Single choice menu: arrow keys move, Enter confirms. */
export const select = async <T extends string>(
  message: string,
  options: readonly Option<T>[],
  initialValue?: T,
): Promise<T> => {
  const prompt = new SelectPrompt({
    options: [...options],
    ...(initialValue === undefined ? {} : { initialValue }),
    render() {
      const chosen = options[this.cursor];
      const done = settled(this.state, message, chosen?.label ?? "");
      if (done !== undefined) return done;
      const marker = (index: number) => (index === this.cursor ? theme.symbols.radioOn : theme.symbols.radioOff);
      const hint = theme.dim(`  ${theme.symbols.arrows} move  Enter confirm  Ctrl+C cancel`);
      return [question(message), ...optionLines(options, marker, this.cursor), hint].join("\n");
    },
  });
  return unwrap(await prompt.prompt()) as T;
};

/** Multiple choice checklist: Space toggles, Enter confirms. */
export const checklist = async <T extends string>(
  message: string,
  options: readonly Option<T>[],
  initialValues: readonly T[] = [],
): Promise<T[]> => {
  const prompt = new MultiSelectPrompt({
    options: [...options],
    initialValues: [...initialValues],
    required: false,
    render() {
      const values: readonly string[] = this.value ?? [];
      const labels = options.filter((option) => values.includes(option.value)).map((option) => option.label);
      const done = settled(this.state, message, labels.join(", ") || "none");
      if (done !== undefined) return done;
      const marker = (index: number) =>
        values.includes(options[index]?.value ?? "") ? theme.symbols.checkOn : theme.symbols.checkOff;
      const hint = theme.dim(`  ${theme.symbols.arrows} move  Space toggle  Enter confirm`);
      return [question(message), ...optionLines(options, marker, this.cursor), hint].join("\n");
    },
  });
  return unwrap(await prompt.prompt()) as T[];
};

/** Free text input with an optional default and a validator returning an error message. */
export const text = async (
  message: string,
  options: { defaultValue?: string | undefined; validate?: (value: string) => string | undefined } = {},
): Promise<string> => {
  const { defaultValue, validate } = options;
  const prompt = new TextPrompt({
    ...(defaultValue === undefined ? {} : { defaultValue, placeholder: defaultValue }),
    validate: (value) => validate?.(value === undefined || value === "" ? (defaultValue ?? "") : value),
    render() {
      const done = settled(this.state, message, this.value ?? "");
      if (done !== undefined) return done;
      const suffix = defaultValue === undefined ? "" : theme.dim(` (${defaultValue})`);
      const error = this.state === "error" ? `\n  ${theme.red(this.error)}` : "";
      return `${question(message)}${suffix}\n  ${theme.cyan(theme.symbols.step)} ${this.userInputWithCursor}${error}`;
    },
  });
  const value = unwrap<string>(await prompt.prompt());
  return value === "" ? (defaultValue ?? "") : value;
};
