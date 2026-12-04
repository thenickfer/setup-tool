import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const tempDir = (prefix = "setup-tool-test-"): Promise<string> => mkdtemp(join(tmpdir(), prefix));

export const writeTree = async (root: string, files: Readonly<Record<string, string | Buffer>>): Promise<void> => {
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, ...path.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
};

export const writeModule = async (
  modulesDir: string,
  manifest: Record<string, unknown>,
  files: Readonly<Record<string, string | Buffer>> = {},
): Promise<void> => {
  const id = String(manifest["id"]);
  const base = { label: id, description: `${id} module`, kind: "project" };
  await writeTree(join(modulesDir, id), { "module.json": JSON.stringify({ ...base, ...manifest }) });
  if (Object.keys(files).length > 0) await writeTree(join(modulesDir, id, "files"), files);
};
