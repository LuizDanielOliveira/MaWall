import { rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(packageRoot, "dist");

if (dist !== resolve(packageRoot, "dist") || dirname(dist) !== packageRoot) {
  throw new Error("offline_sync_dist_path_outside_package");
}

await rm(dist, { force: true, recursive: true });
