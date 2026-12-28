/**
 * Shared utilities for platform configurators.
 *
 * Extracted here to avoid circular dependencies (index.ts imports configurators,
 * configurators cannot import from index.ts).
 */

import type { TemplateContext } from "../types/ai-tools.js";

/**
 * Per-platform configure options threaded from `trellis init` flags.
 * Defined here (not in index.ts) so configurators can reference it without
 * a circular import.
 */
export interface PlatformConfigureOptions {
  /**
   * Claude Code only: install the opt-in Trellis statusLine
   * (`trellis init --with-statusline`). Off by default — see
   * `configureClaude` in `claude.ts`.
   */
  withStatusline?: boolean;
}

/**
 * Module-level resolved Python command, set by the init flow after probing.
 *
 * Windows commonly has Python under one of: `python`, `python3`, `py -3` —
 * which one works varies by installer (python.org / Microsoft Store / py
 * launcher). `init.ts` detects which is available, then calls
 * `setResolvedPythonCommand` so all subsequent template / configurator writes
 * use the resolved value instead of the platform default.
 *
 * If unset (e.g. unit tests bypass init), `getPythonCommandForPlatform` falls
 * back to the static platform default (`python` on Windows, `python3`
 * elsewhere) — preserving legacy behavior.
 */
let resolvedPythonCommand: string | null = null;

export function setResolvedPythonCommand(cmd: string): void {
  const trimmed = cmd.trim();
  resolvedPythonCommand = trimmed || null;
}

/** Test helper — clear the resolved cache between unit tests. */
export function resetResolvedPythonCommand(): void {
  resolvedPythonCommand = null;
}

/**
 * Get the Python command for the host platform.
 *
 * Returns the resolved command if `setResolvedPythonCommand` has been called;
 * otherwise the static platform default — Windows: `python`, others:
 * `python3`. Pass an explicit `platform` arg only for unit tests (it bypasses
 * the resolved cache).
 */
export function getPythonCommandForPlatform(
  platform?: NodeJS.Platform,
): string {
  if (platform === undefined && resolvedPythonCommand) {
    return resolvedPythonCommand;
  }
  const target = platform ?? process.platform;
  return target === "win32" ? "python" : "python3";
}

/**
 * Replace literal `python3` with the resolved Python command, excluding
 * shebang lines.
 *
 * Applied at init/update write time so that all file types (including .py,
 * .md, .toml, .json) get the correct command for the host platform without
 * template-level changes.
 *
 * No-op when the resolved command is `python3` (the template default).
 * Idempotent: running it twice produces the same result.
 */
export function replacePythonCommandLiterals(content: string): string {
  if (content.includes("# {{EXTERNAL_STORE_BOOTSTRAP}}")) {
    // The inlined definitions replace these template-only typing imports.
    // Keeping both declares distinct ExternalStore return types to Pyright.
    content = content.replace(
      /from typing import TYPE_CHECKING\r?\n\r?\nif TYPE_CHECKING:\r?\n {4}from common\.external_store import [^\r\n]+\r?\n\r?\n/,
      "",
    );
    content = content.replace(
      "# {{EXTERNAL_STORE_BOOTSTRAP}}",
      getExternalStoreBootstrap("py"),
    );
  }
  const target = getPythonCommandForPlatform();
  if (target === "python3") return content;
  return content
    .split("\n")
    .map((line) =>
      line.startsWith("#!") ? line : line.replaceAll("python3", target),
    )
    .join("\n");
}

