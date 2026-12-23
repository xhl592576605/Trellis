/** Resolve only the wiki bound to the current Desktop workspace. */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { homedir } from "node:os";

const CONFIG_FILENAME = ".treills.conf.json";

function validateProjectName(name) {
  if (typeof name !== "string" || !name || name !== name.trim() ||
      /[/\\:*?"<>|]/.test(name) || Array.from(name).some((c) => c.charCodeAt(0) < 32) || name.endsWith(".") ||
      [".", "..", ".git", ".runtime", ".trellis"].includes(name.toLowerCase()) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
    throw new Error(
      "invalid project name " + JSON.stringify(name) + "; expected one non-reserved directory name",
    );
  }
  return name;
}

function canonicalPath(value) {
  return realpathSync(resolve(value));
}

function assertProjectDirectory(storageRoot, projectDir) {
  if (dirname(canonicalPath(projectDir)) !== canonicalPath(storageRoot)) {
    throw new Error("external project directory escapes storage root: " + projectDir);
  }
}

function checkBinding(projectDir, project, codeRoot, gitCommonDir) {
  const bindingPath = join(projectDir, "project.json");
  let binding;
  try {
    binding = JSON.parse(readFileSync(bindingPath, "utf8"));
  } catch (error) {
    throw new Error("cannot read project binding " + bindingPath + ": " + error.message);
  }
  if (!binding || binding.name !== project || typeof binding.codeRoot !== "string" || !isAbsolute(binding.codeRoot)) {
    throw new Error("invalid project binding: " + bindingPath);
  }
  const currentRoot = canonicalPath(codeRoot);
  // Git identity remains authoritative even if another repository replaces a checkout.
  if (binding.gitCommonDir !== undefined) {
    if (typeof binding.gitCommonDir !== "string" || !isAbsolute(binding.gitCommonDir) ||
        gitCommonDir !== canonicalPath(binding.gitCommonDir)) {
      throw new Error("external project is bound to a different project: " + bindingPath);
    }
  } else if (canonicalPath(binding.codeRoot) !== currentRoot) {
    throw new Error("external project is bound to a different project: " + bindingPath);
  }
}

export function readExternalStore(codeRoot, gitCommonDir) {
  const configPath = join(codeRoot, CONFIG_FILENAME);
  if (!existsSync(configPath)) return null;
  try {
    const raw = JSON.parse(readFileSync(configPath, "utf8"));
    if (!raw || typeof raw.storage !== "string" || !raw.storage.trim()) {
      throw new Error("storage must be a non-empty string");
    }
    const project = validateProjectName(raw.project);
    const storageValue = raw.storage;
    if (storageValue.startsWith("~") && storageValue !== "~" && !/^~[/\\]/.test(storageValue)) {
      throw new Error("storage supports only ~ or ~/directory home expansion");
    }
    const expanded = storageValue === "~" ? homedir() : /^~[/\\]/.test(storageValue)
      ? join(homedir(), storageValue.slice(2)) : storageValue;
    const storageRoot = canonicalPath(isAbsolute(expanded) ? expanded : resolve(codeRoot, expanded));
    const projectDir = join(storageRoot, project);
    if (!statSync(projectDir).isDirectory()) throw new Error("external project dir is not a directory");
    assertProjectDirectory(storageRoot, projectDir);
    checkBinding(projectDir, project, codeRoot, gitCommonDir);
    return { projectDir };
  } catch (error) {
    throw new Error("unusable root config " + configPath + ": " + error.message);
  }
}
