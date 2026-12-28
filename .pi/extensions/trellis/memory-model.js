import { execFile, spawn } from "node:child_process";
import process from "node:process";
import { createInterface } from "node:readline";
import { clearTimeout, setTimeout } from "node:timers";
import { promisify, stripVTControlCharacters } from "node:util";
import { memoryLauncher } from "./memory-launcher.js";

const modelId = (model) => model && `${model.provider}/${model.id}`;
const rootChoice = "Wiki root — default for all projects in this wiki";
const projectChoice = "This project only — overrides the Wiki root";
const currentChoice = "Follow the current Pi session model";
const exec = promisify(execFile);

function saveError(error) {
  if (error?.killed)
    return "Trellis CLI timed out while saving the configuration.";
  if (error?.code === "ENOENT") return "Trellis CLI or Node.js was not found.";
  if (error?.code === "EACCES" || error?.code === "EPERM")
    return "Pi could not start the Trellis CLI. Check executable permissions.";
  const stderr = stripVTControlCharacters(String(error?.stderr ?? ""));
  if (/unknown command/i.test(stderr))
    return "This Trellis CLI does not support memory model configuration. Build or update Trellis.";
  if (/ERR_MODULE_NOT_FOUND/.test(stderr))
    return "The Trellis CLI build or one of its dependencies is missing.";
  const diagnostic = stderr
    .split(/\r?\n/)
    .find((line) => /^(?:Error:|TypeError:|error:)/.test(line.trim()));
  return (
    diagnostic
      ?.trim()
      .replace(/\p{Cc}/gu, "")
      .slice(0, 240) ??
    "Trellis CLI returned an invalid configuration response."
  );
}

async function availableModels(ctx) {
  const scoped = ctx.scopedModels?.map(({ model }) => model);
  return scoped?.length
    ? scoped
    : ((await ctx.modelRegistry?.getAvailable?.()) ?? []);
}

export async function selectMemoryModel(cwd, ctx, cliFile) {
  if (!ctx.ui?.select) return;
  let models = [];
  try {
    models = await availableModels(ctx);
  } catch {
    ctx.ui.notify?.(
      "Pi could not load its model list. You can still choose the current session model.",
      "warning",
    );
  }
  const active = modelId(ctx.model);
  const ids = [...new Set([active, ...models.map(modelId)].filter(Boolean))];
  const choice = await ctx.ui.select(
    "Select the Pi model for automatic memory extraction",
    [currentChoice, ...ids],
  );
  if (!choice) return;
  const scope = await ctx.ui.select(
    "Save memory model and enable automatic extraction",
    [rootChoice, projectChoice],
  );
  if (!scope) return;
  try {
    const [command, ...prefix] = memoryLauncher(cliFile);
    if (!command) {
      ctx.ui.notify?.(
        "Trellis CLI was not found. Install it or build this checkout.",
        "warning",
      );
      return;
    }
    const model = choice === currentChoice ? "current" : choice;
    const args = [...prefix, "memory", "configure-pi"];
    if (scope === projectChoice) args.push("--project");
    args.push("--", model);
    const { stdout } = await exec(command, args, {
      cwd,
      encoding: "utf8",
      timeout: 12_000,
      windowsHide: true,
    });
    const saved = JSON.parse(stdout);
    if (typeof saved?.file !== "string")
      throw new Error("Invalid save response");
    const override =
      saved.effective?.scope === "project" &&
      saved.effective?.profile?.model !== model;
    ctx.ui.notify?.(
      `Saved to ${saved.file}${override ? "\nThe project override still takes precedence." : ""}`,
      "info",
    );
  } catch (error) {
    ctx.ui.notify?.(
      `Unable to configure the memory model. ${saveError(error)}`,
      "warning",
    );
  }
}

export function runMemoryCheckpoint(cwd, sessionId, ctx, closed, cliFile) {
  if (
    process.env.TRELLIS_READ_ONLY === "1" || process.env.TRELLIS_HOOKS === "0" ||
    process.env.TRELLIS_DISABLE_HOOKS === "1"
  )
    return;
  if (!/^[a-zA-Z0-9._-]{4,160}$/.test(sessionId)) return;
  const [command, ...prefix] = memoryLauncher(cliFile);
  if (!command) return;
  const args = [...prefix, "memory", "pi-hook", sessionId];
  const active = modelId(ctx?.model);
  if (active) args.push("--active-model", active);
  if (closed) args.push("--closed");
  const child = spawn(command, args, {
    cwd,
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
  });
  child.on("error", () => undefined);
  child.stdin.on("error", () => undefined);
  const output = createInterface({ input: child.stdout });
  const abort = new globalThis.AbortController();
  const timeout = setTimeout(() => {
    abort.abort();
    child.kill();
  }, 40_000);
  timeout.unref();
  child.once("close", () => {
    clearTimeout(timeout);
    abort.abort();
    output.close();
  });
  output.once("line", (line) => {
    void answer(line, ctx, abort.signal).then(
      (reply) => child.stdin.end(`${JSON.stringify(reply)}\n`),
      () => child.stdin.end("{}\n"),
    );
  });
}

async function answer(line, ctx, signal) {
  const request = JSON.parse(line);
  const registry = ctx?.modelRegistry;
  if (!registry?.complete && !registry?.streamSimple)
    throw new Error("Pi model API unavailable");
  const scoped = await availableModels(ctx);
  const model = [ctx.model, ...scoped].find(
    (entry) => modelId(entry) === request.model,
  );
  if (!model) throw new Error("Configured Pi model unavailable");
  const context = {
    systemPrompt: request.system,
    messages: [
      { role: "user", content: request.evidence, timestamp: Date.now() },
    ],
  };
  const options = { maxTokens: request.maxTokens, signal };
  const result = registry.streamSimple
    ? await registry.streamSimple(model, context, options).result()
    : await registry.complete(model, context, options);
  if (result.stopReason === "error" || result.stopReason === "aborted")
    throw new Error("Pi model request failed");
  return {
    text: result.content
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join(""),
    model: result.model,
    truncated: result.stopReason === "length",
    usage: { input: result.usage?.input, output: result.usage?.output },
  };
}
