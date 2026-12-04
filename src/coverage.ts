import { stat } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { readProjectFile, resolveProjectPath } from "./project-files.js";

type FileCoverage = { path: string; covered: number; total: number; lines: number[] };
type CoverageReport = { report: string; files: FileCoverage[]; covered: number; total: number };
type IstanbulFile = {
  path?: string;
  b?: Record<string, number[]>;
  branchMap?: Record<string, { locations?: { start?: { line?: number } }[]; line?: number }>;
};

function istanbulFiles(content: string): FileCoverage[] {
  return Object.entries(JSON.parse(content) as Record<string, IstanbulFile>).map(([path, entry]) => {
    let covered = 0;
    let total = 0;
    const lines = new Set<number>();
    for (const [id, counts] of Object.entries(entry.b ?? {})) {
      for (const [index, hits] of counts.entries()) {
        if (!Number.isFinite(hits) || hits < 0) continue;
        total++;
        if (hits > 0) {
          covered++;
        } else {
          const branch = entry.branchMap?.[id];
          const line = branch?.locations?.[index]?.start?.line ?? branch?.line;
          if (line && Number.isSafeInteger(line) && line > 0) lines.add(line);
        }
      }
    }
    return { path: entry.path ?? path, covered, total, lines: [...lines] };
  });
}

function lcovFiles(content: string): FileCoverage[] {
  const files: FileCoverage[] = [];
  for (const record of content.split(/^end_of_record\r?$/m)) {
    const path = /^SF:(.+)\r?$/m.exec(record)?.[1];
    if (!path) continue;
    let covered = 0;
    let total = 0;
    const lines = new Set<number>();
    for (const match of record.matchAll(/^BRDA:(\d+),[^,\r\n]+,[^,\r\n]+,(\d+|-)\r?$/gm)) {
      total++;
      if (Number(match[2]) > 0) covered++;
      else lines.add(Number(match[1]));
    }
    files.push({ path, covered, total, lines: [...lines] });
  }
  return files;
}

export async function readBranchCoverage(root: string, sources: ReadonlySet<string>, notBefore = 0): Promise<CoverageReport | undefined> {
  const candidates = [
    ["coverage/coverage-final.json", istanbulFiles],
    ["coverage/lcov.info", lcovFiles],
  ] as const;
  const withTimes = await Promise.all(candidates.map(async ([report, parse]) => {
    const modified = await resolveProjectPath(root, report).then((path) => stat(path)).then(({ mtimeMs }) => mtimeMs).catch(() => -1);
    return { report, parse, modified };
  }));
  for (const { report, parse, modified } of withTimes.sort((left, right) => right.modified - left.modified)) {
    if (modified < notBefore) continue;
    try {
      const content = await readProjectFile(root, report, 8 * 1024 * 1024);
      const byPath = new Map<string, FileCoverage>();
      for (const file of parse(content)) {
        const path = relative(root, resolve(root, file.path)).replaceAll("\\", "/");
        if (isAbsolute(path) || !sources.has(path)) continue;
        byPath.set(path, { ...file, path, lines: file.lines.sort((a, b) => a - b) });
      }
      const files = [...byPath.values()].sort((a, b) => (b.total - b.covered) - (a.total - a.covered) || a.path.localeCompare(b.path));
      if (files.length) return {
        report, files,
        covered: files.reduce((sum, file) => sum + file.covered, 0),
        total: files.reduce((sum, file) => sum + file.total, 0),
      };
    } catch {
      // A missing or unreadable report may have an available alternative.
    }
  }
}
