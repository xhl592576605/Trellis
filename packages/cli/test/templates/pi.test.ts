import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";
import * as externalStore from "../../src/templates/shared-hooks/external-store.js";
import ts from "typescript";
import { collectPiTemplates } from "../../src/configurators/pi.js";
import { getExtensionTemplate } from "../../src/templates/pi/index.js";
import { selectMemoryModel } from "../../src/templates/pi/extensions/trellis/memory-model.js";

interface Context {
  cwd: string;
  sessionManager: { getSessionId: () => string };
  ui?: { notify: (text: string, type: string) => void };
}
type Handler = (
  event: unknown,
  ctx: Context,
) => { systemPrompt?: string; message?: { content: string } } | undefined;
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function project(label: string): {
  root: string;
  ctx: Context;
  setStatus: (status: string) => void;
} {
  const root = mkdtempSync(join(tmpdir(), "trellis-pi-main-"));
  roots.push(root);
  const dir = join(root, ".trellis/tasks/demo");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(root, ".trellis/scripts"));
  mkdirSync(join(root, ".trellis/.runtime/sessions"), { recursive: true });
  writeFileSync(
    join(root, ".trellis/scripts/get_context.py"),
    'print("Session overview")\n',
  );
  writeFileSync(
    join(root, ".trellis/.runtime/sessions/pi_session.json"),
    JSON.stringify({ current_task: ".trellis/tasks/demo" }),
  );
  writeFileSync(
    join(root, ".trellis/workflow.md"),
    ["no_task", "planning", "in_progress"]
      .map(
        (status) => `[workflow-state:${status}]
${label}:${status}
[/workflow-state:${status}]`,
      )
      .join("\n"),
  );
  const setStatus = (status: string): void => {
    writeFileSync(
      join(dir, "task.json"),
      JSON.stringify({ id: "demo", status }),
    );
  };
  setStatus("planning");
  return {
    root,
    ctx: { cwd: root, sessionManager: { getSessionId: () => "session" } },
    setStatus,
  };
}

type CommandHandler = (args: string, ctx: Context) => void;

function handlers(
  commands = new Map<string, CommandHandler>(),
  memoryQuery: (
    cwd: string,
    args: string,
  ) => { text: string; type: string } = () => ({ text: "", type: "info" }),
  memoryHook = (): string => "",
): Map<string, Handler> {
  const compiled = ts.transpileModule(getExtensionTemplate(), {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    reportDiagnostics: true,
  });
  expect(
    compiled.diagnostics?.filter(
      (item) => item.category === ts.DiagnosticCategory.Error,
    ),
  ).toEqual([]);
  const moduleObject: { exports: { default?: (pi: unknown) => void } } = {
    exports: {},
  };
  const sandboxProcess = Object.create(process) as NodeJS.Process;
  Object.defineProperty(sandboxProcess, "env", { value: { ...process.env } });
  vm.runInNewContext(compiled.outputText, {
    Buffer,
    process: sandboxProcess,
    require: (specifier: string) => {
      if (specifier === "./external-store.js") return externalStore;
      if (specifier === "./memory-hook.js") return { memoryHook, memoryQuery };
      if (specifier === "./memory-model.js")
        return { runMemoryCheckpoint: vi.fn(), selectMemoryModel: vi.fn() };
      return createRequire(import.meta.url)(specifier);
    },
    module: moduleObject,
    exports: moduleObject.exports,
  });
  const result = new Map<string, Handler>();
  const tools: unknown[] = [];
  moduleObject.exports.default?.({
    on: (name: string, handler: Handler) => result.set(name, handler),
    registerTool: (tool: unknown) => tools.push(tool),
    registerCommand: (name: string, command: { handler: CommandHandler }) =>
      commands.set(name, command.handler),
  });
  expect(tools).toEqual([]);
  return result;
}

