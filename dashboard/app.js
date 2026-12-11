const byId = (id) => document.getElementById(id);
const notice = byId("notice");
const output = byId("output");
const stop = byId("stop");
const refresh = byId("refresh");
const filter = byId("file-filter");
const coverageButton = byId("run-coverage");
const analysisButton = byId("analyze-test");
const analysisInstructions = byId("analysis-instructions");
const sourceFilter = byId("source-filter");
const sourceSelect = byId("draft-source");
const runnerSelect = byId("draft-runner");
const contextSelect = byId("draft-context");
const generateButton = byId("generate-unit");
const e2ePage = byId("e2e-page");
const e2eRoute = byId("e2e-route");
const e2eDirectory = byId("e2e-directory");
const e2eFlow = byId("e2e-flow");
const e2eOutcome = byId("e2e-outcome");
const generateE2e = byId("generate-e2e");
const draftStatus = byId("draft-status");
const forms = [...document.querySelectorAll("[data-type]")];
const hashToken = location.hash.slice(1);
if (/^[a-f0-9]{64}$/.test(hashToken)) {
  sessionStorage.setItem("next-test-token", hashToken);
  history.replaceState(null, "", location.pathname);
}
const token = sessionStorage.getItem("next-test-token") ?? "";
let project;
let activeRun;
let selectedFile;
let previewRequest;
let currentDraft;
let draftBusy = false;
let validatingSource = false;
let coverageReport;
let coverageSource;
const improveSources = byId("improve-sources");
const improveFilter = byId("improve-filter");
const branchFile = byId("branch-file");
const failureForm = byId("failure-form");
const failureExcerpt = byId("failure-excerpt");
let copilotStatusRequest;
let workflow = "unit";
const tabs = [...document.querySelectorAll("[role=tab]")];
const testOutput = {
  unit: { text: "", state: "idle", label: "Idle" },
  e2e: { text: "", state: "idle", label: "Idle" },
};
const draftMessages = { unit: {}, e2e: {} };
const batchPending = new Map();
const batchSelection = new Map();
const batchErrors = new Map();
let batchCandidates = [];
let batchLimit = 0;
const batchPageSize = 20;
let batchVisible = batchPageSize;

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...options.headers },
  });
  if (!response.ok) {
    const { error } = await response.json();
    throw new Error(error);
  }
  return response;
}

function element(tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

function showNotice(message) {
  notice.textContent = message;
  notice.hidden = !message;
}

function setStatus(node, state, text) {
  node.dataset.state = state;
  node.textContent = text;
}

async function refreshCopilotStatus() {
  const badge = byId("copilot-status");
  copilotStatusRequest?.abort();
  const request = new AbortController();
  copilotStatusRequest = request;
  setStatus(badge, "", "Checking Copilot…");
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]);
    const response = await api("/api/copilot-status", { signal });
    const { status } = await response.json();
    if (request.signal.aborted) return;
    if (status === "signed-in") {
      setStatus(badge, "ready", "Copilot signed in");
      return;
    }
    if (status === "sign-in-needed") {
      setStatus(badge, "review", "Copilot sign-in needed");
      return;
    }
  } catch {
    // Project scanning and test runs are independent of the Copilot status check.
  }
  if (!request.signal.aborted) setStatus(badge, "review", "Copilot status unavailable");
}

function updateRunControls() {
  for (const form of forms) {
    const select = form.querySelector("select");
    form.querySelector("button").disabled = Boolean(activeRun) || validatingSource || select.disabled || !select.value;
  }
  stop.disabled = activeRun?.type !== workflow;
  const unit = byId("unit-script");
  const available = !unit.disabled && Boolean(project?.scan.coverageScripts[unit.value]);
  coverageButton.disabled = Boolean(activeRun) || validatingSource || !available;
  coverageButton.title = available ? "" : "Select a compatible Jest or Vitest script";
  byId("rerun-test").disabled = Boolean(activeRun) || validatingSource;
  const runSuite = byId("run-reviewed-suite");
  const selectedScript = byId(`${workflow}-script`);
  runSuite.disabled = Boolean(activeRun) || validatingSource || selectedScript.disabled || !selectedScript.value;
  runSuite.textContent = workflow === "unit" ? "Run unit suite" : "Run E2E suite";
  updateRefactorControls();
}

function renderOverview({ counts, checks, suggestions }) {
  for (const metric of document.querySelectorAll("[data-count]")) {
    metric.textContent = counts[metric.dataset.count].toLocaleString();
  }
  byId("suggestions").hidden = suggestions.length === 0;
  byId("suggestion-items").replaceChildren(...suggestions.map((text) => element("li", text)));
  renderReadiness(checks);
}

function renderReadiness(checks) {
  checks = checks.filter((check) => check.scope === workflow);
  const labels = { ready: "Ready", missing: "Missing", review: "Review" };
  byId("readiness-summary").replaceChildren(...Object.entries(labels).map(([status, label]) => {
    const badge = element("span");
    badge.className = "status";
    setStatus(badge, status, `${checks.filter((check) => check.status === status).length} ${label.toLowerCase()}`);
    return badge;
  }));
  byId("readiness-items").replaceChildren(...checks.map(({ label, status, details, steps = [] }) => {
    const item = element("li");
    item.className = "readiness-item";
    const heading = element("div");
    heading.className = "section-heading";
    const badge = element("span");
    badge.className = "status";
    setStatus(badge, status, labels[status]);
    heading.append(element("h3", label), badge);
    item.append(heading);
    item.append(...details.map((detail) => element("p", detail)));
    if (steps.length) {
      const guidance = element("div");
      guidance.className = "readiness-steps";
      guidance.append(element("strong", status === "missing" ? "How to fix" : "What to check"));
      for (const step of steps) {
        const row = element("p");
        const doc = step.match(/^(.*?)(https:\/\/nextjs\.org\/docs\/\S+)$/);
        if (doc) {
          const link = element("a", "Next.js setup guide");
          link.href = doc[2];
          link.target = "_blank";
          link.rel = "noopener";
          row.append(doc[1], link);
        } else {
          row.textContent = step;
        }
        guidance.append(row);
      }
      item.append(guidance);
    }
    return item;
  }));
}

