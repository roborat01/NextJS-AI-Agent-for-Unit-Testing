import { posix } from "node:path";
import { readBranchCoverage } from "./coverage.js";

export async function unitCandidates(root: string, sources: ReadonlySet<string>, files: ReadonlyMap<string, string>) {
  const report = await readBranchCoverage(root, sources);
  const coverage = new Map(report?.files.map((file) => [file.path, file]));
  const stems = new Set<string>();
  for (const [path, type] of files) {
    if (type === "e2e") continue;
    const { dir, name } = posix.parse(path);
    const stem = name.replace(/(?:\.unit)?(?:\.generated(?:-\d+)?)?\.(?:test|spec)$/i, "");
    const nearby = posix.basename(dir) === "__tests__" ? posix.dirname(dir) : dir;
    stems.add(posix.join(nearby, stem));
  }

  const candidates = [];
  for (const path of sources) {
    const file = coverage.get(path);
    const uncovered = file ? file.total - file.covered : 0;
    const { dir, name } = posix.parse(path);
    if (!uncovered && (stems.has(posix.join(dir, name)) || (file && file.total > 0))) continue;
    candidates.push({
      path,
      uncovered,
      hasBranchLines: Boolean(file?.lines.length),
      utility: /(?:^|\/)(?:lib|utils?|helpers?|domain|services?)\//i.test(path),
    });
  }
  return candidates.sort((a, b) => b.uncovered - a.uncovered || Number(b.utility) - Number(a.utility) || a.path.localeCompare(b.path));
}
