# Run the bundled example

Use the sample Next.js project in [`examples/sample-next-app`](examples/sample-next-app) to try Vitest and Playwright. The sample uses Vitest 5, which may require a newer Node.js version than the CLI. Check the [Next.js Vitest prerequisites](https://nextjs.org/docs/app/guides/testing/vitest#manual-setup).

## Start the dashboard

Run these commands from the tool repository root in PowerShell:

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd --prefix examples/sample-next-app install --package-lock=false
npm.cmd --prefix examples/sample-next-app exec -- playwright install chromium
node dist/cli.js dashboard --project examples/sample-next-app
```

## Try a unit test

Choose **Run unit tests** to run the existing Vitest suite. To draft another test, select `lib/format-price.ts` in **Generate a unit test**. The file formats prices stored as cents. Review the draft, save it, and run the suite again.

You can also print a draft from the terminal. Run this from the tool repository root in a separate terminal:

```powershell
node dist/cli.js draft-unit lib/format-price.ts --project examples/sample-next-app
```

## Try a Playwright test

In **Generate an end-to-end test**, select the home page as context, describe clicking **About**, and enter **About the sample store** as the heading you expect to see. Review and save the draft, then choose **Run E2E tests**. The sample Playwright config starts the app on port 3100 and uses it as its `baseURL`.

Generating drafts requires [Copilot CLI sign-in](README.md#first-run).