function renderSetup(type, setup, manager) {
  const section = byId(type);
  const status = section.querySelector("[data-status]");
  const label = { ready: "Ready", review: "Review setup", missing: "Setup needed" };
  setStatus(status, setup.status, label[setup.status]);

  const select = section.querySelector("select");
  const previous = select.value;
  const candidates = [...setup.scripts, ...setup.customScripts]
    .filter((name) => /^[a-z\d][\w.:-]*$/i.test(name));
  select.replaceChildren(new Option(candidates.length ? "Choose a script" : "No test scripts found", ""));
  for (const name of candidates) select.append(new Option(name, name));
  if (candidates.includes(previous)) select.value = previous;
  else if (candidates.length === 1 && setup.status === "ready") select.value = candidates[0];
  select.disabled = !manager || candidates.length === 0;
}

async function selectFile(path) {
  if (selectedFile !== path) analysisInstructions.value = "";
  selectedFile = path;
  updateAnalysisControls();
  previewRequest?.abort();
  const controller = new AbortController();
  previewRequest = controller;
  byId("source-path").textContent = path;
  byId("file-source").textContent = "Loading source…";
  for (const button of byId("file-list").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.textContent === path));
  }
  try {
    const response = await api(`/api/file?path=${encodeURIComponent(path)}`, { signal: controller.signal });
    const { source } = await response.json();
    if (!controller.signal.aborted) byId("file-source").textContent = source;
  } catch (error) {
    if (!controller.signal.aborted) byId("file-source").textContent = error.message;
  }
}

function clearFilePreview() {
  previewRequest?.abort();
  selectedFile = undefined;
  analysisInstructions.value = "";
  byId("source-path").textContent = "Source preview";
  byId("file-source").textContent = "Select a test file to view its source.";
  updateAnalysisControls();
}

function renderFiles() {
  const files = (project?.files ?? []).filter(({ type }) => type === workflow || type === "other");
  const query = filter.value.trim().toLowerCase();
  const shown = files.filter(({ path }) => path.toLowerCase().includes(query));
  byId("file-count").textContent = `${files.length} ${files.length === 1 ? "file" : "files"}`;
  const list = byId("file-list");
  list.replaceChildren();
  const groups = [
    ["Newly saved", shown.filter((file) => file.newlySaved)],
    ["Existing tests", shown.filter((file) => !file.newlySaved)],
  ];
  for (const [label, group] of groups) {
    if (!group.length) continue;
    const heading = element("p", label);
    heading.className = "file-group";
    list.append(heading);
    for (const { path } of group) {
      const button = element("button", path);
      button.type = "button";
      button.className = "file-button";
      button.setAttribute("aria-pressed", String(path === selectedFile));
      button.addEventListener("click", () => selectFile(path));
      list.append(button);
    }
  }
  if (!shown.length) list.append(element("p", query ? "No matching test files." : "No test files found."));
}

function fillSelect(select, options, placeholder, autoSelect = false) {
  const previous = select.value;
  select.replaceChildren(new Option(placeholder, ""));
  for (const { label, value } of options) select.append(new Option(label, value));
  if (options.some(({ value }) => value === previous)) select.value = previous;
  else if (autoSelect && options.length === 1) select.value = options[0].value;
}

function renderDraftControls() {
  const sources = project?.sources ?? [];
  const matched = sources.filter((path) => path.toLowerCase().includes(sourceFilter.value.trim().toLowerCase()));
  const runners = project?.scan.unit.runners ?? [];
  fillSelect(sourceSelect, matched.map((path) => ({ label: path, value: path })), matched.length ? "Choose a source file" : "No source files found");
  fillSelect(runnerSelect, runners.map(({ id, label }) => ({ label, value: id })), runners.length ? "Choose a runner" : "No unit runner found", true);
  fillSelect(byId("batch-runner"), runners.map(({ id, label }) => ({ label, value: id })), "Choose a runner", true);

  const directory = (path) => path.slice(0, path.lastIndexOf("/") + 1);
  const nearby = sourceSelect.value
    ? project.files.filter(({ path, type }) => type !== "e2e" && directory(path) === directory(sourceSelect.value))
    : [];
  fillSelect(contextSelect, nearby.map(({ path }) => ({ value: path, label: path })), "No example");

  sourceFilter.disabled = draftBusy || sources.length === 0;
  sourceSelect.disabled = draftBusy || matched.length === 0;
  runnerSelect.disabled = draftBusy || runners.length === 0;
  contextSelect.disabled = draftBusy || nearby.length === 0;
  byId("unit-intent").disabled = draftBusy || !sourceSelect.value;
  generateButton.disabled = draftBusy || !sourceSelect.value || !runnerSelect.value;
  updateRefactorControls();
  byId("discard-draft").disabled = draftBusy;
  updateUnitRevisionControls();
  byId("draft-guidance").textContent = runners.length
    ? (coverageSource && sourceSelect.value === coverageSource
      ? "Copilot receives the source, uncovered branch lines, and any behavior or example you provide."
      : "Copilot receives the source and any behavior or example you provide.")
    : "Set up Vitest or Jest, then scan again.";

  const pages = project?.pages ?? [];
  fillSelect(e2ePage, pages.map(({ path, source }) => ({ label: `${path} · ${source}`, value: source })), "Describe a route without page source");
  updateE2eControls();
  updateAnalysisControls();
  updateImproveControls();
  updateBatchControls();
}

