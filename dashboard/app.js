const byId = (id) => document.getElementById(id);
const notice = byId("notice");
const output = byId("output");
const stop = byId("stop");
const refresh = byId("refresh");
const filter = byId("file-filter");
const sourceFilter = byId("source-filter");
const sourceSelect = byId("draft-source");
const runnerSelect = byId("draft-runner");
const contextSelect = byId("draft-context");
const generateButton = byId("generate-unit");
const draftStatus = byId("draft-status");
const forms = [...document.querySelectorAll("[data-type]")];
const hashToken = location.hash.slice(1);
if (hashToken) {
  sessionStorage.setItem("next-test-token", hashToken);
  history.replaceState(null, "", location.pathname);
}
const token = sessionStorage.getItem("next-test-token") ?? "";
let project;
let activeRun;
let selectedFile;
let previewRequest;
let unitDraft;
let draftBusy = false;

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

function updateRunControls() {
  for (const form of forms) {
    const select = form.querySelector("select");
    form.querySelector("button").disabled = Boolean(activeRun) || select.disabled || !select.value;
  }
  stop.disabled = !activeRun;
}

function renderSetup(type, setup, manager) {
  const section = byId(type);
  const status = section.querySelector("[data-status]");
  const label = { ready: "Ready", review: "Review setup", missing: "Setup needed" };
  setStatus(status, setup.status, label[setup.status]);

  const details = section.querySelector("[data-details]");
  details.replaceChildren();
  for (const runner of setup.runners) {
    const row = element("p");
    const evidence = [
      ...(runner.declared ? [runner.dependency] : []),
      ...runner.configs,
    ];
    row.append(element("strong", runner.label));
    if (evidence.length) row.append(` · ${evidence.join(", ")}`);
    details.append(row);
  }
  if (setup.guidance.length) {
    const list = element("ul");
    for (const step of setup.guidance) {
      const item = element("li");
      const doc = step.match(/^(.*?)(https:\/\/nextjs\.org\/docs\/\S+)$/);
      if (doc) {
        const link = element("a", "Next.js setup guide");
        link.href = doc[2];
        link.target = "_blank";
        link.rel = "noopener";
        item.append(doc[1], link);
      } else {
        item.textContent = step;
      }
      list.append(item);
    }
    details.append(list);
  }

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
  selectedFile = path;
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

function renderFiles() {
  const files = project?.files ?? [];
  const query = filter.value.trim().toLowerCase();
  const shown = files.filter(({ path }) => path.toLowerCase().includes(query));
  byId("file-count").textContent = `${files.length} ${files.length === 1 ? "file" : "files"}`;
  const list = byId("file-list");
  list.replaceChildren();
  for (const [type, label] of [["unit", "Unit"], ["e2e", "End-to-end"], ["other", "Other test files"]]) {
    const group = shown.filter((file) => file.type === type);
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

  const directory = (path) => path.slice(0, path.lastIndexOf("/") + 1);
  const nearby = sourceSelect.value
    ? project.files.filter(({ path, type }) => type !== "e2e" && directory(path) === directory(sourceSelect.value))
    : [];
  fillSelect(contextSelect, nearby.map(({ path }) => ({ value: path, label: path })), "No example");

  sourceFilter.disabled = draftBusy || sources.length === 0;
  sourceSelect.disabled = draftBusy || matched.length === 0;
  runnerSelect.disabled = draftBusy || runners.length === 0;
  contextSelect.disabled = draftBusy || nearby.length === 0;
  generateButton.disabled = draftBusy || !sourceSelect.value || !runnerSelect.value;
  byId("save-draft").disabled = draftBusy || !unitDraft;
  byId("discard-draft").disabled = draftBusy;
  byId("draft-guidance").textContent = runners.length
    ? "Copilot receives the selected source and optional example."
    : "Set up Vitest or Jest, then scan again.";
}

function showDraftStatus(message, state = "") {
  setStatus(draftStatus, state, message);
  draftStatus.hidden = !message;
}

function showDraft(draft) {
  unitDraft = draft;
  byId("draft-review").hidden = !draft;
  if (!draft) return;
  const lines = draft.content.replace(/\n$/, "").split(/\r?\n/);
  byId("draft-path").textContent = draft.path;
  byId("draft-lines").textContent = `+${lines.length} ${lines.length === 1 ? "line" : "lines"}`;
  byId("draft-diff").textContent = lines.map((line) => `+ ${line}`).join("\n");
}

async function generateUnitDraft(event) {
  event.preventDefault();
  if (generateButton.disabled) return;
  const source = sourceSelect.value;
  const runner = runnerSelect.value;
  const context = contextSelect.value || undefined;
  draftBusy = true;
  renderDraftControls();
  showDraftStatus("Generating with Copilot…");
  try {
    const response = await api("/api/unit-draft", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source, runner, context }),
    });
    showDraft({ ...await response.json(), runner });
    showDraftStatus("");
  } catch (error) {
    showDraftStatus(error.message, "failed");
  } finally {
    draftBusy = false;
    renderDraftControls();
  }
}

