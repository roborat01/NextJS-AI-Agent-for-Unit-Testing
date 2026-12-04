import { execFile, spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { stripVTControlCharacters } from "node:util";

export function stopProcess(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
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

export function projectCommand(manager: string, script: string, appendCoverage: boolean) {
  if (!["npm", "pnpm", "yarn", "bun"].includes(manager) || !/^[a-z\d][\w.:-]*$/i.test(script)) {
    throw new Error("Choose an available project script.");
  }
  const args = ["run", script];
  if (appendCoverage) {
    if (manager === "npm") args.push("--");
    args.push("--coverage");
  }
  return { manager, args, command: [manager, ...args].join(" ") };
}

export function startProjectCommand(root: string, { manager, args, command }: ReturnType<typeof projectCommand>) {
  const windows = process.platform === "win32";
  const options: SpawnOptions = {
    cwd: root,
    detached: !windows,
    windowsHide: true,
    env: { ...process.env, CI: "true" },
    stdio: ["ignore", "pipe", "pipe"],
  };
  return windows ? spawn(command, { ...options, shell: true }) : spawn(manager, args, options);
}

export async function runProjectCheck(root: string, command: ReturnType<typeof projectCommand>, onChild: (child: ChildProcess | undefined) => void) {
  const child = startProjectCommand(root, command);
  onChild(child);
  let output = "";
  let timedOut = false;
  const append = (chunk: string) => { output = (output + stripVTControlCharacters(chunk)).slice(-3000); };
  for (const stream of [child.stdout!, child.stderr!]) stream.setEncoding("utf8").on("data", append);
  child.on("error", (error) => append(error.message));
  const timer = setTimeout(() => { timedOut = true; stopProcess(child); }, 90_000);
  try {
    return await new Promise<{ command: string; passed: boolean; output: string }>((resolve) => {
      child.once("close", (code) => resolve({
        command: command.command,
        passed: !timedOut && code === 0,
        output: timedOut ? output + "\nValidation timed out." : output,
      }));
    });
  } finally {
    clearTimeout(timer);
    onChild(undefined);
  }
}