function updateBatchControls() {
  const available = batchLimit - batchPending.size;
  byId("load-batch").disabled = draftBusy || !project;
  byId("batch-runner").disabled = draftBusy || !project?.scan.unit.runners.length;
  byId("batch-filter").disabled = draftBusy;
  byId("generate-batch").disabled = draftBusy || !byId("batch-runner").value ||
    !batchSelection.size || batchSelection.size > available;
  byId("batch-selection").textContent = `${batchSelection.size} selected · ${available} draft slots available`;
  for (const row of byId("batch-candidates").querySelectorAll(".batch-candidate")) {
    const [checkbox, intent] = row.querySelectorAll("input, textarea");
    checkbox.disabled = draftBusy || batchPending.has(checkbox.value) ||
      (!checkbox.checked && batchSelection.size >= available);
    intent.disabled = draftBusy || !checkbox.checked;
  }
  for (const button of byId("batch-drafts").querySelectorAll("button")) button.disabled = draftBusy;
}

function renderBatchCandidates() {
  const query = byId("batch-filter").value.trim().toLowerCase();
  const matches = batchCandidates.filter(({ path }) => path.toLowerCase().includes(query));
  const rows = matches.slice(0, batchVisible).map((candidate, index) => {
    const { path, uncovered, hasBranchLines } = candidate;
    const row = element("div");
    row.className = "batch-candidate";
    const label = element("label");
    label.className = "check-option";
    const checkbox = element("input");
    checkbox.type = "checkbox";
    checkbox.value = path;
    checkbox.checked = batchSelection.has(path);
    const reason = element("p", uncovered
      ? `${uncovered} uncovered ${uncovered === 1 ? "branch" : "branches"}${hasBranchLines ? "" : " · No branch line details"}`
      : "No obvious nearby test by file name. Coverage may exist elsewhere.");
    reason.id = `batch-reason-${index}`;
    reason.className = "workflow-hint";
    checkbox.setAttribute("aria-describedby", reason.id);
    label.append(checkbox, path);
    const intent = element("textarea");
    intent.rows = 2;
    intent.maxLength = 1000;
    intent.placeholder = "Expected behavior (optional)";
    intent.setAttribute("aria-label", `Expected behavior for ${path}`);
    intent.value = batchSelection.get(path)?.intent ?? "";
    intent.hidden = !checkbox.checked;
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) batchSelection.set(path, { ...candidate, intent: intent.value });
      else batchSelection.delete(path);
      intent.hidden = !checkbox.checked;
      updateBatchControls();
    });
    intent.addEventListener("input", () => {
      const selected = batchSelection.get(path);
      if (selected) selected.intent = intent.value;
    });
    row.append(label, reason, intent);
    return row;
  });
  byId("batch-candidates").replaceChildren(...(rows.length ? rows : [element("p", "No matching candidates.")]));
  byId("batch-more").hidden = matches.length <= batchVisible;
  updateBatchControls();
}

function renderBatchQueue() {
  byId("batch-pending").hidden = batchPending.size === 0;
  byId("batch-drafts").replaceChildren(...[...batchPending.values()].map((item) => {
    const row = element("li");
    row.append(element("code", item.path));
    const actions = element("div");
    actions.className = "inline-actions";
    const button = element("button", "Review draft");
    button.type = "button";
    button.className = "secondary";
    button.setAttribute("aria-label", `Review draft for ${item.source}`);
    button.addEventListener("click", () => {
      if (currentDraft && !currentDraft.batch) {
        setStatus(byId("batch-status"), "review", "Save or discard the draft in the review panel before opening a batch draft.");
        return;
      }
      if (currentDraft?.id !== item.id) {
        showDraft(item);
        showDraftStatus("unit", "");
        renderDraftControls();
      }
      byId("draft-diff").focus();
    });
    actions.append(button);
    row.append(actions);
    return row;
  }));
  byId("batch-errors").hidden = batchErrors.size === 0;
  byId("batch-errors").replaceChildren(...[...batchErrors].map(([path, message]) =>
    element("li", `${path} · ${message}`)));
  updateBatchControls();
}

async function loadBatchCandidates() {
  if (draftBusy) return;
  draftBusy = true;
  updateBatchControls();
  const status = byId("batch-status");
  setStatus(status, "running", "Checking the scan and coverage report…");
  try {
    const response = await api("/api/unit-batch");
    const { candidates, drafts, limit } = await response.json();
    batchLimit = limit;
    batchCandidates = candidates;
    batchPending.clear();
    for (const item of drafts) batchPending.set(item.source, { ...item, batch: true, workflow: "unit" });
    const byPath = new Map(candidates.map((item) => [item.path, item]));
    for (const [path, previous] of batchSelection) {
      const candidate = byPath.get(path);
      if (candidate && !batchPending.has(path)) batchSelection.set(path, { ...candidate, intent: previous.intent });
      else batchSelection.delete(path);
    }
    batchVisible = batchPageSize;
    byId("batch-form").hidden = false;
    renderBatchCandidates();
    renderBatchQueue();
    setStatus(status, "", candidates.length ? `${candidates.length} candidate files.` : "No candidates found in the current scan and coverage report.");
  } catch (error) {
    setStatus(status, "failed", error.message);
  } finally {
    draftBusy = false;
    renderDraftControls();
  }
}