async function saveDraft() {
  if (draftBusy || !unitDraft) return;
  const { id, runner } = unitDraft;
  draftBusy = true;
  renderDraftControls();
  try {
    const response = await api("/api/unit-draft/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    const { path } = await response.json();
    showDraft(undefined);
    await scan();
    const scripts = project?.scan.unit.runners.find((item) => item.id === runner)?.scripts ?? [];
    const select = byId("unit-script");
    if (!scripts.includes(select.value)) {
      select.value = scripts.length === 1 ? scripts[0] : "";
    }
    updateRunControls();
    showDraftStatus(`Saved ${path}. Use the unit test script above to run your suite.`);
    if (project?.files.some((file) => file.path === path)) await selectFile(path);
  } catch (error) {
    showDraftStatus(error.message, "failed");
  } finally {
    draftBusy = false;
    renderDraftControls();
  }
}

async function scan() {
  refresh.disabled = true;
  showNotice("");
  try {
    project = await (await api("/api/project")).json();
    const { name, packageManager, unit, e2e } = project.scan;
    byId("project").textContent = name;
    byId("manager").textContent = packageManager.name ?? "Package manager needs review";
    if (!packageManager.name) showNotice(`Conflicting lockfiles found (${packageManager.source}). Set packageManager in package.json and scan again.`);
    renderSetup("unit", unit, packageManager.name);
    renderSetup("e2e", e2e, packageManager.name);
    renderFiles();
    renderDraftControls();
    if (selectedFile && project.files.some(({ path }) => path === selectedFile)) {
      selectFile(selectedFile);
    } else if (selectedFile) {
      previewRequest?.abort();
      selectedFile = undefined;
      byId("source-path").textContent = "Source preview";
      byId("file-source").textContent = "Select a test file to view its source.";
    }
    updateRunControls();
  } catch (error) {
    showNotice(error.message);
    if (!project) byId("project").textContent = "Project unavailable";
  } finally {
    refresh.disabled = false;
  }
}

function appendOutput(text) {
  const atBottom = output.scrollHeight - output.scrollTop - output.clientHeight < 24;
  output.textContent = (output.textContent + text).slice(-240_000);
  if (atBottom) output.scrollTop = output.scrollHeight;
}

async function runTest(type, script) {
  if (activeRun || !script) return;
  const controller = new AbortController();
  activeRun = controller;
  updateRunControls();
  const state = byId("run-state");
  setStatus(state, "running", "Running");
  output.textContent = "";

  try {
    const response = await api("/api/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type, script }),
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
        if (event.type === "start") appendOutput(`$ ${event.command}\n\n`);
        if (event.type === "output") appendOutput(event.text);
        if (event.type === "error") appendOutput(`\n${event.message}\n`);
        if (event.type === "finish") {
          finished = true;
          if (event.code === 0) {
            setStatus(state, "passed", "Passed");
          } else {
            setStatus(state, "failed", event.signal ? `Stopped (${event.signal})` : `Failed (exit ${event.code ?? "unknown"})`);
          }
        }
      }
    }
    if (!finished) throw new Error("The connection closed before the test run reported a result.");
  } catch (error) {
    if (controller.signal.aborted) {
      setStatus(state, "idle", "Stopped");
      appendOutput("\nRun stopped.\n");
    } else {
      setStatus(state, "failed", "Run failed");
      appendOutput(`\n${error.message}\n`);
    }
  } finally {
    activeRun = undefined;
    updateRunControls();
  }
}

for (const form of forms) {
  const select = form.querySelector("select");
  select.addEventListener("change", updateRunControls);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    runTest(form.dataset.type, select.value);
  });
}
stop.addEventListener("click", () => activeRun?.abort());
refresh.addEventListener("click", scan);
filter.addEventListener("input", renderFiles);
sourceFilter.addEventListener("input", renderDraftControls);
sourceSelect.addEventListener("change", renderDraftControls);
runnerSelect.addEventListener("change", renderDraftControls);
byId("draft-form").addEventListener("submit", generateUnitDraft);
byId("save-draft").addEventListener("click", saveDraft);
byId("discard-draft").addEventListener("click", () => {
  showDraft(undefined);
  showDraftStatus("");
  renderDraftControls();
  sourceSelect.focus();
});
scan();
