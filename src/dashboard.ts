import { execFile, spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { posix } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { openProject } from "./project.js";
import { scanProject } from "./scan.js";
import { listProjectFiles, readProjectFile } from "./project-files.js";
import { projectOverview } from "./project-overview.js";
import { discoverRoutes, e2eTestPath, normalizeTestDirectory, suggestE2eDirectory } from "./e2e-project.js";
import { saveTestDraft, StaleTestError, unitTestPath, type TestDraft } from "./test-draft.js";

const host = "127.0.0.1";
const assets = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/docs": ["docs.html", "text/html; charset=utf-8"],
  "/docs.js": ["docs.js", "text/javascript; charset=utf-8"],
  "/docs.css": ["docs.css", "text/css; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/theme.js": ["theme.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
} as const;

function sendJson(response: ServerResponse, status: number, data: unknown) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(data));
}

async function readSelection(request: IncomingMessage): Promise<Record<string, unknown> | null> {
  let body = "";
  request.setEncoding("utf8");
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 8192) throw new Error("The request is too long.");
  }
  try {
    const data = JSON.parse(body);
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

function stopProcess(child: ChildProcess) {
  if (!child.pid) return;
  if (process.platform === "win32") {
    execFile("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"], (error) => {
      if (error) child.kill();
    });
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") child.kill();
    }
  }
}