describe("Pi current-agent integration", () => {
  it("keeps shared skills and a manual startup fallback", () => {
    const files = collectPiTemplates();
    expect(files.has(".agents/skills/tl-before-dev/SKILL.md")).toBe(true);
    expect(files.has(".agents/skills/tl-check/SKILL.md")).toBe(true);
    expect(files.has(".pi/prompts/tl-start.md")).toBe(true);
    expect(
      [...files.keys()].some((name) => name.startsWith(".pi/agents/")),
    ).toBe(false);
  });

  it("routes the Pi memory command to local lookup in the current checkout", () => {
    const { root, ctx } = project("A");
    const commands = new Map<string, CommandHandler>();
    const search = vi.fn(() => ({ text: "Memory result", type: "info" }));
    const notify = vi.fn();
    handlers(commands, search);
    expect(commands.has("trellis-memory")).toBe(false);
    expect(commands.has("trellis-memory-model")).toBe(false);
    const command = commands.get("tl-memory");
    expect(commands.get("tl-memory-model")).toBeTypeOf("function");
    expect(command).toBeTypeOf("function");
    command?.("本地关键词", { ...ctx, ui: { notify } });
    expect(search).toHaveBeenCalledWith(root, "本地关键词");
    expect(notify).toHaveBeenCalledWith("Memory result", "info");
  });

  it("shows a CLI save failure even if Node is missing from the Pi subprocess PATH", async () => {
    const { root } = project("A");
    const cli = join(root, "trellis.cjs");
    writeFileSync(
      cli,
      "process.stderr.write('Error: external project binding is invalid\\n'); process.exitCode = 1;\n",
    );
    const notify = vi.fn();
    vi.stubEnv("PATH", root);
    try {
      await selectMemoryModel(
        root,
        {
          ui: {
            select: async (_title: string, choices: string[]) => choices[0],
            notify,
          },
        },
        cli,
      );
    } finally {
      vi.unstubAllEnvs();
    }
    expect(notify).toHaveBeenCalledWith(
      "Unable to configure the memory model. Error: external project binding is invalid",
      "warning",
    );
  });

  it("saves through the installed launcher even when the existing Hook has no launcher export", async () => {
    const { root } = project("A");
    const extensionDir = join(root, ".pi/extensions/trellis");
    mkdirSync(extensionDir, { recursive: true });
    writeFileSync(join(root, "package.json"), '{"type":"module"}');
    const templates = collectPiTemplates();
    for (const name of ["memory-model.js", "memory-launcher.js"]) {
      const content = templates.get(`.pi/extensions/trellis/${name}`);
      if (content === undefined)
        throw new Error(`Missing Pi template: ${name}`);
      writeFileSync(join(extensionDir, name), content);
    }
    writeFileSync(
      join(extensionDir, "memory-hook.js"),
      "export function memoryHook() {}\n",
    );
    const cli = join(root, "trellis.cjs");
    writeFileSync(
      cli,
      'console.log(JSON.stringify({file: "memory-models.yaml"}));\n',
    );
    const pickerFile = pathToFileURL(
      join(extensionDir, "memory-model.js"),
    ).href;
    const { selectMemoryModel: select } = (await import(pickerFile)) as {
      selectMemoryModel: typeof selectMemoryModel;
    };
    const notify = vi.fn();
    await select(
      root,
      {
        ui: {
          select: async (_title: string, choices: string[]) => choices[0],
          notify,
        },
      },
      cli,
    );
    expect(notify).toHaveBeenCalledWith("Saved to memory-models.yaml", "info");
  });

  it("preserves the session identity bridge and explicit shell assignments", () => {
    const { ctx } = project("A");
    const hook = handlers().get("tool_call");
    const event = {
      toolName: "bash",
      input: { command: "python3 .trellis/scripts/task.py current" },
    };
    hook?.(event, ctx);
    expect(event.input.command).toContain(
      "export TRELLIS_CONTEXT_ID='pi_session';",
    );
    const explicit = {
      toolName: "bash",
      input: { command: "TRELLIS_CONTEXT_ID=other python3 task.py current" },
    };
    hook?.(explicit, ctx);
    expect(explicit.input.command).toBe(
      "TRELLIS_CONTEXT_ID=other python3 task.py current",
    );
  });

  it("delivers state changes through messages while keeping the system prefix stable", () => {
    const { ctx, setStatus } = project("A");
    const hook = handlers().get("before_agent_start");
    const first = hook?.({ systemPrompt: "base" }, ctx);
    expect(first?.message?.content).toContain("A:planning");
    expect(first?.message?.content).toContain("<session-overview>");
    expect(first?.systemPrompt).not.toContain("<session-overview>");
    expect(hook?.({ systemPrompt: "base" }, ctx)?.message).toBeUndefined();
    setStatus("in_progress");
    const changed = hook?.({ systemPrompt: "base" }, ctx);
    expect(changed?.systemPrompt).toBe(first?.systemPrompt);
    expect(changed?.message?.content).toContain("A:in_progress");
  });

  it("records the startup summary in Pi's structured prompt without replacing the prompt", () => {
    const { ctx } = project("A");
    const memory =
      "<trellis-memory>\nCurrent memory summary\n</trellis-memory>";
    const recall = vi.fn(() => memory);
    const hook = handlers(undefined, undefined, recall).get(
      "before_agent_start",
    );
    const options = { sections: { extra: "Other extension" } };
    const event = { systemPrompt: "base", systemPromptOptions: options };
    expect(hook?.(event, ctx)?.systemPrompt).toBeUndefined();
    expect(options.sections).toMatchObject({
      extra: "Other extension",
      "trellis-startup": expect.stringContaining(memory),
    });
    const next = { ...event, systemPromptOptions: { sections: {} } };
    expect(hook?.(next, ctx)?.systemPrompt).toBeUndefined();
    expect(next.systemPromptOptions.sections).toEqual({
      "trellis-startup": expect.stringContaining(memory),
    });
    expect(recall).toHaveBeenCalledOnce();
    expect(hook?.({ systemPrompt: "legacy" }, ctx)?.systemPrompt).toContain(
      memory,
    );
    const forced = {
      systemPrompt: "forced",
      systemPromptOptions: { sections: {}, forceSystemPrompt: "forced" },
    };
    expect(hook?.(forced, ctx)?.systemPrompt).toContain(`forced\n\n`);
    expect(forced.systemPromptOptions.sections).toEqual({});
  });

  it("keeps broken pointers and unusable records distinct from no task", () => {
    const { root, ctx } = project("A");
    const hook = handlers().get("before_agent_start");
    const state = () => hook?.({}, ctx)?.message?.content;
    const pointer = join(root, ".trellis/.runtime/sessions/pi_session.json");
    writeFileSync(join(root, ".trellis/tasks/demo/task.json"), "{");
    expect(state()).toContain("task_error");
    writeFileSync(pointer, JSON.stringify({ current_task: "tasks/missing" }));
    expect(state()).toContain("stale");
    writeFileSync(pointer, "[");
    expect(state()).toContain("task_error");
    rmSync(pointer);
    expect(state()).toContain("A:no_task");
  });

  it("skips one reminder, respecting keyword boundaries and config", () => {
    const { root, ctx } = project("A");
    const hook = handlers().get("before_agent_start");
    const turn = (prompt: string) => hook?.({ prompt }, ctx)?.message?.content ?? "";
    expect(turn("NO-TRELLIS")).not.toContain("A:planning");
    expect(turn("x-no-trellis")).toContain("A:planning");
    const config = join(root, ".trellis/config.yaml");
    writeFileSync(config, 'prompt_injection:\n  skip_keyword: "quiet"\n');
    expect(turn("quiet")).not.toContain("A:planning");
    writeFileSync(config, 'prompt_injection:\n  skip_keyword: ""\n');
    expect(turn("no-trellis")).toContain("A:planning");
  });

  it("reasserts the current project's state after switching A to B to A", () => {
    const a = project("A");
    const b = project("B");
    const hook = handlers().get("before_agent_start");
    expect(hook?.({}, a.ctx)?.message?.content).toContain("A:planning");
    expect(hook?.({}, b.ctx)?.message?.content).toContain("B:planning");
    expect(hook?.({}, a.ctx)?.message?.content).toContain("A:planning");
  });
});
