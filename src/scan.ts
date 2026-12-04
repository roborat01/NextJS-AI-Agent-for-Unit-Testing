import { readFile, readdir } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import type { ProjectManifest } from "./project.js";

type TestType = "unit" | "e2e";
type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

const runners = [
  { id: "vitest", label: "Vitest", dependency: "vitest", type: "unit", script: /^vitest(?:\s|$)/ },
  { id: "jest", label: "Jest", dependency: "jest", type: "unit", script: /^jest(?:\s|$)/ },
  { id: "playwright", label: "Playwright", dependency: "@playwright/test", type: "e2e", script: /^playwright\s+test(?:\s|$)/ },
  { id: "cypress", label: "Cypress", dependency: "cypress", type: "e2e", script: /^cypress\s+(?:run|open)(?!.*\s--component(?:\s|$))(?:\s|$)/ },
] as const;

const lockfiles: Record<string, PackageManager> = {
  "package-lock.json": "npm",
  "npm-shrinkwrap.json": "npm",
  "pnpm-lock.yaml": "pnpm",
  "yarn.lock": "yarn",
  "bun.lock": "bun",
  "bun.lockb": "bun",
};

const installDev: Record<PackageManager, string> = {
  npm: "npm install -D",
  pnpm: "pnpm add -D",
  yarn: "yarn add -D",
  bun: "bun add -d",
};

const execPlaywright: Record<PackageManager, string> = {
  npm: "npx playwright",
  pnpm: "pnpm exec playwright",
  yarn: "yarn playwright",
  bun: "bunx playwright",
};

export function installTestDependency(manager: PackageManager, dependency: string) {
  return `${installDev[manager]} ${dependency}`;
}

export function installPlaywrightBrowsers(manager: PackageManager) {
  return `${execPlaywright[manager]} install`;
}

const environmentPrefix = /^(?:cross-env\s+)?(?:\w+=\S+\s+)+/;
const launcherPrefix = /^(?:(?:npm|pnpm|bun|yarn)\s+exec|yarn\s+dlx|pnpm\s+dlx|npx|bunx|pnpm|yarn)\s+(?:--\s+)?/;

function runnerCommand(command: string) {
  return command.trim().replace(environmentPrefix, "").replace(launcherPrefix, "");
}

function findCoverageScripts(scripts: ProjectManifest["scripts"] = {}) {
  const modes: Record<string, "configured" | "append"> = Object.create(null);
  for (const [name, command] of Object.entries(scripts)) {
    const direct = command.trim().replace(environmentPrefix, "");
    const run = direct.replace(launcherPrefix, "");
    if (!/^(vitest|jest)(?:\s|$)/.test(run) || /[;&|\r\n<>]/.test(direct)) continue;
    if (/(?:^|\s)--coverage(?:\.enabled)?(?:=true)?(?=\s|$)/.test(run)) {
      modes[name] = "configured";
    } else if (run === direct && !/(?:^|\s)--(?:no-)?coverage(?:[.=\s]|$)|(?:^|\s)--(?:\s|$)/.test(run) &&
        !/^vitest\s+(?:list|init|related|bench)(?:\s|$)/.test(run)) {
      modes[name] = "append";
    }
  }
  return modes;
}

function declaredManager(manifest: ProjectManifest): PackageManager | undefined {
  const name = manifest.packageManager?.split("@")[0];
  return name && Object.hasOwn(installDev, name) ? name as PackageManager : undefined;
}

async function findPackageManager(root: string, manifest: ProjectManifest, names: string[]) {
  let folder = root;

  while (true) {
    const declared = declaredManager(manifest);
    if (declared) {
      return { name: declared, source: relative(root, join(folder, "package.json")) };
    }

    const found = names.filter((name) => Object.hasOwn(lockfiles, name));
    const managers = [...new Set(found.map((name) => lockfiles[name]))];
    if (managers.length > 0) {
      return {
        name: managers.length === 1 ? managers[0] : undefined,
        source: found.map((name) => relative(root, join(folder, name))).join(", "),
      };
    }

    const parent = dirname(folder);
    if (parent === folder) {
      return { name: "npm" as const, source: "default" };
    }
    folder = parent;
    names = await readdir(folder);
    manifest = names.includes("package.json")
      ? JSON.parse(await readFile(join(folder, "package.json"), "utf8"))
      : {};
  }
}

function getRunnerEvidence(runner: (typeof runners)[number], manifest: ProjectManifest, files: string[]) {
  const configured = files.filter((file) => new RegExp(`^${runner.id}\\.config\\.[cm]?[jt]s$`).test(file));
  if (runner.id === "jest" && manifest.jest && typeof manifest.jest === "object") {
    configured.push("package.json (jest)");
  }

  const scripts = Object.entries(manifest.scripts ?? {})
    .filter(([, command]) => command.split(/&&|\|\||;/).some((part) =>
      runner.script.test(runnerCommand(part)),
    ))
    .map(([name]) => name);
  const declared = Boolean(manifest.dependencies?.[runner.dependency] ?? manifest.devDependencies?.[runner.dependency]);
  if (runner.id === "vitest" && (declared || scripts.length > 0) && configured.length === 0) {
    configured.push(...files.filter((file) => /^vite\.config\.[cm]?[jt]s$/.test(file)));
  }

  return {
    id: runner.id, label: runner.label, type: runner.type,
    dependency: runner.dependency, declared, configs: configured, scripts,
  };
}

