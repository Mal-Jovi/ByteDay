import { execFileSync } from "node:child_process";
import { signingPlan } from "./signing.mjs";
const plan = signingPlan(process.platform, process.env);
execFileSync(
  process.execPath,
  ["node_modules/@tauri-apps/cli/tauri.js", "build", ...plan.args],
  { stdio: "inherit" },
);
for (const [program, ...args] of plan.checks)
  execFileSync(program, args, { stdio: "inherit" });
