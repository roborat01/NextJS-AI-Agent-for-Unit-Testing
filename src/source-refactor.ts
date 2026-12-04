import type { ChildProcess } from "node:child_process";
import { readBranchCoverage } from "./coverage.js";
import { readProjectFile } from "./project-files.js";
import { projectCommand, runProjectCheck } from "./project-run.js";
import { saveTestDraft, StaleTestError, type TestDraft } from "./test-draft.js";

type Command = ReturnType<typeof projectCommand>;
type Check = Awaited<ReturnType<typeof runProjectCheck>>;

export async function validateSourceRefactor(
  root: string, draft: TestDraft, commands: Command[], sources: ReadonlySet<string>,
  collectCoverage: boolean, onChild: (child: ChildProcess | undefined) => void, signal: AbortSignal,
) {
  const original = draft.original;
  if (original === undefined || await readProjectFile(root, draft.path) !== original) throw new StaleTestError("source");
  const runChecks = async () => {
    const results: Check[] = [];
    for (const command of commands) {
      signal.throwIfAborted();
      const result = await runProjectCheck(root, command, onChild);
      results.push(result);
      if (!result.passed) break;
    }
    return results;
  };
  const baselineStart = Date.now();
  const before = await runChecks();
  if (before.some(({ passed }) => !passed)) return { status: "baseline-failed", before, after: [] };
  const coverageSnapshot = async (notBefore: number) => {
    if (!collectCoverage) return;
    const report = await readBranchCoverage(root, sources, notBefore);
    const file = report?.files.find(({ path }) => path === draft.path);
    if (file?.total) return { covered: file.covered, total: file.total };
  };
  const coverageBefore = await coverageSnapshot(baselineStart);
  signal.throwIfAborted();
  await saveTestDraft(root, draft);
  let after: Check[] = [];
  let coverageAfter;
  try {
    const validationStart = Date.now();
    after = await runChecks();
    coverageAfter = await coverageSnapshot(validationStart);
    signal.throwIfAborted();
    if (after.every(({ passed }) => passed)) {
      // An editor or a project script may have changed the file while checks ran.
      if (await readProjectFile(root, draft.path) !== draft.content) {
        return { status: "file-changed", before, after, coverageBefore, coverageAfter };
      }
      return { status: "applied", before, after, coverageBefore, coverageAfter };
    }
  } catch (error) {
    after.push({ command: "Validation", passed: false, output: error instanceof Error ? error.message : String(error) });
  }

  try {
    if (await readProjectFile(root, draft.path) !== original) {
      await saveTestDraft(root, { ...draft, content: original, original: draft.content });
    }
    return { status: "rolled-back", before, after, coverageBefore, coverageAfter };
  } catch (error) {
    return {
      status: "rollback-failed", before, after, coverageBefore, coverageAfter,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
