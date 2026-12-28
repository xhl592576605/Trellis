import fs from "node:fs";
import path from "node:path";
import type { TemplateHashes } from "../types/migration.js";
import { computeHash, loadHashes, saveHashes } from "./template-hash.js";

/** Map a current template to its pre-0.11 installation path, never a user-supplied ID. */
export function legacyEntry(file: string): string | undefined {
  if (/^\.[\w-]+\/skills\/tl-/.test(file))
    return file.replace("/skills/tl-", "/skills/trellis-");
  if (!/^\.[\w-]+\/(commands|prompts|workflows)\/tl-/.test(file)) return;
  if (/^\.(agent|kilocode|github)\//.test(file))
    return file.replace("/tl-", "/");
  if (
    /^\.(claude|codebuddy|factory|gemini|opencode|zcode)\//.test(file) &&
    file !== ".opencode/commands/tl-memory-model.md"
  ) {
    return file.replace("/tl-", "/trellis/");
  }
  return file.replace("/tl-", "/trellis-");
}

function matches(
  root: string,
  file: string,
  hash: string | undefined,
): boolean {
  const full = path.join(root, file);
  return (
    !!hash &&
    fs.lstatSync(full, { throwIfNoEntry: false })?.isFile() === true &&
    fs.realpathSync(full) === full &&
    computeHash(fs.readFileSync(full, "utf8")) === hash
  );
}

// Keep a customized skill and all its resources together. Resolve candidates
// from the platform templates, never by walking and deleting a prefix.
export function planLegacyEntries(
  cwd: string,
  templates: Map<string, string>,
  hashes: TemplateHashes,
  skip: string[],
): Map<string, string>[] {
  const root = fs.realpathSync(cwd);
  const groups = new Map<string, Map<string, string>>();
  for (const file of templates.keys()) {
    const old = legacyEntry(file);
    if (!old) continue;
    const key = old.match(/^.*\/skills\/[^/]+\//)?.[0] ?? old;
    const group = groups.get(key) ?? new Map<string, string>();
    group.set(old, file);
    groups.set(key, group);
  }
  const pending: Map<string, string>[] = [];
  for (const [key, group] of groups) {
    const skill = key.endsWith("/");
    const entry = skill ? key + "SKILL.md" : key;
    if (!group.has(entry) || !fs.existsSync(path.join(root, entry))) continue;
    const files = [...group.keys()];
    if (
      files.some((file) =>
        skip.some(
          (prefix) =>
            file === prefix || file.startsWith(prefix.replace(/\/$/, "") + "/"),
        ),
      )
    )
      continue;
    if (
      skill &&
      Object.keys(hashes).some(
        (file) => file.startsWith(key) && !group.has(file),
      )
    )
      continue;
    if (
      files.some(
        (file) =>
          fs.lstatSync(path.join(root, file), { throwIfNoEntry: false }) &&
          !matches(root, file, hashes[file]),
      )
    ) {
      console.warn("Keeping customized or unverified legacy entry: " + key);
      continue;
    }
    pending.push(group);
  }
  return pending;
}

/** Run after the normal backup and writes, including interactive conflict resolution. */
export function retireLegacyEntries(
  cwd: string,
  groups: Map<string, string>[],
  templates: Map<string, string>,
  hashes: TemplateHashes,
): void {
  const root = fs.realpathSync(cwd);
  const retired = new Set<string>();
  for (const group of groups) {
    if (
      ![...group].every(([old, file]) => {
        const expected = templates.get(file);
        return (
          expected !== undefined &&
          matches(root, file, computeHash(expected)) &&
          (!fs.lstatSync(path.join(root, old), { throwIfNoEntry: false }) ||
            matches(root, old, hashes[old]))
        );
      })
    )
      continue;
    for (const old of group.keys()) {
      const full = path.join(root, old);
      if (!matches(root, old, hashes[old])) continue;
      fs.unlinkSync(full);
      retired.add(old);
      // Leave unrelated files and shared platform roots in place.
      let dir = path.dirname(full);
      while (
        path.relative(root, dir).split(path.sep).length > 2 &&
        !fs.readdirSync(dir).length
      ) {
        fs.rmdirSync(dir);
        dir = path.dirname(dir);
      }
    }
  }
  if (retired.size) {
    saveHashes(
      cwd,
      Object.fromEntries(
        Object.entries(loadHashes(cwd)).filter(([file]) => !retired.has(file)),
      ),
    );
    console.log(
      "Removed " + retired.size + " verified legacy skill and command files.",
    );
  }
}
