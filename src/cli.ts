#!/usr/bin/env node
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { openProject } from "./project.js";
import { formatScan, scanProject } from "./scan.js";

const usage = [
  "Usage: next-test scan [--project <folder>] [--json]",
  "       next-test dashboard [--project <folder>] [--no-open]",
  "       next-test draft-unit <source-file> [--project <folder>]",
].join("\n");

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      json: { type: "boolean" },
      "no-open": { type: "boolean" },
      project: { type: "string" },
    },
  });

  if (values.help || positionals.length === 0) {
    console.log(usage);
    return;
  }

  const [command, sourcePath] = positionals;
  const folder = values.project ?? process.cwd();
  if (command === "dashboard" && positionals.length === 1 && !values.json) {
    const { root } = await openProject(folder);
    const { startDashboard } = await import("./dashboard.js");
    await startDashboard(root, !values["no-open"]);
    return;
  }

  if (command === "scan" && positionals.length === 1 && !values["no-open"]) {
    const { root, manifest } = await openProject(folder);
    const scan = await scanProject(root, manifest);
    console.log(values.json ? JSON.stringify(scan, null, 2) : formatScan(scan));
    return;
  }

  if (command !== "draft-unit" || !sourcePath || positionals.length !== 2 || values.json || values["no-open"]) {
    throw new Error(usage);
  }

  if (!/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(sourcePath)) {
    throw new Error("Select a JavaScript or TypeScript source file.");
  }

  const { root: project } = await openProject(folder);

  const file = await realpath(resolve(project, sourcePath));
  const relativePath = relative(project, file);
  if (relativePath === ".." || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath)) {
    throw new Error("Select a source file inside the Next.js project.");
  }

  const source = await readFile(file, "utf8");
  const { draftUnitTest } = await import("./copilot.js");
  console.log(await draftUnitTest(relativePath.split(sep).join("/"), source));
}

main().catch((error: unknown) => {
  console.error(`next-test: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
