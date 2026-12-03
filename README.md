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

To try a reviewed draft, save it as `lib/format-price.test.ts` inside the sample app and run `npm run test:unit`.

## Planned dashboard

The dashboard will show a project overview, a unit and E2E readiness checklist, and setup guidance tailored to the detected package manager and runners. Separate unit and E2E actions will lead to a proposed test diff, followed by save and run controls. A filterable test-file list, source viewer, and run output will support reviewing existing tests.
