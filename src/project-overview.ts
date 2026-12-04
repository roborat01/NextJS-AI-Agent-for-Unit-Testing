import { stat } from "node:fs/promises";
import type { ProjectManifest } from "./project.js";
import { listProjectFiles, readProjectFile, resolveProjectPath } from "./project-files.js";
import { installPlaywrightBrowsers, installTestDependency, type scanProject } from "./scan.js";

type Scan = Awaited<ReturnType<typeof scanProject>>;
type Inventory = Awaited<ReturnType<typeof listProjectFiles>>;
type Status = "ready" | "missing" | "review";
type Scope = "unit" | "e2e";
type Check = { scope: Scope; label: string; status: Status; details: string[]; steps?: string[] };

function testChecks(scope: Scope, scan: Scan, count: number, other: number): Check[] {
  const label = scope === "unit" ? "Unit" : "E2E";
  const setup = scan[scope];
  const manager = scan.packageManager.name;
  const declared = setup.runners.filter((runner) => runner.declared).map((runner) => runner.dependency);
  const configs = [...new Set(setup.runners.flatMap((runner) => runner.configs))];
  const scripts = [...setup.scripts, ...setup.customScripts];
  const defaultRunner = scope === "unit" ? "vitest" : "playwright";
  const [runner] = setup.runners;
  const needsRunner = !runner && !scripts.length;
  const dependency = needsRunner ? scope === "unit" ? "vitest@4" : "@playwright/test" : runner?.dependency;
  const install = manager && dependency ? `From the app folder, run ${installTestDependency(manager, dependency)}.`
    : "Confirm your package manager in package.json, then scan again for an install command.";
  const containsCustomScripts = setup.customScripts.length > 0;
  const configSteps = containsCustomScripts
    ? ["Check the test script in package.json for a config path or runner options."]
    : (setup.runners.length ? setup.runners.map(({ id }) => id) : [defaultRunner]).map((id) => {
      const instruction = {
        vitest: "For React component tests, set up Vitest with React Testing Library. Simple utility tests can use Vitest defaults.",
        jest: "For Next.js component tests, configure Jest with next/jest and a DOM test environment.",
        playwright: "Create playwright.config.ts with a testDir and baseURL. Use webServer if Playwright should start the app.",
        cypress: "Set the E2E baseUrl in cypress.config.ts and make sure the app is running.",
      }[id];
      return `${instruction} See https://nextjs.org/docs/app/guides/testing/${id}`;
    });
  const scriptSteps = setup.guidance.filter((step) => !step.startsWith("Confirm ") &&
    (scripts.length > 0 || step.startsWith("Add ")));
  return [
    {
      scope,
      label: `${label} runner dependencies`,
      status: declared.length ? "ready" : setup.runners.length || scripts.length ? "review" : "missing",
      details: declared.length ? [`Declared in package.json · ${declared.join(", ")}`]
        : runner ? ["No detected runner is declared in this app's package.json."]
        : scripts.length ? ["The custom script's runner could not be identified."]
        : [`No ${label.toLowerCase()} test runner detected.`],
      steps: declared.length ? [] : needsRunner ? [install]
        : runner && setup.runners.length === 1
          ? [`Check whether your workspace already provides ${runner.dependency}. If it is missing, follow the install step below.`, install]
          : ["Check the script or config to identify the runner and confirm its dependency is available in the workspace."],
    },
    {
      scope,
      label: `${label} configuration`,
      status: configs.length ? "ready" : "review",
      details: configs.length ? configs : ["No standard config found."],
      steps: configs.length ? [] : configSteps,
    },
    {
      scope,
      label: `${label} test scripts`,
      status: setup.status === "ready" ? "ready" : scripts.length ? "review" : "missing",
      details: scripts.length ? scripts.map((script) => `package.json · ${script}`) : ["No test script found in package.json."],
      steps: setup.status === "ready" ? [] : scriptSteps.length ? scriptSteps
        : scripts.length ? ["Choose the existing script in the test runner below."]
        : ["Add a script under package.json scripts that runs your chosen test runner in one-shot mode."],
    },
    {
      scope,
      label: `${label} test files`,
      status: count ? "ready" : "review",
      details: [count ? `${count} ${count === 1 ? "test file" : "test files"} found.` : other
        ? `No files classified for this suite. Check the ${other} unclassified ${other === 1 ? "test file" : "test files"}.`
        : "No test files found for this suite."],
      steps: count ? [] : [scope === "unit"
        ? "Generate a unit test below or add a test where your Jest or Vitest config looks for tests."
        : "Add a test in your runner's configured test folder, or use the generator below if you use Playwright."],
    },
  ];
}

