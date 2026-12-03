# NextJS-AI-Agent-for-Unit-Testing

Local testing tooling for Next.js projects, distributed as a TypeScript npm package.

## Phase 1 preview

The CLI drafts a Vitest test for one selected JavaScript or TypeScript file. It sends that file to Copilot and prints the draft to the terminal for review. The draft assumes the test file will sit beside its source.

Use Node.js 22.12 or newer and sign in with the GitHub Copilot CLI before drafting. The package uses the official `@microsoft/copilot-sdk`, the successor to `@github/copilot-sdk`. See the [Copilot CLI sign-in guide](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli).

From this repository, package the CLI and try it in the bundled sample Next.js app:

```sh
npm ci
npm pack
cd examples/sample-next-app
npm install --no-save --package-lock=false ../../nextjs-test-agent-0.1.0.tgz
npx next-test draft-unit lib/format-price.ts
```

To try a reviewed draft alongside the sample test, save it as `lib/format-price.generated.test.ts` inside the sample app and run `npm run test:unit`.

## Scan testing setup

From the repository root, run:

```sh
npm run build
node dist/cli.js scan --project examples/sample-next-app
```

From a Next.js app with the CLI installed, run `npx next-test scan`. Add `--json` for structured output. The scan runs locally without Copilot sign-in.

The report shows evidence for Vitest, Jest, Playwright, and Cypress from declared dependencies, config files, and scripts. It reports unit and E2E readiness separately, flags competing runners or scripts for review, and suggests setup commands for missing runners. Readiness describes the detected configuration. Run your tests to verify the setup works.

## Local dashboard

From a Next.js app with the package installed, run `npx next-test dashboard`. To try the sample project from this repository:

```sh
npm run build
node dist/cli.js dashboard --project examples/sample-next-app
```

The command opens the dashboard at its local URL. Pass `--no-open` to print the URL and open it yourself. Keep the terminal running while using the dashboard.

- **Scan project** refreshes runner detection and setup guidance after changes to the project's configuration.
- **Generate a unit test** uses the selected Vitest or Jest setup. Choose a source file and, optionally, a nearby test as a style example. Copilot receives only those selected files as source context.
- **Generate an end-to-end test** uses the project's Playwright setup. Enter a concrete starting route, a user flow, and an expected outcome. You can select a discovered App Router or Pages Router page to include its source as context. Verify the test folder matches the Playwright configuration, especially when `testDir` is computed or differs by browser project.
- **Review new test** shows the proposed path and added lines. **Save test** places unit tests beside their source and E2E tests in the selected Playwright folder. If a test filename already exists, the dashboard suggests a separate filename. After saving, run the corresponding project script. The new file must match the runner's test discovery rules.
- Select a unit or E2E script to run it from the project directory and stream its output. **Stop run** stops an active test process. The dashboard runs scripts with `CI=true` so compatible runners run once by default.
- **Existing test files** lists common test filenames and previews their source. Files with no recognizable unit or E2E path are grouped under **Other test files**.

Scanning, source preview, and test execution work without Copilot sign-in. Generation uses the Copilot CLI sign-in.

### Try Playwright generation in the sample app

Inside the sample app directory, run `npm install` and `npx playwright install chromium`. In the dashboard, select the home page as context, describe clicking **About**, and set the expected outcome to seeing the **About the sample store** heading. Review and save the draft, then select **Run E2E tests**. The sample Playwright config starts the app on port 3100 and uses that server as its `baseURL`.
