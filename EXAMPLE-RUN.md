# Run the bundled examples

Use the [sample store](examples/sample-next-app) for a quick introduction, or the [task board](examples/task-board-app) for form validation, combined filters, task transitions, and browser persistence. Both samples use Vitest 5. Check the [Next.js Vitest prerequisites](https://nextjs.org/docs/app/guides/testing/vitest#manual-setup).

## Task board

Install dependencies, run the baseline suites, and open the agent from the library repository root:

```powershell
npm.cmd ci
npm.cmd run build
pnpm.cmd --dir examples/task-board-app install --frozen-lockfile
pnpm.cmd --dir examples/task-board-app exec playwright install chromium
pnpm.cmd --dir examples/task-board-app run test:unit
pnpm.cmd --dir examples/task-board-app run test:e2e
node dist/cli.js dashboard --project examples/task-board-app
```

Playwright starts the board on port 3110. To explore it by hand, run `pnpm.cmd --dir examples/task-board-app run dev --port 3110` and open the local URL printed by Next.js. The board runs without a database or external API.

| Workflow | A case to try |
| --- | --- |
| **Draft a new unit test** | Select `lib/tasks.ts` and its nearby example. Ask for a test that rejects a duplicate when the title differs only in capitalization and surrounding spaces. |
| **Draft selected files** | Run the unit suite with coverage first, then find candidates. `lib/tasks.ts` has uncovered rules, and `lib/board-storage.ts` has no seeded unit tests. Try drafting a test for an invalid saved board. |
| **Generate an end-to-end test** | Start on `/`. Add a task, move it through To do → In progress → Done, reopen it, and assert that it returns to To do after reload. The starter E2E tests already cover creating, filtering, and restoring a task. |

The app's **Board rules** page describes the expected behavior you can supply to Copilot.

## Sample store

### Start the dashboard

Run these commands from the tool repository root in PowerShell:

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd --prefix examples/sample-next-app install --package-lock=false
npm.cmd --prefix examples/sample-next-app exec -- playwright install chromium
node dist/cli.js dashboard --project examples/sample-next-app
```

### Try a unit test

Choose **Run unit tests** to run the existing Vitest suite. To draft another test, select `lib/format-price.ts` in **Generate a unit test**. The file formats prices stored as cents. Review the draft, save it, and run the suite again.

You can also print a draft from the terminal. Run this from the tool repository root in a separate terminal:

```powershell
node dist/cli.js draft-unit lib/format-price.ts --project examples/sample-next-app
```

### Try a Playwright test

In **Generate an end-to-end test**, select the home page as context, describe clicking **About**, and enter **About the sample store** as the heading you expect to see. Review and save the draft, then choose **Run E2E tests**. The sample Playwright config starts the app on port 3100 and uses it as its `baseURL`.

Generating drafts requires [Copilot CLI sign-in](README.md#first-run).