export async function startDashboard(root: string, openBrowser: boolean) {
  const token = randomBytes(32).toString("hex");
  let origin = "";
  let active: ChildProcess | undefined;
  let knownFiles = new Map<string, string>();
  let knownSources = new Set<string>();
  let routes = new Map<string, string>();
  let draft: TestDraft | undefined;
  let draftBusy = false;

  async function handle(request: IncomingMessage, response: ServerResponse) {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    if (`http://${request.headers.host}` !== origin ||
        (request.headers.origin && request.headers.origin !== origin)) {
      sendJson(response, 403, { error: "This dashboard is available from its local address." });
      return;
    }

    const url = new URL(origin + request.url);
    if (request.method === "GET" && Object.hasOwn(assets, url.pathname)) {
      const [file, contentType] = assets[url.pathname as keyof typeof assets];
      let content = await readFile(new URL(`../dashboard/${file}`, import.meta.url), "utf8");
      if (file === "docs.html") {
        const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
        content = content.replaceAll("PACKAGE_VERSION", typeof version === "string" && /^[\w.+-]+$/.test(version) ? version : "VERSION");
      }
      response.writeHead(200, { "Content-Type": contentType });
      response.end(content);
      return;
    }
    if (request.headers.authorization !== `Bearer ${token}`) {
      sendJson(response, 401, { error: "Open the dashboard URL printed by next-test." });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/copilot-status") {
      const status = await import("./copilot.js")
        .then(({ getCopilotSignIn }) => getCopilotSignIn())
        .catch(() => "unavailable");
      sendJson(response, 200, { status });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/project") {
      const { manifest } = await openProject(root);
      const [scan, inventory] = await Promise.all([scanProject(root, manifest), listProjectFiles(root)]);
      const pages = discoverRoutes(inventory.sources);
      const { files, overview } = await projectOverview(root, manifest, scan, inventory, new Set(pages.map((page) => page.path)).size);
      knownFiles = new Map(files.map((file) => [file.path, file.type]));
      knownSources = new Set(inventory.sources);
      routes = new Map(pages.map((route) => [route.source, route.path]));
      const playwright = scan.e2e.runners.find((runner) => runner.id === "playwright");
      const e2eDirectory = await suggestE2eDirectory(root, playwright?.configs ?? []);
      sendJson(response, 200, { scan, files, sources: inventory.sources, pages, e2eDirectory, overview });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/file") {
      const path = url.searchParams.get("path") ?? "";
      if (!knownFiles.has(path)) {
        sendJson(response, 404, { error: "Select a discovered test file." });
        return;
      }
      sendJson(response, 200, { source: await readProjectFile(root, path) });
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/unit-draft") {
      const input = await readSelection(request);
      const path = input?.source;
      const runner = input?.runner;
      const context = input?.context;
      if (typeof path !== "string" || !knownSources.has(path) ||
          (runner !== "vitest" && runner !== "jest")) {
        sendJson(response, 400, { error: "Select a scanned source file and a unit test runner." });
        return;
      }
      if (context !== undefined && (typeof context !== "string" || !knownFiles.has(context) ||
          knownFiles.get(context) === "e2e" || posix.dirname(context) !== posix.dirname(path))) {
        sendJson(response, 400, { error: "Choose a nearby unit test as the optional example." });
        return;
      }
      if (draftBusy) {
        sendJson(response, 409, { error: "A draft operation is already in progress." });
        return;
      }
      draftBusy = true;
      try {
        const { manifest } = await openProject(root);
        const scan = await scanProject(root, manifest);
        if (!scan.unit.runners.some((candidate) => candidate.id === runner)) {
          sendJson(response, 409, { error: "The selected runner is no longer detected. Scan the project again." });
          return;
        }
        const target = unitTestPath(path, new Set([...knownFiles.keys(), ...knownSources]));
        const [source, example] = await Promise.all([
          readProjectFile(root, path),
          context === undefined ? undefined : readProjectFile(root, context),
        ]);
        const { draftUnitTest } = await import("./copilot.js");
        const code = await draftUnitTest(path, source, {
          runner,
          target,
          example: context !== undefined && example !== undefined ? { path: context, source: example } : undefined,
        });
        draft = { id: randomUUID(), type: "unit", path: target, content: code + "\n" };
        sendJson(response, 201, draft);
      } finally {
        draftBusy = false;
      }
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/e2e-draft") {
      const input = await readSelection(request);
      const route = typeof input?.route === "string" ? input.route.trim() : "";
      const flow = typeof input?.flow === "string" ? input.flow.trim() : "";
      const outcome = typeof input?.outcome === "string" ? input.outcome.trim() : "";
      const directory = typeof input?.directory === "string" ? normalizeTestDirectory(input.directory) : undefined;
      const page = input?.page;
      if (!route.startsWith("/") || route.startsWith("//") || /[\s\\[\]]/.test(route) || route.length > 500 ||
          !flow || flow.length > 1500 || !outcome || outcome.length > 1000 || !directory) {
        sendJson(response, 400, { error: "Provide a concrete app route, a project-relative test folder, a user flow, and an expected outcome." });
        return;
      }
      if (page !== undefined && (typeof page !== "string" || !routes.has(page))) {
        sendJson(response, 400, { error: "Choose a discovered page for optional route context." });
        return;
      }
      if (draftBusy) {
        sendJson(response, 409, { error: "A draft operation is already in progress." });
        return;
      }
      draftBusy = true;
      try {
        const { manifest } = await openProject(root);
        const scan = await scanProject(root, manifest);
        if (!scan.e2e.runners.some((runner) => runner.id === "playwright")) {
          sendJson(response, 409, { error: "Set up Playwright in the project, then scan again." });
          return;
        }
        const target = e2eTestPath(directory, typeof page === "string" ? routes.get(page) ?? route : route, knownFiles.keys());
        const pageContext = typeof page === "string" ? { path: page, source: await readProjectFile(root, page) } : undefined;
        const { draftE2eTest } = await import("./copilot.js");
        const code = await draftE2eTest({ route, flow, outcome, target, page: pageContext });
        draft = { id: randomUUID(), type: "e2e", path: target, content: code + "\n" };
        sendJson(response, 201, draft);
      } finally {
        draftBusy = false;
      }
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/review-draft") {
      const input = await readSelection(request);
      const path = input?.path;
      const instructions = typeof input?.instructions === "string" ? input.instructions.trim() : "";
      if (typeof path !== "string" || !knownFiles.has(path) || instructions.length > 1500) {
        sendJson(response, 400, { error: "Select a discovered test file and enter up to 1,500 characters of instructions." });
        return;
      }
      if (draftBusy) {
        sendJson(response, 409, { error: "A draft operation is already in progress." });
        return;
      }
      draftBusy = true;
      try {
        const original = await readProjectFile(root, path);
        const { reviewExistingTest } = await import("./copilot.js");
        const code = await reviewExistingTest(path, original, instructions || "Improve clarity and maintainability.");
        if (code.replaceAll("\r\n", "\n").trim() === original.replaceAll("\r\n", "\n").trim()) {
          draft = undefined;
          sendJson(response, 200, { unchanged: true });
          return;
        }
        const newline = original.includes("\r\n") ? "\r\n" : "\n";
        const content = code.replace(/\r?\n/g, newline) + (original.endsWith("\n") ? newline : "");
        draft = { id: randomUUID(), type: "review", path, content, original };
        sendJson(response, 201, draft);
      } finally {
        draftBusy = false;
      }
      return;
    }
    if (request.method === "POST" && ["/api/unit-draft/save", "/api/e2e-draft/save", "/api/review-draft/save"].includes(url.pathname)) {
      const input = await readSelection(request);
      if (draftBusy || !draft || input?.id !== draft.id || url.pathname !== `/api/${draft.type}-draft/save`) {
        sendJson(response, 409, { error: "This draft is no longer available. Generate a new draft." });
        return;
      }
      draftBusy = true;
      try {
        await saveTestDraft(root, draft);
        const path = draft.path;
        if (draft.type !== "review") knownFiles.set(path, draft.type);
        draft = undefined;
        sendJson(response, 201, { path });
      } catch (error) {
        if (error instanceof StaleTestError) {
          sendJson(response, 409, { error: error.message });
          return;
        }
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        sendJson(response, 409, { error: "A file already uses this path. Scan again and generate a new draft." });
      } finally {
        draftBusy = false;
      }
      return;
    }
    if (request.method !== "POST" || url.pathname !== "/api/run") {
      sendJson(response, 404, { error: "Route not found." });
      return;
    }

    const selection = await readSelection(request);
    const type = selection?.type;
    const script = selection?.script;
    const coverage = selection?.coverage === true;
    if ((type !== "unit" && type !== "e2e") ||
        typeof script !== "string" || !/^[a-z\d][\w.:-]*$/i.test(script)) {
      sendJson(response, 400, { error: "Choose a test script from the dashboard." });
      return;
    }

    const { manifest } = await openProject(root);
    const scan = await scanProject(root, manifest);
    const manager = scan.packageManager.name;
    const setup = scan[type];
    if (!manager || ![...setup.scripts, ...setup.customScripts].includes(script)) {
      sendJson(response, 409, { error: "Refresh the project and select an available test script and package manager." });
      return;
    }
    const coverageMode = coverage && type === "unit" ? scan.coverageScripts[script] : undefined;
    if (coverage && !coverageMode) {
      sendJson(response, 409, { error: "Select a Jest or Vitest script that supports coverage." });
      return;
    }
    if (response.destroyed) return;
    if (active) {
      sendJson(response, 409, { error: "A test run is already in progress." });
      return;
    }

    const args = ["run", script];
    if (coverageMode === "append") {
      if (manager === "npm") args.push("--");
      args.push("--coverage");
    }
    const command = [manager, ...args].join(" ");
    const windows = process.platform === "win32";
    const options: SpawnOptions = {
      cwd: root,
      detached: !windows,
      windowsHide: true,
      env: { ...process.env, CI: "true" },
      stdio: ["ignore", "pipe", "pipe"],
    };
    // Windows npm and pnpm launchers can be .cmd files. Interpolation uses only validated names.
    const child = windows
      ? spawn(command, { ...options, shell: true })
      : spawn(manager, args, options);
    active = child;
    response.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8" });
    const event = (data: object) => !response.destroyed && response.write(JSON.stringify(data) + "\n");
    event({ type: "start", command });

    const stdout = child.stdout!;
    const stderr = child.stderr!;
    for (const stream of [stdout, stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", (text: string) => {
        if (!response.destroyed && !event({ type: "output", text: stripVTControlCharacters(text) })) {
          stdout.pause();
          stderr.pause();
        }
      });
    }
    const resumeOutput = () => { stdout.resume(); stderr.resume(); };
    response.on("drain", resumeOutput);
    response.once("close", () => {
      // Also drain pipes after disconnect so the child can exit and release the run slot.
      if (!response.writableEnded) stopProcess(child);
      resumeOutput();
    });
    child.once("error", (error) => event({ type: "error", message: error.message }));
    child.once("close", (code, signal) => {
      active = undefined;
      event({ type: "finish", code, signal });
      response.end();
    });
  }

  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      if (response.destroyed) return;
      if (response.headersSent) {
        response.destroy();
      } else {
        sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) });
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not start the dashboard.");
  origin = `http://${host}:${address.port}`;
  const url = `${origin}/#${token}`;
  console.log(`Dashboard: ${url}`);
  console.log("Press Ctrl+C to stop.");

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      if (active) stopProcess(active);
      server.closeAllConnections();
      server.close();
    });
  }
  if (openBrowser) {
    const [program, ...args] = process.platform === "win32"
      ? ["rundll32.exe", "url.dll,FileProtocolHandler", url]
      : [process.platform === "darwin" ? "open" : "xdg-open", url];
    const browser = spawn(program, args, { stdio: "ignore", detached: true, windowsHide: true });
    browser.once("error", () => console.error("Open the printed dashboard URL in your browser."));
    browser.unref();
  }
}
