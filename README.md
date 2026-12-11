# Next.js Test Agent

A local testing dashboard for Next.js projects. It detects your unit and E2E runners, streams their output, and uses the Copilot SDK to draft tests for review.

## How it works

```mermaid
flowchart LR
    subgraph LOCAL["Your computer"]
        Terminal["VS Code terminal"] -->|Launch next-test dashboard| Dashboard["Local testing dashboard"]
        Dashboard -->|Scan files and save approved tests| Project["Next.js project"]
        Dashboard -->|Run project test scripts| Runners["Vitest, Jest, Playwright, or Cypress"]
        Runners -->|Stream results| Dashboard
        Dashboard -->|Send selected context| SDK["Copilot SDK"]
        SDK -->|Return a draft for review| Dashboard
    end

    subgraph CLOUD["GitHub Copilot service"]
        Model["Hosted AI model"]
    end

    SDK -->|Request generation or analysis| Model
    Model -->|Return suggested test code| SDK
```

VS Code's terminal is one way to launch the dashboard. The Copilot SDK uses your **Copilot CLI sign-in** to request a draft from the hosted model. When you click **Generate** or **Analyze**, the request includes your instructions and any source or test files you selected as context. Scanning, reviewing diffs, saving tests, and running them happen locally.

### Dashboard sequence

```mermaid
sequenceDiagram
    actor Developer
    participant CLI as next-test CLI
    participant Dashboard as Local dashboard
    participant Project as Next.js project
    participant SDK as Copilot SDK
    participant Model as Hosted Copilot model
    participant Runner as Project test runner

    Developer->>CLI: Run next-test dashboard
    CLI->>Dashboard: Start the local server and open the browser
    Dashboard->>Project: Scan files, runner configs, and scripts
    Project-->>Dashboard: Project inventory and test setup
    Dashboard-->>Developer: Show overview and readiness checklist

    opt Generate or analyze a test
        Developer->>Dashboard: Select context and request a draft
        Dashboard->>SDK: Send the selected context and instructions
        SDK->>Model: Request test code using Copilot CLI sign-in
        Model-->>SDK: Return proposed test code
        SDK-->>Dashboard: Return the draft
        Dashboard-->>Developer: Preview the proposed diff
        opt Developer approves the draft
            Developer->>Dashboard: Save test or apply changes
            Dashboard->>Project: Write the approved test file
        end
    end

    Developer->>Dashboard: Run a unit or E2E script
    Dashboard->>Runner: Execute the script in the project directory
    Runner-->>Dashboard: Stream output and report the exit result
    Dashboard-->>Developer: Show logs and pass or fail status
```

## Install from this repository

The CLI requires Node.js 22.12 or newer. Your project and test runners may require a newer version.

In the VS Code PowerShell terminal at this repository's root, build the tarball with npm. This repository uses an npm lockfile, and the resulting tarball can be installed with npm or pnpm.

```powershell
npm.cmd ci
npm.cmd run pack:local
```

The script builds the library and creates `nextjs-test-agent-0.1.0.tgz` in the tool repository root. The filename uses the version in `package.json`.

To increment the patch version and create a new tarball, run:

```powershell
npm.cmd run pack:patch
```

For example, this changes `0.1.0` to `0.1.1` in `package.json` and `package-lock.json` and creates `nextjs-test-agent-0.1.1.tgz` without making a Git commit or tag. Use the filename printed by the command when installing below. If the version bump succeeds and packing fails, fix the error and rerun `pack:local` to reuse that version.

Copy the tarball beside your Next.js app's `package.json`. From the app root, install it as a dev dependency using your project's package manager.

### npm

```powershell
npm.cmd install --save-dev ./nextjs-test-agent-0.1.0.tgz
npm.cmd exec -- next-test dashboard
```

### pnpm

```powershell
pnpm.cmd add -D ./nextjs-test-agent-0.1.0.tgz
pnpm.cmd exec next-test dashboard
```

The dashboard detects pnpm from the project's `packageManager` field or `pnpm-lock.yaml`, including a lockfile at the workspace root. It uses `pnpm run` for project test scripts and shows pnpm commands in setup guidance.

Keep the tarball at a project-relative path available to other developers if they need to install the same dependency from the lockfile.

## First run

Open **Documentation** from the dashboard header for copyable Windows PowerShell commands, the workflow and sequence diagrams, and troubleshooting steps.

From the library repository root, run `npm.cmd run docs` to build and launch the dashboard for the bundled sample. Then select **Documentation** in the header.

