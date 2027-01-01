import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const targets = new Map([
  ["aarch64-apple-darwin", ["darwin", "arm64"]],
  ["x86_64-apple-darwin", ["darwin", "amd64"]],
  ["x86_64-pc-windows-msvc", ["windows", "amd64"]],
  ["aarch64-pc-windows-msvc", ["windows", "arm64"]],
]);
const target = process.env.TAURI_ENV_TARGET_TRIPLE;
if (!targets.has(target)) throw Error("Unsupported Tauri target " + target);
const [GOOS, GOARCH] = targets.get(target);
const dir = join(root, "src-tauri", "binaries");
mkdirSync(dir, { recursive: true });
const suffix = GOOS === "windows" ? ".exe" : "";
const output = join(dir, "byteday-tsnet-" + target + suffix);
execFileSync(
  "go",
  ["build", "-mod=readonly", "-trimpath", "-buildvcs=false", "-o", output, "."],
  {
    cwd: join(root, "tsnet"),
    env: { ...process.env, GOOS, GOARCH, CGO_ENABLED: "0", GOWORK: "off" },
    stdio: "inherit",
  },
);