/**
 * Resolve platform-specific placeholders in template content.
 *
 * When called without a context, only resolves {{PYTHON_CMD}} (legacy behavior
 * for settings.json, hooks.json, etc.).
 *
 * When called with a TemplateContext, additionally resolves:
 * - {{CMD_REF:name}}         → platform-specific command reference
 * - {{EXECUTOR_AI}}          → AI executor description
 * - {{USER_ACTION_LABEL}}    → user action label
 * - {{CLI_FLAG}}             → platform cli flag (e.g. "claude", "codex")
 * - {{#FLAG}}...{{/FLAG}}    → conditional include (when FLAG is true)
 * - {{^FLAG}}...{{/FLAG}}    → negated conditional (when FLAG is false)
 *
 * Supported conditional flags: AGENT_CAPABLE, HAS_HOOKS
 */
// Pre-compiled regexes for placeholder resolution
const RE_PYTHON_CMD = /\{\{PYTHON_CMD\}\}/g;
const RE_CMD_REF = /\{\{CMD_REF:([\w][\w-]*)\}\}/g;
const RE_EXECUTOR_AI = /\{\{EXECUTOR_AI\}\}/g;
const RE_USER_ACTION_LABEL = /\{\{USER_ACTION_LABEL\}\}/g;
const RE_CLI_FLAG = /\{\{CLI_FLAG\}\}/g;
const RE_BLANK_LINES = /\n{3,}/g;

const CONDITIONAL_FLAGS = ["AGENT_CAPABLE", "HAS_HOOKS"] as const;
const CONDITIONAL_REGEXES = Object.fromEntries(
  CONDITIONAL_FLAGS.map((flag) => [
    flag,
    {
      pos: new RegExp(
        `\\{\\{#${flag}\\}\\}([\\s\\S]*?)\\{\\{/${flag}\\}\\}`,
        "g",
      ),
      neg: new RegExp(
        `\\{\\{\\^${flag}\\}\\}([\\s\\S]*?)\\{\\{/${flag}\\}\\}`,
        "g",
      ),
    },
  ]),
) as Record<(typeof CONDITIONAL_FLAGS)[number], { pos: RegExp; neg: RegExp }>;

export function resolvePlaceholders(
  content: string,
  context?: TemplateContext,
): string {
  let result = replacePythonCommandLiterals(
    content.replace(RE_PYTHON_CMD, getPythonCommandForPlatform()),
  );

  if (!context) return result;

  // Simple substitutions
  result = result.replace(RE_CMD_REF, (_match, name: string) => {
    const syntax = context.cmdRefPrefix.replace(
      /(?:desktop-)?trellis[:-]$/,
      "",
    );
    return syntax + "tl-" + name;
  });
  result = result.replace(RE_EXECUTOR_AI, context.executorAI);
  result = result.replace(RE_USER_ACTION_LABEL, context.userActionLabel);
  result = result.replace(RE_CLI_FLAG, context.cliFlag);

  // Conditional blocks
  const flagValues: Record<(typeof CONDITIONAL_FLAGS)[number], boolean> = {
    AGENT_CAPABLE: context.agentCapable,
    HAS_HOOKS: context.hasHooks,
  };

  for (const flag of CONDITIONAL_FLAGS) {
    const value = flagValues[flag];
    const { pos, neg } = CONDITIONAL_REGEXES[flag];
    // Reset lastIndex for global regexes reused across calls
    pos.lastIndex = 0;
    neg.lastIndex = 0;
    result = result.replace(pos, value ? "$1" : "");
    result = result.replace(neg, value ? "" : "$1");
  }

  // Clean up blank lines left by removed conditional blocks
  result = result.replace(RE_BLANK_LINES, "\n\n");

  return result;
}

