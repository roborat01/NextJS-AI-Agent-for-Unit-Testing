import { readFile, realpath } from "node:fs/promises";
import { resolve } from "node:path";

export interface ProjectManifest {
  name?: string;
  packageManager?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  jest?: unknown;
}

export async function openProject(folder: string) {
  const root = await realpath(folder);
  const manifest: ProjectManifest = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
  if (!manifest?.dependencies?.next && !manifest?.devDependencies?.next) {
    throw new Error("The selected project must declare Next.js in package.json.");
  }

  return { root, manifest };
}
