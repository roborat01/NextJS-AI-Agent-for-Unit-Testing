import { open, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";

const ignored = new Set(["node_modules", "coverage", "dist", "out", "build", "test-results", "playwright-report"]);
const sourceExtension = /\.(?:[cm]?[jt]s|[jt]sx)$/i;

export async function listTestFiles(root: string) {
  const files: { path: string; type: "unit" | "e2e" | "other" }[] = [];
  const folders = [root];
  while (folders.length > 0) {
    const folder = folders.pop()!;
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const path = join(folder, entry.name);
      if (entry.isDirectory() && !ignored.has(entry.name)) folders.push(path);
      if (!entry.isFile() || !sourceExtension.test(entry.name) || /\.d\.[cm]?ts$/.test(entry.name)) continue;

      const segments = relative(root, path).split(sep);
      const inFolder = (pattern: RegExp) => segments.slice(0, -1).some((name) => pattern.test(name));
      const e2e = inFolder(/^(e2e|end-to-end)$/i) || /\.e2e\./i.test(entry.name);
      const unit = inFolder(/^(unit|__tests__)$/i) || /\.unit\./i.test(entry.name);
      const testName = /\.(test|spec|cy)\./i.test(entry.name);
      if (testName || inFolder(/^__tests__$/)) {
        files.push({ path: segments.join("/"), type: e2e ? "e2e" : unit ? "unit" : "other" });
      }
    }
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

export async function readTestFile(root: string, path: string): Promise<string> {
  const resolved = await realpath(join(root, path));
  const location = relative(root, resolved);
  if (location === ".." || location.startsWith(`..${sep}`) || isAbsolute(location)) {
    throw new Error("The test file is outside the selected project.");
  }
  const file = await open(resolved, "r");
  try {
    const maxBytes = 256 * 1024;
    const { size } = await file.stat();
    if (size > maxBytes) throw new Error("This test file is too large to preview.");
    const buffer = Buffer.alloc(size);
    const { bytesRead } = await file.read(buffer);
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await file.close();
  }
}
