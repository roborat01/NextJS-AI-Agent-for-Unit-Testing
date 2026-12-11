import { spawn, type ChildProcess } from "node:child_process";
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
import type { UnitTestOptions } from "./copilot.js";
import { readBranchCoverage } from "./coverage.js";
import { unitCandidates } from "./unit-candidates.js";
import { projectCommand, startProjectCommand, stopProcess } from "./project-run.js";
import { validateSourceRefactor } from "./source-refactor.js";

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

type Suite = "unit" | "e2e";
type FailedRun = { id: string; output: string; paths: string[] };

function revisedFile(code: string, original: string) {
  const newline = original.includes("\r\n") ? "\r\n" : "\n";
  return code.replace(/\r?\n/g, newline) + (original.endsWith("\n") ? newline : "");
}

function sameText(left: string, right: string) {
  return left.replaceAll("\r\n", "\n").trim() === right.replaceAll("\r\n", "\n").trim();
}
export async function startDashboard(root: string, openBrowser: boolean) {
  const token = randomBytes(32).toString("hex");
  let origin = "";
  let active: ChildProcess | undefined;
  let knownFiles = new Map<string, string>();
  const newlySavedTests = new Map<string, Suite>();
  let knownSources = new Set<string>();
  let routes = new Map<string, string>();
  let draft: TestDraft | undefined;
  const batchDrafts = new Map<string, TestDraft>();
  const batchLimit = 5;
  const unitContexts = new WeakMap<TestDraft, { path: string; source: string; options: UnitTestOptions }>();
  let draftBusy = false;
  let validating = false;
  const shutdown = new AbortController();
  const failedRuns: Partial<Record<Suite, FailedRun>> = {};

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
      // A saved draft has a known suite even when the test uses runner globals.
      for (const file of inventory.files) file.type = newlySavedTests.get(file.path) ?? file.type;
      const { files, overview } = await projectOverview(root, manifest, scan, inventory, new Set(pages.map((page) => page.path)).size);
      const testFiles = files.map((file) => ({ ...file, newlySaved: newlySavedTests.has(file.path) }));
      knownFiles = new Map(testFiles.map((file) => [file.path, file.type]));
      knownSources = new Set(inventory.sources);
      routes = new Map(pages.map((route) => [route.source, route.path]));
      const playwright = scan.e2e.runners.find((runner) => runner.id === "playwright");
      const e2eDirectory = await suggestE2eDirectory(root, playwright?.configs ?? []);
      sendJson(response, 200, { scan, files: testFiles, sources: inventory.sources, pages, e2eDirectory, overview });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/coverage-gaps") {
      const report = await readBranchCoverage(root, knownSources);
      sendJson(response, 200, report ? {
        ...report,
        files: report.files.filter((file) => file.lines.length).slice(0, 200)
          .map((file) => ({ ...file, lines: file.lines.slice(0, 30) })),
      } : null);
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/unit-batch") {
      const candidates = await unitCandidates(root, knownSources, knownFiles);
      const drafts = [...batchDrafts.values()].map((item) => {
        const context = unitContexts.get(item)!;
        return { ...item, source: context.path, runner: context.options.runner, intent: context.options.intent };
      });
      sendJson(response, 200, { candidates, drafts, limit: batchLimit });
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/unit-batch/discard") {
      const input = await readSelection(request);
      if (draftBusy || typeof input?.id !== "string" || !batchDrafts.delete(input.id)) {
        sendJson(response, 409, { error: "This batch draft is no longer available or a draft operation is in progress." });
        return;
      }
      sendJson(response, 200, { discarded: true });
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
      const intent = input?.intent;
      const batch = input?.batch === true;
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
      if (intent !== undefined && (typeof intent !== "string" || intent.length > 1000)) {
        sendJson(response, 400, { error: "Describe the intended behavior in up to 1,000 characters." });
        return;
      }
      if (draftBusy) {
        sendJson(response, 409, { error: "A draft operation is already in progress." });
        return;
      }
      if (batch && (batchDrafts.size >= batchLimit ||
          [...batchDrafts.values()].some((item) => unitContexts.get(item)?.path === path))) {
        sendJson(response, 409, { error: "Review pending drafts before drafting this file again or adding more to the batch." });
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
        const reserved = [...batchDrafts.values()].map((item) => item.path);
        if (batch && draft) reserved.push(draft.path);
        const target = unitTestPath(path, new Set([...knownFiles.keys(), ...knownSources, ...reserved]));
        const [source, example] = await Promise.all([
          readProjectFile(root, path),
          context === undefined ? undefined : readProjectFile(root, context),
        ]);
        const gap = input?.coverage === true
          ? (await readBranchCoverage(root, knownSources))?.files.find((file) => file.path === path && file.lines.length)
          : undefined;
        if (input?.coverage === true && !gap) {
          sendJson(response, 409, { error: "No uncovered branch lines were found for that source. Refresh the coverage report." });
          return;
        }
        const { draftUnitTest } = await import("./copilot.js");
        const options: UnitTestOptions = {
          runner,
          target,
          example: context !== undefined && example !== undefined ? { path: context, source: example } : undefined,
          uncoveredLines: gap?.lines.slice(0, 30),
          intent: intent?.trim() || undefined,
        };
        const code = await draftUnitTest(path, source, options);
        const created: TestDraft = { id: randomUUID(), type: "unit", path: target, content: code + "\n" };
        unitContexts.set(created, { path, source, options });
        if (batch) batchDrafts.set(created.id, created);
        else draft = created;
        sendJson(response, 201, created);
      } finally {
        draftBusy = false;
      }
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/unit-draft/revise") {
      const input = await readSelection(request);
      const feedback = input?.feedback;
      if (typeof feedback !== "string" || !feedback.trim() || feedback.length > 1000) {
        sendJson(response, 400, { error: "Enter revision feedback of up to 1,000 characters." });
        return;
      }
      const queued = typeof input?.id === "string" ? batchDrafts.get(input.id) : undefined;
      const current = queued ?? draft;
      const context = current && unitContexts.get(current);
      if (draftBusy || current?.type !== "unit" || input?.id !== current.id || !context) {
        sendJson(response, 409, { error: "This unit draft is no longer available. Generate a new draft." });
        return;
      }
      const { path, source, options } = context;
      draftBusy = true;
      try {
        if (await readProjectFile(root, path) !== source) {
          sendJson(response, 409, { error: "The source changed since this draft was generated. Generate a new draft." });
          return;
        }
        const { draftUnitTest } = await import("./copilot.js");
        const code = await draftUnitTest(path, source, {
          ...options, revision: { draft: current.content, feedback: feedback.trim() },
        });
        if (sameText(code, current.content)) {
          sendJson(response, 200, { unchanged: true });
          return;
        }
        const revised = { ...current, id: randomUUID(), content: code + "\n" };
        unitContexts.set(revised, context);
        if (queued) {
          batchDrafts.delete(queued.id);
          batchDrafts.set(revised.id, revised);
        } else {
          draft = revised;
        }
        sendJson(response, 200, revised);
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
        if (sameText(code, original)) {
          draft = undefined;
          sendJson(response, 200, { unchanged: true });
          return;
        }
        draft = { id: randomUUID(), type: "review", path, content: revisedFile(code, original), original };
        sendJson(response, 201, draft);
      } finally {
        draftBusy = false;
      }
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/diagnose-draft") {
      const input = await readSelection(request);
      const { type, id, path, example, excerpt } = input ?? {};
      const failure = type === "unit" || type === "e2e" ? failedRuns[type] : undefined;
      const fileType = typeof path === "string" ? knownFiles.get(path) : undefined;
      if (!failure || id !== failure.id || typeof path !== "string" ||
          (fileType !== type && fileType !== "other") || typeof excerpt !== "string" ||
          !excerpt.trim() || excerpt.length > 3500) {
        sendJson(response, 400, { error: "Select a test and an excerpt from the latest failed run in this tab." });
        return;
      }
      if (example !== undefined && (typeof example !== "string" || example === path ||
          (knownFiles.get(example) !== type && knownFiles.get(example) !== "other") ||
          posix.dirname(example) !== posix.dirname(path))) {
        sendJson(response, 400, { error: "Choose a different nearby test as the optional example." });
        return;
      }
      if (draftBusy) {
        sendJson(response, 409, { error: "A draft operation is already in progress." });
        return;
      }
      draftBusy = true;
      try {
        const original = await readProjectFile(root, path, 32 * 1024);
        const context = typeof example === "string"
          ? { path: example, source: await readProjectFile(root, example, 24 * 1024) }
          : undefined;
        const { diagnoseFailure } = await import("./copilot.js");
        const { summary, code } = await diagnoseFailure({ path, source: original }, excerpt.trim(), context);
        if (!code?.trim() || sameText(code, original)) {
          draft = undefined;
          sendJson(response, 200, { unchanged: true, summary });
        } else {
          draft = { id: randomUUID(), type: "review", path, original, content: revisedFile(code.trim(), original) };
          sendJson(response, 201, { ...draft, summary });
        }
      } finally {
        draftBusy = false;
      }
      return;
    }
    if (request.method === "POST" && ["/api/source-analysis", "/api/source-draft"].includes(url.pathname)) {
      const input = await readSelection(request);
      const refactor = url.pathname === "/api/source-draft";
      const paths = input?.paths;
      const evidence = typeof input?.evidence === "string" ? input.evidence.trim() : "";
      if (!Array.isArray(paths) || paths.length < 1 || paths.length > (refactor ? 1 : 3) ||
          paths.some((path) => typeof path !== "string" || !knownSources.has(path)) ||
          new Set(paths).size !== paths.length || evidence.length > 1500) {
        sendJson(response, 400, { error: "Choose scanned source files and up to 1,500 characters of test evidence." });
        return;
      }
      if (draftBusy) {
        sendJson(response, 409, { error: "A draft operation is already in progress." });
        return;
      }
      draftBusy = true;
      try {
        const files = await Promise.all(paths.map(async (path: string) => ({
          path, source: await readProjectFile(root, path, 32 * 1024),
        })));
        const copilot = await import("./copilot.js");
        if (!refactor) {
          sendJson(response, 200, { report: await copilot.analyzeSources(files) });
          return;
        }
        const file = files[0];
        const code = await copilot.draftSourceRefactor(file, evidence);
        if (sameText(code, file.source)) {
          draft = undefined;
          sendJson(response, 200, { unchanged: true });
          return;
        }
        const content = revisedFile(code, file.source);
        if (Buffer.byteLength(content) > 256 * 1024) throw new Error("The proposed refactor is too large. Request a smaller change.");
        draft = {
          id: randomUUID(), type: "source", path: file.path,
          original: file.source, content,
        };
        sendJson(response, 201, draft);
      } finally {
        draftBusy = false;
      }
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/source-draft/save") {
      const input = await readSelection(request);
      if (draftBusy || active || validating || !draft || draft.type !== "source" || input?.id !== draft.id) {
        sendJson(response, 409, { error: "Finish any active run or request a fresh source draft." });
        return;
      }
      const { unit, e2e, baselineConfirmed } = input;
      const selectedDraft = draft;
      draftBusy = true;
      validating = true;
      try {
        const { manifest } = await openProject(root);
        const scan = await scanProject(root, manifest);
        const manager = scan.packageManager.name;
        if (!manager || baselineConfirmed !== true || typeof unit !== "string" ||
            !scan.unit.scripts.includes(unit) || (e2e !== undefined &&
              (typeof e2e !== "string" || !scan.e2e.scripts.includes(e2e)))) {
          sendJson(response, 400, { error: "Confirm the existing behavior is covered and choose valid validation scripts." });
          return;
        }
        const coverageMode = scan.coverageScripts[unit];
        const coverage = input.coverage === true || coverageMode === "configured" ? coverageMode : undefined;
        const commands = [projectCommand(manager, unit, coverage === "append")];
        const typecheck = ["typecheck", "type-check", "check:types"].find((name) => Boolean(manifest.scripts?.[name]));
        if (typecheck && typecheck !== unit && typecheck !== e2e) commands.push(projectCommand(manager, typecheck, false));
        if (typeof e2e === "string" && e2e !== unit) commands.push(projectCommand(manager, e2e, false));
        const result = await validateSourceRefactor(
          root, selectedDraft, commands, knownSources, Boolean(coverage), (child) => { active = child; }, shutdown.signal,
        );
        if (result.status !== "baseline-failed") draft = undefined;
        const skipped = [];
        if (!e2e) skipped.push("E2E · No script selected");
        if (!typecheck) skipped.push("Type check · No recognized script");
        if (!coverage) skipped.push("Coverage comparison · Not selected or unavailable");
        else if (!("coverageBefore" in result) || !result.coverageBefore || !result.coverageAfter) {
          skipped.push("Coverage comparison · Fresh branch data for this source is needed from both runs");
        }
        for (const [label, completed] of [["Baseline", result.before], ["Post-change", result.after]] as const) {
          for (const { command } of commands.slice(completed.length)) skipped.push(`${label} · ${command}`);
        }
        sendJson(response, 200, { ...result, skipped });
      } catch (error) {
        if (!(error instanceof StaleTestError)) throw error;
        sendJson(response, 409, { error: error.message });
      } finally {
        validating = false;
        draftBusy = false;
      }
      return;
    }
    if (request.method === "POST" && ["/api/unit-draft/save", "/api/e2e-draft/save", "/api/review-draft/save"].includes(url.pathname)) {
      const input = await readSelection(request);
      const queued = typeof input?.id === "string" ? batchDrafts.get(input.id) : undefined;
      const selected = queued ?? draft;
      if (draftBusy || !selected || input?.id !== selected.id || url.pathname !== `/api/${selected.type}-draft/save`) {
        sendJson(response, 409, { error: "This draft is no longer available. Generate a new draft." });
        return;
      }
      draftBusy = true;
      try {
        await saveTestDraft(root, selected);
        const path = selected.path;
        if (selected.type === "unit" || selected.type === "e2e") {
          knownFiles.set(path, selected.type);
          newlySavedTests.set(path, selected.type);
        }
        if (queued) batchDrafts.delete(queued.id);
        else draft = undefined;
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
    const command = projectCommand(manager, script, coverageMode === "append");
    const coverageBefore = coverage ? await readBranchCoverage(root, knownSources) : undefined;
    if (response.destroyed) return;
    if (active || validating) {
      sendJson(response, 409, { error: "A test run is already in progress." });
      return;
    }

    const runStarted = Date.now();
    const child = startProjectCommand(root, command);
    active = child;
    delete failedRuns[type];
    let log = "";
    response.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8" });
    const event = (data: object) => !response.destroyed && response.write(JSON.stringify(data) + "\n");
    event({ type: "start", command: command.command });

    const stdout = child.stdout!;
    const stderr = child.stderr!;
    for (const stream of [stdout, stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", (text: string) => {
        text = stripVTControlCharacters(text);
        log = (log + text).slice(-24_000);
        if (!response.destroyed && !event({ type: "output", text })) {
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
    child.once("close", async (code, signal) => {
      const normalized = log.replaceAll("\\", "/");
      const collectFailure = !response.destroyed && !signal && code !== 0 && log.trim();
      if (collectFailure) {
        const paths = [...knownFiles].filter(([path, kind]) =>
          (kind === type || kind === "other") && normalized.includes(path)).map(([path]) => path);
        const index = paths.length ? normalized.lastIndexOf(paths[0]) : -1;
        const output = index === -1 ? log.slice(-3500) : log.slice(Math.max(0, index - 1250), index + 2250);
        failedRuns[type] = { id: randomUUID(), output, paths };
      }
      const coverageAfter = coverage && code === 0 ? await readBranchCoverage(root, knownSources, runStarted) : undefined;
      const counts = (report: typeof coverageBefore) => report && { covered: report.covered, total: report.total };
      const previousFiles = new Map(coverageBefore?.files.map((file) => [file.path, file]));
      const resolvedLines = coverageAfter?.files.flatMap((file) => {
        const previous = previousFiles.get(file.path);
        if (!previous || previous.total !== file.total || file.covered <= previous.covered) return [];
        const uncovered = new Set(file.lines);
        const lines = previous.lines.filter((line) => !uncovered.has(line)).slice(0, 15);
        return lines.length ? [{ path: file.path, lines }] : [];
      }).slice(0, 10);
      active = undefined;
      event({ type: "finish", code, signal, failure: failedRuns[type],
        coverage: coverageAfter && { before: counts(coverageBefore), after: counts(coverageAfter), resolvedLines } });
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
      shutdown.abort(new Error("Dashboard is shutting down."));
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
