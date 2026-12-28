import { existsSync } from "node:fs";
import { basename, delimiter, join } from "node:path";
import process from "node:process";

export function memoryLauncher(cliFile) {
  if (cliFile) {
    const node = /^node(?:\.exe)?$/i.test(basename(process.execPath))
      ? process.execPath
      : "node";
    return [node, cliFile];
  }
  if (process.platform !== "win32") return ["trellis-wiki"];
  // npm's Windows launcher is a .cmd file. Use Node directly to avoid a shell.
  for (const directory of (process.env.PATH ?? "")
    .split(delimiter)
    .filter(Boolean)) {
    const bin = join(
      directory,
      "node_modules",
      "trellis-wiki",
      "bin",
      "trellis.js",
    );
    if (existsSync(bin)) return ["node.exe", bin];
  }
  return [];
}
