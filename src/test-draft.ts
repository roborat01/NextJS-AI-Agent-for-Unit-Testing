import { randomUUID } from "node:crypto";
import { link, mkdir, open, unlink } from "node:fs/promises";
import { posix, join, relative } from "node:path";
import { resolveProjectPath } from "./project-files.js";

export interface TestDraft {
  id: string;
  type: "unit" | "e2e";
  path: string;
  content: string;
}

export function unitTestPath(source: string, existing: Set<string>): string {
  const { dir, name, ext } = posix.parse(source);
  const prefix = posix.join(dir, name);
  const used = new Set([...existing].map((path) => path.toLowerCase()));
  let target = `${prefix}.test${ext}`;
  for (let attempt = 1; used.has(target.toLowerCase()); attempt++) {
    const infix = attempt === 1 ? "generated" : `generated-${attempt}`;
    target = `${prefix}.${infix}.test${ext}`;
  }
  return target;
}

async function prepareDirectory(root: string, path: string): Promise<string> {
  let dir = root;
  if (path === ".") return dir;
  for (const segment of path.split("/")) {
    const child = join(dir, segment);
    try {
      await mkdir(child);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    dir = await resolveProjectPath(root, relative(root, child));
  }
  return dir;
}

export async function saveTestDraft(root: string, draft: TestDraft): Promise<void> {
  const parent = posix.dirname(draft.path);
  const dir = draft.type === "e2e" ? await prepareDirectory(root, parent) : await resolveProjectPath(root, parent);
  const target = join(dir, posix.basename(draft.path));
  const temporary = join(dir, `.next-test-${randomUUID()}.tmp`);
  const file = await open(temporary, "wx");
  try {
    try {
      await file.writeFile(draft.content);
    } finally {
      await file.close();
    }
    await link(temporary, target);
  } finally {
    await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}
