#!/usr/bin/env node
/**
 * PostToolUse hook: runs Prettier over the file Claude just wrote or edited.
 *
 * Only files `npm run format` covers are touched (src/**\/*.{ts,tsx,css,json}),
 * and only when the committed version of the file is already Prettier-clean.
 * Dozens of files under src/ predate the formatter; reformatting one of them
 * whole because Claude changed a line would bury that line in noise. A file
 * git does not track yet is always formatted.
 *
 * It never fails the tool call: on any doubt it exits 0 and leaves the file
 * exactly as Claude wrote it.
 */

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(fileURLToPath(import.meta.url), "../../..");
const FORMATTED = /^src\/.+\.(ts|tsx|css|json)$/;

const readPayload = () => {
  try {
    return JSON.parse(readFileSync(0, "utf8"));
  } catch {
    return null;
  }
};

const payload = readPayload();
const target =
  payload?.tool_response?.filePath ?? payload?.tool_input?.file_path;
if (typeof target !== "string" || target.length === 0) process.exit(0);

const relative = path
  .relative(repoRoot, path.resolve(repoRoot, target))
  .split(path.sep)
  .join("/");
if (!FORMATTED.test(relative)) process.exit(0);

let prettierBin;
try {
  prettierBin = createRequire(import.meta.url).resolve(
    "prettier/bin/prettier.cjs"
  );
} catch {
  process.exit(0);
}

const runPrettier = (args, input) =>
  spawnSync(process.execPath, [prettierBin, ...args], {
    cwd: repoRoot,
    input,
    encoding: "utf8",
  });

const committed = spawnSync("git", ["show", `HEAD:${relative}`], {
  cwd: repoRoot,
  encoding: "utf8",
  maxBuffer: 16 * 1024 * 1024,
});

if (committed.status === 0) {
  const check = runPrettier(
    ["--check", "--stdin-filepath", relative],
    committed.stdout
  );
  if (check.status !== 0) process.exit(0);
}

runPrettier(["--write", "--ignore-unknown", relative]);
process.exit(0);