/**
 * Resolve placeholders for files written under `.agents/skills/` (the shared
 * Agent Skills directory consumed by multiple platforms via the upstream
 * `.agents/skills/` workspace alias — Codex, Gemini CLI 0.40+, etc.).
 *
 * Identical to {@link resolvePlaceholders} except that {@link CMD_REF} is
 * rendered in a platform-neutral form (`` `name` (Trellis command) ``)
 * instead of substituting a platform-specific prefix. This is the only
 * placeholder that varies between platforms in the auto-triggered skill templates
 * from `common/skills/`, so
 * neutralizing it makes the rendered SKILL.md files byte-identical regardless
 * of which Trellis configurator wrote them — eliminating the
 * "last-writer-wins" collision when both Codex and Gemini target
 * `.agents/skills/`.
 *
 * `{{CLI_FLAG}}`, `{{EXECUTOR_AI}}`, `{{USER_ACTION_LABEL}}`, conditionals,
 * and `{{PYTHON_CMD}}` are still resolved from the platform context. The
 * shared skills do not use those placeholders, so they remain platform-
 * neutral. Codex-only skill files (e.g. `trellis-continue/SKILL.md`,
 * `trellis-finish-work/SKILL.md` written via `resolveAllAsSkillsNeutral`) DO
 * use `{{CLI_FLAG}}` / `{{PYTHON_CMD}}` and resolve to Codex-correct values
 * — no other platform writes those files, so byte-identity is not required.
 */
export function resolvePlaceholdersNeutral(
  content: string,
  context?: TemplateContext,
): string {
  let result = replacePythonCommandLiterals(
    content.replace(RE_PYTHON_CMD, getPythonCommandForPlatform()),
  );

  if (!context) return result;

  // Shared .agents skills may run under a different host than their installer.
  result = result.replace(
    /(--mode phase --step \S+) --platform {{CLI_FLAG}}/g,
    "$1",
  );
  // Neutral form for the only collision-causing placeholder
  result = result.replace(
    RE_CMD_REF,
    (_match, name: string) => `\`tl-${name}\` (Trellis command)`,
  );
  result = result.replace(RE_EXECUTOR_AI, context.executorAI);
  result = result.replace(RE_USER_ACTION_LABEL, context.userActionLabel);
  result = result.replace(RE_CLI_FLAG, context.cliFlag);

  // Conditional blocks (resolved per platform — none of the auto-triggered
  // shared skills use conditionals, but Codex-only command-as-skill files might in future).
  const flagValues: Record<(typeof CONDITIONAL_FLAGS)[number], boolean> = {
    AGENT_CAPABLE: context.agentCapable,
    HAS_HOOKS: context.hasHooks,
  };

  for (const flag of CONDITIONAL_FLAGS) {
    const value = flagValues[flag];
    const { pos, neg } = CONDITIONAL_REGEXES[flag];
    pos.lastIndex = 0;
    neg.lastIndex = 0;
    result = result.replace(pos, value ? "$1" : "");
    result = result.replace(neg, value ? "" : "$1");
  }

  result = result.replace(RE_BLANK_LINES, "\n\n");

  return result;
}

// ---------------------------------------------------------------------------
// Template wrapping utilities
// ---------------------------------------------------------------------------

/** Skill description registry — maps template name to auto-trigger description. */
const SKILL_DESCRIPTIONS: Record<string, string> = {
  start:
    "Initializes an AI development session by reading workflow guides, developer identity, git status, active tasks, and project guidelines from .trellis/. Classifies incoming tasks and routes to brainstorm, direct edit, or task workflow. Use when beginning a new coding session, resuming work, starting a new task, or re-establishing project context.",
  continue:
    "Resume work on the current task. Loads the workflow Phase Index, figures out which phase/step to pick up at, then pulls the step-level detail via get_context.py --mode phase. Use when coming back to an in-progress task and you need to know what to do next.",
  "finish-work":
    "Wrap up the current session: verify quality and authorization before archiving and recording a journal. Use when done coding and ready to end the session.",
  "before-dev":
    "Discovers and injects project-specific coding guidelines from .trellis/spec/ before implementation begins. Reads spec indexes, pre-development checklists, and shared thinking guides for the target package. Use when starting a new coding task, before writing any code, switching to a different package, or needing to refresh project conventions and standards.",
  brainstorm:
    "Guides collaborative requirements discovery before implementation. Creates task directory, seeds PRD, groups independent decisions, researches technical choices, and converges on MVP scope. Use when requirements are unclear, there are multiple valid approaches, or the user describes a new feature or complex task.",
  check:
    "Comprehensive quality verification: spec compliance, lint, type-check, tests, cross-layer data flow, code reuse, and consistency checks. Use when code is written and needs quality verification, before committing changes, or to catch context drift during long sessions.",
  "break-loop":
    "Deep bug analysis to break the fix-forget-repeat cycle. Analyzes root cause category, why fixes failed, prevention mechanisms, and captures knowledge into specs. Use after fixing a bug to prevent the same class of bugs.",
  "update-spec":
    "Captures executable contracts and coding conventions into .trellis/spec/ documents. Use when learning something valuable from debugging, implementing, or discussion that should be preserved for future sessions.",
};

