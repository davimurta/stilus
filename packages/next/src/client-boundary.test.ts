import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = dirname(fileURLToPath(import.meta.url));

/** Every module a browser entry pulls in, following relative imports. */
function reachable(entry: string): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const visit = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    const code = readFileSync(file, "utf8");
    for (const match of code.matchAll(/(?:import|export)[^"']*?from\s*["']([^"']+)["']/g)) {
      // Type-only imports are erased at build time and never reach the bundle.
      if (/^(import|export)\s+type\s/.test(match[0])) continue;
      const specifier = match[1] ?? "";
      if (!specifier.startsWith(".")) {
        packages.add(specifier);
        continue;
      }
      const base = resolve(dirname(file), specifier).replace(/\.js$/, "");
      const candidates = [`${base}.ts`, `${base}.tsx`, resolve(base, "index.ts")];
      const found = candidates.find((candidate) => {
        try {
          readFileSync(candidate);
          return true;
        } catch {
          return false;
        }
      });
      if (found) visit(found);
    }
  };
  visit(resolve(src, entry));
  return { files, packages };
}

describe("browser entries", () => {
  for (const entry of ["client/index.ts", "client/loader-entry.ts"]) {
    it(`${entry} never pulls in the database or server code`, () => {
      const { files, packages } = reachable(entry);
      expect(files.size).toBeGreaterThan(0);
      expect([...packages]).not.toContain("@davimurta/stilus-store");
      expect([...packages]).not.toContain("postgres");
      expect([...packages]).not.toContain("next/cache.js");
      const names = [...files].map((file) => file.slice(src.length + 1));
      expect(names).not.toContain("database-texts.ts");
      expect(names).not.toContain("server.ts");
      expect(names).not.toContain("handlers.ts");
    });
  }
});