async function generateBatchDrafts() {
  if (byId("generate-batch").disabled) return;
  const selected = [...batchSelection.values()];
  const runner = byId("batch-runner").value;
  const status = byId("batch-status");
  let failures = 0;
  draftBusy = true;
  renderDraftControls();
  try {
    for (const [index, candidate] of selected.entries()) {
      const { path, intent, hasBranchLines } = candidate;
      batchErrors.delete(path);
      setStatus(status, "running", `Drafting ${index + 1} of ${selected.length} · ${path}`);
      try {
        const response = await api("/api/unit-draft", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ source: path, runner, intent, batch: true, coverage: hasBranchLines }),
        });
        const draft = await response.json();
        batchPending.set(path, { ...draft, source: path, intent, runner, batch: true, workflow: "unit" });
        batchSelection.delete(path);
      } catch (error) {
        failures++;
        batchErrors.set(path, error.message);
      }
      renderBatchCandidates();
      renderBatchQueue();
    }
    const ready = selected.length - failures;
    setStatus(status, failures ? "failed" : "passed",
      `${ready} of ${selected.length} drafts ready for review.${failures ? " Failed files stay selected so you can retry." : ""}`);
  } finally {
    draftBusy = false;
    renderDraftControls();
  }
}

function updateAnalysisControls() {
  analysisInstructions.disabled = draftBusy || !selectedFile;
  analysisButton.disabled = analysisInstructions.disabled;
  const examples = selectedFile ? (project?.files ?? []).filter(({ path, type }) =>
    path !== selectedFile && (type === workflow || type === "other") &&
    path.slice(0, path.lastIndexOf("/") + 1) === selectedFile.slice(0, selectedFile.lastIndexOf("/") + 1)) : [];
  fillSelect(byId("failure-example"), examples.map(({ path }) => ({ label: path, value: path })), "No example");
  byId("failure-example").disabled = draftBusy || !examples.length;
  byId("diagnose-failure").disabled = draftBusy || !selectedFile || !failureExcerpt.value.trim();
}

function updateImproveControls() {
  const count = improveSources.selectedOptions.length;
  byId("improve-selection").textContent = count ? `${count} selected` : "No files selected.";
  byId("analyze-sources").disabled = draftBusy || count === 0 || count > 3;
  byId("refactor-source").disabled = draftBusy || count !== 1;
  byId("use-branch").disabled = draftBusy || !branchFile.value || !project?.scan.unit.runners.length;
}

function renderImproveSources() {
  const selected = new Set([...improveSources.selectedOptions].map((option) => option.value));
  const query = improveFilter.value.trim().toLowerCase();
  improveSources.replaceChildren(...(project?.sources ?? [])
    .filter((path) => selected.has(path) || path.toLowerCase().includes(query))
    .map((path) => new Option(path, path, false, selected.has(path))));
  updateImproveControls();
}

function updateRefactorControls() {
  const save = byId("save-draft");
  if (currentDraft?.type !== "source") {
    save.disabled = draftBusy || !currentDraft;
    return;
  }
  const unit = byId("refactor-unit").value;
  const mode = project?.scan.coverageScripts[unit];
  const coverage = byId("refactor-coverage");
  if (!mode || mode === "configured") coverage.checked = mode === "configured";
  coverage.disabled = draftBusy || !mode || mode === "configured";
  for (const id of ["refactor-unit", "refactor-e2e", "refactor-baseline"]) byId(id).disabled = draftBusy;
  save.disabled = draftBusy || Boolean(activeRun) || !unit || !byId("refactor-baseline").checked;
}

function initializeRefactorChecks() {
  for (const type of ["unit", "e2e"]) {
    const select = byId(`refactor-${type}`);
    const scripts = (project?.scan[type].scripts ?? []).filter((name) => /^[a-z\d][\w.:-]*$/i.test(name));
    fillSelect(select, scripts.map((name) => ({ label: name, value: name })), type === "unit" ? "Choose a unit script" : "Skip E2E validation", type === "unit");
  }
  byId("refactor-baseline").checked = false;
  byId("refactor-coverage").checked = false;
  byId("validation-results").hidden = true;
  updateRefactorControls();
}

function updateE2eControls() {
  const playwright = project?.scan.e2e.runners.some(({ id }) => id === "playwright");
  const disabled = !playwright || draftBusy;
  e2ePage.disabled = disabled || !project?.pages.length;
  for (const field of [e2eRoute, e2eDirectory, e2eFlow, e2eOutcome]) field.disabled = disabled;
  generateE2e.disabled = disabled || ![e2eRoute, e2eDirectory, e2eFlow, e2eOutcome].every((field) => field.value.trim());
  byId("e2e-draft-guidance").textContent = playwright
    ? "Use a concrete route and the folder from your Playwright config. Copilot receives the flow, expected outcome, and any selected page source."
    : "Set up Playwright using the guidance above, then scan again.";
}

function renderDraftResults() {
  const { message = "", state = "" } = draftMessages[workflow];
  const hasDraft = currentDraft?.workflow === workflow;
  setStatus(draftStatus, state, message);
  draftStatus.hidden = !message;
  byId("draft-review").hidden = !hasDraft;
  byId("draft-results").hidden = !message && !hasDraft;
}

function showDraftStatus(scope, message, state = "") {
  draftMessages[scope] = { message, state };
  renderDraftResults();
}

function showDraftOperation(scope, message) {
  showDraftStatus(scope, message, "running");
  if (workflow === scope) draftStatus.scrollIntoView({ block: "nearest" });
}