/**
 * Wrap resolved template content with YAML frontmatter for skill format.
 * Used by platforms that use SKILL.md (Codex, Kiro, Qoder, etc.).
 */
export function wrapWithSkillFrontmatter(
  name: string,
  content: string,
): string {
  // Look up description by base name (without trellis- prefix)
  const baseName = name.replace(/^(?:trellis|tl)-/, "");
  const description = SKILL_DESCRIPTIONS[baseName];
  if (!description) {
    throw new Error(
      `Missing skill description for "${baseName}". Add it to SKILL_DESCRIPTIONS in shared.ts.`,
    );
  }
  return `---\nname: ${name}\ndescription: "${description}"\n---\n\n${content}`;
}

/**
 * One-line blurbs shown in a `/` command palette — kept separate from
 * SKILL_DESCRIPTIONS, which is long prose aimed at the skill matcher.
 */
const COMMAND_DESCRIPTIONS: Record<string, string> = {
  start: "Initialize a Trellis development session.",
  continue: "Resume work on the current task at the correct phase.",
  "finish-work":
    "Wrap up the current session: quality gate, authorized archive and journal.",
};

/** Wrap resolved command content with YAML frontmatter (name + description). */
export function wrapWithCommandFrontmatter(
  name: string,
  content: string,
): string {
  const baseName = name.replace(/^(?:trellis|tl)-/, "");
  const description = COMMAND_DESCRIPTIONS[baseName];
  if (!description) {
    throw new Error(
      `Missing command description for "${baseName}". Add it to COMMAND_DESCRIPTIONS in shared.ts.`,
    );
  }
  // JSON.stringify produces a double-quoted YAML scalar, which is safe even
  // when the description contains a colon (an unquoted plain scalar cannot
  // contain ": " — some parsers reject it outright, e.g. Trae CLI's SlashCommand
  // schema; others silently truncate at the second colon).
  return `---\nname: ${name}\ndescription: ${JSON.stringify(
    description,
  )}\n---\n\n${content}`;
}

/**
 * Argument-hint values for commands that accept positional args.
 * Used by OMP platform's YAML frontmatter.
 */
const COMMAND_ARGUMENT_HINTS: Record<string, string> = {
  "finish-work": "[task-name]",
};

/**
 * Wrap resolved command content with OMP-style YAML frontmatter.
 * OMP uses `description` (required) + optional `argument-hint`.
 * The leading `# Title` heading from the source template is stripped
 * because OMP's frontmatter replaces its role.
 */
