#!/usr/bin/env node
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";

const usage = "Usage: next-test draft-unit <source-file> [--project <folder>]";

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      project: { type: "string" },
    },
  });

  if (values.help || positionals.length === 0) {
    console.log(usage);
    return;
  }

  const [command, sourcePath] = positionals;
  if (command !== "draft-unit" || !sourcePath || positionals.length !== 2) {
    throw new Error(usage);
  }

  if (!/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(sourcePath)) {
    throw new Error("Select a JavaScript or TypeScript source file.");
  }

  const project = await realpath(values.project ?? process.cwd());
  const manifest = JSON.parse(await readFile(resolve(project, "package.json"), "utf8"));
  if (!manifest.dependencies?.next && !manifest.devDependencies?.next) {
    throw new Error("The selected project must declare Next.js in package.json.");
  }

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