const guides = {
  unit: "https://nextjs.org/docs/app/guides/testing/vitest",
  e2e: "https://nextjs.org/docs/app/guides/testing/playwright",
};

function describeSetup(
  type: TestType,
  evidence: ReturnType<typeof getRunnerEvidence>[],
  manifest: ProjectManifest,
  manager: PackageManager | undefined,
) {
  const detected = evidence.filter((runner) =>
    runner.type === type && (runner.declared || runner.configs.length > 0 || runner.scripts.length > 0),
  );
  const scripts = [...new Set(detected.flatMap((runner) => runner.scripts))];
  const otherScripts = new Set(evidence.filter((runner) => runner.type !== type).flatMap((runner) => runner.scripts));
  const customScripts = Object.keys(manifest.scripts ?? {}).filter((name) => {
    const pattern = type === "unit" ? /(?:^|[:-])unit(?:$|[:-])/ : /(?:^|[:-])e2e(?:$|[:-])/;
    return pattern.test(name) && !scripts.includes(name) && !otherScripts.has(name);
  });
  const guidance: string[] = [];
  const defaultScript = `test:${type}`;
  const scriptExample = (command: string) => `Add "${defaultScript}": "${command}" to package.json scripts.`;

  if (detected.length === 0 && customScripts.length === 0) {
    if (type === "unit") {
      if (manager) guidance.push(installTestDependency(manager, "vitest@4"));
      guidance.push(scriptExample("vitest run"));
      guidance.push(`For React components, see the React Testing Library setup and Node.js requirements at ${guides.unit}`);
    } else {
      if (manager) guidance.push(installTestDependency(manager, "@playwright/test"), `${installPlaywrightBrowsers(manager)} chromium`);
      guidance.push(scriptExample("playwright test"));
      guidance.push(`Configure the Playwright baseURL and webServer for your Next.js app. See ${guides.e2e}`);
    }
    return { status: "missing", runners: detected, scripts, customScripts, guidance } as const;
  }

  const [runner] = detected;
  if (scripts.some((name) => otherScripts.has(name))) {
    guidance.push("Review the shared script. It invokes both unit and E2E runners.");
  } else if (detected.length > 1 || scripts.length + customScripts.length > 1) {
    guidance.push("Choose the runner and script you want to use from the detected setup.");
  } else if (customScripts.length > 0) {
    guidance.push("Review the custom script and confirm which runner it uses.");
  } else if (runner && scripts.length === 0) {
    const commands = { vitest: "vitest run", jest: "jest", playwright: "playwright test", cypress: "cypress run" };
    guidance.push(scriptExample(commands[runner.id]));
  }
  if (runner && detected.length === 1 && !runner.declared) {
    guidance.push(`Confirm ${runner.dependency} is provided by your workspace or declare it in this app.`);
  }

  return {
    status: guidance.length === 0 ? "ready" : "review",
    runners: detected, scripts, customScripts, guidance,
  } as const;
}

export async function scanProject(root: string, manifest: ProjectManifest) {
  const entries = await readdir(root, { withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  const packageManager = await findPackageManager(root, manifest, files);
  const evidence = runners.map((runner) => getRunnerEvidence(runner, manifest, files));
  return {
    name: manifest.name ?? root,
    packageManager,
    unit: describeSetup("unit", evidence, manifest, packageManager.name),
    e2e: describeSetup("e2e", evidence, manifest, packageManager.name),
    coverageScripts: findCoverageScripts(manifest.scripts),
  };
}

export function formatScan(scan: Awaited<ReturnType<typeof scanProject>>): string {
  const lines = [
    `Project: ${scan.name}`,
    scan.packageManager.name
      ? `Package manager: ${scan.packageManager.name} (${scan.packageManager.source})`
      : `Package manager: Review conflicting lockfiles (${scan.packageManager.source})`,
  ];

  for (const [label, setup] of [["Unit tests", scan.unit], ["E2E tests", scan.e2e]] as const) {
    lines.push("", `${label} — ${setup.status.toUpperCase()}`);
    for (const runner of setup.runners) {
      const evidence = [
        ...(runner.declared ? [`declared dependency ${runner.dependency}`] : []),
        ...runner.configs,
        ...runner.scripts.map((name) => `script ${name}`),
      ];
      lines.push(`  ${runner.label}: ${evidence.join(", ")}`);
    }
    for (const name of setup.customScripts) lines.push(`  Custom script: ${name}`);
    for (const step of setup.guidance) lines.push(`  ${step}`);
  }

  return lines.join("\n");
}