export function wrapWithOmpFrontmatter(name: string, content: string): string {
  const baseName = name.replace(/^(?:trellis|tl)-/, "");
  const description = COMMAND_DESCRIPTIONS[baseName];
  if (!description) {
    throw new Error(
      `Missing command description for "${baseName}". Add it to COMMAND_DESCRIPTIONS in shared.ts.`,
    );
  }
  // Strip leading H1 + blank line from template body
  const body = content.replace(/^# [^\n]+\n\n/, "");
  const hint = COMMAND_ARGUMENT_HINTS[baseName];
  // JSON.stringify produces a double-quoted YAML scalar, safe even when the
  // description contains a colon (see wrapWithCommandFrontmatter).
  const quotedDescription = JSON.stringify(description);
  const frontmatter = hint
    ? `---\ndescription: ${quotedDescription}\nargument-hint: ${JSON.stringify(
        hint,
      )}\n---`
    : `---\ndescription: ${quotedDescription}\n---`;
  return `${frontmatter}\n\n${body}`;
}

// ---------------------------------------------------------------------------
// Shared configurator helpers
// ---------------------------------------------------------------------------

import fs from "node:fs";
import path from "node:path";
import { computeHash, loadHashes } from "../utils/template-hash.js";
import { pathToFileURL } from "node:url";
import {
  renderWorkflowPaths,
  isExternalMode,
  resolveWorkflowDir,
} from "../utils/external-store.js";
import { ensureDir, writeFile } from "../utils/file-writer.js";
import {
  type CommonTemplate,
  getBundledSkillTemplates,
  getCommandTemplates,
  getSkillTemplates,
} from "../templates/common/index.js";
import {
  getSharedHookScriptsForPlatform,
  getExternalStoreBootstrap,
  type SharedHookPlatform,
} from "../templates/shared-hooks/index.js";

/** A resolved template ready to be written to disk. */
export interface ResolvedTemplate {
  name: string;
  content: string;
}

/** A resolved file inside a multi-file skill directory. */
export interface ResolvedSkillFile {
  /** POSIX path relative to the skills root, e.g. "trellis-meta/SKILL.md" */
  relativePath: string;
  content: string;
}

/**
 * Filter command templates based on platform capabilities.
 *
 * `start.md` is stripped only on platforms that are BOTH `agentCapable` AND
 * `hasHooks` — those platforms (Claude Code, Cursor, Kiro, Gemini, Qoder,
 * CodeBuddy, Copilot, Droid, Pi) have a SessionStart-style hook that
 * auto-injects the workflow overview, so a user-facing `start` would be
 * redundant.
 *
 * `agentCapable && !hasHooks` platforms (Codex, ZCode, OpenCode, Reasonix, Grok)
 * have no such hook (or use an out-of-band plugin), so they need the
 * user-invocable `trellis-start` skill / `start.md` command as fallback.
 * Snow is class-1 (`hasHooks: true`) with auto inject + project agents.
 * Agent-less platforms (Kilo, Antigravity, Devin) also keep `start` since
 * they rely entirely on user-triggered workflows.
 */
function filterCommands(
  templates: CommonTemplate[],
  ctx: TemplateContext,
): CommonTemplate[] {
  if (ctx.agentCapable && ctx.hasHooks) {
    return templates.filter((t) => t.name !== "start");
  }
  return templates;
}

/**
 * Resolve ALL templates as skills with trellis- prefix.
 * Used by skill-only platforms (Kiro, Qoder, Codex) where everything is a skill.
 *
 * `start` is filtered out on agent-capable platforms — the session-start hook
 * injects the workflow overview instead.
 */
export function resolveAllAsSkills(ctx: TemplateContext): ResolvedTemplate[] {
  const templates = [
    ...filterCommands(getCommandTemplates(), ctx),
    ...getSkillTemplates(),
  ];
  return templates.map((tmpl) => ({
    name: `trellis-${tmpl.name}`,
    content: wrapWithSkillFrontmatter(
      `trellis-${tmpl.name}`,
      resolvePlaceholders(tmpl.content, ctx),
    ),
  }));
}

/**
 * Resolve command templates as plain commands (no wrapping).
 * Used by "both" platforms for the user-ritual commands.
 *
 * `start` is filtered out on agent-capable platforms.
 */
export function resolveCommands(ctx: TemplateContext): ResolvedTemplate[] {
  return filterCommands(getCommandTemplates(), ctx).map((tmpl) => ({
    name: tmpl.name,
    content: resolvePlaceholders(tmpl.content, ctx),
  }));
}

/**
 * Resolve the auto-triggered skill templates from `common/skills/` with trellis- prefix + SKILL.md frontmatter.
 * Used by "both" platforms for the auto-triggered skills.
 */
export function resolveSkills(ctx: TemplateContext): ResolvedTemplate[] {
  return getSkillTemplates().map((tmpl) => ({
    name: `trellis-${tmpl.name}`,
    content: wrapWithSkillFrontmatter(
      `trellis-${tmpl.name}`,
      resolvePlaceholders(tmpl.content, ctx),
    ),
  }));
}

/**
 * Same as {@link resolveSkills} but uses {@link resolvePlaceholdersNeutral}
 * so the rendered SKILL.md files are byte-identical across any two platforms
 * that target `.agents/skills/`. Use this for shared `.agents/skills/`
 * writes (Gemini); platform-private skill roots should keep
 * {@link resolveSkills}.
 */
export function resolveSkillsNeutral(ctx: TemplateContext): ResolvedTemplate[] {
  return getSkillTemplates().map((tmpl) => ({
    name: `trellis-${tmpl.name}`,
    content: wrapWithSkillFrontmatter(
      `trellis-${tmpl.name}`,
      resolvePlaceholdersNeutral(tmpl.content, ctx),
    ),
  }));
}

/**
 * Same as {@link resolveAllAsSkills} but uses
 * {@link resolvePlaceholdersNeutral} for the shared common skills. The 2 command
 * templates (continue, finish-work) folded into the skill set still resolve
 * `{{CLI_FLAG}}` / `{{PYTHON_CMD}}` per platform — only Codex writes those
 * files into `.agents/skills/`, so byte-identity isn't required there.
 */
export function resolveAllAsSkillsNeutral(
  ctx: TemplateContext,
): ResolvedTemplate[] {
  const templates = [
    ...filterCommands(getCommandTemplates(), ctx),
    ...getSkillTemplates(),
  ];
  return templates.map((tmpl) => ({
    name: `trellis-${tmpl.name}`,
    content: wrapWithSkillFrontmatter(
      `trellis-${tmpl.name}`,
      resolvePlaceholdersNeutral(tmpl.content, ctx),
    ),
  }));
}

/**
 * Resolve multi-file built-in skills.
 *
 * Unlike workflow skills, bundled skills already contain their own SKILL.md
 * frontmatter and may include references/assets. They are still rendered
 * through placeholder resolution so init and update get byte-identical output.
 */
export function resolveBundledSkills(
  ctx: TemplateContext,
): ResolvedSkillFile[] {
  return getBundledSkillTemplates().flatMap((skill) =>
    skill.files.map((file) => ({
      relativePath: `${skill.name}/${file.relativePath}`,
      content: resolvePlaceholders(file.content, ctx),
    })),
  );
}

// ---------------------------------------------------------------------------
// Shared collectors
// ---------------------------------------------------------------------------

/** Collect skill files under a target root for update hash tracking. */
export function collectSkillTemplates(
  skillsRoot: string,
  skills: readonly { name: string; content: string }[],
  bundledSkills: readonly ResolvedSkillFile[] = [],
): Map<string, string> {
  const files = new Map<string, string>();
  for (const skill of skills) {
    files.set(`${skillsRoot}/${skill.name}/SKILL.md`, skill.content);
  }
  for (const skillFile of bundledSkills) {
    files.set(`${skillsRoot}/${skillFile.relativePath}`, skillFile.content);
  }
  return files;
}

// ---------------------------------------------------------------------------
// Template maps — a platform's file set, described once
//
// `collect<Platform>Templates()` returns `Map<relPath, content>`: the single
// description of what a platform installs. `trellis update` diffs that map and
// `configure` writes it through `writeTemplateMap`. Nothing else enumerates a
// platform's files — two descriptions that disagree is how `trellis update`
// silently stops managing a file (manifests/0.5.7.json).
// ---------------------------------------------------------------------------

// Keep resource paths and customizations anchored at the original skill.
// Command hosts consume the rendered native format (including argument tokens).
function addShortEntries(files: Map<string, string>, cwd: string): void {
  let hashes: ReturnType<typeof loadHashes> | undefined;
  const occupied = new Map<string, string>();
  function add(alias: string, content: string, original: string): void {
    const target = path.join(cwd, alias);
    let dir = cwd;
    const blocked = alias
      .split("/")
      .slice(0, -1)
      .some((part) => {
        dir = path.join(dir, part);
        const info = fs.lstatSync(dir, { throwIfNoEntry: false });
        return info && !info.isDirectory();
      });
    const stat = blocked
      ? undefined
      : fs.lstatSync(target, { throwIfNoEntry: false });
    if (
      blocked ||
      stat ||
      (alias.endsWith("/SKILL.md") && fs.existsSync(dir))
    ) {
      const existing = stat?.isFile()
        ? fs.readFileSync(target, "utf8")
        : undefined;
      if (
        existing === undefined ||
        (existing !== content &&
          (hashes ??= loadHashes(cwd))[alias] !== computeHash(existing))
      ) {
        const skill = alias.endsWith("/SKILL.md");
        const name = skill
          ? path.basename(path.dirname(alias))
          : path.basename(alias).split(".")[0];
        const legacy = skill
          ? path.basename(path.dirname(original))
          : original
              .slice(path.dirname(alias).length + 1)
              .split(".")[0]
              .replace("/", ":");
        occupied.set(name, legacy);
        console.warn(
          "Trellis preserved occupied entry " +
            alias +
            ". Use " +
            original +
            ".",
        );
        return;
      }
    }
    files.set(alias, content);
  }
  for (const [file, content] of [...files]) {
    const skill = file.match(/^(.*\/skills\/)trellis-([\w-]+)\/SKILL\.md$/);
    if (skill) {
      const name = "tl-" + skill[2];
      const header = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)?.[1];
      if (!header) throw new Error("Missing skill metadata in " + file);
      const metadata = header.replace(/^name:.*$/m, "name: " + name);
      add(
        skill[1] + name + "/SKILL.md",
        "---\n" +
          metadata +
          "\n---\n\n<!-- trellis:short-alias -->\n" +
          "Read ../trellis-" +
          skill[2] +
          "/SKILL.md relative to this skill directory. " +
          "Follow that file once with the original request and arguments. Resolve its references from its own directory. " +
          "If unavailable, report the missing file and stop.\n",
        file,
      );
      continue;
    }
    const cmd = file.match(
      /^(.*\/(?:commands|workflows|prompts)\/)(?:trellis[/-])?([\w-]+)(\.(?:prompt\.md|md|json|toml))$/,
    );
    if (!cmd || cmd[2].startsWith("tl-")) continue;
    const name = "tl-" + cmd[2];
    const alias = cmd[1] + name + cmd[3];
    const body = content.replace(
      /^(---\r?\n(?:[^\n]*\n)*?name:)[^\n]*/,
      "$1 " + name,
    );
    add(alias, body, file);
  }
  // Keep routing instructions away from user-owned IDs. Leave file paths,
  // metadata and the contents of the user's own files alone.
  if (occupied.size) {
    for (const [file, body] of files) {
      if (!/\/(skills|commands|prompts|workflows)\//.test(file)) continue;
      files.set(
        file,
        body.replace(
          /([`/$])(tl-[\w-]+)(?=[`\s.,)]|$)/g,
          (match, prefix: string, name: string) =>
            occupied.has(name) ? prefix + occupied.get(name) : match,
        ),
      );
    }
  }
}