function showDraft(draft) {
  currentDraft = draft;
  renderDraftResults();
  const source = draft?.type === "source";
  const unit = draft?.type === "unit";
  byId("refactor-checks").hidden = !source;
  byId("unit-revision-form").hidden = !unit;
  byId("unit-feedback").value = "";
  byId("draft-expected-behavior").hidden = !unit || !draft.intent;
  byId("draft-intent-text").textContent = unit ? draft.intent || "" : "";
  if (!draft) return;
  if (source) initializeRefactorChecks();
  const review = source || draft.type === "review";
  byId("draft-review-title").textContent = source
    ? "Review source refactor"
    : review ? "Review proposed edits to a saved test" : "Review the new test draft";
  byId("save-draft").textContent = source ? "Approve and validate" : review ? "Apply changes" : "Save test";
  const lines = draft.content.replace(/\n$/, "").split(/\r?\n/);
  byId("draft-path").textContent = draft.path;
  const diff = byId("draft-diff");
  diff.dataset.review = String(review);
  if (!review) {
    byId("draft-lines").textContent = `Unsaved draft · +${lines.length} ${lines.length === 1 ? "line" : "lines"}`;
    diff.textContent = lines.map((line) => `+ ${line}`).join("\n");
    return;
  }

  const original = draft.original.replace(/\n$/, "").split(/\r?\n/);
  let start = 0;
  while (start < Math.min(original.length, lines.length) && original[start] === lines[start]) start++;
  let oldEnd = original.length;
  let newEnd = lines.length;
  while (oldEnd > start && newEnd > start && original[oldEnd - 1] === lines[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  const block = (kind, rows) => {
    const prefix = kind === "removed" ? "- " : "+ ";
    const span = element("span", rows.map((line) => prefix + line + "\n").join(""));
    span.className = `diff-${kind}`;
    return span;
  };
  byId("draft-lines").textContent = `Unsaved changes · −${oldEnd - start} / +${newEnd - start}`;
  diff.replaceChildren(
    ...original.slice(Math.max(0, start - 2), start).map((line) => `  ${line}\n`),
    block("removed", original.slice(start, oldEnd)),
    block("added", lines.slice(start, newEnd)),
    ...lines.slice(newEnd, newEnd + 2).map((line) => `  ${line}\n`),
  );
}

async function generateDraft(type, input, runner) {
  if (draftBusy) return;
  const scope = workflow;
  draftBusy = true;
  renderDraftControls();
  const review = type === "review" || type === "diagnose" || type === "source";
  showDraftOperation(scope, review ? "Analyzing with Copilot…" : "Generating a test draft with Copilot…");
  try {
    const response = await api(`/api/${type}-draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const result = await response.json();
    if (result.unchanged) {
      showDraft(undefined);
      showDraftStatus(scope, result.summary || "Copilot suggested no changes.");
    } else {
      showDraft({ ...result, runner, workflow: scope, intent: type === "unit" ? input.intent : undefined });
      const message = type === "source" ? "Refactor draft ready. Review the proposed changes."
        : review ? "Review ready. Check the proposed changes before applying them."
        : "Test draft generated. Review it before saving.";
      showDraftStatus(scope, result.summary ? `${message}\n${result.summary}` : message, "passed");
      if (review && workflow === scope) byId("draft-diff").focus();
    }
  } catch (error) {
    showDraftStatus(scope, `${review ? "Could not complete the review" : "Could not generate the test draft"}.\n${error.message}`, "failed");
  } finally {
    draftBusy = false;
    renderDraftControls();
  }
}

function updateUnitRevisionControls() {
  const feedback = byId("unit-feedback");
  feedback.disabled = draftBusy;
  byId("revise-unit").disabled = draftBusy || currentDraft?.type !== "unit" || !feedback.value.trim();
}

async function reviseUnitDraft() {
  if (draftBusy || byId("revise-unit").disabled || currentDraft?.workflow !== workflow) return;
  const previous = currentDraft;
  draftBusy = true;
  renderDraftControls();
  showDraftOperation(previous.workflow, "Revising the unit draft with Copilot…");
  try {
    const response = await api("/api/unit-draft/revise", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: previous.id, feedback: byId("unit-feedback").value.trim() }),
    });
    const result = await response.json();
    if (result.unchanged) {
      showDraftStatus(previous.workflow, "Copilot returned the same draft. You can revise it again or save it.");
    } else {
      showDraft({ ...previous, ...result });
      if (previous.batch) {
        batchPending.set(previous.source, currentDraft);
        renderBatchQueue();
      }
      showDraftStatus(previous.workflow, "Draft revised. Review it before saving.", "passed");
      if (workflow === previous.workflow) byId("draft-diff").focus();
    }
  } catch (error) {
    showDraftStatus(previous.workflow, `Could not revise the test draft.\n${error.message}`, "failed");
  } finally {
    draftBusy = false;
    renderDraftControls();
  }
}

async function saveDraft() {
  if (draftBusy || currentDraft?.workflow !== workflow) return;
  const { id, runner, type, workflow: scope, batch, source } = currentDraft;
  const validation = type === "source" ? {
    unit: byId("refactor-unit").value,
    e2e: byId("refactor-e2e").value || undefined,
    coverage: byId("refactor-coverage").checked,
    baselineConfirmed: byId("refactor-baseline").checked,
  } : undefined;
  draftBusy = true;
  validatingSource = Boolean(validation);
  renderDraftControls();
  updateRunControls();
  showDraftOperation(scope, validation ? "Running checks before and after the approved source change…"
    : type === "review" ? "Applying test changes…" : "Saving the test…");
  try {
    const response = await api(`/api/${type}-draft/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, ...validation }),
    });
    const result = await response.json();
    if (validation) {
      showValidationResults(result);
      return;
    }
    const { path } = result;
    if (batch) {
      batchPending.delete(source);
      renderBatchQueue();
    }
    showDraft(undefined);
    await scan();
    if (type === "review") {
      showDraftStatus(scope, `Applied changes to ${path}.`, "passed");
    } else {
      const scripts = project?.scan[type].runners.find((item) => item.id === runner)?.scripts ?? [];
      const select = byId(`${type}-script`);
      if (!scripts.includes(select.value)) {
        select.value = scripts.length === 1 ? scripts[0] : "";
      }
      showDraftStatus(scope, `Saved ${path}. Use the ${type === "e2e" ? "E2E" : "unit"} test script above to run your suite.`, "passed");
    }
    updateRunControls();
    if (workflow === scope && project?.files.some((file) => file.path === path)) {
      if (!path.toLowerCase().includes(filter.value.trim().toLowerCase())) {
        filter.value = "";
        renderFiles();
      }
      await selectFile(path);
    }
  } catch (error) {
    showDraftStatus(scope, `Could not ${validation || type === "review" ? "apply the changes" : "save the test"}.\n${error.message}`, "failed");
  } finally {
    draftBusy = false;
    validatingSource = false;
    renderDraftControls();
    updateRunControls();
  }
}

