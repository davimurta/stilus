// Next keeps fetched data in <distDir>/cache/fetch-cache across builds. The e2e database is
// recreated on every run, so a cached text map from a previous run must not survive.
import { rmSync } from "node:fs";
import { join } from "node:path";

const distDir = process.argv[2];
if (!distDir) throw new Error("Usage: clear-fetch-cache.ts <distDir>");
rmSync(join("apps/example-site", distDir, "cache", "fetch-cache"), {
  recursive: true,
  force: true,
});
