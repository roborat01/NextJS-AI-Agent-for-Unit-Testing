# Next.js Test Agent

A local testing dashboard for Next.js projects. It detects your unit and E2E runners, streams their output, and uses the Copilot SDK to draft tests for review.

## Install from this repository

The CLI requires Node.js 22.12 or newer. Your project and test runners may require a newer version. The bundled sample uses Vitest 5, so check the [Next.js Vitest prerequisites](https://nextjs.org/docs/app/guides/testing/vitest#manual-setup) before installing its dependencies.

In the VS Code PowerShell terminal at this repository's root, build the local npm tarball:

```powershell
npm.cmd ci
npm.cmd pack
```

In your Next.js project's directory, install the tarball as a dev dependency. Replace the example path with the location of your tarball.

```powershell
npm.cmd install --save-dev "C:\path\to\nextjs-test-agent-0.1.0.tgz"
npm.cmd exec -- next-test dashboard
```

Keep the tarball at a project-relative path available to other developers if they need to install the same dependency from the lockfile.

## First run

1. Review **Unit tests** and **End-to-end tests**. If a runner is missing, follow the setup steps displayed for your package manager, then select **Scan project**.
2. Select a script and run your existing suite. The console shows its output and exit result.
3. To generate tests, sign in to GitHub Copilot CLI once from the Windows account that launches the dashboard. Run `npx.cmd --package @github/copilot -- copilot login` and authorize in your browser. The Copilot SDK reuses this sign-in. [Copilot CLI sign-in guide](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli)
4. Generate a draft, review the added lines and destination, then save and run the corresponding suite.

The command opens the dashboard in your browser. Pass `--no-open` to open the printed URL yourself. Keep the terminal running and press Ctrl+C when you're finished.

## Generate and run tests

- For a **unit test**, choose a source file and a detected Vitest or Jest runner. You can include a nearby test as a style example.
- For an **E2E test**, enter a concrete starting route, a user flow, and the expected outcome. You can include a discovered page's source as context. Confirm that the destination folder matches your Playwright configuration, especially if `testDir` is computed or differs by browser project.
- **Run with coverage** streams Jest or Vitest coverage using the selected compatible unit script. For compound scripts, add a dedicated script such as `jest --coverage` or `vitest run --coverage` and scan again. Vitest requires a coverage provider that matches its version.
- To improve an existing test, select it in **Existing test files**, optionally enter review instructions, then choose **Analyze test**. Review the proposed changes and select **Apply changes** to update the file. If the file changes while you review, analyze it again before applying.
- **Save test** puts unit tests beside their source and E2E tests in the selected Playwright folder. It preserves existing files. The new path must match your runner's discovery rules.
- **Stop run** stops an active test process. The dashboard runs scripts with `CI=true` so compatible runners run once by default.

Scanning, file previews, and running existing tests work without Copilot sign-in. Copilot receives only the context selected for generation.

## CLI commands

Run these commands from a Next.js project with the package installed:

```powershell
npm.cmd exec -- next-test scan
npm.cmd exec -- next-test scan --json
npm.cmd exec -- next-test draft-unit lib/format-price.ts
```

The scan recognizes Vitest, Jest, Playwright, and Cypress from project dependencies, configurations, and scripts. `draft-unit` prints a Vitest draft in the terminal. Add `--project <folder>` to point any command at a different Next.js app.

## Troubleshooting

- **Copilot asks for sign-in**. Run the login command above and retry generation.
- **Copilot reports a usage limit**. Check your account's Copilot usage and retry when credits are available. For a temporary rate limit, wait before retrying. [Copilot usage limits](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/usage-limits)
- **A test run fails**. Check the test console and run the same script in the project terminal to troubleshoot the runner or app configuration. For Playwright browser installation errors, install the browser that the project's Playwright config uses.

## Try the bundled sample

From the repository root:

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd --prefix examples/sample-next-app install --package-lock=false
npm.cmd --prefix examples/sample-next-app exec -- playwright install chromium
node dist/cli.js dashboard --project examples/sample-next-app
```

Run the existing Vitest test. For an E2E draft, select the home page as context, describe clicking **About**, and expect to see the **About the sample store** heading. Review and save the draft, then select **Run E2E tests**. The sample Playwright config starts the app on port 3100 and uses it as its `baseURL`.
