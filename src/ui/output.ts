import { theme } from "./theme.js";

const write = (line = ""): void => {
  process.stdout.write(`${line}\n`);
};

const segmenter = new Intl.Segmenter();
const visibleLength = (text: string): number => Array.from(segmenter.segment(text)).length;

/** Prints a magenta box with a centred title and optional left-aligned lines. */
export const banner = (title: string, lines: readonly string[] = []): void => {
  const { box } = theme.symbols;
  const width = Math.max(40, visibleLength(title) + 8, ...lines.map((line) => visibleLength(line) + 4));
  const pad = width - visibleLength(title);
  const centred = `${" ".repeat(Math.floor(pad / 2))}${title}${" ".repeat(Math.ceil(pad / 2))}`;
  const row = (text: string): string => theme.magenta(`${box.v}${text}${box.v}`);
  write();
  write(theme.magenta(`${box.tl}${box.h.repeat(width)}${box.tr}`));
  write(row(theme.bold(centred)));
  for (const line of lines) write(row(`  ${line}${" ".repeat(width - visibleLength(line) - 2)}`));
  write(theme.magenta(`${box.bl}${box.h.repeat(width)}${box.br}`));
};

/** Prints a section header: a blank line, then a cyan diamond and the title. */
export const header = (title: string): void => {
  write();
  write(theme.bold(theme.cyan(`${theme.symbols.header} ${title}`)));
};

export const info = (text: string): void => {
  write(theme.dim(`  ${text}`));
};

export const plain = (text = ""): void => {
  write(text);
};

export const success = (text: string): void => {
  write(theme.green(`${theme.symbols.success} ${text}`));
};

export const failure = (text: string): void => {
  process.stderr.write(`${theme.red(`${theme.symbols.failure} ${text}`)}\n`);
};

export const warning = (text: string): void => {
  write(theme.yellow(`${theme.symbols.warning} ${text}`));
};

export const step = (text: string): void => {
  write(theme.dim(`${theme.symbols.step} ${text}`));
};

/** A build reporter that prints progress as step, success, failure and warning lines. */
export const createReporter = (): { step: typeof step; success: typeof success; failure: typeof failure; warning: typeof warning } => ({
  step,
  success,
  failure,
  warning,
});
