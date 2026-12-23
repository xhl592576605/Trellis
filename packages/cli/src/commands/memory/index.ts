import { createInterface } from "node:readline";
import { Command } from "commander";
import { z } from "zod";
import { extractMemDialogue, MEM_SOURCE_KINDS } from "trellis-wiki-core/mem";
import type { MemSourceKind } from "trellis-wiki-core/mem";
import { distill, validateEndpoint } from "./distill.js";
import type { PiModelRunner } from "./distill.js";
import { MemoryStore, memoryHosts, settingsSchema } from "./store.js";
import type { MemoryHost, ModelScope } from "./store.js";

function output(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

function parseSource(platform: string): MemSourceKind {
  const source = MEM_SOURCE_KINDS.find((kind) => kind === platform);
  if (!source) throw new Error(`Unsupported memory source: ${platform}`);
  return source;
}

async function distillSession(
  store: MemoryStore,
  sessionId: string,
  options: {
    platform: string;
    automatic?: boolean;
    closed?: boolean;
    piModel?: string;
    runPi?: PiModelRunner;
  },
): Promise<void> {
  if (!store.enabled()) {
    if (!options.automatic)
      output({ status: "skipped", reason: "memory is disabled for this Wiki" });
    return;
  }
  const platform = parseSource(options.platform);
  const host = memoryHosts.find((item) => item === platform);
  const { profile, authorized, paused } = store.model(host);
  if (
    options.automatic &&
    (!profile?.auto ||
      !authorized ||
      paused ||
      (profile.provider === "pi" && !options.runPi))
  )
    return;
  if (!/^[a-zA-Z0-9._-]{4,160}$/.test(sessionId))
    throw new Error("Invalid native session ID");
  const { session, turns, warnings } = extractMemDialogue({
    sessionId,
    exactSession: true,
    filter: { platform, cwd: store.codeRoot },
  });
  if (
    session.id !== sessionId ||
    !session.cwd ||
    new MemoryStore(session.cwd).root !== store.root
  ) {
    throw new Error("Session source does not belong to this Trellis project");
  }
  if (
    platform === "pi-desktop" &&
    warnings.some((warning) => warning.code.startsWith("PI_DESKTOP_"))
  ) {
    if (!options.automatic)
      throw new Error(
        "PI-Desktop session history could not be decoded completely",
      );
    return;
  }
  if (options.automatic && session.parent_id) return;
  const result = await distill(store, `${platform}:${session.id}`, turns, {
    automatic: Boolean(options.automatic),
    closed: options.closed,
    host,
    piModel: options.piModel,
    runPi: options.runPi,
  });
  if (!options.automatic) {
    if ("id" in result) {
      const { candidates, ...metadata } = result;
      output({ ...metadata, candidates: candidates.length });
      if (result.status === "failed") process.exitCode = 1;
    } else {
      output(result);
    }
  }
}

const runnerResult = z.object({
  text: z.string().max(32_000),
  model: z.string().max(250).optional(),
  truncated: z.boolean().optional(),
  usage: z.object({
    input: z.number().nonnegative().optional(),
    output: z.number().nonnegative().optional(),
  }),
});

const runPiModel: PiModelRunner = async (request) => {
  const reader = createInterface({ input: process.stdin, terminal: false });
  try {
    console.log(JSON.stringify(request));
    const reply = await reader[Symbol.asyncIterator]().next();
    if (reply.done || reply.value.length > 36_000)
      throw new Error("Pi did not return a memory result");
    return runnerResult.parse(JSON.parse(reply.value));
  } finally {
    reader.close();
    process.stdin.pause();
  }
};

function modelScope(project: boolean | undefined): ModelScope {
  return project ? "project" : "root";
}

function modelHost(value: string | undefined): MemoryHost | "default" {
  return z.enum(["default", ...memoryHosts]).parse(value ?? "default");
}

export function registerMemoryCommand(
  program: Command,
  cwd = process.cwd(),
): void {
  const memory = program
    .command("memory")
    .description("Keep and recall project memory in the Trellis Markdown wiki");
  const store = (): MemoryStore => new MemoryStore(cwd);

  memory
    .command("configure")
    .description(
      "Save and authorize an API model at the wiki root or for this project",
    )
    .requiredOption("--model <id>", "Observer model ID")
    .requiredOption(
      "--endpoint <url>",
      "Provider API base URL (including /v1 when required)",
    )
    .option(
      "--provider <kind>",
      "openai-compatible or anthropic",
      "openai-compatible",
    )
    .option(
      "--api-key-env <name>",
      "Read the credential from this environment variable",
    )
    .option(
      "--allow-remote",
      "Authorize sending selected project session evidence to this HTTPS endpoint",
    )
    .option(
      "--host <host>",
      "pi, pi-desktop, claude, codex, opencode, or default",
    )
    .option("--project", "Save to this project's override file")
    .option(
      "--auto",
      "Run eligible session checkpoints automatically (default)",
    )
    .option("--no-auto", "Run distillation only when explicitly requested")
    .option(
      "--auto-publish",
      "Publish validated observations automatically (default)",
    )
    .option("--no-auto-publish", "Keep observations for manual review")
    .action(async (options: Record<string, unknown>) => {
      const settings = settingsSchema.parse({
        ...options,
        auto: options.auto !== false,
        autoPublish: options.autoPublish,
      });
      if (!validateEndpoint(settings.endpoint) && !options.allowRemote)
        throw new Error("Pass --allow-remote to authorize this HTTPS endpoint");
      const wiki = store();
      const scope = modelScope(Boolean(options.project));
      await wiki.saveModel(
        scope,
        modelHost(typeof options.host === "string" ? options.host : undefined),
        settings,
      );
      output({ file: wiki.modelFile(scope), settings });
    });

  memory
    .command("configure-pi <model>")
    .description(
      "Enable Pi-native distillation with provider/model ID or current",
    )
    .option("--project", "Save to this project's override file")
    .option("--no-auto-publish", "Keep observations for manual review")
    .action(
      async (
        model: string,
        options: { project?: boolean; autoPublish: boolean },
      ) => {
        if (model !== "current" && !/^[^\s/]+\/\S+$/.test(model))
          throw new Error("Choose current or provider/model");
        const wiki = store();
        const scope = modelScope(options.project);
        await wiki.saveModel(scope, "pi", {
          provider: "pi",
          model,
          auto: true,
          ...(options.autoPublish === false ? { autoPublish: false } : {}),
        });
        output({ file: wiki.modelFile(scope), effective: wiki.model("pi") });
      },
    );

  const status = (): void => {
    const wiki = store();
    const checkpoints = wiki.checkpoints();
    const settings = wiki.settings();
    output({
      project: wiki.root,
      enabled: wiki.enabled(),
      language: wiki.language(),
      pendingCommit: wiki.pendingCommit(),
      settings,
      modelFiles: {
        root: wiki.modelFile("root"),
        project: wiki.modelFile("project"),
      },
      models: Object.fromEntries(
        memoryHosts.map((host) => {
          const effective = wiki.model(host);
          const profile = effective.profile;
          const key =
            profile && profile.provider !== "pi"
              ? profile.apiKeyEnv
              : undefined;
          return [
            host,
            {
              ...effective,
              autoPublish: Boolean(profile && profile.autoPublish !== false),
              missingCredential: Boolean(key && !process.env[key]),
            },
          ];
        }),
      ),
      checkpoints: checkpoints.length,
      missingCredential: Boolean(
        settings?.apiKeyEnv && !process.env[settings.apiKeyEnv],
      ),
      pending: checkpoints.filter(
        (item) =>
          item.status === "completed" && !item.review && item.candidates.length,
      ).length,
      recent: checkpoints
        .sort((a, b) => b.created.localeCompare(a.created))
        .slice(0, 5)
        .map(
          ({
            id,
            status,
            model,
            servedModel,
            usage,
            failure,
            failureDetail,
            publishAutomatically,
            review,
          }) => ({
            id,
            status,
            model,
            servedModel,
            usage,
            failure,
            failureDetail,
            publishAutomatically,
            review,
          }),
        ),
    });
  };
  memory
    .command("status")
    .description("Show configured model and checkpoint status")
    .action(status);
  memory
    .command("doctor")
    .description("Check local memory and model configuration")
    .action(status);
  for (const [name, enabled] of [
    ["enable", true],
    ["disable", false],
  ] as const) {
    memory
      .command(name)
      .description(
        `${enabled ? "Enable" : "Disable"} memory for all hosts in this Wiki`,
      )
      .action(async () => {
        const wiki = store();
        await wiki.setEnabled(enabled);
        output({ enabled, file: wiki.modelFile("root") });
      });
  }
  memory
    .command("pause")
    .description("Pause automatic distillation for this project")
    .action(async () => {
      await store().setPaused(true);
    });
  memory
    .command("resume")
    .description("Resume automatic distillation for this project")
    .action(async () => {
      await store().setPaused(false);
    });

  memory
    .command("distill <session-id>")
    .description("Extract candidates from an exact local session")
    .requiredOption("--platform <kind>", "Platform that owns the session ID")
    .action(async (id: string, options: { platform: string }) => {
      await distillSession(store(), id, options);
    });
  memory
    .command("hook <platform> <session-id>", { hidden: true })
    .option(
      "--closed",
      "Try a shorter final checkpoint when the session actually closed",
    )
    .action(
      async (platform: string, id: string, options: { closed?: boolean }) => {
        await distillSession(store(), id, {
          platform,
          automatic: true,
          closed: options.closed,
        });
      },
    );
  memory
    .command("pi-hook <session-id>", { hidden: true })
    .option("--active-model <model>")
    .option("--closed")
    .action(
      async (
        id: string,
        options: { activeModel?: string; closed?: boolean },
      ) => {
        await distillSession(store(), id, {
          platform: "pi",
          automatic: true,
          closed: options.closed,
          piModel: options.activeModel,
          runPi: runPiModel,
        });
      },
    );
  memory.command("context", { hidden: true }).action(() => {
    const context = store().context();
    if (context) console.log(context);
  });

  memory
    .command("remember")
    .description("Save an explicit project memory")
    .requiredOption("--title <title>")
    .requiredOption("--body <markdown>")
    .action(async (options: { title: string; body: string }) => {
      output(await store().remember(options.title, options.body));
    });
  memory
    .command("search [query]")
    .description("Search project memory using local keywords")
    .option("--text", "Show short, human-readable results")
    .action(async (query = "", options: { text?: boolean }) => {
      const wiki = store();
      await wiki.retryCommit();
      const results = wiki
        .search(query)
        .slice(0, 5)
        .map(({ id, title, summary }) => ({
          id,
          title,
          summary,
          path: `memory/${id}.md`,
        }));
      if (options.text) {
        const lines = results.map(
          ({ id, title, summary }) => `${title}\n  ${id}\n  ${summary}`,
        );
        console.log(
          lines.length ? lines.join("\n\n") : "No matching project memories.",
        );
      } else {
        output(results);
      }
    });
  memory
    .command("show <id>")
    .description("Show a Markdown memory and its source")
    .action(async (id: string) => {
      const wiki = store();
      await wiki.retryCommit();
      const entry = wiki.entry(id);
      if (!entry || entry.status === "forgotten")
        throw new Error("Memory entry not found");
      console.log(
        `# ${entry.title}\n\n${entry.body}${entry.source ? `\n\nSource: ${entry.source}` : ""}`,
      );
    });
  memory
    .command("review [id]")
    .description("List or decide candidates from a checkpoint")
    .option("--approve")
    .option("--reject")
    .action(
      async (
        id: string | undefined,
        options: { approve?: boolean; reject?: boolean },
      ) => {
        const wiki = store();
        if (!id) {
          output(
            wiki
              .checkpoints()
              .filter((item) => !item.review && item.candidates.length)
              .slice(-5),
          );
          return;
        }
        if (Boolean(options.approve) === Boolean(options.reject))
          throw new Error("Choose --approve or --reject");
        output(await wiki.review(id, Boolean(options.approve)));
      },
    );
  memory
    .command("edit <id>")
    .description("Update an entry while preserving its ID and sources")
    .requiredOption("--body <markdown>")
    .action(async (id: string, options: { body: string }) => {
      await store().change(id, { body: options.body });
    });
  memory
    .command("pin <id>")
    .description("Pin an entry at the top of the memory index")
    .option("--off")
    .action(async (id: string, options: { off?: boolean }) => {
      await store().change(id, { pinned: !options.off });
    });
  memory
    .command("archive <id>")
    .description("Remove an entry from default recall")
    .action(async (id: string) => {
      await store().change(id, { status: "archived" });
    });
  memory
    .command("forget <id>")
    .description("Remove a stored memory and suppress repeat publication")
    .action(async (id: string) => {
      await store().forget(id);
    });
  memory
    .command("lint")
    .description("Check schema and index links in the Markdown memory")
    .action(() => {
      const wiki = store();
      output({
        entries: wiki.entries().length,
        checkpoints: wiki.checkpoints().length,
      });
    });
  memory
    .command("commit")
    .description(
      "Commit the current project's memory index and knowledge pages in its Wiki",
    )
    .action(async () => {
      output({ committed: await store().commit() });
    });
  memory
    .command("reindex")
    .description("Rebuild the managed Markdown memory index")
    .action(async () => {
      await store().reindex();
    });
}