/** Apply the python3 → python rewrite to every entry of a template map. */
export function renderTemplateMap(
  files: Map<string, string>,
  cwd = process.cwd(),
): Map<string, string> {
  const rendered = new Map<string, string>();
  const externalRoot = isExternalMode(cwd) ? resolveWorkflowDir(cwd) : null;
  for (const [relPath, content] of files) {
    let text = replacePythonCommandLiterals(content);
    if (relPath.endsWith(".md") && externalRoot) {
      text = renderWorkflowPaths(text, externalRoot);
      const bootstrap =
        "Before executing Trellis commands, read .treills.conf.json in the current code checkout. Resolve storage/project (expanding ~) and use that project's real scripts and data paths. Keep command cwd in this checkout. The .trellis browse link is optional. If the locator changed since installation, resolve the current paths before using the examples below.\n\n";
      const frontmatter = /^(---\r?\n[\s\S]*?\r?\n---\r?\n)/;
      text = frontmatter.test(text)
        ? text.replace(frontmatter, "$1\n" + bootstrap)
        : bootstrap + text;
    }
    // These hosts store agent-facing prompt text in structured JSON.
    if (
      externalRoot &&
      relPath.endsWith(".json") &&
      (relPath.startsWith(".snow/commands/") ||
        relPath.startsWith(".kiro/agents/"))
    ) {
      const data = JSON.parse(text) as {
        command?: string;
        prompt?: string;
        description?: string;
        resources?: string[];
      };
      for (const key of ["command", "prompt", "description"] as const) {
        const value = data[key];
        if (typeof value === "string")
          data[key] = renderWorkflowPaths(value, externalRoot);
      }
      if (data.resources)
        data.resources = data.resources.map((uri) =>
          uri.startsWith("file://.trellis/")
            ? pathToFileURL(
                path.join(externalRoot, uri.slice("file://.trellis/".length)),
              ).href
            : uri,
        );
      text = JSON.stringify(data, null, 2) + "\n";
    }
    rendered.set(relPath, text);
  }
  addShortEntries(rendered, cwd);
  return rendered;
}

