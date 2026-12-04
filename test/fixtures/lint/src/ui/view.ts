import { execa } from "execa";

// eslint-disable-next-line
export const render = (): string => {
  void execa("ls", [], { shell: true });
  return "x";
};