1. Choose the **Unit tests** or **End-to-end tests** tab. Each tab shows its own readiness checklist, scripts, drafts, test files, and output. If a runner is missing, follow the setup steps for your package manager, then select **Scan project**.
2. Select a script and run your existing suite. The console shows its output and exit result.
3. To generate tests, sign in to GitHub Copilot CLI once from the Windows account that launches the dashboard. Run `npx.cmd --package @github/copilot -- copilot login` and authorize in your browser. The Copilot SDK reuses this sign-in. [Copilot CLI sign-in guide](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli)
4. Generate a draft, review the added lines and destination, then save and run the corresponding suite.

The command opens the dashboard in your browser. Pass `--no-open` to open the printed URL yourself. Keep the terminal running and press Ctrl+C when you're finished.

The header shows whether the Copilot SDK can see your CLI sign-in. Select **Scan project** to refresh it after signing in. Generation checks model access and usage limits when you request a draft.

## Generate and run tests

- **Scan project** refreshes source, route, component, hook, and API endpoint counts. The readiness checklist shows detected runner setup, test files, and coverage reports from standard locations.
- For a **unit test**, choose a source file and a detected Vitest or Jest runner. Optionally describe the expected behavior and include a nearby test as a style example. Review the preview, use **Revise draft** to give feedback, then select **Save test** when it looks right.
- To draft for several files, use **Draft unit tests for selected files → Find candidates**. The dashboard suggests coverage gaps and files with no obvious nearby test. Choose up to five pending drafts, add expected behavior per file, and review each result before saving.
- For an **E2E test**, enter a concrete starting route, a user flow, and the expected outcome. You can include a discovered page's source as context. Confirm that the destination folder matches your Playwright configuration, especially if `testDir` is computed or differs by browser project.
- **Run with coverage** streams Jest or Vitest coverage using the selected compatible unit script. For compound scripts, add a dedicated script such as `jest --coverage` or `vitest run --coverage` and scan again. Vitest requires a coverage provider that matches its version.
- To improve a test, select it in **Saved test files**, optionally enter review instructions, then choose **Review selected test**. Files generated and saved in this dashboard session appear under **Newly saved**. Review the proposed changes and select **Apply changes** to update the selected file. If the file changes while you review, request a fresh review before applying. When finished, use **Run unit suite** to check all saved tests matched by the selected script.
- **Save test** puts unit tests beside their source and E2E tests in the selected Playwright folder. It preserves existing files. The new path must match your runner's discovery rules.
- **Stop run** stops an active test process. The dashboard runs scripts with `CI=true` so compatible runners run once by default.

Scanning, file previews, and running existing tests work without Copilot sign-in. Copilot receives only the context selected for generation.

## CLI commands

Run these commands from a Next.js project with the package installed.

**npm**

```powershell
npm.cmd exec -- next-test scan
npm.cmd exec -- next-test scan --json
npm.cmd exec -- next-test draft-unit "path/to/your-source-file.ts"
```

**pnpm**

```powershell
pnpm.cmd exec next-test scan
pnpm.cmd exec next-test scan --json
pnpm.cmd exec next-test draft-unit "path/to/your-source-file.ts"
```

The scan recognizes Vitest, Jest, Playwright, and Cypress from project dependencies, configurations, and scripts. `draft-unit` prints a Vitest draft in the terminal. Replace `path/to/your-source-file.ts` with a source file path relative to your Next.js project. Add `--project <folder>` to point any command at a different Next.js app.

## Troubleshooting

- **pnpm reports `ENOENT` for a local tarball**. Check the `file:` path in the Next.js app's `package.json`. If you renamed or replaced the tarball, update that path to the filename on disk and run `pnpm.cmd install --no-frozen-lockfile` to refresh `pnpm-lock.yaml`.
- **`next-test dashboard` only shows `draft-unit` usage**. The installed tarball is from an earlier build. Run `npm.cmd run pack:local` again in the tool repository, copy the fresh tarball into your app, and reinstall it. If the version stayed the same, give the new tarball a different filename so the package manager resolves the new file. Run `pnpm.cmd exec next-test --help` or `npm.cmd exec -- next-test --help` to verify that `dashboard` is listed.
- **Copilot asks for sign-in**. Run the login command above and retry generation.
- **Copilot reports a usage limit**. Check your account's Copilot usage and retry when credits are available. For a temporary rate limit, wait before retrying. [Copilot usage limits](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/usage-limits)
- **A test run fails**. Check the test console and run the same script in the project terminal to troubleshoot the runner or app configuration. For Playwright browser installation errors, install the browser that the project's Playwright config uses.

## Try the bundled samples

See [Run the bundled examples](EXAMPLE-RUN.md) for the small sample store and the task board, which has working Vitest and Playwright suites and room to add tests.
