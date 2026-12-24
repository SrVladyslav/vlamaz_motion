// Builds every connector found in llm-connectors/ into its own target/ folder.
// A connector is any sub-folder with a connector.json and a Cargo.toml. Missing folders are fine.
import { existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "llm-connectors");
const found = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(dir, d.name)) : [];
let failed = 0;
for (const c of found) {
  if (!existsSync(join(c, "connector.json")) || !existsSync(join(c, "Cargo.toml"))) continue;
  console.log(`> building ${c}`);
  const r = spawnSync("cargo", ["build", "--release", "--manifest-path", join(c, "Cargo.toml"), "--target-dir", join(c, "target")], { stdio: "inherit", shell: false });
  if (r.status !== 0) {
    failed++;
    console.error(`! ${c} failed to build`);
  }
}
process.exit(failed ? 1 : 0);