async function scan() {
  refresh.disabled = true;
  byId("scan-status").textContent = "Scanning project…";
  showNotice("");
  try {
    project = await (await api("/api/project")).json();
    if (!e2eDirectory.value) e2eDirectory.value = project.e2eDirectory;
    const { name, packageManager, unit, e2e } = project.scan;
    byId("project").textContent = name;
    const manager = byId("manager");
    manager.textContent = packageManager.name ? `Package manager · ${packageManager.name}` : "Package manager needs review";
    manager.hidden = false;
    if (!packageManager.name) showNotice(`Conflicting lockfiles found (${packageManager.source}). Set packageManager in package.json and scan again.`);
    renderOverview(project.overview);
    byId("scan-status").textContent = `Scanned at ${new Date().toLocaleTimeString()}. Components and hooks are counted by source file.`;
    renderSetup("unit", unit, packageManager.name);
    renderSetup("e2e", e2e, packageManager.name);
    renderFiles();
    renderImproveSources();
    renderDraftControls();
    if (selectedFile && project.files.some(({ path, type }) => path === selectedFile && (type === workflow || type === "other"))) {
      selectFile(selectedFile);
    } else if (selectedFile) {
      clearFilePreview();
    }
    updateRunControls();
  } catch (error) {
    showNotice(error.message);
    const scanStatus = project ? "Scan failed. Showing the last results." : "Scan failed.";
    byId("scan-status").textContent = `${scanStatus} Check that the app folder and its package.json are readable, then scan again.`;
    if (!project) byId("project").textContent = "Project unavailable";
  } finally {
    refresh.disabled = false;
  }
}

function renderRunOutput() {
  const run = testOutput[workflow];
  setStatus(byId("run-state"), run.state, run.label);
  output.textContent = run.text || (run.state === "idle" && run.label === "Idle" ? "Choose a script to start a test run." : "");
  byId("failure-tools").hidden = !run.script;
  byId("open-failure").hidden = !run.failure;
  byId("rerun-test").disabled = Boolean(activeRun) || validatingSource;
}

function renderBranchFile() {
  const file = coverageReport?.files.find(({ path }) => path === branchFile.value);
  byId("branch-lines").textContent = file
    ? `${file.total - file.covered} uncovered branches · Candidate lines ${file.lines.join(", ")}`
    : "";
  updateImproveControls();
}

async function loadCoverage(comparison) {
  const button = byId("load-branches");
  if (button.disabled) return;
  button.disabled = true;
  const summary = byId("branch-summary");
  summary.textContent = "Reading coverage…";
  try {
    coverageReport = await (await api("/api/coverage-gaps")).json();
    const files = coverageReport?.files ?? [];
    fillSelect(branchFile, files.map(({ path }) => ({ label: path, value: path })),
      files.length ? "Choose a source file" : "No uncovered branch lines found", true);
    branchFile.disabled = !files.length;
    if (!coverageReport) {
      summary.textContent = "No readable report matches the scanned source files. Enable the JSON or LCOV reporter, then rerun with coverage.";
    } else if (!coverageReport.total) {
      summary.textContent = `This report has no tracked branches in the scanned source files · ${coverageReport.report}.`;
    } else {
      const count = ({ covered, total }) => `${covered} of ${total} branches covered`;
      const delta = comparison?.before && comparison.after
        ? ` Before the run, the report showed ${count(comparison.before)}. After the run, it showed ${count(comparison.after)}.` : "";
      const resolved = comparison?.resolvedLines?.map(({ path, lines }) => `${path} (${lines.join(", ")})`).join(" · ");
      summary.textContent = `${count(coverageReport)} · ${coverageReport.report}.${delta}${resolved ? ` Lines no longer listed as uncovered: ${resolved}.` : ""}`;
    }
  } catch (error) {
    summary.textContent = error.message;
  } finally {
    button.disabled = false;
    renderBranchFile();
  }
}

