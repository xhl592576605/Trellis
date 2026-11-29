import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";

import {
  candidate,
  readJson,
  type Candidate,
  type LedgerStore,
} from "./store.js";

const config = z.object({
  ledger: z
    .object({
      fetch: z
        .object({
          script: z.string().trim().min(1),
          args: z.array(z.string()).default([]),
        })
        .optional(),
    })
    .optional(),
});

export function fetchCandidates(
  store: LedgerStore,
  args: string[],
): Candidate[] {
  const configPath = path.join(store.projectDir, "config.yaml");
  const settings = fs.existsSync(configPath)
    ? config.parse(parse(fs.readFileSync(configPath, "utf8")) ?? {}).ledger
        ?.fetch
    : undefined;
  if (!settings)
    throw new Error(`Configure ledger.fetch.script in ${configPath} first.`);

  const executable = path.resolve(store.codeRoot, settings.script);
  const result = spawnSync(executable, [...settings.args, ...args], {
    cwd: store.codeRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 16 * 1024 * 1024,
    timeout: 60_000,
    windowsHide: true,
  });
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error)
    throw new Error(`Ledger fetch failed: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(
      `Ledger fetch exited with ${result.signal ?? result.status}.`,
    );
  }
  return candidate
    .array()
    .parse(readJson(result.stdout, "ledger fetch output"));
}
