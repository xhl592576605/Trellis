import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { findCodeRoot as findStoreRoot, workflowDirOf as resolveStoreWorkflowDir, runtimeDirOf, renderWorkflowPaths } from "../../../packages/cli/src/templates/shared-hooks/external-store.js";
import { createHash, randomBytes } from "node:crypto";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { memoryHook, memoryQuery } from "./memory-hook.js";
import { runMemoryCheckpoint, selectMemoryModel } from "./memory-model.js";

type JsonObject = Record<string, unknown>;
interface PiExtensionContext {
  cwd?: string;
  hasUI?: boolean;
  model?: {
    provider?: string;
    id?: string;
  };
  sessionManager?: {
    getSessionId?: () => string;
    getSessionFile?: () => string | undefined;
  };
  ui?: {
    notify?: (msg: string, type?: "info" | "warning" | "error") => void;
  };
}

const SESSION_OVERVIEW_TIMEOUT_MS = 1500;
const FIRST_REPLY_NOTICE = `<first-reply-notice>
On the first visible assistant reply in this session, briefly acknowledge that Trellis SessionStart context loaded.
Choose the acknowledgment language in this order:
1. Use the language of the user's current request (the user message that triggered this reply).
2. If that request has no clear natural language, use an explicitly established project communication language.
3. If neither provides a language, output the language-neutral fallback exactly: \`Trellis SessionStart ✓\`.
Continue directly with the user's request after the acknowledgment.
The acknowledgment must not alter the language used for the remainder of the response.
This notice is one-shot: do not repeat it after the first visible assistant reply in this session.
</first-reply-notice>`;