async function runSourceAnalysis() {
  if (draftBusy || byId("analyze-sources").disabled) return;
  const paths = [...improveSources.selectedOptions].map((option) => option.value);
  const status = byId("source-status");
  const result = byId("source-report");
  status.textContent = "Analyzing selected files with Copilot…";
  status.hidden = false;
  result.hidden = true;
  draftBusy = true;
  renderDraftControls();
  try {
    const response = await api("/api/source-analysis", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paths }),
    });
    const { report } = await response.json();
    result.textContent = report;
    status.textContent = `Read-only report for ${paths.join(", ")}`;
    result.hidden = false;
    if (workflow === "unit") result.focus();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    draftBusy = false;
    renderDraftControls();
  }
}

function showValidationResults(result) {
  const messages = {
    applied: "Source refactor applied. The selected checks passed.",
    "baseline-failed": "The baseline failed. Fix it before applying the source refactor.",
    "rolled-back": "A post-change check failed. The source file was restored.",
    "file-changed": "The source changed during validation. Review the current file before proceeding.",
    "rollback-failed": "A check failed and automatic rollback could not complete. Review the current source file.",
  };
  const entries = (title, checks) => [title, ...checks.map(({ command, passed, output: log }) =>
    `${passed ? "PASS" : "FAIL"}  ${command}${log && !passed ? `\n${log}` : ""}`)];
  const coverage = (label, value) => value ? [`${label}: ${value.covered} of ${value.total} branches covered`] : [];
  if (result.status !== "baseline-failed") showDraft(undefined);
  const report = byId("validation-results");
  report.textContent = [
    messages[result.status], "", ...entries("Before change", result.before),
    ...coverage("Before change", result.coverageBefore),
    "", ...entries("After change", result.after),
    ...coverage("After change", result.coverageAfter),
    ...(result.after.length ? [] : ["Post-change checks did not run."]),
    ...result.skipped.map((item) => `SKIPPED  ${item}`),
    ...(result.error ? [result.error] : []),
  ].join("\n");
  report.hidden = false;
  showDraftStatus("unit", messages[result.status], result.status === "applied" ? "passed" : "failed");
  if (workflow === "unit") report.focus();
}

function appendOutput(type, text) {
  const run = testOutput[type];
  run.text = (run.text + text).slice(-240_000);
  if (type !== workflow) return;
  const atBottom = output.scrollHeight - output.scrollTop - output.clientHeight < 24;
  output.textContent = run.text;
  if (atBottom) output.scrollTop = output.scrollHeight;
}

async function runTest(type, script, coverage = false) {
  if (activeRun || validatingSource || !script) return;
  const controller = new AbortController();
  activeRun = { type, controller };
  const run = testOutput[type];
  run.text = "";
  run.script = script;
  run.coverage = coverage;
  run.failure = undefined;
  if (type === workflow) failureForm.hidden = true;
  const updateStatus = (state, label) => {
    Object.assign(run, { state, label });
    if (type === workflow) setStatus(byId("run-state"), state, label);
  };
  updateStatus("running", "Running");
  renderRunOutput();
  updateRunControls();

  try {
    const response = await api("/api/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type, script, coverage }),
      signal: controller.signal,
    });
    let pending = "";
    let finished = false;
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      pending += chunk;
      const lines = pending.split("\n");
      pending = lines.pop();
      for (const line of lines) {
        const event = JSON.parse(line);
        if (event.type === "start") appendOutput(type, `$ ${event.command}\n\n`);
        if (event.type === "output") appendOutput(type, event.text);
        if (event.type === "error") appendOutput(type, `\n${event.message}\n`);
        if (event.type === "finish") {
          finished = true;
          run.failure = event.failure;
          if (type === workflow) byId("open-failure").hidden = !run.failure;
          if (coverage && event.code === 0) await loadCoverage(event.coverage);
          if (event.code === 0) {
            updateStatus("passed", "Passed");
          } else {
            updateStatus("failed", event.signal ? `Stopped (${event.signal})` : `Failed (exit ${event.code ?? "unknown"})`);
          }
        }
      }
    }
    if (!finished) throw new Error("The connection closed before the test run reported a result.");
  } catch (error) {
    if (controller.signal.aborted) {
      updateStatus("idle", "Stopped");
      appendOutput(type, "\nRun stopped.\n");
    } else {
      updateStatus("failed", "Run failed");
      appendOutput(type, `\n${error.message}\n`);
    }
  } finally {
    activeRun = undefined;
    updateRunControls();
  }
}

function switchWorkflow(type) {
  if (workflow !== type) {
    workflow = type;
    failureForm.hidden = true;
    clearFilePreview();
    filter.value = "";
  }
  for (const tab of tabs) {
    const selected = tab.dataset.workflow === type;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    byId(tab.getAttribute("aria-controls")).hidden = !selected;
  }
  // Move the shared views into the active panel so each tab has its own visible workflow.
  const panel = byId(`${type}-workflow`);
  panel.prepend(byId("readiness"));
  panel.append(byId("draft-results"), byId("test-files"), byId("test-console"));
  if (type === "unit") panel.append(byId("advanced-unit-tools"));
  renderReadiness(project?.overview.checks ?? []);
  renderDraftResults();
  renderRunOutput();
  renderFiles();
  updateRunControls();
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener("click", () => switchWorkflow(tab.dataset.workflow));
  tab.addEventListener("keydown", (event) => {
    const nextIndex = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
    if (nextIndex === undefined) return;
    event.preventDefault();
    const next = tabs[nextIndex];
    switchWorkflow(next.dataset.workflow);
    next.focus();
  });
}

