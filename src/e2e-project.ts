import { posix } from "node:path";
import { readProjectFile } from "./project-files.js";

export function discoverRoutes(sources: string[]) {
  const routes: { path: string; source: string }[] = [];
  for (const source of sources) {
    const [router, ...segments] = source.replace(/^src\//, "").split("/");
    const filename = segments.pop()?.replace(/\.[^.]+$/, "");
    if (router === "app" && filename === "page") {
      if (segments.some((part) => part.startsWith("_") || part.startsWith("@") || /^\(\.{1,3}\)/.test(part))) continue;
      const path = segments.filter((part) => !/^\(.*\)$/.test(part)).join("/");
      routes.push({ path: `/${path}`, source });
    } else if (router === "pages" && filename && segments[0] !== "api" &&
        (segments.length > 0 || !/^(_app|_document|_error|404|500)$/.test(filename))) {
      if (filename !== "index") segments.push(filename);
      routes.push({ path: `/${segments.join("/")}`, source });
    }
  }
  return routes.sort((a, b) => a.path.localeCompare(b.path));
}

export function normalizeTestDirectory(value: string): string | undefined {
  const path = value.trim().replaceAll("\\", "/");
  if (!path || path.length > 240 || path.startsWith("/")) return undefined;
  const parts = path.split("/").filter((part) => part && part !== ".");
  if (parts.some((part) => part.startsWith(".") || /[<>:"|?*\x00-\x1f]|[. ]$/.test(part) ||
      /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part) || part.toLowerCase() === "node_modules")) {
    return undefined;
  }
  return parts.join("/") || ".";
}

export async function suggestE2eDirectory(root: string, configs: string[]) {
  const [config] = configs;
  if (config && configs.length === 1) {
    const content = await readProjectFile(root, config).catch(() => "");
    // Offer a suggestion for a literal testDir. Dynamic configurations can be entered in the dashboard.
    const directories = [...new Set([...content.matchAll(/\btestDir\s*:\s*(["'])([^"'\r\n]+)\1/g)].map((match) => match[2]))];
    if (directories.length === 1) {
      const path = normalizeTestDirectory(directories[0]);
      if (path) return path;
    }
  }
  return "tests/e2e";
}

export function e2eTestPath(directory: string, route: string, existing: Iterable<string>): string {
  const slug = route.split(/[?#]/)[0].toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 55) || "home";
  const used = new Set([...existing].map((path) => path.toLowerCase()));
  let path = posix.join(directory, `${slug}.e2e.spec.ts`);
  for (let attempt = 2; used.has(path.toLowerCase()); attempt++) {
    path = posix.join(directory, `${slug}-${attempt}.e2e.spec.ts`);
  }
  return path;
}
