import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerMemoryCommand } from "../../src/commands/memory/index.js";
import { MemoryStore } from "../../src/commands/memory/store.js";
import { buildPrompt, distill } from "../../src/commands/memory/distill.js";

let project: string;
let store: MemoryStore;

beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), "trellis-memory-"));
  fs.mkdirSync(path.join(project, ".trellis"));
  vi.spyOn(os, "homedir").mockReturnValue(project);
  store = new MemoryStore(project);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(project, { recursive: true, force: true });
});

const evidence = [
  { role: "user" as const, text: "Keep the verified fix" },
  {
    role: "assistant" as const,
    text: "The persistent session ID fixed cross-session resolution.",
  },
];

describe("project memory", () => {
  it.each(["只读", "本轮只读", "[trellis:read-only]"])("skips protected sessions even on later close: %s", async marker => {
    const transaction = vi.spyOn(store, "transaction");
    const runPi = vi.fn();
    const turns = [{ role: "user" as const, text: marker + "\nprivate sentinel" }, ...evidence, ...evidence, ...evidence];
    for (const closed of [false, true]) {
      expect(await distill(store, "pi-desktop:protected", turns, {
        automatic: true, host: "pi-desktop", closed, runPi,
      })).toEqual({ status: "skipped", reason: "read-only session" });
    }
    expect(transaction).not.toHaveBeenCalled();
    expect(runPi).not.toHaveBeenCalled();
  });

  it("automatically resolves an authorized Pi preference to one Desktop model", async () => {
    await store.saveModel("project", "pi", {
      provider: "pi",
      model: "magpie/region/observer",
      auto: true,
    });
    const models = [
      {
        key: "desktop-id/region/observer",
        providerName: "magpie",
        modelId: "region/observer",
      },
    ];
    const runPi = vi.fn(async () => ({ text: '{"candidates":[]}', usage: {} }));
    expect(store.desktopModel([]).profile).toBeUndefined();
    expect(
      store.desktopModel([
        ...models,
        { ...models[0], key: "other/region/observer" },
      ]).profile,
    ).toBeUndefined();
    expect(store.desktopModel(models)).toMatchObject({
      authorized: true,
      profile: { provider: "pi-desktop", model: models[0].key },
    });
    const result = await distill(store, "pi-desktop:auto", evidence, {
      automatic: true,
      closed: true,
      host: "pi-desktop",
      desktopModels: models,
      runPi,
    });
    expect(result.status).toBe("completed");
    expect(runPi).toHaveBeenCalledOnce();
    expect(store.model("pi-desktop").profile).toBeUndefined();
    await store.saveModel("project", "pi-desktop", {
      provider: "pi-desktop",
      model: "other/model",
      auto: false,
    });
    expect(store.desktopModel(models).profile).toMatchObject({
      model: "other/model",
      auto: false,
    });
  });

  it("isolates Desktop authorization and claims a completed range only once", async () => {
    const model = "provider/region/observer";
    await store.saveModel("project", "pi", {
      provider: "pi",
      model,
      auto: true,
    });
    const runPi = vi.fn(async () => ({ text: '{"candidates":[]}', usage: {} }));
    const run = () =>
      distill(store, "pi-desktop:sample", evidence, {
        host: "pi-desktop",
        runPi,
        automatic: true,
        closed: true,
      });
    expect((await run()).status).toBe("skipped");
    const profile = { provider: "pi-desktop" as const, model, auto: true };
    await expect(store.saveModel("project", "pi", profile)).rejects.toThrow();
    await store.saveModel("project", "pi-desktop", profile);
    await store.setPaused(true);
    expect((await run()).status).toBe("skipped");
    expect(runPi).not.toHaveBeenCalled();
    await store.setPaused(false);
    const results = await Promise.all([run(), run()]);
    expect(results.some((item) => item.status === "completed")).toBe(true);
    expect(runPi).toHaveBeenCalledOnce();
    expect(runPi).toHaveBeenCalledWith(expect.objectContaining({ model }));
    expect(store.model("pi").authorized).toBe(true);
  });

  it("enables background distillation and publication by default for host profiles", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const configure = async (...args: string[]): Promise<void> => {
      const program = new Command();
      registerMemoryCommand(program, project);
      await program.parseAsync(["memory", ...args], { from: "user" });
    };
    const api = [
      "configure",
      "--host",
      "codex",
      "--provider",
      "openai-compatible",
      "--endpoint",
      "http://127.0.0.1:8080/v1",
      "--model",
      "observer",
    ];
    await configure(...api);
    expect(store.model("codex").profile).toMatchObject({ auto: true });
    expect(store.model("codex").profile?.autoPublish).not.toBe(false);
    await configure(...api, "--no-auto", "--no-auto-publish");
    expect(store.model("codex").profile).toMatchObject({
      auto: false,
      autoPublish: false,
    });
    await configure("configure-pi", "observer/model", "--no-auto-publish");
    expect(store.model("pi").profile).toMatchObject({
      auto: true,
      autoPublish: false,
    });
  });

  it("shares Wiki-root models, applies project overrides by host, and rejects unauthorized route edits", async () => {
    const storage = path.join(project, "wiki");
    const roots = ["alpha", "beta"].map((name) => {
      const codeRoot = path.join(project, name);
      const wiki = path.join(storage, name);
      fs.mkdirSync(codeRoot);
      fs.mkdirSync(wiki, { recursive: true });
      fs.writeFileSync(
        path.join(codeRoot, ".treills.conf.json"),
        JSON.stringify({ storage, project: name }),
      );
      fs.writeFileSync(
        path.join(wiki, "project.json"),
        JSON.stringify({ name, codeRoot }),
      );
      return new MemoryStore(codeRoot);
    });
    const [first, second] = roots;
    const note = await second.remember("Saved lesson", "Stored knowledge");
    expect(second.enabled()).toBe(true);
    expect(second.context()).toContain(note.summary);
    const api = {
      provider: "openai-compatible" as const,
      endpoint: "https://inference.example/v1",
      model: "codex-observer",
      auto: true,
    };
    await first.saveModel("root", "codex", api);
    await first.saveModel("root", "pi", {
      provider: "pi",
      model: "current",
      auto: true,
    });
    await first.saveModel("project", "pi", {
      provider: "pi",
      model: "local/chosen",
      auto: true,
    });
    expect(first.model("pi")).toMatchObject({
      scope: "project",
      authorized: true,
      profile: { model: "local/chosen" },
    });
    expect(second.model("pi")).toMatchObject({
      scope: "root",
      authorized: true,
      profile: { model: "current" },
    });
    expect(first.model("codex")).toMatchObject({
      scope: "root",
      authorized: true,
      profile: api,
    });
    expect(second.enabled()).toBe(true);
    await first.setEnabled(false);
    expect(second.context()).toBe("");
    await first.setEnabled(true);
    expect(second.context()).toContain(note.summary);
    await first.setPaused(true);
    expect(first.model("codex").paused).toBe(true);
    expect(second.model("codex").paused).toBe(false);
    const file = first.modelFile("root");
    fs.writeFileSync(
      file,
      fs
        .readFileSync(file, "utf8")
        .replace("inference.example", "different.example"),
    );
    expect(second.model("codex").authorized).toBe(false);
    await first.setEnabled(false);
    expect(second.context()).toBe("");
    expect(second.entry(note.id)).toEqual(note);
    expect(second.model("codex").profile?.model).toBe("codex-observer");
  });

  it("uses the Wiki switch to stop injected context and provider calls for every host", async () => {
    await store.remember(
      "Keep this note",
      "Retain previously published knowledge.",
    );
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const run = async (...args: string[]): Promise<void> => {
      const program = new Command();
      registerMemoryCommand(program, project);
      await program.parseAsync(["memory", ...args], { from: "user" });
    };
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const runPi = vi.fn();
    await run("disable");
    log.mockClear();
    await run("context");
    expect(log).not.toHaveBeenCalled();
    for (const host of ["claude", "codex", "pi", "opencode"] as const) {
      await run("hook", host, "no-transcript-needed");
      await expect(
        distill(store, `${host}:disabled`, evidence, {
          automatic: true,
          host,
          runPi,
        }),
      ).resolves.toMatchObject({
        status: "skipped",
        reason: "memory is disabled for this Wiki",
      });
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(runPi).not.toHaveBeenCalled();
    expect(store.search("Keep this note")).toHaveLength(1);
    await run("enable");
    await run("context");
    expect(log).toHaveBeenLastCalledWith(
      expect.stringContaining("Retain previously published knowledge."),
    );
  });

  it("requires Simplified Chinese on a configured project even when evidence is English", async () => {
    fs.writeFileSync(
      path.join(project, ".trellis", "config.yaml"),
      "memory:\n  language: zh-CN\n",
    );
    const reply = {
      kind: "fix",
      title: "Stable IDs",
      summary: "Restore recall",
      body: "Stable IDs restore session recall.",
      evidence: [1],
    };
    const localized = {
      ...reply,
      title: "使用稳定 ID 恢复会话召回",
      summary: "持久化会话 ID 可恢复召回。",
      body: "验证了用持久化会话 ID 恢复召回。",
    };
    await store.saveModel("project", "pi", {
      provider: "pi",
      model: "custom/model",
      auto: true,
    });
    const runPi = vi
      .fn()
      .mockResolvedValueOnce({
        text: JSON.stringify({ candidates: [reply] }),
        usage: {},
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({ candidates: [localized] }),
        usage: {},
      });
    const options = {
      automatic: true,
      closed: true,
      host: "pi" as const,
      runPi,
    };
    expect(await distill(store, "pi:english", evidence, options)).toMatchObject(
      { status: "failed", failureDetail: "invalid-language" },
    );
    expect(fs.existsSync(path.join(project, ".trellis", "MEMORY.md"))).toBe(
      false,
    );
    expect(await distill(store, "pi:chinese", evidence, options)).toMatchObject(
      { status: "completed", review: "published" },
    );
    expect(runPi).toHaveBeenLastCalledWith(
      expect.objectContaining({
        system: expect.stringContaining("一律用简体中文"),
      }),
    );
    const index = fs.readFileSync(
      path.join(project, ".trellis", "MEMORY.md"),
      "utf8",
    );
    expect(index).toContain("# 项目记忆");
    expect(index).toContain(localized.title);
    expect(index).toContain(localized.summary);
  });

  it("reads an existing Markdown model file and saves its settings as YAML on the next change", async () => {
    const api = {
      provider: "openai-compatible" as const,
      endpoint: "https://inference.example/v1",
      model: "existing-observer",
      auto: true,
    };
    await store.saveModel("project", "codex", api);
    const file = store.modelFile("project");
    expect(file).toMatch(/memory-models\.yaml$/);
    const text = fs.readFileSync(file, "utf8");
    const previous = path.join(path.dirname(file), "memory-models.md");
    const markdown = `---\n${text}---\n\n# Previous settings\n`;
    fs.writeFileSync(previous, markdown);
    fs.unlinkSync(file);
    expect(store.model("codex")).toMatchObject({
      profile: api,
      authorized: true,
    });
    await store.saveModel("project", "pi", {
      provider: "pi",
      model: "current",
      auto: true,
    });
    expect(fs.readFileSync(file, "utf8")).toMatch(/^models:/m);
    expect(store.enabled()).toBe(true);
    expect(fs.readFileSync(previous, "utf8")).toBe(markdown);
    expect(store.model("codex")).toMatchObject({
      profile: api,
      authorized: true,
    });
    expect(store.model("pi")).toMatchObject({
      profile: { model: "current" },
      authorized: true,
    });
  });

  it("uses the active Pi model without invoking the configured HTTP adapter", async () => {
    await store.saveModel("project", "pi", {
      provider: "pi",
      model: "current",
      auto: true,
    });
    const runPi = vi.fn(async () => ({
      text: '{"candidates":[]}',
      model: "served",
      usage: { input: 20, output: 4 },
    }));
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const options = {
      automatic: true,
      closed: true,
      host: "pi" as const,
      piModel: "custom/current-model",
      runPi,
    };
    const result = await distill(
      store,
      "pi:current-model-test",
      evidence,
      options,
    );
    expect(result).toMatchObject({
      status: "completed",
      model: "custom/current-model",
      servedModel: "served",
    });
    await distill(store, "pi:current-model-test", evidence, options);
    expect(runPi).toHaveBeenCalledOnce();
    expect(runPi).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "custom/current-model",
        maxTokens: 384,
      }),
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("stores a validated Pi candidate for manual review when the project opts out of automatic publication", async () => {
    await store.saveModel("project", "pi", {
      provider: "pi",
      model: "custom/model",
      auto: true,
      autoPublish: false,
    });
    const text =
      "Here is the result:\n```json\n" +
      JSON.stringify({
        candidates: [
          {
            kind: "fix",
            title: "Stable session ID",
            summary: "Use the native ID.",
            body: "The native ID identified this session.",
            evidence: [1],
          },
        ],
      }) +
      "\n```\nEnd of result.";
    const result = await distill(store, "pi:wrapped", evidence, {
      automatic: true,
      closed: true,
      host: "pi",
      runPi: async () => ({ text, usage: {} }),
    });
    const checkpoint = store.checkpoints()[0];
    expect(result).toMatchObject({
      status: "completed",
      candidates: [{ title: "Stable session ID" }],
    });
    expect(checkpoint).toEqual(result);
    expect(store.search("Stable session ID")).toEqual([]);
    if (!checkpoint) throw new Error("Missing saved candidate");
    await store.review(checkpoint.id, true);
    expect(fs.existsSync(path.join(project, ".trellis", "MEMORY.md"))).toBe(
      true,
    );
    expect(store.search("Stable session ID")).toHaveLength(1);
  });

  it.each([
    ["", true, "output-limit"],
    ["", false, "empty-output"],
    ['{"candidates":[', true, "output-limit"],
    ["Not JSON.", false, "invalid-json"],
    ['{"candidates":"unknown"}', false, "invalid-schema"],
  ])(
    "persists only the diagnostic for malformed Pi output %#",
    async (text, truncated, failureDetail) => {
      await store.saveModel("project", "pi", {
        provider: "pi",
        model: "custom/model",
        auto: true,
      });
      await distill(store, "pi:bad-output", evidence, {
        automatic: true,
        closed: true,
        host: "pi",
        runPi: async () => ({
          text,
          truncated,
          model: "served",
          usage: { output: 384 },
        }),
      });
      expect(store.checkpoints()).toMatchObject([
        {
          status: "failed",
          failure: "invalid-response",
          failureDetail,
          candidates: [],
          servedModel: "served",
          usage: { output: 384 },
        },
      ]);
      expect(store.search("")).toEqual([]);
    },
  );

  it("keeps the first ten IDs in a bounded preview and points to full local recall", async () => {
    const code = path.join(project, "项目 & 知识");
    fs.mkdirSync(path.join(code, ".trellis"), { recursive: true });
    const wiki = new MemoryStore(code);
    expect(wiki.context()).toBe("");
    const pinned = await wiki.remember("置顶经验", "置顶摘要");
    for (let i = 1; i <= 10; i++) {
      await wiki.remember(
        "测试".repeat(58) + i,
        `经验${i} ${"甲".repeat(115)}`,
      );
    }
    await wiki.change(pinned.id, { pinned: true });
    const order = [
      ...fs
        .readFileSync(path.join(wiki.root, "MEMORY.md"), "utf8")
        .matchAll(/\]\(memory\/([a-f0-9-]+)\.md\)/g),
    ].map((match) => match[1]);
    const context = wiki.context();
    const visible = [...context.matchAll(/^- ([a-f0-9-]+): /gm)].map(
      (match) => match[1],
    );
    expect(order).toHaveLength(11);
    expect(visible).toEqual(order.slice(0, 10));
    expect(visible[0]).toBe(pinned.id);
    expect(context).toContain("项目 &amp; 知识");
    expect(context).toMatch(/^<trellis-memory path="[^"<>]+MEMORY\.md">\n/);
    expect(context).toContain('trellis memory search --text -- "keywords"');
    expect(context).toContain("trellis memory show ID");
    expect(context).toContain("置顶摘要");
    expect(context).toContain("…");
    expect(context).not.toContain("�");
    expect(wiki.search("").some(({ id }) => id === order[10])).toBe(true);
    expect(Buffer.byteLength(context)).toBeGreaterThan(512);
    expect(Buffer.byteLength(context)).toBeLessThanOrEqual(2048);
  });

  it("preserves authored index text and stops recalling a forgotten entry even with an outdated index", async () => {
    const index = path.join(project, ".trellis", "MEMORY.md");
    fs.writeFileSync(index, "# My notes\n\nKeep this.\n");
    const entry = await store.remember(
      "持久化标识",
      "Use the stable source ID.",
    );
    await store.change(entry.id, { pinned: true });
    const staleIndex = fs.readFileSync(index, "utf8");
    expect(staleIndex).toContain("Keep this.");
    expect(store.context()).toContain("Use the stable source ID.");
    await store.forget(entry.id);
    fs.writeFileSync(index, staleIndex);
    expect(store.context()).not.toContain("Use the stable source ID.");
    expect(store.search("stable")).toEqual([]);
  });

  it("uses the configured model and sends one request for a repeated source", async () => {
    await store.configure({
      provider: "openai-compatible",
      endpoint: "http://127.0.0.1:8080/v1",
      model: "observer-model",
      auto: true,
    });
    const request = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            model: "served-model",
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    candidates: [
                      {
                        title: "Stable ID",
                        summary: "Use the persisted ID",
                        body: "The session then resolves correctly.",
                        evidence: [1],
                      },
                    ],
                  }),
                },
              },
            ],
          }),
        ),
    );
    vi.stubGlobal("fetch", request);
    const result = await distill(store, "pi:session", evidence, {
      automatic: false,
    });
    expect(result.status).toBe("completed");
    expect(request).toHaveBeenCalledOnce();
    const [, init] = request.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).model).toBe("observer-model");
    expect(
      await distill(store, "pi:session", evidence, { automatic: false }),
    ).toMatchObject({ status: "completed" });
    expect(request).toHaveBeenCalledOnce();
    expect(store.checkpoint(result.id)).toMatchObject({ review: "published" });
    expect(store.search("Stable ID")).toHaveLength(1);
  });

  it("publishes a useful observation from each host to the same project index", async () => {
    for (const host of ["claude", "codex", "opencode", "pi"] as const) {
      const candidate = {
        kind: "fix",
        title: `Verified ${host} fix`,
        summary: `Stable source IDs fixed ${host} recall`,
        body: `Verified on ${host}: stable IDs fixed session resolution.`,
        evidence: [1],
      };
      const text = JSON.stringify({
        candidates: [
          candidate,
          {
            ...candidate,
            title: "Unsupported",
            body: "Unsupported claim",
            evidence: [20],
          },
        ],
      });
      if (host === "pi") {
        await store.saveModel("project", host, {
          provider: "pi",
          model: "custom/model",
          auto: true,
        });
      } else {
        const provider = host === "claude" ? "anthropic" : "openai-compatible";
        await store.saveModel("project", host, {
          provider,
          endpoint: "http://127.0.0.1:8080/v1",
          model: "observer",
          auto: true,
        });
        const reply =
          provider === "anthropic"
            ? { content: [{ text }] }
            : { choices: [{ message: { content: text } }] };
        vi.stubGlobal(
          "fetch",
          vi.fn(async () => new Response(JSON.stringify(reply))),
        );
      }
      expect(
        await distill(store, `${host}:verified`, evidence, {
          automatic: true,
          closed: true,
          host,
          runPi: async () => ({ text, usage: {} }),
        }),
      ).toMatchObject({
        status: "completed",
        review: "published",
        candidates: [candidate],
      });
    }
    expect(store.search("verified")).toHaveLength(4);
    expect(store.search("Unsupported")).toEqual([]);
    const index = fs.readFileSync(
      path.join(project, ".trellis", "MEMORY.md"),
      "utf8",
    );
    for (const host of ["claude", "codex", "opencode", "pi"])
      expect(index).toContain(`Verified ${host} fix`);
    const repeated = store.search("Verified claude fix")[0];
    if (!repeated) throw new Error("Missing note from Claude Code");
    const sameFix = {
      kind: "fix",
      title: "Same fix from Pi",
      summary: repeated.summary,
      body: repeated.body,
      evidence: [1],
    };
    await distill(store, "pi:duplicate", evidence, {
      automatic: true,
      closed: true,
      host: "pi",
      runPi: async () => ({
        text: JSON.stringify({ candidates: [sameFix] }),
        usage: {},
      }),
    });
    expect(store.search("")).toHaveLength(4);
    expect(
      fs.readFileSync(path.join(project, ".trellis", "MEMORY.md"), "utf8"),
    ).toBe(index);
  });

  it("resumes local publication of an interrupted checkpoint without another model request", async () => {
    const index = path.join(project, ".trellis", "MEMORY.md");
    await store.remember("Existing memory", "Keep the index contents.");
    const original = fs.readFileSync(index, "utf8");
    fs.writeFileSync(
      index,
      original.replace("Existing memory", "Edited managed entry"),
    );
    await store.saveModel("project", "pi", {
      provider: "pi",
      model: "custom/model",
      auto: true,
    });
    const runPi = vi.fn(async () => ({
      text: '{"candidates":[{"kind":"fix","title":"Verified fix","summary":"Stable source IDs","body":"Stable IDs fixed session resolution.","evidence":[1]}]}',
      usage: {},
    }));
    const options = {
      automatic: true,
      closed: true,
      host: "pi" as const,
      runPi,
    };
    await expect(
      distill(store, "pi:recover", evidence, options),
    ).rejects.toThrow("managed index has manual changes");
    expect(store.checkpoints()[0]).toMatchObject({
      status: "completed",
      publishAutomatically: true,
    });
    fs.writeFileSync(index, original);
    await expect(
      distill(store, "pi:recover", evidence, options),
    ).resolves.toMatchObject({ review: "published" });
    expect(runPi).toHaveBeenCalledOnce();
    expect(fs.readFileSync(index, "utf8")).toContain("Verified fix");
  });

  it("distills a taskless Pi session from its project-specific log directory", async () => {
    const source = "native-pi-memory-fixture";
    const sessionDir = path.join(project, "sessions");
    fs.mkdirSync(sessionDir);
    fs.mkdirSync(path.join(project, ".pi"));
    fs.writeFileSync(
      path.join(project, ".pi", "settings.json"),
      JSON.stringify({ sessionDir }),
    );
    const timestamp = new Date().toISOString();
    const header = {
      type: "session",
      version: 3,
      id: source,
      cwd: project,
      timestamp,
    };
    const turns = Array.from({ length: 6 }, (_, index) => ({
      type: "message",
      id: `message-${index}`,
      parentId: index ? `message-${index - 1}` : null,
      timestamp,
      message: {
        role: index % 2 ? "assistant" : "user",
        content: `Session evidence from completed message ${index}.`,
      },
    }));
    const transcript = path.join(sessionDir, `${source}.jsonl`);
    fs.writeFileSync(
      transcript,
      [header, ...turns.slice(0, 4)]
        .map((entry) => JSON.stringify(entry))
        .join("\n") + "\n",
    );
    await store.configure({
      provider: "anthropic",
      endpoint: "http://127.0.0.1:8080/v1",
      model: "test-observer",
      auto: true,
    });
    const request = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ content: [{ text: '{"candidates":[]}' }] }),
        ),
    );
    vi.stubGlobal("fetch", request);
    const runHook = async (): Promise<void> => {
      const program = new Command();
      registerMemoryCommand(program, project);
      await program.parseAsync(["memory", "hook", "pi", source], {
        from: "user",
      });
    };
    await runHook();
    expect(request).not.toHaveBeenCalled();
    fs.appendFileSync(
      transcript,
      turns
        .slice(4)
        .map((entry) => JSON.stringify(entry))
        .join("\n") + "\n",
    );
    await runHook();
    await runHook();
    expect(request).toHaveBeenCalledOnce();
    expect(store.checkpoints()).toMatchObject([
      {
        source: `pi:${source}`,
        status: "completed",
        model: "test-observer",
        candidates: [],
      },
    ]);
    expect(fs.existsSync(path.join(project, ".trellis", "MEMORY.md"))).toBe(
      false,
    );
  });

  it("commits memory batches in the bound Wiki and retries failed commits during lookup", async () => {
    const storage = path.join(project, "wiki");
    const code = path.join(project, "checkout");
    const root = path.join(storage, "演示项目");
    fs.mkdirSync(root, { recursive: true });
    fs.mkdirSync(code);
    fs.writeFileSync(
      path.join(code, ".treills.conf.json"),
      JSON.stringify({ storage, project: "演示项目" }),
    );
    fs.writeFileSync(
      path.join(root, "project.json"),
      JSON.stringify({ name: "演示项目", codeRoot: code }),
    );
    const git = (...args: string[]): string =>
      execFileSync("git", ["-c", "core.quotePath=false", ...args], {
        cwd: storage,
        encoding: "utf8",
        stdio: "pipe",
      }).trim();
    git("init");
    git("config", "user.name", "Memory Test");
    git("config", "user.email", "memory@example.com");
    git("config", "commit.gpgsign", "false");
    git("commit", "--allow-empty", "-m", "Initial Wiki");
    fs.writeFileSync(
      path.join(storage, "other-project.md"),
      "A staged edit from another project.",
    );
    git("add", "--", "other-project.md");
    const wiki = new MemoryStore(code);
    const entry = await wiki.remember(
      "Verified memory",
      "The note survives failed Git commits.",
    );
    const committedFiles = (): string[] =>
      git("diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD").split(
        "\n",
      );
    expect(committedFiles()).toEqual([
      "演示项目/MEMORY.md",
      `演示项目/memory/${entry.id}.md`,
    ]);
    expect(git("diff", "--cached", "--name-only")).toBe("other-project.md");

    const lock = path.join(storage, ".git", "index.lock");
    const error = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    fs.writeFileSync(lock, "test lock");
    const head = git("rev-parse", "HEAD");
    await wiki.change(entry.id, {
      body: "The edited note is already saved locally.",
    });
    expect(wiki.entry(entry.id)?.body).toContain("edited note");
    expect(git("rev-parse", "HEAD")).toBe(head);
    expect(wiki.pendingCommit()).toBe(true);
    expect(error).toHaveBeenCalled();
    fs.unlinkSync(lock);

    const run = async (...args: string[]): Promise<void> => {
      const program = new Command();
      registerMemoryCommand(program, code);
      await program.parseAsync(["memory", ...args], { from: "user" });
    };
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.stubEnv("TRELLIS_READ_ONLY", "1");
    await run("search", "edited note");
    await run("show", entry.id);
    expect(git("rev-parse", "HEAD")).toBe(head);
    expect(git("diff", "--cached", "--name-only")).toBe("other-project.md");
    expect(wiki.pendingCommit()).toBe(true);
    vi.unstubAllEnvs();
    await run("search", "edited note");
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining(entry.id));
    expect(git("rev-parse", "HEAD")).not.toBe(head);
    expect(wiki.pendingCommit()).toBe(false);
    const afterRetry = git("rev-parse", "HEAD");
    await run("show", entry.id);
    await wiki.change(entry.id, {
      body: "The edited note is already saved locally.",
    });
    expect(git("rev-parse", "HEAD")).toBe(afterRetry);

    await wiki.forget(entry.id);
    expect(committedFiles()).toEqual([
      "演示项目/MEMORY.md",
      `演示项目/memory/${entry.id}.md`,
    ]);
    expect(git("show", `HEAD:演示项目/memory/${entry.id}.md`)).toContain(
      "status: forgotten",
    );
    expect(git("diff", "--cached", "--name-only")).toBe("other-project.md");
    expect(await wiki.commit()).toBe(false);

    await wiki.saveModel("project", "pi", {
      provider: "pi",
      model: "mock/observer",
      auto: true,
    });
    const beforeBatch = git("rev-list", "--count", "HEAD");
    const candidates = ["A useful discovery", "A verified fix"].map(
      (title, i) => ({
        title,
        summary: title,
        body: `Test result ${i} from the observed session.`,
        evidence: [1],
      }),
    );
    await expect(
      distill(wiki, "pi:git-batch", evidence, {
        automatic: true,
        closed: true,
        host: "pi",
        runPi: async () => ({
          text: JSON.stringify({ candidates }),
          usage: {},
        }),
      }),
    ).resolves.toMatchObject({ status: "completed", review: "published" });
    expect(Number(git("rev-list", "--count", "HEAD"))).toBe(
      Number(beforeBatch) + 1,
    );
    const notes = wiki.search("");
    expect(notes).toHaveLength(2);
    expect(committedFiles()).toEqual([
      "演示项目/MEMORY.md",
      ...notes.map(({ id }) => `演示项目/memory/${id}.md`).sort(),
    ]);
    expect(git("diff", "--cached", "--name-only")).toBe("other-project.md");
  });

  it("supports a short CLI search response without using a model", async () => {
    const entry = await store.remember("Codex 注入", "核对实际注册的 Hook。");
    await store.remember("Release registry", "Wait for the package to appear.");
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    const program = new Command();
    registerMemoryCommand(program, project);
    await program.parseAsync(["memory", "search", "--text", "--", "注入"], {
      from: "user",
    });
    expect(log).toHaveBeenCalledWith(
      `Codex 注入\n  ${entry.id}\n  核对实际注册的 Hook。`,
    );
    expect(request).not.toHaveBeenCalled();
  });

  it("redacts private blocks and keeps the prompt in its byte budget", () => {
    const prompt = buildPrompt([
      {
        role: "user",
        text: "<private>private example</private>" + "证据".repeat(3000),
      },
    ]);
    expect(prompt.evidence).not.toContain("private example");
    expect(
      Buffer.byteLength(`${prompt.system}\n${prompt.evidence}`),
    ).toBeLessThanOrEqual(6000);
    const cleaned = buildPrompt([
      {
        role: "user",
        text: "<workflow-state>Injected context</workflow-state>\nReal question",
      },
      {
        role: "user",
        text: "<session-overview>Second injection</session-overview>",
      },
    ]);
    expect(cleaned.evidence).toContain("Real question");
    expect(cleaned.evidence).not.toMatch(/Injected context|Second injection/);
    expect(cleaned.ids).toEqual(new Set([0]));
  });
});
