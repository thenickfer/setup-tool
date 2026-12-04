export class SetupError extends Error {
  readonly details: readonly string[];

  constructor(message: string, details: readonly string[] = []) {
    super(message);
    this.name = "SetupError";
    this.details = details;
  }
}

export class CommandError extends SetupError {
  readonly nodePath: string;

  constructor(command: string, nodePath: string, reason: string) {
    super(`Command failed in ${nodePath}: ${command}`, [reason, "The target was left unchanged."]);
    this.name = "CommandError";
    this.nodePath = nodePath;
  }
}