/**
 * Write a collected template map into `cwd`.
 *
 * Renders through {@link renderTemplateMap} first — the same rewrite
 * `collectPlatformTemplates` applies on the update path — so a file's
 * init-time bytes and its update-time expected bytes cannot drift.
 */
export async function writeTemplateMap(
  cwd: string,
  files: Map<string, string>,
): Promise<void> {
  for (const [relPath, content] of renderTemplateMap(files, cwd)) {
    const absPath = path.join(cwd, ...relPath.split("/"));
    ensureDir(path.dirname(absPath));
    await writeFile(absPath, content);
  }
}

/**
 * Collect the shared hook scripts that `platform` actually registers, keyed
 * under `hooksPath`. Driven by SHARED_HOOKS_BY_PLATFORM so a platform's hook
 * set is never restated per configurator.
 */
export function collectSharedHooks(
  hooksPath: string,
  platform: SharedHookPlatform,
): Map<string, string> {
  const files = new Map<string, string>();
  for (const hook of getSharedHookScriptsForPlatform(platform)) {
    files.set(`${hooksPath}/${hook.name}`, hook.content);
  }
  return files;
}

/** Collect commands + skills for "both" platforms (a commands directory plus
 *  a skills root). */
export function collectBothTemplates(
  ctx: TemplateContext,
  cmdPath: (name: string) => string,
  skillRoot: string,
  wrapCmd?: (filePath: string, content: string) => string,
): Map<string, string> {
  const files = new Map<string, string>();
  for (const cmd of resolveCommands(ctx)) {
    const filePath = cmdPath(cmd.name);
    files.set(filePath, wrapCmd ? wrapCmd(filePath, cmd.content) : cmd.content);
  }
  for (const [filePath, content] of collectSkillTemplates(
    skillRoot,
    resolveSkills(ctx),
    resolveBundledSkills(ctx),
  )) {
    files.set(filePath, content);
  }
  return files;
}
