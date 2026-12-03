import { randomUUID } from "node:crypto";
import { link, open, unlink } from "node:fs/promises";
import { posix, join } from "node:path";
import { resolveProjectPath } from "./project-files.js";

export interface UnitDraft {
  id: string;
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

export async function saveUnitDraft(root: string, draft: UnitDraft): Promise<void> {
  const dir = await resolveProjectPath(root, posix.dirname(draft.path));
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