function isObj(v: unknown): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}
function hash(s: string) {
  return createHash("sha256").update(s).digest("hex").slice(0, 24);
}
function readText(p: string) {
  try {
    return readFileSync(p, "utf-8");
  } catch {
    return "";
  }
}
function exists(p: string) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}
function shellQuote(v: string) {
  return `'${v.replace(/'/g, `'\\''`)}'`;
}
function callStr(
  cb: (() => string | undefined) | undefined,
  receiver?: unknown,
): string | null {
  if (!cb) return null;
  try {
    return str(cb.call(receiver));
  } catch {
    return null;
  }
}
function lookupStr(data: unknown, keys: string[]): string | null {
  if (!isObj(data)) return null;
  for (const k of keys) {
    const v = str(data[k]);
    if (v) return v;
  }
  for (const nk of [
    "input",
    "properties",
    "event",
    "hook_input",
    "hookInput",
  ]) {
    const nested = data[nk];
    const v = lookupStr(nested, keys);
    if (v) return v;
  }
  return null;
}
function cmdHasTrellisCtx(cmd: string) {
  const t = cmd.trimStart();
  return (
    /^export\s+TRELLIS_CONTEXT_ID=/.test(t) ||
    /^TRELLIS_CONTEXT_ID=/.test(t) ||
    /^env\s+.*TRELLIS_CONTEXT_ID=/.test(t)
  );
}

// Root-config filename (the double-l is the user's explicit spelling).
const CONF_FILENAME = ".treills.conf.json";

function findRoot(start: string): string {
  return findStoreRoot(start) ?? resolve(start);
}

// Workflow data dir: the external project dir when the code root carries a
// root config, else the legacy `<root>/.trellis`. Never resolved through the
// in-project browse link — config is the single runtime source of truth.
function workflowDir(root: string): string {
  return resolveStoreWorkflowDir(root);
}
// Resolve the project root from the session working directory when available
// (pi's ExtensionContext.cwd), falling back to the pi host process cwd.
// process.cwd() is the host's launch directory and can differ from the
// session cwd (pi-web / RPC / multi-project hosts), which made .pi/agents
// lookups fail or resolve to the wrong project.
function resolveRoot(ctx?: PiExtensionContext): string {
  return findRoot(ctx?.cwd ?? process.cwd());
}
// Cache key scoping per-session state by both the session key and the
// resolved project root. With dynamic root resolution a session can observe
// different ctx.cwd values over its lifetime (pi-web / RPC / project
// switching); keying caches by the session key alone would leak one
// project's startup/task context into another.
function cacheKey(k: string | null, ctx?: PiExtensionContext): string {
  return `${k ?? "default"}::${resolveRoot(ctx)}`;
}
function contextKey(input?: unknown, ctx?: PiExtensionContext): string | null {
  const sessionId =
    callStr(ctx?.sessionManager?.getSessionId, ctx?.sessionManager) ??
    str(process.env.PI_SESSION_ID) ??
    str(process.env.PI_SESSIONID) ??
    lookupStr(input, ["session_id", "sessionId", "sessionID"]);
  if (sessionId) {
    const normalized = sessionId.replace(/[^A-Za-z0-9._-]+/g, "_");
    if (!normalized) return `pi_${hash(sessionId)}`;
    return `pi_${normalized}${normalized === sessionId ? "" : `_${hash(sessionId)}`}`;
  }
  const transcriptPath =
    callStr(ctx?.sessionManager?.getSessionFile, ctx?.sessionManager) ??
    lookupStr(input, ["transcript_path", "transcriptPath", "transcript"]);
  if (transcriptPath) return `pi_transcript_${hash(transcriptPath)}`;
  return null;
}

/**
 * Return `candidate` when it lands inside `root`, else null.
 *
 * A session pointer is not always something the user typed. `task.py` now
 * refuses to store a ref that leaves the project, but a session file written
 * before that fix can still hold one, and `trellis update` does not rewrite
 * session files — so a poisoned pointer outlives the upgrade that closed the
 * writer. Both sides are resolved so a task directory symlinked outside is
 * refused too, but the original `candidate` is returned on success: callers do
 * `relative(root, dir)`, and handing them a realpath would break that whenever
 * `root` itself sits behind a symlink (`/tmp` does on macOS).
 */
function containInRoot(root: string, candidate: string): string | null {
  return containInAnyRoot([root], candidate);
}

// A task ref is legal inside the code root OR the bound workflow dir — the
// workflow dir's real location is a second containment base, mirroring the
// Python resolver (external store or symlinked `.trellis`, #567).
function containInAnyRoot(roots: string[], candidate: string): string | null {
  try {
    const resolved = realpathSync(candidate);
    for (const root of roots) {
      try {
        const rel = relative(realpathSync(root), resolved);
        if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) {
          return candidate;
        }
      } catch {
        // Unresolvable root base — try the next one.
      }
    }
    return null;
  } catch {
    return null;
  }
}

function readTaskDir(root: string, key: string | null): string | null {
  if (!key) return null;
  try {
    const wf = workflowDir(root);
    const pointer = join(runtimeDirOf(root), "sessions", key + ".json");
    if (!exists(pointer)) return null;
    if (!containInRoot(runtimeDirOf(root), pointer)) return "task_error";
    const ctx: unknown = JSON.parse(readText(pointer));
    if (!isObj(ctx)) return "task_error";
    if (ctx.current_task == null) return null;
    let ref = str(ctx.current_task);
    if (!ref) return "task_error";
    ref = ref.replace(/\\/g, "/").replace(/^\.\//, "");
    if (ref.startsWith("tasks/")) ref = `.trellis/${ref}`;
    // Lexical `.trellis/...` display refs map onto the workflow dir's real
    // location; name-only refs resolve inside its tasks tree.
    const candidate = ref.startsWith(".trellis/")
      ? join(wf, ref.slice(".trellis/".length))
      : isAbsolute(ref)
        ? ref
        : join(wf, "tasks", ref);
    if (!existsSync(candidate) || !statSync(candidate).isDirectory()) return "stale";
    return containInAnyRoot([root, wf], candidate) ?? "task_error";
  } catch {
    return "task_error";
  }
}

// ── Workflow State Breadcrumb ─────────────────────────────────────────
const WF_RE =
  /\[workflow-state:([A-Za-z0-9_-]+)\]\s*\n([\s\S]*?)\n\s*\[\/workflow-state:\1\]/g;
function workflowBreadcrumb(root: string, key: string | null): string {
  const workflowRoot = workflowDir(root);
  let wf = readText(join(workflowRoot, "workflow.md"));
  if (existsSync(join(root, CONF_FILENAME))) wf = renderWorkflowPaths(wf, workflowRoot);
  if (!wf) return "";
  const templates: Record<string, string> = Object.create(null);
  for (const m of wf.matchAll(WF_RE)) {
    const s = m[1] ?? "",
      b = (m[2] ?? "").trim();
    if (s && b) templates[s] = b;
  }
  const dir = readTaskDir(root, key);
  let lookup = dir === null ? "no_task" : dir === "stale" ? "stale" : "task_error";
  let header = "Status: " + lookup;
  if (dir && dir !== "stale" && dir !== "task_error") {
    try {
      const file = containInRoot(dir, join(dir, "task.json"));
      const data: unknown = file && JSON.parse(readText(file));
      const status = isObj(data) && str(data.status);
      if (status && isObj(data)) {
        lookup = status;
        header = "Task: " + (str(data.id) ?? dir.split(/[\\/]/).pop()) + " (" + status + ")";
      }
    } catch { /* Preserve task_error for unreadable records. */ }
  }
  const body = templates[lookup === "stale" ? "task_error" : lookup] ?? "Refer to workflow.md for current step.";
  return `<workflow-state>\n${header}\n${body}\n</workflow-state>`;
}

// Only the reminder is optional. Never disable identity or memory checks here.
function skipReminder(root: string, prompt: string): boolean {
  if (!prompt) return false;
  const config = readText(join(workflowDir(root), "config.yaml"));
  const section = config.match(/^prompt_injection:[^\n]*\n((?:[ \t]+[^\n]*\n?|\n)*)/m)?.[1];
  const value = section?.match(/^[ \t]+skip_keyword:[ \t]*(?:"([^"]*)"|'([^']*)'|([^#\n]*))/m);
  const keyword = value ? (value[1] ?? value[2] ?? value[3]).trim() : "no-trellis";
  if (!keyword) return false;
  const escaped = keyword.replace(/[.*+?^$()|[\]{}\\]/g, "\\$&");
  return new RegExp("(?<![\\p{L}\\p{N}_-])" + escaped + "(?![\\p{L}\\p{N}_-])", "iu").test(prompt);
}

// ── Session Overview ───────────────────────────────────────────────────
function runContextScript(root: string, key: string | null, args: string[]): string {
  const script = join(workflowDir(root), "scripts", "get_context.py");
  if (!exists(script)) return "";
  try {
    const py = process.platform === "win32" ? "python" : "python3";
    const result = spawnSync(py, [script, ...args], {
      cwd: root,
      env: key ? { ...process.env, TRELLIS_CONTEXT_ID: key } : process.env,
      encoding: "utf-8",
      timeout: SESSION_OVERVIEW_TIMEOUT_MS,
      windowsHide: true,
    });
    if (result.status !== 0) return "";
    const stdout = (result.stdout ?? "").trim();
    return stdout;
  } catch {
    return "";
  }
}

function sessionOverview(root: string, key: string | null): string {
  const stdout = runContextScript(root, key, []);
  return stdout ? `<session-overview>\n${stdout}\n</session-overview>` : "";
}

function workflowOverview(root: string, key: string | null): string {
  const stdout = runContextScript(root, key, [
    "--mode",
    "phase",
    "--platform",
    "pi",
  ]);
  return stdout ? `<trellis-workflow>\n${stdout}\n</trellis-workflow>` : "";
}

function buildStartupContext(
  root: string,
  key: string | null,
): string {
  const workflow = workflowOverview(root, key);
  return [
    "<session-context>\nTrellis compact SessionStart context. Use it to orient the session; load details on demand.\n</session-context>",
    FIRST_REPLY_NOTICE,
    memoryHook("pi", root, "SessionStart"),
    workflow,
    "<ready>\nUse the current workflow state to decide whether to create, continue, or skip a Trellis task.\n</ready>",
  ]
    .filter(Boolean)
    .join("\n\n");
}

// Main-session integration: stable startup prefix, mutable state in messages.
export default function trellisExtension(pi: {
  on?: (
    event: string,
    handler: (event: unknown, ctx?: PiExtensionContext) => unknown,
  ) => void;
  registerCommand?: (
    name: string,
    command: { description: string; handler: (args: string, ctx: PiExtensionContext) => void | Promise<void> },
  ) => void;
}): void {
  const register = (suffix: string, command: Parameters<NonNullable<typeof pi.registerCommand>>[1]) => {
    pi.registerCommand?.("tl-" + suffix, command);
    pi.registerCommand?.("trellis-" + suffix, command);
  };
  register("memory", {
    description: "Search Trellis project memory, or show <id>",
    handler: (args, ctx) => {
      const result = memoryQuery(resolveRoot(ctx), args);
      ctx.ui?.notify?.(result.text, result.type);
    },
  });
  register("memory-model", {
    description: "Choose the memory extraction model and where to save it",
    handler: async (_args, ctx) => { await selectMemoryModel(resolveRoot(ctx), ctx); },
  });
  const procKey = `pi_process_${hash([resolveRoot(), process.pid, Date.now(), randomBytes(8).toString("hex")].join(":"))}`;
  let curKey: string | null = null;
  const getKey = (input?: unknown, ctx?: PiExtensionContext): string => {
    const key = contextKey(input, ctx) ?? curKey ?? procKey;
    curKey = key;
    return key;
  };
  const startupCache = new Map<string, string>();
  const lastRuntime = new Map<string, string>();
  const lastRoot = new Map<string, string>();

  pi.on?.("session_start", (event, ctx) => {
    getKey(event, ctx);
    ctx?.ui?.notify?.(
      "Trellis project context is available. Use /tl-start to bootstrap or /tl-continue to resume.",
      "info",
    );
  });
  pi.on?.("tool_call", (event, ctx) => {
    const key = getKey(event, ctx);
    const ev = event as { toolName?: string; input?: JsonObject };
    if (ev.toolName === "bash" && isObj(ev.input) &&
        typeof ev.input.command === "string" && !cmdHasTrellisCtx(ev.input.command)) {
      ev.input.command = `export TRELLIS_CONTEXT_ID=${shellQuote(key)}; ${ev.input.command}`;
    }
  });
  pi.on?.("before_agent_start", (event, ctx) => {
    const key = getKey(event, ctx);
    const root = resolveRoot(ctx);
    const scopedKey = cacheKey(key, ctx);
    if (process.env.TRELLIS_READ_ONLY === "1") {
      return { message: { customType: "trellis-runtime-context", content: "Read-only. Automatic context and memory hooks skipped. Do not write or advance tasks.", display: false } };
    }
    const overview = sessionOverview(root, key);
    let startup = startupCache.get(scopedKey);
    if (startup === undefined) {
      startup = buildStartupContext(root, key);
      if (startup.includes("<trellis-workflow>")) startupCache.set(scopedKey, startup);
    }
    const skip = isObj(event) && skipReminder(root, str(event.prompt) ?? "");
    const runtime = [skip ? "" : workflowBreadcrumb(root, key), overview].filter(Boolean).join("\n\n");
    const changed = runtime !== lastRuntime.get(scopedKey) || root !== lastRoot.get(key);
    if (skip || !overview) lastRuntime.delete(scopedKey);
    else lastRuntime.set(scopedKey, runtime);
    lastRoot.set(key, root);
    const message = changed && runtime ? {
      customType: "trellis-runtime-context",
      content: runtime,
      display: false,
    } : undefined;
    const prompt = event as {
      systemPrompt?: string;
      systemPromptOptions?: { sections?: Record<string, string>; forceSystemPrompt?: string };
    };
    const options = prompt.systemPromptOptions;
    if (options?.sections && options.forceSystemPrompt === undefined) {
      // Pi records structured prompt sections in the session transcript.
      options.sections["trellis-startup"] = startup;
      return { message };
    }
    return {
      message,
      systemPrompt: [prompt.systemPrompt, startup].filter(Boolean).join("\n\n"),
    };
  });
  pi.on?.("context", (event, ctx) => { getKey(event, ctx); });
  pi.on?.("agent_settled", (event, ctx) => {
    if (process.env.TRELLIS_READ_ONLY === "1" || (isObj(event) && event.aborted === true)) return;
    const session = callStr(ctx?.sessionManager?.getSessionId, ctx?.sessionManager);
    if (session) runMemoryCheckpoint(resolveRoot(ctx), session, ctx, false);
  });
  pi.on?.("session_shutdown", (event, ctx) => {
    if (process.env.TRELLIS_READ_ONLY === "1") return;
    const reason = lookupStr(event, ["reason"]);
    const session = callStr(ctx?.sessionManager?.getSessionId, ctx?.sessionManager);
    if (session && reason && ["quit", "new", "resume", "fork"].includes(reason)) {
      runMemoryCheckpoint(resolveRoot(ctx), session, ctx, true);
    }
  });
}
