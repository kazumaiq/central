import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

function collectJsFiles(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      collectJsFiles(full, acc);
    } else if (entry.endsWith(".js") || entry.endsWith(".mjs")) {
      acc.push(full);
    }
  }
  return acc;
}

const files = [
  ...collectJsFiles("src"),
  ...collectJsFiles("scripts"),
  ...(statSync("tests", { throwIfNoEntry: false }) ? collectJsFiles("tests") : [])
];

for (const file of files) {
  execFileSync(process.execPath, ["--check", file], { stdio: "inherit" });
}

console.log(`Syntax check passed for ${files.length} files.`);