for (const form of forms) {
  const select = form.querySelector("select");
  select.addEventListener("change", updateRunControls);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    runTest(form.dataset.type, select.value);
  });
}
stop.addEventListener("click", () => activeRun?.controller.abort());
byId("run-reviewed-suite").addEventListener("click", () => {
  runTest(workflow, byId(`${workflow}-script`).value);
  output.focus();
});
byId("load-batch").addEventListener("click", loadBatchCandidates);
byId("batch-filter").addEventListener("input", () => {
  batchVisible = batchPageSize;
  renderBatchCandidates();
});
byId("batch-more").addEventListener("click", () => {
  batchVisible += batchPageSize;
  renderBatchCandidates();
});
byId("batch-runner").addEventListener("change", updateBatchControls);
byId("batch-form").addEventListener("submit", (event) => {
  event.preventDefault();
  generateBatchDrafts();
});
coverageButton.addEventListener("click", () => runTest("unit", byId("unit-script").value, true));
byId("analysis-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (analysisButton.disabled) return;
  generateDraft("review", { path: selectedFile, instructions: analysisInstructions.value });
});
refresh.addEventListener("click", () => {
  refreshCopilotStatus();
  scan();
});
filter.addEventListener("input", renderFiles);
sourceFilter.addEventListener("input", renderDraftControls);
sourceSelect.addEventListener("change", () => {
  coverageSource = undefined;
  byId("unit-intent").value = "";
  renderDraftControls();
});
runnerSelect.addEventListener("change", renderDraftControls);
byId("draft-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (generateButton.disabled) return;
  const runner = runnerSelect.value;
  generateDraft("unit", {
    source: sourceSelect.value, runner, context: contextSelect.value || undefined,
    intent: byId("unit-intent").value.trim() || undefined,
    coverage: Boolean(coverageSource && coverageSource === sourceSelect.value),
  }, runner);
});
byId("load-branches").addEventListener("click", () => loadCoverage());
branchFile.addEventListener("change", renderBranchFile);
byId("use-branch").addEventListener("click", () => {
  coverageSource = branchFile.value;
  if (sourceSelect.value !== coverageSource) byId("unit-intent").value = "";
  sourceFilter.value = "";
  renderDraftControls();
  sourceSelect.value = coverageSource;
  renderDraftControls();
  sourceSelect.focus();
});
improveFilter.addEventListener("input", renderImproveSources);
improveSources.addEventListener("change", updateImproveControls);
byId("analyze-sources").addEventListener("click", runSourceAnalysis);
byId("refactor-source").addEventListener("click", () => generateDraft("source", {
  paths: [...improveSources.selectedOptions].map((option) => option.value),
  evidence: byId("improve-evidence").value,
}));
byId("refactor-unit").addEventListener("change", updateRefactorControls);
byId("refactor-baseline").addEventListener("change", updateRefactorControls);
byId("rerun-test").addEventListener("click", () => {
  const { script, coverage } = testOutput[workflow];
  runTest(workflow, script, coverage);
});
byId("open-failure").addEventListener("click", async () => {
  const failure = testOutput[workflow].failure;
  if (!failure) return;
  failureForm.hidden = false;
  failureExcerpt.value = failure.output;
  byId("failure-matches").textContent = failure.paths.length
    ? `Paths found in the log: ${failure.paths.join(", ")}`
    : "Choose the failing file manually if the log does not name it.";
  if (failure.paths.length && !failure.paths.includes(selectedFile)) {
    filter.value = "";
    renderFiles();
    selectFile(failure.paths[0]);
  }
  updateAnalysisControls();
  failureExcerpt.focus();
});
byId("close-failure").addEventListener("click", () => {
  failureForm.hidden = true;
  byId("open-failure").focus();
});
failureExcerpt.addEventListener("input", updateAnalysisControls);
failureForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (byId("diagnose-failure").disabled) return;
  generateDraft("diagnose", {
    type: workflow, id: testOutput[workflow].failure?.id, path: selectedFile,
    example: byId("failure-example").value || undefined, excerpt: failureExcerpt.value,
  });
});
e2ePage.addEventListener("change", () => {
  const page = project.pages.find(({ source }) => source === e2ePage.value);
  if (page) e2eRoute.value = page.path;
  updateE2eControls();
});
byId("e2e-draft-form").addEventListener("input", updateE2eControls);
byId("e2e-draft-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (generateE2e.disabled) return;
  generateDraft("e2e", {
    route: e2eRoute.value, flow: e2eFlow.value, outcome: e2eOutcome.value,
    directory: e2eDirectory.value, page: e2ePage.value || undefined,
  }, "playwright");
});
byId("save-draft").addEventListener("click", saveDraft);
byId("unit-feedback").addEventListener("input", updateUnitRevisionControls);
byId("unit-revision-form").addEventListener("submit", (event) => {
  event.preventDefault();
  reviseUnitDraft();
});
byId("discard-draft").addEventListener("click", async () => {
  if (draftBusy || !currentDraft) return;
  const item = currentDraft;
  if (item.batch) {
    draftBusy = true;
    renderDraftControls();
    try {
      await api("/api/unit-batch/discard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id }),
      });
      batchPending.delete(item.source);
      renderBatchQueue();
    } catch (error) {
      showDraftStatus(item.workflow, error.message, "failed");
      return;
    } finally {
      draftBusy = false;
      renderDraftControls();
    }
  }
  const field = currentDraft?.type === "source" ? improveSources
    : currentDraft?.type === "review" ? analysisInstructions : currentDraft?.type === "e2e" ? e2eRoute : sourceSelect;
  showDraft(undefined);
  showDraftStatus(workflow, "");
  renderDraftControls();
  if (workflow === item.workflow) (item.batch ? byId("load-batch") : field).focus();
});
switchWorkflow(workflow);
refreshCopilotStatus();
scan();