export async function projectOverview(
  root: string, manifest: ProjectManifest, scan: Scan, inventory: Inventory, pageCount: number,
) {
  const { sources } = inventory;
  const counts = { sources: sources.length, routes: pageCount, components: 0, hooks: 0, endpoints: 0 };
  const files = inventory.files.map((file) => ({ ...file }));
  const unclassified = files.filter((file) => file.type === "other");
  const contentPaths = [...sources, ...unclassified.map((file) => file.path)];
  for (let offset = 0; offset < contentPaths.length; offset += 24) {
    const batch = contentPaths.slice(offset, offset + 24);
    const contents = await Promise.all(batch.map((path) => readProjectFile(root, path).catch(() => "")));
    for (const [index, content] of contents.entries()) {
      const fileIndex = offset + index - sources.length;
      if (fileIndex >= 0) {
        const file = unclassified[fileIndex];
        if (/\b(?:from\s*|require\(\s*)["']@playwright\/test["']/.test(content)) file.type = "e2e";
        else if (/\b(?:from\s*|require\(\s*)["'](?:vitest|@jest\/globals)["']/.test(content)) file.type = "unit";
        continue;
      }
      const path = batch[index].replace(/^src\//, "");
      if (/^pages\/api\//.test(path) || /^app\/(?:[^/]+\/)*route\.[cm]?[jt]s$/.test(path) &&
          !path.split("/").some((segment) => segment.startsWith("_") || segment.startsWith("@"))) counts.endpoints++;
      if (/\b(?:function|const|let|var)\s+use[A-Z][\w$]*/.test(content)) counts.hooks++;
      if (/<\/(?:[A-Za-z][\w.:-]*\s*)?>|<[A-Za-z][\w.:-]*(?:\s[^>]*?)?\/>/.test(content) &&
          (/\.[jt]sx$/i.test(path) || /\b(?:function|const|class)\s+[A-Z][\w$]*/.test(content))) counts.components++;
    }
  }

  const unit = files.filter((file) => file.type === "unit").length;
  const e2e = files.filter((file) => file.type === "e2e").length;
  const other = files.length - unit - e2e;
  const reportPaths = ["coverage/lcov.info", "coverage/coverage-final.json", "coverage/index.html", "coverage/lcov-report/index.html"];
  const reports = await Promise.all(reportPaths.map((path) =>
    resolveProjectPath(root, path).then((resolved) => stat(resolved)).then((info) => info.isFile()).catch(() => false),
  ));
  const report = reportPaths.find((_, index) => reports[index]);
  const checks = [...testChecks("unit", scan, unit, other), ...testChecks("e2e", scan, e2e, other)];
  const serverScripts = ["dev", "start"].filter((script) => Boolean(manifest.scripts?.[script]));
  if (scan.e2e.runners.length) {
    checks.push({
      scope: "e2e",
      label: "E2E app server",
      status: serverScripts.length ? "ready" : "review",
      details: [serverScripts.length ? `App scripts available · ${serverScripts.join(", ")}` : "No dev or start script detected."],
      steps: serverScripts.length ? [] : ["Start the app at the runner's configured base URL, or configure Playwright webServer with your app's start command."],
    });
  }
  if (scan.e2e.status === "missing" || scan.e2e.runners.some((runner) => runner.id === "playwright")) {
    const manager = scan.packageManager.name;
    checks.push({
      scope: "e2e",
      label: "Playwright browsers",
      status: "review",
      details: ["Browser availability is verified when you run the E2E suite."],
      steps: [manager
        ? `If the browsers are missing, install Playwright first, then run ${installPlaywrightBrowsers(manager)} from the app folder.`
        : "After setting up Playwright, use your package manager to run playwright install."],
    });
  }
  checks.push({
    scope: "unit",
    label: "Unit coverage report",
    status: report ? "ready" : "review",
    details: [report ?? "No coverage report found in the standard coverage folder."],
    steps: report ? [] : ["Select a compatible Jest or Vitest script and use Run with coverage. If you configured a custom report folder, check there."],
  });
  const suggestions: string[] = [];
  if (counts.components) suggestions.push("Unit-test component states and interactions.");
  if (counts.hooks) suggestions.push("Unit-test hook state changes and edge cases.");
  if (counts.routes) suggestions.push("Add E2E tests for important page journeys.");
  if (counts.endpoints) suggestions.push("Test API responses, validation, and error cases.");
  if (!suggestions.length && counts.sources) suggestions.push("Start with unit tests for utility functions and their edge cases.");
  return { files, overview: { counts, checks, suggestions } };
}
